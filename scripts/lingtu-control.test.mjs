import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serviceSource = readFileSync(resolve(rootDir, 'src/services/lingtuControl.ts'), 'utf8');
const compiled = ts.transpileModule(serviceSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const mod = { exports: {} };
vm.runInNewContext(compiled, {
  module: mod,
  exports: mod.exports,
  URL,
  Date,
  AbortController,
  setTimeout,
  clearTimeout,
});

const {
  DEFAULT_LINGTU_PORT,
  LINGTU_MODE_LABELS,
  formatLingtuModeLabel,
  formatLingtuControlBadge,
  formatLingtuControlCue,
  parseLingtuControlState,
  isAutonomousLingtuMode,
  resolveLingtuOrigin,
  readLingtuControlState,
  readLingtuLocalizationState,
  parseLingtuLocalizationPayload,
  readLingtuMapNames,
  switchLingtuMode,
  stopLingtuMode,
  triggerLingtuEstop,
  resetLingtuEstop,
  suggestDefaultMapName,
  startLingtuMapSave,
  readLingtuMapSaveOperation,
  cancelLingtuMapSaveOperation,
} = mod.exports;

test('resolveLingtuOrigin derives :5050 from robot host or uses explicit endpoint', () => {
  assert.equal(DEFAULT_LINGTU_PORT, 5050);
  assert.equal(resolveLingtuOrigin({ host: '192.168.66.13' }), 'http://192.168.66.13:5050');
  assert.equal(resolveLingtuOrigin({ host: '192.168.66.13:13145' }), 'http://192.168.66.13:5050');
  assert.equal(resolveLingtuOrigin({ host: 'http://192.168.66.13:13145/' }), 'http://192.168.66.13:5050');
  assert.equal(
    resolveLingtuOrigin({ endpoint: 'https://robot.local:8443/api', host: '192.168.66.13' }),
    'https://robot.local:8443',
  );
  assert.equal(resolveLingtuOrigin({ endpoint: 'ftp://bad.local' }), null);
  assert.equal(resolveLingtuOrigin({ host: '  ' }), null);
});

test('readLingtuControlState merges /api/v1/mode and /api/v1/safety/modes/estop', async () => {
  const transport = async (method, url) => {
    assert.equal(method, 'GET');
    if (url.endsWith('/api/v1/mode')) {
      return {
        status: 200,
        body: JSON.stringify({
          available: true,
          mode: 'nav',
          active_map: 'office_2f',
          teleop_avoid: false,
          map_save_allowed: false,
          switching: false,
          available_modes: ['teleop', 'teleop_avoid', 'map', 'nav', 'explore'],
        }),
      };
    }
    if (url.endsWith('/api/v1/safety/modes/estop')) {
      return {
        status: 200,
        body: JSON.stringify({ active: true, enabled: true }),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const state = await readLingtuControlState('http://192.168.66.13:5050', transport);
  assert.ok(state);
  assert.equal(state.mode, 'nav');
  assert.equal(state.activeMap, 'office_2f');
  assert.equal(state.estopActive, true);
  assert.equal(formatLingtuModeLabel(state.mode, state.estopActive), '已急停');
  assert.equal(formatLingtuModeLabel(state.mode, false), '导航');
  assert.equal(isAutonomousLingtuMode('nav'), true);
  assert.equal(isAutonomousLingtuMode('explore'), true);
  assert.equal(isAutonomousLingtuMode('teleop_avoid'), false);
  assert.equal(isAutonomousLingtuMode('map'), false);
});

test('readLingtuControlState returns null when gateway is unavailable', async () => {
  const unavailable = await readLingtuControlState('http://192.168.66.13:5050', async () => ({
    status: 503,
    body: JSON.stringify({ available: false }),
  }));
  assert.equal(unavailable, null);
});

test('readLingtuMapNames parses, deduplicates, and filters out unready maps', async () => {
  const names = await readLingtuMapNames('http://192.168.66.13:5050', async () => ({
    status: 200,
    body: JSON.stringify({
      active: 'hall',
      maps: [
        { name: 'hall', can_activate: true },
        { name: 'draft_unready', can_activate: false },
        { name: 'lab_1' },
        { name: 'hall' },
        { name: '' },
      ],
    }),
  }));
  assert.deepEqual([...names], ['hall', 'lab_1']);
});

test('switchLingtuMode posts JSON and maps conflict/lease errors concisely', async () => {
  const requests = [];
  const okResult = await switchLingtuMode(
    'http://192.168.66.13:5050',
    'nav',
    { mapName: 'hall' },
    async (method, url, body) => {
      requests.push({ method, url, body: JSON.parse(body) });
      return {
        status: 200,
        body: JSON.stringify({ ok: true, mode: 'nav', active_map: 'hall' }),
      };
    },
  );
  assert.equal(okResult.ok, true);
  assert.equal(okResult.state?.mode, 'nav');
  assert.equal(okResult.state?.activeMap, 'hall');
  assert.deepEqual(requests, [
    {
      method: 'POST',
      url: 'http://192.168.66.13:5050/api/v1/mode/switch',
      body: { mode: 'nav', client_id: 'doso-app', map_name: 'hall' },
    },
  ]);

  const estopErr = await switchLingtuMode(
    'http://192.168.66.13:5050',
    'nav',
    {},
    async () => ({ status: 409, body: JSON.stringify({ detail: 'estop_latched' }) }),
  );
  assert.deepEqual({ ...estopErr }, { ok: false, message: '请先解除急停' });

  const saveErr = await switchLingtuMode(
    'http://192.168.66.13:5050',
    'teleop_avoid',
    {},
    async () => ({ status: 409, body: JSON.stringify({ error: 'save_map in progress' }) }),
  );
  assert.deepEqual({ ...saveErr }, { ok: false, message: '保存地图中' });

  const leaseErr = await switchLingtuMode(
    'http://192.168.66.13:5050',
    'explore',
    {},
    async () => ({ status: 403, body: JSON.stringify({ detail: 'control_lease denied' }) }),
  );
  assert.deepEqual({ ...leaseErr }, { ok: false, message: '控权被占用' });
});

test('stopLingtuMode, triggerLingtuEstop, and resetLingtuEstop call exact endpoints', async () => {
  const seen = [];
  const transport = async (method, url, body) => {
    seen.push({ method, url, body: body ? JSON.parse(body) : null });
    return { status: 200, body: JSON.stringify({ ok: true, mode: 'teleop_avoid' }) };
  };

  const stopped = await stopLingtuMode('http://192.168.66.13:5050', 'operator_takeover', transport);
  assert.equal(stopped.ok, true);
  assert.equal(stopped.state?.mode, 'teleop_avoid');

  const estopped = await triggerLingtuEstop('http://192.168.66.13:5050', transport);
  assert.equal(estopped, true);

  const reset = await resetLingtuEstop('http://192.168.66.13:5050', transport);
  assert.equal(reset.ok, true);

  assert.equal(seen[0].url, 'http://192.168.66.13:5050/api/v1/mode/stop');
  assert.deepEqual(seen[0].body, { reason: 'operator_takeover', client_id: 'doso-app' });
  assert.equal(seen[1].url, 'http://192.168.66.13:5050/api/v1/safety/modes/estop');
  assert.equal(seen[1].body.enabled, true);
  assert.equal(seen[1].body.client_id, 'doso-app');
  assert.equal(seen[2].url, 'http://192.168.66.13:5050/api/v1/estop/reset');
  assert.equal(seen[2].body.reason, 'operator_reset');
});

test('ControlScreen wires dual estop, manual takeover, and clean UI copy', () => {
  const screenSource = readFileSync(resolve(rootDir, 'src/screens/ControlScreen.tsx'), 'utf8');
  const panelSource = readFileSync(resolve(rootDir, 'src/components/LingtuModePanel.tsx'), 'utf8');

  // Dual E-Stop wired across software stop, fallback emergency stop, and G20 stop.
  const estopCalls = screenSource.match(/lingtuEstopRef\.current\?\.\(\)/g) ?? [];
  assert.ok(estopCalls.length >= 3, `Expected >= 3 lingtuEstopRef calls, found ${estopCalls.length}`);

  // Manual takeover wired for both touch stick begin and physical stick movement.
  const takeoverCalls = screenSource.match(/lingtuTakeoverRef\.current\?\.\(\)/g) ?? [];
  assert.ok(takeoverCalls.length >= 2, `Expected >= 2 lingtuTakeoverRef calls, found ${takeoverCalls.length}`);

  // UI labels stay concise and never leak internal protocol/service names.
  const uiCopy = [...Object.values(LINGTU_MODE_LABELS), panelSource].join(' ');
  assert.doesNotMatch(uiCopy, /\b(?:DDS|5050|SSE|SLAM|mapd)\b|暂不可用|暂未接入/);
});

test('readLingtuLocalizationState parses localization status, freshness, and odometry coords', async () => {
  const readyLoc = await readLingtuLocalizationState('http://192.168.66.13:5050', async (method, url) => {
    assert.equal(method, 'GET');
    assert.equal(url, 'http://192.168.66.13:5050/api/v1/localization/status');
    return {
      status: 200,
      body: JSON.stringify({
        state: 'ready',
        ready: true,
        pose_fresh: true,
        has_odometry: true,
        odometry: { x: 1.25, y: -0.5, z: 0.35, yaw: 1.57 },
      }),
    };
  });
  assert.ok(readyLoc);
  assert.equal(readyLoc.label, '已定位');
  assert.equal(readyLoc.tone, 'ok');
  assert.equal(readyLoc.x, 1.25);
  assert.equal(readyLoc.y, -0.5);

  const lostLoc = await readLingtuLocalizationState('http://192.168.66.13:5050', async () => ({
    status: 200,
    body: JSON.stringify({ state: 'lost', ready: false, pose_fresh: false }),
  }));
  assert.equal(lostLoc?.label, '定位丢失');
  assert.equal(lostLoc?.tone, 'error');
});

test('map save API starts, polls, completes, and cancels map-save operations cleanly', async () => {
  const suggested = suggestDefaultMapName(new Date(2026, 11, 1, 9, 5));
  assert.equal(suggested, 'map_1201_0905');

  const seen = [];
  const transport = async (method, url, body) => {
    seen.push({ method, url, body: body ? JSON.parse(body) : null });
    if (url.endsWith('/api/v1/map/save')) {
      return {
        status: 200,
        body: JSON.stringify({
          accepted: true,
          operation_id: 'op-save-01',
          name: 'lab_floor1',
          status: 'running',
          stage: 'writing_pcd',
          progress: 0.4,
        }),
      };
    }
    if (url.endsWith('/api/v1/maps/operations/op-save-01')) {
      return {
        status: 200,
        body: JSON.stringify({
          operation_id: 'op-save-01',
          name: 'lab_floor1',
          status: 'completed',
          progress: 100,
        }),
      };
    }
    if (url.endsWith('/api/v1/maps/operations/op-save-01/cancel')) {
      return { status: 200, body: JSON.stringify({ accepted: true }) };
    }
    throw new Error(`Unexpected url: ${url}`);
  };

  const started = await startLingtuMapSave('http://192.168.66.13:5050', { name: ' lab floor1 ' }, transport);
  assert.equal(started.ok, true);
  assert.equal(started.completedImmediately, false);
  assert.equal(started.operation?.operationId, 'op-save-01');
  assert.equal(started.operation?.progress, 40);
  assert.equal(started.operation?.stageLabel, '写入点云');
  assert.equal(seen[0].body.name, 'lab_floor1');
  assert.equal(seen[0].body.auto_process, true);

  const polled = await readLingtuMapSaveOperation('http://192.168.66.13:5050', 'op-save-01', 'lab_floor1', transport);
  assert.equal(polled?.status, 'completed');
  assert.equal(polled?.stageLabel, '已保存');

  const cancelled = await cancelLingtuMapSaveOperation('http://192.168.66.13:5050', 'op-save-01', transport);
  assert.equal(cancelled, true);

  const conflict = await startLingtuMapSave('http://192.168.66.13:5050', { name: 'a' }, async () => ({
    status: 409,
    body: JSON.stringify({ reason_code: 'map_save_not_allowed_in_mode' }),
  }));
  assert.deepEqual({ ...conflict }, { ok: false, message: '当前不可存' });
});

test('control_state parses owner/effective_owner and formats concise badges and cues', async () => {
  const parsedOwner = parseLingtuControlState({
    owner: 'yunzhuo_avoid',
    delegated: true,
    await_center_unlock: true,
    delegation_degraded: false,
  });
  assert.deepEqual({ ...parsedOwner }, {
    owner: 'yunzhuo_avoid',
    delegated: true,
    awaitCenterUnlock: true,
    delegationDegraded: false,
  });
  assert.deepEqual({ ...formatLingtuControlBadge(parsedOwner) }, { label: '遥控避障', tone: 'ok' });
  assert.deepEqual({ ...formatLingtuControlCue(parsedOwner) }, { label: '摇杆回中解锁', tone: 'warn' });

  const parsedLegacy = parseLingtuControlState({
    effective_owner: 'yunzhuo_direct',
    delegated: false,
    await_center_unlock: false,
    delegation_degraded: true,
  });
  assert.deepEqual({ ...formatLingtuControlBadge(parsedLegacy) }, { label: '遥控直控', tone: 'warn' });
  assert.deepEqual({ ...formatLingtuControlCue(parsedLegacy) }, { label: '避障离线', tone: 'warn' });

  assert.equal(formatLingtuControlBadge(parseLingtuControlState({ owner: 'app_teleop' }))?.label, '手机手控');
  assert.equal(formatLingtuControlBadge(parseLingtuControlState({ owner: 'web_teleop' }))?.label, '网页手控');
  assert.equal(formatLingtuControlBadge(parseLingtuControlState({ owner: 'autonomy' }))?.label, '自主运行');
  assert.equal(formatLingtuControlBadge(parseLingtuControlState({ owner: 'estop' }))?.label, '急停锁定');
  assert.equal(formatLingtuControlBadge(parseLingtuControlState({ owner: 'idle' })), null);
  assert.equal(formatLingtuControlBadge(parseLingtuControlState({ owner: 'idle' }), true)?.label, '急停锁定');

  const snap = await readLingtuControlState('http://192.168.66.13:5050', async (_m, url) => {
    if (url.endsWith('/api/v1/mode')) {
      return {
        status: 200,
        body: JSON.stringify({
          available: true,
          mode: 'teleop_avoid',
          control_state: { owner: 'yunzhuo_avoid', delegated: true, await_center_unlock: false, delegation_degraded: false },
        }),
      };
    }
    return { status: 200, body: JSON.stringify({ active: false }) };
  });
  assert.equal(snap?.controlState?.owner, 'yunzhuo_avoid');
  assert.equal(snap?.controlState?.delegated, true);
});

test('E-STOP hook avoids conflicting mode/stop call and panel requires confirm to release', () => {
  const hookSource = readFileSync(resolve(rootDir, 'src/features/control/useLingtuControl.ts'), 'utf8');
  const estopBlock = hookSource.match(/const onEstop = useCallback\(([\s\S]*?)\}, \[[^\]]*\]\);/);
  assert.ok(estopBlock, 'expected onEstop handler in useLingtuControl.ts');
  assert.match(estopBlock[1], /triggerLingtuEstop\(/);
  assert.doesNotMatch(estopBlock[1], /stopLingtuMode\(/, 'onEstop must not fire concurrent mode/stop');

  const panelSource = readFileSync(resolve(rootDir, 'src/components/LingtuModePanel.tsx'), 'utf8');
  assert.match(panelSource, /testID="lingtu-estop-reset"/);
  assert.match(panelSource, /testID="lingtu-estop-reset-confirm"/);
  assert.match(panelSource, /testID="lingtu-estop-reset-cancel"/);
  assert.match(panelSource, /确认解除急停/);
});

test('LingtuModePanel requires explicit confirmation before resetting E-STOP', () => {
  const panelSource = readFileSync(resolve(rootDir, 'src/components/LingtuModePanel.tsx'), 'utf8');
  const compiledPanel = ts.transpileModule(panelSource, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const slots = [];
  let cursor = 0;
  const reactStub = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useEffect() { },
  };
  const panelMod = { exports: {} };
  vm.runInNewContext(compiledPanel, {
    module: panelMod,
    exports: panelMod.exports,
    setTimeout,
    clearTimeout,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
      if (name === 'react-native') {
        return {
          KeyboardAvoidingView: 'KeyboardAvoidingView',
          Platform: { OS: 'web' },
          Pressable: 'Pressable',
          ScrollView: 'ScrollView',
          StyleSheet: { create: v => v, absoluteFill: {}, hairlineWidth: 1 },
          View: 'View',
        };
      }
      if (name === './AppText') return { Text: 'Text', TextInput: 'TextInput' };
      if (name === '../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected LingtuModePanel dep: ${name}`);
    },
  });

  let resets = 0;
  const controller = {
    available: true,
    origin: 'http://192.168.66.13:5050',
    state: {
      mode: 'teleop_avoid',
      activeMap: null,
      teleopAvoid: true,
      mapSaveAllowed: false,
      switching: false,
      estopActive: true,
      availableModes: ['teleop', 'teleop_avoid', 'map', 'nav', 'explore'],
      controlState: { owner: 'estop', delegated: false, awaitCenterUnlock: false, delegationDegraded: false },
    },
    controlState: { owner: 'estop', delegated: false, awaitCenterUnlock: false, delegationDegraded: false },
    controlBadge: { label: '急停锁定', tone: 'error' },
    controlCue: null,
    localization: null,
    mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
    modeLabel: '已急停',
    modeTone: 'estop',
    panelOpen: true,
    setPanelOpen() { },
    busy: false,
    maps: [],
    mapsLoading: false,
    pickingMap: false,
    setPickingMap() { },
    refreshMaps: async () => [],
    switchMode: async () => { },
    toggleAvoid: async () => { },
    stopMode: async () => { },
    saveMap: async () => false,
    cancelMapSave: async () => { },
    clearMapSave() { },
    onEstop() { },
    resetEstop: async () => { resets++; },
    onManualTakeover() { },
  };

  const renderTree = () => {
    cursor = 0;
    const nodes = [];
    const walk = n => {
      if (n == null || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      nodes.push(n);
      walk(n.props?.children);
    };
    walk(panelMod.exports.LingtuModePanel({ controller, onClose() { } }));
    return id => nodes.find(n => n.props?.testID === id);
  };

  // Single tap on 解除 opens confirmation without firing resetEstop.
  let find = renderTree();
  assert.ok(find('lingtu-estop-reset'));
  assert.equal(find('lingtu-estop-reset-confirm'), undefined);
  find('lingtu-estop-reset').props.onPress();
  assert.equal(resets, 0);

  // Cancel returns to initial banner without resetting.
  find = renderTree();
  assert.ok(find('lingtu-estop-reset-confirm'));
  find('lingtu-estop-reset-cancel').props.onPress();
  assert.equal(resets, 0);

  // Explicit two-step tap on 解除 -> 确认解除 executes resetEstop once.
  find = renderTree();
  find('lingtu-estop-reset').props.onPress();
  find = renderTree();
  find('lingtu-estop-reset-confirm').props.onPress();
  assert.equal(resets, 1);
});

test('LingtuModePanel renders left tick rail with 手动 建图 导航 探索 and inline 避障 toggle without stop button', () => {
  assert.equal(formatLingtuModeLabel('teleop_avoid', false), '避障');
  assert.equal(formatLingtuModeLabel(null, false), '避障');

  const panelSource = readFileSync(resolve(rootDir, 'src/components/LingtuModePanel.tsx'), 'utf8');
  const compiledPanel = ts.transpileModule(panelSource, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const slots = [];
  let cursor = 0;
  const reactStub = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useEffect() { },
  };
  const panelMod = { exports: {} };
  vm.runInNewContext(compiledPanel, {
    module: panelMod,
    exports: panelMod.exports,
    setTimeout,
    clearTimeout,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
      if (name === 'react-native') {
        return {
          KeyboardAvoidingView: 'KeyboardAvoidingView',
          Platform: { OS: 'web' },
          Pressable: 'Pressable',
          ScrollView: 'ScrollView',
          StyleSheet: { create: v => v, absoluteFill: {}, hairlineWidth: 1 },
          View: 'View',
        };
      }
      if (name === './AppText') return { Text: 'Text', TextInput: 'TextInput' };
      if (name === '../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected LingtuModePanel dep: ${name}`);
    },
  });

  const switched = [];
  let avoidToggles = 0;
  const pickingMapCalls = [];
  let refreshMapsCalls = 0;
  const controller = {
    available: true,
    origin: 'http://192.168.66.13:5050',
    state: {
      mode: 'teleop_avoid',
      activeMap: null,
      teleopAvoid: true,
      mapSaveAllowed: false,
      switching: false,
      estopActive: false,
      availableModes: ['teleop', 'teleop_avoid', 'map', 'nav', 'explore'],
      controlState: null,
    },
    controlState: null,
    controlBadge: null,
    controlCue: null,
    localization: null,
    mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
    modeLabel: '避障',
    modeTone: 'normal',
    panelOpen: true,
    setPanelOpen() { },
    busy: false,
    maps: [],
    mapsLoading: false,
    pickingMap: false,
    setPickingMap(v) { pickingMapCalls.push(v); },
    refreshMaps: async () => { refreshMapsCalls += 1; return []; },
    switchMode: async mode => { switched.push(mode); },
    toggleAvoid: async () => { avoidToggles += 1; },
    stopMode: async () => { },
    saveMap: async () => false,
    cancelMapSave: async () => { },
    clearMapSave() { },
    onEstop() { },
    resetEstop: async () => { },
    onManualTakeover() { },
  };

  cursor = 0;
  const nodes = [];
  const walk = n => {
    if (n == null || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    nodes.push(n);
    walk(n.props?.children);
  };
  walk(panelMod.exports.LingtuModePanel({ controller, onClose() { } }));

  const modeButtons = nodes.filter(n => typeof n.props?.testID === 'string' && n.props.testID.startsWith('lingtu-mode-btn-'));
  const extractLabel = node => {
    const kids = Array.isArray(node.props.children) ? node.props.children : [node.props.children];
    return kids.find(child => typeof child?.props?.children === 'string')?.props.children;
  };
  assert.deepEqual(
    modeButtons.map(n => [n.props.testID, extractLabel(n)]),
    [
      ['lingtu-mode-btn-teleop', '手动'],
      ['lingtu-mode-btn-map', '建图'],
      ['lingtu-mode-btn-nav', '导航'],
      ['lingtu-mode-btn-explore', '探索'],
    ],
  );
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-mode-stop'), undefined);
  assert.equal(modeButtons[0].props.accessibilityState.selected, true);
  assert.equal(modeButtons[1].props.accessibilityState.selected, false);

  // Inline frameless 避障 toggle sits right beside 手动 in teleop/teleop_avoid and invokes toggleAvoid().
  const avoidSwitch = nodes.find(n => n.props?.testID === 'control-hud-lingtu-avoid');
  assert.ok(avoidSwitch);
  assert.equal(avoidSwitch.props.accessibilityState?.checked, true);
  avoidSwitch.props.onPress();
  assert.equal(avoidToggles, 1);

  // Direct frameless 地图库 entry sits inline in teleop/map and opens the map picker immediately.
  const mapLibraryBtn = nodes.find(n => n.props?.testID === 'lingtu-map-library-trigger');
  assert.ok(mapLibraryBtn, 'teleop mode should expose inline 地图库 button');
  mapLibraryBtn.props.onPress();
  assert.deepEqual(pickingMapCalls, [true]);
  assert.equal(refreshMapsCalls, 1);

  // Tapping already-selected 手动 (while expanded) folds/toggles drawer; tapping 建图 and 探索 switches cleanly.
  modeButtons[0].props.onPress();
  modeButtons[1].props.onPress();
  modeButtons[3].props.onPress();
  assert.deepEqual(switched, ['map', 'explore']);

  // Verify defaultExpanded={false} starts collapsed (only active mode + 避障 + 地图库), expands on tap, and folds on switch.
  slots.length = 0;
  switched.length = 0;
  pickingMapCalls.length = 0;
  refreshMapsCalls = 0;
  const renderPanel = () => {
    cursor = 0;
    const out = [];
    const collect = n => {
      if (n == null || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(collect); return; }
      out.push(n);
      collect(n.props?.children);
    };
    collect(panelMod.exports.LingtuModePanel({ controller, defaultExpanded: false, onClose() { } }));
    return out;
  };
  let collapsedNodes = renderPanel();
  let btns = collapsedNodes.filter(n => typeof n.props?.testID === 'string' && n.props.testID.startsWith('lingtu-mode-btn-'));
  assert.deepEqual(btns.map(n => n.props.testID), ['lingtu-mode-btn-teleop']);
  assert.ok(collapsedNodes.find(n => n.props?.testID === 'control-hud-lingtu-avoid'));
  const collapsedMapLibBtn = collapsedNodes.find(n => n.props?.testID === 'lingtu-map-library-trigger');
  assert.ok(collapsedMapLibBtn, 'collapsed teleop bar should keep inline 地图库 entry');
  collapsedMapLibBtn.props.onPress();
  assert.deepEqual(pickingMapCalls, [true]);
  assert.equal(refreshMapsCalls, 1);
  btns[0].props.onPress();
  collapsedNodes = renderPanel();
  btns = collapsedNodes.filter(n => typeof n.props?.testID === 'string' && n.props.testID.startsWith('lingtu-mode-btn-'));
  assert.equal(btns.length, 4);
  btns[1].props.onPress();
  assert.deepEqual(switched, ['map']);
  collapsedNodes = renderPanel();
  btns = collapsedNodes.filter(n => typeof n.props?.testID === 'string' && n.props.testID.startsWith('lingtu-mode-btn-'));
  assert.equal(btns.length, 1);
});

test('readLingtuMapCatalog, readLingtuMapMinimap, and projectWorldToMinimapNormalized parse real LingTu map preview contracts', async () => {
  const seen = [];
  const samplePngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const transport = async (method, url) => {
    seen.push({ method, url });
    if (url.endsWith('/api/v1/slam/maps')) {
      return {
        status: 200,
        body: JSON.stringify({
          schema_version: 1,
          active: 'lab_floor_1',
          maps: [
            { name: 'campus_corridor', content_epoch: 12, can_activate: true, is_active: false, has_pcd: true, has_occupancy: true, has_octomap: true, size_mb: 18.4, patch_count: 42, state: 'READY' },
            { name: 'lab_floor_1', content_epoch: 99, can_activate: true, is_active: true, has_pcd: true, has_occupancy: true, has_octomap: true, size_mb: 42.6, patch_count: 128, state: 'READY' },
            { name: 'draft_unfinished', content_epoch: 5, can_activate: false, activation_blockers: ['missing_octomap'], is_active: false, has_pcd: true, has_occupancy: false, has_octomap: false, size_mb: 3.1, patch_count: 4, state: 'BUILDING' },
          ],
        }),
      };
    }
    if (url.includes('/api/v1/maps/lab_floor_1/minimap')) {
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          map_id: 'lab_floor_1',
          content_epoch: 99,
          frame_id: 'map',
          width: 400,
          height: 300,
          resolution_m: 0.1,
          origin_x: -10.0,
          origin_y: -5.0,
          bounds: { min: [-9.5, -4.5, -0.1], max: [29.5, 24.5, 2.4] },
          point_count: 120000,
          rendered_points: 48000,
          mime_type: 'image/png',
          image_png_b64: samplePngB64,
        }),
      };
    }
    return { status: 404, body: '{}' };
  };

  const catalog = await mod.exports.readLingtuMapCatalog('http://192.168.50.1:5050', transport);
  assert.deepEqual(Array.from(catalog, m => m.name), ['lab_floor_1', 'campus_corridor', 'draft_unfinished']);
  assert.equal(catalog[0].isActive, true);
  assert.equal(catalog[0].sizeMb, 42.6);
  assert.equal(catalog[2].canActivate, false);

  const minimap = await mod.exports.readLingtuMapMinimap(
    'http://192.168.50.1:5050',
    'lab_floor_1',
    { contentEpoch: 99, maxDim: 480 },
    transport,
  );
  assert.ok(minimap);
  assert.equal(minimap.mapId, 'lab_floor_1');
  assert.equal(minimap.width, 400);
  assert.equal(minimap.height, 300);
  assert.equal(minimap.spanXM, 39);
  assert.equal(minimap.spanYM, 29);
  assert.equal(minimap.dataUri, `data:image/png;base64,${samplePngB64}`);
  assert.equal(
    seen[1].url,
    'http://192.168.50.1:5050/api/v1/maps/lab_floor_1/minimap?format=json&max_dim=480&content_epoch=99',
  );

  // World coordinate (10.0, 10.0) -> px = (10 - (-10))/0.1 = 200, py = 299 - (10 - (-5))/0.1 = 149
  const norm = mod.exports.projectWorldToMinimapNormalized(minimap, 10.0, 10.0);
  assert.ok(norm);
  assert.ok(Math.abs(norm.nx - 200.5 / 400) < 1e-6);
  assert.ok(Math.abs(norm.ny - 149.5 / 300) < 1e-6);
  assert.equal(mod.exports.projectWorldToMinimapNormalized(minimap, 999, 999), null);
});

test('LingtuMapPickerModal previews maps and invokes switchMode(nav, selected) on confirm', async () => {
  const modalSource = readFileSync(new URL('../src/components/LingtuMapPickerModal.tsx', import.meta.url), 'utf8');
  const modalCompiled = ts.transpileModule(modalSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const states = [];
  const refs = [];
  const effects = [];
  let cursor = 0;
  let refCursor = 0;
  let effectCursor = 0;
  const reactStub = {
    useState(init) {
      const i = cursor++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], next => {
        states[i] = typeof next === 'function' ? next(states[i]) : next;
      }];
    },
    useRef(init) {
      const i = refCursor++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useMemo(factory) { return factory(); },
    useCallback(fn) { return fn; },
    useEffect(fn, deps) {
      const i = effectCursor++;
      const prev = effects[i];
      const changed = !prev || !deps || deps.some((d, idx) => !Object.is(d, prev[idx]));
      if (changed) {
        effects[i] = deps;
        fn();
      }
    },
  };

  const modalMod = { exports: {} };
  vm.runInNewContext(modalCompiled, {
    module: modalMod,
    exports: modalMod.exports,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: 'Fragment' };
      if (name === 'react-native') {
        return {
          Image: 'Image',
          Pressable: 'Pressable',
          ScrollView: 'ScrollView',
          StyleSheet: { create: value => value },
          View: 'View',
        };
      }
      if (name === './AppText') return { Text: 'Text' };
      if (name === './PointCloudMapView') {
        return {
          PointCloudMapView: 'PointCloudMapView',
          renderPointCloudThumbnailDataUri: cloud => `data:image/png;base64,thumb-${cloud.mapId}`,
        };
      }
      if (name === '../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected LingtuMapPickerModal dependency: ${name}`);
    },
  });

  const switched = [];
  const loadedMaps = [];
  const sampleCloud = name => ({
    mapId: name,
    contentEpoch: name === 'campus_corridor' ? 12 : 99,
    frameId: 'map',
    count: 4,
    rawCount: 16,
    voxelSizeM: 0.2,
    totalPoints: 124000,
    builtAtMs: Date.UTC(2026, 11, 4, 6, 22, 0),
    cleanupState: 'cleaned',
    points: [
      [0, 0, 0],
      [12, 0, 0.6],
      [12, 8, 1.8],
      [0, 8, 2.5],
    ],
    bounds: { minX: 0, maxX: 12, minY: 0, maxY: 8, minZ: 0, maxZ: 2.5 },
    spanXM: 12,
    spanYM: 8,
    spanZM: 2.5,
  });
  const controller = {
    available: true,
    origin: 'http://192.168.50.1:5050',
    state: {
      mode: 'nav',
      activeMap: 'lab_floor_1',
      teleopAvoid: false,
      mapSaveAllowed: false,
      switching: false,
      estopActive: false,
      availableModes: ['teleop', 'teleop_avoid', 'map', 'nav', 'explore'],
      controlState: null,
    },
    controlState: null,
    controlBadge: null,
    controlCue: null,
    localization: { state: 'ready', ready: true, poseFresh: true, hasOdometry: true, x: 4, y: 2, z: 0, yaw: 0.5, label: '已定位', tone: 'ok' },
    mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
    modeLabel: '导航',
    modeTone: 'active',
    panelOpen: false,
    setPanelOpen() { },
    busy: false,
    maps: ['lab_floor_1', 'campus_corridor'],
    mapCatalog: [
      { name: 'lab_floor_1', contentEpoch: 99, isActive: true, canActivate: true, activationBlockers: [], hasPcd: true, hasOccupancy: true, hasOctomap: true, sizeMb: 42.6, patchCount: 128, state: 'READY' },
      { name: 'campus_corridor', contentEpoch: 12, isActive: false, canActivate: true, activationBlockers: [], hasPcd: true, hasOccupancy: true, hasOctomap: true, sizeMb: 18.4, patchCount: 42, state: 'READY' },
    ],
    mapsLoading: false,
    pickingMap: true,
    setPickingMap() { },
    refreshMaps: async () => ['lab_floor_1', 'campus_corridor'],
    loadMapPointCloud: async name => {
      loadedMaps.push(name);
      return sampleCloud(name);
    },
    switchMode: async (mode, mapName) => { switched.push({ mode, mapName }); },
    toggleAvoid: async () => { },
    stopMode: async () => { },
    saveMap: async () => false,
    cancelMapSave: async () => { },
    clearMapSave() { },
    onEstop() { },
    resetEstop: async () => { },
    onManualTakeover() { },
  };

  const renderTree = () => {
    cursor = 0;
    refCursor = 0;
    effectCursor = 0;
    const nodes = [];
    const walk = n => {
      if (n == null || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      nodes.push(n);
      walk(n.props?.children);
    };
    walk(modalMod.exports.LingtuMapPickerModal({ controller, maxWidth: 700, maxHeight: 360, onClose() { } }));
    return nodes;
  };

  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };

  let nodes = renderTree();
  await flush();
  nodes = renderTree();
  await flush();
  nodes = renderTree();
  // Priority 1 loads active map first; Priority 2 preloads remaining right-card 3D thumbnails.
  assert.deepEqual(loadedMaps, ['lab_floor_1', 'campus_corridor']);
  assert.ok(nodes.find(n => n.type === 'PointCloudMapView'));
  assert.ok(nodes.find(n => n.props?.testID === 'lingtu-map-metadata-row'));
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-view-2d'), undefined);
  // Pure icon-only back button carries accessibilityLabel="返回" without verbose text label.
  const backBtn = nodes.find(n => n.props?.testID === 'lingtu-map-picker-close');
  assert.equal(backBtn?.props?.accessibilityLabel, '返回');
  // Every right-side card renders its pure-TS 3D thumbnail image.
  const thumbImages = nodes.filter(n => n.type === 'Image' && typeof n.props?.source?.uri === 'string');
  assert.equal(thumbImages.length, 2);
  // Zero engineering jargon in user-facing labels.
  const textContent = nodes
    .filter(n => n.type === 'Text' && typeof n.props?.children === 'string')
    .map(n => n.props.children)
    .join(' ');
  for (const jargon of ['子图', '体素', '去噪', '压缩', '点云规模']) {
    assert.equal(textContent.includes(jargon), false, `Unexpected engineering jargon: ${jargon}`);
  }
  assert.ok(textContent.includes('尺寸') && textContent.includes('详情'));
  // Active map currently in nav disables confirm button.
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-picker-confirm')?.props?.disabled, true);

  // Expanding 详情 reveals plain 大小 and 更新时间 without cluttering default state.
  nodes.find(n => n.props?.testID === 'lingtu-map-details-toggle').props.onPress();
  nodes = renderTree();
  const expandedText = nodes
    .filter(n => n.type === 'Text' && typeof n.props?.children === 'string')
    .map(n => n.props.children)
    .join(' ');
  assert.ok(expandedText.includes('大小') && expandedText.includes('更新时间'));

  // Collapsing drawer switches 3D viewer to full-width optical centering (viewportInsetLeft = 0) and exposes edge ear-tab.
  const pcOpen = nodes.find(n => n.type === 'PointCloudMapView');
  assert.ok(pcOpen.props.viewportInsetLeft > 0);
  nodes.find(n => n.props?.testID === 'lingtu-map-drawer-toggle').props.onPress();
  nodes = renderTree();
  assert.equal(nodes.find(n => n.type === 'PointCloudMapView').props.viewportInsetLeft, 0);
  assert.ok(nodes.find(n => n.props?.testID === 'lingtu-map-edge-tab'));
  nodes.find(n => n.props?.testID === 'lingtu-map-edge-tab').props.onPress();
  nodes = renderTree();

  // Selecting campus_corridor switches immediately from cached cloud and enables 开始导航.
  nodes.find(n => n.props?.testID === 'lingtu-map-item-campus_corridor').props.onPress();
  nodes = renderTree();
  await flush();
  nodes = renderTree();
  assert.deepEqual(loadedMaps, ['lab_floor_1', 'campus_corridor']);
  const confirmBtn = nodes.find(n => n.props?.testID === 'lingtu-map-picker-confirm');
  assert.equal(confirmBtn.props.disabled, false);
  confirmBtn.props.onPress();
  assert.deepEqual(switched, [{ mode: 'nav', mapName: 'campus_corridor' }]);

  // When robot does NOT advertise 'nav' capability, browsing stays intact while activation is disabled.
  controller.state = {
    ...controller.state,
    mode: 'teleop',
    availableModes: ['teleop', 'teleop_avoid', 'map'],
  };
  nodes = renderTree();
  const gatedConfirm = nodes.find(n => n.props?.testID === 'lingtu-map-picker-confirm');
  assert.equal(gatedConfirm.props.disabled, true);
  gatedConfirm.props.onPress();
  assert.equal(switched.length, 1);
});

test('readLingtuMapPointCloud + compressLingtuPointCloud + quantized packPointCloudScene compress 3D maps cleanly', async () => {
  const seen = [];
  const densePoints = [];
  for (let i = 0; i < 1200; i += 1) {
    densePoints.push([
      (i % 40) * 0.25 + ((i % 3) * 0.01),
      Math.floor(i / 40) * 0.25,
      (i % 10) * 0.25,
    ]);
  }
  const transport = async (method, url) => {
    seen.push({ method, url });
    return {
      status: 200,
      body: JSON.stringify({
        schema_version: 1,
        name: 'lab_floor_1',
        content_epoch: 99,
        frame_id: 'map',
        count: densePoints.length,
        total_points: 128000,
        built_at_ms: 1764830000000,
        cleanup_state: 'cleaned',
        points: densePoints,
      }),
    };
  };

  const cloud = await mod.exports.readLingtuMapPointCloud(
    'http://192.168.50.1:5050',
    'lab_floor_1',
    { contentEpoch: 99 },
    transport,
  );
  assert.ok(cloud);
  assert.equal(cloud.mapId, 'lab_floor_1');
  assert.equal(cloud.count, 1200);
  assert.equal(cloud.totalPoints, 128000);
  assert.equal(cloud.builtAtMs, 1764830000000);
  assert.equal(cloud.cleanupState, 'cleaned');
  assert.equal(
    seen[0].url,
    'http://192.168.50.1:5050/api/v1/maps/lab_floor_1/preview?content_epoch=99',
  );

  // Voxel-compress 1200 points down to <= 300 representative centroids.
  const compressed = mod.exports.compressLingtuPointCloud(cloud, 300);
  assert.ok(compressed.count <= 300);
  assert.equal(compressed.rawCount, 1200);
  assert.ok(compressed.voxelSizeM > 0);

  // Verify PointCloudMapView.packPointCloudScene emits compact 4-int-per-point quantized payload.
  const pcSource = readFileSync(new URL('../src/components/PointCloudMapView.tsx', import.meta.url), 'utf8');
  const pcCompiled = ts.transpileModule(pcSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const pcMod = { exports: {} };
  vm.runInNewContext(pcCompiled, {
    module: pcMod,
    exports: pcMod.exports,
    require(name) {
      if (name === 'react') return { createElement: () => null, useEffect() {}, useMemo: f => f(), useRef: v => ({ current: v }), useState: v => [v, () => {}] };
      if (name === 'react/jsx-runtime') return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }) };
      if (name === 'react-native') return { Platform: { OS: 'android' }, StyleSheet: { create: v => v }, View: 'View' };
      if (name === '../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected PointCloudMapView dep: ${name}`);
    },
  });
  const packed = pcMod.exports.packPointCloudScene(compressed, { x: 5, y: 4, z: 0.3, yaw: 0.5 });
  assert.equal(packed.pointCount, compressed.count);
  assert.equal(packed.packed.length, compressed.count * 4);
  assert.equal(packed.scale, 20);
  assert.equal(packed.robot.yaw, 0.5);

  // Verify pure-TS 3D isometric thumbnail PNG encoder outputs a valid RFC 2083 indexed transparent PNG.
  const thumbUri = pcMod.exports.renderPointCloudThumbnailDataUri(compressed, { width: 120, height: 80 });
  assert.ok(thumbUri.startsWith('data:image/png;base64,'));
  const pngBytes = Buffer.from(thumbUri.slice('data:image/png;base64,'.length), 'base64');
  assert.deepEqual(Array.from(pngBytes.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = {};
  for (let off = 8; off < pngBytes.length;) {
    const len = pngBytes.readUInt32BE(off);
    const type = pngBytes.subarray(off + 4, off + 8).toString('ascii');
    chunks[type] = pngBytes.subarray(off + 8, off + 8 + len);
    off += 12 + len;
  }
  assert.equal(chunks.IHDR.readUInt32BE(0), 120);
  assert.equal(chunks.IHDR.readUInt32BE(4), 80);
  assert.equal(chunks.IHDR[9], 3);
  assert.equal(chunks.PLTE.length, 65 * 3);
  assert.deepEqual(Array.from(chunks.tRNS), [0]);
  const inflated = inflateSync(chunks.IDAT);
  assert.equal(inflated.length, (120 + 1) * 80);
  let litPixels = 0;
  for (let y = 0; y < 80; y += 1) {
    for (let x = 0; x < 120; x += 1) {
      if (inflated[y * 121 + 1 + x] > 0) litPixels += 1;
    }
  }
  assert.ok(litPixels > 50, `Expected >50 lit 3D pixels in PNG thumbnail, got ${litPixels}`);
});

test('P0/P1 LingTu safety & truthfulness: unknown E-STOP read, bounded fetch, empty 202 rejection, and useLingtuControl epoch/dedup/save races', async () => {
  // 1. Mode 200 + E-STOP read failure MUST NOT coerce estopStateKnown to true.
  const unknownEstopSnap = await readLingtuControlState('http://192.168.50.1:5050', async (_m, url) => {
    if (url.endsWith('/api/v1/mode')) {
      return { status: 200, body: JSON.stringify({ available: true, mode: 'nav', active_map: 'lab' }) };
    }
    throw new Error('estop_timeout');
  });
  assert.ok(unknownEstopSnap);
  assert.equal(unknownEstopSnap.estopActive, false);
  assert.equal(unknownEstopSnap.estopStateKnown, false);

  // 2. Standard fetch transport rejects oversized response payloads.
  const boundedFetch = mod.exports.createFetchTransport(async () => ({
    status: 200,
    headers: { get: k => (k.toLowerCase() === 'content-length' ? '5000000' : null) },
    text: async () => 'x'.repeat(100),
  }), 1024);
  await assert.rejects(() => boundedFetch('GET', 'http://192.168.50.1:5050/api/v1/maps/a/preview', null, 1000), /lan_response_too_large/);

  // 3. Empty 202 in switchLingtuMode is rejected as unconfirmed instead of { ok: true, state: null }.
  const emptySwitch = await switchLingtuMode('http://192.168.50.1:5050', 'nav', { mapName: 'lab' }, async () => ({
    status: 202,
    body: '',
  }));
  assert.equal(emptySwitch.ok, false);

  // 4. Empty 202 in startLingtuMapSave without operation_id MUST NOT report completedImmediately=true.
  const emptySave = await startLingtuMapSave('http://192.168.50.1:5050', { name: 'lab_new' }, async () => ({
    status: 202,
    body: '',
  }));
  assert.equal(emptySave.ok, true);
  assert.equal(emptySave.operation, null);
  assert.equal(emptySave.completedImmediately, false);

  // 5. Real useLingtuControl hook harness (with effect cleanup!) verifies session epoch, non-optimistic E-STOP, dedup, and save cancel race.
  const hookSource = readFileSync(resolve(rootDir, 'src/features/control/useLingtuControl.ts'), 'utf8');
  const compiledHook = ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const states = [];
  const refs = [];
  const memos = [];
  const callbacks = [];
  const effects = [];
  let sIdx = 0; let rIdx = 0; let mIdx = 0; let cIdx = 0; let eIdx = 0;
  const reactStub = {
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
    },
    useRef(init) {
      const i = rIdx++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useMemo(factory, deps) {
      const i = mIdx++;
      const prev = memos[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        memos[i] = { deps, value: factory() };
      }
      return memos[i].value;
    },
    useCallback(fn, deps) {
      const i = cIdx++;
      const prev = callbacks[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        callbacks[i] = { deps, value: fn };
      }
      return callbacks[i].value;
    },
    useEffect(fn, deps) {
      const i = eIdx++;
      const prev = effects[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        prev?.cleanup?.();
        const cleanup = fn();
        effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
      }
    },
  };
  const hookMod = { exports: {} };
  vm.runInNewContext(compiledHook, {
    module: hookMod,
    exports: hookMod.exports,
    URL,
    Date,
    Set,
    Map,
    Promise,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
      if (name === '../../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected hook dep: ${name}`);
    },
  });

  let resolveSlowMode = null;
  let previewCalls = 0;
  let resolvePreview = null;
  let estopShouldFail = false;
  let resolveSaveStart = null;
  const cancelledOps = [];
  const transport = async (method, url) => {
    if (url.endsWith('/api/v1/mode')) {
      return new Promise(resolve => { resolveSlowMode = resolve; });
    }
    if (url.endsWith('/api/v1/localization/status')) {
      return { status: 200, body: JSON.stringify({ state: 'ready', ready: true, pose_fresh: true, has_odometry: true, x: 1, y: 2 }) };
    }
    if (url.endsWith('/api/v1/safety/modes/estop') && method === 'GET') {
      return { status: 200, body: JSON.stringify({ active: false }) };
    }
    if (url.endsWith('/api/v1/safety/modes/estop') && method === 'POST') {
      if (estopShouldFail) throw new Error('estop_net_err');
      return { status: 200, body: JSON.stringify({ ok: true }) };
    }
    if (url.includes('/preview')) {
      previewCalls += 1;
      return new Promise(resolve => { resolvePreview = resolve; });
    }
    if (url.endsWith('/api/v1/map/save')) {
      return new Promise(resolve => { resolveSaveStart = resolve; });
    }
    if (url.endsWith('/cancel')) {
      cancelledOps.push(url);
      return { status: 200, body: JSON.stringify({ ok: true }) };
    }
    return { status: 404, body: '{}' };
  };

  const renderHook = props => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    return hookMod.exports.useLingtuControl({ transport, ...props });
  };

  const flushMacro = () => new Promise(resolve => setTimeout(resolve, 0));

  // Start connected, disconnect BEFORE slow /api/v1/mode resolves -> late response MUST NOT flip available=true!
  let ctrl = renderHook({ appActive: true, connected: true, host: '192.168.50.1' });
  const staleResolver = resolveSlowMode;
  ctrl = renderHook({ appActive: false, connected: false, host: '192.168.50.1' });
  staleResolver({ status: 200, body: JSON.stringify({ available: true, mode: 'nav', active_map: 'lab' }) });
  await flushMacro();
  ctrl = renderHook({ appActive: false, connected: false, host: '192.168.50.1' });
  assert.equal(ctrl.available, false, 'stale mode reply after disconnect/background must be rejected by sessionEpoch');

  // Reconnect cleanly:
  ctrl = renderHook({ appActive: true, connected: true, host: '192.168.50.1' });
  resolveSlowMode({ status: 200, body: JSON.stringify({ available: true, mode: 'map', map_save_allowed: true }) });
  await flushMacro();
  ctrl = renderHook({ appActive: true, connected: true, host: '192.168.50.1' });
  assert.equal(ctrl.available, true);

  // Concurrent loadMapPointCloud calls for same map+epoch deduplicate to 1 network fetch!
  const p1 = ctrl.loadMapPointCloud('lab_floor_1', 99);
  const p2 = ctrl.loadMapPointCloud('lab_floor_1', 99);
  const p3 = ctrl.loadMapPointCloud('lab_floor_1', 99);
  assert.equal(previewCalls, 1, 'concurrent loadMapPointCloud calls must share in-flight Promise');
  resolvePreview({ status: 200, body: JSON.stringify({ name: 'lab_floor_1', content_epoch: 99, points: [[0, 0, 0], [1, 1, 1]] }) });
  const [c1, c2, c3] = await Promise.all([p1, p2, p3]);
  assert.equal(c1.mapId, 'lab_floor_1');
  assert.equal(c2, c1);
  assert.equal(c3, c1);

  // Non-optimistic onEstop: transport failure sets estopUnconfirmed=true and NEVER marks estopActive=true.
  estopShouldFail = true;
  const estopPromise = ctrl.onEstop();
  await flushMacro();
  resolveSlowMode({ status: 200, body: JSON.stringify({ available: true, mode: 'map', map_save_allowed: true }) });
  const outcome = await estopPromise;
  ctrl = renderHook({ appActive: true, connected: true, host: '192.168.50.1' });
  assert.equal(outcome, 'unconfirmed');
  assert.equal(ctrl.estopUnconfirmed, true);
  assert.equal(ctrl.state.estopActive, false, 'failed E-STOP must not optimistically claim estopActive=true');

  // Cancelling map save before startLingtuMapSave returns cancels late operationId and never revives saving state.
  const savePromise = ctrl.saveMap('new_map');
  ctrl = renderHook({ appActive: true, connected: true, host: '192.168.50.1' });
  await ctrl.cancelMapSave();
  ctrl = renderHook({ appActive: true, connected: true, host: '192.168.50.1' });
  assert.equal(ctrl.mapSave.phase, 'idle');
  resolveSaveStart({ status: 202, body: JSON.stringify({ operation_id: 'op-late-99', name: 'new_map', status: 'running' }) });
  await savePromise;
  await flushMacro();
  ctrl = renderHook({ appActive: true, connected: true, host: '192.168.50.1' });
  assert.equal(ctrl.mapSave.phase, 'idle', 'late save start reply must not revive cancelled save');
  assert.equal(cancelledOps.length, 1, 'late operation_id must be cancelled on server');

  for (const eff of effects) eff?.cleanup?.();
});

test('LingtuMapPickerModal deduplicates 4 renders, blocks stale poseFresh=false, uses 启用此图, and keeps modal open on failed switch', async () => {
  const modalSource = readFileSync(new URL('../src/components/LingtuMapPickerModal.tsx', import.meta.url), 'utf8');
  const modalCompiled = ts.transpileModule(modalSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const states = []; const refs = []; const memos = []; const callbacks = []; const effects = [];
  let sIdx = 0; let rIdx = 0; let mIdx = 0; let cIdx = 0; let eIdx = 0;
  const reactStub = {
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
    },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(factory, deps) {
      const i = mIdx++; const prev = memos[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) memos[i] = { deps, value: factory() };
      return memos[i].value;
    },
    useCallback(fn, deps) {
      const i = cIdx++; const prev = callbacks[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) callbacks[i] = { deps, value: fn };
      return callbacks[i].value;
    },
    useEffect(fn, deps) {
      const i = eIdx++; const prev = effects[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        prev?.cleanup?.();
        const cleanup = fn();
        effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
      }
    },
  };
  const modalMod = { exports: {} };
  vm.runInNewContext(modalCompiled, {
    module: modalMod,
    exports: modalMod.exports,
    Set,
    Promise,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }), Fragment: 'Fragment' };
      if (name === 'react-native') return { Image: 'Image', Pressable: 'Pressable', ScrollView: 'ScrollView', StyleSheet: { create: v => v }, View: 'View' };
      if (name === './AppText') return { Text: 'Text' };
      if (name === './PointCloudMapView') return { PointCloudMapView: 'PointCloudMapView', renderPointCloudThumbnailDataUri: () => 'data:image/png;base64,ok' };
      if (name === '../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });

  let loadCalls = 0;
  let resolveCloud = null;
  let closed = 0;
  const loadMapPointCloud = () => {
    loadCalls += 1;
    return new Promise(resolve => { resolveCloud = resolve; });
  };
  const refreshMaps = async () => ['lab_floor_1'];
  const switchMode = async () => false;
  const catalog = [{ name: 'lab_floor_1', contentEpoch: 99, isActive: false, canActivate: true, activationBlockers: [], hasPcd: true, hasOccupancy: true, hasOctomap: true, sizeMb: 12, patchCount: 10, state: 'READY' }];
  const maps = ['lab_floor_1'];

  const renderTree = () => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    const nodes = [];
    const walk = n => {
      if (n == null || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      nodes.push(n);
      walk(n.props?.children);
    };
    // Fresh controller wrapper object on every parent render!
    const controller = {
      available: true,
      origin: 'http://192.168.50.1:5050',
      state: { mode: 'teleop_avoid', activeMap: 'lab_floor_1', teleopAvoid: true, mapSaveAllowed: false, switching: false, estopActive: false, availableModes: ['teleop', 'nav'], controlState: null },
      controlState: null, controlBadge: null, controlCue: null,
      localization: { state: 'ready', ready: true, poseFresh: false, hasOdometry: true, x: 4, y: 2, z: 0, yaw: 0.5, label: '位姿过期', tone: 'warn' },
      mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
      modeLabel: '避障', modeTone: 'normal', panelOpen: false, setPanelOpen() {}, busy: false,
      maps, mapCatalog: catalog, mapsLoading: false, pickingMap: true, setPickingMap() {},
      refreshMaps, loadMapPointCloud, switchMode, toggleAvoid: async () => {}, stopMode: async () => {},
      saveMap: async () => false, cancelMapSave: async () => {}, clearMapSave() {}, onEstop() {}, resetEstop: async () => {}, onManualTakeover() {},
    };
    walk(modalMod.exports.LingtuMapPickerModal({ controller, maxWidth: 700, maxHeight: 360, onClose: () => { closed += 1; } }));
    return nodes;
  };

  // 4 parent re-renders before first cloud resolves must ONLY invoke loadMapPointCloud ONCE!
  for (let i = 0; i < 4; i += 1) renderTree();
  assert.equal(loadCalls, 1, '4 parent renders with fresh controller objects must not duplicate point cloud downloads');

  resolveCloud({ mapId: 'lab_floor_1', contentEpoch: 99, frameId: 'map', count: 2, totalPoints: 2, points: [[0, 0, 0], [1, 1, 1]], bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1, minZ: 0, maxZ: 1 }, spanXM: 1, spanYM: 1, spanZM: 1 });
  await Promise.resolve(); await Promise.resolve();
  const nodes = renderTree();
  const pc = nodes.find(n => n.type === 'PointCloudMapView');
  assert.ok(pc);
  assert.equal(pc.props.robotPose, null, 'expired poseFresh=false must suppress robotPose and 距本机');

  const confirmBtn = nodes.find(n => n.props?.testID === 'lingtu-map-picker-confirm');
  const confirmText = nodes.filter(n => n.type === 'Text' && typeof n.props?.children === 'string').map(n => n.props.children).join(' ');
  assert.ok(confirmText.includes('启用此图'), 'CTA must truthfully say 启用此图');
  await confirmBtn.props.onPress();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(closed, 0, 'modal must remain open when switchMode returns false (unconfirmed)');
  for (const eff of effects) eff?.cleanup?.();
});

test('LingtuModePanel exposes non-emergency 结束任务 during nav/explore and hides 去导航 when save result is unknown', () => {
  const panelSource = readFileSync(resolve(rootDir, 'src/components/LingtuModePanel.tsx'), 'utf8');
  const compiledPanel = ts.transpileModule(panelSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const slots = []; let cursor = 0;
  const reactStub = {
    useState(init) { const i = cursor++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }]; },
    useEffect() {},
  };
  const panelMod = { exports: {} };
  vm.runInNewContext(compiledPanel, {
    module: panelMod, exports: panelMod.exports, setTimeout, clearTimeout,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }), Fragment: 'Fragment' };
      if (name === 'react-native') return { KeyboardAvoidingView: 'KeyboardAvoidingView', Platform: { OS: 'web' }, Pressable: 'Pressable', ScrollView: 'ScrollView', StyleSheet: { create: v => v }, View: 'View' };
      if (name === './AppText') return { Text: 'Text', TextInput: 'TextInput' };
      if (name === '../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });

  let stops = 0;
  const controller = {
    available: true, origin: 'http://192.168.50.1:5050',
    state: { mode: 'nav', activeMap: 'lab_floor_1', teleopAvoid: false, mapSaveAllowed: false, switching: false, estopActive: false, availableModes: ['teleop', 'map', 'nav', 'explore'], controlState: null },
    controlState: null, controlBadge: null, controlCue: null, localization: null,
    mapSave: { phase: 'unknown', operationId: null, mapName: 'new_map', stageLabel: '结果未知', progress: null, error: '保存结果未确认' },
    modeLabel: '导航', modeTone: 'active', panelOpen: true, setPanelOpen() {}, busy: false, maps: [], mapsLoading: false, pickingMap: false, setPickingMap() {},
    refreshMaps: async () => [], switchMode: async () => true, toggleAvoid: async () => {},
    stopMode: async () => { stops += 1; return true; },
    saveMap: async () => false, cancelMapSave: async () => {}, clearMapSave() {}, onEstop() {}, resetEstop: async () => {}, onManualTakeover() {},
  };
  cursor = 0;
  const nodes = [];
  const walk = n => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(walk); return; } nodes.push(n); walk(n.props?.children); };
  walk(panelMod.exports.LingtuModePanel({ controller, onClose() {} }));

  const stopBtn = nodes.find(n => n.props?.testID === 'lingtu-mode-stop');
  assert.ok(stopBtn, 'nav mode must expose non-emergency 结束任务 button');
  stopBtn.props.onPress();
  assert.equal(stops, 1);
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-save-go-nav'), undefined, 'unknown map save result must not show 去导航');
});

test('Re-audit regressions: strict estop booleans, missing mode rejection, origin-switch clear, rapid A->B->A map preview, and save run isolation', async () => {
  // 1. Stringified active:"false" + enabled:false MUST parse as estopActive=false (never Boolean("false")=true).
  const strictBoolSnap = await readLingtuControlState('http://192.168.50.1:5050', async (_m, url) => {
    if (url.endsWith('/api/v1/mode')) {
      return { status: 200, body: JSON.stringify({ available: true, mode: 'teleop', active_map: null }) };
    }
    return { status: 200, body: JSON.stringify({ active: 'false', enabled: false }) };
  });
  assert.ok(strictBoolSnap);
  assert.equal(strictBoolSnap.estopActive, false);
  assert.equal(strictBoolSnap.estopStateKnown, true);

  // 2. Missing mode field MUST return null instead of defaulting to teleop_avoid.
  assert.equal(mod.exports.parseLingtuModePayload({ available: true, active_map: 'lab' }, false), null);

  // 3. Rapid A -> B -> A in LingtuMapPickerModal subscribes to in-flight A Promise instead of getting stuck loading.
  const modalSource = readFileSync(new URL('../src/components/LingtuMapPickerModal.tsx', import.meta.url), 'utf8');
  const modalCompiled = ts.transpileModule(modalSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const states = []; const refs = []; const memos = []; const callbacks = []; const effects = [];
  let sIdx = 0; let rIdx = 0; let mIdx = 0; let cIdx = 0; let eIdx = 0;
  const reactStub = {
    useState(init) { const i = sIdx++; if (!(i in states)) states[i] = typeof init === 'function' ? init() : init; return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }]; },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(f, d) { const i = mIdx++; const p = memos[i]; if (!p || !d || d.some((x, k) => !Object.is(x, p.d[k]))) memos[i] = { d, v: f() }; return memos[i].v; },
    useCallback(f, d) { const i = cIdx++; const p = callbacks[i]; if (!p || !d || d.some((x, k) => !Object.is(x, p.d[k]))) callbacks[i] = { d, v: f }; return callbacks[i].v; },
    useEffect(f, d) { const i = eIdx++; const p = effects[i]; if (!p || !d || d.some((x, k) => !Object.is(x, p.d[k]))) { p?.c?.(); const c = f(); effects[i] = { d, c: typeof c === 'function' ? c : null }; } },
  };
  const modalMod = { exports: {} };
  vm.runInNewContext(modalCompiled, {
    module: modalMod, exports: modalMod.exports, Set, Promise,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }), Fragment: 'Fragment' };
      if (name === 'react-native') return { Image: 'Image', Pressable: 'Pressable', ScrollView: 'ScrollView', StyleSheet: { create: v => v, absoluteFill: {} }, View: 'View' };
      if (name === './AppText') return { Text: 'Text' };
      if (name === './PointCloudMapView') return { PointCloudMapView: 'PointCloudMapView', renderPointCloudThumbnailDataUri: () => 'data:image/png;base64,AA==' };
      if (name === '../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });
  const resolvers = {};
  const loadedSeq = [];
  const loadMapPointCloud = name => {
    loadedSeq.push(name);
    return new Promise(resolve => { resolvers[name] = resolve; });
  };
  const catalog = [
    { name: 'map_A', contentEpoch: 1, isActive: true, canActivate: true, sizeMb: 1, patchCount: 1, state: 'ready', activationBlockers: [] },
    { name: 'map_B', contentEpoch: 2, isActive: false, canActivate: true, sizeMb: 1, patchCount: 1, state: 'ready', activationBlockers: [] },
  ];
  const controller = {
    available: true, origin: 'http://192.168.50.1:5050',
    state: { mode: 'teleop_avoid', activeMap: 'map_A', teleopAvoid: true, mapSaveAllowed: false, switching: false, estopActive: false, availableModes: ['teleop', 'nav'], controlState: null },
    controlState: null, controlBadge: null, controlCue: null, localization: null,
    mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
    modeLabel: '避障', modeTone: 'normal', panelOpen: false, setPanelOpen() {}, busy: false,
    maps: ['map_A', 'map_B'], mapCatalog: catalog, mapsLoading: false, pickingMap: true, setPickingMap() {},
    refreshMaps: async () => ['map_A', 'map_B'], loadMapPointCloud, switchMode: async () => true,
    toggleAvoid: async () => {}, stopMode: async () => true, saveMap: async () => false, cancelMapSave: async () => {}, clearMapSave() {},
    onEstop: async () => 'confirmed', resetEstop: async () => {}, onManualTakeover: async () => true,
  };
  const renderModal = () => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    const nodes = [];
    const walk = n => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(walk); return; } nodes.push(n); walk(n.props?.children); };
    walk(modalMod.exports.LingtuMapPickerModal({ controller, maxWidth: 700, maxHeight: 360, onClose() {} }));
    return nodes;
  };
  let nodes = renderModal(); // starts loading map_A
  const cardB = nodes.find(n => n.props?.testID === 'lingtu-map-item-map_B');
  cardB.props.onPress();
  nodes = renderModal(); // switches to map_B
  const cardA = nodes.find(n => n.props?.testID === 'lingtu-map-item-map_A');
  cardA.props.onPress();
  nodes = renderModal(); // switches back to map_A while A is still in flight
  assert.deepEqual(loadedSeq, ['map_A', 'map_B'], 'A->B->A must reuse in-flight A Promise without duplicate fetch');
  resolvers.map_A({ mapId: 'map_A', contentEpoch: 1, frameId: 'map', count: 2, totalPoints: 2, points: [[0, 0, 0], [1, 1, 1]], bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1, minZ: 0, maxZ: 1 }, spanXM: 1, spanYM: 1, spanZM: 1 });
  resolvers.map_B(null);
  await new Promise(resolve => setTimeout(resolve, 0));
  nodes = renderModal();
  assert.ok(nodes.find(n => n.type === 'PointCloudMapView'), 'rapid A->B->A must render 3D map_A instead of staying stuck in loading');
  for (const eff of effects) eff?.c?.();
});

test('Optimized dense 3D voxel compression preserves UTM precision, handles stale bounds fallback, fuses parse+compress, and eliminates WebGL idle spin', () => {
  // 1. Large UTM-scale coordinates (500,000m offset) + negative Z must keep sub-2mm centroid accuracy.
  const utmPoints = [];
  const baseX = 500_123.456;
  const baseY = 3_456_789.123;
  for (let i = 0; i < 600; i += 1) {
    const gx = i % 20;
    const gy = Math.floor(i / 20) % 15;
    utmPoints.push([baseX + gx * 0.5 + 0.001 * (i % 3), baseY + gy * 0.5, -1.25 + (i % 4) * 0.25]);
  }
  const utmCloud = mod.exports.parseLingtuMapPreviewPayload({ name: 'utm_site', points: utmPoints }, 'utm_site');
  assert.ok(utmCloud);
  assert.equal(utmCloud.count, 600);
  const utmCompressed = mod.exports.compressLingtuPointCloud(utmCloud, 200);
  assert.ok(utmCompressed.count > 0 && utmCompressed.count <= 200);
  assert.ok(ArrayBuffer.isView(utmCompressed.packedCoords) && utmCompressed.packedCoords.BYTES_PER_ELEMENT === 8);
  assert.equal(utmCompressed.packedCoords.length, utmCompressed.count * 3);
  for (const [x, y, z] of utmCompressed.points) {
    assert.ok(x >= baseX - 0.01 && x <= baseX + 10.1, `UTM x out of bounds: ${x}`);
    assert.ok(y >= baseY - 0.01 && y <= baseY + 7.6, `UTM y out of bounds: ${y}`);
    assert.ok(z >= -1.26 && z <= -0.49, `negative z out of bounds: ${z}`);
  }

  // 2. Stale/wrong bounds on a synthetic cloud must cleanly fall back to sparse hash without throwing or corrupting output.
  const staleBoundsCloud = {
    ...utmCloud,
    bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1, minZ: 0, maxZ: 1 },
    spanXM: 1,
    spanYM: 1,
    spanZM: 1,
  };
  const fallbackCompressed = mod.exports.compressLingtuPointCloud(staleBoundsCloud, 200);
  assert.ok(fallbackCompressed.count > 0 && fallbackCompressed.count <= 200);

  // 3. Fused parseLingtuMapPreviewPayload(..., targetMaxPoints) skips allocating full raw tuple list while compressing directly.
  const fused = mod.exports.parseLingtuMapPreviewPayload({ name: 'utm_site', points: utmPoints }, 'utm_site', 200);
  assert.ok(fused);
  assert.equal(fused.rawCount, 600);
  assert.ok(fused.count <= 200);
  assert.ok(fused.voxelSizeM > 0);
  assert.equal(fused.packedCoords.length, fused.count * 3);

  // 4. PointCloudMapView WebGL viewer uses on-demand RAF scheduling + cached shader locations + single computeMvp per frame.
  const pcSource = readFileSync(new URL('../src/components/PointCloudMapView.tsx', import.meta.url), 'utf8');
  assert.ok(pcSource.includes('function scheduleFrame()'), 'WebGL viewer must schedule RAF on demand instead of spinning at 60fps while idle');
  assert.ok(pcSource.includes('if (moving || state.dirty) {'), 'tick() must stop scheduling frames once camera settles');
  assert.ok(pcSource.includes('state.glPtsMvpLoc = gl.getUniformLocation'), 'WebGL shader uniform locations must be cached once at init');
  assert.ok(pcSource.includes('drawAxesTriad(cam.view)'), 'render() must reuse single computeMvp(w, h) for both WebGL and axes triad');

  // 5. Binary LE Int16 Base64 bridge encoder round-trips bit-for-bit, shrinks payload, and falls back for huge coordinates.
  const pcMod = { exports: {} };
  const pcCompiled = ts.transpileModule(pcSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(pcCompiled, {
    module: pcMod,
    exports: pcMod.exports,
    Int16Array,
    Int32Array,
    Uint8Array,
    Float32Array,
    Float64Array,
    Math,
    JSON,
    require(name) {
      if (name === 'react') return { useEffect() {}, useMemo: f => f(), useRef: v => ({ current: v }), useState: v => [v, () => {}] };
      if (name === 'react/jsx-runtime') return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }), Fragment: 'Fragment' };
      if (name === 'react-native') return { Platform: { OS: 'android' }, StyleSheet: { create: v => v, absoluteFill: {} }, View: 'View' };
      if (name === './AppText') return { Text: 'Text' };
      if (name === '../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected PointCloudMapView dep: ${name}`);
    },
  });
  const scene = pcMod.exports.packPointCloudScene(utmCompressed);
  assert.ok(scene && scene.packed instanceof Int16Array, 'normal-scale scene must pack directly into Int16Array without secondary copy');
  const bridgeJson = pcMod.exports.encodePackedSceneForBridge(scene);
  assert.equal(typeof bridgeJson, 'string', 'encodePackedSceneForBridge must return serialized JSON string');
  const bridge = JSON.parse(bridgeJson);
  assert.equal(typeof bridge.packedB64, 'string', 'normal-scale scene must encode as binary packedB64');
  assert.equal('packed' in bridge, false, 'packedB64 payload must omit redundant ASCII integer array');
  const decodedBytes = Buffer.from(bridge.packedB64, 'base64');
  const decodedI16 = new Int16Array(decodedBytes.buffer, decodedBytes.byteOffset, decodedBytes.byteLength >> 1);
  assert.equal(decodedI16.length, scene.packed.length);
  for (let i = 0; i < scene.packed.length; i += 1) {
    assert.equal(decodedI16[i], scene.packed[i], `Int16 round-trip mismatch at index ${i}`);
  }
  const b64JsonLen = bridgeJson.length;
  const legacyJsonLen = JSON.stringify({ ...scene, packed: Array.from(scene.packed) }).length;
  assert.ok(b64JsonLen < legacyJsonLen, `expected packedB64 JSON (${b64JsonLen}) to shrink vs legacy (${legacyJsonLen})`);

  // Out-of-Int16-range coordinate (> ±1638m from center) must fall back safely to integer array without truncation.
  const hugeScene = { ...scene, pointCount: 1, packed: new Int32Array([40000, -40000, 12, 128]) };
  const hugeBridge = JSON.parse(pcMod.exports.encodePackedSceneForBridge(hugeScene));
  assert.equal('packedB64' in hugeBridge, false, 'out-of-range scene must fall back from Int16');
  assert.deepEqual(hugeBridge.packed, [40000, -40000, 12, 128]);

  // 6. Exact 3D voxel centroid denoising check (anti-first-hit regression guard):
  // A flat floor at z=0.37m with symmetric +-30mm noise across 20 points per voxel MUST average
  // down to RMSE < 10mm (first-hit would stay ~25-30mm!).
  const noisyFloor = [];
  let s = 42;
  const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 20_000; i += 1) {
    const noise = (r() + r() + r() - 1.5) * 0.06;
    noisyFloor.push([r() * 10 - 5, r() * 10 - 5, 0.37 + noise]);
  }
  const noisyCloud = mod.exports.parseLingtuMapPreviewPayload({ name: 'denoised_floor', points: noisyFloor }, 'denoised_floor');
  const denoised = mod.exports.compressLingtuPointCloud(noisyCloud, 800);
  let sumSq = 0;
  for (const [, , z] of denoised.points) {
    const err = z - 0.37;
    sumSq += err * err;
  }
  const rmseMm = Math.sqrt(sumSq / denoised.points.length) * 1000;
  assert.ok(rmseMm < 10, `exact voxel centroid must denoise floor RMSE below 10mm (got ${rmseMm.toFixed(2)}mm)`);

  // 7. Thumbnail rasterizer must NOT skip tail points via raw-order striding.
  assert.doesNotMatch(pcSource, /const stride = rawN > 3_200/, 'thumbnail rasterizer must project 100% of points without raw striding');
});

test('useLingtuControl sends teleop_avoid:false for plain teleop and normalizes stop/takeover to plain teleop unless G20 owns avoid', async () => {
  const hookSrc = readFileSync(new URL('../src/features/control/useLingtuControl.ts', import.meta.url), 'utf8');
  const hookCompiled = ts.transpileModule(hookSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const states = [];
  const refs = [];
  const effects = [];
  let cursor = 0;
  let refCursor = 0;
  let effectCursor = 0;
  const reactStub = {
    useState(init) {
      const i = cursor++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], next => {
        states[i] = typeof next === 'function' ? next(states[i]) : next;
      }];
    },
    useRef(init) {
      const i = refCursor++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useMemo(factory) { return factory(); },
    useCallback(fn) { return fn; },
    useEffect(fn, deps) {
      const i = effectCursor++;
      const prev = effects[i];
      const changed = !prev || !deps || deps.some((d, idx) => !Object.is(d, prev[idx]));
      if (changed) {
        effects[i] = deps;
        fn();
      }
    },
  };

  const hookMod = { exports: {} };
  vm.runInNewContext(hookCompiled, {
    module: hookMod,
    exports: hookMod.exports,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    AbortController,
    URL,
    Date,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
      if (name === '../../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected useLingtuControl dependency: ${name}`);
    },
  });

  const requests = [];
  let currentMode = 'nav';
  let currentMap = 'lab_floor_1';
  let currentOwner = 'autonomy';
  const transport = async (method, url, jsonBody) => {
    const parsedBody = jsonBody ? JSON.parse(jsonBody) : null;
    requests.push({ method, url, body: parsedBody });
    if (url.endsWith('/api/v1/mode/stop')) {
      // Simulate older robot firmware whose /mode/stop still lands in teleop_avoid.
      currentMode = 'teleop_avoid';
      currentMap = null;
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          mode: currentMode,
          active_map: currentMap,
          teleop_avoid: true,
          available_modes: ['teleop', 'teleop_avoid', 'map', 'nav'],
          control_state: { owner: currentOwner, delegated: false, await_center_unlock: false, delegation_degraded: false },
        }),
      };
    }
    if (url.endsWith('/api/v1/mode/switch')) {
      currentMode = parsedBody.mode;
      currentMap = currentMode === 'nav' ? (parsedBody.map_name ?? currentMap) : null;
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          mode: currentMode,
          active_map: currentMap,
          teleop_avoid: currentMode === 'teleop_avoid',
          available_modes: ['teleop', 'teleop_avoid', 'map', 'nav'],
          control_state: { owner: 'app_teleop', delegated: false, await_center_unlock: false, delegation_degraded: false },
        }),
      };
    }
    if (url.endsWith('/api/v1/safety/modes/estop')) {
      return { status: 200, body: JSON.stringify({ active: false }) };
    }
    return {
      status: 200,
      body: JSON.stringify({
        mode: currentMode,
        active_map: currentMap,
        teleop_avoid: currentMode === 'teleop_avoid',
        available_modes: ['teleop', 'teleop_avoid', 'map', 'nav'],
        control_state: { owner: currentOwner, delegated: false, await_center_unlock: false, delegation_degraded: false },
      }),
    };
  };

  const renderHook = () => {
    cursor = 0;
    refCursor = 0;
    effectCursor = 0;
    return hookMod.exports.useLingtuControl({
      appActive: true,
      connected: true,
      host: '192.168.50.1',
      transport,
    });
  };

  let ctrl = renderHook();
  await new Promise(resolve => setImmediate(resolve));
  ctrl = renderHook();
  assert.equal(ctrl.state?.mode, 'nav');

  // 1. Explicit switchMode('teleop') sends teleop_avoid:false.
  requests.length = 0;
  assert.equal(await ctrl.switchMode('teleop'), true);
  const plainSwitch = requests.find(r => r.url.endsWith('/api/v1/mode/switch'));
  assert.ok(plainSwitch, 'switchMode(teleop) must invoke /api/v1/mode/switch');
  assert.equal(plainSwitch.body.mode, 'teleop');
  assert.equal(plainSwitch.body.teleop_avoid, false);

  // 2. stopMode stops autonomous task and normalizes fallback teleop_avoid -> plain teleop.
  assert.equal(await ctrl.switchMode('nav', 'lab_floor_1'), true);
  ctrl = renderHook();
  requests.length = 0;
  assert.equal(await ctrl.stopMode(), true);
  const stopSwitch = requests.find(r => r.url.endsWith('/api/v1/mode/switch'));
  assert.ok(stopSwitch, 'stopMode must normalize teleop_avoid fallback to plain teleop');
  assert.equal(stopSwitch.body.mode, 'teleop');
  assert.equal(stopSwitch.body.teleop_avoid, false);

  // 3. Manual takeover does NOT override G20 yunzhuo_avoid ownership.
  currentOwner = 'yunzhuo_avoid';
  assert.equal(await ctrl.switchMode('nav', 'lab_floor_1'), true);
  ctrl = renderHook();
  requests.length = 0;
  assert.equal(await ctrl.onManualTakeover(), true);
  assert.equal(
    requests.some(r => r.url.endsWith('/api/v1/mode/switch')),
    false,
    'onManualTakeover must not fight G20 yunzhuo_avoid ownership',
  );
});

test('readLingtuMapCatalogResult rejects malformed 200 JSON missing maps array while accepting real empty catalog', async () => {
  const malformed = await mod.exports.readLingtuMapCatalogResult('http://192.168.50.1:5050', async () => ({
    status: 200,
    body: JSON.stringify({}),
  }));
  assert.equal(malformed.ok, false, '200 {} without maps array must be rejected as malformed');
  assert.equal(malformed.items.length, 0);

  const validEmpty = await mod.exports.readLingtuMapCatalogResult('http://192.168.50.1:5050', async () => ({
    status: 200,
    body: JSON.stringify({ maps: [] }),
  }));
  assert.equal(validEmpty.ok, true, '200 { maps: [] } must succeed as real empty catalog');
  assert.equal(validEmpty.items.length, 0);
});

test('onEstop stays independent of /api/v1/mode timeouts, reports unconfirmed on failure, and skips only on confirmed absence (404/405/501)', async () => {
  const hookSource = readFileSync(new URL('../src/features/control/useLingtuControl.ts', import.meta.url), 'utf8');
  const hookCompiled = ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const runScenario = async (estopPostHandler, estopGetHandler) => {
    const states = []; const refs = []; const effects = [];
    let sIdx = 0; let rIdx = 0; let eIdx = 0;
    const reactStub = {
      useState(init) {
        const i = sIdx++;
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
        return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
      },
      useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useMemo(fn) { return fn(); },
      useCallback(fn) { return fn; },
      useEffect(fn, deps) {
        const i = eIdx++;
        const prev = effects[i];
        if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
          prev?.cleanup?.();
          const cleanup = fn();
          effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
        }
      },
    };
    const hookMod = { exports: {} };
    vm.runInNewContext(hookCompiled, {
      module: hookMod,
      exports: hookMod.exports,
      URL, AbortController, Set, Map, Promise, Date, setTimeout, clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      require(name) {
        if (name === 'react') return reactStub;
        if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
        if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
        if (name === '../../services/lingtuControl') return mod.exports;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    let estopPostCalls = 0;
    const transport = async (method, url) => {
      if (url.endsWith('/api/v1/mode')) throw new Error('mode_timeout');
      if (url.endsWith('/api/v1/localization/status')) throw new Error('loc_timeout');
      if (method === 'POST' && url.endsWith('/api/v1/safety/modes/estop')) {
        estopPostCalls += 1;
        return estopPostHandler();
      }
      if (method === 'GET' && url.endsWith('/api/v1/safety/modes/estop')) {
        return estopGetHandler();
      }
      return { status: 404, body: '{}' };
    };
    const render = () => {
      sIdx = 0; rIdx = 0; eIdx = 0;
      return hookMod.exports.useLingtuControl({ appActive: true, connected: true, host: '192.168.50.1', transport });
    };
    let ctrl = render();
    await new Promise(resolve => setImmediate(resolve));
    ctrl = render();
    const outcome = await ctrl.onEstop();
    ctrl = render();
    for (const eff of effects) eff?.cleanup?.();
    return { outcome, estopPostCalls, estopUnconfirmed: ctrl.estopUnconfirmed };
  };

  // 1. Mode poll timed out, safety endpoint reachable -> MUST contact safety endpoint and confirm!
  const reachable = await runScenario(
    () => ({ status: 200, body: JSON.stringify({ ok: true }) }),
    () => ({ status: 200, body: JSON.stringify({ active: true }) }),
  );
  assert.equal(reachable.estopPostCalls, 1);
  assert.equal(reachable.outcome, 'confirmed');
  assert.equal(reachable.estopUnconfirmed, false);

  // 2. Mode poll timed out AND safety endpoint timed out -> MUST return unconfirmed (not skipped!).
  const timedOut = await runScenario(
    () => { throw new Error('estop_timeout'); },
    () => { throw new Error('estop_timeout'); },
  );
  assert.equal(timedOut.estopPostCalls, 1);
  assert.equal(timedOut.outcome, 'unconfirmed');
  assert.equal(timedOut.estopUnconfirmed, true);

  // 3. Safety endpoint positively responds HTTP 404 on BOTH POST and GET while never seen -> returns skipped.
  const absent = await runScenario(
    () => ({ status: 404, body: '{}' }),
    () => ({ status: 404, body: '{}' }),
  );
  assert.equal(absent.estopPostCalls, 1);
  assert.equal(absent.outcome, 'skipped');

  // 4. POST returns 405 (Method Not Allowed) while GET returns 200 { active: false } -> service IS present -> MUST return unconfirmed, never skipped!
  const post405Get200 = await runScenario(
    () => ({ status: 405, body: '{}' }),
    () => ({ status: 200, body: JSON.stringify({ active: false }) }),
  );
  assert.equal(post405Get200.estopPostCalls, 1);
  assert.equal(post405Get200.outcome, 'unconfirmed');
  assert.equal(post405Get200.estopUnconfirmed, true);

  // 5. POST returns 405 while GET returns 405 (not 404/501) -> absence not confirmed -> unconfirmed.
  const post405Get405 = await runScenario(
    () => ({ status: 405, body: '{}' }),
    () => ({ status: 405, body: '{}' }),
  );
  assert.equal(post405Get405.outcome, 'unconfirmed');

  // 6. TCP ECONNREFUSED and mixed HTTP 405 + ECONNREFUSED MUST fail closed ('unconfirmed'), never skipped.
  const refused = await runScenario(
    () => { throw new Error('connect ECONNREFUSED 192.168.50.1:5050'); },
    () => { throw new Error('Connection refused'); },
  );
  assert.equal(refused.outcome, 'unconfirmed');
  assert.equal(refused.estopUnconfirmed, true);

  const mixed405Refused = await runScenario(
    () => ({ status: 405, body: '{}' }),
    () => { throw new Error('connect ECONNREFUSED 192.168.50.1:5050'); },
  );
  assert.equal(mixed405Refused.outcome, 'unconfirmed');
  assert.equal(mixed405Refused.estopUnconfirmed, true);
});

test('long-running map save (>60s) measures outage timeout from last successful poll, not tracking start', async () => {
  const hookSource = readFileSync(new URL('../src/features/control/useLingtuControl.ts', import.meta.url), 'utf8');
  const hookCompiled = ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  let fakeNow = 1_000_000;
  const intervals = [];
  const states = []; const refs = []; const memos = []; const callbacks = []; const effects = [];
  let sIdx = 0; let rIdx = 0; let mIdx = 0; let cIdx = 0; let eIdx = 0;
  const reactStub = {
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
    },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(fn, deps) {
      const i = mIdx++;
      const prev = memos[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) memos[i] = { deps, value: fn() };
      return memos[i].value;
    },
    useCallback(fn, deps) {
      const i = cIdx++;
      const prev = callbacks[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) callbacks[i] = { deps, value: fn };
      return callbacks[i].value;
    },
    useEffect(fn, deps) {
      const i = eIdx++;
      const prev = effects[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        prev?.cleanup?.();
        const cleanup = fn();
        effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
      }
    },
  };
  const FakeDate = class extends Date {
    static now() { return fakeNow; }
  };
  const hookMod = { exports: {} };
  vm.runInNewContext(hookCompiled, {
    module: hookMod,
    exports: hookMod.exports,
    URL, AbortController, Set, Map, Promise, Date: FakeDate, setTimeout, clearTimeout,
    setInterval(fn, ms) {
      const id = intervals.length + 1;
      intervals.push({ id, fn, ms, active: true });
      return id;
    },
    clearInterval(id) {
      const entry = intervals.find(item => item.id === id);
      if (entry) entry.active = false;
    },
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
      if (name === '../../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });

  let opFail = false;
  let opStatus = 'running';
  const transport = async (method, url) => {
    if (url.endsWith('/api/v1/mode')) {
      return { status: 200, body: JSON.stringify({ mode: 'map', map_save_allowed: true, available_modes: ['teleop', 'map', 'nav'] }) };
    }
    if (url.endsWith('/api/v1/safety/modes/estop')) return { status: 200, body: JSON.stringify({ active: false }) };
    if (url.endsWith('/api/v1/localization/status')) return { status: 200, body: JSON.stringify({ state: 'ready', ready: true }) };
    if (url.endsWith('/api/v1/slam/maps')) return { status: 200, body: JSON.stringify({ maps: [] }) };
    if (method === 'POST' && url.endsWith('/api/v1/map/save')) {
      return { status: 202, body: JSON.stringify({ operation_id: 'op-long-1', name: 'big_map', status: 'running' }) };
    }
    if (url.includes('/api/v1/maps/operations/op-long-1')) {
      if (opFail) throw new Error('transient_drop');
      return { status: 200, body: JSON.stringify({ operation_id: 'op-long-1', name: 'big_map', status: opStatus, progress: 75 }) };
    }
    return { status: 404, body: '{}' };
  };
  const render = () => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    return hookMod.exports.useLingtuControl({ appActive: true, connected: true, host: '192.168.50.1', transport });
  };
  let ctrl = render();
  await new Promise(resolve => setImmediate(resolve));
  ctrl = render();
  assert.equal(await ctrl.saveMap('big_map'), true);
  ctrl = render();
  assert.equal(ctrl.mapSave.phase, 'saving');
  const savePoll = intervals.find(item => item.active && item.ms === 1_000);
  assert.ok(savePoll, 'expected 1s map-save poll interval');

  // Advance past 60s while healthy polls succeed -> then inject ONE transient drop at t+70s.
  fakeNow += 65_000;
  savePoll.fn();
  await new Promise(resolve => setImmediate(resolve));
  ctrl = render();
  assert.equal(ctrl.mapSave.phase, 'saving');

  fakeNow += 5_000;
  opFail = true;
  savePoll.fn();
  await new Promise(resolve => setImmediate(resolve));
  ctrl = render();
  assert.equal(ctrl.mapSave.phase, 'saving', 'single transient poll miss after >60s of healthy progress must NOT mark unknown');

  // Recover on next poll (resets outage clock), then confirm a second transient drop at t+131s also survives.
  opFail = false;
  fakeNow += 1_000;
  savePoll.fn();
  await new Promise(resolve => setImmediate(resolve));
  ctrl = render();
  assert.equal(ctrl.mapSave.phase, 'saving');

  fakeNow += 60_000;
  opFail = true;
  savePoll.fn();
  await new Promise(resolve => setImmediate(resolve));
  ctrl = render();
  assert.equal(ctrl.mapSave.phase, 'saving', 'first miss after recovery starts a fresh 60s outage window');

  // Recover and finish saving.
  opFail = false;
  opStatus = 'completed';
  fakeNow += 1_000;
  savePoll.fn();
  await new Promise(resolve => setImmediate(resolve));
  ctrl = render();
  assert.equal(ctrl.mapSave.phase, 'saved');
  for (const eff of effects) eff?.cleanup?.();
});

test('LingtuModePanel keeps unconfirmed emergency-stop retry clickable even while another LingTu command is busy', () => {
  const panelSource = readFileSync(new URL('../src/components/LingtuModePanel.tsx', import.meta.url), 'utf8');
  const panelCompiled = ts.transpileModule(panelSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const slots = [];
  let cursor = 0;
  const reactStub = {
    useState(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
      return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
    },
    useMemo: fn => fn(),
    useRef: v => ({ current: v }),
    useEffect() { },
    useCallback: fn => fn,
  };
  const jsxRuntime = {
    jsx: (type, props) => ({ type, props: props || {} }),
    jsxs: (type, props) => ({ type, props: props || {} }),
    Fragment: 'Fragment',
  };
  const rnStub = {
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    StyleSheet: { create: x => x },
    TextInput: 'TextInput',
    View: 'View',
    Alert: { alert() { } },
  };
  const panelMod = { exports: {} };
  vm.runInNewContext(panelCompiled, {
    module: panelMod,
    exports: panelMod.exports,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (name === 'react-native') return rnStub;
      if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
      if (name === './AppText') return { Text: 'Text' };
      if (name === './ControlGlass') return { ControlGlassTarget: 'ControlGlassTarget' };
      if (name === '../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected LingtuModePanel dep: ${name}`);
    },
  });
  let estopCalls = 0;
  const controller = {
    available: true,
    busy: true,
    notice: null,
    estopUnconfirmed: true,
    state: {
      mode: 'nav',
      estopActive: false,
      mapSaveAllowed: false,
      activeMap: 'lab_floor_1',
      availableModes: ['teleop', 'map', 'nav', 'explore'],
    },
    localization: { state: 'ready', ready: true },
    maps: [],
    mapsLoading: false,
    pickingMap: false,
    setPickingMap() { },
    savingMap: false,
    mapSave: { phase: 'idle', operationId: null, name: null, progress: null, message: null, error: null },
    saveMap: async () => false,
    dismissMapSave() { },
    refreshMaps: async () => {},
    switchMode: async () => false,
    toggleAvoid: async () => false,
    onEstop: async () => { estopCalls += 1; return 'confirmed'; },
    resetEstop: async () => false,
    stop: async () => false,
    takeoverManual: async () => false,
  };
  const nodes = [];
  const collect = n => {
    if (n == null || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(collect); return; }
    nodes.push(n);
    collect(n.props?.children);
  };
  collect(panelMod.exports.LingtuModePanel({ controller, defaultExpanded: false, onClose() { } }));
  const retryBtn = nodes.find(n => n.props?.testID === 'lingtu-estop-retry');
  assert.ok(retryBtn, 'unconfirmed estop must render lingtu-estop-retry');
  assert.notEqual(retryBtn.props.disabled, true, 'E-STOP retry must remain enabled even when controller.busy is true');
  retryBtn.props.onPress();
  assert.equal(estopCalls, 1);

  // Mode-service outage (state === null): unconfirmed E-STOP and confirmed safety E-STOP must remain visible and operable!
  const collectNodes = (ctrl) => {
    slots.length = 0;
    cursor = 0;
    const out = [];
    const walk = n => {
      if (n == null || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      out.push(n);
      walk(n.props?.children);
    };
    walk(panelMod.exports.LingtuModePanel({ controller: ctrl, defaultExpanded: false, onClose() { } }));
    return out;
  };
  const outageUnconfirmed = collectNodes({ ...controller, available: false, state: null, estopActive: false, estopUnconfirmed: true });
  const outageRetry = outageUnconfirmed.find(n => n.props?.testID === 'lingtu-estop-retry');
  assert.ok(outageRetry, 'E-STOP retry must stay visible when mode polling fails and state is null');
  assert.ok(outageUnconfirmed.find(n => n.props?.testID === 'lingtu-estop-reset'), 'E-STOP reset must stay visible during mode outage');
  outageRetry.props.onPress();
  assert.equal(estopCalls, 2);

  const outageConfirmed = collectNodes({ ...controller, available: false, state: null, estopActive: true, estopUnconfirmed: false });
  assert.ok(outageConfirmed.find(n => n.props?.testID === 'lingtu-estop-banner'), 'confirmed safety E-STOP banner must stay visible during mode outage');
  assert.ok(outageConfirmed.find(n => n.props?.testID === 'lingtu-estop-reset'));

  const outageIdle = collectNodes({ ...controller, available: false, state: null, estopActive: false, estopUnconfirmed: false });
  assert.equal(outageIdle.length, 0, 'idle mode outage with no safety stop must render nothing');

  // When /mode succeeds while /safety/modes/estop times out (estopStateKnown: false, raw state.estopActive: false),
  // LingtuModePanel must follow controller.estopActive === true so a confirmed E-STOP is never erased.
  const safetyPollMiss = collectNodes({
    ...controller,
    available: true,
    busy: false,
    estopActive: true,
    estopUnconfirmed: false,
    canResetEstop: false,
    state: {
      mode: 'teleop',
      estopActive: false,
      estopStateKnown: false,
      mapSaveAllowed: false,
      activeMap: null,
      availableModes: ['teleop', 'map', 'nav', 'explore'],
    },
  });
  const retainedBanner = safetyPollMiss.find(n => n.props?.testID === 'lingtu-estop-banner');
  assert.ok(retainedBanner, 'confirmed E-STOP must stay visible when safety poll times out');
  const disabledResetBtn = safetyPollMiss.find(n => n.props?.testID === 'lingtu-estop-reset');
  assert.ok(disabledResetBtn, 'reset button must remain visible with unchanged label');
  assert.equal(disabledResetBtn.props.disabled, true, 'reset button must be disabled when canResetEstop is false');

  const hookSrc = readFileSync(new URL('../src/features/control/useLingtuControl.ts', import.meta.url), 'utf8');
  assert.match(
    hookSrc,
    /const estopActive = state && state\.estopStateKnown !== false\s*\? state\.estopActive\s*: safetyEstopActive;/,
    'useLingtuControl must retain safetyEstopActive when estopStateKnown is false',
  );
  assert.match(hookSrc, /const canResetEstop = Boolean\(origin && connected && appActive && !busy && !estopInFlight\);/);

  const controlSrc = readFileSync(new URL('../src/screens/ControlScreen.tsx', import.meta.url), 'utf8');
  assert.match(controlSrc, /lingtuPanel: \(lingtuControl\.available \|\| lingtuControl\.estopActive \|\| lingtuControl\.estopUnconfirmed\)/);
});

test('ensurePlainTeleopAfterStop requires confirmed ownership + E-STOP readback and resetEstop confirms safety release before clearing banner', async () => {
  const hookSource = readFileSync(new URL('../src/features/control/useLingtuControl.ts', import.meta.url), 'utf8');
  const hookCompiled = ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const createHarness = (transport) => {
    const states = []; const refs = []; const effects = [];
    let sIdx = 0; let rIdx = 0; let eIdx = 0;
    const notices = [];
    const reactStub = {
      useState(init) {
        const i = sIdx++;
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
        return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
      },
      useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useMemo(fn) { return fn(); },
      useCallback(fn) { return fn; },
      useEffect(fn, deps) {
        const i = eIdx++;
        const prev = effects[i];
        if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
          prev?.cleanup?.();
          const cleanup = fn();
          effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
        }
      },
    };
    const hookMod = { exports: {} };
    vm.runInNewContext(hookCompiled, {
      module: hookMod,
      exports: hookMod.exports,
      URL, AbortController, Set, Map, Promise, Date, setTimeout, clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      require(name) {
        if (name === 'react') return reactStub;
        if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
        if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
        if (name === '../../services/lingtuControl') return mod.exports;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    const render = () => {
      sIdx = 0; rIdx = 0; eIdx = 0;
      return hookMod.exports.useLingtuControl({
        appActive: true,
        connected: true,
        host: '192.168.50.1',
        transport,
        onNotice: msg => notices.push(msg),
      });
    };
    const cleanup = () => { for (const eff of effects) eff?.cleanup?.(); };
    return { render, notices, cleanup };
  };

  // Part A: Legacy stop response omitting control_state + /api/v1/mode omitting control_state MUST keep teleop_avoid.
  {
    const calls = [];
    const harness = createHarness(async (method, url) => {
      calls.push({ method, url });
      if (url.endsWith('/api/v1/mode/stop')) {
        return { status: 200, body: JSON.stringify({ ok: true, mode: 'teleop_avoid' }) };
      }
      if (url.endsWith('/api/v1/mode')) {
        return { status: 200, body: JSON.stringify({ mode: 'teleop_avoid', available_modes: ['teleop', 'teleop_avoid', 'nav'] }) };
      }
      if (url.endsWith('/api/v1/safety/modes/estop')) {
        return { status: 200, body: JSON.stringify({ active: false }) };
      }
      return { status: 404, body: '{}' };
    });
    let ctrl = harness.render();
    await new Promise(resolve => setImmediate(resolve));
    ctrl = harness.render();
    assert.equal(await ctrl.stopMode(), true);
    assert.equal(
      calls.some(c => c.url.endsWith('/api/v1/mode/switch')),
      false,
      'must NOT disable avoidance when control_state ownership is omitted by legacy firmware',
    );
    harness.cleanup();
  }

  // Part B: Stop response with control_state but unknown E-STOP (safety endpoint fails) MUST keep teleop_avoid.
  {
    const calls = [];
    const harness = createHarness(async (method, url) => {
      calls.push({ method, url });
      if (url.endsWith('/api/v1/mode/stop')) {
        return {
          status: 200,
          body: JSON.stringify({
            ok: true,
            mode: 'teleop_avoid',
            control_state: { owner: 'app_teleop', delegated: false, await_center_unlock: false, delegation_degraded: false },
          }),
        };
      }
      if (url.endsWith('/api/v1/mode')) {
        return {
          status: 200,
          body: JSON.stringify({
            mode: 'teleop_avoid',
            available_modes: ['teleop', 'teleop_avoid', 'nav'],
            control_state: { owner: 'app_teleop', delegated: false, await_center_unlock: false, delegation_degraded: false },
          }),
        };
      }
      if (url.endsWith('/api/v1/safety/modes/estop')) {
        throw new Error('safety_timeout');
      }
      return { status: 404, body: '{}' };
    });
    let ctrl = harness.render();
    await new Promise(resolve => setImmediate(resolve));
    ctrl = harness.render();
    assert.equal(await ctrl.stopMode(), true);
    assert.equal(
      calls.some(c => c.url.endsWith('/api/v1/mode/switch')),
      false,
      'must NOT disable avoidance when E-STOP state cannot be confirmed',
    );
    harness.cleanup();
  }

  // Part C: Minimal /mode/stop followed by full readback confirming app_teleop + estop=false DOES switch to plain teleop.
  {
    const calls = [];
    const harness = createHarness(async (method, url, body) => {
      calls.push({ method, url, body: body ? JSON.parse(body) : null });
      if (url.endsWith('/api/v1/mode/stop')) {
        return { status: 200, body: JSON.stringify({ ok: true, mode: 'teleop_avoid' }) };
      }
      if (url.endsWith('/api/v1/mode')) {
        return {
          status: 200,
          body: JSON.stringify({
            mode: 'teleop_avoid',
            available_modes: ['teleop', 'teleop_avoid', 'nav'],
            control_state: { owner: 'app_teleop', delegated: false, await_center_unlock: false, delegation_degraded: false },
          }),
        };
      }
      if (url.endsWith('/api/v1/safety/modes/estop')) {
        return { status: 200, body: JSON.stringify({ active: false }) };
      }
      if (url.endsWith('/api/v1/mode/switch')) {
        return { status: 200, body: JSON.stringify({ ok: true, mode: 'teleop', teleop_avoid: false }) };
      }
      return { status: 404, body: '{}' };
    });
    let ctrl = harness.render();
    await new Promise(resolve => setImmediate(resolve));
    ctrl = harness.render();
    assert.equal(await ctrl.stopMode(), true);
    const sw = calls.find(c => c.url.endsWith('/api/v1/mode/switch'));
    assert.ok(sw, 'confirmed readback of non-G20 owner + estop=false must normalize teleop_avoid -> plain teleop');
    assert.equal(sw.body.mode, 'teleop');
    assert.equal(sw.body.teleop_avoid, false);
    harness.cleanup();
  }

  // Part D: resetEstop during mode outage must read back /api/v1/safety/modes/estop before clearing safetyEstopActive!
  {
    let estopGetBehavior = 'active';
    const harness = createHarness(async (method, url) => {
      if (url.endsWith('/api/v1/mode') || url.endsWith('/api/v1/localization/status')) {
        throw new Error('mode_service_offline');
      }
      if (method === 'POST' && url.endsWith('/api/v1/safety/modes/estop')) {
        return { status: 200, body: JSON.stringify({ ok: true }) };
      }
      if (method === 'POST' && url.endsWith('/api/v1/estop/reset')) {
        return { status: 200, body: JSON.stringify({ ok: true }) };
      }
      if (method === 'GET' && url.endsWith('/api/v1/safety/modes/estop')) {
        if (estopGetBehavior === 'throw') throw new Error('safety_readback_timeout');
        return { status: 200, body: JSON.stringify({ active: estopGetBehavior === 'active' }) };
      }
      return { status: 404, body: '{}' };
    });

    let ctrl = harness.render();
    await new Promise(resolve => setImmediate(resolve));
    ctrl = harness.render();
    assert.equal(await ctrl.onEstop(), 'confirmed');
    ctrl = harness.render();
    assert.equal(ctrl.estopActive, true);

    // 1) POST /reset returns 200, but GET still says active=true -> keep estopActive=true and warn unconfirmed.
    harness.notices.length = 0;
    estopGetBehavior = 'active';
    await ctrl.resetEstop();
    ctrl = harness.render();
    assert.equal(ctrl.estopActive, true, 'must keep E-STOP active when readback still reports active=true');
    assert.deepEqual(harness.notices, ['解除未确认']);

    // 2) POST /reset returns 200, but GET times out -> keep estopActive=true, set estopUnconfirmed=true, warn unconfirmed.
    harness.notices.length = 0;
    estopGetBehavior = 'throw';
    await ctrl.resetEstop();
    ctrl = harness.render();
    assert.equal(ctrl.estopActive, true, 'must retain safetyEstopActive when reset readback fails');
    assert.equal(ctrl.estopUnconfirmed, true);
    assert.deepEqual(harness.notices, ['解除未确认']);

    // 3) POST /reset returns 200 and GET positively confirms active=false -> clear banner and announce released.
    harness.notices.length = 0;
    estopGetBehavior = 'cleared';
    await ctrl.resetEstop();
    ctrl = harness.render();
    assert.equal(ctrl.estopActive, false);
    assert.equal(ctrl.estopUnconfirmed, false);
    assert.deepEqual(harness.notices, ['已解除急停']);
    harness.cleanup();
  }

  // Part E: If /mode/stop returns minimal teleop_avoid but full state readback reports autonomous nav again,
  // BOTH onManualTakeover() and stopMode() MUST use the latest observed state and report unconfirmed (false)!
  {
    const harness = createHarness(async (method, url) => {
      if (url.endsWith('/api/v1/mode/stop')) {
        return { status: 200, body: JSON.stringify({ ok: true, mode: 'teleop_avoid' }) };
      }
      if (url.endsWith('/api/v1/mode')) {
        return {
          status: 200,
          body: JSON.stringify({
            mode: 'nav',
            active_map: 'lab_floor_1',
            available_modes: ['teleop', 'teleop_avoid', 'nav'],
            control_state: { owner: 'autonomy', delegated: false, await_center_unlock: false, delegation_degraded: false },
          }),
        };
      }
      if (url.endsWith('/api/v1/safety/modes/estop')) {
        return { status: 200, body: JSON.stringify({ active: false }) };
      }
      return { status: 404, body: '{}' };
    });
    let ctrl = harness.render();
    await new Promise(resolve => setImmediate(resolve));
    ctrl = harness.render();
    assert.equal(ctrl.state?.mode, 'nav');

    harness.notices.length = 0;
    assert.equal(await ctrl.onManualTakeover(), false, 'onManualTakeover must resolve false when post-stop readback reports nav again');
    assert.deepEqual(harness.notices, ['接管未确认']);

    ctrl = harness.render();
    harness.notices.length = 0;
    assert.equal(await ctrl.stopMode(), false, 'stopMode must resolve false when post-stop readback reports nav again');
    assert.deepEqual(harness.notices, ['结束未确认']);
    harness.cleanup();
  }

  // Part F: Same-origin brief control disconnect must preserve safetyEstopActive and restore E-STOP
  // from /api/v1/safety/modes/estop on reconnect even while /api/v1/mode remains unreachable.
  {
    const states = []; const refs = []; const effects = [];
    let sIdx = 0; let rIdx = 0; let eIdx = 0;
    const reactStub = {
      useState(init) {
        const i = sIdx++;
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
        return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
      },
      useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useMemo(fn) { return fn(); },
      useCallback(fn) { return fn; },
      useEffect(fn, deps) {
        const i = eIdx++;
        const prev = effects[i];
        if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
          prev?.cleanup?.();
          const cleanup = fn();
          effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
        }
      },
    };
    const hookMod = { exports: {} };
    vm.runInNewContext(hookCompiled, {
      module: hookMod,
      exports: hookMod.exports,
      URL, AbortController, Set, Map, Promise, Date, setTimeout, clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      require(name) {
        if (name === 'react') return reactStub;
        if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
        if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
        if (name === '../../services/lingtuControl') return mod.exports;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    let safetyActive = true;
    const transport = async (_method, url) => {
      if (url.endsWith('/api/v1/mode') || url.endsWith('/api/v1/localization/status')) {
        throw new Error('mode_service_down');
      }
      if (url.endsWith('/api/v1/safety/modes/estop')) {
        return { status: 200, body: JSON.stringify({ active: safetyActive }) };
      }
      return { status: 404, body: '{}' };
    };
    const render = (opts) => {
      sIdx = 0; rIdx = 0; eIdx = 0;
      return hookMod.exports.useLingtuControl({ appActive: true, transport, ...opts });
    };

    // 1) Initial connect while /api/v1/mode is down and safety endpoint says active=true -> restores estopActive=true!
    let ctrl = render({ connected: true, host: '192.168.50.1' });
    await new Promise(resolve => setImmediate(resolve));
    ctrl = render({ connected: true, host: '192.168.50.1' });
    assert.equal(ctrl.estopActive, true, 'must restore confirmed E-STOP from safety endpoint even while /api/v1/mode is offline');

    // 2) Brief disconnect on the SAME origin preserves estopActive=true (does not hide banner).
    ctrl = render({ connected: false, host: '192.168.50.1' });
    assert.equal(ctrl.estopActive, true, 'same-origin disconnect must retain E-STOP indication');

    // 3) Reconnect on the SAME origin while safety endpoint still says active=true keeps estopActive=true.
    ctrl = render({ connected: true, host: '192.168.50.1' });
    await new Promise(resolve => setImmediate(resolve));
    ctrl = render({ connected: true, host: '192.168.50.1' });
    assert.equal(ctrl.estopActive, true);

    // 4) Switching to a DIFFERENT robot origin clears prior robot E-STOP immediately.
    safetyActive = false;
    render({ connected: true, host: '192.168.1.99' });
    ctrl = render({ connected: true, host: '192.168.1.99' });
    assert.equal(ctrl.estopActive, false, 'origin change must clear previous robot E-STOP state');
    for (const eff of effects) eff?.cleanup?.();
  }

  // Round 12 P1 #1 & P2 #5:
  // (a) When onEstop() fails (estopUnconfirmed = true) and /api/v1/mode is unavailable,
  //     a safety poll returning { active: false } confirms the robot is NOT stopped and MUST NOT clear estopUnconfirmed;
  //     only confirmed { active: true } clears estopUnconfirmed.
  // (b) When a prior mode snapshot (estopActive: false) is retained on the first failed /api/v1/mode poll
  //     while /api/v1/safety/modes/estop reports { active: true }, ctrl.estopActive, ctrl.state.estopActive,
  //     and ctrl.controlBadge must IMMEDIATELY reflect active E-STOP.
  {
    const states = [];
    const refs = [];
    const effects = [];
    let sIdx = 0;
    let rIdx = 0;
    let eIdx = 0;
    const reactStub = {
      useState(init) {
        const i = sIdx++;
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
        return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
      },
      useRef(init) {
        const i = rIdx++;
        if (!(i in refs)) refs[i] = { current: init };
        return refs[i];
      },
      useCallback(fn) { return fn; },
      useMemo(fn) { return fn(); },
      useEffect(fn, deps) {
        const i = eIdx++;
        const prev = effects[i];
        const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length
          || deps.some((d, idx) => !Object.is(d, prev.deps[idx]));
        if (changed) {
          prev?.cleanup?.();
          const cleanup = fn();
          effects[i] = { deps, cleanup };
        }
      },
    };
    const hookMod = { exports: {} };
    let pollTick = null;
    vm.runInNewContext(hookCompiled, {
      module: hookMod,
      exports: hookMod.exports,
      URL, AbortController, Set, Map, Promise, Date, setTimeout, clearTimeout,
      setInterval: fn => { pollTick = fn; return 1; },
      clearInterval: () => { pollTick = null; },
      require(name) {
        if (name === 'react') return reactStub;
        if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
        if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
        if (name === '../../services/lingtuControl') return mod.exports;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    let modeAvailable = true;
    let modeEstop = false;
    let safetyActive = false;
    let postEstopFails = true;
    const transport = async (method, url) => {
      if (method === 'POST' && (url.endsWith('/api/v1/estop') || url.endsWith('/api/v1/safety/modes/estop'))) {
        if (postEstopFails) throw new Error('estop_post_failed');
        safetyActive = true;
        modeEstop = true;
        return { status: 200, body: JSON.stringify({ ok: true, active: true }) };
      }
      if (url.endsWith('/api/v1/mode')) {
        if (!modeAvailable) throw new Error('mode_service_down');
        return {
          status: 200,
          body: JSON.stringify({ mode: 'teleop', estop_active: modeEstop, active_task: null }),
        };
      }
      if (url.endsWith('/api/v1/localization/status')) {
        return { status: 200, body: JSON.stringify({ state: 'idle' }) };
      }
      if (url.endsWith('/api/v1/safety/modes/estop')) {
        return { status: 200, body: JSON.stringify({ active: safetyActive }) };
      }
      return { status: 404, body: '{}' };
    };
    const render = (opts = {}) => {
      sIdx = 0; rIdx = 0; eIdx = 0;
      return hookMod.exports.useLingtuControl({ appActive: true, connected: true, host: '192.168.50.1', transport, ...opts });
    };
    const flushPoll = async () => {
      assert.equal(typeof pollTick, 'function', 'expected polling interval');
      pollTick();
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));
      return render();
    };

    // Initial healthy poll populates retained state snapshot with estopActive: false.
    let ctrl = render();
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    ctrl = render();
    assert.equal(ctrl.state?.estopActive, false);
    assert.equal(ctrl.estopActive, false);

    // Part (a): /api/v1/mode goes offline; operator triggers E-STOP and POST fails -> estopUnconfirmed latches.
    modeAvailable = false;
    safetyActive = false;
    await ctrl.onEstop();
    ctrl = render();
    assert.equal(ctrl.estopUnconfirmed, true, 'failed E-STOP must latch estopUnconfirmed');

    // Polling while safety reports active:false MUST keep estopUnconfirmed latched (robot is NOT stopped!).
    ctrl = await flushPoll();
    assert.equal(ctrl.estopUnconfirmed, true, 'safety active:false must NEVER clear estopUnconfirmed retry latch');
    assert.equal(ctrl.estopActive, false);

    // Part (b): On the FIRST failed mode poll after a retained estopActive:false snapshot,
    // when safety reports active:true, both estopActive, retained state.estopActive, and controlBadge
    // must immediately reflect confirmed E-STOP and clear estopUnconfirmed.
    // Re-establish a fresh retained snapshot first so we specifically test the 1st consecutive mode failure.
    modeAvailable = true;
    modeEstop = false;
    safetyActive = false;
    ctrl = await flushPoll();
    assert.equal(ctrl.state?.estopActive, false);
    modeAvailable = false;
    safetyActive = true;
    ctrl = await flushPoll();
    assert.equal(ctrl.estopUnconfirmed, false, 'confirmed safety active:true clears estopUnconfirmed');
    assert.equal(ctrl.estopActive, true, 'confirmed safety active:true must override retained false snapshot immediately');
    assert.equal(ctrl.state?.estopActive, true, 'retained state snapshot must be patched with observed safety estop');
    assert.equal(ctrl.state?.estopStateKnown, true);
    assert.equal(ctrl.controlBadge?.label, '急停锁定', 'controlBadge label must immediately show 急停锁定 when safety estop is active');
    assert.equal(ctrl.controlBadge?.tone, 'error', 'controlBadge tone must be error when safety estop is active');
    for (const eff of effects) eff?.cleanup?.();
  }

  // Round 13 P2 #4: When stopping an autonomous mode lands on teleop_avoid (app-owned),
  // a failed or unconfirmed switch to plain teleop MUST NOT report completed takeover/stop;
  // an accepted switch without inline state confirms via mode poll; G20-owned teleop_avoid stays untouched.
  {
    const runScenario = async (scenario) => {
      const states = [];
      const refs = [];
      const effects = [];
      let sIdx = 0;
      let rIdx = 0;
      let eIdx = 0;
      const reactStub = {
        useState(init) {
          const i = sIdx++;
          if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
          return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
        },
        useRef(init) {
          const i = rIdx++;
          if (!(i in refs)) refs[i] = { current: init };
          return refs[i];
        },
        useCallback(fn) { return fn; },
        useMemo(fn) { return fn(); },
        useEffect(fn, deps) {
          const i = eIdx++;
          const prev = effects[i];
          const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length
            || deps.some((d, idx) => !Object.is(d, prev.deps[idx]));
          if (changed) {
            prev?.cleanup?.();
            const cleanup = fn();
            effects[i] = { deps, cleanup };
          }
        },
      };
      const hookMod = { exports: {} };
      vm.runInNewContext(hookCompiled, {
        module: hookMod,
        exports: hookMod.exports,
        URL, AbortController, Set, Map, Promise, Date,
        setTimeout: fn => { fn(); return 1; },
        clearTimeout: () => {},
        setInterval: () => 1,
        clearInterval: () => {},
        require(name) {
          if (name === 'react') return reactStub;
          if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
          if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
          if (name === '../../services/lingtuControl') return mod.exports;
          throw new Error(`Unexpected dep: ${name}`);
        },
      });
      const notices = [];
      let currentMode = 'nav';
      let currentOwner = scenario === 'g20-owned' ? 'yunzhuo_avoid' : 'app';
      let switchPosts = 0;
      let pollCountAfterSwitch = 0;
      const makeModeBody = () => JSON.stringify({
        mode: currentMode,
        estop_active: false,
        switching: false,
        available_modes: ['teleop', 'teleop_avoid', 'nav'],
        control_state: { owner: currentOwner, estop: false },
      });
      const transport = async (method, url, body) => {
        if (method === 'POST' && url.endsWith('/api/v1/mode/stop')) {
          currentMode = 'teleop_avoid';
          return { status: 200, body: makeModeBody() };
        }
        if (method === 'POST' && url.endsWith('/api/v1/mode/switch')) {
          switchPosts += 1;
          const parsed = JSON.parse(body || '{}');
          if (parsed.mode === 'teleop') {
            if (scenario === 'switch-fails') {
              return { status: 500, body: JSON.stringify({ error: 'switch_failed' }) };
            }
            if (scenario === 'accepted-stays-avoid') {
              return { status: 202, body: JSON.stringify({ ok: true }) };
            }
            if (scenario === 'accepted-confirms-on-poll') {
              return { status: 202, body: JSON.stringify({ ok: true }) };
            }
          }
          return { status: 200, body: makeModeBody() };
        }
        if (url.endsWith('/api/v1/mode')) {
          if (switchPosts > 0) {
            pollCountAfterSwitch += 1;
            if (scenario === 'accepted-confirms-on-poll' && pollCountAfterSwitch >= 2) {
              currentMode = 'teleop';
            }
          }
          return { status: 200, body: makeModeBody() };
        }
        if (url.endsWith('/api/v1/localization/status')) {
          return { status: 200, body: JSON.stringify({ state: 'idle' }) };
        }
        if (url.endsWith('/api/v1/safety/modes/estop')) {
          return { status: 200, body: JSON.stringify({ active: false }) };
        }
        return { status: 404, body: '{}' };
      };
      const render = () => {
        sIdx = 0; rIdx = 0; eIdx = 0;
        return hookMod.exports.useLingtuControl({
          appActive: true,
          connected: true,
          host: '192.168.50.1',
          transport,
          onNotice: msg => notices.push(msg),
        });
      };
      let ctrl = render();
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));
      ctrl = render();
      const takeoverOk = await ctrl.onManualTakeover();
      ctrl = render();
      for (const eff of effects) eff?.cleanup?.();
      return { takeoverOk, notices, switchPosts, finalMode: ctrl.state?.mode };
    };

    const failed = await runScenario('switch-fails');
    assert.equal(failed.takeoverOk, false, 'failed teleop switch must NOT report completed takeover');
    assert.equal(failed.notices.includes('已接管操控'), false);
    assert.equal(failed.notices.at(-1), '接管未确认');

    const unconfirmed = await runScenario('accepted-stays-avoid');
    assert.equal(unconfirmed.takeoverOk, false, 'accepted switch without teleop confirmation must NOT report completed takeover');
    assert.equal(unconfirmed.notices.includes('已接管操控'), false);
    assert.equal(unconfirmed.notices.at(-1), '接管未确认');

    const confirmed = await runScenario('accepted-confirms-on-poll');
    assert.equal(confirmed.takeoverOk, true, 'accepted switch confirmed on readback poll completes takeover');
    assert.equal(confirmed.finalMode, 'teleop');
    assert.equal(confirmed.notices.at(-1), '已接管操控');

    const g20 = await runScenario('g20-owned');
    assert.equal(g20.takeoverOk, true, 'G20-owned teleop_avoid branch remains untouched and succeeds');
    assert.equal(g20.switchPosts, 0, 'G20-owned teleop_avoid must not attempt to disable obstacle avoidance');
    assert.equal(g20.finalMode, 'teleop_avoid');
  }
});

test('P1-R2-03: stale poll and superseded E-Stop response never overwrite a newer unconfirmed E-Stop', async () => {
  const hookSource = readFileSync(resolve(rootDir, 'src/features/control/useLingtuControl.ts'), 'utf8');
  const compiledHook = ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const states = []; const refs = []; const memos = []; const callbacks = []; const effects = [];
  let sIdx = 0; let rIdx = 0; let mIdx = 0; let cIdx = 0; let eIdx = 0;
  const reactStub = {
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
    },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(factory, deps) {
      const i = mIdx++; const prev = memos[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) memos[i] = { deps, value: factory() };
      return memos[i].value;
    },
    useCallback(fn, deps) {
      const i = cIdx++; const prev = callbacks[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) callbacks[i] = { deps, value: fn };
      return callbacks[i].value;
    },
    useEffect(fn, deps) {
      const i = eIdx++; const prev = effects[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        prev?.cleanup?.();
        const cleanup = fn();
        effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
      }
    },
  };
  const hookMod = { exports: {} };
  vm.runInNewContext(compiledHook, {
    module: hookMod, exports: hookMod.exports, URL, Date, Set, Map, Promise, AbortController,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {},
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
      if (name === '../../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected hook dep: ${name}`);
    },
  });

  // Scenario A: Old poll starts -> new E-Stop fails (estopUnconfirmed=true) -> old poll finishes with active=true.
  let resolveOldPoll = null;
  let estopGetCalls = 0;
  let resolveEstopAGet = null;
  let estopPostCalls = 0;
  const transport = async (method, url) => {
    if (url.endsWith('/api/v1/mode')) {
      return new Promise(resolve => { resolveOldPoll = resolve; });
    }
    if (url.endsWith('/api/v1/localization/status')) {
      return { status: 200, body: JSON.stringify({ state: 'idle' }) };
    }
    if (url.endsWith('/api/v1/safety/modes/estop') && method === 'POST') {
      estopPostCalls += 1;
      return { status: 200, body: JSON.stringify({ ok: true }) };
    }
    if (url.endsWith('/api/v1/safety/modes/estop') && method === 'GET') {
      estopGetCalls += 1;
      // Call 1: initial poll GET; Call 2: E-Stop A GET (held!); Call 3: E-Stop B GET (returns active:false -> unconfirmed!)
      if (estopGetCalls === 1) return { status: 200, body: JSON.stringify({ active: true }) };
      if (estopGetCalls === 2) return new Promise(resolve => { resolveEstopAGet = resolve; });
      return { status: 200, body: JSON.stringify({ active: false }) };
    }
    return { status: 404, body: '{}' };
  };
  const render = () => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    return hookMod.exports.useLingtuControl({ appActive: true, connected: true, host: '192.168.50.1', transport });
  };
  let ctrl = render(); // starts initial poll (blocked on /api/v1/mode)
  const estopA = ctrl.onEstop();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  // Now launch newer E-Stop B which returns active:false -> unconfirmed!
  const estopB = ctrl.onEstop();
  const outcomeB = await estopB;
  ctrl = render();
  assert.equal(outcomeB, 'unconfirmed');
  assert.equal(ctrl.estopUnconfirmed, true);

  // Now resolve the stale initial poll with estop_active:true AND stale E-Stop A with active:true!
  resolveOldPoll?.({ status: 200, body: JSON.stringify({ mode: 'teleop', estop_active: true, switching: false, available_modes: ['teleop'] }) });
  resolveEstopAGet?.({ status: 200, body: JSON.stringify({ active: true }) });
  const outcomeA = await estopA;
  await new Promise(resolve => setImmediate(resolve));
  ctrl = render();
  assert.equal(outcomeA, 'unconfirmed', 'superseded E-Stop A must NOT return confirmed');
  assert.equal(ctrl.estopUnconfirmed, true, 'neither stale poll nor superseded E-Stop A may clear newer estopUnconfirmed');
  assert.equal(ctrl.state?.estopActive ?? false, false, 'stale poll/E-Stop A must not mark estopActive=true over newer E-Stop B');
  assert.equal(estopPostCalls, 2);
  for (const eff of effects) eff?.cleanup?.();
});

test('R3-P1-01: delayed onManualTakeover/switchMode/stopMode replies after confirmed E-Stop cannot clear estopActive or switch to teleop', async () => {
  const hookSource = readFileSync(new URL('../src/features/control/useLingtuControl.ts', import.meta.url), 'utf8');
  const compiledHook = ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const states = [], refs = [], memos = [], callbacks = [], effects = [];
  let sIdx = 0, rIdx = 0, mIdx = 0, cIdx = 0, eIdx = 0;
  const reactStub = {
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
    },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(factory, deps) {
      const i = mIdx++; const prev = memos[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) memos[i] = { deps, value: factory() };
      return memos[i].value;
    },
    useCallback(fn, deps) {
      const i = cIdx++; const prev = callbacks[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) callbacks[i] = { deps, value: fn };
      return callbacks[i].value;
    },
    useEffect(fn, deps) {
      const i = eIdx++; const prev = effects[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        prev?.cleanup?.();
        const cleanup = fn();
        effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
      }
    },
  };
  const hookMod = { exports: {} };
  vm.runInNewContext(compiledHook, {
    module: hookMod, exports: hookMod.exports, URL, Date, Set, Map, Promise, AbortController,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {},
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
      if (name === '../../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected hook dep: ${name}`);
    },
  });

  let modeReadCount = 0;
  let resolveTakeoverRead = null;
  let switchCalls = 0;
  const transport = async (method, url) => {
    if (url.endsWith('/api/v1/mode') && method === 'GET') {
      modeReadCount += 1;
      if (modeReadCount === 1) {
        // Initial poll: autonomous nav active, no estop yet.
        return {
          status: 200,
          body: JSON.stringify({
            mode: 'nav', estop_active: false, switching: false,
            available_modes: ['teleop', 'teleop_avoid', 'nav'],
            control_state: { owner: 'nav', avoid_active: false },
          }),
        };
      }
      // Second /api/v1/mode read is inside ensurePlainTeleopAfterStop -> hold until after onEstop confirms!
      return new Promise(resolve => { resolveTakeoverRead = resolve; });
    }
    if (url.endsWith('/api/v1/localization/status')) {
      return { status: 200, body: JSON.stringify({ state: 'idle' }) };
    }
    if (url.endsWith('/api/v1/mode/stop') && method === 'POST') {
      // Minimal stop reply returning teleop_avoid without control_state -> triggers full state read.
      return {
        status: 200,
        body: JSON.stringify({ ok: true, mode: 'teleop_avoid', switching: false, available_modes: ['teleop', 'teleop_avoid'] }),
      };
    }
    if (url.endsWith('/api/v1/mode/switch') && method === 'POST') {
      switchCalls += 1;
      return { status: 200, body: JSON.stringify({ ok: true, mode: 'teleop', switching: false, estop_active: false }) };
    }
    if (url.endsWith('/api/v1/safety/modes/estop') && method === 'POST') {
      return { status: 200, body: JSON.stringify({ ok: true }) };
    }
    if (url.endsWith('/api/v1/safety/modes/estop') && method === 'GET') {
      return { status: 200, body: JSON.stringify({ active: true }) };
    }
    return { status: 404, body: '{}' };
  };

  const render = () => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    return hookMod.exports.useLingtuControl({ appActive: true, connected: true, host: '192.168.50.1', transport });
  };
  let ctrl = render();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  ctrl = render();
  assert.equal(ctrl.state?.mode, 'nav');

  // Start manual takeover (hits /mode/stop -> pauses on /api/v1/mode read in ensurePlainTeleopAfterStop).
  const takeoverPromise = ctrl.onManualTakeover();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));

  // Operator triggers E-Stop while takeover read is in flight -> confirms estopActive=true!
  const estopOutcome = await ctrl.onEstop();
  ctrl = render();
  assert.equal(estopOutcome, 'confirmed');
  assert.equal(ctrl.estopActive, true);

  // Delayed takeover read now resolves with stale estop_active=false, mode=teleop_avoid!
  resolveTakeoverRead?.({
    status: 200,
    body: JSON.stringify({
      mode: 'teleop_avoid', estop_active: false, switching: false,
      available_modes: ['teleop', 'teleop_avoid'],
      control_state: { owner: 'app', avoid_active: true },
    }),
  });
  const takeoverOk = await takeoverPromise;
  ctrl = render();
  assert.equal(takeoverOk, false, 'superseded manual takeover must abort cleanly');
  assert.equal(ctrl.estopActive, true, 'delayed takeover read MUST NOT clear confirmed estopActive=true');
  assert.equal(switchCalls, 0, 'superseded takeover MUST NOT send POST /api/v1/mode/switch after E-Stop');
  for (const eff of effects) eff?.cleanup?.();
});

test('R4-P0-06: while onEstop() POST is in-flight, stopMode/switchMode/onManualTakeover are synchronously blocked and cannot clear confirmed estopActive or issue /mode/switch', async () => {
  const states = [];
  const refs = [];
  const memos = [];
  const callbacks = [];
  const effects = [];
  let sIdx = 0, rIdx = 0, mIdx = 0, cIdx = 0, eIdx = 0;
  const depsChanged = (prev, next) => (
    !prev || !next || prev.length !== next.length || next.some((d, k) => !Object.is(d, prev[k]))
  );
  const reactStub = {
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
    },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(fn, deps) {
      const i = mIdx++;
      if (!(i in memos) || depsChanged(memos[i].deps, deps)) {
        memos[i] = { deps, value: fn() };
      }
      return memos[i].value;
    },
    useCallback(fn, deps) {
      const i = cIdx++;
      if (!(i in callbacks) || depsChanged(callbacks[i].deps, deps)) {
        callbacks[i] = { deps, value: fn };
      }
      return callbacks[i].value;
    },
    useEffect(fn, deps) {
      const i = eIdx++;
      const prev = effects[i];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        effects[i] = { deps, cleanup: fn() };
      }
    },
  };
  const hookSource = readFileSync(new URL('../src/features/control/useLingtuControl.ts', import.meta.url), 'utf8');
  const compiledHook = ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const hookMod = { exports: {} };
  vm.runInNewContext(compiledHook, {
    module: hookMod, exports: hookMod.exports, URL, Date, Set, Map, Promise, AbortController,
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {},
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
      if (name === '../../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected hook dep: ${name}`);
    },
  });

  let resolveEstopPost = null;
  let switchCalls = 0;
  let stopCalls = 0;
  let resetCalls = 0;
  let mapListCalls = 0;
  let estopCurrentlyActive = true;
  const transport = async (method, url) => {
    if (url.endsWith('/api/v1/mode') && method === 'GET') {
      return {
        status: 200,
        body: JSON.stringify({
          mode: 'nav', estop_active: estopCurrentlyActive, switching: false,
          available_modes: ['teleop', 'teleop_avoid', 'nav'],
          control_state: { owner: 'nav', avoid_active: false },
        }),
      };
    }
    if (url.endsWith('/api/v1/slam/maps') && method === 'GET') {
      mapListCalls += 1;
      return { status: 200, body: JSON.stringify({ maps: ['m1'] }) };
    }
    if (url.endsWith('/api/v1/estop/reset') && method === 'POST') {
      resetCalls += 1;
      estopCurrentlyActive = false;
      return { status: 200, body: JSON.stringify({ ok: true }) };
    }
    if (url.endsWith('/api/v1/mode/stop') && method === 'POST') {
      stopCalls += 1;
      return { status: 200, body: JSON.stringify({ ok: true, mode: 'teleop_avoid', switching: false, available_modes: ['teleop', 'teleop_avoid'] }) };
    }
    if (url.endsWith('/api/v1/mode/switch') && method === 'POST') {
      switchCalls += 1;
      return { status: 200, body: JSON.stringify({ ok: true, mode: 'teleop', switching: false, estop_active: false }) };
    }
    if (url.endsWith('/api/v1/safety/modes/estop') && method === 'POST') {
      return await new Promise(resolve => { resolveEstopPost = resolve; });
    }
    if (url.endsWith('/api/v1/safety/modes/estop') && method === 'GET') {
      return { status: 200, body: JSON.stringify({ active: true }) };
    }
    return { status: 404, body: '{}' };
  };

  const render = () => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    return hookMod.exports.useLingtuControl({ appActive: true, connected: true, host: '192.168.50.1', transport });
  };
  let ctrl = render();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  ctrl = render();
  assert.equal(ctrl.state?.mode, 'nav');
  assert.equal(ctrl.canResetEstop, true);

  // Start E-Stop FIRST and hold its POST in flight!
  const estopPromise = ctrl.onEstop();
  await new Promise(resolve => setImmediate(resolve));
  ctrl = render();
  assert.equal(typeof resolveEstopPost, 'function');
  assert.equal(ctrl.canResetEstop, false, 'R5-P0-05: canResetEstop must be false while E-Stop is in flight');

  // Attempt stopMode(), switchMode('teleop'), switchMode('nav') without map, resetEstop(), and onManualTakeover() while E-Stop is in flight!
  const [stopRes, switchRes, navPickRes, takeoverRes] = await Promise.all([
    ctrl.stopMode(),
    ctrl.switchMode('teleop'),
    ctrl.switchMode('nav'),
    ctrl.onManualTakeover(),
  ]);
  await ctrl.resetEstop();
  ctrl = render();
  assert.equal(stopRes, false, 'R4-P0-06: stopMode must reject while E-Stop is in flight');
  assert.equal(switchRes, false, 'R4-P0-06: switchMode must reject while E-Stop is in flight');
  assert.equal(navPickRes, false, 'R5-P0-05: switchMode(nav) without map must reject immediately while E-Stop is in flight');
  assert.equal(ctrl.pickingMap, false, 'R5-P0-05: switchMode(nav) must NOT enter map picker during in-flight E-Stop');
  assert.equal(takeoverRes, false, 'R4-P0-06: onManualTakeover must reject while E-Stop is in flight');
  assert.equal(stopCalls, 0);
  assert.equal(switchCalls, 0);
  assert.equal(resetCalls, 0, 'R5-P0-05: resetEstop must NOT POST /api/v1/estop/reset while E-Stop is in flight');
  assert.equal(mapListCalls, 0, 'R5-P0-05: switchMode(nav) must NOT fetch /api/v1/slam/maps while E-Stop is in flight');

  // Release E-Stop POST -> confirms estopActive=true cleanly and re-enables canResetEstop!
  resolveEstopPost({ status: 200, body: JSON.stringify({ ok: true }) });
  const outcome = await estopPromise;
  ctrl = render();
  assert.equal(outcome, 'confirmed');
  assert.equal(ctrl.estopActive, true);
  assert.equal(ctrl.estopUnconfirmed, false);
  assert.equal(ctrl.canResetEstop, true);
  assert.equal(switchCalls, 0);
  assert.equal(resetCalls, 0);
  for (const eff of effects) eff?.cleanup?.();
});

test('parseLingtuLocalizationPayload applies valid map_odom_tf for odom poses and leaves map-frame or invalid TF unchanged', () => {
  // Pure 90 deg CCW rotation around Z: qz = sin(pi/4), qw = cos(pi/4), with translation (tx=2, ty=-1, tz=0.2)
  const qz90 = Math.SQRT1_2;
  const qw90 = Math.SQRT1_2;
  const transformed = parseLingtuLocalizationPayload({
    state: 'TRACKING',
    ready: true,
    pose_fresh: true,
    has_odometry: true,
    odometry: { frame_id: 'odom', x: 1, y: 0, z: 0.1, yaw: 0.2 },
    map_odom_tf: { valid: true, frame_id: 'map', child_frame_id: 'odom', tx: 2, ty: -1, tz: 0.2, qx: 0, qy: 0, qz: qz90, qw: qw90 },
  });
  assert.ok(transformed);
  // R_z(90deg) * (1, 0, 0.1) + (2, -1, 0.2) = (2, 0, 0.3), yaw = 0.2 + pi/2
  assert.ok(Math.abs(transformed.x - 2) < 1e-6);
  assert.ok(Math.abs(transformed.y - 0) < 1e-6);
  assert.ok(Math.abs(transformed.z - 0.3) < 1e-6);
  assert.ok(Math.abs(transformed.yaw - (0.2 + Math.PI / 2)) < 1e-6);

  // Already in map frame -> do not apply TF twice
  const alreadyMap = parseLingtuLocalizationPayload({
    state: 'TRACKING',
    ready: true,
    pose_fresh: true,
    has_odometry: true,
    odometry: { frame_id: 'map', x: 1, y: 2, z: 0, yaw: 0.5 },
    map_odom_tf: { valid: true, tx: 10, ty: 10, tz: 0, qx: 0, qy: 0, qz: qz90, qw: qw90 },
  });
  assert.ok(alreadyMap);
  assert.equal(alreadyMap.x, 1);
  assert.equal(alreadyMap.y, 2);
  assert.equal(alreadyMap.yaw, 0.5);

  // Invalid TF -> fall back to raw coordinates
  const invalidTf = parseLingtuLocalizationPayload({
    state: 'TRACKING',
    ready: true,
    pose_fresh: true,
    has_odometry: true,
    odometry: { frame_id: 'odom', x: 0.5, y: -0.5, z: 0, yaw: -0.3 },
    map_odom_tf: { valid: false, tx: 5, ty: 5, tz: 0, qx: 0, qy: 0, qz: 0, qw: 1 },
  });
  assert.ok(invalidTf);
  assert.equal(invalidTf.x, 0.5);
  assert.equal(invalidTf.y, -0.5);
  assert.equal(invalidTf.yaw, -0.3);
});

test('parseLingtuMapCatalogPayload extracts nested item.record.content_epoch and prefers outer content_epoch', () => {
  const nested = mod.exports.parseLingtuMapCatalogPayload({
    active: 'map_1219_1432',
    maps: [
      {
        name: 'map_1219_1432',
        is_active: true,
        can_activate: true,
        has_pcd: true,
        record: { content_epoch: 1797662110721 },
      },
      {
        name: 'map_outer_epoch',
        content_epoch: 42,
        record: { content_epoch: 999 },
      },
    ],
  });
  assert.equal(nested.length, 2);
  assert.equal(nested[0].name, 'map_1219_1432');
  assert.equal(nested[0].contentEpoch, 1797662110721);
  assert.equal(nested[1].name, 'map_outer_epoch');
  assert.equal(nested[1].contentEpoch, 42);
});

test('createFetchTransport adds default X-Client-Id header on writes, supports override, and omits it on GET', async () => {
  const calls = [];
  const transport = mod.exports.createFetchTransport(async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers });
    return { status: 200, headers: { get: () => null }, text: async () => '{}' };
  });

  await transport('GET', 'http://127.0.0.1:5050/api/v1/mode', null, 1000);
  await transport('POST', 'http://127.0.0.1:5050/api/v1/inspection/tasks', '{}', 1000);
  await transport('POST', 'http://127.0.0.1:5050/api/v1/inspection/tasks', '{}', 1000, {
    headers: { 'X-Client-Id': 'custom-client' },
  });

  assert.equal(calls[0].headers['X-Client-Id'], undefined);
  assert.equal(calls[1].headers['X-Client-Id'], 'doso-app');
  assert.equal(calls[2].headers['X-Client-Id'], 'custom-client');
});

test('deleteLingtuMap calls DELETE /api/v1/maps/:name and maps active/saving/missing/lease errors clearly', async () => {
  const { deleteLingtuMap, formatMapDeleteError } = mod.exports;
  const seen = [];
  const ok200 = await deleteLingtuMap('http://192.168.0.28:5050', ' 二楼 走廊 ', async (method, url, body, timeoutMs) => {
    seen.push({ method, url, body, timeoutMs });
    return { status: 200, body: JSON.stringify({ ok: true, deleted: '二楼 走廊' }) };
  });
  assert.deepEqual({ ...ok200 }, { ok: true, name: '二楼 走廊' });
  assert.equal(seen[0].method, 'DELETE');
  assert.equal(seen[0].url, `http://192.168.0.28:5050/api/v1/maps/${encodeURIComponent('二楼 走廊')}`);
  assert.equal(seen[0].body, null);
  assert.equal(seen[0].timeoutMs, 8_000);

  const okSuccess = await deleteLingtuMap('http://192.168.0.28:5050', 'map_a', async () => ({
    status: 200,
    body: JSON.stringify({ success: true }),
  }));
  assert.deepEqual({ ...okSuccess }, { ok: true, name: 'map_a' });

  const ok204 = await deleteLingtuMap('http://192.168.0.28:5050', 'map_b', async () => ({
    status: 204,
    body: '',
  }));
  assert.deepEqual({ ...ok204 }, { ok: true, name: 'map_b' });

  const active200 = await deleteLingtuMap('http://192.168.0.28:5050', 'map_active', async () => ({
    status: 200,
    body: JSON.stringify({ ok: false, reason_code: 'active_map_conflict' }),
  }));
  assert.deepEqual({ ...active200 }, { ok: false, message: '当前为激活地图，请先切换其他地图' });

  const active409 = await deleteLingtuMap('http://192.168.0.28:5050', 'map_active', async () => ({
    status: 409,
    body: JSON.stringify({ error: 'map_active', message: 'Cannot delete active map' }),
  }));
  assert.deepEqual({ ...active409 }, { ok: false, message: '当前为激活地图，请先切换其他地图' });

  const saving409 = await deleteLingtuMap('http://192.168.0.28:5050', 'map_s', async () => ({
    status: 409,
    body: JSON.stringify({ error: 'map_save_in_progress' }),
  }));
  assert.deepEqual({ ...saving409 }, { ok: false, message: '地图保存中，稍后再删' });

  const missing404 = await deleteLingtuMap('http://192.168.0.28:5050', 'map_404', async () => ({
    status: 404,
    body: JSON.stringify({ reason_code: 'map_not_found' }),
  }));
  assert.deepEqual({ ...missing404 }, { ok: false, message: '地图不存在' });

  const lease403 = await deleteLingtuMap('http://192.168.0.28:5050', 'map_l', async () => ({
    status: 403,
    body: JSON.stringify({ detail: 'control_lease denied' }),
  }));
  assert.deepEqual({ ...lease403 }, { ok: false, message: '控权被占用，无法删除' });

  const unavail503 = await deleteLingtuMap('http://192.168.0.28:5050', 'map_503', async () => ({
    status: 503,
    body: JSON.stringify({ error: 'map_service_unavailable' }),
  }));
  assert.deepEqual({ ...unavail503 }, { ok: false, message: '地图服务未就绪' });

  const timedOut = await deleteLingtuMap('http://192.168.0.28:5050', 'map_t', async () => {
    throw new Error('timeout');
  });
  assert.deepEqual({ ...timedOut }, { ok: false, message: '请求超时' });

  const emptyName = await deleteLingtuMap('http://192.168.0.28:5050', '   ', async () => {
    throw new Error('should not call');
  });
  assert.deepEqual({ ...emptyName }, { ok: false, message: '未选中地图' });
  assert.equal(formatMapDeleteError(400, 'invalid_map_name'), '地图名称无效');
  assert.equal(formatMapDeleteError(409, 'estop_latched'), '请先解除急停');
});

test('useLingtuControl deleteMap clears map caches, removes deleted map, refreshes catalog, and forwards DELETE with X-Client-Id via native lanHttp', async () => {
  const hookSrc = readFileSync(new URL('../src/features/control/useLingtuControl.ts', import.meta.url), 'utf8');
  const hookCompiled = ts.transpileModule(hookSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const makeHookHarness = (nativeModule) => {
    const states = [];
    const refs = [];
    const memos = [];
    const callbacks = [];
    const effects = [];
    let sIdx = 0; let rIdx = 0; let mIdx = 0; let cIdx = 0; let eIdx = 0;
    const reactStub = {
      useState(init) {
        const i = sIdx++;
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
        return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
      },
      useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useMemo(factory, deps) {
        const i = mIdx++; const prev = memos[i];
        if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) memos[i] = { deps, value: factory() };
        return memos[i].value;
      },
      useCallback(fn, deps) {
        const i = cIdx++; const prev = callbacks[i];
        if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) callbacks[i] = { deps, value: fn };
        return callbacks[i].value;
      },
      useEffect(fn, deps) {
        const i = eIdx++; const prev = effects[i];
        if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
          prev?.cleanup?.();
          const cleanup = fn();
          effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
        }
      },
    };
    const hookMod = { exports: {} };
    vm.runInNewContext(hookCompiled, {
      module: hookMod,
      exports: hookMod.exports,
      setTimeout,
      clearTimeout,
      setInterval: () => 0,
      clearInterval: () => {},
      AbortController,
      URL,
      Date,
      Set,
      Map,
      Promise,
      require(name) {
        if (name === 'react') return reactStub;
        if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => nativeModule };
        if (name === '../../services/directFirmwareOtaCore') return { isPrivateLanOrLoopbackHost: () => true };
        if (name === '../../services/lingtuControl') {
          return { ...mod.exports, createFetchTransport: () => async () => { throw new Error('unexpected fetch fallback'); } };
        }
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    const notices = [];
    const render = (opts = {}) => {
      sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
      return hookMod.exports.useLingtuControl({
        appActive: true,
        connected: true,
        host: '192.168.0.28',
        onNotice: msg => notices.push(msg),
        ...opts,
      });
    };
    const cleanup = () => { for (const eff of effects) eff?.cleanup?.(); };
    return { render, notices, cleanup };
  };

  // Case 1: Native lanHttp receives DELETE with X-Client-Id header, caches are cleared, catalog updated & refreshed.
  const lanHttpCalls = [];
  let serverMaps = [
    { name: 'map_keep', is_active: true, can_activate: true, has_pcd: true, size_mb: 4.1, record: { content_epoch: 1 } },
    { name: 'map_del', is_active: false, can_activate: true, has_pcd: true, size_mb: 3.3, record: { content_epoch: 2 } },
  ];
  let cloudFetchCount = 0;
  let mapsGetCount = 0;
  const h1 = makeHookHarness({
    async lanHttp(method, url, bodyText, rawHeaders, timeoutMs) {
      lanHttpCalls.push({ method, url, bodyText, rawHeaders, timeoutMs });
      if (url.endsWith('/api/v1/mode')) {
        return { status: 200, body: JSON.stringify({ available: true, mode: 'teleop_avoid', active_map: 'map_keep', available_modes: ['teleop', 'nav'] }) };
      }
      if (url.endsWith('/api/v1/safety/modes/estop')) {
        return { status: 200, body: JSON.stringify({ active: false }) };
      }
      if (url.endsWith('/api/v1/localization/status')) {
        return { status: 200, body: JSON.stringify({ state: 'ready', ready: true, has_odometry: false }) };
      }
      if (url.includes('/api/v1/maps/map_del/preview')) {
        cloudFetchCount += 1;
        return { status: 200, body: JSON.stringify({ name: 'map_del', points: [[0, 0, 0], [1, 1, 0]] }) };
      }
      if (method === 'DELETE' && url.endsWith('/api/v1/maps/map_del')) {
        serverMaps = serverMaps.filter(m => m.name !== 'map_del');
        return { status: 200, body: JSON.stringify({ ok: true, deleted: 'map_del' }) };
      }
      if (method === 'GET' && (url.endsWith('/api/v1/slam/maps') || url.endsWith('/api/v1/maps'))) {
        mapsGetCount += 1;
        return { status: 200, body: JSON.stringify({ active: 'map_keep', maps: serverMaps }) };
      }
      return { status: 404, body: '{}' };
    },
  });
  let ctrl = h1.render();
  await Promise.resolve(); await Promise.resolve();
  ctrl = h1.render();
  await ctrl.refreshMaps();
  ctrl = h1.render();
  assert.deepEqual([...ctrl.maps], ['map_keep', 'map_del']);

  await ctrl.loadMapPointCloud('map_del', 2);
  await ctrl.loadMapPointCloud('map_del', 2);
  assert.equal(cloudFetchCount, 1, 'second read should hit pointCloud cache');

  const delRes = await ctrl.deleteMap('map_del');
  await Promise.resolve(); await Promise.resolve();
  ctrl = h1.render();
  assert.deepEqual({ ...delRes }, { ok: true, name: 'map_del' });
  const delCall = lanHttpCalls.find(c => c.method === 'DELETE');
  assert.ok(delCall, 'DELETE should go through native lanHttp');
  assert.equal(delCall.url, 'http://192.168.0.28:5050/api/v1/maps/map_del');
  assert.equal(delCall.rawHeaders['X-Client-Id'], 'doso-app');
  assert.equal(delCall.rawHeaders.Accept, 'application/json');
  assert.deepEqual([...ctrl.maps], ['map_keep']);
  assert.ok(mapsGetCount >= 2, 'deleteMap should trigger refreshMaps');
  assert.ok(h1.notices.includes('已删除「map_del」'));

  await ctrl.loadMapPointCloud('map_del', 2);
  assert.equal(cloudFetchCount, 2, 'pointCloud cache for deleted map must be cleared');
  h1.cleanup();

  // Case 2: Fallback to legacy native lanRequest when lanHttp is absent.
  const legacyCalls = [];
  const h2 = makeHookHarness({
    async lanRequest(method, url) {
      legacyCalls.push({ method, url });
      if (method === 'DELETE' && url.endsWith('/api/v1/maps/map_old')) {
        return { status: 200, body: JSON.stringify({ ok: true }) };
      }
      if (method === 'GET' && (url.endsWith('/api/v1/slam/maps') || url.endsWith('/api/v1/maps'))) {
        return { status: 200, body: JSON.stringify({ active: null, maps: [] }) };
      }
      return { status: 200, body: JSON.stringify({ available: true, mode: 'teleop', available_modes: ['teleop', 'nav'] }) };
    },
  });
  let ctrl2 = h2.render();
  await Promise.resolve();
  const res2 = await ctrl2.deleteMap('map_old');
  assert.deepEqual({ ...res2 }, { ok: true, name: 'map_old' });
  assert.ok(legacyCalls.some(c => c.method === 'DELETE' && c.url.endsWith('/api/v1/maps/map_old')));
  h2.cleanup();
});

test('LingtuMapPickerModal splits footer into 启用此图 and 删除此图 with inline confirmation, safe reset on map switch, and nav-active guard', async () => {
  const modalSource = readFileSync(new URL('../src/components/LingtuMapPickerModal.tsx', import.meta.url), 'utf8');
  const modalCompiled = ts.transpileModule(modalSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const states = []; const refs = []; const memos = []; const callbacks = []; const effects = [];
  let sIdx = 0; let rIdx = 0; let mIdx = 0; let cIdx = 0; let eIdx = 0;
  const reactStub = {
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
    },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(factory, deps) {
      const i = mIdx++; const prev = memos[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) memos[i] = { deps, value: factory() };
      return memos[i].value;
    },
    useCallback(fn, deps) {
      const i = cIdx++; const prev = callbacks[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) callbacks[i] = { deps, value: fn };
      return callbacks[i].value;
    },
    useEffect(fn, deps) {
      const i = eIdx++; const prev = effects[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        prev?.cleanup?.();
        const cleanup = fn();
        effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
      }
    },
  };
  const modalMod = { exports: {} };
  vm.runInNewContext(modalCompiled, {
    module: modalMod,
    exports: modalMod.exports,
    Set,
    Map,
    Promise,
    Object,
    Array,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }), Fragment: 'Fragment' };
      if (name === 'react-native') return { Image: 'Image', Pressable: 'Pressable', ScrollView: 'ScrollView', StyleSheet: { create: v => v }, View: 'View' };
      if (name === './AppText') return { Text: 'Text' };
      if (name === './PointCloudMapView') return { PointCloudMapView: 'PointCloudMapView', renderPointCloudThumbnailDataUri: () => 'data:image/png;base64,ok' };
      if (name === '../services/lingtuControl') return mod.exports;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });

  const deletedNames = [];
  let nextDeleteResult = { ok: true, name: 'campus_corridor' };
  const deleteMap = async (name) => {
    deletedNames.push(name);
    return nextDeleteResult;
  };
  const catalog = [
    { name: 'lab_floor_1', contentEpoch: 1, isActive: true, canActivate: true, activationBlockers: [], hasPcd: true, hasOccupancy: true, hasOctomap: true, sizeMb: 12, patchCount: 10, state: 'READY' },
    { name: 'campus_corridor', contentEpoch: 2, isActive: false, canActivate: true, activationBlockers: [], hasPcd: true, hasOccupancy: true, hasOctomap: true, sizeMb: 8, patchCount: 6, state: 'READY' },
  ];
  let currentMode = 'nav';

  const renderTree = () => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    const nodes = [];
    const walk = n => {
      if (n == null || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      nodes.push(n);
      walk(n.props?.children);
    };
    const controller = {
      available: true,
      origin: 'http://192.168.0.28:5050',
      state: { mode: currentMode, activeMap: 'lab_floor_1', teleopAvoid: false, mapSaveAllowed: false, switching: false, estopActive: false, availableModes: ['teleop', 'nav'], controlState: null },
      controlState: null, controlBadge: null, controlCue: null,
      localization: { state: 'ready', ready: true, poseFresh: true, hasOdometry: true, x: 0, y: 0, z: 0, yaw: 0, label: '已定位', tone: 'ok' },
      mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
      modeLabel: '导航', modeTone: 'active', panelOpen: false, setPanelOpen() {}, busy: false,
      maps: catalog.map(c => c.name), mapCatalog: catalog, mapsLoading: false, pickingMap: true, setPickingMap() {},
      refreshMaps: async () => catalog.map(c => c.name),
      loadMapPointCloud: async (name) => ({ mapId: name, contentEpoch: 1, frameId: 'map', count: 2, totalPoints: 2, points: [[0, 0, 0], [1, 1, 0]], bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1, minZ: 0, maxZ: 0 }, spanXM: 1, spanYM: 1, spanZM: 0 }),
      switchMode: async () => true,
      deleteMap,
      toggleAvoid: async () => {}, stopMode: async () => {},
      saveMap: async () => false, cancelMapSave: async () => {}, clearMapSave() {}, onEstop() {}, resetEstop: async () => {}, onManualTakeover() {},
    };
    walk(modalMod.exports.LingtuMapPickerModal({ controller, maxWidth: 700, maxHeight: 360, onClose() {} }));
    return nodes;
  };
  const textsOf = (nodes) => nodes.filter(n => n.type === 'Text' && typeof n.props?.children === 'string').map(n => n.props.children).join(' ');

  // 1. Nav-active map disables both 当前地图 and 删除此图.
  let nodes = renderTree();
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-picker-confirm')?.props?.disabled, true);
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-picker-delete')?.props?.disabled, true);
  assert.ok(textsOf(nodes).includes('当前地图') && textsOf(nodes).includes('删除此图'));

  // 2. Selecting non-active map enables both 启用此图 and 删除此图.
  nodes.find(n => n.props?.testID === 'lingtu-map-item-campus_corridor').props.onPress();
  nodes = renderTree();
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-picker-confirm')?.props?.disabled, false);
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-picker-delete')?.props?.disabled, false);
  assert.ok(textsOf(nodes).includes('启用此图') && textsOf(nodes).includes('删除此图'));

  // 3. Clicking 删除此图 enters inline confirmation; 取消 returns without deleting.
  nodes.find(n => n.props?.testID === 'lingtu-map-picker-delete').props.onPress();
  nodes = renderTree();
  assert.ok(nodes.find(n => n.props?.testID === 'lingtu-map-delete-confirm'));
  assert.ok(textsOf(nodes).includes('确认删除') && textsOf(nodes).includes('取消'));
  nodes.find(n => n.props?.testID === 'lingtu-map-delete-cancel').props.onPress();
  nodes = renderTree();
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-delete-confirm'), undefined);
  assert.deepEqual(deletedNames, []);

  // 4. Switching maps while confirming automatically exits confirmation (anti-misclick).
  nodes.find(n => n.props?.testID === 'lingtu-map-picker-delete').props.onPress();
  nodes = renderTree();
  assert.ok(nodes.find(n => n.props?.testID === 'lingtu-map-delete-confirm'));
  nodes.find(n => n.props?.testID === 'lingtu-map-item-lab_floor_1').props.onPress();
  nodes = renderTree();
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-delete-confirm'), undefined);

  // 5. Failed delete exits confirmation and shows server error message.
  nodes.find(n => n.props?.testID === 'lingtu-map-item-campus_corridor').props.onPress();
  nodes = renderTree();
  nextDeleteResult = { ok: false, message: '当前为激活地图，请先切换其他地图' };
  nodes.find(n => n.props?.testID === 'lingtu-map-picker-delete').props.onPress();
  nodes = renderTree();
  await nodes.find(n => n.props?.testID === 'lingtu-map-delete-confirm-ok').props.onPress();
  await Promise.resolve(); await Promise.resolve();
  nodes = renderTree();
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-delete-confirm'), undefined);
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-activate-error')?.props?.children, '当前为激活地图，请先切换其他地图');
  assert.deepEqual(deletedNames, ['campus_corridor']);

  // 6. Confirmed delete succeeds cleanly and only calls deleteMap once.
  nextDeleteResult = { ok: true, name: 'campus_corridor' };
  currentMode = 'teleop_avoid';
  nodes = renderTree();
  nodes.find(n => n.props?.testID === 'lingtu-map-picker-delete').props.onPress();
  nodes = renderTree();
  await nodes.find(n => n.props?.testID === 'lingtu-map-delete-confirm-ok').props.onPress();
  await Promise.resolve(); await Promise.resolve();
  nodes = renderTree();
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-delete-confirm'), undefined);
  assert.equal(nodes.find(n => n.props?.testID === 'lingtu-map-activate-error'), undefined);
  assert.deepEqual(deletedNames, ['campus_corridor', 'campus_corridor']);

  for (const eff of effects) eff?.cleanup?.();
});
