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
const lingtuFollow = compileModule('src/services/lingtuFollow.ts', name => {
  if (name === './lingtuControl') return lingtuControl;
  return undefined;
});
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
  const mockTransport = async (method, url, body) => {
    seen.push({ method, url, body: body ? JSON.parse(body) : null });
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
    plannedPath: {
      points: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }],
      localPoints: [{ x: 0, y: 0, z: 0 }, { x: 0.5, y: 0.4, z: 0 }],
      mode: 'active',
    },
    goalMarker: { x: 1, y: 1, z: 0 },
    noGoZones: [{ id: 'n1', name: '禁区', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }],
    pois: [{ id: 'p1', name: '入口', x: 0.5, y: 0.5, z: 0 }],
    routeWaypoints: [
      { id: 'w1', x: 0.2, y: 0.2, z: 0, label: '1', passThrough: true, completed: true },
      { id: 'w2', x: 1.2, y: 0.8, z: 0, label: '2', passThrough: false, dwellS: 3, blocked: true },
    ],
    activeWaypointIndex: 0,
    directedExploreTarget: { x: 1.5, y: 1.0, z: 0 },
    draftNoGoCorners: [{ x: -0.5, y: -0.5, z: 0 }, { x: 1.2, y: 0.9, z: 0 }],
    followRobot: true,
    focusTarget: { x: 0.5, y: 0.5, z: 0, seq: 1 },
    relocalizePose: { x: 0, y: 0, z: 0, yaw: 0.5 },
  });

  const html = el.props.children.props.source.html;
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'expected inline script inside WebView viewer HTML');
  assert.doesNotThrow(() => new Function(scriptMatch[1]));
  assert.match(scriptMatch[1], /setOverlay/);
  assert.match(scriptMatch[1], /setInteractionMode/);
  assert.match(scriptMatch[1], /setFollowRobot/);
  assert.match(scriptMatch[1], /focusPoint/);
  assert.match(scriptMatch[1], /USER_PAN/);
  assert.match(scriptMatch[1], /RELOCALIZE_POSE/);
  assert.match(scriptMatch[1], /drawNavOverlay/);
  assert.match(scriptMatch[1], /intersectPlaneZ/);
  assert.match(scriptMatch[1], /activeWaypointIndex/);
  assert.match(scriptMatch[1], /localPath/);
  assert.match(scriptMatch[1], /directedExplore/);
  assert.match(scriptMatch[1], /draftNoGo/);
  assert.match(scriptMatch[1], /stopPoint/);
});

test('LingtuMapPickerModal and ControlScreen UI copy avoid leaking protocol internals', () => {
  const modalSrc = readFileSync(resolve(rootDir, 'src/components/LingtuMapPickerModal.tsx'), 'utf8');
  const modePanelSrc = readFileSync(resolve(rootDir, 'src/components/LingtuModePanel.tsx'), 'utf8');
  const hudSrc = readFileSync(resolve(rootDir, 'src/components/controlLandscapeHud.tsx'), 'utf8');
  const screenSrc = readFileSync(resolve(rootDir, 'src/screens/ControlScreen.tsx'), 'utf8');

  assert.match(modalSrc, /lingtu-nav-tab-capsule/);
  assert.match(modalSrc, /key:\s*'routes',\s*label:\s*'多点路线'/);
  assert.match(modalSrc, /key:\s*'nogo',\s*label:\s*'禁区'/);
  assert.match(modalSrc, /testID=\{`lingtu-nav-tab-\$\{item\.key\}`\}/);
  assert.match(modalSrc, /lingtu-map-follow-robot/);
  assert.match(modalSrc, /lingtu-map-collapsed-loc/);
  assert.match(modalSrc, /lingtu-nav-preview-save-poi/);
  assert.match(modalSrc, /lingtu-nav-route-name-input/);
  assert.match(modalSrc, /lingtu-nav-route-clear/);
  assert.match(modalSrc, /lingtu-nav-route-save-go/);
  assert.match(modalSrc, /lingtu-nav-route-optimize/);
  assert.match(modalSrc, /lingtu-nav-route-skip/);
  assert.match(modalSrc, /lingtu-nav-poi-save-picked/);
  assert.match(modalSrc, /lingtu-nav-poi-add-route-/);
  assert.match(modalSrc, /lingtu-nav-nogo-card/);
  assert.match(modalSrc, /lingtu-nav-nogo-draft-bar/);
  assert.match(modalSrc, /lingtu-nav-nogo-save/);
  assert.match(modalSrc, /lingtu-explore-bottom-bar/);
  assert.match(modalSrc, /lingtu-nav-go/);
  assert.match(modalSrc, /lingtu-nav-global-relocalize/);
  assert.match(modalSrc, /lingtu-nav-poi-save/);
  assert.match(modePanelSrc, /mode === 'explore'/);
  assert.match(hudSrc, /control-hud-lingtu-avoidance/);
  assert.match(hudSrc, /control-hud-lingtu-nav-task-bar/);
  assert.match(screenSrc, /useLingtuNavigation\(/);
  assert.match(screenSrc, /emergencyStopNav\(/);
  assert.match(screenSrc, /cancelWaypointMission\(/);
  assert.match(screenSrc, /cancelInspection\(/);
  assert.match(screenSrc, /lingtu-hud-nav-skip/);
  assert.match(screenSrc, /lingtu-hud-explore-stop/);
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

  const mockTransport = async (method, url, body) => {
    seen.push({ method, url, body: body ? JSON.parse(body) : null });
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

  const started = await lingtuNav.startLingtuInspectionTask(
    'http://192.168.1.25:5050',
    { routeId: 'route-abc', mapId: 'map_1216_1734', revision: 1 },
    mockTransport,
  );
  assert.equal(started.ok, true);
  assert.equal(started.taskId, 'insp-task-1');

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
});

test('PointCloudMapView and LingtuMapPickerModal ground-clamp picking z and retain nav controls during 2D fallback', () => {
  const mapViewSrc = readFileSync(resolve(rootDir, 'src/components/PointCloudMapView.tsx'), 'utf8');
  const modalSrc = readFileSync(resolve(rootDir, 'src/components/LingtuMapPickerModal.tsx'), 'utf8');

  assert.match(mapViewSrc, /function resolvePickPlaneZ\(\)/);
  assert.match(mapViewSrc, /if \(state\.interactionMode === 'navigate'\) \{[\s\S]*resolvePickPlaneZ\(\)[\s\S]*intersectPlaneZ\(clientX, clientY, planeZ\)/);
  assert.match(mapViewSrc, /if \(state\.interactionMode === 'relocalize'[\s\S]*resolvePickPlaneZ\(\)[\s\S]*intersectPlaneZ\(e\.clientX, e\.clientY, groundZ\)/);
  assert.match(modalSrc, /const navGroundZ =/);
  assert.match(modalSrc, /z: navGroundZ/);
  assert.match(modalSrc, /resolveNavPickZ\(picked\.z\)/);
  assert.match(modalSrc, /\{navInteractive \? \(/);
  assert.match(modalSrc, /\{navInteractive && navController \? \(/);
});

test('continuous multi-point waypoint API matches LingTu /api/v1/navigation/waypoints/* & /plan/multi contract', async () => {
  const seen = [];
  const sampleMission = {
    active: true,
    task_id: 'wp-mission-42',
    state: 'EXECUTING',
    loop_mode: 'ping_pong',
    loop_count: 2,
    current_loop: 0,
    waypoint_count: 3,
    completed_waypoints: 1,
    skipped_waypoints: 0,
    current_index: 1,
    reverse_leg: false,
    returning_home: false,
    current_waypoint_id: 'wp-2',
    current_waypoint_label: '2',
    remaining_distance_m: 8.6,
    dwell_remaining_s: 0,
    reason: 'executing',
    waypoints: [
      { id: 'wp-1', label: '1', x: 1, y: 0, z: 0, pass_through: true, dwell_s: 0 },
      { id: 'wp-2', label: '2', x: 5, y: 0, z: 0, pass_through: false, dwell_s: 3 },
      { id: 'wp-3', label: '3', x: 5, y: 4, z: 0, pass_through: false, dwell_s: 0 },
    ],
    updated_at: 1797400000,
  };

  const mockTransport = async (method, url, body) => {
    seen.push({ method, url, body: body ? JSON.parse(body) : null });
    if (url.endsWith('/api/v1/lease')) {
      return { status: 200, body: JSON.stringify({ ok: true }) };
    }
    if (url.endsWith('/api/v1/navigation/plan/multi')) {
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          feasible: false,
          start_valid: true,
          reason: 'leg_1_blocked',
          elapsed_ms: 14.2,
          total_distance_m: 12.4,
          ordered_indices: [0, 1, 2],
          legs: [
            { leg_index: 0, feasible: true, distance_m: 4.1, path_start_index: 0, path_count: 2 },
            { leg_index: 1, feasible: false, reason: 'no_path', distance_m: 0, path_start_index: 2, path_count: 0 },
          ],
          path: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }],
        }),
      };
    }
    if (method === 'GET' && url.endsWith('/api/v1/navigation/waypoints')) {
      return { status: 200, body: JSON.stringify({ ok: true, active: true, mission: sampleMission, ts: 1797400001 }) };
    }
    if (method === 'POST' && url.endsWith('/api/v1/navigation/waypoints')) {
      return { status: 200, body: JSON.stringify({ ok: true, accepted: true, task_id: 'wp-mission-42', mission: sampleMission }) };
    }
    if (method === 'POST' && /\/api\/v1\/navigation\/waypoints\/(append|skip|jump|pause|resume|cancel)$/.test(url)) {
      const nextState = url.endsWith('/pause') ? 'PAUSED' : url.endsWith('/cancel') ? 'CANCELLED' : 'EXECUTING';
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          accepted: true,
          task_id: 'wp-mission-42',
          mission: { ...sampleMission, state: nextState, active: nextState !== 'CANCELLED' },
        }),
      };
    }
    return { status: 404, body: '' };
  };

  // 1. Multi-leg 3D preview
  const plan = await lingtuNav.previewLingtuMultiPlan(
    'http://192.168.1.25:5050',
    {
      waypoints: [
        { x: 1, y: 0, z: 0, passThrough: true },
        { x: 5, y: 0, z: 0, passThrough: false, dwell: 3 },
      ],
      closedLoop: true,
    },
    mockTransport,
  );
  assert.equal(plan.ok, true);
  assert.equal(plan.supported, true);
  assert.equal(plan.feasible, false);
  assert.equal(plan.legs.length, 2);
  assert.equal(plan.legs[1].feasible, false);
  assert.equal(plan.totalDistanceM, 12.4);

  // 2. Start continuous waypoint mission
  const started = await lingtuNav.startLingtuWaypointMission(
    'http://192.168.1.25:5050',
    {
      waypoints: [
        { x: 1, y: 0, z: 0, passThrough: true },
        { x: 5, y: 0, z: 0, passThrough: false, dwell: 3 },
        { x: 5, y: 4, z: 0 },
      ],
      loopMode: 'ping_pong',
      loopCount: 2,
      failurePolicy: 'skip',
      defaultSpeedMps: 0.8,
    },
    mockTransport,
  );
  assert.equal(started.ok, true);
  assert.equal(started.supported, true);
  assert.equal(started.taskId, 'wp-mission-42');
  assert.equal(started.mission?.active, true);
  const startReq = seen.find(item => item.method === 'POST' && item.url.endsWith('/api/v1/navigation/waypoints'));
  assert.equal(startReq.body.loop_mode, 'ping_pong');
  assert.equal(startReq.body.loop_count, 2);
  assert.equal(startReq.body.failure_policy, 'skip');
  assert.equal(startReq.body.default_speed_mps, 0.8);
  assert.equal(startReq.body.waypoints[0].pass_through, true);
  assert.equal(startReq.body.waypoints[1].pass_through, false);
  assert.equal(startReq.body.waypoints[1].dwell_s, 3);
  assert.equal(startReq.body.waypoints[2].pass_through, false);

  // 3. Read, append, skip, jump, pause, resume, cancel
  const polled = await lingtuNav.readLingtuWaypointMission('http://192.168.1.25:5050', mockTransport);
  assert.equal(polled.supported, true);
  assert.equal(polled.mission?.currentIndex, 1);

  const appended = await lingtuNav.appendLingtuWaypoints('http://192.168.1.25:5050', [{ x: 8, y: 4, z: 0 }], {}, mockTransport);
  assert.equal(appended.ok, true);

  const skipped = await lingtuNav.skipLingtuWaypoint('http://192.168.1.25:5050', 'operator_skip', mockTransport);
  assert.equal(skipped.ok, true);

  const jumped = await lingtuNav.jumpLingtuWaypoint('http://192.168.1.25:5050', 2, 'operator_jump', mockTransport);
  assert.equal(jumped.ok, true);
  const jumpReq = seen.find(item => item.url.endsWith('/api/v1/navigation/waypoints/jump'));
  assert.equal(jumpReq.body.target_index, 2);

  const paused = await lingtuNav.pauseLingtuWaypointMission('http://192.168.1.25:5050', 'operator_pause', mockTransport);
  assert.equal(paused.mission?.paused, true);
  const resumed = await lingtuNav.resumeLingtuWaypointMission('http://192.168.1.25:5050', 'operator_resume', mockTransport);
  assert.equal(resumed.ok, true);
  const cancelled = await lingtuNav.cancelLingtuWaypointMission('http://192.168.1.25:5050', 'operator_cancel', mockTransport);
  assert.equal(cancelled.mission?.active, false);

  // 4. Legacy gateway returns supported=false cleanly on 404
  const legacyAck = await lingtuNav.startLingtuWaypointMission(
    'http://192.168.1.25:5050',
    { waypoints: [{ x: 1, y: 0 }] },
    async (_m, url) => (url.endsWith('/lease') ? { status: 200, body: '{"ok":true}' } : { status: 404, body: '' }),
  );
  assert.equal(legacyAck.ok, false);
  assert.equal(legacyAck.supported, false);

  // 5. Embedded waypoint_mission in /api/v1/navigation/status is parsed cleanly
  const parsedNav = lingtuNav.parseLingtuNavStatus({
    task: { state: 'EXECUTING', task_id: 'wp-mission-42' },
    waypoint_mission: sampleMission,
  });
  assert.equal(parsedNav?.waypointMission?.taskId, 'wp-mission-42');
  assert.equal(parsedNav?.waypointMission?.active, true);
});

test('optimizeWaypointOrder reduces path length with NN + 2-opt and exploration + glass avoidance cues work cleanly', async () => {
  const unordered = [
    { id: 'far', x: 10, y: 0, z: 0 },
    { id: 'near', x: 1, y: 0, z: 0 },
    { id: 'mid', x: 5, y: 0, z: 0 },
    { id: 'mid2', x: 7, y: 0, z: 0 },
  ];
  const ordered = lingtuNav.optimizeWaypointOrder(unordered, { x: 0, y: 0, z: 0 }, false);
  assert.deepEqual(Array.from(ordered, p => p.id), ['near', 'mid', 'mid2', 'far']);

  // GlassGuard & dead-end avoidance cues
  const glassSnap = lingtuNav.parseLingtuAvoidanceSnapshot({
    nav_status: {
      last_local: { near_field_stop: true, final_safety: { stopped: true, reason: 'glass_wall' } },
      glass_guard: { confirmed_planes: 1 },
    },
  });
  assert.equal(lingtuNav.formatAvoidanceCue(glassSnap, true)?.label, '前方玻璃停障');

  const deadEndSnap = lingtuNav.parseLingtuAvoidanceSnapshot({
    nav_status: {
      last_local: { near_field_stop: false, final_safety: { stopped: true, reason: 'dead_end' } },
      teleop_avoid: { dead_end_latched: true },
    },
  });
  assert.equal(lingtuNav.formatAvoidanceCue(deadEndSnap, true)?.label, '前方通道受阻');

  // Exploration + directed exploration HTTP contract
  const expCalls = [];
  const expTransport = async (method, url, body) => {
    expCalls.push({ method, url, body: body ? JSON.parse(body) : null });
    if (url.endsWith('/exploration/status')) {
      return { status: 200, body: JSON.stringify({ available: true, backend: 'tare', exploring: true, frontier_count: 7 }) };
    }
    return { status: 200, body: JSON.stringify({ ok: true, accepted: true, run_id: 'exp-1' }) };
  };
  const expStart = await lingtuNav.startLingtuExploration('http://192.168.1.25:5050', { mapId: 'office' }, expTransport);
  assert.equal(expStart.ok, true);
  const expStatus = await lingtuNav.readLingtuExplorationStatus('http://192.168.1.25:5050', expTransport);
  assert.equal(expStatus?.exploring, true);
  assert.equal(expStatus?.frontierCount, 7);
  const directed = await lingtuNav.sendLingtuDirectedExploration('http://192.168.1.25:5050', { x: 6, y: -2, ttlS: 45 }, expTransport);
  assert.equal(directed.ok, true);
  const cleared = await lingtuNav.clearLingtuDirectedExploration('http://192.168.1.25:5050', 'operator_clear', expTransport);
  assert.equal(cleared.ok, true);
  const expStop = await lingtuNav.stopLingtuExploration('http://192.168.1.25:5050', 'operator_stop', expTransport);
  assert.equal(expStop.ok, true);
  assert.ok(expCalls.some(c => c.url.endsWith('/api/v1/explore/directed') && c.body.ttl_s === 45));
  assert.ok(expCalls.some(c => c.url.endsWith('/api/v1/explore/directed/clear')));
});

test('No-Go zones parse LingTu 3D AABB bounds and support PUT/DELETE /api/v1/maps/:name/no_go', async () => {
  const parsed = lingtuNav.parseLingtuNoGoZones({
    regions: [
      {
        region_id: 'stairs_north',
        region_label: '北侧楼梯口',
        min_x: 1.5,
        min_y: -2.0,
        min_z: -1.0,
        max_x: 3.5,
        max_y: 0.5,
        max_z: 2.5,
      },
      {
        id: 'glass_lobby',
        name: '玻璃大厅',
        bounds: { min: [-4, 2, -1], max: [-1, 5, 2] },
      },
    ],
  });
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].id, 'stairs_north');
  assert.equal(parsed[0].name, '北侧楼梯口');
  assert.equal(parsed[0].points.length, 4);
  assert.deepEqual(
    Array.from(parsed[0].points, p => [p.x, p.y]),
    [[1.5, -2.0], [3.5, -2.0], [3.5, 0.5], [1.5, 0.5]],
  );
  assert.equal(parsed[1].id, 'glass_lobby');
  assert.equal(parsed[1].points.length, 4);
  assert.deepEqual(
    Array.from(parsed[1].points, p => [p.x, p.y]),
    [[-4, 2], [-1, 2], [-1, 5], [-4, 5]],
  );

  const seen = [];
  const transport = async (method, url, body) => {
    seen.push({ method, url, body: body ? JSON.parse(body) : null });
    if (url.endsWith('/api/v1/lease')) return { status: 200, body: '{"ok":true}' };
    if (method === 'PUT' && url.includes('/api/v1/maps/lab/no_go')) {
      return { status: 200, body: JSON.stringify({ ok: true, region_id: 'nogo_1' }) };
    }
    if (method === 'DELETE' && url.includes('/no_go/stairs_north')) {
      return { status: 404, body: '' };
    }
    if (method === 'DELETE' && url.includes('region_id=stairs_north')) {
      return { status: 200, body: JSON.stringify({ ok: true }) };
    }
    return { status: 404, body: '' };
  };

  const saved = await lingtuNav.saveLingtuNoGoZone(
    'http://192.168.1.25:5050',
    'lab',
    {
      id: 'nogo_1',
      label: '玻璃幕墙',
      cornerA: { x: 4.0, y: 1.0, z: 0.2 },
      cornerB: { x: 2.0, y: -1.5, z: 0.2 },
      expectedContentEpoch: 9,
    },
    transport,
  );
  assert.equal(saved.ok, true);
  const putReq = seen.find(c => c.method === 'PUT');
  assert.ok(putReq);
  assert.equal(putReq.body.region_id, 'nogo_1');
  assert.equal(putReq.body.region_label, '玻璃幕墙');
  assert.equal(putReq.body.expected_content_epoch, 9);
  assert.equal(putReq.body.min_x, 2.0);
  assert.equal(putReq.body.max_x, 4.0);
  assert.equal(putReq.body.min_y, -1.5);
  assert.equal(putReq.body.max_y, 1.0);

  const removed = await lingtuNav.deleteLingtuNoGoZone(
    'http://192.168.1.25:5050',
    'lab',
    'stairs_north',
    9,
    transport,
  );
  assert.equal(removed.ok, true);
  assert.ok(seen.some(c => c.method === 'DELETE' && c.url.includes('/no_go/stairs_north?expected_content_epoch=9')));
  assert.ok(seen.some(c => c.method === 'DELETE' && c.url.includes('region_id=stairs_north&expected_content_epoch=9')));
});

test('P0-06: shared client ID, renewLingtuLease, inspection client_id body, and 60s auto-renewal during active tasks', async () => {
  assert.equal(lingtuNav.DEFAULT_NAV_CLIENT_ID, lingtuControl.DEFAULT_LINGTU_CLIENT_ID);

  // 1. renewLingtuLease posts action=renew with client_id and ttl.
  const leaseCalls = [];
  const renewAck = await lingtuNav.renewLingtuLease(
    'http://192.168.1.25:5050',
    'doso-app',
    180,
    async (method, url, body) => {
      leaseCalls.push({ method, url, body: JSON.parse(body) });
      return { status: 200, body: JSON.stringify({ ok: true, status: 'renewed', remaining_s: 180 }) };
    },
  );
  assert.equal(renewAck.ok, true);
  assert.equal(leaseCalls.length, 1);
  assert.equal(leaseCalls[0].method, 'POST');
  assert.equal(leaseCalls[0].url, 'http://192.168.1.25:5050/api/v1/lease');
  assert.deepEqual(leaseCalls[0].body, { action: 'renew', client_id: 'doso-app', ttl: 180, ttl_s: 180 });

  // 2. Inspection start/pause/resume/cancel include client_id in request body.
  const inspBodies = [];
  const inspTransport = async (_m, url, body) => {
    if (body) inspBodies.push({ url, body: JSON.parse(body) });
    return { status: 200, body: JSON.stringify({ ok: true, accepted: true, task_id: 'it-1' }) };
  };
  await lingtuNav.startLingtuInspectionTask('http://192.168.1.25:5050', { routeId: 'r1', mapId: 'm1' }, inspTransport);
  await lingtuNav.resumeLingtuInspectionTask('http://192.168.1.25:5050', 'it-1', 'resume', inspTransport);
  const inspStart = inspBodies.find(b => b.url.endsWith('/api/v1/inspection/tasks'));
  const inspResume = inspBodies.find(b => b.url.endsWith('/api/v1/inspection/tasks/it-1/resume'));
  assert.equal(inspStart?.body.client_id, 'doso-app');
  assert.equal(inspResume?.body.client_id, 'doso-app');

  // 3. useLingtuNavigation schedules 60s lease renewal when any task is active (PLANNING / RECOVERING / waypoint / inspection / explore).
  const states = [], refs = [], memos = [], callbacks = [], effects = [];
  let sIdx = 0, rIdx = 0, mIdx = 0, cIdx = 0, eIdx = 0;
  const intervals = [];
  const depsChanged = (prev, next) => (
    !prev || !next || prev.length !== next.length || next.some((d, k) => !Object.is(d, prev[k]))
  );
  const reactStub = {
    useState(init) { const i = sIdx++; if (!(i in states)) states[i] = typeof init === 'function' ? init() : init; return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }]; },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(fn, deps) { const i = mIdx++; if (!(i in memos) || depsChanged(memos[i].deps, deps)) memos[i] = { deps, value: fn() }; return memos[i].value; },
    useCallback(fn, deps) { const i = cIdx++; if (!(i in callbacks) || depsChanged(callbacks[i].deps, deps)) callbacks[i] = { deps, value: fn }; return callbacks[i].value; },
    useEffect(fn, deps) {
      const i = eIdx++; const prev = effects[i];
      if (!prev || depsChanged(prev.deps, deps)) { prev?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; }
    },
  };
  const hookSource = readFileSync(resolve(rootDir, 'src/features/control/useLingtuNavigation.ts'), 'utf8');
  const compiledHook = ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const hookMod = { exports: {} };
  vm.runInNewContext(compiledHook, {
    module: hookMod, exports: hookMod.exports, URL, Date, Set, Map, Math, Number, JSON, Promise, AbortController,
    setTimeout, clearTimeout,
    setInterval(fn, ms) {
      const entry = { id: intervals.length + 1, fn, ms, active: true };
      intervals.push(entry);
      return entry.id;
    },
    clearInterval(id) {
      const hit = intervals.find(it => it.id === id);
      if (hit) hit.active = false;
    },
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
      if (name === '../../services/lingtuControl') return lingtuControl;
      if (name === '../../services/lingtuFollow') return lingtuFollow;
      if (name === '../../services/lingtuNavigation') return lingtuNav;
      throw new Error(`Unexpected hook dep: ${name}`);
    },
  });

  let navTaskState = 'IDLE';
  const renewRequests = [];
  const ddsSnapshotBody = {
    nav_endpoint: {
      last_local: { near_field_stop: false, final_safety: { stopped: true, reason: 'glass_wall' }, path_found: false },
      glass_shield: { glass_guard_planes: 2, specular_planes: 0, caution_zones: 0, proprio_barriers: 0 },
      local_map: { occupied_cells: 18 },
    },
  };
  const transport = async (method, url, body) => {
    if (url.endsWith('/api/v1/lease') && method === 'POST') {
      renewRequests.push(JSON.parse(body));
      return { status: 200, body: JSON.stringify({ ok: true, status: 'renewed' }) };
    }
    if (url.endsWith('/api/v1/navigation/status')) {
      return { status: 200, body: JSON.stringify({ task: { state: navTaskState, task_id: 'nav-7' } }) };
    }
    if (url.endsWith('/api/v1/navigation/dds_snapshot')) {
      return { status: 200, body: JSON.stringify(ddsSnapshotBody) };
    }
    if (url.endsWith('/api/v1/exploration/status')) {
      return { status: 200, body: JSON.stringify({ available: true, exploring: false }) };
    }
    if (url.endsWith('/api/v1/navigation/waypoints')) {
      return { status: 200, body: JSON.stringify({ ok: true, mission: null }) };
    }
    if (url.endsWith('/api/v1/inspection/status')) {
      return { status: 200, body: JSON.stringify({ status: { state: 'idle' } }) };
    }
    if (url.endsWith('/api/v1/path')) {
      return { status: 200, body: JSON.stringify({ global_path: [], local_path: [] }) };
    }
    return { status: 200, body: JSON.stringify({ ok: true }) };
  };

  let epochMutatedCalls = 0;
  let hookOpts = {
    available: true,
    appActive: true,
    origin: 'http://192.168.1.25:5050',
    mode: 'nav',
    activeMapName: 'lab',
    activeMapContentEpoch: 5,
    mapOpen: false,
    estopActive: false,
    robotPose: { x: 0, y: 0, z: 0.4, yaw: 0 },
    transport,
    onMapEpochMutated: () => { epochMutatedCalls += 1; },
  };
  const render = (overrides = {}) => {
    hookOpts = { ...hookOpts, ...overrides };
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    return hookMod.exports.useLingtuNavigation(hookOpts);
  };
  const flushAsync = async () => {
    await Promise.resolve();
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
  };

  // IDLE -> no 60s lease renewal interval yet, but avoidanceCue IS active in nav mode!
  let nav = render();
  await flushAsync();
  nav = render();
  assert.equal(nav.taskActive, false);
  assert.equal(intervals.filter(it => it.active && it.ms === 60_000).length, 0);
  assert.equal(nav.avoidanceCue?.label, '前方玻璃停障', 'P0-07: nav mode must expose glass avoidance cue');

  // Switch to explore mode -> avoidanceCue is ALSO active in explore mode!
  nav = render({ mode: 'explore' });
  await flushAsync();
  nav = render({ mode: 'explore' });
  assert.equal(nav.avoidanceCue?.label, '前方玻璃停障', 'P0-07: explore mode must expose glass avoidance cue');

  // Switch back to nav with PLANNING state -> taskActive=true (P1-01) and 60s renew interval starts!
  navTaskState = 'PLANNING';
  nav = render({ mode: 'nav' });
  await flushAsync();
  nav = render({ mode: 'nav' });
  assert.equal(nav.navStatus?.taskState, 'PLANNING');
  assert.equal(nav.taskActive, true, 'P1-01: PLANNING must keep taskActive=true');
  const renewInterval = intervals.find(it => it.active && it.ms === 60_000);
  assert.ok(renewInterval, 'P0-06: active task must register 60s lease renewal interval');
  renewInterval.fn();
  await flushAsync();
  assert.equal(renewRequests.length, 1);
  assert.equal(renewRequests[0].action, 'renew');
  assert.equal(renewRequests[0].client_id, 'doso-app');
  assert.equal(renewRequests[0].ttl, 180);

  // RECOVERING keeps taskActive=true; SUCCESS normalizes to SUCCEEDED and stops 60s renew.
  navTaskState = 'RECOVERING';
  const navPoll = intervals.find(it => it.active && it.ms === 1_000);
  navPoll.fn();
  await flushAsync();
  nav = render({ mode: 'nav' });
  assert.equal(nav.navStatus?.taskState, 'RECOVERING');
  assert.equal(nav.taskActive, true, 'P1-01: RECOVERING must keep taskActive=true');

  navTaskState = 'SUCCESS';
  navPoll.fn();
  await flushAsync();
  nav = render({ mode: 'nav' });
  assert.equal(nav.navStatus?.taskState, 'SUCCEEDED');
  assert.equal(nav.taskActive, false);
  assert.equal(intervals.filter(it => it.active && it.ms === 60_000).length, 0);

  // No-Go save & remove invoke onMapEpochMutated and track returned content_epoch for consecutive edits.
  const noGoEpochsSent = [];
  const noGoTransport = async (method, url, body) => {
    if (method === 'PUT' && url.includes('/no_go')) {
      const parsed = JSON.parse(body);
      noGoEpochsSent.push(parsed.expected_content_epoch);
      return { status: 200, body: JSON.stringify({ ok: true, content_epoch: parsed.expected_content_epoch + 1 }) };
    }
    if (method === 'DELETE' && url.includes('/no_go')) {
      return { status: 200, body: JSON.stringify({ ok: true, content_epoch: 7 }) };
    }
    return { status: 200, body: JSON.stringify({ ok: true, regions: [], pois: [], routes: [] }) };
  };
  nav = render({ transport: noGoTransport });
  const ack1 = await nav.saveNoGoZone({ label: '禁区1', cornerA: { x: 0, y: 0 }, cornerB: { x: 2, y: 2 } });
  const ack2 = await nav.saveNoGoZone({ label: '禁区2', cornerA: { x: 3, y: 3 }, cornerB: { x: 5, y: 5 } });
  const ackDel = await nav.removeNoGoZone('nogo-1');
  assert.equal(ack1.ok, true);
  assert.equal(ack2.ok, true);
  assert.equal(ackDel.ok, true);
  assert.deepEqual(noGoEpochsSent, [5, 6], 'consecutive No-Go edits must advance local epoch without waiting');
  assert.equal(epochMutatedCalls, 3, 'saveNoGoZone/removeNoGoZone must call onMapEpochMutated');

  for (const eff of effects) eff?.cleanup?.();
});

test('P0-07: parseLingtuAvoidanceSnapshot parses Rust gateway nav_endpoint, traversability_endpoint, glass_shield, and final_safety.reason', () => {
  const glassStop = lingtuNav.parseLingtuAvoidanceSnapshot({
    schema_version: 'lingtu.navigation.dds_snapshot.v1',
    nav_endpoint: {
      last_local: {
        near_field_stop: false,
        final_safety: { stopped: true, reason: 'glass_barrier_stop' },
        path_found: false,
        local_path_points: 0,
      },
      glass_shield: {
        glass_guard_enabled: true,
        glass_guard_planes: 1,
        specular_planes: 0,
        caution_zones: 0,
        proprio_barriers: 0,
      },
      local_map: { occupied_cells: 27 },
      native_product: { product: 'lingtu' },
    },
    traversability_endpoint: {
      exploration_map: { occupied_cells: 99 },
    },
  });
  assert.ok(glassStop);
  assert.equal(glassStop.safetyStopped, true);
  assert.equal(glassStop.glassDetected, true);
  assert.equal(glassStop.occupiedCells, 27);
  assert.equal(lingtuNav.formatAvoidanceCue(glassStop, true)?.label, '前方玻璃停障');

  // Glass caution zone without hard stop -> 前方玻璃避让
  const glassYield = lingtuNav.parseLingtuAvoidanceSnapshot({
    nav_endpoint: {
      last_local: { near_field_stop: false, final_safety: { stopped: false, reason: '' }, path_found: true, local_path_points: 10 },
      glass_shield: { glass_guard_planes: 0, specular_planes: 0, caution_zones: 1, proprio_barriers: 0 },
    },
  });
  assert.equal(glassYield?.glassDetected, true);
  assert.equal(lingtuNav.formatAvoidanceCue(glassYield, true)?.label, '前方玻璃避让');

  // Proprio barrier / dead_end / reverse_yield via last_local reasons + traversability_endpoint fallback
  const deadEnd = lingtuNav.parseLingtuAvoidanceSnapshot({
    nav_endpoint: {
      last_local: { near_field_stop: false, final_safety: { stopped: true, reason: 'dead_end_latched' } },
    },
    traversability_endpoint: {
      exploration_map: { occupied_cells: 64 },
    },
  });
  assert.equal(deadEnd?.deadEndLatched, true);
  assert.equal(deadEnd?.occupiedCells, 64);
  assert.equal(lingtuNav.formatAvoidanceCue(deadEnd, true)?.label, '前方通道受阻');

  const reverseYield = lingtuNav.parseLingtuAvoidanceSnapshot({
    nav_endpoint: {
      last_local: { near_field_stop: false, reason: 'reverse_yield_active', final_safety: { stopped: false } },
    },
  });
  assert.equal(reverseYield?.reverseYielding, true);
  assert.equal(lingtuNav.formatAvoidanceCue(reverseYield, true)?.label, '避障主动退让');
});

test('P0-09: previewLingtuGoal rejects preview_infeasible and feasible:false immediately without calling /plan', async () => {
  // 1. goal_candidate returns 200 status=preview_infeasible -> MUST NOT call /plan and MUST return reachable:false + empty path!
  const calls1 = [];
  const preview1 = await lingtuNav.previewLingtuGoal(
    'http://192.168.1.25:5050',
    { x: 9.5, y: 2.0 },
    async (method, url, body) => {
      calls1.push({ method, url, body: JSON.parse(body) });
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          status: 'preview_infeasible',
          preview: { ok: true, feasible: false, reason: 'no_path', path: [], distance_m: 0 },
          reasons: ['no_path'],
        }),
      };
    },
  );
  assert.equal(calls1.length, 1, 'must NOT fall back to /plan on preview_infeasible');
  assert.equal(calls1[0].url, 'http://192.168.1.25:5050/api/v1/navigation/goal_candidate');
  assert.equal('z' in calls1[0].body, false, 'P1-01: omitted z must not be hardcoded to 0');
  assert.equal(preview1.ok, true);
  assert.equal(preview1.reachable, false);
  assert.deepEqual([...preview1.pathPoints], []);
  assert.equal(preview1.distanceM, null);
  assert.ok(preview1.reason && preview1.reason.length > 0);

  // 2. goal_candidate returns preview.feasible=false even without status=preview_infeasible -> immediately unreachable!
  const calls2 = [];
  const preview2 = await lingtuNav.previewLingtuGoal(
    'http://192.168.1.25:5050',
    { x: 4.0, y: 1.0, z: 3.2 },
    async (_m, url, body) => {
      calls2.push({ url, body: JSON.parse(body) });
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          status: 'ok',
          preview: { ok: true, feasible: false, reason: 'goal_in_no_go', path: [] },
        }),
      };
    },
  );
  assert.equal(calls2.length, 1);
  assert.equal(calls2[0].body.z, 3.2, 'explicit finite z must be preserved');
  assert.equal(preview2.reachable, false);
  assert.deepEqual([...preview2.pathPoints], []);
  assert.equal(preview2.reason, '目标点位于禁行区内');

  // 3. Fallback /plan returning 200 { ok: true, feasible: false } MUST return reachable:false!
  const calls3 = [];
  const preview3 = await lingtuNav.previewLingtuGoal(
    'http://192.168.1.25:5050',
    { x: 6.0, y: 6.0 },
    async (_m, url) => {
      calls3.push(url);
      if (url.endsWith('/goal_candidate')) return { status: 404, body: '' };
      return {
        status: 200,
        body: JSON.stringify({ ok: true, feasible: false, reason: 'goal_blocked', path: [], distance_m: 0 }),
      };
    },
  );
  assert.equal(calls3.length, 2);
  assert.equal(preview3.reachable, false);
  assert.deepEqual([...preview3.pathPoints], []);
  assert.equal(preview3.distanceM, null);
});

test('P1-01: task states, 35s+ global relocalize + 202 async, omit missing z, and 409 source_epoch_mismatch mapping', async () => {
  // 1. normalizeNavTaskState preserves PLANNING, RECOVERING, and maps SUCCESS -> SUCCEEDED.
  assert.equal(lingtuNav.normalizeNavTaskState('PLANNING'), 'PLANNING');
  assert.equal(lingtuNav.normalizeNavTaskState('RECOVERING'), 'RECOVERING');
  assert.equal(lingtuNav.normalizeNavTaskState('SUCCESS'), 'SUCCEEDED');
  assert.equal(lingtuNav.normalizeNavTaskState('SUCCEEDED'), 'SUCCEEDED');

  // 2. triggerLingtuGlobalRelocalize uses >= 35s timeout and accepts 202 async responses.
  const relocTimeouts = [];
  const asyncReloc = await lingtuNav.triggerLingtuGlobalRelocalize(
    'http://192.168.1.25:5050',
    async (_m, _url, _body, timeoutMs) => {
      relocTimeouts.push(timeoutMs);
      return { status: 202, body: JSON.stringify({ accepted: true, operation_id: 'reloc-async-9' }) };
    },
    'office_3f',
  );
  assert.equal(asyncReloc.ok, true);
  assert.equal(asyncReloc.taskId, 'reloc-async-9');
  assert.ok(relocTimeouts[0] >= 35_000, `expected global relocalize timeout >= 35000ms, got ${relocTimeouts[0]}`);

  // 3. Omitting z does NOT hardcode z:0 across goal, POI, route, waypoint, and directed explore payloads.
  const bodies = {};
  const zTransport = async (_m, url, body) => {
    if (body) bodies[url] = JSON.parse(body);
    return { status: 200, body: JSON.stringify({ ok: true, accepted: true }) };
  };
  await lingtuNav.dispatchLingtuGoal('http://192.168.1.25:5050', { x: 1, y: 2 }, zTransport);
  await lingtuNav.saveLingtuPoi('http://192.168.1.25:5050', 'lab', { name: 'P1', x: 1, y: 2 }, zTransport);
  await lingtuNav.saveLingtuInspectionRoute('http://192.168.1.25:5050', {
    name: 'R1', mapId: 'lab', points: [{ x: 1, y: 2 }, { x: 3, y: 4, z: 2.5 }],
  }, zTransport);
  await lingtuNav.sendLingtuDirectedExploration('http://192.168.1.25:5050', { x: 5, y: 6 }, zTransport);
  const wpItems = lingtuNav.buildWaypointMissionItems([{ x: 1, y: 2 }, { x: 3, y: 4, z: 0 }]);

  assert.equal('z' in bodies['http://192.168.1.25:5050/api/v1/navigation/goal'], false);
  assert.equal('z' in bodies['http://192.168.1.25:5050/api/v1/maps/lab/pois'], false);
  assert.equal('z' in bodies['http://192.168.1.25:5050/api/v1/inspection/routes'].points[0], false);
  assert.equal(bodies['http://192.168.1.25:5050/api/v1/inspection/routes'].points[1].z, 2.5);
  assert.equal('z' in bodies['http://192.168.1.25:5050/api/v1/explore/directed'], false);
  assert.equal('z' in wpItems[0], false);
  assert.equal(wpItems[1].z, 0, 'explicit finite z=0 must still be preserved');

  // 4. 409 source_epoch_mismatch (and 400 fallback) maps gracefully for save/delete No-Go.
  const saveConflict = await lingtuNav.saveLingtuNoGoZone(
    'http://192.168.1.25:5050',
    'lab',
    { cornerA: { x: 0, y: 0 }, cornerB: { x: 2, y: 2 }, expectedContentEpoch: 4 },
    async () => ({ status: 409, body: JSON.stringify({ ok: false, reason_code: 'source_epoch_mismatch', content_epoch: 5 }) }),
  );
  assert.equal(saveConflict.ok, false);
  assert.equal(saveConflict.message, '地图已更新，请重试');
  assert.equal(saveConflict.contentEpoch, 5);

  const delConflict = await lingtuNav.deleteLingtuNoGoZone(
    'http://192.168.1.25:5050',
    'lab',
    'z1',
    4,
    async () => ({ status: 409, body: JSON.stringify({ ok: false, reason_code: 'source_epoch_mismatch', detail: 'stale epoch' }) }),
  );
  assert.equal(delConflict.ok, false);
  assert.equal(delConflict.message, '地图已更新，请重试');
});

test('P1-11: lingtuFollow APIs send X-Client-Id/client_id, auto-start blackbox on 409, and degrade cleanly on 404/405/501', async () => {
  const origin = 'http://192.168.1.25:5050';

  // 1. Visual follow status, start, stop (including fallback from stop_active -> /visual_servo stop).
  const reqs = [];
  const followTransport = async (method, url, body) => {
    reqs.push({ method, url, body: body ? JSON.parse(body) : null });
    if (method === 'GET' && url.includes('/api/v1/follow/status')) {
      return {
        status: 200,
        body: JSON.stringify({
          mode: 'follow',
          state: 'following',
          follow_available: true,
          detector_ready: true,
          follow_task_id: 'ft-42',
          product_session_id: 'ps-9',
          target: 'person',
          target_visible: true,
          distance_m: 1.8,
          desired_distance_m: 1.5,
        }),
      };
    }
    if (method === 'POST' && url.endsWith('/api/v1/visual_servo')) {
      const parsed = JSON.parse(body);
      if (parsed.mode === 'follow') {
        return {
          status: 200,
          body: JSON.stringify({ ok: true, accepted: true, mode: 'follow', state: 'selecting', follow_task_id: 'ft-43', follow_available: true }),
        };
      }
      return { status: 200, body: JSON.stringify({ ok: true, accepted: true, mode: 'stop' }) };
    }
    if (method === 'POST' && url.endsWith('/api/v1/follow/stop_active')) {
      return { status: 404, body: '{}' };
    }
    if (method === 'POST' && url.includes('/api/v1/follow/ft-43/cancel')) {
      return { status: 405, body: '{}' };
    }
    return { status: 404, body: '{}' };
  };

  const st = await lingtuFollow.readLingtuFollowStatus(origin, followTransport);
  assert.equal(st.supported, true);
  assert.equal(st.available, true);
  assert.equal(st.active, true);
  assert.equal(st.followTaskId, 'ft-42');
  assert.equal(st.label, '跟随中');
  assert.ok(reqs[0].url.includes('client_id=doso-app'));

  const startAck = await lingtuFollow.startLingtuFollow(origin, { target: 'person' }, followTransport);
  assert.equal(startAck.ok, true);
  assert.equal(startAck.supported, true);
  assert.equal(startAck.followTaskId, 'ft-43');
  assert.equal(reqs[1].body.client_id, 'doso-app');
  assert.equal(reqs[1].body.mode, 'follow');

  const stopAck = await lingtuFollow.stopLingtuFollow(origin, { followTaskId: 'ft-43', productSessionId: 'ps-9' }, followTransport);
  assert.equal(stopAck.ok, true);
  assert.equal(stopAck.supported, true);
  assert.equal(reqs[reqs.length - 1].url, `${origin}/api/v1/visual_servo`);
  assert.equal(reqs[reqs.length - 1].body.mode, 'stop');
  assert.equal(reqs[reqs.length - 1].body.client_id, 'doso-app');

  // 2. X-Client-Id propagation via createFetchTransport when using default transport path.
  const fetchHeaders = [];
  const customFetchTransport = lingtuControl.createFetchTransport(async (_url, init) => {
    fetchHeaders.push(init.headers);
    return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ ok: true, name: 'floor2' }) };
  }, undefined, 'doso-app');
  const renameHeaderAck = await lingtuFollow.renameLingtuSavedMap(origin, 'floor1', 'floor2', undefined, customFetchTransport);
  assert.equal(renameHeaderAck.ok, true);
  assert.equal(fetchHeaders[0]['X-Client-Id'], 'doso-app');

  // 3. Map delete & rename (legacy /api/v1/map/rename fallback + 404 map_not_found keeps supported=true).
  const mapCalls = [];
  const mapTransport = async (method, url, body) => {
    mapCalls.push({ method, url, body: body ? JSON.parse(body) : null });
    if (method === 'DELETE' && url.includes('/api/v1/maps/ghost')) {
      return { status: 404, body: JSON.stringify({ ok: false, error: 'map_not_found' }) };
    }
    if (method === 'DELETE' && url.includes('/api/v1/maps/old_map')) {
      return { status: 200, body: JSON.stringify({ ok: true }) };
    }
    if (method === 'POST' && url.endsWith('/api/v1/maps/map_a/rename')) {
      return { status: 404, body: '' };
    }
    if (method === 'POST' && url.endsWith('/api/v1/map/rename')) {
      return { status: 200, body: JSON.stringify({ ok: true, new_name: 'map_b' }) };
    }
    return { status: 501, body: '{}' };
  };
  const delMissing = await lingtuFollow.deleteLingtuSavedMap(origin, 'ghost', undefined, mapTransport);
  assert.equal(delMissing.ok, false);
  assert.equal(delMissing.supported, true, '404 map_not_found is domain error, not unsupported route');
  const delOk = await lingtuFollow.deleteLingtuSavedMap(origin, 'old_map', undefined, mapTransport);
  assert.equal(delOk.ok, true);
  assert.ok(mapCalls[1].url.includes('client_id=doso-app'));

  const renOk = await lingtuFollow.renameLingtuSavedMap(origin, 'map_a', 'map_b', undefined, mapTransport);
  assert.equal(renOk.ok, true);
  assert.equal(renOk.name, 'map_b');
  assert.equal(mapCalls[mapCalls.length - 1].body.from, 'map_a');
  assert.equal(mapCalls[mapCalls.length - 1].body.new_name, 'map_b');
  assert.equal(mapCalls[mapCalls.length - 1].body.client_id, 'doso-app');

  // 4. Blackbox save auto-starts on 409 blackbox_inactive and retries cleanly.
  const bbCalls = [];
  let bbActive = false;
  const bbTransport = async (method, url, body) => {
    bbCalls.push({ method, url, body: body ? JSON.parse(body) : null });
    if (url.endsWith('/api/v1/recordings/blackbox/save')) {
      if (!bbActive) {
        return { status: 409, body: JSON.stringify({ ok: false, error: 'blackbox_inactive' }) };
      }
      return { status: 200, body: JSON.stringify({ ok: true, session_id: 'bb-01', t_ns: 123456 }) };
    }
    if (url.endsWith('/api/v1/recordings/blackbox/start')) {
      bbActive = true;
      return { status: 200, body: JSON.stringify({ ok: true, active: true }) };
    }
    return { status: 404, body: '' };
  };
  const bbAck = await lingtuFollow.saveLingtuBlackbox(origin, { note: 'slip_check', beforeS: 45, afterS: 5 }, bbTransport);
  assert.equal(bbAck.ok, true);
  assert.equal(bbAck.supported, true);
  assert.equal(bbAck.message, '已存黑匣子');
  assert.equal(bbAck.sessionId, 'bb-01');
  assert.equal(bbCalls.length, 3, '409 blackbox_inactive must trigger /start then retry /save');
  assert.equal(bbCalls[0].body.client_id, 'doso-app');

  // 5. Inspection schedules & reports + graceful 404/405/501 unsupported degradation across all APIs.
  const inspTransport = async (_m, url) => {
    if (url.includes('/api/v1/inspection/schedules')) {
      return {
        status: 200,
        body: JSON.stringify({
          scheduler_running: true,
          schedules: [{ id: 'sch-1', name: '早巡', route_id: 'r1', map_id: 'lab', local_time: '08:30', frequency: 'daily', enabled: true }],
        }),
      };
    }
    if (url.includes('/api/v1/inspection/tasks?')) {
      return {
        status: 200,
        body: JSON.stringify({
          tasks: [{ task_id: 't-1', route_id: 'r1', map_id: 'lab', state: 'succeeded', summary: { total_points: 4, evidence_count: 3, timeline_events: 8 } }],
        }),
      };
    }
    if (url.includes('/api/v1/inspection/evidence')) {
      return { status: 200, body: JSON.stringify({ count: 3, evidence: [{ id: 'ev-1' }, { id: 'ev-2' }, { id: 'ev-3' }] }) };
    }
    return { status: 404, body: '' };
  };
  const scheds = await lingtuFollow.readLingtuInspectionSchedules(origin, undefined, inspTransport);
  assert.equal(scheds.ok, true);
  assert.equal(scheds.schedulerRunning, true);
  assert.equal(scheds.schedules.length, 1);
  assert.equal(scheds.schedules[0].name, '早巡');

  const reps = await lingtuFollow.readLingtuInspectionReports(origin, { mapId: 'lab' }, inspTransport);
  assert.equal(reps.ok, true);
  assert.equal(reps.reports.length, 1);
  assert.equal(reps.reports[0].completedPoints, 4);
  assert.equal(reps.evidenceCount, 3);

  for (const status of [404, 405, 501]) {
    const unsupported = async () => ({ status, body: '' });
    assert.equal((await lingtuFollow.readLingtuFollowStatus(origin, unsupported)).supported, false);
    assert.equal((await lingtuFollow.startLingtuFollow(origin, undefined, unsupported)).supported, false);
    assert.equal((await lingtuFollow.stopLingtuFollow(origin, undefined, unsupported)).supported, false);
    assert.equal((await lingtuFollow.deleteLingtuSavedMap(origin, 'lab', undefined, unsupported)).supported, false);
    assert.equal((await lingtuFollow.renameLingtuSavedMap(origin, 'a', 'b', undefined, unsupported)).supported, false);
    assert.equal((await lingtuFollow.saveLingtuBlackbox(origin, undefined, unsupported)).supported, false);
    assert.equal((await lingtuFollow.readLingtuInspectionSchedules(origin, undefined, unsupported)).supported, false);
    assert.equal((await lingtuFollow.readLingtuInspectionReports(origin, undefined, unsupported)).supported, false);
  }
});

test('P1-02: full route persistence (loop_mode/loop_count=0/default_speed_mps/pass_through/label), last-point dwell, POI omit default yaw, polygon No-Go, and frontier_count', async () => {
  const origin = 'http://192.168.1.25:5050';
  const sent = {};
  const transport = async (method, url, body) => {
    const parsed = body ? JSON.parse(body) : null;
    sent[`${method} ${url}`] = parsed;
    if (url.endsWith('/api/v1/inspection/routes')) {
      return { status: 200, body: JSON.stringify({ ok: true, route: { ...parsed, id: 'r-full-1', revision: 2 } }) };
    }
    return { status: 200, body: JSON.stringify({ ok: true, content_epoch: 9 }) };
  };

  // 1. saveLingtuInspectionRoute persists loop_mode, loop_count=0, default_speed_mps, per-point pass_through & Chinese label with ASCII-safe id.
  const routeAck = await lingtuNav.saveLingtuInspectionRoute(origin, {
    name: '夜巡',
    mapId: 'office_1f',
    loopMode: 'ping_pong',
    loopCount: 0,
    defaultSpeedMps: 1.2,
    failurePolicy: 'skip',
    points: [
      { id: '机房入口', label: '机房入口', x: 1.5, y: 2.0, dwell: 0, passThrough: true },
      { id: '充电桩', label: '充电桩', x: 5.5, y: 3.0, dwell: 10, passThrough: false },
    ],
  }, transport);
  assert.equal(routeAck.ok, true);
  const routeBody = sent[`POST ${origin}/api/v1/inspection/routes`];
  assert.equal(routeBody.loop_mode, 'ping_pong');
  assert.equal(routeBody.loop_count, 0, 'loop_count=0 (infinite) must be preserved');
  assert.equal(routeBody.default_speed_mps, 1.2);
  assert.equal(routeBody.client_id, 'doso-app');
  assert.equal(routeBody.points[0].label, '机房入口');
  assert.equal(routeBody.points[0].pass_through, true);
  assert.match(routeBody.points[0].id, /^[A-Za-z0-9._-]+$/, 'route point id must stay ASCII-safe for gateway validation');
  assert.equal(routeBody.points[1].label, '充电桩');
  assert.equal(routeBody.points[1].dwell_s, 10);
  assert.equal(routeBody.points[1].pass_through, false);

  // Round-trip parsing via parseLingtuInspectionRoute preserves every new field!
  assert.ok(routeAck.route);
  assert.equal(routeAck.route.loopMode, 'ping_pong');
  assert.equal(routeAck.route.loopCount, 0);
  assert.equal(routeAck.route.defaultSpeedMps, 1.2);
  assert.equal(routeAck.route.points[0].label, '机房入口');
  assert.equal(routeAck.route.points[0].passThrough, true);
  assert.equal(routeAck.route.points[1].label, '充电桩');
  assert.equal(routeAck.route.points[1].passThrough, false);
  assert.equal(routeAck.route.points[1].dwell, 10);

  // 2. buildWaypointMissionItems unlocks last-point dwell & explicit passThrough without forcing stop-only.
  const wpWithLastDwell = lingtuNav.buildWaypointMissionItems([
    { x: 0, y: 0, passThrough: true, dwell: 0 },
    { x: 4, y: 2, passThrough: false, dwell: 15 },
  ]);
  assert.equal(wpWithLastDwell[1].dwell_s, 15, 'last waypoint must preserve explicit dwell_s > 0');
  assert.equal(wpWithLastDwell[1].pass_through, false);

  const wpWithLastPass = lingtuNav.buildWaypointMissionItems([
    { x: 0, y: 0, passThrough: true },
    { x: 4, y: 2, passThrough: true, dwell: 0 },
  ]);
  assert.equal(wpWithLastPass[1].pass_through, true, 'last waypoint must respect explicit passThrough=true');

  // 3. saveLingtuPoi omits yaw when absent/null and preserves explicit finite yaw.
  await lingtuNav.saveLingtuPoi(origin, 'office_1f', { name: '靠墙机柜', x: 2.1, y: 3.4 }, transport);
  const poiNoYaw = sent[`POST ${origin}/api/v1/maps/office_1f/pois`];
  assert.equal('yaw' in poiNoYaw, false, 'omitted yaw must NOT default to 0 (east)');
  assert.equal(poiNoYaw.client_id, 'doso-app');

  await lingtuNav.saveLingtuPoi(origin, 'office_1f', { name: '门禁', x: 2.1, y: 3.4, yaw: 1.57 }, transport);
  const poiWithYaw = sent[`POST ${origin}/api/v1/maps/office_1f/pois`];
  assert.equal(poiWithYaw.yaw, 1.57);

  // 4. saveLingtuNoGoZone supports polygon (>=3 vertices) while still emitting AABB bounds for backward gateway compat.
  const polyAck = await lingtuNav.saveLingtuNoGoZone(origin, 'office_1f', {
    label: '玻璃中庭',
    points: [{ x: 1, y: 2 }, { x: 4, y: 2 }, { x: 3, y: 5 }, { x: 1, y: 4 }],
    expectedContentEpoch: 8,
  }, transport);
  assert.equal(polyAck.ok, true);
  const polyBody = sent[`PUT ${origin}/api/v1/maps/office_1f/no_go`];
  assert.equal(polyBody.region_kind, 'polygon');
  assert.equal(polyBody.polygon.length, 4);
  assert.equal(polyBody.points.length, 4);
  assert.equal(polyBody.min_x, 1);
  assert.equal(polyBody.max_x, 4);
  assert.equal(polyBody.min_y, 2);
  assert.equal(polyBody.max_y, 5);
  assert.equal(polyBody.client_id, 'doso-app');

  // 5. parseLingtuExplorationStatus parses frontier_count (top-level & nested tare fallback).
  const expTop = lingtuNav.parseLingtuExplorationStatus({ available: true, exploring: true, frontier_count: 7 });
  assert.equal(expTop?.frontierCount, 7);
  const expNested = lingtuNav.parseLingtuExplorationStatus({ available: true, exploring: true, tare: { frontiers: 11 } });
  assert.equal(expNested?.frontierCount, 11);
});

test('P1-03/06: localization diagnostics, liveScanPoints, glassWalls, SSE event parsing, and useLingtuNavigation SSE + follow/map/blackbox integration', async () => {
  // 1. Diagnostics, liveScanPoints, glassWalls, and SSE envelope parsers.
  const diagReloc = lingtuNav.parseLingtuLocalizationDiagnostics({
    icp_quality: 0.42,
    ltlio_degeneracy: true,
    relocalization_progress: 0.65,
    relocalization_state: 'running',
  });
  assert.ok(diagReloc);
  assert.equal(diagReloc.degeneracy, true);
  assert.equal(diagReloc.icpQuality, 0.42);
  assert.equal(diagReloc.relocalizationProgress, 65);
  assert.equal(diagReloc.tone, 'warn');
  assert.equal(diagReloc.label, '重定位 65%');

  const diagDeg = lingtuNav.parseLingtuLocalizationDiagnostics({
    icp_quality: 0.42,
    ltlio_degeneracy: true,
  });
  assert.equal(diagDeg?.degeneracy, true);
  assert.equal(diagDeg?.tone, 'warn');
  assert.equal(diagDeg?.label, '特征退化');

  const diagGood = lingtuNav.parseLingtuLocalizationDiagnostics({ icp_quality: 0.92, ltlio_degeneracy: false });
  assert.equal(diagGood?.tone, 'ok');
  assert.equal(diagGood?.label, '定位优 92%');

  const avoidWithExtras = lingtuNav.parseLingtuAvoidanceSnapshot({
    nav_endpoint: {
      last_local: { near_field_stop: false, final_safety: { stopped: false } },
      glass_shield: {
        glass_guard_planes: 1,
        planes: [{ x1: 1, y1: 0, x2: 1, y2: 3, confidence: 0.9 }],
      },
      scan_points: [[2.1, 0.5, 0.4], { x: 2.3, y: 0.6, z: 0.4 }],
    },
  });
  assert.equal(avoidWithExtras?.glassWalls?.length, 1);
  assert.equal(avoidWithExtras?.glassWalls?.[0].x2, 1);
  assert.equal(avoidWithExtras?.liveScanPoints?.length, 2);

  const sseEvt = lingtuNav.parseLingtuSseEvent(JSON.stringify({
    type: 'localization',
    seq: 12,
    data: { icp_quality: 0.88, ltlio_degeneracy: false },
  }));
  assert.equal(sseEvt?.type, 'localization');
  assert.equal(sseEvt?.seq, 12);

  // 2. useLingtuNavigation SSE acceleration + silent fallback + deleteMap/renameMap/saveBlackbox/follow actions.
  const states = [], refs = [], memos = [], callbacks = [], effects = [], intervals = [];
  let sIdx = 0, rIdx = 0, mIdx = 0, cIdx = 0, eIdx = 0;
  const depsChanged = (a, b) => !a || !b || a.length !== b.length || b.some((x, i) => !Object.is(x, a[i]));
  const reactStub = {
    useState(init) { const i = sIdx++; if (!(i in states)) states[i] = typeof init === 'function' ? init() : init; return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }]; },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(fn, deps) { const i = mIdx++; if (!(i in memos) || depsChanged(memos[i].deps, deps)) memos[i] = { deps, value: fn() }; return memos[i].value; },
    useCallback(fn, deps) { const i = cIdx++; if (!(i in callbacks) || depsChanged(callbacks[i].deps, deps)) callbacks[i] = { deps, value: fn }; return callbacks[i].value; },
    useEffect(fn, deps) {
      const i = eIdx++; const prev = effects[i];
      if (!prev || depsChanged(prev.deps, deps)) { prev?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; }
    },
  };
  const hookSource = readFileSync(resolve(rootDir, 'src/features/control/useLingtuNavigation.ts'), 'utf8');
  const compiledHook = ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const hookMod = { exports: {} };
  vm.runInNewContext(compiledHook, {
    module: hookMod, exports: hookMod.exports, URL, Date, Set, Map, Math, Number, JSON, Promise, AbortController,
    setTimeout, clearTimeout,
    setInterval(fn, ms) { const entry = { id: intervals.length + 1, fn, ms, active: true }; intervals.push(entry); return entry.id; },
    clearInterval(id) { const hit = intervals.find(it => it.id === id); if (hit) hit.active = false; },
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
      if (name === '../../services/lingtuControl') return lingtuControl;
      if (name === '../../services/lingtuFollow') return lingtuFollow;
      if (name === '../../services/lingtuNavigation') return lingtuNav;
      throw new Error(`Unexpected hook dep: ${name}`);
    },
  });

  const sseInstances = [];
  const eventSourceFactory = url => {
    const inst = { url, closed: false, onopen: null, onmessage: null, onerror: null, close() { this.closed = true; } };
    sseInstances.push(inst);
    return inst;
  };
  let followMode = 'idle';
  let followState = 'idle';
  let epochCalls = 0;
  const transport = async (method, url, body) => {
    if (url.includes('/api/v1/localization/status')) {
      return { status: 200, body: JSON.stringify({ icp_quality: 0.85, ltlio_degeneracy: false }) };
    }
    if (url.includes('/api/v1/follow/status')) {
      return { status: 200, body: JSON.stringify({ mode: followMode, state: followState, follow_available: true, detector_ready: true }) };
    }
    if (method === 'POST' && url.endsWith('/api/v1/visual_servo')) {
      const p = JSON.parse(body);
      followMode = p.mode === 'follow' ? 'follow' : 'idle';
      followState = p.mode === 'follow' ? 'following' : 'idle';
      return { status: 200, body: JSON.stringify({ ok: true, accepted: true, mode: followMode, state: followState, follow_available: true }) };
    }
    if (method === 'POST' && url.endsWith('/api/v1/follow/stop_active')) {
      followMode = 'idle';
      followState = 'idle';
      return { status: 200, body: JSON.stringify({ ok: true, accepted: true }) };
    }
    if (method === 'DELETE' && url.includes('/api/v1/maps/')) {
      return { status: 200, body: JSON.stringify({ ok: true }) };
    }
    if (method === 'POST' && url.includes('/rename')) {
      return { status: 200, body: JSON.stringify({ ok: true, name: 'lab_v2' }) };
    }
    if (method === 'POST' && url.endsWith('/api/v1/recordings/blackbox/save')) {
      return { status: 200, body: JSON.stringify({ ok: true, session_id: 'bb-9' }) };
    }
    if (url.includes('/api/v1/navigation/dds_snapshot')) {
      return {
        status: 200,
        body: JSON.stringify({
          nav_endpoint: {
            last_local: { near_field_stop: false, final_safety: { stopped: false } },
            glass_shield: { glass_guard_planes: 1, planes: [{ x1: 0, y1: 1, x2: 2, y2: 1 }] },
            scan_points: [[1.2, 2.3, 0.3]],
          },
        }),
      };
    }
    return { status: 200, body: JSON.stringify({ ok: true, pois: [], regions: [], routes: [], schedules: [], tasks: [], evidence: [] }) };
  };

  let hookOpts = {
    available: true,
    appActive: true,
    origin: 'http://192.168.1.25:5050',
    mode: 'nav',
    activeMapName: 'lab',
    activeMapContentEpoch: 3,
    mapOpen: true,
    estopActive: false,
    robotPose: { x: 0, y: 0, z: 0.4, yaw: 0 },
    transport,
    eventSourceFactory,
    onMapEpochMutated: () => { epochCalls += 1; },
  };
  const render = (overrides = {}) => {
    hookOpts = { ...hookOpts, ...overrides };
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    return hookMod.exports.useLingtuNavigation(hookOpts);
  };
  const flushAsync = async () => {
    await Promise.resolve();
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
  };

  let nav = render();
  await flushAsync();
  nav = render();

  // Diagnostics + liveScanPoints + glassWalls + followStatus populated from poll.
  assert.equal(nav.localizationDiag?.label, '定位优 85%');
  assert.equal(nav.liveScanPoints.length, 1);
  assert.equal(nav.glassWalls.length, 1);
  assert.equal(nav.followSupported, true);
  assert.equal(nav.followActive, false);

  // SSE connected and pushes real-time localization + nav updates, then falls back cleanly on error.
  assert.equal(sseInstances.length, 1);
  assert.ok(sseInstances[0].url.includes('/api/v1/realtime/events'));
  sseInstances[0].onopen?.();
  sseInstances[0].onmessage?.({
    data: JSON.stringify({ type: 'localization', seq: 2, data: { icp_quality: 0.55, ltlio_degeneracy: true } }),
  });
  nav = render();
  assert.equal(nav.sseConnected, true);
  assert.equal(nav.localizationDiag?.degeneracy, true);
  assert.equal(nav.localizationDiag?.label, '特征退化');

  // SSE error closes stream silently without breaking polling.
  sseInstances[0].onerror?.();
  nav = render();
  assert.equal(nav.sseConnected, false);
  assert.equal(sseInstances[0].closed, true);

  // Follow start/stop, map delete/rename, and blackbox save actions work end-to-end.
  const fStart = await nav.startFollow({ target: 'person' });
  assert.equal(fStart.ok, true);
  nav = render();
  assert.equal(nav.followActive, true);
  const fStop = await nav.stopFollow();
  assert.equal(fStop.ok, true);
  nav = render();
  assert.equal(nav.followActive, false);

  const delMap = await nav.deleteMap('old_map');
  assert.equal(delMap.ok, true);
  const renMap = await nav.renameMap('lab', 'lab_v2');
  assert.equal(renMap.ok, true);
  assert.equal(epochCalls, 2);

  const bb = await nav.saveBlackbox('test_note');
  assert.equal(bb.ok, true);
  assert.equal(bb.message, '已存黑匣子');

  for (const eff of effects) eff?.cleanup?.();
});

test('P1-05(App): PointCloudMapView preserves 3+ polygon draftNoGo vertices and renders closed polygon instead of slicing to 2', () => {
  const pcSource = readFileSync(resolve(rootDir, 'src/components/PointCloudMapView.tsx'), 'utf8');
  assert.doesNotMatch(pcSource, /draftNoGoCorners\s*\?\?\s*\[\]\)[\s\S]*?\.slice\(0,\s*2\)/);
  assert.match(pcSource, /dng\.length === 2/);
  assert.match(pcSource, /groundZ:/);
  assert.match(pcSource, /shapePts/);
});

test('P2-02: useLingtuNavigation guards 1s poll against re-entrancy and reconnects SSE with 1s->2s->5s backoff', async () => {
  const states = [], refs = [], memos = [], callbacks = [], effects = [], intervals = [], timeouts = [];
  let sIdx = 0, rIdx = 0, mIdx = 0, cIdx = 0, eIdx = 0;
  const depsChanged = (a, b) => !a || !b || a.length !== b.length || b.some((x, i) => !Object.is(x, a[i]));
  const reactStub = {
    useState(init) { const i = sIdx++; if (!(i in states)) states[i] = typeof init === 'function' ? init() : init; return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }]; },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(fn, deps) { const i = mIdx++; if (!(i in memos) || depsChanged(memos[i].deps, deps)) memos[i] = { deps, value: fn() }; return memos[i].value; },
    useCallback(fn, deps) { const i = cIdx++; if (!(i in callbacks) || depsChanged(callbacks[i].deps, deps)) callbacks[i] = { deps, value: fn }; return callbacks[i].value; },
    useEffect(fn, deps) {
      const i = eIdx++; const prev = effects[i];
      if (!prev || depsChanged(prev.deps, deps)) { prev?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; }
    },
  };
  const hookMod = compileModule('src/features/control/useLingtuNavigation.ts', name => {
    if (name === 'react') return reactStub;
    if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
    if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
    if (name === '../../services/lingtuControl') return lingtuControl;
    if (name === '../../services/lingtuFollow') return lingtuFollow;
    if (name === '../../services/lingtuNavigation') return lingtuNav;
    return undefined;
  });

  // Re-run inside a VM that captures timers accurately.
  const hookSource = readFileSync(resolve(rootDir, 'src/features/control/useLingtuNavigation.ts'), 'utf8');
  const compiledHook = ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const timedHookMod = { exports: {} };
  vm.runInNewContext(compiledHook, {
    module: timedHookMod, exports: timedHookMod.exports, URL, Date, Set, Map, Math, Number, JSON, Promise, AbortController,
    setTimeout(fn, ms) { const entry = { id: timeouts.length + 1, fn, ms, cancelled: false }; timeouts.push(entry); return entry.id; },
    clearTimeout(id) { const hit = timeouts.find(it => it.id === id); if (hit) hit.cancelled = true; },
    setInterval(fn, ms) { const entry = { id: intervals.length + 1, fn, ms, active: true }; intervals.push(entry); return entry.id; },
    clearInterval(id) { const hit = intervals.find(it => it.id === id); if (hit) hit.active = false; },
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
      if (name === '../../services/lingtuControl') return lingtuControl;
      if (name === '../../services/lingtuFollow') return lingtuFollow;
      if (name === '../../services/lingtuNavigation') return lingtuNav;
      throw new Error(`Unexpected hook dep: ${name}`);
    },
  });
  void hookMod;

  const sseInstances = [];
  const eventSourceFactory = url => {
    const inst = { url, closed: false, onopen: null, onmessage: null, onerror: null, close() { this.closed = true; } };
    sseInstances.push(inst);
    return inst;
  };
  let statusCalls = 0;
  const pendingResolvers = [];
  const transport = async (_method, url) => {
    if (url.includes('/api/v1/navigation/status')) {
      statusCalls += 1;
      return new Promise(resolve => { pendingResolvers.push(resolve); });
    }
    return { status: 200, body: JSON.stringify({ ok: true, pois: [], regions: [], routes: [] }) };
  };

  sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
  timedHookMod.exports.useLingtuNavigation({
    available: true,
    appActive: true,
    origin: 'http://192.168.1.25:5050',
    mode: 'nav',
    activeMapName: 'lab',
    activeMapContentEpoch: 1,
    mapOpen: true,
    estopActive: false,
    robotPose: null,
    transport,
    eventSourceFactory,
  });

  // 1s poll timer must not stack concurrent calls while previous poll is still in-flight.
  const pollEntry = intervals.find(it => it.ms === 1_000 && it.active);
  assert.ok(pollEntry, 'expected 1s poll interval');
  assert.equal(statusCalls, 1);
  pollEntry.fn();
  pollEntry.fn();
  assert.equal(statusCalls, 1, 'P2-02: overlapping 1s polls must be skipped while in-flight');
  for (const r of pendingResolvers.splice(0)) r({ status: 200, body: JSON.stringify({ ok: true }) });
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  pollEntry.fn();
  assert.equal(statusCalls, 2, 'poll resumes cleanly once previous request settles');
  for (const r of pendingResolvers.splice(0)) r({ status: 200, body: JSON.stringify({ ok: true }) });

  // SSE exponential backoff: 1000 -> 2000 -> 5000.
  assert.equal(sseInstances.length, 1);
  sseInstances[0].onerror?.();
  const t1 = timeouts.filter(t => !t.cancelled && t.ms === 1_000);
  assert.equal(t1.length, 1, 'first SSE retry must wait 1000ms');
  t1[0].fn();
  assert.equal(sseInstances.length, 2);

  sseInstances[1].onerror?.();
  const t2 = timeouts.filter(t => !t.cancelled && t.ms === 2_000);
  assert.equal(t2.length, 1, 'second SSE retry must wait 2000ms');
  t2[0].fn();
  assert.equal(sseInstances.length, 3);

  sseInstances[2].onerror?.();
  const t3 = timeouts.filter(t => !t.cancelled && t.ms === 5_000);
  assert.equal(t3.length, 1, 'third SSE retry must wait 5000ms');

  // Cleanup cancels pending retry timer.
  for (const eff of effects) eff?.cleanup?.();
  assert.equal(t3[0].cancelled, true, 'cleanup must cancel pending SSE retry timer');
});

test('P2-03: lingtuFollow maps thrown English transport errors to short Chinese messages', async () => {
  const origin = 'http://192.168.1.25:5050';
  const netErr = async () => { throw new Error('Network request failed'); };
  const timeoutErr = async () => { const e = new Error('The operation was aborted'); e.name = 'AbortError'; throw e; };
  const parseErr = async () => { throw new SyntaxError('Unexpected token < in JSON'); };

  assert.equal((await lingtuFollow.startLingtuFollow(origin, {}, netErr)).message, '连接异常');
  assert.equal((await lingtuFollow.stopLingtuFollow(origin, {}, timeoutErr)).message, '请求超时');
  assert.equal((await lingtuFollow.deleteLingtuSavedMap(origin, 'lab', {}, parseErr)).message, '删图失败');
  assert.equal((await lingtuFollow.renameLingtuSavedMap(origin, 'a', 'b', {}, netErr)).message, '连接异常');
  assert.equal((await lingtuFollow.startLingtuFollow(origin, {}, timeoutErr)).message, '请求超时');
  assert.equal((await lingtuFollow.stopLingtuFollow(origin, {}, parseErr)).message, '停止跟随失败');
  assert.equal((await lingtuFollow.renameLingtuSavedMap(origin, 'a', 'b', {}, parseErr)).message, '改名失败');
});

test('multi-point legacy regression: ASCII-safe waypoint ids, localized errors, and no headerless lanRequest fallback', async () => {
  // 1. buildWaypointMissionItems sanitizes non-ASCII IDs so strict ASCII validators never reject them.
  const wpItems = lingtuNav.buildWaypointMissionItems([
    { id: '机房入口', label: '机房入口', x: 1, y: 2 },
    { id: 'poi-充电桩-2', label: '充电桩', x: 3, y: 4 },
    { id: 'gate_a-3', label: 'A门', x: 5, y: 6 },
  ]);
  assert.equal(wpItems[0].id, 'point-1');
  assert.equal(wpItems[1].id, 'point-2');
  assert.equal(wpItems[2].id, 'gate_a-3');

  // 2. formatNavStatusReason translates legacy multi-point error codes to concise Chinese.
  assert.equal(lingtuNav.formatNavStatusReason('loop_count_zero'), '不支持无限循环');
  assert.equal(lingtuNav.formatNavStatusReason('route_map_content_epoch_mismatch'), '地图已更新，请重存路线');
  assert.equal(lingtuNav.formatNavStatusReason('inspection_store_unconfigured'), '路线存储未配置');
  assert.equal(lingtuNav.formatNavStatusReason('inspection_route_revision_mismatch'), '路线已更新，请刷新');
  assert.equal(lingtuNav.formatNavStatusReason('inspection_map_mismatch'), '路线与当前地图不符');
  assert.equal(lingtuNav.formatNavStatusReason('control_mode_not_autonomy:teleop_avoid'), '请先切至导航模式');
  assert.equal(lingtuNav.formatNavStatusReason('no_active_map'), '请先启用地图');

  // 3. saveLingtuInspectionRoute translates server loop_count_zero instead of leaking raw code.
  const ack = await lingtuNav.saveLingtuInspectionRoute(
    'http://192.168.1.25:5050',
    {
      name: '巡逻',
      mapId: 'office_1f',
      loopMode: 'loop',
      loopCount: 0,
      points: [{ x: 0, y: 0 }, { x: 2, y: 0 }],
    },
    async () => ({
      status: 400,
      body: JSON.stringify({ ok: false, code: 'inspection_route_invalid', detail: 'loop_count_zero' }),
    }),
  );
  assert.equal(ack.ok, false);
  assert.equal(ack.message, '不支持无限循环');

  // 4. Platform transports never fall back to headerless lanRequest / lanRequestCancellable.
  const navHookSrc = readFileSync(resolve(rootDir, 'src/features/control/useLingtuNavigation.ts'), 'utf8');
  const ctrlHookSrc = readFileSync(resolve(rootDir, 'src/features/control/useLingtuControl.ts'), 'utf8');
  assert.equal(/return nativeCache\.lanRequest\(/.test(navHookSrc), false);
  assert.equal(/lanRequestCancellable\(/.test(ctrlHookSrc), false);
  assert.equal(/return lanRequest\(/.test(ctrlHookSrc), false);
});
