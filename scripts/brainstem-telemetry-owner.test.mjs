import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as modes from '../src/features/control/robotModeCapabilities.ts';

const endpoint = { host: 'robot.example.test', port: 13145, clientIdentityAlias: 'selected-identity' };
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
function mount(initial = {}) {
  const slots = [], effects = [], timers = new Map(), listeners = new Set(), calls = [];
  let cursor = 0, timerId = 0, now = Date.parse('2026-10-25T10:00:00Z'), value, unmounted = false, lateUpdates = 0;
  let props = { ownerKey: 'account-a', endpoint, active: true, ...initial };
  const react = {
    useRef(initial) { const i = cursor++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], next => { if (unmounted) lateUpdates++; slots[i] = typeof next === 'function' ? next(slots[i]) : next; }]; },
    useEffect(run, deps) { const i = cursor++, old = slots[i];
      if (!old || deps.some((entry, index) => entry !== old.deps[index])) effects.push(() => { old?.cleanup?.(); slots[i] = { deps, run, cleanup: run() }; }); },
  };
  class Clock extends Date { static now() { return now; } }
  const appState = { currentState: 'active', addEventListener(_name, listener) { listeners.add(listener); return { remove: () => listeners.delete(listener) }; } };
  const observation = () => ({ source: 'brainstem.grpc.direct', transport: 'grpc-tls', observedAt: new Clock(now).toISOString(),
    motionAuthorized: false, cloudBindingVerified: false, status: { fsmKind: 'standing', transition: 'none', motorOutputEnabled: true,
      owner: 'none', criticalMotorFault: false, grpcLeaseActive: false, readyForWalk: false } });
  const readers = {
    status: async () => observation(),
    profile: async () => ({ profile: { current: 'flat', available: ['flat'], descriptions: [], currentDescription: '' } }),
    voltage: async () => ({ voltage: { values: [24.5, 24.7] } }),
    motors: async () => ({ motors: [{ id: 0, online: true, statusCode: 2, temperatureC: 42, voltageV: 0,
      positionRad: .1, velocityRps: .2, torqueNm: 1, errors: [] }] }),
  };
  const services = Object.fromEntries(['status', 'profile', 'voltage', 'motors'].map(kind => [
    { status: 'readBrainstemGrpcStatus', profile: 'readBrainstemGrpcProfile', voltage: 'readBrainstemGrpcVoltage', motors: 'readBrainstemGrpcMotorStatus' }[kind],
    options => { calls.push({ kind, ...options }); return Promise.resolve().then(() => readers[kind](options)); },
  ]));
  function load(path) {
    const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const module = { exports: {} };
    vm.runInNewContext(code, { module, exports: module.exports, Date: Clock, AbortController,
      setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, due: now + delay }); return id; },
      clearTimeout: id => timers.delete(id),
      setInterval(callback, delay) { const id = ++timerId; timers.set(id, { callback, due: now + delay, interval: delay }); return id; },
      clearInterval: id => timers.delete(id),
      require(name) {
        if (name === '../features/control/robotModeCapabilities.ts') return modes;
        if (name === 'react') return react;
        if (name === 'react-native') return { AppState: appState };
        if (name === '../../services/brainstemGrpc') return services;
        if (name === '../../services/directRobotConnection') return load('../src/services/directRobotConnection.ts');
        throw Error('Unexpected dependency ' + name);
      },
    });
    return module.exports;
  }
  const hook = load('../src/features/control/useBrainstemTelemetry.ts').useBrainstemTelemetry;
  function render(next = {}) { props = { ...props, ...next }; cursor = 0; value = hook(props); while (effects.length) effects.shift()(); return value; }
  async function settle() { for (let i = 0; i < 40; i++) await Promise.resolve(); return render(); }
  render();
  return { render, settle, calls, readers, observation, get value() { return value; }, get now() { return now; }, get lateUpdates() { return lateUpdates; },
    jump(ms) { now += ms; return render(); },
    jumpWithoutRender(ms) { now += ms; },
    fireTimersWithoutRender(ms = 0) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.due <= now) {
          if (timer.interval) timer.due = now + timer.interval; else timers.delete(id);
          timer.callback();
        }
      }
    },
    advance(ms) { now += ms; for (const [id, timer] of [...timers]) if (timer.due <= now) {
      if (timer.interval) timer.due = now + timer.interval; else timers.delete(id); timer.callback();
    } return render(); },
    lifecycle(state) { appState.currentState = state; for (const listener of listeners) listener(state); return render(); },
    restartEffects() { for (const slot of slots) slot?.cleanup?.(); for (const slot of slots) if (slot?.run) slot.cleanup = slot.run(); },
    unmount() { unmounted = true; for (const slot of slots) slot?.cleanup?.(); },
  };
}

test('selected identity reads four unary methods in order and projects only actual telemetry', async () => {
  const host = mount(); await host.settle();
  assert.deepEqual(host.calls.map(call => call.kind), ['status', 'profile', 'voltage', 'motors']);
  assert.ok(host.calls.every(call => call.endpoint.clientIdentityAlias === endpoint.clientIdentityAlias));
  assert.equal(new Set(host.calls.map(call => call.requestId)).size, 4);
  assert.ok(host.calls.every(call => /^[A-Za-z0-9_-]{1,80}$/.test(call.requestId)));
  const runtime = host.value.presentation.runtimeState;
  assert.equal(runtime.battery.voltageV, 24.5); assert.equal(runtime.battery.percent, null);
  assert.equal(runtime.joints[0].voltageV, 24.5); assert.equal(runtime.controlAuthority, 'not-held');
  assert.equal(runtime.speed, undefined); assert.equal(runtime.signal, undefined);
  assert.ok(!JSON.stringify(host.value.snapshot).includes(endpoint.clientIdentityAlias));
  host.unmount();
});

test('polling and explicit refresh cannot overlap a pending unary read', async () => {
  const host = mount(), pending = deferred(); host.readers.status = () => pending.promise;
  await host.settle(); host.advance(5000); host.value.refresh(); host.value.refresh();
  assert.equal(host.calls.length, 1);
  pending.resolve(host.observation()); await host.settle();
  assert.equal(host.calls.length, 4); host.advance(5000); await host.settle();
  assert.equal(host.calls.length, 8); host.unmount();
});

test('optional failures clear old corresponding fields and never expose raw errors', async () => {
  const host = mount(); await host.settle();
  for (const kind of ['profile', 'voltage', 'motors']) host.readers[kind] = async () => { throw Error('private upstream detail'); };
  await host.value.refresh(); await host.settle();
  assert.equal(host.value.snapshot.observation.voltage, undefined);
  assert.equal(host.value.presentation.runtimeState.battery, undefined);
  assert.equal(host.value.presentation.runtimeState.joints, undefined);
  assert.equal(host.value.presentation.runtimeState.currentPolicy, null);
  assert.ok(host.value.error); assert.ok(!host.value.error.includes('private upstream'));
  host.unmount();
});

test('status failure clears the whole previous observation and stops that cycle', async () => {
  const host = mount(); await host.settle(); const count = host.calls.length;
  host.readers.status = async () => { throw Error('private status detail'); };
  await host.value.refresh(); await host.settle();
  assert.equal(host.value.snapshot, null); assert.equal(host.value.presentation, null);
  assert.equal(host.calls.length, count + 1); assert.ok(host.value.error); host.unmount();
});

test('owner, host, port, alias and active changes retire late A-B-A responses', async () => {
  for (const change of [{ ownerKey: 'account-b' }, { endpoint: { ...endpoint, host: 'other.test' } },
    { endpoint: { ...endpoint, port: 13146 } }, { endpoint: { ...endpoint, clientIdentityAlias: 'other' } }, { endpoint: { ...endpoint, transport: 'lan-dev' } }, { active: false }]) {
    const host = mount(), pending = deferred(); host.readers.status = () => pending.promise; await host.settle();
    const old = host.calls[0]; host.render(change); host.render({ ownerKey: 'account-a', endpoint, active: true });
    assert.equal(old.signal.aborted, true); assert.equal(host.value.snapshot, null);
    host.readers.status = async () => { throw Error('replacement has no data'); };
    pending.resolve(host.observation()); await host.settle();
    assert.equal(host.calls.filter(call => call.kind === 'voltage').length, 0, 'retired reads must not continue to optional telemetry');
    host.unmount();
  }
});

test('equivalent endpoint objects do not restart selected telemetry', async () => {
  const host = mount(); await host.settle(); host.render({ endpoint: { ...endpoint } }); await host.settle();
  assert.equal(host.calls.length, 4); assert.ok(host.value.snapshot); host.unmount();
});

test('a cancelled Strict Mode effect cannot publish a failure into its restarted owner', async () => {
  const host = mount(), first = deferred(), second = deferred(); host.readers.status = () => first.promise;
  await host.settle(); host.readers.status = () => second.promise; host.restartEffects();
  first.reject(Error('cancelled old request')); await host.settle();
  assert.equal(host.value.error, null); assert.equal(host.value.refreshing, true);
  second.resolve(host.observation()); await host.settle(); assert.ok(host.value.snapshot); host.unmount();
});

test('background cancels pending work and clears telemetry; foreground creates a new read', async () => {
  const host = mount(); await host.settle(); const pending = deferred(); host.readers.status = () => pending.promise;
  host.value.refresh(); const call = host.calls.at(-1); host.lifecycle('background');
  assert.equal(call.signal.aborted, true); assert.equal(host.value.snapshot, null);
  const count = host.calls.length; host.advance(10000); await host.settle(); assert.equal(host.calls.length, count);
  host.readers.status = async () => host.observation(); host.lifecycle('active'); await host.settle(); assert.ok(host.value.snapshot);
  pending.resolve(host.observation()); await host.settle(); host.unmount();
});

test('the earliest status time expires telemetry even while a replacement read is pending', async () => {
  const host = mount(); await host.settle(); const pending = deferred(); host.readers.status = () => pending.promise;
  const previous = host.value.snapshot;
  host.advance(5000); await host.settle();
  assert.equal(host.value.snapshot, previous, 'same-owner fresh data remains visible while polling');
  assert.equal(host.value.refreshing, true);
  host.advance(10000); await host.settle();
  assert.equal(host.value.snapshot, null); assert.equal(host.value.presentation, null);
  pending.resolve({ ...host.observation(), observedAt: new Date(host.now - 15000).toISOString() }); await host.settle();
  assert.equal(host.value.snapshot, null); host.unmount();
});

test('later diagnostics do not renew the oldest status timestamp', async () => {
  const host = mount(), pending = deferred(); host.readers.voltage = () => pending.promise;
  await host.settle(); const firstObservedAt = host.observation().observedAt;
  host.advance(14000); pending.resolve({ voltage: { values: [24.2] } }); await host.settle();
  assert.equal(host.value.snapshot.observation.observedAt, firstObservedAt);
  assert.equal(host.value.presentation.runtimeState.battery.voltageV, 24.2);
  host.advance(1000); await host.settle(); assert.equal(host.value.snapshot, null);
  host.unmount();
});

test('an earlier diagnostic clock also shortens the combined snapshot lifetime', async () => {
  const host = mount();
  const earlier = new Date(host.now - 1000).toISOString();
  host.readers.profile = async () => ({ observedAt: earlier, profile: { current: '', available: [], descriptions: [], currentDescription: '' } });
  await host.settle(); assert.equal(host.value.snapshot.observation.observedAt, earlier);
  host.unmount();
});

test('unselected or inactive targets perform no reads, and unmount ignores late results', async () => {
  const host = mount(), pending = deferred(); host.readers.status = () => pending.promise; await host.settle();
  const call = host.calls[0]; host.unmount(); assert.equal(call.signal.aborted, true);
  pending.resolve(host.observation()); await host.settle(); assert.equal(host.lateUpdates, 0);
  for (const next of [{ ownerKey: null }, { endpoint: null }, { active: false }]) {
    const other = mount(next); await other.settle();
    other.advance(10000); await other.settle(); assert.equal(other.calls.length, 0); assert.equal(other.value.snapshot, null); other.unmount();
  }
});

test('R6-P0-01 / R6-P0-04 / R6-P1-02: sessionKey swap invalidates telemetry, onMotorSnapshot fires synchronously before React commit, and startSeq/own observedAt distinguish pre-dispatch motor reads', async () => {
  const motorEvents = [];
  const motorPending = deferred();
  const host = mount({
    sessionKey: 'epoch1|conn1',
    onMotorSnapshot: (event) => { motorEvents.push(event); },
  });
  host.readers.motors = () => motorPending.promise;
  // Let status/profile/voltage resolve so GetMotorStatus #1 is in flight BEFORE dispatch!
  for (let i = 0; i < 20; i++) await Promise.resolve();
  const liveBeforeMotorDone = host.value.getLiveMotorTelemetryState();
  assert.equal(liveBeforeMotorDone.startSeq, 1, 'R6-P1-02: startSeq must increment right when GetMotorStatus starts');
  assert.equal(liveBeforeMotorDone.commitSeq, 0);

  // Resolve GetMotorStatus #1 with its own timestamp & fatal error WITHOUT calling host.render()!
  const ownMotorTime = new Date(host.now + 777).toISOString();
  motorPending.resolve({
    observedAt: ownMotorTime,
    motors: [{ id: 1, online: true, statusCode: 1, temperatureC: 45, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [0x08] }],
  });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  // Synchronous safety callback ALREADY saw the fatal motor BEFORE React re-rendered!
  const lastEvent = motorEvents.at(-1);
  assert.ok(lastEvent && lastEvent.joints && lastEvent.joints.length === 1, 'R6-P0-01: onMotorSnapshot must fire synchronously before React commit');
  assert.deepEqual(lastEvent.joints[0].errors, [0x08]);
  assert.equal(lastEvent.motorReadStartSeq, 1);
  assert.equal(lastEvent.motorReadCommitSeq, 1);
  assert.equal(lastEvent.motorObservedAt, ownMotorTime, 'R6-P1-02: motorObservedAt must preserve GetMotorStatus own timestamp');

  // Now commit render and verify presentation carries motorTelemetryStartSeq + motorObservedAt
  host.render();
  assert.equal(host.value.presentation.runtimeState.motorTelemetryStartSeq, 1);
  assert.equal(host.value.presentation.runtimeState.motorTelemetrySeq, 1);
  assert.equal(host.value.presentation.runtimeState.motorTelemetryObservedAt, ownMotorTime);

  // Switching sessionKey on the SAME endpoint immediately clears telemetry and notifies onMotorSnapshot(undefined)!
  host.readers.status = () => deferred().promise;
  host.render({ sessionKey: 'epoch1|conn2' });
  assert.equal(host.value.snapshot, null, 'R6-P0-04: sessionKey change on same endpoint must clear previous connection telemetry immediately');
  assert.equal(host.value.presentation, null);
  assert.equal(motorEvents.at(-1).sessionKey, 'epoch1|conn2');
  assert.equal(motorEvents.at(-1).joints, undefined);
  assert.equal(host.value.getLiveMotorTelemetryState().joints, undefined);
  host.unmount();
});

test('R7-P0-01 / R7-P0-02: mixed motor ID >= 32 preserves peer fatal fault synchronously, and expired/backward healthy motor frames cannot unlock JointFaultLatch', async () => {
  const { JointFaultLatch } = await import('../src/features/control/robotFaultDictionary.ts');
  const latch = new JointFaultLatch();
  latch.syncSession(true, { baseKey: 'robot.example.test:13145|1', deviceIdentity: 'robot-a', isAliasOrEmpty: false });
  const events = [];
  const host = mount({
    sessionKey: 'epoch1|conn1',
    onMotorSnapshot: (event) => {
      events.push(event);
      latch.observe(event.joints, event.motorEventSeq > 0 ? event.motorEventSeq : undefined, {
        observedAtMs: event.motorObservedAtMs,
        allowHealthyClear: event.motorFresh,
        allowCurrentOnline: event.motorFresh,
      });
    },
  });

  // 1. R7-P0-01: Motor id=1 (0x08 fatal) + id=32 (0x01) in the same GetMotorStatus response!
  host.readers.motors = async () => ({
    observedAt: new Date(host.now).toISOString(),
    motors: [
      { id: 1, online: true, statusCode: 1, temperatureC: 45, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [0x08] },
      { id: 32, online: true, statusCode: 1, temperatureC: 42, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [0x01] },
    ],
  });
  await host.settle();
  assert.equal(events.at(-1).joints.length, 2, 'R7-P0-01: mixed frame with id=32 must project both J1 and J32');
  assert.equal(latch.snapshot().hasFatal, true, 'R7-P0-01: J1 0x08 fatal must latch even alongside id=32');
  assert.equal(latch.snapshot().hasNonClearable, true);

  // 2. R7-P0-02 (a): Expired (-2min) healthy J1 motor response fires onMotorSnapshot with motorFresh=false -> MUST NOT unlock latch!
  host.advance(5000);
  host.readers.motors = async () => ({
    observedAt: new Date(host.now - 120_000).toISOString(),
    motors: [
      { id: 1, online: true, statusCode: 0, temperatureC: 40, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [] },
      { id: 32, online: true, statusCode: 0, temperatureC: 40, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [] },
    ],
  });
  await host.value.refresh();
  await host.settle();
  assert.equal(latch.snapshot().hasFatal, true, 'R7-P0-02: expired -2min healthy frame must NOT unlock fatal latch');

  // 3. R7-P0-02 (b): Fresh-window backward-timestamp (-7s, before initial t0!) healthy frame -> MUST NOT unlock latch!
  const backwardTime = new Date(host.now - 7_000).toISOString();
  host.readers.motors = async () => ({
    observedAt: backwardTime,
    motors: [
      { id: 1, online: true, statusCode: 0, temperatureC: 40, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [] },
      { id: 32, online: true, statusCode: 0, temperatureC: 40, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [] },
    ],
  });
  await host.value.refresh();
  await host.settle();
  assert.equal(latch.snapshot().hasFatal, true, 'R7-P0-02: backward-timestamp healthy frame must NOT unlock fatal latch');

  // 4. Genuine fresh monotonic healthy frame unlocks cleanly!
  host.readers.motors = async () => ({
    observedAt: new Date(host.now).toISOString(),
    motors: [
      { id: 1, online: true, statusCode: 0, temperatureC: 40, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [] },
      { id: 32, online: true, statusCode: 0, temperatureC: 40, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [] },
    ],
  });
  await host.value.refresh();
  await host.settle();
  assert.equal(latch.snapshot().hasFatal, false, 'R7-P0-02: genuine fresh monotonic healthy frame unlocks latch');
  assert.equal(latch.snapshot().hasCurrentOnlineDeviceMotorTelemetry, true);
  host.unmount();
});

test('R8-P0-01 / R8-P0-02: future/null/invalid/missing motor observedAt stays rejected across sync callback AND App render path, and malformed peer frames (-2147483648, duplicate healthy, 301C) still latch fatal via real projectedMotorStatus', async () => {
  const { JointFaultLatch } = await import('../src/features/control/robotFaultDictionary.ts');

  // 1. R8-P0-01: Future (+2s), null, invalid string, and omitted motor observedAt MUST keep motorAccepted=false
  //    AND keep JointFaultLatch locked across BOTH onMotorSnapshot AND App.tsx's render-time observe path!
  {
    const latch = new JointFaultLatch();
    latch.syncSession(true, { baseKey: 'robot.example.test:13145|1', deviceIdentity: 'robot-a', isAliasOrEmpty: false });
    const events = [];
    const host = mount({
      sessionKey: 'epoch1|conn1',
      onMotorSnapshot: (event) => {
        events.push(event);
        latch.observe(event.joints, event.motorEventSeq > 0 ? event.motorEventSeq : undefined, {
          observedAtMs: event.motorObservedAtMs,
          allowHealthyClear: event.motorAccepted,
          allowCurrentOnline: event.motorAccepted,
        });
      },
    });
    const simulateAppRenderObserve = () => {
      const liveMotorState = host.value.getLiveMotorTelemetryState();
      const pres = host.value.presentation;
      const renderMotorEventSeq = pres?.runtimeState?.motorTelemetryEventSeq ?? 0;
      const useLiveMotorState = liveMotorState.eventSeq > 0 && liveMotorState.eventSeq >= renderMotorEventSeq;
      const rawMotorAt = useLiveMotorState
        ? liveMotorState.motorObservedAt
        : pres?.runtimeState?.motorTelemetryObservedAt;
      const parsedMotorAtMs = typeof rawMotorAt === 'string' && rawMotorAt.trim() ? Date.parse(rawMotorAt) : Number.NaN;
      const observedAtMs = useLiveMotorState
        ? liveMotorState.motorObservedAtMs
        : (Number.isFinite(parsedMotorAtMs) ? parsedMotorAtMs : null);
      const motorAccepted = useLiveMotorState
        ? liveMotorState.motorAccepted
        : pres?.runtimeState?.motorTelemetryAccepted === true;
      const joints = useLiveMotorState ? liveMotorState.joints : pres?.runtimeState?.joints;
      const seq = useLiveMotorState
        ? liveMotorState.eventSeq
        : (renderMotorEventSeq > 0 ? renderMotorEventSeq : undefined);
      return latch.observe(joints, seq, {
        observedAtMs,
        allowHealthyClear: motorAccepted,
        allowCurrentOnline: motorAccepted,
      });
    };

    host.readers.motors = async () => ({
      observedAt: new Date(host.now).toISOString(),
      motors: [{ id: 1, online: true, statusCode: 1, temperatureC: 45, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [0x08] }],
    });
    await host.settle();
    assert.equal(events.at(-1).motorAccepted, true);
    assert.equal(latch.snapshot().hasFatal, true);
    simulateAppRenderObserve();
    assert.equal(latch.snapshot().hasFatal, true);

    const healthyMotor = [{ id: 1, online: true, statusCode: 0, temperatureC: 40, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [] }];
    for (const [label, makeResp] of [
      ['future-+2s', () => ({ observedAt: new Date(host.now + 2_000).toISOString(), motors: healthyMotor })],
      ['null', () => ({ observedAt: null, motors: healthyMotor })],
      ['invalid-string', () => ({ observedAt: 'not-a-timestamp', motors: healthyMotor })],
      ['missing-observedAt', () => ({ motors: healthyMotor })],
    ]) {
      host.advance(1_000);
      host.readers.motors = async () => makeResp();
      await host.value.refresh();
      await host.settle();
      const ev = events.at(-1);
      const live = host.value.getLiveMotorTelemetryState();
      assert.equal(ev.motorAccepted, false, `R8-P0-01 (${label}): onMotorSnapshot must mark motorAccepted=false`);
      assert.equal(ev.motorFresh, false, `R8-P0-01 (${label}): onMotorSnapshot must mark motorFresh=false`);
      assert.equal(live.motorAccepted, false, `R8-P0-01 (${label}): liveMotorState.motorAccepted must be false`);
      assert.equal(
        host.value.presentation?.runtimeState?.motorTelemetryAccepted,
        false,
        `R8-P0-01 (${label}): presentation.runtimeState.motorTelemetryAccepted must stay false even while status is fresh`,
      );
      assert.equal(latch.snapshot().hasFatal, true, `R8-P0-01 (${label}): sync callback must keep fatal latch locked`);
      const afterRender = simulateAppRenderObserve();
      assert.equal(afterRender.hasFatal, true, `R8-P0-01 (${label}): App render path must NOT re-upgrade rejected motor frame`);
      assert.equal(afterRender.hasCurrentOnlineDeviceMotorTelemetry, false, `R8-P0-01 (${label}): rejected frame must NOT claim currentOnline`);
    }

    // Genuine fresh monotonic healthy frame unlocks cleanly!
    host.advance(1_000);
    host.readers.motors = async () => ({
      observedAt: new Date(host.now).toISOString(),
      motors: healthyMotor,
    });
    await host.value.refresh();
    await host.settle();
    assert.equal(events.at(-1).motorAccepted, true);
    assert.equal(simulateAppRenderObserve().hasFatal, false, 'R8-P0-01: genuine fresh monotonic frame unlocks latch');
    host.unmount();
  }

  // 2. R8-P0-02: Real brainstemGrpc.readBrainstemGrpcMotorStatus + projectedMotorStatus + useBrainstemTelemetry
  //    MUST throw invalid_response AND still latch J1 fatal 0x08 via error.safetyMotors for:
  //    (a) negative signed 32-bit peer error [-2147483648]
  //    (b) duplicate healthy J1 after faulty J1
  //    (c) peer temperatureC=301°C
  {
    let rawNativeMotors = [];
    const grpcSrc = readFileSync(new URL('../src/services/brainstemGrpc.ts', import.meta.url), 'utf8');
    const grpcMod = { exports: {} };
    vm.runInNewContext(ts.transpileModule(grpcSrc, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, {
      module: grpcMod,
      exports: grpcMod.exports,
      Date,
      Set,
      Map,
      Array,
      Object,
      Number,
      Math,
      Error,
      Promise,
      setTimeout,
      clearTimeout,
      require(name) {
        if (name === 'expo') {
          return {
            requireOptionalNativeModule: () => ({
              chooseClientIdentity: async () => 'selected-identity',
              readStatus: async (_h, _p, _a, requestId) => ({ requestId }),
              readMotorStatus: async (_h, _p, _a, requestId) => ({
                requestId,
                motors: rawNativeMotors,
              }),
              cancelStatus: async () => undefined,
            }),
          };
        }
        if (name === 'react-native') {
          return {
            Platform: { OS: 'android' },
            AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
          };
        }
        throw new Error(`Unexpected grpc dep: ${name}`);
      },
    });

    const cases = [
      [
        'negative-signed-uint32-peer',
        [
          { id: 1, online: true, statusCode: 1, temperatureC: 45, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [0x08] },
          { id: 2, online: true, statusCode: 1, temperatureC: 45, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [-2147483648] },
        ],
      ],
      [
        'duplicate-healthy-peer',
        [
          { id: 1, online: true, statusCode: 1, temperatureC: 45, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [0x08] },
          { id: 1, online: true, statusCode: 0, temperatureC: 40, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [] },
        ],
      ],
      [
        'over-range-temp-301C-peer',
        [
          { id: 1, online: true, statusCode: 1, temperatureC: 45, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [0x08] },
          { id: 2, online: true, statusCode: 0, temperatureC: 301, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [] },
        ],
      ],
    ];

    for (const [label, motorsPayload] of cases) {
      rawNativeMotors = motorsPayload;
      const latch = new JointFaultLatch();
      latch.syncSession(true, { baseKey: `r8-p0-02-${label}`, deviceIdentity: 'robot-a', isAliasOrEmpty: false });
      const events = [];
      let caughtCode = null;
      let extractedSafety = null;
      const host = mount({
        sessionKey: `r8-p0-02-${label}`,
        onMotorSnapshot: (event) => {
          events.push(event);
          latch.observe(event.joints, event.motorEventSeq > 0 ? event.motorEventSeq : undefined, {
            observedAtMs: event.motorObservedAtMs,
            allowHealthyClear: event.motorAccepted,
            allowCurrentOnline: event.motorAccepted,
          });
        },
      });
      host.readers.motors = async (opts) => {
        try {
          return await grpcMod.exports.readBrainstemGrpcMotorStatus(opts);
        } catch (err) {
          caughtCode = err.code;
          extractedSafety = err.safetyMotors;
          throw err;
        }
      };
      await host.settle();
      assert.equal(caughtCode, 'invalid_response', `R8-P0-02 (${label}): strict gRPC contract must still throw invalid_response`);
      assert.ok(Array.isArray(extractedSafety) && extractedSafety.length > 0, `R8-P0-02 (${label}): error must carry safetyMotors`);
      if (label === 'negative-signed-uint32-peer') {
        const j2 = extractedSafety.find(m => m.id === 2);
        assert.ok(j2 && j2.errors.includes(0x80000000), 'R8-P0-02: negative -2147483648 must be salvaged losslessly as unsigned 0x80000000');
      }
      assert.equal(latch.snapshot().hasFatal, true, `R8-P0-02 (${label}): useBrainstemTelemetry must latch J1 0x08 fatal from malformed peer frame`);
      assert.equal(latch.snapshot().fatalJointIds.includes('1'), true);
      assert.equal(events.at(-1).motorAccepted, false, `R8-P0-02 (${label}): salvaged malformed frame must never earn motorAccepted=true`);
      host.unmount();
    }
  }
});

test('R9-A1: wall-clock +16s jump and -2s rollback immediately invalidate getLiveMotorTelemetryState() and JointFaultLatch.hasCurrentOnlineDeviceMotorTelemetry', async () => {
  const { JointFaultLatch } = await import('../src/features/control/robotFaultDictionary.ts');
  for (const mode of ['forward-16s-jump', 'backward-2s-rollback']) {
    const latch = new JointFaultLatch();
    latch.syncSession(true, { baseKey: `r9-a1-${mode}`, deviceIdentity: 'robot-a', isAliasOrEmpty: false });
    const host = mount({
      sessionKey: `r9-a1-${mode}`,
      onMotorSnapshot: (event) => {
        latch.observe(event.joints, event.motorEventSeq > 0 ? event.motorEventSeq : undefined, {
          observedAtMs: event.motorObservedAtMs,
          allowHealthyClear: event.motorAccepted,
          allowCurrentOnline: event.motorAccepted,
        });
      },
    });
    const simulateAppRenderObserve = () => {
      const liveMotorState = host.value.getLiveMotorTelemetryState();
      const pres = host.value.presentation;
      const renderMotorEventSeq = pres?.runtimeState?.motorTelemetryEventSeq ?? 0;
      const useLiveMotorState = liveMotorState.eventSeq > 0 && liveMotorState.eventSeq >= renderMotorEventSeq;
      const rawMotorAt = useLiveMotorState
        ? liveMotorState.motorObservedAt
        : pres?.runtimeState?.motorTelemetryObservedAt;
      const parsedMotorAtMs = typeof rawMotorAt === 'string' && rawMotorAt.trim() ? Date.parse(rawMotorAt) : Number.NaN;
      const observedAtMs = useLiveMotorState
        ? liveMotorState.motorObservedAtMs
        : (Number.isFinite(parsedMotorAtMs) ? parsedMotorAtMs : null);
      const motorAccepted = useLiveMotorState
        ? liveMotorState.motorAccepted
        : pres?.runtimeState?.motorTelemetryAccepted === true;
      const joints = useLiveMotorState ? liveMotorState.joints : pres?.runtimeState?.joints;
      const seq = useLiveMotorState
        ? liveMotorState.eventSeq
        : (renderMotorEventSeq > 0 ? renderMotorEventSeq : undefined);
      return latch.observe(joints, seq, {
        observedAtMs,
        allowHealthyClear: motorAccepted,
        allowCurrentOnline: motorAccepted,
      });
    };

    host.readers.motors = async () => ({
      observedAt: new Date(host.now).toISOString(),
      motors: [{ id: 1, online: true, statusCode: 0, temperatureC: 42, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [] }],
    });
    await host.settle();
    assert.equal(host.value.motorAccepted, true);
    assert.equal(host.value.getLiveMotorTelemetryState().motorAccepted, true);
    assert.equal(simulateAppRenderObserve().hasCurrentOnlineDeviceMotorTelemetry, true);

    // Block subsequent refreshes so we purely test wall-clock drift against the existing snapshot.
    host.readers.status = () => new Promise(() => {});
    if (mode === 'forward-16s-jump') {
      host.jump(16_000);
      host.advance(1);
    } else {
      host.advance(-2_000);
    }
    const liveAfter = host.value.getLiveMotorTelemetryState();
    assert.equal(host.value.motorAccepted, false, `R9-A1 (${mode}): hook motorAccepted must be false`);
    assert.equal(liveAfter.motorFresh, false, `R9-A1 (${mode}): getLiveMotorTelemetryState().motorFresh must be false`);
    assert.equal(liveAfter.motorAccepted, false, `R9-A1 (${mode}): getLiveMotorTelemetryState().motorAccepted must be false`);
    assert.equal(
      simulateAppRenderObserve().hasCurrentOnlineDeviceMotorTelemetry,
      false,
      `R9-A1 (${mode}): JointFaultLatch.hasCurrentOnlineDeviceMotorTelemetry must immediately drop to false`,
    );
    if (mode === 'backward-2s-rollback') {
      // Even if wall clock later moves forward into the original 15s window, the same sampleSeq
      // must stay permanently downgraded and never re-upgrade hasCurrentOnlineDeviceMotorTelemetry.
      host.jump(3_000);
      assert.equal(
        simulateAppRenderObserve().hasCurrentOnlineDeviceMotorTelemetry,
        false,
        'R9-A1: same sampleSeq downgraded on clock rollback must never re-upgrade',
      );
    }
    host.unmount();
  }
});

test('R10-P2-01: old snapshot expiry timer firing after a newer motor sample committed (before React re-render) must NOT invalidate live getter or latch', async () => {
  const { JointFaultLatch } = await import('../src/features/control/robotFaultDictionary.ts');
  const latch = new JointFaultLatch();
  latch.syncSession(true, { baseKey: 'r10-p2-01', deviceIdentity: 'robot-a', isAliasOrEmpty: false });
  const events = [];
  const host = mount({
    sessionKey: 'r10-p2-01',
    onMotorSnapshot: (event) => {
      events.push(event);
      latch.observe(event.joints, event.motorEventSeq > 0 ? event.motorEventSeq : undefined, {
        observedAtMs: event.motorObservedAtMs,
        allowHealthyClear: event.motorAccepted,
        allowCurrentOnline: event.motorAccepted,
      });
    },
  });
  host.readers.motors = async () => ({
    observedAt: new Date(host.now).toISOString(),
    motors: [{ id: 1, online: true, statusCode: 0, temperatureC: 42, voltageV: 48, positionRad: 0, velocityRps: 0, torqueNm: 0, errors: [] }],
  });
  await host.settle();
  const s1Seq = host.value.getLiveMotorTelemetryState().eventSeq;
  assert.equal(host.value.motorAccepted, true);
  assert.equal(host.value.getLiveMotorTelemetryState().motorAccepted, true);
  assert.equal(latch.snapshot().hasCurrentOnlineDeviceMotorTelemetry, true);

  // Advance to 1ms before S1's 15s expiry without re-rendering, then complete a fresh refresh cycle
  // committing S2 synchronously into liveMotorStateRef & latch while S1's effect cleanup is still deferred.
  host.jumpWithoutRender(14_999);
  const refreshP = host.value.refresh(true);
  await refreshP;
  const s2Live = host.value.getLiveMotorTelemetryState();
  assert.ok(s2Live.eventSeq > s1Seq, 'S2 must advance live motor eventSeq');
  assert.equal(s2Live.motorFresh, true);
  assert.equal(s2Live.motorAccepted, true);

  // Fire S1's expiry timer at t + 15000ms BEFORE React commits S2's render / effect cleanup.
  host.readers.status = () => new Promise(() => {});
  host.fireTimersWithoutRender(1);
  const liveAfterOldTimer = host.value.getLiveMotorTelemetryState();
  assert.equal(liveAfterOldTimer.eventSeq, s2Live.eventSeq, 'R10-P2-01: old timer must not overwrite newer sample eventSeq');
  assert.equal(liveAfterOldTimer.motorFresh, true, 'R10-P2-01: live getter must stay motorFresh=true');
  assert.equal(liveAfterOldTimer.motorAccepted, true, 'R10-P2-01: live getter must stay motorAccepted=true');
  assert.equal(latch.snapshot().hasCurrentOnlineDeviceMotorTelemetry, true, 'R10-P2-01: latch must stay trusted online');

  // Once React commits S2's render, rendered hook values also remain valid.
  host.render();
  assert.equal(host.value.motorFresh, true);
  assert.equal(host.value.motorAccepted, true);
  host.unmount();
});
