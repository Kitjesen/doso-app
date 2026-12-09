import assert from 'node:assert/strict';
import test from 'node:test';
import { BrainstemControlSession } from '../src/features/control/brainstemControlSession.ts';
import { BrainstemConnectionRecovery } from '../src/features/control/brainstemConnectionRecovery.ts';

const endpoint = { host: '192.0.2.1', port: 13145, transport: 'lan-dev' };
const tick = () => new Promise(resolve => setImmediate(resolve));
async function dispatchOnce(f) {
  const action = f.transport.action;
  f.transport.action = async () => f.reply();
  await f.session.action('enable');
  f.transport.action = action;
}
function fixture(onConnected) {
  let at = 0, foreground = true, sequence = 0;
  const calls = [], connected = [];
  const reply = () => ({ transport: 'grpc-lan', principalVerified: false, leaseActive: false, leaseOwnerMatched: false,
    status: { fsmKind: 'grounded', transition: 'none', motorOutputEnabled: false,
      owner: 'none', criticalMotorFault: false, grpcLeaseActive: false, readyForWalk: false } });
  const transport = {
    async open(target, principal) { calls.push(['open', target.host, principal]); return { ...reply(), sessionId: `s${++sequence}`,
      mutualTlsVerified: false, clientIdentitySelected: false,
      profile: { current: 'flat', available: ['flat'], descriptions: [], currentDescription: '' } }; },
    async read(id) { calls.push(['read', id]); return reply(); },
    async interrupt(id) { calls.push(['interrupt', id]); return reply(); },
    async close(id) { calls.push(['close', id]); },
    async action() { throw Error('recovery must not dispatch actions'); },
    async acquire() { throw Error('recovery must not acquire'); },
    async input() { throw Error('recovery must not replay input'); },
  };
  const session = new BrainstemControlSession(transport, () => foreground, () => at);
  const recovery = new BrainstemConnectionRecovery(session, () => at, (target, principal) => {
    connected.push([target, principal]); onConnected?.(target, principal);
  });
  return { session, recovery, transport, calls, connected, reply,
    async advance(ms) { at += ms; await recovery.tick(); },
    active(value) { foreground = value; recovery.setActive(value); },
  };
}

test('saved target opens a status channel with no enable, lease or old input', async () => {
  const f = fixture(); f.recovery.restore(endpoint, ''); await f.advance(0);
  assert.equal(f.session.state.connected, true);
  assert.equal(f.session.state.leaseActive, false); assert.equal(f.session.state.manualPrepared, false);
  assert.equal(f.session.state.sequence, 0);
  assert.deepEqual(f.calls.map(call => call[0]), ['open']);
  assert.deepEqual(f.connected, [[endpoint, '']]); await f.recovery.disconnect();
});

test('a status transport failure reconnects after backoff to the same endpoint only', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture(); await f.recovery.connect(endpoint, '');
  f.transport.read = async () => { throw { code: 'unavailable' }; };
  await f.session.refresh(); assert.equal(f.session.state.failureCode, 'unavailable');
  await f.advance(0); await f.advance(999);
  assert.equal(f.calls.filter(call => call[0] === 'open').length, 1);
  await f.advance(1);
  assert.equal(f.session.state.connected, true);
  assert.deepEqual(f.calls.filter(call => call[0] === 'open'), [['open', endpoint.host, ''], ['open', endpoint.host, '']]);
  assert.equal(f.session.state.manualPrepared, false); await f.recovery.disconnect();
});

test('retries are bounded and cannot overlap a pending open', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture(); let finish;
  f.transport.open = async () => { f.calls.push(['open']); await new Promise(resolve => { finish = resolve; }); throw { code: 'timeout' }; };
  f.recovery.restore(endpoint, ''); const first = f.advance(0); await tick();
  for (let i = 0; i < 10; i++) await f.advance(10000);
  assert.equal(f.calls.length, 1); finish(); await first;
  f.transport.open = async () => { f.calls.push(['open']); throw { code: 'timeout' }; };
  for (let i = 0; i < 20; i++) await f.advance(20000);
  assert.equal(f.calls.length, 5); assert.equal(f.recovery.reconnecting, false); await f.recovery.disconnect();
});

test('authorization, identity and protocol failures never enter automatic retry', async t => {
  t.mock.method(console, 'info', () => {});
  for (const code of ['unauthorized', 'invalid_response', 'config', 'precondition', 'unimplemented', 'ack_mismatch']) {
    const f = fixture(); f.transport.open = async () => { f.calls.push(['open']); throw { code }; };
    f.recovery.restore(endpoint, ''); await f.advance(0);
    for (let i = 0; i < 5; i++) await f.advance(20000);
    f.active(false); await tick(); f.active(true); await f.advance(20000);
    assert.equal(f.calls.length, 1, code); await f.recovery.disconnect();
  }
});

test('unconfirmed stop is retained and blocks automatic reopen including foreground return', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture(); await f.recovery.connect(endpoint, '');
  await dispatchOnce(f);
  f.transport.read = async () => { throw { code: 'unavailable' }; };
  f.transport.interrupt = async () => { throw { code: 'stop_unconfirmed' }; };
  await f.session.refresh(); assert.match(f.session.state.error, /停止请求未确认/);
  for (let i = 0; i < 5; i++) await f.advance(20000);
  f.active(false); await tick(); f.active(true); await f.advance(20000);
  assert.equal(f.calls.filter(call => call[0] === 'open').length, 1);
  assert.equal(f.session.state.failureCode, 'stop_unconfirmed'); await f.recovery.disconnect();
});

test('foreground return reopens status without restoring control', async () => {
  const f = fixture(); await f.recovery.connect(endpoint, '');
  f.active(false); await tick(); await f.advance(100000);
  assert.equal(f.calls.filter(call => call[0] === 'open').length, 1);
  f.active(true); await f.advance(0);
  assert.equal(f.calls.filter(call => call[0] === 'open').length, 2);
  assert.equal(f.session.state.connected, true); assert.equal(f.session.state.leaseActive, false);
  assert.equal(f.session.state.manualPrepared, false); await f.recovery.disconnect();
});

test('explicit disconnect suppresses same saved target until a new manual selection', async () => {
  const f = fixture(); await f.recovery.connect(endpoint, ''); await f.recovery.disconnect();
  f.recovery.restore({ ...endpoint }, ''); f.active(false); await tick(); f.active(true); await f.advance(100000);
  assert.equal(f.calls.filter(call => call[0] === 'open').length, 1);
  assert.equal(await f.recovery.connect(endpoint, ''), true);
  assert.equal(f.calls.filter(call => call[0] === 'open').length, 2); await f.recovery.disconnect();
});

test('target replacement waits for old open and closes its late result', async () => {
  const f = fixture(); let finish;
  const original = f.transport.open;
  f.transport.open = async (...args) => { const value = await original(...args); await new Promise(resolve => { finish = () => resolve(); }); return value; };
  f.recovery.restore(endpoint, ''); const old = f.advance(0); await tick();
  const replacement = { ...endpoint, host: '192.0.2.2' }; f.recovery.restore(replacement, ''); await f.advance(10000);
  assert.equal(f.calls.filter(call => call[0] === 'open').length, 1);
  f.transport.open = original; finish(); await old;
  assert.equal(f.connected.length, 0); assert.ok(f.calls.some(call => call[0] === 'close' && call[1] === 's1'));
  await f.advance(0); assert.equal(f.session.state.connected, true);
  assert.equal(f.connected[0][0].host, replacement.host); await f.recovery.disconnect();
});

test('background or intentional disconnect prevents late opens from persisting or publishing', async () => {
  for (const stop of ['background', 'disconnect']) {
    const f = fixture(); let finish;
    const original = f.transport.open;
    f.transport.open = async (...args) => { const reply = await original(...args); await new Promise(resolve => { finish = resolve; }); return reply; };
    const opening = f.recovery.connect(endpoint, ''); await tick();
    if (stop === 'background') f.active(false); else await f.recovery.disconnect();
    finish(); assert.equal(await opening, false);
    assert.equal(f.connected.length, 0); assert.equal(f.session.state.connected, false);
    assert.ok(f.calls.some(call => call[0] === 'close')); await f.recovery.disconnect();
  }
});

test('recovery waits for stop cleanup and does not hide a late unconfirmed stop', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture(); await f.recovery.connect(endpoint, ''); let rejectStop;
  await dispatchOnce(f);
  f.transport.read = async () => { throw { code: 'timeout' }; };
  f.transport.interrupt = () => new Promise((_resolve, reject) => { rejectStop = reject; });
  const failed = f.session.refresh(); await tick(); await f.advance(20000);
  assert.equal(f.calls.filter(call => call[0] === 'open').length, 1);
  rejectStop({ code: 'stop_unconfirmed' }); await failed; await f.advance(20000);
  assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
  assert.equal(f.calls.filter(call => call[0] === 'open').length, 1); await f.recovery.disconnect();
});

test('persistence callback errors cannot close a verified status channel', async () => {
  const f = fixture(() => { throw Error('storage unavailable'); });
  assert.equal(await f.recovery.connect(endpoint, ''), true);
  assert.equal(f.session.state.connected, true); await f.recovery.disconnect();
});

test('automatic open retries bounded native telemetry admission busy then succeeds', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture(), original = f.transport.open;
  let attempts = 0;
  f.transport.open = async (...args) => {
    if (++attempts === 1) { f.calls.push(['open-busy']); throw { code: 'busy' }; }
    return original(...args);
  };
  f.recovery.restore(endpoint, ''); await f.advance(0);
  assert.equal(f.session.state.failureCode, 'busy'); assert.equal(f.recovery.reconnecting, true);
  await f.advance(1999); assert.equal(attempts, 1);
  await f.advance(1); assert.equal(attempts, 2); assert.equal(f.session.state.connected, true);
  assert.equal(f.session.state.leaseActive, false); assert.equal(f.session.state.manualPrepared, false);
  await f.recovery.disconnect();
});

test('busy from an existing status read or action cannot start automatic reconnect', async t => {
  t.mock.method(console, 'info', () => {});
  for (const operation of ['read', 'action']) {
    const f = fixture(); await f.recovery.connect(endpoint, '');
    f.transport[operation] = async () => { throw { code: 'busy' }; };
    if (operation === 'read') await f.session.refresh();
    else await assert.rejects(f.session.action('enable'), error => error.code === 'busy');
    assert.equal(f.session.state.failureCode, 'busy');
    for (let i = 0; i < 10; i++) await f.advance(20000);
    assert.equal(f.calls.filter(call => call[0] === 'open').length, 1);
    assert.equal(f.recovery.reconnecting, false); await f.recovery.disconnect();
  }
});

test('permanent automatic-open busy remains bounded without spinning', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture(); let attempts = 0;
  f.transport.open = async () => { attempts++; throw { code: 'busy' }; };
  f.recovery.restore(endpoint, ''); await f.advance(0);
  for (let i = 0; i < 20; i++) await f.advance(20000);
  assert.equal(attempts, 5); assert.equal(f.recovery.reconnecting, false); await f.recovery.disconnect();
});

test('retryNow reopens after bounded retry exhaustion on Wi-Fi return without overriding auth or unconfirmed-stop blocks', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture();
  const originalOpen = f.transport.open;
  f.transport.open = async () => { f.calls.push(['open-fail']); throw { code: 'timeout' }; };
  f.recovery.restore(endpoint, '');
  await f.advance(0);
  for (let i = 0; i < 10; i++) await f.advance(20000);
  assert.equal(f.recovery.reconnecting, false);
  assert.equal(f.session.state.connected, false);

  f.transport.open = originalOpen;
  f.recovery.retryNow();
  await tick();
  assert.equal(f.session.state.connected, true);

  // Blocked authorization failure must never be cleared by retryNow
  const auth = fixture();
  auth.transport.open = async () => { auth.calls.push(['open-auth']); throw { code: 'unauthorized' }; };
  auth.recovery.restore(endpoint, '');
  await auth.advance(0);
  auth.transport.open = originalOpen;
  auth.recovery.retryNow();
  await tick();
  assert.equal(auth.session.state.connected, false);
  assert.equal(auth.calls.length, 1);

  await f.recovery.disconnect();
  await auth.recovery.disconnect();
});

test('manualReconnect recovers cleanly after stop_unconfirmed while automatic retry stays blocked', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture();
  await f.recovery.connect(endpoint, '');
  await dispatchOnce(f);
  f.transport.read = async () => { throw { code: 'unavailable' }; };
  f.transport.interrupt = async () => { throw { code: 'stop_unconfirmed' }; };
  await f.session.refresh();
  assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
  f.recovery.retryNow();
  await tick();
  assert.equal(f.session.state.connected, false, 'retryNow must keep automatic recovery blocked after stop_unconfirmed');

  f.transport.read = async () => f.reply();
  f.transport.interrupt = async () => f.reply();
  const reconnected = await f.recovery.manualReconnect();
  assert.equal(reconnected, true);
  assert.equal(f.session.state.connected, true);
  assert.equal(f.session.state.failureCode, null);
  await f.recovery.disconnect();
});

test('autoConnect enforces stop_unconfirmed lock during network switch while allowing clean automatic migration', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture();
  await f.recovery.connect(endpoint, '');
  await dispatchOnce(f);
  f.transport.read = async () => { throw { code: 'unavailable' }; };
  f.transport.interrupt = async () => { throw { code: 'stop_unconfirmed' }; };
  await f.session.refresh();
  assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
  assert.equal(f.session.canReconnectAfterFailure, false);

  // Automatic network-switch reconnect to another host MUST be blocked while stop_unconfirmed is latched.
  f.transport.read = async () => f.reply();
  f.transport.interrupt = async () => f.reply();
  const secondHost = { host: '192.168.50.1', port: 13145, transport: 'lan-dev' };
  const blocked = await f.recovery.autoConnect(secondHost, '');
  assert.equal(blocked, false, 'autoConnect must not bypass stop_unconfirmed lock');
  assert.equal(f.session.state.connected, false);
  assert.equal(f.session.state.failureCode, 'stop_unconfirmed');

  // Explicit operator manual reconnect clears the lock, after which autoConnect works on normal transient drops.
  assert.equal(await f.recovery.manualReconnect(), true);
  await f.session.disconnect();
  const migrated = await f.recovery.autoConnect(secondHost, '');
  assert.equal(migrated, true);
  assert.equal(f.session.state.connected, true);
  await f.recovery.disconnect();
});

test('failed connect or autoConnect preserves target so manualReconnect and retryNow never brick', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture();
  const originalOpen = f.transport.open;

  // 1. Failed manual connect keeps target so subsequent manualReconnect works when Wi-Fi returns.
  f.transport.open = async () => { f.calls.push(['open-fail']); throw { code: 'timeout' }; };
  assert.equal(await f.recovery.connect(endpoint, ''), false);
  f.transport.open = originalOpen;
  assert.equal(await f.recovery.manualReconnect(), true);
  assert.equal(f.session.state.connected, true);

  // 2. Failed autoConnect migration to a different host restores previous target for retryNow/manualReconnect.
  const otherHost = { host: '192.168.1.237', port: 13145, transport: 'lan-dev' };
  f.transport.open = async () => { f.calls.push(['open-fail-lan']); throw { code: 'unavailable' }; };
  assert.equal(await f.recovery.autoConnect(otherHost, ''), false);
  f.transport.open = originalOpen;
  f.recovery.retryNow();
  await tick();
  assert.equal(f.session.state.connected, true);
  assert.equal(f.connected.at(-1)[0].host, endpoint.host);

  // 3. manualReconnect accepts an explicit fallback endpoint even before restore/connect succeeded.
  const cold = fixture();
  assert.equal(await cold.recovery.manualReconnect(endpoint, ''), true);
  assert.equal(cold.session.state.connected, true);

  await f.recovery.disconnect();
  await cold.recovery.disconnect();
});

test('failed connect to another candidate never replaces active robot A for tick or manualReconnect', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture();
  const originalOpen = f.transport.open;
  const robotA = { host: '192.168.50.1', port: 13145, transport: 'lan-dev' };
  const robotB = { host: '192.168.1.240', port: 13145, transport: 'lan-dev' };

  assert.equal(await f.recovery.connect(robotA, ''), true);
  assert.equal(f.connected.at(-1)[0].host, robotA.host);

  // Attempting to switch to B fails (App.tsx leaves HUD/camera on A).
  f.transport.open = async (target, principal) => {
    f.calls.push(['open-fail', target.host, principal]);
    throw { code: 'timeout' };
  };
  assert.equal(await f.recovery.connect(robotB, ''), false);

  // Later automatic tick() MUST reconnect to active robot A, never uncommitted candidate B.
  f.transport.open = originalOpen;
  await f.advance(0);
  await f.advance(2000);
  assert.equal(f.session.state.connected, true);
  assert.equal(f.connected.at(-1)[0].host, robotA.host);

  // Drop again and verify manualReconnect(robotA) also reconnects A, never B.
  f.transport.open = async (target, principal) => {
    f.calls.push(['open-fail', target.host, principal]);
    throw { code: 'timeout' };
  };
  assert.equal(await f.recovery.connect(robotB, ''), false);
  f.transport.open = originalOpen;
  assert.equal(await f.recovery.manualReconnect(robotA, ''), true);
  assert.equal(f.connected.at(-1)[0].host, robotA.host);

  // Cold connect failure to uncommitted candidate must NOT enter background tick().
  const cold = fixture();
  cold.transport.open = async () => { cold.calls.push(['open-cold-fail']); throw { code: 'timeout' }; };
  assert.equal(await cold.recovery.connect(robotB, ''), false);
  cold.transport.open = originalOpen;
  for (let i = 0; i < 5; i++) await cold.advance(20000);
  assert.equal(cold.session.state.connected, false);
  assert.equal(cold.recovery.reconnecting, false);

  await f.recovery.disconnect();
  await cold.recovery.disconnect();
});

test('failed autoConnect migration preserves selectedKey so disconnect still suppresses active robot A', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture();
  const originalOpen = f.transport.open;
  const robotA = { host: '192.168.50.1', port: 13145, transport: 'lan-dev' };
  const robotB = { host: '192.168.1.237', port: 13145, transport: 'lan-dev' };

  assert.equal(await f.recovery.connect(robotA, ''), true);
  f.transport.open = async () => { f.calls.push(['open-fail-b']); throw { code: 'unavailable' }; };
  assert.equal(await f.recovery.autoConnect(robotB, ''), false);

  // Explicit operator disconnect must suppress A (not B), so restore(A) cannot reconnect it.
  await f.recovery.disconnect();
  f.transport.open = originalOpen;
  f.recovery.restore(robotA, '');
  await f.advance(0);
  await f.advance(20000);
  assert.equal(f.session.state.connected, false);
  assert.equal(f.connected.length, 1);
});

test('setAutomaticEnabled(false) pauses retries without disconnecting a live session', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture();
  const robotA = { host: '192.168.1.240', port: 13145, transport: 'lan-dev' };

  assert.equal(await f.recovery.connect(robotA, ''), true);
  assert.equal(f.session.state.connected, true);

  // Disabling automatic reconnect while connected keeps the live channel open.
  f.recovery.setAutomaticEnabled(false);
  await f.advance(0);
  assert.equal(f.session.state.connected, true);
  assert.equal(f.recovery.reconnecting, false);

  // If the link drops later while disabled, tick() stays paused until re-enabled.
  f.transport.read = async () => { throw { code: 'unavailable' }; };
  await f.session.refresh();
  await f.advance(20000);
  assert.equal(f.session.state.connected, false);
  assert.equal(f.recovery.reconnecting, false);

  f.recovery.setAutomaticEnabled(true);
  await f.advance(0);
  assert.equal(f.session.state.connected, true);
  await f.recovery.disconnect();
});

test('canAutomaticConnect gate revokes hotspot retries across resume/in-flight opens while allowing verified LAN migration', async t => {
  t.mock.method(console, 'info', () => {});
  let at = 0;
  let foreground = true;
  let seq = 0;
  let hotspotVerified = true;
  const calls = [];
  const connected = [];
  const hotspotEndpoint = { host: '192.168.50.1', port: 13145, transport: 'lan-dev' };
  const lanEndpoint = { host: '192.168.1.94', port: 13145, transport: 'lan-dev' };
  const reply = () => ({
    transport: 'grpc-lan', principalVerified: false, leaseActive: false, leaseOwnerMatched: false,
    status: {
      fsmKind: 'grounded', transition: 'none', motorOutputEnabled: false,
      owner: 'none', criticalMotorFault: false, grpcLeaseActive: false, readyForWalk: false,
    },
  });
  let releaseOpen = null;
  let delayNextOpen = false;
  const transport = {
    async open(target, principal) {
      calls.push(['open', target.host, principal]);
      if (delayNextOpen) {
        delayNextOpen = false;
        await new Promise(resolve => { releaseOpen = resolve; });
      }
      return {
        ...reply(),
        sessionId: `s${++seq}`,
        mutualTlsVerified: false,
        clientIdentitySelected: false,
        profile: { current: 'flat', available: ['flat'], descriptions: [], currentDescription: '' },
      };
    },
    async read(id) { calls.push(['read', id]); return reply(); },
    async interrupt(id) { calls.push(['interrupt', id]); return reply(); },
    async close(id) { calls.push(['close', id]); },
    async action() { throw Error('recovery must not dispatch actions'); },
    async acquire() { throw Error('recovery must not acquire'); },
    async input() { throw Error('recovery must not replay input'); },
  };
  const session = new BrainstemControlSession(transport, () => foreground, () => at);
  const recovery = new BrainstemConnectionRecovery(
    session,
    () => at,
    (target, principal) => { connected.push([target.host, principal]); },
    (target) => target.host !== '192.168.50.1' || hotspotVerified,
  );

  // 1. Connect to robot A on hotspot, background, revoke verification before resume -> resume tick MUST NOT open 192.168.50.1.
  assert.equal(await recovery.connect(hotspotEndpoint, ''), true);
  foreground = false;
  recovery.setActive(false);
  await tick();
  hotspotVerified = false;
  foreground = true;
  recovery.setActive(true);
  await recovery.tick();
  at += 15000;
  await recovery.tick();
  recovery.retryNow();
  await tick();
  assert.equal(calls.filter(c => c[0] === 'open').length, 1, 'revoked hotspot verification must block resume tick and retryNow');
  assert.equal(recovery.reconnecting, false);
  assert.equal(session.state.connected, false);

  // 2. If verification is revoked while a hotspot tick() open is in flight, the late open must disconnect immediately.
  hotspotVerified = true;
  delayNextOpen = true;
  const inflightTick = recovery.tick();
  await tick();
  assert.equal(calls.filter(c => c[0] === 'open').length, 2);
  hotspotVerified = false;
  releaseOpen();
  await inflightTick;
  await tick();
  assert.equal(session.state.connected, false, 'stale in-flight hotspot open must disconnect when revoked mid-open');
  assert.equal(connected.length, 1, 'onConnected must not fire for revoked open');

  // 3. Cold-start / paused-auto LAN migration: autoReconnect is disabled for unverified hotspot,
  //    yet autoConnect(..., { allowWhileAutoPaused: true }) connects verified LAN target while still rejecting unverified hotspot.
  recovery.setAutomaticEnabled(false);
  assert.equal(await recovery.autoConnect(hotspotEndpoint, '', { allowWhileAutoPaused: true }), false);
  assert.equal(await recovery.autoConnect(lanEndpoint, '', { allowWhileAutoPaused: true }), true);
  assert.equal(session.state.connected, true);
  assert.equal(connected.at(-1)?.[0], lanEndpoint.host);

  // 4. Verified LAN-to-hotspot migration: when remembered endpoint was LAN (hotspotVerified=false),
  //    passing verifiedTarget:true allows autoConnect onto the verified hotspot target.
  await session.disconnect();
  assert.equal(
    await recovery.autoConnect(hotspotEndpoint, '', { allowWhileAutoPaused: true, verifiedTarget: true }),
    true,
    'verified LAN-to-hotspot migration must not be blocked by remembered-hotspot flag',
  );
  assert.equal(session.state.connected, true);
  assert.equal(connected.at(-1)?.[0], hotspotEndpoint.host);

  // 5. Pausing automatic retries (setAutomaticEnabled(false)) while an explicit manual connect() is opening
  //    MUST NOT invalidate or disconnect the operator-selected switch.
  hotspotVerified = true;
  recovery.setAutomaticEnabled(true);
  delayNextOpen = true;
  const manualSwitch = recovery.connect(lanEndpoint, '');
  await tick();
  // Simulates App.tsx observing disconnect of previous hotspot and pausing background retries mid-switch.
  hotspotVerified = false;
  recovery.setAutomaticEnabled(false);
  releaseOpen();
  assert.equal(await manualSwitch, true, 'setAutomaticEnabled(false) must not cancel an in-flight manual connect');
  assert.equal(session.state.connected, true);
  assert.equal(connected.at(-1)?.[0], lanEndpoint.host);
  await recovery.disconnect();
});

test('background and cancelled lifecycle interruptions never permanently block automatic recovery', async t => {
  t.mock.method(console, 'info', () => {});
  for (const code of ['background', 'cancelled']) {
    const f = fixture();
    await f.recovery.connect(endpoint, '');
    await dispatchOnce(f);
    // Simulate a lifecycle interruption (e.g. backgrounding or cancelled read) after authority was touched.
    f.transport.read = async () => { throw { code }; };
    await f.session.refresh();
    assert.equal(f.session.state.failureCode, code);
    // Returning foreground must recover instead of staying permanently poisoned by this.blocked.
    f.transport.read = async () => f.reply();
    f.active(false); await tick(); f.active(true);
    await f.advance(0);
    assert.equal(f.session.state.connected, true, `${code} must not permanently poison automatic recovery`);
    await f.recovery.disconnect();
  }
});
