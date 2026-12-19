import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const rootDir = resolve(import.meta.dirname, '..');

function compileModule(relPath, customRequire) {
  const source = readFileSync(resolve(rootDir, relPath), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const mod = { exports: {} };
  vm.runInNewContext(transpiled, {
    module: mod,
    exports: mod.exports,
    Buffer,
    console,
    Date,
    Math,
    Number,
    JSON,
    Promise,
    URL,
    AbortController,
    AbortSignal,
    setTimeout,
    clearTimeout,
    fetch: async () => {
      throw new Error('Unexpected real fetch in navigation unit tests');
    },
    require(name) {
      if (customRequire) {
        const hit = customRequire(name);
        if (hit !== undefined) return hit;
      }
      throw new Error(`Unexpected module dependency in ${relPath}: ${name}`);
    },
  });
  return mod.exports;
}

const lingtuControl = compileModule('src/services/lingtuControl.ts');
const lingtuNav = compileModule('src/services/lingtuNavigation.ts', name => {
  if (name === './lingtuControl') return lingtuControl;
  return undefined;
});

test('dual-gateway pointcloud preview falls back from /preview to /points and accepts array & object points', async () => {
  const calls = [];
  const cloud = await lingtuControl.readLingtuMapPointCloud(
    'http://192.168.1.237:5050',
    'office_v2',
    undefined,
    async (method, url) => {
      calls.push(`${method} ${url}`);
      if (url.includes('/preview')) {
        return { status: 404, body: '{"detail":"not found"}' };
      }
      return {
        status: 200,
        body: JSON.stringify({
          map_name: 'office_v2',
          points: [
            { x: 0, y: 0, z: 0.1 },
            { x: 2, y: 0, z: 0.2 },
            [2, 3, 0.3],
          ],
          bounds: { min_x: 0, max_x: 2, min_y: 0, max_y: 3, min_z: 0.1, max_z: 0.3 },
        }),
      };
    },
  );

  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes('/api/v1/maps/office_v2/preview'));
  assert.ok(calls[1].includes('/api/v1/maps/office_v2/points'));
  assert.ok(cloud);
  assert.equal(cloud.rawCount, 3);
  assert.equal(
    JSON.stringify(cloud.points),
    JSON.stringify([
      [0, 0, 0.1],
      [2, 0, 0.2],
      [2, 3, 0.3],
    ]),
  );
});

test('previewLingtuGoal falls back to /plan when /goal_candidate lacks path and dispatchLingtuGoal acquires lease + falls back to /goal', async () => {
  const previewCalls = [];
  const preview = await lingtuNav.previewLingtuGoal(
    'http://192.168.1.237:5050',
    { x: 4, y: 3, z: 0.1 },
    async (method, url) => {
      previewCalls.push(`${method} ${url}`);
      if (url.endsWith('/goal_candidate')) {
        return { status: 200, body: JSON.stringify({ ok: true, status: 'accepted' }) };
      }
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          reachable: true,
          path: [
            { x: 0, y: 0, z: 0 },
            { x: 4, y: 0, z: 0 },
            { x: 4, y: 3, z: 0 },
          ],
        }),
      };
    },
  );

  assert.deepEqual(previewCalls, [
    'POST http://192.168.1.237:5050/api/v1/navigation/goal_candidate',
    'POST http://192.168.1.237:5050/api/v1/navigation/plan',
  ]);
  assert.equal(preview.ok, true);
  assert.equal(preview.reachable, true);
  assert.equal(preview.pathPoints.length, 3);
  assert.equal(preview.distanceM, 7);

  const dispatchCalls = [];
  const ack = await lingtuNav.dispatchLingtuGoal(
    'http://192.168.1.237:5050',
    { x: 4, y: 3, z: 0, maxSpeedMps: 0.8 },
    async (method, url, body) => {
      dispatchCalls.push({ method, url, body: body ? JSON.parse(body) : null });
      if (url.endsWith('/api/v1/lease')) {
        return { status: 200, body: JSON.stringify({ ok: true }) };
      }
      if (url.endsWith('/api/v1/navigation/goal')) {
        return { status: 404, body: 'not found' };
      }
      return { status: 200, body: JSON.stringify({ ok: true, accepted: true, task_id: 'task-88' }) };
    },
  );

  assert.equal(dispatchCalls.length, 3);
  assert.equal(dispatchCalls[0].url, 'http://192.168.1.237:5050/api/v1/lease');
  assert.equal(dispatchCalls[0].body.action, 'acquire');
  assert.equal(dispatchCalls[0].body.ttl, 180);
  assert.equal(dispatchCalls[0].body.ttl_s, 180);
  assert.equal(dispatchCalls[1].url, 'http://192.168.1.237:5050/api/v1/navigation/goal');
  assert.equal(dispatchCalls[2].url, 'http://192.168.1.237:5050/api/v1/goal');
  assert.equal(dispatchCalls[2].body.max_speed_mps, 0.8);
  assert.equal(ack.ok, true);
  assert.equal(ack.taskId, 'task-88');
});

test('task controls (pause, resume, cancel, speed-limit, stopLingtuMotionAndNav) call expected endpoints', async () => {
  const seen = [];
  const mockTransport = async (method, url, body, _timeoutMs, options) => {
    seen.push({ method, url, body: body ? JSON.parse(body) : null, headers: options?.headers ?? null });
    return { status: 200, body: JSON.stringify({ ok: true }) };
  };

  const pauseAck = await lingtuNav.pauseLingtuTask('http://192.168.1.237:5050', 't-1', 'user', mockTransport);
  const resumeAck = await lingtuNav.resumeLingtuTask('http://192.168.1.237:5050', 't-1', 'user', 'doso-app', mockTransport);
  const speedAck = await lingtuNav.setLingtuTaskSpeedLimit('http://192.168.1.237:5050', 't-1', 1.2, mockTransport);
  const cancelAck = await lingtuNav.cancelLingtuTask('http://192.168.1.237:5050', 't-1', 'user', 'doso-app', mockTransport);
  const stopAck = await lingtuNav.stopLingtuMotionAndNav('http://192.168.1.237:5050', 't-1', 'estop', 'doso-app', mockTransport);

  assert.equal(pauseAck.ok, true);
  assert.equal(resumeAck.ok, true);
  assert.equal(speedAck.ok, true);
  assert.equal(cancelAck.ok, true);
  assert.equal(stopAck.ok, true);

  assert.equal(seen[0].url, 'http://192.168.1.237:5050/api/v1/navigation/tasks/t-1/pause');
  assert.equal(seen[1].url, 'http://192.168.1.237:5050/api/v1/lease');
  assert.equal(seen[2].url, 'http://192.168.1.237:5050/api/v1/navigation/tasks/t-1/resume');
  assert.equal(seen[3].url, 'http://192.168.1.237:5050/api/v1/navigation/tasks/t-1/speed-limit');
  assert.equal(seen[3].body.max_speed_mps, 1.2);
  assert.equal(seen[4].url, 'http://192.168.1.237:5050/api/v1/navigation/tasks/t-1/cancel');
  assert.ok(seen.some(item => item.url === 'http://192.168.1.237:5050/api/v1/motion/stop'));
});

test('dds_snapshot avoidance snapshot parses fields and formats user-facing cues', () => {
  const stopSnap = lingtuNav.parseLingtuAvoidanceSnapshot({
    nav_status: {
      last_local: { near_field_stop: true, final_safety: { stopped: true, reason: 'obstacle' }, path_found: false },
      local_map: { occupied_cells: 42 },
    },
  });
  assert.ok(stopSnap);
  assert.equal(stopSnap.nearFieldStop, true);
  assert.equal(stopSnap.occupiedCells, 42);
  assert.deepEqual(
    { ...lingtuNav.formatAvoidanceCue(stopSnap, true) },
    { label: '前方近场刹停', tone: 'warn', nearFieldStop: true, safetyStopped: true },
  );

  const bypassSnap = lingtuNav.parseLingtuAvoidanceSnapshot({
    nav_status: {
      last_local: { near_field_stop: false, path_found: true, local_path_points: 18 },
      local_map: { occupied_cells: 12 },
    },
  });
  assert.equal(lingtuNav.formatAvoidanceCue(bypassSnap, true)?.label, '自主避障绕行中');
  assert.equal(lingtuNav.formatAvoidanceCue(bypassSnap, false), null);
});

test('relocalization, no_go zones, and POI CRUD support dual-gateway fallbacks', async () => {
  const relocPluralCalls = [];
  const relocGlobalPlural = await lingtuNav.triggerLingtuGlobalRelocalize(
    'http://192.168.1.237:5050',
    async (method, url, body) => {
      relocPluralCalls.push({ method, url, body: JSON.parse(body) });
      return { status: 200, body: JSON.stringify({ ok: true }) };
    },
    '903room_thunder_20261201',
  );
  assert.equal(relocGlobalPlural.ok, true);
  assert.equal(relocPluralCalls[0].url, 'http://192.168.1.237:5050/api/v1/localization/relocalizations');
  assert.deepEqual(Object.keys(relocPluralCalls[0].body).sort(), ['map_name', 'mode']);
  assert.equal(relocPluralCalls[0].body.map_name, '903room_thunder_20261201');
  assert.equal(relocPluralCalls[0].body.mode, 'global');

  const seededPluralCalls = [];
  const seededPlural = await lingtuNav.sendLingtuInitialPose(
    'http://192.168.1.237:5050',
    { x: 1.5, y: -2.0, z: 0.1, yaw: 1.57 },
    async (_method, url, body) => {
      seededPluralCalls.push({ url, body: JSON.parse(body) });
      return { status: 200, body: JSON.stringify({ ok: true }) };
    },
    '903room_thunder_20261201',
  );
  assert.equal(seededPlural.ok, true);
  assert.equal(seededPluralCalls[0].url, 'http://192.168.1.237:5050/api/v1/localization/relocalizations');
  assert.deepEqual(Object.keys(seededPluralCalls[0].body).sort(), ['initial_pose', 'map_name', 'mode']);
  assert.deepEqual(seededPluralCalls[0].body.initial_pose, { x: 1.5, y: -2.0, z: 0.1, yaw: 1.57 });

  const relocGlobal = await lingtuNav.triggerLingtuGlobalRelocalize(
    'http://192.168.1.237:5050',
    async (method, url, body) => {
      assert.equal(method, 'POST');
      assert.equal(url, 'http://192.168.1.237:5050/api/v1/localization/relocalize');
      assert.equal(JSON.parse(body).mode, 'global');
      return { status: 200, body: JSON.stringify({ ok: true }) };
    },
  );
  assert.equal(relocGlobal.ok, true);

  const seedUrls = [];
  const seeded = await lingtuNav.sendLingtuInitialPose(
    'http://192.168.1.237:5050',
    { x: 1.5, y: -2.0, z: 0, yaw: 1.57 },
    async (_method, url) => {
      seedUrls.push(url);
      if (url.endsWith('/relocalizations') || url.endsWith('/relocalize')) return { status: 404, body: 'not found' };
      return { status: 200, body: JSON.stringify({ ok: true }) };
    },
    '903room_thunder_20261201',
  );
  assert.deepEqual(seedUrls, [
    'http://192.168.1.237:5050/api/v1/localization/relocalizations',
    'http://192.168.1.237:5050/api/v1/localization/relocalize',
    'http://192.168.1.237:5050/api/v1/localization/initial-pose',
  ]);
  assert.equal(seeded.ok, true);

  const noGo = await lingtuNav.readLingtuNoGoZones(
    'http://192.168.1.237:5050',
    'lab',
    async () => ({
      status: 200,
      body: JSON.stringify({
        zones: [{ id: 'z1', name: '楼梯禁行', points: [[0, 0], [1, 0], [1, 1], [0, 1]] }],
      }),
    }),
  );
  assert.equal(noGo.length, 1);
  assert.equal(noGo[0].name, '楼梯禁行');
  assert.equal(noGo[0].points.length, 4);

  const poiCalls = [];
  const pois = await lingtuNav.readLingtuPois(
    'http://192.168.1.237:5050',
    'lab',
    async (_m, url) => {
      poiCalls.push(url);
      if (url.includes('/pois')) return { status: 404, body: '' };
      return { status: 200, body: JSON.stringify({ locations: [{ id: 'p1', name: '充电桩', x: 1.2, y: 3.4 }] }) };
    },
  );
  assert.equal(pois.length, 1);
  assert.equal(pois[0].name, '充电桩');
  assert.ok(poiCalls.some(u => u.includes('/locations')));

  const delUrls = [];
  const delAck = await lingtuNav.deleteLingtuPoi(
    'http://192.168.1.237:5050',
    'lab',
    pois[0],
    async (method, url) => {
      assert.equal(method, 'DELETE');
      delUrls.push(url);
      if (url.includes('/pois/')) return { status: 404, body: '' };
      return { status: 200, body: JSON.stringify({ ok: true }) };
    },
  );
  assert.equal(delAck.ok, true);
  assert.equal(delUrls.length, 2);
});

test('PointCloudMapView inline WebView script compiles cleanly and exposes navigation overlay + relocalize bridge', () => {
  const pcMod = compileModule('src/components/PointCloudMapView.tsx', name => {
    if (name === 'react') {
      return {
        createElement: (type, props) => ({ type, props }),
        memo: x => x,
        useEffect: () => {},
        useMemo: f => f(),
        useRef: init => ({ current: init }),
        useState: init => [typeof init === 'function' ? init() : init, () => {}],
      };
    }
    if (name === 'react/jsx-runtime') {
      return {
        jsx: (type, props) => ({ type, props }),
        jsxs: (type, props) => ({ type, props }),
      };
    }
    if (name === 'react-native') {
      return {
        Platform: { OS: 'android' },
        StyleSheet: { create: v => v, absoluteFill: {} },
        View: 'View',
      };
    }
    if (name === 'react-native-webview') {
      return { WebView: 'MockWebView' };
    }
    if (name === '../services/lingtuControl') return lingtuControl;
    return undefined;
  });

  const el = pcMod.PointCloudMapView({
    pointCloud: {
      points: [0, 0, 0, 1, 1, 0.2],
      bounds: { minX: -1, maxX: 2, minY: -1, maxY: 2, minZ: 0, maxZ: 1 },
    },
    interactionMode: 'relocalize',
    plannedPath: { points: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }], mode: 'preview' },
    goalMarker: { x: 1, y: 1, z: 0 },
    noGoZones: [{ id: 'n1', name: '禁区', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }],
    pois: [{ id: 'p1', name: '入口', x: 0.5, y: 0.5, z: 0 }],
    routeWaypoints: [
      { id: 'w1', x: 0.2, y: 0.2, z: 0, label: '1' },
      { id: 'w2', x: 1.2, y: 0.8, z: 0, label: '2' },
    ],
    activeWaypointIndex: 0,
    relocalizePose: { x: 0, y: 0, z: 0, yaw: 0.5 },
  });

  const html = el.props.children.props.source.html;
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'expected inline script inside WebView viewer HTML');
  assert.doesNotThrow(() => new Function(scriptMatch[1]));
  assert.match(scriptMatch[1], /setOverlay/);
  assert.match(scriptMatch[1], /setInteractionMode/);
  assert.match(scriptMatch[1], /RELOCALIZE_POSE/);
  assert.match(scriptMatch[1], /drawNavOverlay/);
  assert.match(scriptMatch[1], /intersectPlaneZ/);
  assert.match(scriptMatch[1], /activeWaypointIndex/);
});

test('LingtuMapPickerModal and ControlScreen UI copy avoid leaking protocol internals', () => {
  const modalSrc = readFileSync(resolve(rootDir, 'src/components/LingtuMapPickerModal.tsx'), 'utf8');
  const hudSrc = readFileSync(resolve(rootDir, 'src/components/controlLandscapeHud.tsx'), 'utf8');
  const screenSrc = readFileSync(resolve(rootDir, 'src/screens/ControlScreen.tsx'), 'utf8');

  assert.match(modalSrc, /lingtu-nav-tab-capsule/);
  assert.match(modalSrc, /key:\s*'routes',\s*label:\s*'多点路线'/);
  assert.match(modalSrc, /testID=\{`lingtu-nav-tab-\$\{item\.key\}`\}/);
  assert.match(modalSrc, /lingtu-nav-route-save-go/);
  assert.match(modalSrc, /lingtu-nav-go/);
  assert.match(modalSrc, /lingtu-nav-global-relocalize/);
  assert.match(modalSrc, /lingtu-nav-poi-save/);
  assert.match(hudSrc, /control-hud-lingtu-avoidance/);
  assert.match(hudSrc, /control-hud-lingtu-nav-task-bar/);
  assert.match(screenSrc, /useLingtuNavigation\(/);
  assert.match(screenSrc, /emergencyStopNav\(/);
  assert.match(screenSrc, /cancelInspection\(/);
  assert.match(screenSrc, /operator_joystick_takeover/);
});

test('multi-point inspection routes API matches LingTu web contract (list, create, start, status, pause/resume/cancel, delete)', async () => {
  const seen = [];
  const sampleRoutePayload = {
    id: 'route-abc',
    name: '路线 1',
    map_id: 'map_1216_1734',
    map_content_epoch: 7,
    revision: 1,
    loop_count: 2,
    failure_policy: 'stop',
    max_retries: 0,
    points: [
      { id: 'point-1', x: 1.0, y: 2.0, z: 0, yaw: null, position_tolerance_m: 0.35, dwell_s: 0, action: '', enabled: true },
      { id: 'point-2', x: 4.5, y: 2.0, z: 0, yaw: null, tolerance: 0.4, dwell: 2.0, action: '', enabled: true },
    ],
  };

  const mockTransport = async (method, url, body, _timeoutMs, options) => {
    seen.push({ method, url, body: body ? JSON.parse(body) : null, headers: options?.headers ?? null });
    if (method === 'GET' && url.includes('/api/v1/inspection/routes')) {
      return { status: 200, body: JSON.stringify({ ok: true, routes: [sampleRoutePayload] }) };
    }
    if (method === 'POST' && url.endsWith('/api/v1/inspection/routes')) {
      return { status: 200, body: JSON.stringify({ ok: true, route: sampleRoutePayload }) };
    }
    if (method === 'POST' && url.endsWith('/api/v1/lease')) {
      return { status: 200, body: JSON.stringify({ ok: true }) };
    }
    if (method === 'POST' && url.endsWith('/api/v1/inspection/tasks')) {
      return { status: 200, body: JSON.stringify({ ok: true, accepted: true, task_id: 'insp-task-1' }) };
    }
    if (method === 'GET' && url.endsWith('/api/v1/inspection/status')) {
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          status: { state: 'executing', task_id: 'insp-task-1', route_id: 'route-abc', map_id: 'map_1216_1734', point_index: 1, point_count: 2, loop_index: 0 },
        }),
      };
    }
    if (method === 'POST' && /\/api\/v1\/inspection\/tasks\/[^/]+\/(pause|resume|cancel)$/.test(url)) {
      return { status: 200, body: JSON.stringify({ ok: true, accepted: true }) };
    }
    if (method === 'DELETE' && url.includes('/api/v1/inspection/routes/route-abc')) {
      return { status: 200, body: JSON.stringify({ ok: true }) };
    }
    return { status: 404, body: '' };
  };

  const routes = await lingtuNav.readLingtuInspectionRoutes('http://192.168.1.25:5050', 'map_1216_1734', mockTransport);
  assert.equal(routes.length, 1);
  assert.equal(routes[0].points[0].tolerance, 0.35);
  assert.equal(routes[0].points[1].dwell, 2.0);

  const saved = await lingtuNav.saveLingtuInspectionRoute(
    'http://192.168.1.25:5050',
    {
      name: '路线 1',
      mapId: 'map_1216_1734',
      mapContentEpoch: 7,
      loopCount: 2,
      points: [{ x: 1, y: 2 }, { x: 4.5, y: 2 }],
    },
    mockTransport,
  );
  assert.equal(saved.ok, true);
  assert.ok(saved.route);
  const saveReq = seen.find(item => item.method === 'POST' && item.url.endsWith('/api/v1/inspection/routes'));
  assert.equal(saveReq.body.map_content_epoch, 7);
  assert.equal(saveReq.body.loop_count, 2);
  assert.equal(saveReq.body.failure_policy, 'stop');
  assert.equal(saveReq.body.points.length, 2);
  assert.equal(saveReq.body.points[0].position_tolerance_m, 0.5);
  assert.equal(saveReq.body.points[0].dwell_s, 0);
  assert.equal('tolerance' in saveReq.body.points[0], false);
  assert.equal('dwell' in saveReq.body.points[0], false);

  const started = await lingtuNav.startLingtuInspectionTask(
    'http://192.168.1.25:5050',
    { routeId: 'route-abc', mapId: 'map_1216_1734', revision: 1 },
    mockTransport,
  );
  assert.equal(started.ok, true);
  assert.equal(started.taskId, 'insp-task-1');
  const startReq = seen.find(item => item.method === 'POST' && item.url.endsWith('/api/v1/inspection/tasks'));
  assert.equal(startReq.headers?.['X-Client-Id'], 'doso-app');
  assert.equal('client_id' in startReq.body, false);

  const st = await lingtuNav.readLingtuInspectionStatus('http://192.168.1.25:5050', mockTransport);
  assert.ok(st);
  assert.equal(st.active, true);
  assert.equal(st.pointIndex, 1);
  assert.equal(st.pointCount, 2);

  const paused = await lingtuNav.pauseLingtuInspectionTask('http://192.168.1.25:5050', 'insp-task-1', 'operator_pause', mockTransport);
  const resumed = await lingtuNav.resumeLingtuInspectionTask('http://192.168.1.25:5050', 'insp-task-1', 'operator_resume', mockTransport);
  const cancelled = await lingtuNav.cancelLingtuInspectionTask('http://192.168.1.25:5050', 'insp-task-1', 'operator_cancel', mockTransport);
  const deleted = await lingtuNav.deleteLingtuInspectionRoute('http://192.168.1.25:5050', 'route-abc', 'map_1216_1734', mockTransport);
  assert.equal(paused.ok, true);
  assert.equal(resumed.ok, true);
  assert.equal(cancelled.ok, true);
  assert.equal(deleted.ok, true);
  for (const action of ['pause', 'resume', 'cancel']) {
    const req = seen.find(item => item.method === 'POST' && item.url.endsWith(`/insp-task-1/${action}`));
    assert.ok(req, `expected ${action} request`);
    assert.equal(req.headers?.['X-Client-Id'], 'doso-app');
    assert.equal('client_id' in req.body, false);
  }
});

test('PointCloudMapView and LingtuMapPickerModal ground-clamp picking z and retain nav controls during 2D fallback', () => {
  const mapViewSrc = readFileSync(resolve(rootDir, 'src/components/PointCloudMapView.tsx'), 'utf8');
  const modalSrc = readFileSync(resolve(rootDir, 'src/components/LingtuMapPickerModal.tsx'), 'utf8');

  assert.match(mapViewSrc, /if \(state\.interactionMode === 'navigate'\) \{[\s\S]*intersectPlaneZ\(clientX, clientY, 0\)/);
  assert.match(mapViewSrc, /if \(state\.interactionMode === 'relocalize'[\s\S]*intersectPlaneZ\(e\.clientX, e\.clientY, 0\)/);
  assert.match(modalSrc, /const navGroundZ =/);
  assert.match(modalSrc, /z: navGroundZ/);
  assert.match(modalSrc, /\{navInteractive \? \(/);
  assert.match(modalSrc, /\{navInteractive && navController \? \(/);
});

test('setRobotPose only re-emits PICK in measure mode, routes dedupe nearby points, and epoch mismatch is localized', () => {
  const mapViewSrc = readFileSync(resolve(rootDir, 'src/components/PointCloudMapView.tsx'), 'utf8');
  const modalSrc = readFileSync(resolve(rootDir, 'src/components/LingtuMapPickerModal.tsx'), 'utf8');

  assert.match(
    mapViewSrc,
    /setRobotPose:\s*function\(robot\)\s*\{[\s\S]*state\.picked\s*&&\s*state\.interactionMode\s*===\s*'measure'/,
  );
  assert.match(
    modalSrc,
    /Math\.hypot\(picked\.x\s*-\s*last\.x,\s*picked\.y\s*-\s*last\.y\)\s*<\s*0\.15/,
  );
  assert.match(
    modalSrc,
    /selectedEntry\?\.contentEpoch\s*\?\?\s*heroCloud\?\.contentEpoch\s*\?\?\s*heroMinimap\?\.contentEpoch\s*\?\?\s*null/,
  );
  assert.equal(
    lingtuNav.formatNavStatusReason('route_map_content_epoch_mismatch'),
    '地图已更新，请重新保存路线',
  );
});

test('LingtuMapPickerModal supports 1/2/infinite loop options and labels infinite loop routes', () => {
  const modalSrc = readFileSync(resolve(rootDir, 'src/components/LingtuMapPickerModal.tsx'), 'utf8');

  assert.match(modalSrc, /const ROUTE_INFINITE_LOOP_COUNT = 999;/);
  assert.match(modalSrc, /const ROUTE_LOOP_OPTIONS = \[1, 2, ROUTE_INFINITE_LOOP_COUNT\] as const;/);
  assert.match(modalSrc, /function isInfiniteLoopCount\(count: number\): boolean[\s\S]*count <= 0 \|\| count >= ROUTE_INFINITE_LOOP_COUNT/);
  assert.match(modalSrc, /function formatRouteLoopLabel\(count: number\): string[\s\S]*return isInfiniteLoopCount\(count\) \? '循环' : `\$\{count\}圈`;/);
  assert.match(modalSrc, /formatRouteLoopLabel\(cnt\)/);
  assert.match(modalSrc, /isInfiniteLoopCount\(route\.loopCount\) \? '循环' : `\$\{route\.loopCount\} 圈`/);
  assert.match(modalSrc, /isInfiniteLoopCount\(previewedRoute\.loopCount\) \? `循环第 \$\{/);
});

test('inspection wait hints surface settling/driver reasons in Chinese', () => {
  const modalSrc = readFileSync(resolve(rootDir, 'src/components/LingtuMapPickerModal.tsx'), 'utf8');

  assert.equal(lingtuNav.formatNavStatusReason('body_still_moving'), '已到点，等待机身停稳');
  assert.equal(lingtuNav.formatNavStatusReason('driver_not_ready'), '底盘驱动未就绪');
  assert.equal(lingtuNav.formatNavStatusReason('settling_timeout'), '等待停稳超时');
  assert.equal(lingtuNav.formatNavStatusReason('loop_count_zero'), '循环圈数无效');
  assert.match(modalSrc, /function formatInspectionWaitHint\(/);
  assert.match(modalSrc, /testID="lingtu-nav-route-wait-hint"/);
});

test('completed stale validating inspection status resolves inactive, cancel unlocks on 409 inspection_not_active, and UI clamps point display', async () => {
  const modalSrc = readFileSync(resolve(rootDir, 'src/components/LingtuMapPickerModal.tsx'), 'utf8');
  const hookSrc = readFileSync(resolve(rootDir, 'src/features/control/useLingtuNavigation.ts'), 'utf8');

  const done = lingtuNav.parseLingtuInspectionStatus({
    status: {
      state: 'validating',
      point_index: 5,
      point_count: 5,
      loop_index: 1,
      reason: 'route_complete',
      task_id: 'insp-task-b460ec9dd768',
    },
  });
  assert.ok(done);
  assert.equal(done.active, false);
  assert.equal(done.state, 'succeeded');

  const cancelAck = await lingtuNav.cancelLingtuInspectionTask(
    'http://127.0.0.1:5050',
    'insp-task-b460ec9dd768',
    'operator_cancel',
    async () => ({
      status: 409,
      body: JSON.stringify({ code: 'inspection_task_rejected', detail: 'inspection_not_active' }),
    }),
  );
  assert.equal(cancelAck.ok, true);
  assert.equal(cancelAck.message, '当前任务已结束');

  assert.match(modalSrc, /Math\.min\(navController\.inspectionStatus\.pointIndex \+ 1,\s*navController\.inspectionStatus\.pointCount\)/);
  assert.match(hookSrc, /dismissedTaskIdsRef/);
});
