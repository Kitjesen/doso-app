import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const model = { exports: {} };
vm.runInNewContext(compile('../src/features/control/g20InputModel.ts'), { module: model, exports: model.exports });
const source = compile('../src/features/control/useG20Input.ts');

function mount({ startState, onStart, stopEmitsState = false, diagnosticThrows = false, latestObservation, checkFreshnessImpl, options, secureStore = { async getItemAsync() { return null; }, async setItemAsync() {}, async deleteItemAsync() {} } } = {}) {
  let cursor = 0, active = true, at = 0, generation = 0, fresh = true, freshnessMode = null, nextTimerId = 1;
  const slots = [], pending = [], timers = new Set(), timeouts = new Map(), lifecycle = new Set(), events = new Map();
  const starts = [], observations = [], stops = [], diagnostics = [];
  const depsChanged = (a, b) => !a || a.length !== b.length || a.some((value, index) => !Object.is(value, b[index]));
  const react = {
    useRef(value) { const index = cursor++; return slots[index] ??= { current: value }; },
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
    useCallback(fn, deps) { const index = cursor++; if (depsChanged(slots[index]?.deps, deps)) slots[index] = { deps, fn }; return slots[index].fn; },
    useEffect(fn, deps) { const index = cursor++; if (depsChanged(slots[index]?.deps, deps)) pending.push(() => {
      slots[index]?.cleanup?.(); slots[index] = { deps, cleanup: fn() };
    }); },
  };
  const appState = { currentState: 'active', addEventListener(_type, callback) { lifecycle.add(callback); return { remove: () => lifecycle.delete(callback) }; } };
  const native = { available: true, observationAvailable: true, start(requestId) {
      const attempt = { requestId, generation: ++generation };
      starts.push(attempt);
      const override = typeof onStart === 'function' ? onStart(attempt, starts.length) : startState;
      return Promise.resolve({ requestId, generation, status: 'starting', ...override });
    },
    observe(requestId) { observations.push(requestId); starts.push({ requestId, generation: ++generation });
      return Promise.resolve({ requestId, generation, status: 'starting', ...startState }); },
    stop() { stops.push(true);
      if (stopEmitsState) for (const callback of events.get('onState') ?? []) callback({ ...starts.at(-1), status: 'stopped', reason: 'stopped' });
      return Promise.resolve(); },
    latestObservationAvailable: typeof latestObservation === 'function', latestObservation,
    isFresh(gen, seq) { return checkFreshnessImpl ? checkFreshnessImpl(gen, seq) === 'fresh' : fresh; },
    checkFreshness(gen, seq) { return checkFreshnessImpl ? checkFreshnessImpl(gen, seq) : (freshnessMode ?? (fresh ? 'fresh' : 'stale')); },
    captureFence() { return at; },
    subscribe(name, callback) { const listeners = events.get(name) ?? new Set(); events.set(name, listeners); listeners.add(callback); return { remove: () => listeners.delete(callback) }; },
  };
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports, performance: { now: () => at }, console: { info: value => { if (diagnosticThrows) throw Error('logging failure'); diagnostics.push(value); } },
    setInterval(callback) { timers.add(callback); return callback; }, clearInterval(callback) { timers.delete(callback); },
    setTimeout(callback, ms = 0) { const id = nextTimerId++; timeouts.set(id, { due: at + Math.max(0, ms), callback }); return id; },
    clearTimeout(id) { timeouts.delete(id); },
    require(name) { if (name === 'react') return react; if (name === 'react-native') return { AppState: appState };
      if (name === '../../services/g20Input') return { g20Input: native }; if (name === './g20InputModel') return model.exports;
      if (name === 'expo-secure-store' && secureStore) return secureStore;
      throw Error(name); } });
  let result;
  function render() { cursor = 0; result = module.exports.useG20Input(active, options); while (pending.length) pending.shift()(); return result; }
  render();
  return {
    get value() { return result; }, starts, observations, stops, diagnostics,
    render, setFresh(value) { fresh = value; freshnessMode = null; }, setFreshness(mode) { freshnessMode = mode; fresh = mode === 'fresh'; },
    setActive(value) { active = value; render(); },
    background() { appState.currentState = 'background'; for (const callback of lifecycle) callback('background'); render(); },
    foreground() { appState.currentState = 'active'; for (const callback of lifecycle) callback('active'); render(); },
    advance(ms) {
      at += ms;
      for (const [id, entry] of [...timeouts.entries()]) {
        if (entry.due <= at) { timeouts.delete(id); entry.callback(); }
      }
      for (const callback of timers) callback();
      render();
    },
    emitState(value) {
      for (const callback of events.get('onState') ?? []) callback({ ...starts.at(-1), ...value });
      render();
    },
    emit(changes = {}, extra = {}) {
      const channels = Array(16).fill(1500);
      for (const [channel, value] of Object.entries(changes)) channels[Number(channel)] = value;
      const session = starts.at(-1);
      const sample = { ...session, sequence: (this.sequence = (this.sequence ?? 0) + 1), receivedAtMonotonicMs: at, requestStartedAtMonotonicMs: at,
        channels, channelSettings: channels.map((_, channelIndex) => ({ channelIndex, index: channelIndex + 1, mapping: channelIndex + 1,
          min: 1050, middle: 1500, max: 1950, reverse: false })), controlMode: 'USA', configurationReady: true, ...extra };
      for (const callback of events.get('onSample') ?? []) callback(sample);
      render(); return sample;
    },
    unmount() { for (const slot of slots) slot?.cleanup?.(); },
  };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('delayed observation notifications read the current native slot once without granting control', async () => {
  let latest = null;
  const h = mount({ latestObservation: () => latest }), seen = [];
  h.value.subscribe(e => seen.push(e)); h.value.observe(); await tick();
  const raw = { channelSettings: null, controlMode: null, configurationReady: false };
  const queued = h.emit({}, raw);
  assert.equal(h.value.state.sample, null);
  h.advance(40);
  latest = { ...queued, sequence: 9, receivedAtMonotonicMs: 40, requestStartedAtMonotonicMs: 40, channels: Array(16).fill(1600) };
  h.setFresh(false); h.emit({}, raw); h.emit({}, raw);
  assert.equal(h.value.state.sample.sequence, 9);
  assert.equal(h.value.state.sample.requestStartedAtMonotonicMs, 40);
  assert.equal(seen.filter(e => e.sample).length, 1);
  assert.equal(seen.at(-1).frame, null);
  latest = null; h.emit({}, raw); h.advance(151);
  assert.equal(h.value.state.reading, false);
  h.unmount();
});

test('observation watchdog checks the fresh native slot before a delayed event, but never renews an unchanged sample', async () => {
  let latest = null;
  const h = mount({ latestObservation: () => latest }); h.value.observe(); await tick();
  const raw = { channelSettings: null, controlMode: null, configurationReady: false };
  const queued = h.emit({}, raw);
  latest = { ...queued, sequence: 1 }; h.emit({}, raw);
  latest = { ...queued, sequence: 8, receivedAtMonotonicMs: 140, requestStartedAtMonotonicMs: 140 };
  h.advance(160);
  assert.equal(h.value.state.reading, true); assert.equal(h.value.state.sample.sequence, 8);
  h.advance(151); assert.equal(h.value.state.reading, false);
  h.unmount();
});
test('observation shows raw channels but cannot calibrate or produce an authorized frame', async () => {
  const h = mount(); const events = []; h.value.subscribe(event => events.push(event));
  h.value.observe(); await tick();
  assert.equal(h.observations.length, 1);
  for (let i = 0; i < 5; i++) {
    h.advance(20); h.emit({ 0: 1500 + 50 * i }, { channelSettings: null, controlMode: null, configurationReady: false });
    h.value.learnAxis('leftX'); h.render();
    assert.equal(h.value.state.reading, true); assert.equal(h.value.state.calibrated, false);
    assert.equal(h.value.state.calibrating, false); assert.equal(h.value.state.vector, null);
    assert.equal(h.value.state.sample.channels[0], 1500 + 50 * i);
    assert.equal(events.at(-1).frame, null);
  }
  h.background(); assert.equal(h.value.state.sample, null); h.unmount();
});
test('explicit calibration retires observation and waits for a new fully verified configuration', async () => {
  const h = mount(); h.value.observe(); await tick();
  h.emit({}, { channelSettings: null, controlMode: null, configurationReady: false });
  const original = h.value.state.sample;
  h.value.beginCalibration(); h.render(); await tick();
  assert.equal(h.starts.length, 2); assert.equal(h.observations.length, 1);
  assert.equal(h.stops.length, 1); assert.equal(h.value.state.sample, null);
  assert.equal(h.value.state.calibrated, false); assert.equal(h.value.state.calibrating, false);
  h.emit({}, { ...original, sequence: original.sequence + 1 });
  assert.equal(h.value.state.sample, null);
  h.emit(); assert.equal(h.value.state.sample.configurationReady, true);
  assert.equal(h.value.state.calibrating, true); assert.equal(h.value.state.calibrated, false);
  h.unmount();
});
test('an observation run rejects configuration authority injected from another input mode', async () => {
  const h = mount(); h.value.observe(); await tick(); h.emit();
  assert.equal(h.value.state.reading, false); assert.equal(h.value.state.calibrated, false);
  assert.equal(h.value.state.message, '通道观察状态无效，请重新读取');
  assert.equal(h.stops.length, 1); h.unmount();
});
test('observation drops superseded bridge events and accepts the next native-fresh sample without changing its timestamp', async () => {
  const h = mount(), received = []; h.value.subscribe(event => { if (event.sample) received.push(event.sample.sequence); });
  h.value.observe(); await tick();
  const raw = { channelSettings: null, controlMode: null, configurationReady: false };
  h.emit({}, raw); h.advance(40); h.setFresh(false); h.emit({}, raw);
  assert.equal(h.value.state.reading, true); assert.equal(h.value.state.sample.sequence, 1);
  assert.equal(h.stops.length, 0); h.advance(60); h.setFresh(true);
  h.emit({ 2: 1700 }, { ...raw, requestStartedAtMonotonicMs: 70 });
  assert.deepEqual(received, [1, 3]); assert.equal(h.value.state.sample.requestStartedAtMonotonicMs, 70);
  assert.equal(h.value.state.sample.channels[2], 1700); assert.equal(h.value.state.calibrated, false); h.unmount();
});
test('dropping observation events never extends startup or accepted-input deadlines', async () => {
  const raw = { channelSettings: null, controlMode: null, configurationReady: false };
  for (const initialFrame of [false, true]) {
    const h = mount(); h.value.observe(); await tick(); if (initialFrame) h.emit({}, raw);
    h.setFresh(false); h.advance(initialFrame ? 150 : 5199); h.emit({}, raw);
    assert.notEqual(h.value.state.status, 'error'); h.advance(initialFrame ? 1 : 2);
    assert.equal(h.value.state.status, 'error'); assert.equal(h.stops.length, 1);
    assert.equal(h.value.state.message, initialFrame ? 'G20 输入更新中断，请重新读取' : '读取 G20 输入超时'); h.unmount();
  }
});
async function reading() { const h = mount(); h.value.start(); await tick(); h.emit(); return h; }

test('native failure reasons have distinct fixed messages for both start results and state events', async () => {
  const reasons = {
    connect_timeout: '连接 G20 输入服务超时，请重新读取',
    read_timeout: '读取 G20 通道超时，请重新读取',
    read_failed: '读取 G20 输入失败，请重新读取',
    sdk_unavailable: 'G20 输入 SDK 不可用，请检查安装包',
    unsupported_device: '当前设备未被识别为 G20',
    unsupported_abi: '当前设备架构不支持 G20 输入 SDK',
    rc_connect_failed: '无法连接 G20 输入服务，请重新读取',
    disconnected: 'G20 输入连接已断开，请重新读取',
    configuration_unavailable: '无法读取 G20 通道配置，请重新读取',
    configuration_changed: 'G20 通道配置已变化，请重新校验',
    invalid_channels: 'G20 通道数据无效，请重新读取',
    background: 'G20 输入已暂停，请在应用前台重新读取',
    destroyed: 'G20 输入模块已停止，请重新进入控制页',
  };
  assert.equal(new Set(Object.values(reasons)).size, Object.keys(reasons).length);
  for (const via of ['start', 'event']) for (const [reason, expected] of Object.entries(reasons)) {
    const h = mount({ startState: via === 'start' ? { status: 'error', reason } : undefined, stopEmitsState: true });
    h.value.start(); await tick();
    if (via === 'event') h.emitState({ status: 'unavailable', reason });
    h.render();
    assert.equal(h.value.state.status, 'error', `${via}/${reason}`);
    assert.equal(h.value.state.message, expected, `${via}/${reason}`);
    assert.equal(h.value.state.reading, false);
    assert.equal(h.value.state.calibrated, false);
    h.emitState({ status: 'stopped', reason: 'stopped' });
    h.value.stop(); h.render();
    assert.equal(h.value.state.message, expected, 'native and explicit stop cleanup must preserve the first failure');
    assert.equal(h.value.state.status, 'error');
    h.unmount();
  }
});

test('unknown native failure values never expose raw details, and an explicit new read clears the old error', async () => {
  for (const reason of ['secret-password-and-private-path', '__proto__', { secret: 'NEVER_DISPLAY' }, null]) {
    const h = mount({ stopEmitsState: true });
    h.value.start(); await tick(); h.emitState({ status: 'error', reason });
    assert.equal(h.value.state.message, '无法读取 G20 输入，请检查安装包与设备');
    assert.doesNotMatch(JSON.stringify(h.value.state), /secret|NEVER_DISPLAY|__proto__/);
    h.value.start(); h.render();
    assert.equal(h.value.state.status, 'starting');
    assert.equal(h.value.state.message, null);
    await tick(); h.emit();
    assert.equal(h.value.state.reading, true);
    assert.equal(h.value.state.message, null);
    h.unmount();
  }
});
function calibrate(h) {
  h.value.beginCalibration(); h.render();
  for (const [axis, channel, value] of [['leftX', 0, 1950], ['leftY', 1, 1050], ['rightX', 2, 1950], ['rightY', 3, 1050]]) {
    h.emit({ [channel]: value }); h.value.learnAxis(axis); h.render();
  }
  h.emit(); h.value.finishCalibration(); h.render();
}

test('real hook reads raw channels without acquiring a robot and calibrates local axes', async () => {
  const h = await reading(); const frames = []; h.value.subscribe(event => frames.push(event));
  assert.equal(h.value.state.reading, true); assert.equal(h.value.state.calibrated, false);
  calibrate(h);
  assert.equal(h.value.state.calibrated, true); assert.equal(h.value.state.calibrating, false);
  h.emit({ 0: 1950 }); assert.equal(frames.at(-1).frame.vector.leftX, 1);
  assert.equal(h.stops.length, 0); h.unmount();
});
test('queued native events failing native age validation retire the read session', async () => {
  const h = await reading(); calibrate(h); h.setFresh(false); h.emit({ 0: 1950 });
  assert.equal(h.value.state.reading, false); assert.equal(h.value.state.calibrated, false);
  assert.equal(h.value.state.message, 'G20 当前采样已失效，请重新读取');
  assert.equal(h.stops.length, 1);
  h.setFresh(true); h.emit(); assert.equal(h.value.state.reading, false, 'late events cannot revive a failed session'); h.unmount();
});

test('stale startup samples cannot bind generation, consume sequence or publish input before a fresh first frame', async () => {
  const h = mount(); const frames = []; h.value.subscribe(event => frames.push(event));
  h.value.start(); h.render();
  const notifications = frames.length;
  h.setFresh(false); h.emit({ 0: 1950 }, { generation: 7, sequence: 42 });
  await tick(); h.render();
  h.emit({ 0: 1950 }, { sequence: 99 });
  assert.equal(h.value.state.status, 'starting');
  assert.equal(h.value.state.reading, false);
  assert.equal(h.value.state.sample, null);
  assert.equal(h.value.state.calibrated, false);
  assert.equal(h.value.state.vector, null);
  assert.equal(h.value.state.message, null);
  assert.equal(frames.length, notifications, 'dropped startup frames must not notify input consumers');
  assert.equal(h.stops.length, 0);
  h.setFresh(true); h.emit({}, { sequence: 1 });
  assert.equal(h.value.state.reading, true);
  assert.equal(h.value.state.sample.generation, 1);
  assert.equal(h.value.state.sample.sequence, 1);
  assert.equal(h.value.state.calibrated, false, 'a first raw frame grants no calibrated controls');
  assert.equal(frames.at(-1).frame, null);
  h.unmount();
});

test('dropping stale startup frames does not extend the original 5.2-second startup deadline', async () => {
  const h = mount(); h.value.start(); await tick();
  h.advance(5199); h.setFresh(false); h.emit({}, { sequence: 50 });
  assert.equal(h.value.state.status, 'starting');
  assert.equal(h.value.state.sample, null);
  h.advance(2);
  assert.equal(h.value.state.status, 'error');
  assert.equal(h.value.state.message, '读取 G20 输入超时');
  assert.equal(h.stops.length, 1);
  h.setFresh(true); h.emit({}, { sequence: 1 });
  assert.equal(h.value.state.reading, false, 'a frame after the deadline cannot revive the session');
  h.unmount();
});

test('after the first accepted frame the watchdog keeps the 150ms limit and reports a distinct interruption', async () => {
  const h = mount(); h.value.start(); await tick();
  h.setFresh(false); h.emit({}, { sequence: 50 });
  h.advance(1000); h.setFresh(true); h.emit({}, { sequence: 1 });
  assert.equal(h.value.state.reading, true);
  h.advance(150);
  assert.equal(h.value.state.reading, true);
  assert.equal(h.diagnostics.length, 0);
  h.advance(1);
  assert.equal(h.value.state.reading, false);
  assert.equal(h.value.state.message, 'G20 输入更新中断，请重新读取');
  assert.notEqual(h.value.state.message, 'G20 当前采样已失效，请重新读取');
  assert.equal(h.stops.length, 1);
  assert.deepEqual(h.diagnostics.filter(value => value.startsWith('DOSO_G20_WATCHDOG')), ['DOSO_G20_WATCHDOG sequence=1 ageMs=151']);
  assert.equal(h.diagnostics.filter(value => value.startsWith('DOSO_G20_JS_TIMING')).length, 1);
  h.advance(100); assert.equal(h.diagnostics.length, 2);
  h.unmount();
});

test('JS arrival timing is aggregated once without changing original source timestamps', async () => {
  const h = await reading();
  const received = []; h.value.subscribe(event => { if (event.sample) received.push(event.sample); });
  for (let i = 0; i < 4; i++) { h.advance(20); h.emit(); }
  const original = received.at(-1).requestStartedAtMonotonicMs;
  assert.equal(h.value.state.sample.requestStartedAtMonotonicMs, 0, 'UI is throttled without throttling subscribers');
  assert.equal(h.diagnostics.length, 0); h.value.stop(); h.render();
  assert.deepEqual(h.diagnostics, ['DOSO_G20_JS_TIMING samples=5 spanMs=80.00 hz=50.00 maxGapMs=20.00']);
  h.value.stop(); h.unmount(); assert.equal(h.diagnostics.length, 1);
  assert.equal(original, 80);
});
test('JS watchdog, background and leaving the control page discard calibration', async () => {
  for (const action of [h => h.advance(151), h => h.background(), h => h.setActive(false)]) {
    const h = await reading(); calibrate(h); action(h); h.render();
    assert.equal(h.value.state.reading, false); assert.equal(h.value.state.calibrated, false); assert.ok(h.stops.length > 0); h.unmount();
  }
});
test('watchdog still stops input when diagnostics fail', async () => {
  const h = mount({ diagnosticThrows: true }); h.value.start(); await tick(); h.emit();
  h.advance(151);
  assert.equal(h.value.state.reading, false);
  assert.equal(h.value.state.message, 'G20 输入更新中断，请重新读取');
  assert.equal(h.stops.length, 1);
  h.unmount();
});
test('unowned and duplicate samples never update input while configuration changes clear calibration', async () => {
  const h = await reading(); calibrate(h);
  const before = h.value.state.sample.sequence;
  h.emit({ 0: 1950 }, { requestId: 'other' }); assert.equal(h.value.state.sample.sequence, before);
  h.emit({ 0: 1950 }, { sequence: before }); assert.equal(h.value.state.sample.sequence, before);
  h.emit({}, { controlMode: 'JAPAN' }); assert.equal(h.value.state.calibrated, false);
  h.unmount();
});
test('finishing while a learned axis remains held keeps calibration mode active', async () => {
  const h = await reading(); calibrate(h);
  h.value.beginCalibration(); h.render();
  for (const [axis, channel] of [['leftX', 0], ['leftY', 1], ['rightX', 2], ['rightY', 3]]) {
    h.emit({ [channel]: 1950 }); h.value.learnAxis(axis); h.render();
  }
  h.value.finishCalibration(); h.render();
  assert.equal(h.value.state.calibrating, true); assert.match(h.value.state.message, /松开/); h.unmount();
});

test('autoApplyStandardPreset binds clean USA G20 on first neutral sample, warns on button lock, and respects clear + 1-click preset', async () => {
  const restButtons = { 6: 1050, 10: 1050, 12: 1050, 14: 1050, 15: 1050, 5: 1950 };
  const h = mount({ options: { autoApplyStandardPreset: true } });
  h.value.start(); await tick();
  // First sample has STOP button self-locked high -> blocks auto-preset with clear warning.
  h.emit({ ...restButtons, 12: 1950 });
  assert.equal(h.value.state.calibrated, false);
  assert.match(h.value.state.message ?? '', /自锁/);

  // Once button resets to rest, next clean neutral sample auto-applies standard preset cleanly.
  h.emit(restButtons);
  assert.equal(h.value.state.calibrated, true);
  assert.equal(h.value.state.axes.leftY?.channel, 2);
  assert.equal(h.value.state.buttons.stop?.channel, 12);

  // Manual clearCalibration stays cleared instead of fighting the user on the next sample.
  h.value.clearCalibration(); h.render();
  assert.equal(h.value.state.calibrated, false);
  h.emit(restButtons);
  assert.equal(h.value.state.calibrated, false);

  // 1-click applyDefaultPreset restores calibration immediately.
  h.value.applyDefaultPreset(); h.render();
  assert.equal(h.value.state.calibrated, true);
  h.unmount();
});

test('autoStart + idleUiQuiet starts G20 on mount, silences 10Hz root snapshots when panel closed, and still delivers 50Hz subscribers', async () => {
  const restButtons = { 6: 1050, 10: 1050, 12: 1050, 14: 1050, 15: 1050 };
  const h = mount({ options: { autoStart: true, autoApplyStandardPreset: true, idleUiQuiet: true } });
  await tick();
  assert.equal(h.starts.length, 1, 'autoStart must begin reading G20 on mount');
  const delivered = [];
  h.value.subscribe(evt => { if (evt.sample) delivered.push(evt.sample.sequence); });
  h.emit(restButtons);
  assert.equal(h.value.state.calibrated, true);
  const seqAfterBind = h.value.state.sample.sequence;

  // Advance > 200ms with 5 steady 50Hz samples: subscribers get every frame, React UI snapshot stays quiet!
  for (let i = 0; i < 5; i++) {
    h.advance(40);
    h.emit({ ...restButtons, 2: 1700 });
  }
  assert.equal(delivered.length, 6);
  assert.equal(h.value.state.sample.sequence, seqAfterBind, 'idleUiQuiet must skip 10Hz root React snapshot updates');

  // Opening calibration UI enables live UI sync immediately.
  h.value.setLiveUiSync(true); h.render();
  assert.ok(h.value.state.sample.sequence > seqAfterBind);

  // P0-04: A single superseded frame drops cleanly without killing the session, and subsequent STOP still delivers.
  const stopEvents = [];
  h.value.subscribe(evt => { if (evt.frame?.pressed?.includes('stop')) stopEvents.push(evt.sample.sequence); });
  h.advance(20);
  h.setFreshness('superseded');
  h.emit({ ...restButtons, 2: 1800 });
  assert.equal(h.value.state.reading, true);
  assert.equal(h.value.state.status, 'reading');
  assert.equal(h.stops.length, 0);
  h.advance(20);
  h.setFreshness('fresh');
  h.emit({ ...restButtons, 12: 1950 });
  assert.equal(stopEvents.length, 1);
  h.unmount();
});

test('superseded frame carrying physical STOP press is preserved as stop-only without extending stall watchdog', async () => {
  const restButtons = { 6: 1050, 10: 1050, 12: 1050, 14: 1050, 15: 1050 };
  const h = mount({ options: { autoStart: true, autoApplyStandardPreset: true, idleUiQuiet: true } });
  await tick();
  h.emit(restButtons);
  assert.equal(h.value.state.calibrated, true);
  const events = [];
  h.value.subscribe(evt => events.push(evt));

  h.advance(100);
  h.setFreshness('superseded');
  // Frame with BOTH STOP pressed (CH13/idx 12 = 1950) and stick pushed (CH3/idx 2 = 1950)
  h.emit({ ...restButtons, 12: 1950, 2: 1950 });
  const stopEvt = events.at(-1);
  assert.equal(stopEvt?.supersededStop, true, 'superseded STOP must be tagged as supersededStop');
  assert.deepEqual([...(stopEvt?.frame?.pressed ?? [])], ['stop']);
  assert.deepEqual({ ...stopEvt?.frame?.vector }, { leftX: 0, leftY: 0, rightX: 0, rightY: 0 }, 'superseded STOP must zero all motion');

  // Watchdog must NOT have been extended by the superseded frame (100 + 51 = 151ms > 150ms).
  h.advance(51);
  assert.equal(h.value.state.status, 'error');
  assert.equal(h.value.state.message, 'G20 输入更新中断，请重新读取');
  h.unmount();
});

test('native onState(stopped, background) arriving before RN AppState pauses cleanly and resumes on foreground', async () => {
  const h = mount({ options: { autoStart: true, autoApplyStandardPreset: true } });
  await tick();
  h.emit({ 6: 1050, 10: 1050, 12: 1050, 14: 1050, 15: 1050 });
  assert.equal(h.starts.length, 1);
  assert.equal(h.value.state.reading, true);

  // Native Activity pauses BEFORE RN AppState fires background.
  h.emitState({ status: 'stopped', reason: 'background' });
  assert.equal(h.value.state.status, 'stopped', 'native background pause must enter stopped, not permanent error');
  assert.equal(h.value.state.reading, false);

  h.background();
  h.foreground();
  await tick();
  assert.equal(h.starts.length, 2, 'returning to foreground must auto-restart G20 reading');
  h.unmount();
});

test('SecureStore read failure or import failure blocks autoApplyStandardPreset from clobbering stored user calibration', async () => {
  let writes = 0;
  const failingStore = {
    async getItemAsync() { throw new Error('keystore_transient_error'); },
    async setItemAsync() { writes += 1; },
    async deleteItemAsync() {},
  };
  const h = mount({ options: { autoStart: true, autoApplyStandardPreset: true }, secureStore: failingStore });
  await tick();
  await tick();
  h.emit({ 6: 1050, 10: 1050, 12: 1050, 14: 1050, 15: 1050 });
  assert.equal(h.value.state.calibrated, false, 'SecureStore read error must not auto-apply standard preset');
  assert.equal(writes, 0, 'SecureStore read error must never overwrite user calibration in storage');
  h.unmount();

  // R3-P1-08: Missing/failing expo-secure-store module import must ALSO fail closed (status='error').
  const missingModule = mount({ options: { autoStart: true, autoApplyStandardPreset: true }, secureStore: null });
  await tick();
  await tick();
  missingModule.emit({ 6: 1050, 10: 1050, 12: 1050, 14: 1050, 15: 1050 });
  assert.equal(missingModule.value.state.calibrated, false, 'SecureStore import failure must block autoApplyStandardPreset');
  missingModule.unmount();
});

test('R3-P0-01/R3-P0-02/R3-P1-09/R3-P1-10: superseded STOP release re-arms retry, unreachable persisted STOP rejected, 4110ms startup succeeds, and pre-start background pauses cleanly', async () => {
  // 1. R3-P0-01: Press (seq 3, fresh) -> Release (seq 4, superseded) -> Press (seq 5, superseded) MUST fire STOP twice!
  const restButtons = { 6: 1050, 10: 1050, 12: 1050, 14: 1050, 15: 1050 };
  const h = mount({ options: { autoStart: true, autoApplyStandardPreset: true } });
  await tick();
  const gate = new model.exports.G20IntentGate();
  gate.setEnabled(true, () => 0);
  const firedStops = [];
  h.value.subscribe(({ sample, frame, supersededStop }) => {
    if (!sample || !frame) return;
    const f = h.value.checkFreshness(sample.generation, sample.sequence);
    const stopOk = f === 'fresh' || f === 'superseded' || supersededStop === true;
    const res = gate.accept(sample, frame, stopOk);
    if (res.action === 'stop') firedStops.push(sample.sequence);
  });
  h.advance(10);
  h.emit(restButtons); // seq 1 (binds preset)
  h.advance(20);
  h.emit({ ...restButtons, 12: 1950 }); // seq 2: STOP pressed (fresh)
  assert.deepEqual(firedStops, [2]);
  h.advance(20);
  h.setFreshness('superseded');
  h.emit({ ...restButtons, 12: 1050 }); // seq 3: STOP released on superseded frame -> MUST clear gate.previous!
  h.advance(20);
  h.emit({ ...restButtons, 12: 1950 }); // seq 4: STOP pressed again on superseded frame -> MUST fire 2nd STOP!
  assert.deepEqual(firedStops, [2, 4], 'superseded STOP release edge must re-arm retry STOP press');
  h.unmount();

  // 2. R3-P0-02: Persisted calibration with unreachable STOP (pressed=3000 > channel max=1950) cannot rebind or auto-control.
  const baseSample = {
    requestId: 'g20-seed', generation: 1, sequence: 1, receivedAtMonotonicMs: 0, requestStartedAtMonotonicMs: 0,
    channels: Array.from({ length: 16 }, (_, idx) => ([6, 10, 12, 14, 15].includes(idx) ? 1050 : 1500)),
    channelSettings: Array.from({ length: 16 }, (_, channelIndex) => ({
      channelIndex, index: channelIndex + 1, mapping: channelIndex + 1, min: 1050, middle: 1500, max: 1950, reverse: false,
    })),
    controlMode: 'USA', configurationReady: true,
  };
  const validCal = model.exports.createStandardG20Calibration(baseSample);
  const unreachableStopCal = {
    configuration: validCal.configuration,
    baseline: validCal.baseline,
    axes: validCal.axes,
    buttons: { ...validCal.buttons, stop: { channel: 12, rest: 1050, pressed: 3000, tolerance: 72 } },
  };
  const persistedStore = {
    async getItemAsync() { return JSON.stringify(unreachableStopCal); },
    async setItemAsync() {},
    async deleteItemAsync() {},
  };
  const h2 = mount({ options: { autoStart: true, autoApplyStandardPreset: true }, secureStore: persistedStore });
  await tick();
  await tick();
  h2.emit(restButtons);
  assert.equal(h2.value.state.calibrated, false, 'persisted calibration with unreachable STOP=3000 must NOT rebind');
  assert.equal(h2.value.state.autoControllable, false);
  h2.unmount();

  // 3. R3-P1-09: 4110ms full 5-GET serial startup succeeds within G20_STARTUP_TIMEOUT_MS (5200ms).
  const h3 = mount();
  h3.value.start();
  await tick();
  h3.advance(4110);
  assert.equal(h3.value.state.status, 'starting', '4110ms serial startup must not prematurely time out');
  h3.emit(restButtons);
  assert.equal(h3.value.state.reading, true);
  h3.unmount();

  // 4. R3-P1-10: start(requestId) returning stopped/background with generation=0 pauses cleanly (not permanent error) and resumes on foreground.
  const h4 = mount({
    options: { autoStart: true },
    startState: { generation: 0, status: 'stopped', reason: 'background' },
  });
  await tick();
  h4.render();
  assert.equal(h4.value.state.status, 'stopped', 'backgrounded start() must pause cleanly instead of failing with session mismatch');
  assert.equal(h4.value.state.backgroundPaused, true);
  h4.background();
  h4.foreground();
  await tick();
  assert.equal(h4.starts.length, 2, 'foreground after backgrounded start() must automatically retry reading');
  h4.unmount();
});

test('R4-P0-04 / R4-P0-05 / R4-P1-10: second-check superseded frames expire 150ms watchdog, fractional unreachable STOP rejected, and reverse foreground race recovers cleanly', async () => {
  const restButtons = { 6: 1050, 10: 1050, 12: 1050, 14: 1050, 15: 1050 };

  // 1. R4-P0-04 ①: Sample passes hook's 1st checkFreshness as 'fresh', then native supersedes before
  // ControlScreen's 2nd check -> observedAt MUST NOT renew, so 150ms watchdog fires error!
  let checkCallsForSeq = new Map();
  let simulateSecondCheckSuperseded = false;
  const h1 = mount({
    options: { autoStart: true, autoApplyStandardPreset: true },
    checkFreshnessImpl(_gen, seq) {
      if (!simulateSecondCheckSuperseded) return 'fresh';
      const n = (checkCallsForSeq.get(seq) ?? 0) + 1;
      checkCallsForSeq.set(seq, n);
      return n === 1 ? 'fresh' : 'superseded';
    },
  });
  await tick();
  h1.advance(10);
  h1.emit(restButtons); // initial valid reading sample sets observedAt = 10
  assert.equal(h1.value.state.reading, true);
  simulateSecondCheckSuperseded = true;
  h1.advance(100);
  h1.emit(restButtons); // 1st check 'fresh', 2nd check 'superseded' -> observedAt stays 10
  assert.equal(h1.value.state.status, 'reading');
  h1.advance(60); // at = 170 -> age = 160ms > 150ms!
  assert.equal(h1.value.state.status, 'error', 'R4-P0-04: second-check superseded frames must NOT renew 150ms watchdog');
  assert.ok(h1.diagnostics.some(d => d.includes('DOSO_G20_WATCHDOG')), 'watchdog diagnostic must fire');
  h1.unmount();

  // 2. R4-P0-05: Fractional unreachable persisted STOP (pressed=1949.5, tolerance=0.1 -> 0 integer hits) rejected!
  const seedSample = {
    requestId: 'g20-seed', generation: 1, sequence: 1, receivedAtMonotonicMs: 0, requestStartedAtMonotonicMs: 0,
    channels: Array.from({ length: 16 }, (_, idx) => ([6, 10, 12, 14, 15].includes(idx) ? 1050 : 1500)),
    channelSettings: Array.from({ length: 16 }, (_, channelIndex) => ({
      channelIndex, index: channelIndex + 1, mapping: channelIndex + 1, min: 1050, middle: 1500, max: 1950, reverse: false,
    })),
    controlMode: 'USA', configurationReady: true,
  };
  const validCal = model.exports.createStandardG20Calibration(seedSample);
  const fractionalStopCal = {
    configuration: validCal.configuration,
    baseline: validCal.baseline,
    axes: validCal.axes,
    buttons: { ...validCal.buttons, stop: { channel: 12, rest: 1050, pressed: 1949.5, tolerance: 0.1 } },
  };
  const h2 = mount({
    options: { autoStart: true, autoApplyStandardPreset: true },
    secureStore: {
      async getItemAsync() { return JSON.stringify(fractionalStopCal); },
      async setItemAsync() {},
      async deleteItemAsync() {},
    },
  });
  await tick();
  await tick();
  h2.emit(restButtons);
  assert.equal(h2.value.state.calibrated, false, 'R4-P0-05: fractional unreachable STOP (1949.5 ± 0.1) must NOT rebind');
  assert.equal(h2.value.state.autoControllable, false);
  h2.unmount();

  // 3. R4-P1-10: Reverse foreground race — RN AppState is already 'active', native rejects attempt #1
  // with stopped/background, then succeeds via bounded retry (and also via native foreground event),
  // while respecting explicit user stop().
  let nativeForegroundReady = false;
  const h3 = mount({
    options: { autoStart: true },
    onStart(_attempt, count) {
      if (!nativeForegroundReady && count === 1) {
        return { generation: 0, status: 'stopped', reason: 'background' };
      }
      return { status: 'starting' };
    },
  });
  await tick();
  h3.render();
  assert.equal(h3.starts.length, 1);
  assert.equal(h3.value.state.backgroundPaused, true);
  nativeForegroundReady = true;
  h3.advance(200); // bounded foreground retry fires at 150ms
  await tick();
  assert.equal(h3.starts.length, 2, 'R4-P1-10: reverse foreground race must auto-retry once native settles');
  h3.emit(restButtons);
  assert.equal(h3.value.state.reading, true);
  h3.unmount();

  // Also test native onState({ status: 'foreground' }) immediate recovery!
  let allowStart = false;
  const h4 = mount({
    options: { autoStart: true },
    onStart() {
      return allowStart ? { status: 'starting' } : { generation: 0, status: 'stopped', reason: 'background' };
    },
  });
  await tick();
  h4.render();
  assert.equal(h4.starts.length, 1);
  allowStart = true;
  h4.emitState({ status: 'foreground', reason: 'foreground' });
  await tick();
  assert.equal(h4.starts.length, 2, 'R4-P1-10: native foreground event must immediately restart paused session');
  h4.value.stop(); // explicit user stop suppresses future auto-retries
  h4.advance(2000);
  assert.equal(h4.starts.length, 2, 'explicit user stop must stay suppressed');
  h4.unmount();
});
