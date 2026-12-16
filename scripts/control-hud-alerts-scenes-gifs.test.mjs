import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const hudSource = readFileSync(resolve(rootDir, 'src/components/controlLandscapeHud.tsx'), 'utf8');
const scenesSource = readFileSync(resolve(rootDir, 'src/components/standbyScenes.ts'), 'utf8');
const gestureAssetsSource = readFileSync(resolve(rootDir, 'src/components/gesturePreviewAssets.ts'), 'utf8');
const hudModelSource = readFileSync(resolve(rootDir, 'src/components/controlHudModel.ts'), 'utf8');
const faultDictionarySource = readFileSync(resolve(rootDir, 'src/features/control/robotFaultDictionary.ts'), 'utf8');

function compileCjs(source, isTsx = false) {
  return ts.transpileModule(source, {
    compilerOptions: {
      jsx: isTsx ? ts.JsxEmit.ReactJSX : ts.JsxEmit.None,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
}

function loadDeriveHudAlertBanner() {
  const module = { exports: {} };
  const noop = () => null;
  vm.runInNewContext(compileCjs(hudSource, true), {
    module,
    exports: module.exports,
    require(name) {
      if (name === 'react') return { useEffect: noop, useRef: v => ({ current: v }), useState: v => [v, noop] };
      if (name === 'react/jsx-runtime') return { jsx: noop, jsxs: noop, Fragment: 'Fragment' };
      if (name === 'react-native') {
        return {
          Animated: { Value: function V() {}, View: 'AnimatedView', timing: () => ({ start: noop }), loop: () => ({ start: noop, stop: noop }), sequence: () => ({}) },
          Image: 'Image',
          Platform: { OS: 'android' },
          Pressable: 'Pressable',
          ScrollView: 'ScrollView',
          StyleSheet: { create: s => s, absoluteFillObject: {} },
          View: 'View',
        };
      }
      if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
      return new Proxy({}, { get: () => noop });
    },
  });
  return module.exports.deriveHudAlertBanner;
}

function loadStandbyScenes() {
  const module = { exports: {} };
  const requiredPaths = [];
  vm.runInNewContext(compileCjs(scenesSource), {
    module,
    exports: module.exports,
    require(spec) {
      requiredPaths.push(spec);
      return { uri: spec };
    },
  });
  return { ...module.exports, requiredPaths };
}

function loadGestureAssets() {
  const module = { exports: {} };
  const requiredPaths = [];
  vm.runInNewContext(compileCjs(gestureAssetsSource), {
    module,
    exports: module.exports,
    require(spec) {
      requiredPaths.push(spec);
      return { uri: spec };
    },
  });
  return { ...module.exports, requiredPaths };
}

function loadHudModel() {
  const dictModule = { exports: {} };
  vm.runInNewContext(compileCjs(faultDictionarySource), {
    module: dictModule,
    exports: dictModule.exports,
    require() { return {}; },
  });
  const module = { exports: {} };
  vm.runInNewContext(compileCjs(hudModelSource), {
    module,
    exports: module.exports,
    require(spec) {
      if (spec === '../features/control/robotFaultDictionary') return dictModule.exports;
      return {};
    },
  });
  return module.exports;
}

test('deriveHudAlertBanner enforces priority: fault > motor overheat >=65C > low battery > null', () => {
  const deriveHudAlertBanner = loadDeriveHudAlertBanner();

  const fault = deriveHudAlertBanner({
    faults: [{ id: 'motor-1', title: '电机过流', detail: 'd', severity: 'critical' }],
    joints: [{ id: '12', label: '右前足轮', source: 'device', online: true, temperatureC: 82 }],
    voltageV: 41.2,
    batteryPercent: 8,
  });
  assert.equal(fault?.kind, 'fault');
  assert.equal(fault?.severity, 'critical');
  assert.equal(fault?.text, '电机过流');
  assert.equal(fault?.canClearFault, true);

  // Control session disconnect errors stay out of the hardware alert banner (prevents duplicate HUD toasts & bogus clear button).
  const sessionOnly = deriveHudAlertBanner({
    faults: [{ id: 'control-session-error', title: '控制链路提示', detail: '控制已断开', severity: 'warning' }],
  });
  assert.equal(sessionOnly, null);

  // Offline joints and recovery errors do not advertise ClearMotorFault.
  const offlineJoint = deriveHudAlertBanner({
    faults: [{ id: 'joint-offline-3', title: '左前髋 离线', detail: 'd', severity: 'critical' }],
  });
  assert.equal(offlineJoint?.kind, 'fault');
  assert.equal(offlineJoint?.canClearFault, false);

  // Multiple faults or long title collapses to concise copy.
  const multiFault = deriveHudAlertBanner({
    faults: [
      { id: 'f1', title: '超长异常描述超过十个汉字字数', detail: '', severity: 'warning' },
      { id: 'f2', title: '第二项', detail: '', severity: 'warning' },
    ],
  });
  assert.equal(multiFault?.text, '检测到故障');
  assert.equal(multiFault?.severity, 'warning');

  // joint-temp-* faults yield to hottest online device joint overheat alert naming exact leg/wheel.
  const overheat = deriveHudAlertBanner({
    faults: [{ id: 'joint-temp-12', title: '温度高', detail: '', severity: 'warning' }],
    joints: [
      { id: '3', label: '左前髋', source: 'device', online: true, temperatureC: 68.4 },
      { id: '12', label: '右前足轮', source: 'device', online: true, temperatureC: 77.6 },
      { id: '15', label: '左后足轮', source: 'device', online: false, temperatureC: 99 },
      { id: '0', label: '右前髋', source: 'demo', online: true, temperatureC: 99 },
    ],
    voltageV: 42.0,
    batteryPercent: 12,
  });
  assert.equal(overheat?.kind, 'overheat');
  assert.equal(overheat?.severity, 'critical');
  assert.equal(overheat?.text, '右前轮 78°C');
  assert.equal(overheat?.canClearFault, false);

  const warmWarning = deriveHudAlertBanner({
    faults: [],
    joints: [{ id: '3', label: '左前髋', source: 'device', online: true, temperatureC: 65.2 }],
  });
  assert.equal(warmWarning?.kind, 'overheat');
  assert.equal(warmWarning?.severity, 'warning');
  assert.equal(warmWarning?.text, '左前髋 65°C');

  // Low battery percent thresholds (warning <=20%, critical <=10%).
  const lowPctWarn = deriveHudAlertBanner({ faults: [], batteryPercent: 20, voltageV: 48 });
  assert.equal(lowPctWarn?.kind, 'low-battery');
  assert.equal(lowPctWarn?.severity, 'warning');
  assert.equal(lowPctWarn?.text, '电量偏低 20%');

  const lowPctCrit = deriveHudAlertBanner({ faults: [], batteryPercent: 9.6, voltageV: 48 });
  assert.equal(lowPctCrit?.severity, 'critical');
  assert.equal(lowPctCrit?.text, '电量偏低 10%');

  // Voltage fallback when batteryPercent is absent (<44V warning, <42.5V critical).
  const lowVoltWarn = deriveHudAlertBanner({ faults: [], voltageV: 43.4 });
  assert.equal(lowVoltWarn?.kind, 'low-battery');
  assert.equal(lowVoltWarn?.severity, 'warning');
  assert.equal(lowVoltWarn?.text, '电量偏低 43.4V');

  const lowVoltCrit = deriveHudAlertBanner({ faults: [], voltageV: 42.1 });
  assert.equal(lowVoltCrit?.severity, 'critical');

  // Nominal telemetry produces no banner.
  assert.equal(deriveHudAlertBanner({
    faults: [],
    joints: [{ id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 48 }],
    voltageV: 52.4,
    batteryPercent: 85,
  }), null);
});

test('standbyScenes locks 4 forest/charcoal/gallery/hangar scenes with real on-disk assets', () => {
  const scenes = loadStandbyScenes();
  assert.deepEqual(
    JSON.parse(JSON.stringify(scenes.STANDBY_SCENES.map(s => [s.id, s.label]))),
    [
      ['forest', '迷雾森林'],
      ['charcoal', '炭灰影棚'],
      ['gallery', '建筑展厅'],
      ['hangar', '星际舱室'],
    ],
  );
  assert.equal(scenes.normalizeStandbyScene('forest'), 'forest');
  assert.equal(scenes.normalizeStandbyScene('charcoal'), 'charcoal');
  assert.equal(scenes.normalizeStandbyScene('gallery'), 'gallery');
  assert.equal(scenes.normalizeStandbyScene('hangar'), 'hangar');
  assert.equal(scenes.normalizeStandbyScene('aurora'), 'gallery');
  assert.equal(scenes.normalizeStandbyScene('dusk'), 'gallery');
  assert.equal(scenes.normalizeStandbyScene('rain'), 'gallery');
  assert.equal(scenes.normalizeStandbyScene(undefined), 'gallery');
  assert.equal(scenes.getStandbySceneSpec('unknown').id, 'gallery');

  assert.equal(scenes.requiredPaths.length, 4);
  for (const rel of scenes.requiredPaths) {
    const abs = resolve(rootDir, 'src/components', rel);
    assert.equal(existsSync(abs), true, `missing standby scene file: ${abs}`);
    assert.ok(statSync(abs).size > 10_000, `standby scene file looks empty/corrupt: ${abs}`);
  }
});

test('gesturePreviewAssets maps all 35 gestures to existing GIF files and Action Studio excludes recovery', () => {
  const { GESTURE_PREVIEW_ASSETS, getGesturePreviewAsset, requiredPaths } = loadGestureAssets();
  const keys = Object.keys(GESTURE_PREVIEW_ASSETS);
  assert.equal(keys.length, 35, 'all 35 MuJoCo-rendered gesture GIFs must be registered');
  assert.equal(requiredPaths.length, 35);

  for (const rel of requiredPaths) {
    assert.match(rel, /^\.\.\/\.\.\/assets\/gestures\/[a-z0-9_]+\.gif$/);
    const abs = resolve(rootDir, 'src/components', rel);
    assert.equal(existsSync(abs), true, `missing gesture GIF: ${abs}`);
    assert.ok(statSync(abs).size > 20_000, `gesture GIF too small: ${abs}`);
  }

  assert.ok(getGesturePreviewAsset('offer_paw'));
  assert.equal(getGesturePreviewAsset('nonexistent_gesture'), undefined);
  assert.equal(getGesturePreviewAsset(null), undefined);

  const { DEFAULT_THUNDER_GESTURES, projectHudGestures } = loadHudModel();
  assert.ok(DEFAULT_THUNDER_GESTURES.length >= 30);
  const projected = projectHudGestures([
    { name: 'offer_paw', label: '握手', durationMs: 2500 },
    { name: 'recovery', label: '摔倒恢复', durationMs: 4000 },
    { name: 'fall_recovery', label: '恢复站立', durationMs: 4000 },
    { name: 'recover', label: '摔倒恢复', durationMs: 4000 },
    { name: 'sit', label: '坐下', durationMs: 2000 },
  ], 'all');
  assert.equal(projected.allItems.some(item => /recover|摔倒恢复/i.test(`${item.name} ${item.label}`)), false, 'recovery must stay on center posture dock, excluded from gesture deck');
  assert.ok(projected.filteredItems.some(item => item.name === 'offer_paw'));

  const { collectHudFaults } = loadHudModel();
  const offlineFaults = collectHudFaults({
    runtimeState: {
      joints: [{ id: '3', label: '左前髋', source: 'device', online: false, errors: [12, 34] }],
    },
  });
  const offlineItem = offlineFaults.find(item => item.id === 'joint-offline-3');
  assert.equal(offlineItem?.title, '左前髋 离线');
  assert.equal(offlineItem?.detail, '检查关节连接');
  assert.doesNotMatch(offlineItem?.detail ?? '', /[()（）]|错误码|ID/);

  // RobStride 8-bit fault mask decodes into structured 4-level faults, OR-merges shared bits
  // across motors into one item, and omits redundant generic critical-fault summary shells.
  // 0x08 (magnetic encoder, fatal) | 0x04 (overtemp, critical) = 12; 0x20 (uncalibrated, fatal) | 0x02 (overcurrent, critical) = 34.
  const criticalFaults = collectHudFaults({
    runtimeState: {
      faultStatus: 'active',
      joints: [
        { id: '3', label: '左前髋', source: 'device', online: true, fault: 'active', errors: [12, 34] },
        { id: '7', label: '右后髋', source: 'device', online: true, fault: 'active', errors: [2] },
      ],
    },
  });
  assert.equal(criticalFaults.some(item => item.id === 'robot-critical-fault'), false);
  const encoderFault = criticalFaults.find(item => item.code === 'motor-encoder');
  assert.equal(encoderFault?.level, 'fatal');
  assert.equal(encoderFault?.clearable, false);
  assert.equal(encoderFault?.title, '磁编码器异常');
  assert.equal(encoderFault?.detail, '左前髋');
  const overcurrentFault = criticalFaults.find(item => item.code === 'motor-overcurrent');
  assert.equal(overcurrentFault?.level, 'critical');
  assert.equal(overcurrentFault?.clearable, true);
  assert.equal(overcurrentFault?.detail, '左前髋、右后髋');
  assert.equal(overcurrentFault?.componentMask, (1 << 3) | (1 << 7));
  assert.doesNotMatch(overcurrentFault?.detail ?? '', /错误码|[()（）]/);

  // Generic summary fallback only appears when faultStatus='active' has no specific motor faults.
  const fallbackFaults = collectHudFaults({
    runtimeState: { faultStatus: 'active', joints: [] },
  });
  assert.equal(fallbackFaults.length, 1);
  assert.equal(fallbackFaults[0].id, 'robot-critical-fault');
  assert.equal(fallbackFaults[0].clearable, true);

  // P2-R2-07: deriveHudAlertBanner key changes on secondary fault replacement, component redistribution, and escalation.
  const deriveHudAlertBanner = loadDeriveHudAlertBanner();
  const ab = deriveHudAlertBanner({
    faults: [
      { id: 'fault-a', code: 'fault-a', level: 'major', severity: 'warning', title: 'A', detail: '', componentMask: 1 },
      { id: 'fault-b', code: 'fault-b', level: 'major', severity: 'warning', title: 'B', detail: '', componentMask: 2 },
    ],
  });
  const ac = deriveHudAlertBanner({
    faults: [
      { id: 'fault-a', code: 'fault-a', level: 'major', severity: 'warning', title: 'A', detail: '', componentMask: 1 },
      { id: 'fault-c', code: 'fault-c', level: 'major', severity: 'warning', title: 'C', detail: '', componentMask: 2 },
    ],
  });
  const abSwapped = deriveHudAlertBanner({
    faults: [
      { id: 'fault-a', code: 'fault-a', level: 'major', severity: 'warning', title: 'A', detail: '', componentMask: 2 },
      { id: 'fault-b', code: 'fault-b', level: 'major', severity: 'warning', title: 'B', detail: '', componentMask: 1 },
    ],
  });
  const abEscalated = deriveHudAlertBanner({
    faults: [
      { id: 'fault-a', code: 'fault-a', level: 'critical', severity: 'critical', title: 'A', detail: '', componentMask: 1 },
      { id: 'fault-b', code: 'fault-b', level: 'major', severity: 'warning', title: 'B', detail: '', componentMask: 2 },
    ],
  });
  assert.notEqual(ab?.key, ac?.key, 'secondary fault replacement must change alert key');
  assert.notEqual(ab?.key, abSwapped?.key, 'component redistribution must change alert key');
  assert.notEqual(ab?.key, abEscalated?.key, 'severity escalation must change alert key');

  // P2-R2-09 & R3-P2-05: Execute real StandbyScene3D in VM to verify 0 -> 0.7 -> 0 inside 33ms cancels
  // the queued trailing timer so stale 0.7 NEVER fires after returning to 0.
  const standbySrc = readFileSync(resolve(rootDir, 'src/components/StandbyScene3D.tsx'), 'utf8');
  const compiledStandby = ts.transpileModule(standbySrc, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const states = [], refs = [], memos = [], effects = [], injected = [];
  const timers = new Map();
  let nextTimerId = 1, nowMs = 1_000, busSub = null;
  let sIdx = 0, rIdx = 0, mIdx = 0, eIdx = 0;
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
    useEffect(fn, deps) {
      const i = eIdx++; const prev = effects[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        prev?.cleanup?.();
        const cleanup = fn();
        effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
      }
    },
  };
  const FakeWebView = () => null;
  const standbyMod = { exports: {} };
  vm.runInNewContext(compiledStandby, {
    module: standbyMod, exports: standbyMod.exports, Date: { now: () => nowMs }, Math, JSON, Number,
    setTimeout(fn, ms) { const id = nextTimerId++; timers.set(id, { fn, at: nowMs + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }) };
      if (name === 'react-native') return {
        Animated: { Value: class { setValue() {} }, View: 'AnimatedView', timing: () => ({ start(cb) { cb?.({ finished: true }); } }) },
        Image: 'Image', Platform: { OS: 'android' }, StyleSheet: { create: v => v, absoluteFill: {}, absoluteFillObject: {} }, View: 'View',
      };
      if (name === 'react-native-webview') return { WebView: FakeWebView };
      if (name === './standbyScenes') return { getStandbySceneAsset: () => ({ uri: 'asset://gallery' }), normalizeStandbyScene: v => v };
      if (name === './standby3d/standbyDriveBus') return {
        getStandbyDriveInput: () => ({ driveX: 0, driveY: 0, turnX: 0 }),
        subscribeStandbyDriveInput: fn => { busSub = fn; return () => { busSub = null; }; },
      };
      throw new Error(`Unexpected StandbyScene3D dep: ${name}`);
    },
  });
  const renderStandby = (props = {}) => {
    sIdx = 0; rIdx = 0; mIdx = 0; eIdx = 0;
    const outer = standbyMod.exports.StandbyScene3D({ scene: 'gallery', paused: false, ...props });
    return typeof outer?.type === 'function' ? outer.type(outer.props) : outer;
  };
  // First render mounts WebView; attach fake injectJavaScript to webViewRef and trigger onMessage(ready).
  const tree1 = renderStandby();
  const findWebView = node => {
    if (!node || typeof node !== 'object') return null;
    if (node.type === FakeWebView) return node;
    const ch = node.props?.children;
    if (Array.isArray(ch)) { for (const c of ch) { const r = findWebView(c); if (r) return r; } }
    else if (ch) return findWebView(ch);
    return null;
  };
  const wv = findWebView(tree1);
  assert.ok(wv);
  wv.props.ref.current = { injectJavaScript: code => injected.push(code) };
  wv.props.onMessage({ nativeEvent: { data: JSON.stringify({ type: 'ready' }) } });
  renderStandby();
  assert.ok(typeof busSub === 'function');
  injected.length = 0;

  // Send 0 at t=1000 -> immediate inject ('0,0,0').
  busSub({ driveX: 0, driveY: 0, turnX: 0 });
  assert.ok(injected.some(c => c.includes('setDriveInput(0,0,0)')));
  injected.length = 0;

  // Send 0.7 at t=1010 (< 33ms) -> queued in trailing timer, NOT injected yet.
  nowMs = 1_010;
  busSub({ driveX: 0, driveY: 0.7, turnX: 0 });
  assert.equal(injected.length, 0);
  assert.equal(timers.size, 1);

  // Return to 0 at t=1015 (same sig as lastDriveRef '0,0,0') -> MUST cancel the queued 0.7 timer!
  nowMs = 1_015;
  busSub({ driveX: 0, driveY: 0, turnX: 0 });
  assert.equal(timers.size, 0, 'R3-P2-05: returning to 0 inside 33ms must cancel pending 0.7 trailing timer');
  nowMs = 1_100;
  for (const [id, t] of [...timers.entries()]) { if (t.at <= nowMs) { timers.delete(id); t.fn(); } }
  assert.equal(injected.some(c => c.includes('0.700')), false, 'R3-P2-05: stale 0.7 vector must NEVER fire after recentering');
  for (const eff of effects) eff?.cleanup?.();
});
