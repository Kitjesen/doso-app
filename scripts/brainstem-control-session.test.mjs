import assert from 'node:assert/strict';
import test from 'node:test';
import { BrainstemControlSession } from '../src/features/control/brainstemControlSession.ts';
import { beginRobotRecovery } from '../src/features/control/robotRecovery.ts';
import { getControlTerrainPolicies, getControlTerrainModeOptions } from '../src/features/control/controlOperations.ts';

const status = (patch = {}) => ({ fsmKind: 'grounded', transition: 'none', motorOutputEnabled: false,
  owner: 'none', criticalMotorFault: false, grpcLeaseActive: false, readyForWalk: false, ...patch });
function fixture(profile = { current: 'flat', available: ['flat', 'stairs'], descriptions: [], currentDescription: '' }) {
  let at = 1000;
  let current = status();
  let lease = false;
  let verified = false;
  let sequence = 0;
  const calls = [];
  const reply = extra => ({ status: { ...current }, leaseActive: lease, principalVerified: verified, ...extra });
  const transport = {
    async open(endpoint, principal) { calls.push(['open', endpoint.host, principal]); return { ...reply(), leaseActive: false, principalVerified: false,
      sessionId: 's1', transport: 'grpc-mtls', mutualTlsVerified: true, profile }; },
    async read() { calls.push(['read']); return reply(); },
    async action(id, action, profile) {
      calls.push(['action', action, profile]); lease = false; verified = true;
      if (action === 'enable') current.motorOutputEnabled = true;
      if (action === 'disable') current.motorOutputEnabled = false;
      if (action === 'stand-up') current = status({ ...current, fsmKind: 'transitioning', transition: 'stand_up' });
      if (action === 'sit-down') current = status({ ...current, fsmKind: 'transitioning', transition: 'sit_down' });
      return reply();
    },
    async acquire() { calls.push(['acquire']); lease = true; verified = true; sequence = 1;
      current = status({ ...current, owner: 'grpc', grpcLeaseActive: true, readyForWalk: true }); return reply({ sequence }); },
    async input(id, forward, lateral, yaw) { calls.push(['input', forward, lateral, yaw]); return reply({ sequence: ++sequence }); },
    async interrupt() { calls.push(['interrupt']); lease = false; current = status({ ...current, owner: 'none', grpcLeaseActive: false }); return reply(); },
    async close() { calls.push(['close']); },
  };
  const session = new BrainstemControlSession(transport, () => true, () => at);
  return { session, transport, calls, advance(ms) { at += ms; }, set(patch) { current = { ...current, ...patch }; }, reply };
}
const endpoint = { host: '192.0.2.1', port: 13145, clientIdentityAlias: 'fixture' };
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('control owner follows fresh device state and matched lease', async () => {
  const f = fixture();
  try {
    assert.equal(f.session.runtimeState.controlOwner, 'unknown');
    await f.session.connect(endpoint, 'fixture');
    assert.equal(f.session.runtimeState.controlOwner, 'none');
    f.set({ owner: 'yunzhuo' }); await f.session.refresh();
    assert.equal(f.session.runtimeState.controlOwner, 'robot-remote');
    f.set({ owner: 'grpc', grpcLeaseActive: true }); await f.session.refresh();
    assert.equal(f.session.runtimeState.controlOwner, 'remote');
    f.set({ owner: 'grpc', grpcLeaseActive: false }); await f.session.refresh();
    assert.equal(f.session.runtimeState.controlOwner, 'unknown');
    f.set({ owner: 'none', grpcLeaseActive: true }); await f.session.refresh();
    assert.equal(f.session.runtimeState.controlOwner, 'unknown');
    f.set({ owner: 'none', grpcLeaseActive: false, fsmKind: 'standing', motorOutputEnabled: true });
    await f.session.refresh(); await f.session.acquire();
    assert.equal(f.session.runtimeState.controlOwner, 'this-device');
    f.advance(1501);
    assert.equal(f.session.runtimeState.controlOwner, 'unknown');
  } finally { await f.session.disconnect(); }
});

test('conflicting lease and owner observations remain unknown', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ owner: 'yunzhuo', grpcLeaseActive: true });
    await f.session.refresh();
    assert.equal(f.session.runtimeState.controlOwner, 'unknown');
    f.set({ owner: 'none', grpcLeaseActive: false });
    f.transport.read = async () => f.reply({ leaseActive: true, principalVerified: true, leaseOwnerMatched: true });
    await f.session.refresh();
    assert.equal(f.session.runtimeState.controlOwner, 'unknown');
    f.set({ owner: 'grpc', grpcLeaseActive: true });
    f.transport.read = async () => f.reply({ leaseActive: true, principalVerified: true, leaseOwnerMatched: false });
    await f.session.refresh();
    assert.equal(f.session.runtimeState.controlOwner, 'unknown');
  } finally { await f.session.disconnect(); }
});

test('status polling cannot renew old profile freshness and fresh profile replaces its gates', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    const first = f.session.state.profileObservedAt;
    for (let i = 0; i < 40; i++) { f.advance(500); await f.session.refresh(); }
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.state.profile, null);
    assert.equal(f.session.operationReadiness.switchPolicy.ready, false);
    assert.equal(f.session.runtimeState.policyCatalogStatus, 'unknown');
    assert.equal(f.session.operationReadiness.enableMotor.ready, false, 'unknown mode cannot authorize normal mode actions');
    const profile = { current: 'stairs', available: ['flat', 'stairs'], descriptions: [], currentDescription: 'stairs' };
    f.transport.read = async () => ({ ...f.reply(), profile });
    await f.session.refresh();
    assert.equal(f.session.state.profile.current, 'stairs');
    assert.ok(f.session.state.profileObservedAt > first);
    assert.equal(f.session.operationReadiness.switchPolicy.ready, true);
    f.transport.read = async () => ({ ...f.reply(), profileUnavailable: true });
    await f.session.refresh();
    assert.equal(f.session.state.profile, null);
    assert.equal(f.session.operationReadiness.switchPolicy.ready, false);
  } finally { await f.session.disconnect(); }
});

test('selected recovery blocks normal enable, locomotion and policy actions but keeps disable', async () => {
  const f = fixture({ current: 'flat', available: ['flat'], descriptions: [], currentDescription: '', activeModeId: 'recovery' });
  try {
    await f.session.connect(endpoint, 'fixture');
    assert.equal(f.session.operationReadiness.enableMotor.ready, false);
    assert.equal(f.session.operationReadiness.switchPolicy.ready, false);
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh();
    assert.equal(f.session.canAcquire, false);
    assert.equal(f.session.operationReadiness.disableMotor.ready, true);
    assert.equal(f.session.runtimeState.recoveryMode.selected, true);
  } finally { await f.session.disconnect(); }
});

test('recovery capability cannot be dispatched as a normal profile switch', async () => {
  const f = fixture({ current: 'flat-id', available: ['flat-id', 'recovery-id'],
    descriptions: ['flat: W5', 'recovery: 自起'], currentDescription: 'flat: W5' });
  try {
    await f.session.connect(endpoint, 'fixture');
    await assert.rejects(f.session.action('switch-profile', 'recovery-id'), /策略已不可用/);
    assert.equal(f.calls.some(call => call[0] === 'action'), false);
  } finally { await f.session.disconnect(); }
});

test('explicit action rejections retire intent and retain a freshly verified channel', async t => {
  t.mock.method(console, 'info', () => {});
  for (const [code, message] of [['unimplemented', /未开放此操作/], ['precondition', /状态不允许/]]) {
    const f = fixture();
    try {
      await f.session.connect(endpoint, 'fixture');
      f.transport.action = async () => { throw { code, message: 'private details' }; };
      await assert.rejects(f.session.action('enable'), error => {
        assert.equal(error.code, code); assert.match(error.message, message);
        assert.doesNotMatch(error.message, /private details/); return true;
      });
      assert.match(f.session.state.error, message);
      assert.doesNotMatch(f.session.state.error, /private|断开|中断/);
      assert.equal(f.session.state.connected, true);
      assert.equal(f.session.state.phase, 'ready');
      assert.equal(f.session.state.leaseActive, false);
      assert.equal(f.session.state.manualPrepared, false);
      assert.equal(f.calls.filter(call => call[0] === 'interrupt').length, 1);
      assert.equal(f.calls.filter(call => call[0] === 'read').length, 1);
      assert.equal(f.calls.some(call => call[0] === 'close'), false);
    } finally { await f.session.disconnect(); }
  }
});

test('action timeout still closes an uncertain transport without retrying the action', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    let attempts = 0;
    f.transport.action = async () => { attempts++; throw { code: 'timeout' }; };
    await assert.rejects(f.session.action('enable'), /请求超时/);
    assert.equal(attempts, 1);
    assert.equal(f.session.state.connected, false);
    assert.equal(f.calls.filter(call => call[0] === 'close').length, 1);
  } finally { await f.session.disconnect(); }
});

test('rejected action cannot revive an armed movement or its pending target', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    await f.session.drive({ x: 0, y: -.8 });
    let attempts = 0;
    f.transport.action = async () => { attempts++; throw { code: 'precondition' }; };
    await assert.rejects(f.session.action('sit-down'), /状态不允许/);
    const count = f.calls.filter(call => call[0] === 'input').length;
    await f.session.drive({ x: 0, y: -.8 }); await f.session.refresh();
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.state.leaseActive, false);
    assert.equal(f.session.state.manualPrepared, false);
    assert.equal(f.session.canUseManualControl, false);
    assert.equal(f.calls.filter(call => call[0] === 'input').length, count);
    assert.equal(f.calls.filter(call => call[0] === 'acquire').length, 1);
    assert.equal(attempts, 1);
  } finally { await f.session.disconnect(); }
});

test('rejection recovery fails closed on unconfirmed stop, read failure or residual own authority', async t => {
  t.mock.method(console, 'info', () => {});
  for (const scenario of ['stop', 'read', 'lease']) {
    const f = fixture();
    try {
      await f.session.connect(endpoint, 'fixture');
      f.transport.action = async () => { throw { code: 'precondition' }; };
      if (scenario === 'stop') f.transport.interrupt = async () => { throw { code: 'stop_unconfirmed' }; };
      if (scenario === 'read') f.transport.read = async () => { throw { code: 'unavailable' }; };
      if (scenario === 'lease') f.transport.read = async () => f.reply({ leaseActive: true, leaseOwnerMatched: true });
      await assert.rejects(f.session.action('enable'), error => {
        assert.equal(error.code, scenario === 'read' ? 'unavailable' : 'stop_unconfirmed');
        assert.match(error.message, scenario === 'read' ? /控制已断开/ : /停止请求未确认/); return true;
      });
      assert.equal(f.session.state.connected, false, scenario);
      assert.equal(f.session.state.leaseActive, false, scenario);
      assert.equal(f.calls.filter(call => call[0] === 'close').length, 1, scenario);
    } finally { await f.session.disconnect(); }
  }
});

test('action errors expose only whitelisted codes and fixed messages', async t => {
  t.mock.method(console, 'info', () => {});
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.transport.action = async () => { throw { code: 'private\ncode', message: 'private-message' }; };
    await assert.rejects(f.session.action('enable'), error => {
      assert.equal(error.code, 'unknown');
      assert.equal(error.message, '控制已断开，请重新连接'); return true;
    });
  } finally { await f.session.disconnect(); }
});

test('late rejection status cannot publish into a replacement connection', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.transport.action = async () => { throw { code: 'precondition' }; };
    let finishRead;
    f.transport.read = () => new Promise(resolve => { finishRead = () => resolve(f.reply({ status: status({ criticalMotorFault: true }) })); });
    const action = f.session.action('enable');
    const rejected = assert.rejects(action, /状态不允许/);
    await tick(); assert.equal(typeof finishRead, 'function');
    await f.session.disconnect();
    await f.session.connect({ ...endpoint, host: '192.0.2.2' }, 'other');
    finishRead(); await rejected;
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.state.status.criticalMotorFault, false);
    assert.equal(f.session.state.error, null);
  } finally { await f.session.disconnect(); }
});

test('rejected profile switch invalidates unrefreshed policy metadata without reconnecting', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.transport.action = async () => { throw { code: 'precondition' }; };
    await assert.rejects(f.session.action('switch-profile', 'stairs'), /状态不允许/);
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.state.profile, null);
    assert.equal(f.session.operationReadiness.switchPolicy.ready, false);
  } finally { await f.session.disconnect(); }
});

test('a nonbusy input failure logs only one fixed sanitized record and still retires authority', async t => {
  const lines = []; t.mock.method(console, 'info', text => lines.push(text));
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    f.transport.input = async () => { throw { code: 'stale_input', message: 'private-message', token: 'private-token', host: 'private-host' }; };
    await f.session.drive({ x: 0, y: -.4 }); await f.session.drive({ x: 0, y: -.8 });
    assert.equal(f.session.state.phase, 'error'); assert.equal(f.session.state.leaseActive, false);
    assert.equal(lines.length, 1);
    assert.equal(lines[0], 'DOSO_CONTROL_FAILURE code=stale_input phase=armed seq=1 inputAgeMs=0');
    assert.equal(f.calls.filter(call => call[0] === 'interrupt').length, 1);
    assert.equal(f.calls.filter(call => call[0] === 'close').length, 1);
  } finally { await f.session.disconnect(); }
});

test('an unknown failure code cannot inject log contents and logger exceptions cannot prevent cleanup', async t => {
  const lines = []; const logger = t.mock.method(console, 'info', text => lines.push(text));
  for (const throws of [false, true]) {
    const f = fixture();
    try {
      await f.session.connect(endpoint, 'fixture');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
      logger.mock.mockImplementation(text => { lines.push(text); if (throws) throw new Error('private logger'); });
      f.transport.input = async () => { throw { code: 'private\ncode', message: 'private-message' }; };
      await f.session.drive({ x: 0, y: -.4 });
      assert.equal(f.session.state.phase, 'error'); assert.equal(f.session.state.leaseActive, false);
      assert.equal(f.calls.filter(call => call[0] === 'interrupt').length, 1);
      assert.equal(f.calls.filter(call => call[0] === 'close').length, 1);
    } finally { await f.session.disconnect(); }
  }
  assert.deepEqual(lines, Array(2).fill('DOSO_CONTROL_FAILURE code=unknown phase=armed seq=1 inputAgeMs=0'));
});

test('an input ACK mismatch has its own diagnostic code and is never retried', async t => {
  const lines = []; t.mock.method(console, 'info', text => lines.push(text));
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    const input = f.transport.input;
    f.transport.input = async (...args) => ({ ...await input(...args), sequence: 999 });
    await f.session.drive({ x: 0, y: -.4 });
    assert.equal(f.calls.filter(call => call[0] === 'input').length, 1);
    assert.equal(f.session.state.phase, 'error'); assert.equal(f.session.state.leaseActive, false);
    assert.deepEqual(lines, ['DOSO_CONTROL_FAILURE code=ack_mismatch phase=armed seq=1 inputAgeMs=0']);
  } finally { await f.session.disconnect(); }
});

test('busy outside the input dispatch path still retires the session', async t => {
  const lines = []; t.mock.method(console, 'info', text => lines.push(text));
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    f.transport.read = async () => { throw { code: 'busy' }; };
    await f.session.refresh();
    assert.equal(f.session.state.phase, 'error'); assert.equal(f.session.state.leaseActive, false);
    assert.equal(f.calls.filter(call => call[0] === 'interrupt').length, 1);
    assert.equal(f.calls.filter(call => call[0] === 'close').length, 1);
    assert.deepEqual(lines, ['DOSO_CONTROL_FAILURE code=busy phase=armed seq=1 inputAgeMs=1000']);
  } finally { await f.session.disconnect(); }
});

test('dispatched input failures never retry the target or reacquire control', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  t.mock.method(console, 'info', () => {});
  for (const code of ['timeout', 'unavailable', 'command_rejected', 'not_armed']) {
    const f = fixture(); let attempts = 0;
    try {
      await f.session.connect(endpoint, 'fixture');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
      f.transport.input = async () => { attempts++; throw { code }; };
      await f.session.drive({ x: 0, y: -.4 });
      f.advance(200); t.mock.timers.tick(200); await tick();
      await f.session.drive({ x: 0, y: -.8 });
      assert.equal(attempts, 1, code); assert.equal(f.session.state.leaseActive, false, code);
      assert.equal(f.calls.filter(call => call[0] === 'acquire').length, 1, code);
      assert.equal(f.calls.filter(call => call[0] === 'interrupt').length, 1, code);
    } finally { await f.session.disconnect(); }
  }
});

test('latest motion replaces only the pending target and retains the physical sample time', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  for (const physical of [false, true]) {
    const f = fixture(); const timestamps = []; let finish;
    try {
      await f.session.connect(endpoint, 'fixture');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
      const input = f.transport.input;
      f.transport.input = async (...args) => {
        timestamps.push(args[4]); const reply = await input(...args);
        return timestamps.length === 1 ? new Promise(resolve => { finish = () => resolve(reply); }) : reply;
      };
      const first = f.session.sticks({ x: 0, y: -.2 }, { x: 0, y: 0 }, physical ? 900 : undefined); await tick();
      f.advance(10); await f.session.sticks({ x: 0, y: -.4 }, { x: .2, y: 0 }, physical ? 910 : undefined);
      f.advance(10); await f.session.sticks({ x: .5, y: -.8 }, { x: -.5, y: 0 }, physical ? 920 : undefined);
      assert.equal(f.calls.filter(call => call[0] === 'input').length, 1);
      finish(); await first;
      assert.equal(f.calls.filter(call => call[0] === 'input').length, 1, 'ACK completion cannot dispatch queued input');
      t.mock.timers.tick(20); await tick();
      assert.deepEqual(f.calls.filter(call => call[0] === 'input'), [
        ['input', .2, 0, 0], ['input', .8, -.5, .5],
      ]);
      assert.deepEqual(timestamps, physical ? [900, 920] : [undefined, undefined]);
      assert.equal(f.session.state.sequence, 3, 'overwritten source targets must not consume wire sequence numbers');
    } finally { await f.session.disconnect(); }
  }
});

test('latest motion expires while waiting for ACK instead of receiving a new timestamp', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture(); let finish;
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    const input = f.transport.input;
    f.transport.input = async (...args) => { const reply = await input(...args); return new Promise(resolve => { finish = () => resolve(reply); }); };
    const first = f.session.drive({ x: 0, y: -.2 }); await tick();
    f.advance(10); await f.session.drive({ x: 0, y: -.8 }); f.advance(151);
    finish(); await first;
    t.mock.timers.tick(20); await tick();
    assert.equal(f.calls.filter(call => call[0] === 'input').length, 1);
    assert.equal(f.session.state.leaseActive, false);
    assert.ok(f.calls.some(call => call[0] === 'interrupt'));
  } finally { await f.session.disconnect(); }
});

test('latest motion is discarded when the preceding ACK rejects sequence or authority', async () => {
  for (const rejected of ['sequence', 'lease']) {
    const f = fixture(); let finish;
    try {
      await f.session.connect(endpoint, 'fixture');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
      const input = f.transport.input;
      f.transport.input = async (...args) => {
        const reply = await input(...args);
        return new Promise(resolve => { finish = () => resolve(rejected === 'sequence'
          ? { ...reply, sequence: 999 } : { ...reply, leaseActive: false }); });
      };
      const first = f.session.drive({ x: 0, y: -.2 }); await tick();
      await f.session.drive({ x: 0, y: -.8 }); finish(); await first;
      assert.equal(f.calls.filter(call => call[0] === 'input').length, 1, rejected);
      assert.equal(f.session.state.phase, 'error', rejected);
      assert.equal(f.session.state.leaseActive, false, rejected);
    } finally { await f.session.disconnect(); }
  }
});

test('latest motion retains each contributing touch axis age while waiting', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture(); let finish;
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    const input = f.transport.input;
    f.transport.input = async (...args) => { const reply = await input(...args); return new Promise(resolve => { finish = () => resolve(reply); }); };
    const first = f.session.drive({ x: 0, y: -.2 }); await tick();
    f.advance(100); await f.session.turn({ x: .5, y: 0 }); f.advance(60);
    finish(); await first;
    t.mock.timers.tick(20); await tick();
    assert.equal(f.calls.filter(call => call[0] === 'input').length, 1);
    assert.equal(f.session.state.leaseActive, false, 'a recent turn must not renew the older nonzero drive axis');
  } finally { await f.session.disconnect(); }
});

test('latest motion after a status read sends only the newest still-authorized target', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  for (const revoked of [false, true]) {
    const f = fixture(); let finish;
    try {
      await f.session.connect(endpoint, 'fixture');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
      f.transport.read = () => new Promise(resolve => { finish = () => resolve(f.reply()); });
      const read = f.session.refresh();
      await f.session.sticks({ x: 0, y: -.2 }, { x: 0, y: 0 }, 900);
      await f.session.sticks({ x: 0, y: -.8 }, { x: -.5, y: 0 }, 920);
      assert.equal(f.calls.some(call => call[0] === 'input'), false);
      if (revoked) await f.transport.interrupt();
      finish(); await read;
      assert.equal(f.calls.some(call => call[0] === 'input'), false, 'read completion cannot dispatch queued input');
      f.advance(20); t.mock.timers.tick(20); await tick();
      assert.deepEqual(f.calls.filter(call => call[0] === 'input'), revoked ? [] : [['input', .8, 0, .5]]);
    } finally { await f.session.disconnect(); }
  }
});

test('latest motion is cleared by neutral, retirement and replacement before a late ACK', async () => {
  for (const cancel of ['neutral', 'interrupt', 'disconnect', 'replace']) {
    const f = fixture(); let finish;
    try {
      await f.session.connect(endpoint, 'fixture');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
      const input = f.transport.input;
      f.transport.input = async (...args) => { const reply = await input(...args); return new Promise(resolve => { finish = () => resolve(reply); }); };
      const first = f.session.drive({ x: 0, y: -.2 }); await tick();
      await f.session.drive({ x: 0, y: -.8 });
      if (cancel === 'neutral') await f.session.drive({ x: 0, y: 0 });
      else if (cancel === 'replace') await f.session.connect(endpoint, 'replacement');
      else await f.session[cancel]();
      finish(); await first;
      assert.equal(f.calls.filter(call => call[0] === 'input').length, 1, cancel);
      assert.equal(f.session.state.leaseActive, false, cancel);
    } finally { await f.session.disconnect(); }
  }
});

test('latest motion cannot survive a protected action queued behind a status read', async () => {
  const f = fixture(); let finish;
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    f.transport.read = () => new Promise(resolve => { finish = () => resolve(f.reply()); });
    const read = f.session.refresh();
    await f.session.drive({ x: 0, y: -.8 });
    const action = f.session.action('disable'); finish(); await read; await action;
    assert.equal(f.calls.some(call => call[0] === 'input'), false);
    assert.equal(f.session.state.status.motorOutputEnabled, false);
  } finally { await f.session.disconnect(); }
});

test('latest motion expiry after polling publishes an unconfirmed stop without rejecting the poll', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture(); let finish;
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    f.transport.read = () => new Promise(resolve => { finish = () => resolve(f.reply()); });
    const read = f.session.refresh(); await f.session.drive({ x: 0, y: -.8 }); f.advance(151);
    f.transport.interrupt = async () => { throw { code: 'stop_unconfirmed' }; };
    finish(); await assert.doesNotReject(read);
    t.mock.timers.tick(20); await tick();
    assert.equal(f.calls.some(call => call[0] === 'input'), false);
    assert.equal(f.session.state.phase, 'error');
    assert.match(f.session.state.error, /停止请求未确认/);
    assert.equal(f.session.state.leaseActive, false);
  } finally { await f.session.disconnect(); }
});

test('latest motion neutral interrupts a status read and discards its queued movement', async () => {
  const f = fixture(); let finish;
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    const oldReply = f.reply(); f.transport.read = () => new Promise(resolve => { finish = () => resolve(oldReply); });
    const read = f.session.refresh(); await f.session.drive({ x: 0, y: -.8 });
    await f.session.drive({ x: 0, y: 0 });
    assert.equal(f.session.state.leaseActive, false, 'neutral must not wait behind the status RPC');
    finish(); await read;
    assert.equal(f.calls.filter(call => call[0] === 'input').length, 0);
    assert.equal(f.session.state.leaseActive, false);
  } finally { await f.session.disconnect(); }
});

test('20ms held neutral stays armed across a pending status read and uses the next live sample', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture(); let finish;
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    f.transport.read = () => new Promise(resolve => { finish = () => resolve(f.reply()); });
    const reading = f.session.refresh();
    const held = setInterval(() => { void f.session.drive({ x: 0, y: 0 }); }, 20);
    try {
      for (let sample = 0; sample < 12; sample++) { f.advance(20); t.mock.timers.tick(20); await tick(); }
      assert.equal(f.calls.some(call => call[0] === 'interrupt'), false);
      assert.equal(f.session.state.leaseActive, true);
      assert.equal(f.calls.filter(call => call[0] === 'input').length, 0);
      finish(); await reading;
      assert.equal(f.calls.filter(call => call[0] === 'input').length, 0, 'read completion cannot replay the cached neutral');
      f.advance(20); t.mock.timers.tick(20); await tick();
      assert.deepEqual(f.calls.filter(call => call[0] === 'input'), [['input', 0, 0, 0]]);
    } finally { clearInterval(held); finish?.(); await reading; }
  } finally { await f.session.disconnect(); }
});

test('20ms held neutral coalesces across a pending zero ACK without releasing or overlapping', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture(); let finish;
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    const input = f.transport.input;
    f.transport.input = async (...args) => {
      const reply = await input(...args);
      return f.calls.filter(call => call[0] === 'input').length === 1
        ? new Promise(resolve => { finish = () => resolve(reply); }) : reply;
    };
    const first = f.session.drive({ x: 0, y: 0 }); await tick();
    const held = setInterval(() => { void f.session.drive({ x: 0, y: 0 }); }, 20);
    try {
      for (let sample = 0; sample < 4; sample++) { f.advance(20); t.mock.timers.tick(20); await tick(); }
      assert.equal(f.calls.some(call => call[0] === 'interrupt'), false);
      assert.equal(f.calls.filter(call => call[0] === 'input').length, 1);
      assert.equal(f.session.state.leaseActive, true);
      finish(); await first;
      assert.equal(f.calls.filter(call => call[0] === 'input').length, 1, 'zero ACK cannot trigger replay');
      f.advance(20); t.mock.timers.tick(20); await tick();
      assert.deepEqual(f.calls.filter(call => call[0] === 'input'), [['input', 0, 0, 0], ['input', 0, 0, 0]]);
      assert.equal(f.session.state.leaseActive, true);
    } finally { clearInterval(held); finish?.(); await first; }
  } finally { await f.session.disconnect(); }
});

test('the live control session preserves advertised terrain slots and dispatches actual model IDs', async () => {
  const f = fixture({ current: 'w5_89999', available: ['w5_89999', 'cts_v39_61128'],
    descriptions: ['flat: W5', 'stairs: CTS'], currentDescription: 'flat: W5' });
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    const state = f.session.runtimeState;
    assert.deepEqual(state.currentPolicy, { id: 'w5_89999', label: 'flat: W5' });
    assert.deepEqual(state.policyOptions, [
      { id: 'w5_89999', label: 'flat: W5', terrainModeId: 'flat' },
      { id: 'cts_v39_61128', label: 'stairs: CTS', terrainModeId: 'stairs' },
    ]);
    assert.equal(state.terrainMode.current, 'flat');
    assert.equal(state.terrainMode.source, 'device');
    assert.deepEqual(getControlTerrainModeOptions(state).map(option => option.id), ['flat', 'stairs']);
    assert.deepEqual(getControlTerrainPolicies(state).map(option => option.profileId), ['w5_89999', 'cts_v39_61128', null, null, null, null]);
    await f.session.action('switch-profile', 'cts_v39_61128');
    assert.deepEqual(f.calls.find(call => call[0] === 'action'), ['action', 'switch-profile', 'cts_v39_61128']);
    f.advance(1500);
    assert.equal(f.session.runtimeState.currentPolicy, null);
    assert.deepEqual(f.session.runtimeState.policyOptions, []);
    assert.equal(f.session.runtimeState.terrainMode, undefined);
    assert.deepEqual(getControlTerrainModeOptions(f.session.runtimeState), []);
  } finally { f.session.dispose(); }
});

test('the live control session does not select or offer an ambiguous terrain slot', async () => {
  const f = fixture({ current: 'w5_89999', available: ['w5_89999', 'w5_other', 'cts_v39_61128'],
    descriptions: ['flat: W5', 'flat: Other', 'stairs: CTS'], currentDescription: 'flat: W5' });
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    const state = f.session.runtimeState;
    assert.equal(state.terrainMode.current, null);
    assert.deepEqual(getControlTerrainModeOptions(state).map(option => option.id), ['stairs']);
    assert.equal(getControlTerrainPolicies(state).find(option => option.id === 'flat').profileId, null);
  } finally { f.session.dispose(); }
});

test('Walking never claims standing before StandUp, allows stationary switch/stand under own idle lease, and blocks remote lease', async () => {
  const f = fixture();
  f.set({ fsmKind: 'walking', motorOutputEnabled: true, grpcLeaseActive: true, owner: 'grpc' });
  await f.session.connect(endpoint, 'doso-g20@robot');
  assert.equal(f.session.runtimeState.posture, 'unknown', 'Walking must not complete a fixed-pose stand');
  assert.equal(f.session.operationReadiness.stand.ready, false, 'remote lease blocks stand');
  assert.equal(f.session.operationReadiness.switchPolicy.ready, false, 'remote lease blocks profile switch');
  await assert.rejects(f.session.action('stand-up'), /不允许/);
  f.set({ fsmKind: 'walking', motorOutputEnabled: true, grpcLeaseActive: false, owner: 'none' });
  await f.session.refresh();
  await f.session.acquire();
  assert.equal(f.session.operationReadiness.stand.ready, true, 'own stationary lease yields cleanly for stand');
  assert.equal(f.session.operationReadiness.switchPolicy.ready, true, 'own stationary lease yields cleanly for mode switch');
  await f.session.interrupt();
  await f.session.refresh();
  assert.equal(f.session.operationReadiness.stand.ready, true);
  assert.equal(f.calls.some(call => call[0] === 'action'), false);
  await f.session.action('stand-up');
  assert.deepEqual(f.calls.filter(call => call[0] === 'action'), [['action', 'stand-up', undefined]]);
  assert.equal(f.session.state.status.fsmKind, 'transitioning');
  assert.equal(f.session.runtimeState.posture, 'unknown');
  f.set({ fsmKind: 'walking' }); await f.session.refresh();
  assert.equal(f.session.runtimeState.posture, 'unknown', 'a delayed Walking reply is not completion');
  f.set({ fsmKind: 'standing' }); await f.session.refresh();
  assert.equal(f.session.runtimeState.posture, 'standing');
  f.session.dispose();
});

test('Walking stand retains motor, lease, local-owner, fault, freshness and busy gates', async () => {
  for (const patch of [{ motorOutputEnabled: false }, { grpcLeaseActive: true }, { owner: 'yunzhuo' },
    { criticalMotorFault: true }, { fsmKind: 'transitioning' }, { fsmKind: 'standing' }]) {
    const f = fixture();
    f.set({ fsmKind: 'walking', motorOutputEnabled: true, ...patch });
    await f.session.connect(endpoint, 'doso-g20@robot');
    assert.equal(f.session.operationReadiness.stand.ready, false, JSON.stringify(patch));
    await assert.rejects(f.session.action('stand-up'), /不允许/);
    assert.equal(f.calls.some(call => call[0] === 'action'), false);
    f.session.dispose();
  }
  const f = fixture();
  f.set({ fsmKind: 'walking', motorOutputEnabled: true });
  await f.session.connect(endpoint, 'doso-g20@robot');
  f.advance(1500);
  assert.equal(f.session.operationReadiness.stand.ready, false);
  await assert.rejects(f.session.action('stand-up'), /不允许/);
  f.transport.read = async () => ({ ...f.reply(), profile: { current: 'flat', available: ['flat'], descriptions: [], currentDescription: '' } });
  await f.session.refresh();
  let finish;
  f.transport.action = () => new Promise(resolve => { finish = resolve; });
  const action = f.session.action('stand-up');
  assert.equal(f.session.operationReadiness.stand.ready, false);
  await assert.rejects(f.session.action('stand-up'), /上一项操作/);
  finish(f.reply()); await action;
  f.session.dispose();
});

test('a blocked status read publishes expiry once without renewing telemetry or stale policy', async () => {
  const f = fixture(); let finishRead; let changes = 0;
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh();
    assert.equal(f.session.prepareManualControl(), true);
    f.transport.read = () => new Promise(resolve => { finishRead = () => resolve(f.reply()); });
    const reading = f.session.refresh();
    const unsubscribe = f.session.subscribe(() => { changes++; });
    f.advance(1499); await f.session.refresh();
    assert.equal(changes, 0);
    f.advance(1); await f.session.refresh();
    assert.equal(changes, 1, 'the next existing poll must notify the UI even while a read is blocked');
    assert.equal(f.session.state.connected, true, 'expired telemetry does not prove the transport disconnected');
    assert.equal(f.session.state.status, null);
    assert.equal(f.session.state.profile, null);
    assert.equal(f.session.state.observedAt, null);
    assert.equal(f.session.state.manualPrepared, false);
    assert.equal(f.session.runtimeState.motorState, 'unknown', 'unknown must never be reported as disabled');
    assert.equal(f.session.runtimeState.currentPolicy, null);
    assert.equal(f.session.canAcquire, false);
    assert.equal(f.session.operationReadiness.sit.ready, false);
    await f.session.refresh();
    assert.equal(changes, 1, 'repeated polls must not publish the same expiry again');
    finishRead(); await reading;
    assert.equal(changes, 2);
    assert.equal(f.session.runtimeState.motorState, 'enabled');
    assert.equal(f.session.state.observedAt, 2500);
    assert.equal(f.session.runtimeState.currentPolicy, null, 'status-only replies cannot renew an expired profile');
    assert.equal(f.session.state.manualPrepared, false, 'a new observation must not restore prepared control');
    unsubscribe();
  } finally { await f.session.disconnect(); }
});

test('telemetry expiry preserves an outstanding action until its real reply', async () => {
  const f = fixture(); let finishAction; let changes = 0;
  try {
    await f.session.connect(endpoint, 'fixture');
    f.transport.action = () => new Promise(resolve => { finishAction = () => resolve(f.reply()); });
    const action = f.session.action('enable');
    const unsubscribe = f.session.subscribe(() => { changes++; });
    f.advance(1500); await f.session.refresh();
    assert.equal(changes, 1);
    assert.equal(f.session.state.phase, 'operating');
    assert.equal(f.session.runtimeState.controlLink, 'connected', 'an active action still owns its channel');
    assert.equal(f.session.runtimeState.motorState, 'unknown');
    assert.equal(f.session.operationReadiness.enableMotor.ready, false);
    await assert.rejects(f.session.action('enable'), /上一项操作/);
    f.set({ motorOutputEnabled: true }); finishAction(); await action;
    assert.equal(f.session.state.phase, 'ready');
    assert.equal(f.session.runtimeState.motorState, 'enabled');
    unsubscribe();
  } finally { await f.session.disconnect(); }
});

test('a late expired read cannot restore telemetry after connection replacement', async () => {
  const f = fixture(); let finishRead;
  try {
    await f.session.connect(endpoint, 'fixture');
    const oldReply = f.reply({ status: status({ fsmKind: 'standing', motorOutputEnabled: true }) });
    f.transport.read = () => new Promise(resolve => { finishRead = () => resolve(oldReply); });
    const reading = f.session.refresh();
    f.advance(1500); await f.session.refresh();
    assert.equal(f.session.state.status, null);
    assert.equal(await f.session.connect(endpoint, 'fixture'), true);
    const replacement = f.session.state;
    finishRead(); await reading;
    assert.equal(f.session.state, replacement);
    assert.equal(f.session.runtimeState.motorState, 'disabled');
    assert.equal(f.session.state.status.fsmKind, 'grounded');
  } finally { await f.session.disconnect(); }
});

test('an outstanding motor action keeps its channel while stale telemetry stays unknown and cannot authorize motion', async () => {
  const f = fixture();
  await f.session.connect(endpoint, 'doso-g20@robot');
  let finish;
  f.transport.action = () => new Promise(resolve => { finish = resolve; });
  const action = f.session.action('enable');
  f.advance(1501);
  assert.equal(f.session.runtimeState.controlLink, 'connected');
  assert.equal(f.session.runtimeState.motorState, 'unknown');
  assert.equal(f.session.canAcquire, false);
  assert.equal(f.session.operationReadiness.stand.ready, false);
  f.set({ motorOutputEnabled: true }); finish(f.reply()); await action;
  assert.equal(f.session.runtimeState.motorState, 'enabled');
  f.advance(1501);
  assert.equal(f.session.runtimeState.controlLink, 'disconnected', 'ordinary stale reads still invalidate results');
  f.session.dispose();
});

test('a motor action owns the whole read wait and native transaction without admitting another action, acquire or input', async () => {
  const f = fixture();
  await f.session.connect(endpoint, 'doso-g20@robot');
  let finishRead, finishAction, dispatched = 0;
  f.transport.read = () => new Promise(resolve => { finishRead = () => resolve(f.reply()); });
  const originalAction = f.transport.action;
  f.transport.action = (...args) => { dispatched++; return new Promise(resolve => {
    finishAction = async () => resolve(await originalAction(...args));
  }); };
  const reading = f.session.refresh();
  const action = f.session.action('enable');
  f.advance(1501);
  assert.equal(f.session.state.phase, 'operating');
  assert.equal(f.session.runtimeState.controlLink, 'connected');
  assert.equal(f.session.runtimeState.motorState, 'unknown');
  await assert.rejects(f.session.action('enable'), /上一项操作/);
  await f.session.acquire();
  await f.session.sticks({ x: .5, y: -.5 }, { x: .5, y: 0 });
  assert.equal(dispatched, 0);
  assert.equal(f.calls.some(call => call[0] === 'acquire' || call[0] === 'input'), false);
  finishRead(); await reading; await tick();
  assert.equal(dispatched, 1);
  assert.equal(f.session.state.phase, 'operating', 'read completion cannot retire the action phase');
  f.advance(1501);
  assert.equal(f.session.runtimeState.controlLink, 'connected');
  assert.equal(f.session.runtimeState.motorState, 'unknown');
  assert.equal(f.session.operationReadiness.stand.ready, false);
  await finishAction(); await action;
  assert.equal(f.session.state.phase, 'ready');
  assert.equal(f.session.runtimeState.motorState, 'enabled');
  f.session.dispose();
});

test('interrupt, disconnect and disposal cancel a queued motor action before the old read can dispatch it', async () => {
  for (const cancel of ['interrupt', 'disconnect', 'dispose']) {
    const f = fixture();
    await f.session.connect(endpoint, 'doso-g20@robot');
    let finishRead;
    f.transport.read = () => new Promise(resolve => { finishRead = () => resolve(f.reply()); });
    const reading = f.session.refresh();
    const outcome = f.session.action('enable').then(() => 'sent', () => 'cancelled');
    if (cancel === 'dispose') f.session.dispose(); else await f.session[cancel]();
    finishRead(); await reading;
    assert.equal(await outcome, 'cancelled', cancel);
    assert.equal(f.calls.some(call => call[0] === 'action'), false, cancel);
    assert.equal(f.calls.some(call => call[0] === (cancel === 'interrupt' ? 'interrupt' : 'close')), true,
      'queued JS action is fenced before native cancellation or channel close');
    f.session.dispose();
  }
});

test('a queued action rechecks the returned device state without disconnecting a valid channel on precondition failure', async () => {
  const f = fixture();
  await f.session.connect(endpoint, 'doso-g20@robot');
  let finishRead;
  f.transport.read = () => new Promise(resolve => { finishRead = () => resolve(f.reply()); });
  const reading = f.session.refresh();
  const action = f.session.action('enable');
  const rejected = assert.rejects(action, /机器狗当前状态不允许/);
  f.set({ criticalMotorFault: true }); finishRead(); await reading; await rejected;
  assert.equal(f.calls.some(call => call[0] === 'action'), false);
  assert.equal(f.session.state.connected, true);
  assert.equal(f.session.state.phase, 'ready');
  assert.equal(f.session.operationReadiness.enableMotor.ready, false);
  f.session.dispose();
});

test('a cancelled queued action cannot release the replacement action transaction', async () => {
  const f = fixture();
  await f.session.connect(endpoint, 'doso-g20@robot');
  let finishRead, finishAction;
  f.transport.read = () => new Promise(resolve => { finishRead = () => resolve(f.reply()); });
  const reading = f.session.refresh();
  const first = f.session.action('enable').then(() => 'sent', () => 'cancelled');
  await f.session.interrupt();
  const originalAction = f.transport.action;
  f.transport.action = (...args) => new Promise(resolve => { finishAction = async () => resolve(await originalAction(...args)); });
  const second = f.session.action('enable');
  finishRead(); await reading; await tick();
  assert.equal(await first, 'cancelled');
  assert.equal(f.session.state.phase, 'operating');
  await assert.rejects(f.session.action('enable'), /上一项操作/);
  await finishAction(); await second;
  assert.equal(f.calls.filter(call => call[0] === 'action').length, 1);
  assert.equal(f.session.runtimeState.motorState, 'enabled');
  f.session.dispose();
});

test('synchronous cancellation during the dispatch notification prevents the native motor action', async () => {
  for (const cancel of ['interrupt', 'disconnect']) {
    const f = fixture();
    await f.session.connect(endpoint, 'doso-g20@robot');
    let operating = 0, cancelling;
    const unsubscribe = f.session.subscribe(() => {
      if (f.session.state.phase === 'operating' && ++operating === 2) cancelling = f.session[cancel]();
    });
    await assert.rejects(f.session.action('enable'), /控制连接已变化/);
    await cancelling;
    assert.equal(f.calls.some(call => call[0] === 'action'), false, cancel);
    assert.equal(f.calls.some(call => call[0] === (cancel === 'interrupt' ? 'interrupt' : 'close')), true, cancel);
    unsubscribe(); f.session.dispose();
  }
});

test('status freshness is rechecked after the dispatch notification', async () => {
  const f = fixture();
  await f.session.connect(endpoint, 'doso-g20@robot');
  let operating = 0;
  const unsubscribe = f.session.subscribe(() => {
    if (f.session.state.phase === 'operating' && ++operating === 2) f.advance(1501);
  });
  await assert.rejects(f.session.action('enable'), /机器狗当前状态不允许/);
  assert.equal(f.calls.some(call => call[0] === 'action'), false);
  unsubscribe(); f.session.dispose();
});

test('completed connect, acquire and interrupt notifications cannot release a newly started action transaction', async () => {
  for (const previous of ['connect', 'acquire', 'interrupt']) {
    const f = fixture();
    if (previous !== 'connect') {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh();
      if (previous === 'interrupt') await f.session.acquire();
    }
    let started = false, finishAction, pending, dispatched = 0;
    const originalAction = f.transport.action;
    f.transport.action = (...args) => { dispatched++; return new Promise(resolve => {
      finishAction = async () => resolve(await originalAction(...args));
    }); };
    const actionName = previous === 'connect' ? 'enable' : 'disable';
    const unsubscribe = f.session.subscribe(() => {
      const completed = previous === 'acquire' ? f.session.state.phase === 'armed' : f.session.state.phase === 'ready';
      if (completed && !started) { started = true; pending = f.session.action(actionName); }
    });
    if (previous === 'connect') await f.session.connect(endpoint, 'doso-g20@robot'); else await f.session[previous]();
    assert.equal(dispatched, 1, previous);
    assert.equal(f.session.state.phase, 'operating', previous);
    assert.equal(f.session.canAcquire, false, previous);
    assert.equal(f.session.canUseManualControl, false, previous);
    await assert.rejects(f.session.action(actionName), /上一项操作/, previous);
    assert.equal(dispatched, 1, previous);
    await finishAction(); await pending;
    unsubscribe(); f.session.dispose();
  }
});

test('explicit LAN channel retains lease ACK safety without claiming authenticated principal or automatically moving', async () => {
  const f = fixture();
  const originalOpen = f.transport.open;
  f.transport.open = async (...args) => ({ ...await originalOpen(...args), transport: 'grpc-lan', mutualTlsVerified: false, clientIdentitySelected: false, leaseOwnerMatched: false });
  for (const name of ['read', 'action', 'acquire', 'input', 'interrupt']) {
    const original = f.transport[name];
    f.transport[name] = async (...args) => { const reply = await original(...args); return { ...reply, principalVerified: false, leaseOwnerMatched: reply.leaseActive }; };
  }
  assert.equal(await f.session.connect({ host: '192.168.66.64', port: 13145, transport: 'lan-dev' }, ''), true);
  assert.equal(f.session.state.transport, 'grpc-lan'); assert.equal(f.session.state.mutualTlsVerified, false);
  assert.equal(f.session.state.principalVerified, false); assert.equal(f.calls.length, 1);
  await f.session.action('enable'); f.set({ fsmKind: 'standing', transition: 'none' }); await f.session.refresh();
  await f.session.acquire();
  assert.equal(f.session.canUseManualControl, true); assert.equal(f.session.state.leaseOwnerMatched, true);
  assert.equal(f.session.state.principalVerified, false);
  const input = f.transport.input;
  f.transport.input = async (...args) => ({ ...await input(...args), leaseOwnerMatched: false });
  await f.session.drive({ x: 0, y: -0.5 });
  assert.equal(f.session.state.connected, false, 'wrong owner ACK retires the channel');
  assert.equal(f.session.canUseManualControl, false);
  f.session.dispose();
});

test('TLS cannot acquire or retain a lease solely from an owner match without authenticated principal', async () => {
  for (const stage of ['acquire', 'input', 'read']) {
    const f = fixture();
    await f.session.connect(endpoint, 'doso-g20@robot');
    await f.session.action('enable'); f.set({ fsmKind: 'standing', transition: 'none' }); await f.session.refresh();
    const original = f.transport[stage];
    f.transport[stage] = async (...args) => ({ ...await original(...args), principalVerified: false, leaseOwnerMatched: true });
    if (stage === 'acquire') await f.session.acquire();
    else {
      await f.session.acquire();
      if (stage === 'input') await f.session.drive({ x: 0, y: -0.5 });
      else await f.session.refresh();
    }
    assert.equal(f.session.state.connected, false, stage);
    assert.equal(f.session.canUseManualControl, false, stage);
    f.session.dispose();
  }
});

test('concurrent stop callers await the same unconfirmed result without a hidden retry', async () => {
  const f = fixture();
  await f.session.connect(endpoint, 'doso-g20@robot');
  await f.session.action('enable');
  f.set({ fsmKind: 'standing', transition: 'none' });
  await f.session.refresh(); await f.session.acquire();
  let rejectStop, attempts = 0;
  const stopped = new Promise((resolve, reject) => { rejectStop = reject; });
  f.transport.interrupt = () => { attempts++; return stopped; };
  const first = f.session.interrupt();
  const second = f.session.interrupt();
  rejectStop({ code: 'stop_unconfirmed' });
  const results = await Promise.allSettled([first, second]);
  assert.deepEqual(results.map(result => result.status), ['rejected', 'rejected']);
  assert.equal(attempts, 1, 'an unconfirmed stop is not silently retried during cleanup');
  assert.match(f.session.state.error, /停止请求未确认/);
  assert.equal(f.session.state.connected, false);
  assert.equal(f.session.state.leaseActive, false);
  await assert.rejects(f.session.interrupt(), /停止请求未确认/, 'another diagnostics click cannot turn unknown stop into success');
  assert.equal(attempts, 1);
  await f.session.disconnect();
  assert.match(f.session.state.error, /停止请求未确认/, 'background cleanup cannot erase an unresolved stop');
  await assert.rejects(f.session.interrupt(), /停止请求未确认/);
  f.session.dispose();
});

test('cleanup stop failure remains visible until an explicitly verified reconnect succeeds', async () => {
  const f = fixture();
  await f.session.connect(endpoint, 'doso-g20@robot');
  await f.session.action('enable');
  f.transport.interrupt = async () => { throw { code: 'stop_unconfirmed' }; };
  await f.session.disconnect();
  assert.match(f.session.state.error, /停止请求未确认/);
  await f.session.disconnect();
  assert.match(f.session.state.error, /停止请求未确认/);
  const open = f.transport.open;
  f.transport.open = async () => { throw Error('network'); };
  assert.equal(await f.session.connect(endpoint, 'doso-g20@robot'), false);
  assert.match(f.session.state.error, /停止请求未确认/);
  f.transport.open = open;
  assert.equal(await f.session.connect(endpoint, 'doso-g20@robot'), true);
  assert.equal(f.session.state.error, null);
  f.session.dispose();
});

test('confirmed explicit lease release makes later native channel retirement read-only', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'fixture');
  await f.session.action('enable'); f.set({ fsmKind: 'standing' }); await f.session.refresh(); await f.session.acquire();
  await f.session.interrupt(); const stopCount = f.calls.filter(call => call[0] === 'interrupt').length;
  f.transport.interrupt = async () => { throw { code: 'cancelled' }; };
  await f.session.disconnect();
  assert.equal(f.session.state.error, null); assert.equal(f.session.state.failureCode, null);
  assert.equal(f.calls.filter(call => call[0] === 'interrupt').length, stopCount); f.session.dispose();
});

test('status-failure cleanup records an unconfirmed stop, not only the network error', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  await f.session.action('enable');
  f.transport.read = async () => { throw { code: 'unavailable' }; };
  f.transport.interrupt = async () => { throw { code: 'stop_unconfirmed' }; };
  await f.session.refresh();
  assert.match(f.session.state.error, /停止请求未确认/);
  await f.session.disconnect(); assert.match(f.session.state.error, /停止请求未确认/);
  f.session.dispose();
});

test('a failed replacement open retains the previous connection stop warning', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  await f.session.action('enable');
  f.transport.interrupt = async () => { throw { code: 'stop_unconfirmed' }; };
  f.transport.open = async () => { throw { code: 'unavailable' }; };
  assert.equal(await f.session.connect({ ...endpoint, host: '192.0.2.2' }, 'doso-g20@robot'), false);
  assert.match(f.session.state.error, /停止请求未确认/);
  f.session.dispose();
});

test('repeated disconnects retain late stop failure, while a new verified connection retires it', async () => {
  for (const replace of [false, true]) {
    const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
    await f.session.action('enable');
    let rejectStop;
    f.transport.interrupt = () => new Promise((resolve, reject) => { rejectStop = reject; });
    const closing = f.session.disconnect();
    await f.session.disconnect();
    if (replace) assert.equal(await f.session.connect({ ...endpoint, host: '192.0.2.2' }, 'doso-g20@robot'), true);
    rejectStop({ code: 'stop_unconfirmed' }); await closing;
    if (replace) { assert.equal(f.session.state.error, null); assert.equal(f.session.state.connected, true); }
    else assert.match(f.session.state.error, /停止请求未确认/);
    f.transport.interrupt = async () => f.reply();
    await f.session.disconnect(); f.session.dispose();
  }
});

test('an old stop completion cannot clear the pending stop of a replacement session', async () => {
  const f = fixture();
  await f.session.connect(endpoint, 'doso-g20@robot');
  await f.session.action('enable'); f.set({ fsmKind: 'standing', transition: 'none' });
  await f.session.refresh(); await f.session.acquire();
  const originalStop = f.transport.interrupt;
  let firstResolve, nextResolve, attempts = 0;
  f.transport.interrupt = () => {
    attempts++;
    if (attempts === 1) return new Promise(resolve => { firstResolve = resolve; });
    if (attempts === 3) return new Promise(resolve => { nextResolve = resolve; });
    return originalStop();
  };
  const old = f.session.interrupt();
  await f.session.disconnect();
  const originalOpen = f.transport.open;
  f.transport.open = async (...args) => ({ ...await originalOpen(...args), principalVerified: false, leaseActive: false });
  assert.equal(await f.session.connect({ ...endpoint, host: '192.0.2.2' }, 'doso-g20@robot'), true);
  await f.session.acquire();
  const current = f.session.interrupt();
  assert.equal(attempts, 3);
  firstResolve(f.reply()); await old;
  const duplicate = f.session.interrupt();
  assert.equal(duplicate, current);
  assert.equal(attempts, 3, 'old finally does not retire the replacement stop');
  nextResolve(await originalStop()); await current;
  await f.session.disconnect();
});

test('operator directions follow Brainstem body coordinates: forward, left and counter-clockwise positive', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  // brainstem_api/README.md coordinates and cms.proto WalkRequest physical units.
  // The SDK learns screen/operator right as +X, which is negative body Y / angular Z.
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'doso-g20@robot'); await f.session.action('enable');
    f.set({ fsmKind: 'standing', transition: 'none' }); await f.session.refresh(); await f.session.acquire();
    for (const [name, drive, turn, expected] of [
      ['forward', { x: 0, y: -1 }, { x: 0, y: 0 }, [1, 0, 0]],
      ['back', { x: 0, y: 1 }, { x: 0, y: 0 }, [-1, 0, 0]],
      ['left', { x: -1, y: 0 }, { x: 0, y: 0 }, [0, 1, 0]],
      ['right', { x: 1, y: 0 }, { x: 0, y: 0 }, [0, -1, 0]],
      ['left turn', { x: 0, y: 0 }, { x: -1, y: 0 }, [0, 0, 1]],
      ['right turn', { x: 0, y: 0 }, { x: 1, y: 0 }, [0, 0, -1]],
    ]) {
      await f.session.sticks(drive, turn, 900);
      f.advance(20); t.mock.timers.tick(20); await tick();
      const actual = f.calls.filter(call => call[0] === 'input').at(-1).slice(1);
      assert.deepEqual(actual.map(value => value === 0 ? 0 : value), expected, name);
    }
  } finally { await f.session.disconnect(); }
});

test('right vertical input alone is not marked as active robot motion', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'doso-g20@robot'); await f.session.action('enable');
    f.set({ fsmKind: 'standing', transition: 'none' }); await f.session.refresh(); await f.session.acquire();
    await f.session.sticks({ x: 0, y: 0 }, { x: 0, y: 1 }, 900);
    const last = f.calls.filter(call => call[0] === 'input').at(-1);
    assert.ok(last.slice(1).every(value => value === 0));
    f.advance(151); await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(f.session.state.leaseActive, true, 'unmapped right Y must not start the motion-age watchdog');
  } finally { await f.session.disconnect(); }
});

test('TLS/status opens without claiming authorization, motors or motion authority', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  assert.equal(f.session.state.connected, true);
  assert.equal(f.session.state.principalVerified, false);
  assert.equal(f.session.canAcquire, false);
  assert.equal(f.session.canUseManualControl, false);
  assert.equal(f.session.runtimeState.deviceIdentity, 'unbound');
  assert.equal(f.session.operationReadiness.enableMotor.ready, true);
  await f.session.drive({ x: 0, y: -1 }); assert.equal(f.calls.some(c => c[0] === 'input'), false);
  await f.session.disconnect();
});

test('physical sticks send one coherent drive/turn snapshot and reject non-finite partner', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  await f.session.action('enable');
  f.set({ fsmKind: 'standing', transition: 'none' }); await f.session.refresh(); await f.session.acquire();
  await f.session.sticks({ x: .4, y: -.5 }, { x: -.25, y: .6 });
  const values = f.calls.filter(call => call[0] === 'input');
  assert.equal(values.length, 1);
  assert.deepEqual(values[0], ['input', .5, -.4, .25]);
  await f.session.sticks({ x: .4, y: -.5 }, { x: NaN, y: 0 });
  assert.equal(f.session.state.leaseActive, false);
  assert.equal(f.calls.filter(call => call[0] === 'input').length, 1);
  await f.session.disconnect();
});

test('physical sample time survives the session and an invalid timestamp cancels before sending', async () => {
  const f = fixture(); const captured = [];
  f.transport.input = async (...args) => { captured.push(args); return f.reply({ sequence: 2 }); };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot'); await f.session.action('enable');
    f.set({ fsmKind: 'standing', transition: 'none' }); await f.session.refresh(); await f.session.acquire();
    await f.session.sticks({ x: .2, y: -.5 }, { x: .3, y: 0 }, 900);
    assert.equal(captured.length, 1); assert.equal(captured[0][4], 900);
    await f.session.sticks({ x: .2, y: -.5 }, { x: .3, y: 0 }, NaN);
    assert.equal(captured.length, 1); assert.equal(f.session.state.leaseActive, false);
  } finally { await f.session.disconnect(); }
});

test('enable, stand dispatch, observed standing, acquire with zero ACK precede manual input', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  await f.session.acquire(); assert.equal(f.calls.some(c => c[0] === 'acquire'), false);
  await f.session.action('enable'); assert.equal(f.session.operationReadiness.stand.ready, true);
  await f.session.action('stand-up'); assert.equal(f.session.runtimeState.posture, 'unknown');
  assert.equal(f.session.canAcquire, false);
  f.set({ fsmKind: 'standing', transition: 'none' }); await f.session.refresh();
  assert.equal(f.session.canAcquire, true); await f.session.acquire();
  assert.equal(f.session.canUseManualControl, true);
  await f.session.drive({ x: .5, y: -1 });
  assert.deepEqual(f.calls.find(c => c[0] === 'input'), ['input', 1, -.5, 0]);
  assert.equal(f.session.state.sequence, 2);
  assert.deepEqual(f.session.runtimeState.speed, { source: 'command', linearMps: 1, lateralMps: -.5, yawRps: 0 });
  await f.session.disconnect();
});

test('idle connected target speed is zero, but stale, disconnected and external ownership stay unknown', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    assert.deepEqual(f.session.runtimeState.speed, { source: 'command', linearMps: 0, lateralMps: 0, yawRps: 0 });
    f.set({ owner: 'yunzhuo' }); await f.session.refresh(); assert.equal(f.session.runtimeState.speed.source, 'unknown');
    f.set({ owner: 'none' }); await f.session.refresh(); f.advance(1501); assert.equal(f.session.runtimeState.speed.source, 'unknown');
    await f.session.disconnect(); assert.equal(f.session.runtimeState.speed.source, 'unknown');
  } finally { await f.session.disconnect(); }
});

test('Yunzhuo, motor fault, transition and stale state block motion and relevant actions', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'yunzhuo' }); await f.session.refresh();
  assert.equal(f.session.canAcquire, false); assert.equal(f.session.operationReadiness.sit.ready, false);
  f.set({ owner: 'none', criticalMotorFault: true }); await f.session.refresh(); assert.equal(f.session.canAcquire, false);
  assert.equal(f.session.operationReadiness.disableMotor.ready, true);
  f.set({ criticalMotorFault: false, fsmKind: 'transitioning' }); await f.session.refresh(); assert.equal(f.session.canAcquire, false);
  f.set({ fsmKind: 'standing' }); await f.session.refresh(); f.advance(1501);
  assert.equal(f.session.canAcquire, false); assert.equal(f.session.runtimeState.motorState, 'unknown');
  await f.session.disconnect();
});

test('unknown profile never dispatches and switch waits for a real catalogue and posture', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  await assert.rejects(f.session.action('switch-profile', 'invented')); assert.equal(f.calls.some(c => c[0] === 'action'), false);
  await f.session.action('switch-profile', 'stairs'); assert.deepEqual(f.calls.find(c => c[0] === 'action'), ['action', 'switch-profile', 'stairs']);
  await f.session.disconnect();
});

test('profile switching allows standing, grounded, stationary walking and own idle lease, but rejects zero, remote lease and faults', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  assert.equal(f.session.operationReadiness.switchPolicy.ready, true);
  for (const patch of [
    { fsmKind: 'zero', motorOutputEnabled: false, grpcLeaseActive: false },
    { fsmKind: 'grounded', motorOutputEnabled: false, grpcLeaseActive: true },
  ]) {
    f.set(patch); await f.session.refresh();
    assert.equal(f.session.operationReadiness.switchPolicy.ready, false);
    await assert.rejects(f.session.action('switch-profile', 'stairs'));
  }
  assert.equal(f.calls.some(c => c[0] === 'action'), false);
  for (const fsmKind of ['grounded', 'standing']) for (const motorOutputEnabled of [true, false]) {
    f.set({ fsmKind, motorOutputEnabled, grpcLeaseActive: false }); await f.session.refresh();
    assert.equal(f.session.operationReadiness.switchPolicy.ready, true);
    await f.session.action('switch-profile', 'stairs');
  }
  // Stationary walking (no active stick movement) is switchable — native layer settles/stands before switching.
  f.set({ fsmKind: 'walking', motorOutputEnabled: true, grpcLeaseActive: false }); await f.session.refresh();
  assert.equal(f.session.operationReadiness.switchPolicy.ready, true);
  assert.equal(f.session.runtimeState.fsmState, 'walking');
  await f.session.action('switch-profile', 'stairs');
  // Own idle touch lease does not block profile switching either.
  f.set({ fsmKind: 'standing', motorOutputEnabled: true, grpcLeaseActive: false }); await f.session.refresh();
  await f.session.acquire();
  assert.equal(f.session.state.leaseActive, true);
  assert.equal(f.session.operationReadiness.switchPolicy.ready, true);
  await f.session.action('switch-profile', 'stairs');
  assert.equal(f.calls.filter(c => c[0] === 'action').length, 6);
  for (const patch of [{ criticalMotorFault: true }, { criticalMotorFault: false, owner: 'yunzhuo' }]) {
    f.set(patch); await f.session.refresh();
    await assert.rejects(f.session.action('switch-profile', 'stairs'));
  }
  await f.session.disconnect();
});

test('out-of-order ACK clears authority and closes without replay', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
  f.transport.input = async () => f.reply({ sequence: 999 });
  await f.session.drive({ x: 0, y: -1 });
  assert.equal(f.session.state.phase, 'error'); assert.equal(f.session.canUseManualControl, false);
  assert.ok(f.calls.some(c => c[0] === 'interrupt')); assert.ok(f.calls.some(c => c[0] === 'close'));
  await f.session.drive({ x: 0, y: -1 });
  assert.equal(f.session.state.phase, 'error'); await f.session.disconnect();
});

test('late Acquire and input ACK cannot resurrect authority after interrupt', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh();
  let resolveAcquire;
  const acquire = f.transport.acquire;
  f.transport.acquire = async () => { const result = await acquire(); return new Promise(resolve => { resolveAcquire = () => resolve(result); }); };
  const pending = f.session.acquire(); await tick(); await f.session.interrupt(); resolveAcquire(); await pending;
  assert.equal(f.session.state.leaseActive, false); assert.equal(f.session.canUseManualControl, false);
  await f.session.disconnect();
});

test('stale nonzero input interrupts instead of periodically renewing the cached command', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
  await f.session.drive({ x: 0, y: -1 }); f.advance(151);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(f.session.state.leaseActive, false);
  assert.equal(f.calls.filter(c => c[0] === 'input').length, 1);
  assert.ok(f.calls.some(c => c[0] === 'interrupt'));
  await f.session.disconnect();
});

test('ownership retirement closes late connection and prevents reconnect', async () => {
  const f = fixture(); let resolve;
  f.transport.open = () => new Promise(complete => { resolve = complete; });
  const pending = f.session.connect(endpoint, 'doso-g20@robot');
  f.session.dispose(); resolve({ ...f.reply(), sessionId: 'late', transport: 'grpc-mtls', mutualTlsVerified: true }); await pending;
  assert.equal(f.session.state.connected, false); assert.ok(f.calls.some(c => c[0] === 'close'));
  assert.equal(await f.session.connect(endpoint, 'doso-g20@robot'), false);
});

test('explicit prepare waits for first live gesture and never replays the pre-ACK sample', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh();
  assert.equal(f.session.prepareManualControl(), true);
  assert.equal(f.session.state.manualPrepared, true);
  assert.equal(f.session.canBeginManualControl, true);
  assert.equal(f.session.canUseManualControl, false);
  assert.equal(f.calls.some(c => c[0] === 'acquire'), false);
  await f.session.drive({ x: 0, y: -1 });
  assert.equal(f.calls.some(c => c[0] === 'acquire'), true);
  assert.equal(f.calls.some(c => c[0] === 'input'), false);
  await f.session.drive({ x: .5, y: 0 });
  assert.deepEqual(f.calls.find(c => c[0] === 'input'), ['input', 0, -.5, 0]);
  await f.session.interrupt();
  assert.equal(f.session.state.manualPrepared, false); assert.equal(f.session.canBeginManualControl, false);
  await f.session.disconnect();
});

test('natural lease expiry requires a new explicit prepare, and malformed samples never acquire', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh();
  f.session.prepareManualControl(); await f.session.drive({ x: NaN, y: -1 });
  assert.equal(f.calls.some(c => c[0] === 'acquire'), false);
  f.session.prepareManualControl(); await f.session.drive({ x: 0, y: -1 });
  await f.transport.interrupt(); await f.session.refresh();
  assert.equal(f.session.state.manualPrepared, false); assert.equal(f.session.canBeginManualControl, false);
  const previous = f.calls.filter(c => c[0] === 'acquire').length;
  await f.session.drive({ x: 0, y: -1 });
  assert.equal(f.calls.filter(c => c[0] === 'acquire').length, previous);
  await f.session.disconnect();
});

test('a pending movement released before its ACK is cancelled and cannot re-arm', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
  let complete;
  f.transport.input = () => new Promise(resolve => { complete = () => resolve(f.reply({ sequence: 2 })); });
  const movement = f.session.drive({ x: 0, y: -1 }); await tick();
  await f.session.drive({ x: 0, y: 0 }); complete(); await movement;
  assert.equal(f.session.state.leaseActive, false); assert.equal(f.session.canUseManualControl, false);
  await f.session.disconnect();
});

test('protected action failures reject UI promises and never complete from an uncertain response', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  f.transport.action = async () => { throw { code: 'unauthorized', message: 'private upstream' }; };
  await assert.rejects(f.session.action('enable'), /未获机器狗授权/);
  assert.equal(f.session.state.phase, 'error'); assert.equal(f.session.state.principalVerified, false);
  assert.ok(!JSON.stringify(f.session.state).includes('private upstream'));
});

test('published final snapshots expose settled readiness without depending on React batching', async () => {
  const f = fixture(); const snapshots = [];
  f.session.subscribe(() => snapshots.push({ phase: f.session.state.phase, canAcquire: f.session.canAcquire,
    stand: f.session.operationReadiness.stand.ready, enable: f.session.operationReadiness.enableMotor.ready }));
  await f.session.connect(endpoint, 'doso-g20@robot');
  assert.equal(snapshots.at(-1).enable, true);
  await f.session.action('enable'); assert.equal(snapshots.at(-1).stand, true);
  f.set({ fsmKind: 'standing' }); await f.session.refresh();
  assert.equal(snapshots.at(-1).canAcquire, true);
  await f.session.disconnect();
});

test('background polling does not disable confirmation and actions wait for the status read', async () => {
  const f = fixture(); await f.session.connect(endpoint, 'doso-g20@robot');
  let resolveRead;
  f.transport.read = () => new Promise(resolve => { resolveRead = () => resolve(f.reply()); });
  const read = f.session.refresh();
  assert.equal(f.session.operationReadiness.enableMotor.ready, true);
  const enable = f.session.action('enable'); await tick();
  assert.equal(f.calls.some(c => c[0] === 'action'), false);
  resolveRead(); await read; await enable;
  assert.equal(f.session.runtimeState.motorState, 'enabled');
  await f.session.disconnect();
});

test('an action waiting for a status read cannot transfer to a replacement connection', async () => {
  const f = fixture();
  let resolveRead;
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.transport.read = () => new Promise(resolve => { resolveRead = () => resolve(f.reply()); });
    const reading = f.session.refresh();
    const action = f.session.action('enable');
    // Observe rejection immediately so a cancelled intent never becomes an unhandled promise.
    const outcome = action.then(() => 'dispatched', () => 'cancelled');
    await f.session.disconnect();
    await f.session.connect({ ...endpoint, host: '192.0.2.2' }, 'doso-g20@other');
    resolveRead(); await reading;
    assert.equal(await outcome, 'cancelled');
    assert.equal(f.calls.filter(call => call[0] === 'action').length, 0, 'old intent must not act on the new robot');
  } finally { await f.session.disconnect(); }
});

test('an acquire waiting for a status read cannot arm a replacement connection', async () => {
  const f = fixture();
  let resolveRead;
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh();
    f.transport.read = () => new Promise(resolve => { resolveRead = () => resolve(f.reply()); });
    const reading = f.session.refresh();
    const acquiring = f.session.acquire();
    await f.session.disconnect();
    await f.session.connect({ ...endpoint, host: '192.0.2.2' }, 'doso-g20@other');
    resolveRead(); await reading; await acquiring;
    assert.equal(f.calls.filter(call => call[0] === 'acquire').length, 0);
    assert.equal(f.session.state.leaseActive, false);
  } finally { await f.session.disconnect(); }
});

test('backward, invalid and deadline clocks cannot keep stale control state usable', async () => {
  for (const delta of [-1, 1500, NaN, Infinity]) {
    const f = fixture();
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh();
      f.advance(delta);
      assert.equal(f.session.canAcquire, false, `elapsed ${delta}`);
      assert.equal(f.session.runtimeState.motorState, 'unknown', `elapsed ${delta}`);
    } finally { await f.session.disconnect(); }
  }
});

test('an unconfirmed native stop rejects the explicit action and retires local authority', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh(); await f.session.acquire();
    f.transport.interrupt = async () => { throw { code: 'stop_unconfirmed', message: 'private native detail' }; };
    await assert.rejects(f.session.interrupt(), /停止请求未确认/);
    assert.equal(f.session.state.phase, 'error');
    assert.equal(f.session.state.leaseActive, false);
    assert.equal(f.session.canUseManualControl, false);
    assert.ok(f.calls.some(call => call[0] === 'close'));
    assert.doesNotMatch(JSON.stringify(f.session.state), /private native detail/);
  } finally { await f.session.disconnect(); }
});

test('touch readiness needs no prepare button, but neutral never acquires and pre-ACK movement is discarded', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh();
    assert.equal(f.session.canBeginTouchControl, true);
    assert.equal(f.session.canBeginManualControl, false);
    f.session.prepareManualControl();
    await f.session.drive({ x: 0, y: 0 });
    assert.equal(f.calls.some(c => c[0] === 'acquire'), false);
    await f.session.drive({ x: 0, y: -.5 });
    assert.equal(f.calls.some(c => c[0] === 'input'), false);
    await f.session.drive({ x: 0, y: -.4 });
    const reads = f.calls.filter(c => c[0] === 'read').length;
    await f.session.refresh();
    assert.equal(f.calls.filter(c => c[0] === 'read').length, reads, 'live ACKs supply status without competing polling');
    await f.session.interrupt();
    assert.equal(f.session.canBeginTouchControl, true);
    await f.session.drive({ x: 0, y: -.8 });
    assert.equal(f.calls.filter(c => c[0] === 'acquire').length, 1, 'old held samples cannot prepare another gesture');
  } finally { await f.session.disconnect(); }
});

test('motion timeout retains connection only after confirmed release, and never resumes held input', async () => {
  for (const confirmed of [true, false]) {
    const f = fixture();
    try {
      await f.session.connect(endpoint, 'fixture');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh();
      f.session.prepareManualControl(); await f.session.drive({ x: 0, y: -.5 });
      f.transport.input = async () => { throw { code: 'timeout' }; };
      if (!confirmed) f.transport.interrupt = async () => { throw { code: 'stop_unconfirmed' }; };
      await f.session.drive({ x: 0, y: -.5 }).catch(() => {});
      assert.equal(f.session.state.connected, confirmed);
      assert.equal(f.session.state.manualPrepared, false);
      assert.equal(f.session.state.leaseActive, false);
      assert.equal(f.session.state.failureCode, confirmed ? 'timeout' : 'stop_unconfirmed');
      await f.session.drive({ x: 0, y: -.8 });
      assert.equal(f.calls.filter(c => c[0] === 'acquire').length, 1);
    } finally { await f.session.disconnect(); }
  }
});

test('normal touch release sends zero without releasing a healthy lease; pending acquire is cancelled', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ motorOutputEnabled: true }); await f.session.refresh();
    assert.equal(f.session.touchBlockedReason, '请先站立');
    f.set({ fsmKind: 'standing' }); await f.session.refresh();
    assert.equal(f.session.touchBlockedReason, null);
    f.session.prepareManualControl(); await f.session.drive({ x: 0, y: -.5 });
    await f.session.drive({ x: 0, y: -.5 });
    await f.session.endTouchGesture();
    assert.deepEqual(f.calls.filter(c => c[0] === 'input').at(-1), ['input', 0, 0, 0]);
    assert.equal(f.session.state.leaseActive, true);
    assert.equal(f.calls.some(c => c[0] === 'interrupt'), false);
    await f.session.interrupt();
    f.session.prepareManualControl();
    const acquire = f.transport.acquire; let complete;
    f.transport.acquire = async () => { const reply = await acquire(); return new Promise(resolve => { complete = () => resolve(reply); }); };
    const pending = f.session.drive({ x: 0, y: -.5 }); await tick();
    await f.session.endTouchGesture(); complete(); await pending;
    assert.equal(f.session.state.leaseActive, false);
    assert.equal(f.session.state.manualPrepared, false);
  } finally { await f.session.disconnect(); }
});

test('released touch renews only zero and stops renewing after explicit cancellation', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true }); await f.session.refresh();
    f.session.prepareManualControl(); await f.session.drive({ x: 0, y: -.5 });
    await f.session.drive({ x: 0, y: -.5 }); await f.session.endTouchGesture();
    const before = f.calls.filter(c => c[0] === 'input').length;
    for(let i=0;i<20;i++){f.advance(20);t.mock.timers.tick(20);await tick();}
    const idle = f.calls.filter(c => c[0] === 'input').slice(before);
    assert.equal(idle.length, 4);
    assert.ok(idle.every(c => c.slice(1).every(value => value === 0)));
    await f.session.interrupt();
    const stopped = f.calls.length;
    for(let i=0;i<20;i++){f.advance(20);t.mock.timers.tick(20);await tick();}
    assert.equal(f.calls.length, stopped);
  } finally { await f.session.disconnect(); }
});

function slotProfile(version = 'v1', activeModeId = 'flat') {
  return { current: `flat_${version}`, available: [`flat_${version}`, `stairs_${version}`],
    descriptions: ['stairs: misleading', 'flat: misleading'], currentDescription: 'diagnostics', activeModeId,
    modeCapabilities: ['flat', 'stairs'].map(id => ({ id, kind: 'locomotion', available: true,
      availability: 'available', label: '', unavailableReason: '', profileId: `${id}_${version}` })) };
}

test('motion slot commands and UI selection remain unchanged after robot model replacement', async () => {
  for (const version of ['v1', 'replacement']) {
    const profile = slotProfile(version);
    const f = fixture(profile);
    f.transport.action = async (id, action, slot) => {
      f.calls.push(['action', action, slot]);
      return f.reply({ profile: { ...profile, current: `${slot}_${version}`, activeModeId: slot } });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      assert.equal(f.session.runtimeState.currentPolicy.id, 'flat');
      assert.deepEqual(getControlTerrainPolicies(f.session.runtimeState).map(mode => mode.profileId), ['flat', 'stairs', null, null, null, null]);
      for (const target of ['stairs', 'flat']) {
        await f.session.action('switch-profile', target);
        assert.equal(f.session.runtimeState.currentPolicy.id, target);
        assert.equal(f.session.runtimeState.terrainMode.current, target);
      }
      assert.deepEqual(f.calls.filter(call => call[0] === 'action'), [
        ['action', 'switch-profile', 'stairs'], ['action', 'switch-profile', 'flat'],
      ]);
      assert.equal(f.calls.some(call => call[0] === 'acquire' || call[0] === 'input'), false);
    } finally { f.session.dispose(); }
  }
});

test('modern capability validation rejects model IDs and unavailable or ambiguous slot IDs before dispatch', async () => {
  for (const change of ['model', 'unavailable', 'unknown', 'duplicate']) {
    const profile = slotProfile();
    let target = 'stairs';
    if (change === 'model') target = 'stairs_v1';
    if (change === 'unavailable') { profile.modeCapabilities[1].available = false; profile.modeCapabilities[1].availability = 'unavailable'; }
    if (change === 'unknown') target = 'platform';
    if (change === 'duplicate') profile.modeCapabilities.push({ ...profile.modeCapabilities[1], kind: 'recovery-action' });
    const f = fixture(profile);
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await assert.rejects(f.session.action('switch-profile', target));
      assert.equal(f.calls.some(call => call[0] === 'action'), false);
    } finally { f.session.dispose(); }
  }
});

test('modern switch must confirm the active slot rather than an echoed model name', async () => {
  for (const active of ['flat', '', undefined]) {
    const profile = slotProfile(); const f = fixture(profile);
    f.transport.action = async () => f.reply({ profile: { ...profile, current: 'stairs', activeModeId: active } });
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await assert.rejects(f.session.action('switch-profile', 'stairs'));
      assert.equal(f.session.state.phase, 'error');
      assert.equal(f.session.runtimeState.currentPolicy, null);
    } finally { f.session.dispose(); }
  }
});


test('recovery commands stay on the open session and heartbeats follow selection', async () => {
  const f = fixture();
  const beats = [];
  const base = { service: 'ready', modelConfigured: true, enableSequenceVerified: true, stableStand: false, locomotionAvailable: false, activeModeId: '', reason: 'none', detail: '', heartbeatFresh: false, heartbeatError: null };
  f.transport.readRecovery = async () => ({ ...base, phase: 'absent', sessionSelected: false });
  f.transport.recoveryCommand = async (_id, command) => ({ ...base, phase: command === 'enter' ? 'selected' : 'stable-stand', sessionSelected: command !== 'exit', heartbeatFresh: true });
  f.transport.setRecoveryHeartbeat = (id, enabled) => { beats.push([id, enabled]); };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    await f.session.refreshRecovery();
    assert.equal(f.session.recoveryStatus.sessionSelected, false);
    assert.deepEqual(beats, []);
    await f.session.recoveryCommand('enter');
    assert.equal(f.session.recoveryStatus.phase, 'selected');
    assert.deepEqual(beats, [['s1', true]]);
    await f.session.disconnect();
    assert.deepEqual(beats.at(-1), ['s1', false]);
  } finally { f.session.dispose(); }
});

test('one tap enters, starts the heartbeat, then enables and starts without leaving through a profile switch', async () => {
  const f = fixture();
  const beats = [];
  const commands = [];
  const base = { service: 'ready', modelConfigured: true, enableSequenceVerified: true, stableStand: false, locomotionAvailable: false, activeModeId: '', reason: 'none', detail: '', heartbeatFresh: true, heartbeatError: null };
  f.transport.recoveryCommand = async (_id, command) => {
    commands.push(command);
    if (command === 'enter') return { ...base, phase: 'selected', sessionSelected: true };
    if (command === 'enable') return { ...base, phase: 'enabled', sessionSelected: true };
    if (command === 'start') return { ...base, phase: 'getting-up', sessionSelected: true };
    if (command === 'exit') return { ...base, phase: 'absent', sessionSelected: false, stableStand: true, locomotionAvailable: true };
    throw new Error(command);
  };
  f.transport.setRecoveryHeartbeat = (id, enabled) => { beats.push([id, enabled, commands.slice()]); };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    assert.deepEqual(commands, []);
    await beginRobotRecovery(command => f.session.recoveryCommand(command));
    assert.deepEqual(commands, ['enter', 'enable', 'start']);
    assert.deepEqual(beats[0], ['s1', true, ['enter']]);
    assert.equal(f.calls.some(call => call[0] === 'action' && call[1] === 'switch-profile'), false);
    const direct = [];
    f.transport.recoveryCommand = async (_id, command) => {
      direct.push(command);
      return { ...base, phase: 'enabled', sessionSelected: true };
    };
    await beginRobotRecovery(command => f.session.recoveryCommand(command));
    assert.deepEqual(direct, ['enter', 'start']);
  } finally { f.session.dispose(); }
});

test('ListenImu samples stay on the live session and drop when the stream or the clock goes stale', async () => {
  const f = fixture();
  let emit = null;
  let stopped = 0;
  f.transport.listenImu = (_id, onSample) => {
    emit = onSample;
    return () => { stopped += 1; emit = null; };
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    assert.equal(f.session.runtimeState.imu, undefined);
    assert.equal(f.session.runtimeState.controlOwner, 'none');
    emit({ gyroX: 0.2, gyroY: -0.1, gyroZ: 0.3, quatW: 1, quatX: 0, quatY: 0, quatZ: 0, timestampMs: 40 });
    assert.equal(f.session.runtimeState.imu.linearAcceleration, null);
    assert.equal(f.session.runtimeState.imu.gyroscope.x, 0.2);
    assert.equal(f.session.runtimeState.imu.quaternion.w, 1);
    emit({ gyroX: 0, gyroY: 0, gyroZ: 0, quatW: 1, quatX: 0, quatY: 0, quatZ: 0, accelX: 0, accelY: 0, accelZ: 9.8 });
    assert.equal(f.session.runtimeState.imu.linearAcceleration.z, 9.8);
    emit({ gyroX: 0, gyroY: 0, gyroZ: 0, quatW: 1, quatX: 0, quatY: 0, quatZ: 0, accelX: 1 });
    assert.equal(f.session.runtimeState.imu.linearAcceleration.z, 9.8, 'a partial acceleration sample must not replace a real one');
    f.advance(1000);
    assert.equal(f.session.runtimeState.imu, undefined);
    assert.equal(f.session.runtimeState.speed.source, 'command');
    await f.session.disconnect();
    assert.equal(stopped, 1);
    assert.equal(emit, null);
  } finally { f.session.dispose(); }
});

test('playGesture strictly disallows Grounded even with motors enabled and allows only Standing without active lease', async () => {
  const profile = slotProfile();
  profile.modeCapabilities.push({
    id: 'height', kind: 'body-height', available: true, availability: 'available',
    label: '身高控制', profileId: 'single_frame_height_v2', unavailableReason: '',
  });
  const f = fixture(profile);
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    for (const disallowed of [
      { fsmKind: 'grounded', motorOutputEnabled: false },
      { fsmKind: 'grounded', motorOutputEnabled: true },
      { fsmKind: 'zero', motorOutputEnabled: true },
      { fsmKind: 'walking', motorOutputEnabled: true },
      { fsmKind: 'transitioning', motorOutputEnabled: true },
      { fsmKind: 'standing', motorOutputEnabled: false },
      { fsmKind: 'standing', motorOutputEnabled: true, grpcLeaseActive: true },
    ]) {
      f.set({ grpcLeaseActive: false, ...disallowed });
      await f.session.refresh();
      assert.equal(f.session.operationReadiness.playGesture.ready, false, JSON.stringify(disallowed));
      await assert.rejects(f.session.action('play-gesture', 'nod_yes'), /机器狗当前状态不允许/);
    }
    assert.equal(f.calls.some(call => call[0] === 'action'), false);

    // Body-height capability stays out of locomotion terrain tabs while remaining switchable via SwitchProfile.
    f.set({ fsmKind: 'standing', motorOutputEnabled: true, grpcLeaseActive: false });
    await f.session.refresh();
    assert.equal(f.session.runtimeState.policyOptions.some(opt => opt.id === 'height'), false);
    assert.equal(getControlTerrainPolicies(f.session.runtimeState).some(opt => opt.profileId === 'height'), false);

    assert.equal(f.session.operationReadiness.playGesture.ready, true);
    await f.session.action('play-gesture', 'nod_yes');
    assert.deepEqual(f.calls.filter(call => call[0] === 'action'), [['action', 'play-gesture', 'nod_yes']]);
  } finally {
    f.session.dispose();
  }
});

test('latencyMs tracks fresh RPC round-trip time, IMU notify gate suppresses idle re-renders, and refreshRecovery skips busy/active-lease collisions', async () => {
  const f = fixture();
  let emitImu = null;
  f.transport.listenImu = (_id, cb) => { emitImu = cb; return () => { emitImu = null; }; };
  f.transport.open = async (target, principal) => {
    f.advance(7);
    return { ...f.reply(), leaseActive: false, principalVerified: false, sessionId: 's1', transport: 'grpc-mtls', mutualTlsVerified: true,
      profile: { current: 'flat', available: ['flat'], descriptions: [], currentDescription: '' } };
  };
  f.transport.read = async () => { f.advance(5); return f.reply(); };
  let recoveryReads = 0;
  const baseRec = { service: 'ready', phase: 'absent', modelConfigured: true, enableSequenceVerified: true, sessionSelected: false, stableStand: false, locomotionAvailable: false, activeModeId: '', reason: 'none', detail: '', heartbeatFresh: false, heartbeatError: null };
  f.transport.readRecovery = async () => { recoveryReads++; return { ...baseRec }; };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    assert.equal(f.session.latencyMs, 7);
    await f.session.refresh();
    assert.equal(f.session.latencyMs, 5);

    let notifications = 0;
    const unsub = f.session.subscribe(() => { notifications++; });
    await f.session.refreshRecovery();
    assert.equal(notifications, 1);
    await f.session.refreshRecovery();
    assert.equal(notifications, 1, 'identical recovery status must not re-render UI');

    f.transport.readRecovery = async () => { throw { code: 'busy' }; };
    await f.session.refreshRecovery();
    assert.equal(notifications, 1, 'transient bridge busy must not wipe recovery or notify');
    assert.equal(f.session.recoveryStatus?.service, 'ready');

    f.session.setImuNotifyEnabled(false);
    emitImu({ gyroX: 0.1, gyroY: 0, gyroZ: 0, quatW: 1, quatX: 0, quatY: 0, quatZ: 0 });
    assert.equal(notifications, 1, 'IMU sample stored silently when notify gate disabled');
    assert.equal(f.session.runtimeState.imu?.gyroscope.x, 0.1);
    f.session.setImuNotifyEnabled(true);
    assert.equal(notifications, 2, 'enabling IMU notify publishes fresh sample immediately');

    // Active lease blocks non-recovery polling so 50Hz motion is never starved
    f.transport.readRecovery = async () => { recoveryReads++; return { ...baseRec }; };
    f.set({ fsmKind: 'standing', motorOutputEnabled: true });
    await f.session.refresh();
    await f.session.acquire();
    const beforeLeasePoll = recoveryReads;
    await f.session.refreshRecovery();
    assert.equal(recoveryReads, beforeLeasePoll);

    unsub();
    f.advance(1600);
    assert.equal(f.session.latencyMs, null, 'stale session clears latencyMs');
  } finally {
    f.session.dispose();
  }
});

test('speedMode queries device mode, scales high-speed walk vectors to 2.5 m/s, and marks unimplemented cleanly', async () => {
  const f = fixture();
  let deviceSpeedMode = 'normal';
  f.transport.getSpeedMode = async () => deviceSpeedMode;
  f.transport.setSpeedMode = async (_id, next) => {
    deviceSpeedMode = next;
    return { ...f.reply({ leaseActive: false, principalVerified: true }), speedMode: next };
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    await f.session.refreshSpeedMode();
    assert.equal(f.session.speedMode, 'normal');

    f.set({ fsmKind: 'standing', motorOutputEnabled: true });
    await f.session.refresh();
    await f.session.setSpeedMode('high');
    assert.equal(f.session.speedMode, 'high');

    await f.session.acquire();
    await f.session.drive({ x: 0, y: -1 });
    assert.deepEqual(f.calls.filter(c => c[0] === 'input').at(-1), ['input', 2.5, 0, 0]);
  } finally {
    f.session.dispose();
  }
});

test('apply() suppresses idle no-op poll re-renders and throttles 50Hz walking UI notifications while keeping state synchronous', async () => {
  const f = fixture();
  let rtt = 12;
  f.transport.read = async () => { f.advance(rtt); return f.reply(); };
  f.transport.input = async (id, forward, lateral, yaw) => {
    f.advance(8);
    f.calls.push(['input', forward, lateral, yaw]);
    const nextSeq = (f.session.state.sequence || 1) + 1;
    return f.reply({ sequence: nextSeq });
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.advance(500);
    await f.session.refresh(); // records baseline 12ms latency at steady-state poll interval
    assert.equal(f.session.latencyMs, 12);
    let notifications = 0;
    const unsub = f.session.subscribe(() => { notifications++; });

    // 1. Identical idle polls with +-1ms RTT jitter must not trigger full-tree React re-renders,
    // while observedAt still advances synchronously so freshness never expires.
    const beforeObserved = f.session.state.observedAt;
    rtt = 13;
    f.advance(500);
    await f.session.refresh();
    assert.equal(notifications, 0, 'identical idle poll with 1ms jitter skips UI notification');
    assert.ok(f.session.state.observedAt > beforeObserved, 'observedAt still updates synchronously');
    assert.equal(f.session.latencyMs, 13);

    // 2. Meaningful RTT shift (>=3ms after >=500ms) DOES notify UI so HUD RTT stays responsive.
    rtt = 20;
    f.advance(500);
    await f.session.refresh();
    assert.equal(notifications, 1, 'meaningful RTT shift notifies HUD');

    // 3. Real posture/motor change always notifies immediately with zero throttling.
    f.set({ fsmKind: 'standing', motorOutputEnabled: true });
    f.advance(100);
    await f.session.refresh();
    assert.equal(notifications, 2, 'real state change notifies immediately');

    // 4. During 50Hz walking, 5 consecutive ACKs over ~100ms update sequence synchronously every frame
    // while capping UI re-renders to <=10Hz (at most 2 notifications across 5 frames).
    await f.session.acquire();
    const afterAcquire = notifications;
    for (let i = 1; i <= 5; i++) {
      f.advance(20);
      await f.session.drive({ x: 0, y: -0.2 * i });
      if (i < 5) await new Promise(resolve => setTimeout(resolve, 25));
    }
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(f.session.state.sequence >= 5, `50Hz WalkChecked sequences advance synchronously (got ${f.session.state.sequence})`);
    assert.ok(notifications - afterAcquire <= 2, `50Hz walking notifications throttled (got ${notifications - afterAcquire})`);

    unsub();
  } finally {
    f.session.dispose();
  }
});

test('bodyHeight exposes fallback/advertised bounds, switches height mode cleanly, clamps SetBodyHeight, and keeps recovery blocked', async () => {
  // 1. Disconnected fallback bounds
  const idle = fixture();
  assert.deepEqual(idle.session.bodyHeight, {
    available: false, modeId: null, active: false, supported: false,
    currentHeightM: null, targetHeightM: null, defaultHeightM: 0.375, minHeightM: 0.15, maxHeightM: 0.44, rateMps: null,
  });
  idle.session.dispose();

  // 2. Live height capability with robot-advertised [0.25, 0.50] range
  const profile = {
    current: 'flat_v1',
    available: ['flat_v1', 'stairs_v1', 'single_frame_height_v2'],
    descriptions: [],
    currentDescription: '',
    activeModeId: 'flat',
    modeCapabilities: [
      { id: 'flat', kind: 'locomotion', available: true, availability: 'available', label: '', unavailableReason: '', profileId: 'flat_v1' },
      { id: 'stairs', kind: 'locomotion', available: true, availability: 'available', label: '', unavailableReason: '', profileId: 'stairs_v1' },
      {
        id: 'height', kind: 'body-height', available: true, availability: 'available', label: '', unavailableReason: '',
        profileId: 'single_frame_height_v2',
        bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 },
      },
      { id: 'recovery', kind: 'recovery-action', available: true, availability: 'available', label: '', unavailableReason: '', profileId: '' },
    ],
  };
  const f = fixture(profile);
  let activeMode = 'flat';
  let currentHeight = 0.0;
  let targetHeight = 0.0;
  let heightReads = 0;
  const setHeights = [];
  f.transport.action = async (_id, action, slot) => {
    f.calls.push(['action', action, slot]);
    if (action === 'switch-profile') {
      activeMode = slot;
      if (slot === 'height') { currentHeight = 0.375; targetHeight = 0.375; }
      else { currentHeight = 0.0; targetHeight = 0.0; }
      return f.reply({ profile: { ...profile, activeModeId: activeMode, current: slot === 'height' ? 'single_frame_height_v2' : `${slot}_v1` } });
    }
    return f.reply();
  };
  f.transport.getBodyHeightStatus = async () => {
    heightReads++;
    return {
      supported: activeMode === 'height',
      currentHeightM: currentHeight,
      targetHeightM: targetHeight,
      minHeightM: 0.25,
      maxHeightM: 0.50,
      rateMps: 0.05,
    };
  };
  f.transport.setBodyHeight = async (_id, heightM) => {
    setHeights.push(heightM);
    currentHeight = heightM;
    targetHeight = heightM;
    f.set({ grpcLeaseActive: false, owner: 'none' });
    return {
      ...f.reply({ leaseActive: false, principalVerified: true }),
      bodyHeight: { supported: true, currentHeightM: currentHeight, targetHeightM: targetHeight, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 },
    };
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    // Locomotion terrain tabs remain strictly flat/stairs (never height or recovery).
    assert.deepEqual(f.session.runtimeState.policyOptions.map(o => o.id), ['flat', 'stairs']);
    assert.deepEqual(getControlTerrainPolicies(f.session.runtimeState).map(o => o.profileId), ['flat', 'stairs', null, null, null, null]);
    assert.deepEqual(f.session.bodyHeight, {
      available: true, modeId: 'height', active: false, supported: false,
      currentHeightM: null, targetHeightM: null, defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05,
    });

    // Recovery stays strictly blocked from normal SwitchProfile.
    await assert.rejects(f.session.action('switch-profile', 'recovery'), /所选策略已不可用/);
    assert.equal(f.calls.some(c => c[0] === 'action'), false);

    // SetBodyHeight before entering height mode rejects with precondition without disconnecting.
    await assert.rejects(f.session.setBodyHeight(0.35), error => error.code === 'precondition');
    assert.equal(f.session.state.connected, true);

    // Enter height mode via setBodyHeightMode(true) -> switches to 'height' and refreshes GetBodyHeightStatus.
    await f.session.setBodyHeightMode(true);
    assert.equal(f.session.bodyHeight.active, true);
    assert.equal(f.session.bodyHeight.supported, true);
    assert.equal(f.session.bodyHeight.currentHeightM, 0.375);
    assert.equal(f.session.bodyHeight.targetHeightM, 0.375);
    assert.equal(heightReads, 1);

    // Out-of-bounds inputs clamp strictly to robot's advertised [0.25, 0.50] and update state immediately from reply.
    await f.session.setBodyHeight(0.15);
    assert.equal(setHeights.at(-1), 0.25);
    assert.equal(f.session.bodyHeight.targetHeightM, 0.25);
    await f.session.setBodyHeight(0.80);
    assert.equal(setHeights.at(-1), 0.50);
    assert.equal(f.session.bodyHeight.targetHeightM, 0.50);
    await f.session.setBodyHeight(0.4123);
    assert.equal(setHeights.at(-1), 0.412);
    assert.equal(f.session.bodyHeight.currentHeightM, 0.412);
    await assert.rejects(f.session.setBodyHeight(NaN), error => error.code === 'config');

    // Exit height mode via setBodyHeightMode(false) -> switches back to 'flat' and refreshes GetBodyHeightStatus.
    await f.session.setBodyHeightMode(false);
    assert.deepEqual(f.calls.filter(c => c[0] === 'action'), [
      ['action', 'switch-profile', 'height'],
      ['action', 'switch-profile', 'flat'],
    ]);
    assert.equal(f.session.bodyHeight.active, false);
    assert.equal(f.session.bodyHeight.supported, false);
    assert.equal(f.session.bodyHeight.currentHeightM, null);
    assert.equal(f.session.runtimeState.currentPolicy?.id, 'flat');

    // Direct action('switch-profile', 'height') also auto-refreshes GetBodyHeightStatus cleanly.
    const readsBeforeDirect = heightReads;
    await f.session.action('switch-profile', 'height');
    await tick();
    assert.equal(heightReads, readsBeforeDirect + 1);
    assert.equal(f.session.bodyHeight.supported, true);

    // Own idle lease in height mode allows SetBodyHeight directly without disconnecting.
    const prevRead = f.transport.read;
    f.transport.read = async () => f.reply({
      profile: { ...profile, activeModeId: activeMode, current: activeMode === 'height' ? 'single_frame_height_v2' : `${activeMode}_v1` },
    });
    f.set({ fsmKind: 'standing', motorOutputEnabled: true, grpcLeaseActive: false });
    await f.session.refresh();
    await f.session.acquire();
    assert.equal(f.session.state.leaseActive, true);
    await f.session.setBodyHeight(0.32);
    assert.equal(setHeights.at(-1), 0.32);
    assert.equal(f.session.state.connected, true);

    // Asynchronous transitioning exit from low height (robot rises to stand first before activeModeId flips) succeeds without disconnecting.
    const prevAction = f.transport.action;
    f.transport.action = async (_id, action, slot) => {
      f.calls.push(['action', action, slot]);
      f.set({ fsmKind: 'transitioning', transition: 'none', grpcLeaseActive: false });
      return f.reply({
        profile: { ...profile, activeModeId: 'height', current: 'single_frame_height_v2' },
      });
    };
    await f.session.setBodyHeightMode(false);
    assert.equal(f.session.state.connected, true);
    f.transport.action = prevAction;
    f.transport.read = prevRead;
  } finally {
    f.session.dispose();
  }
});

test('listGestures waits for in-flight readDone, retries up to 3x on busy, and throws immediately on unimplemented or disconnect', async () => {
  // 1. Waits for readDone before dispatching so it never collides with 500ms status poll.
  const f = fixture();
  const order = [];
  let finishRead;
  f.transport.read = () => new Promise(resolve => {
    order.push('read:start');
    finishRead = () => { order.push('read:end'); resolve(f.reply()); };
  });
  f.transport.listGestures = async () => {
    order.push('listGestures');
    return [{ name: 'nod_yes', description: '点头', durationMs: 4020 }];
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    const refreshing = f.session.refresh();
    const listing = f.session.listGestures();
    await tick();
    assert.deepEqual(order, ['read:start'], 'listGestures must wait for readDone before dispatching');
    finishRead();
    await refreshing;
    const gestures = await listing;
    assert.equal(gestures.length, 1);
    assert.equal(gestures[0].name, 'nod_yes');
    assert.deepEqual(order, ['read:start', 'read:end', 'listGestures']);
  } finally {
    f.session.dispose();
  }

  // 2. Retries up to 3 times on native busy (150ms, 300ms, 500ms) and succeeds on retry.
  const f2 = fixture();
  let busyAttempts = 0;
  f2.transport.listGestures = async () => {
    busyAttempts++;
    if (busyAttempts <= 2) throw Object.assign(new Error('busy'), { code: 'busy' });
    return [{ name: 'offer_paw', description: '伸爪', durationMs: 4820 }];
  };
  try {
    await f2.session.connect(endpoint, 'doso-g20@robot');
    const gestures = await f2.session.listGestures();
    assert.equal(busyAttempts, 3);
    assert.equal(gestures[0].name, 'offer_paw');
  } finally {
    f2.session.dispose();
  }

  // 3. Throws immediately on unimplemented with zero retries.
  const f3 = fixture();
  let unimplAttempts = 0;
  f3.transport.listGestures = async () => {
    unimplAttempts++;
    throw Object.assign(new Error('unimplemented'), { code: 'unimplemented' });
  };
  try {
    await f3.session.connect(endpoint, 'doso-g20@robot');
    await assert.rejects(f3.session.listGestures(), error => error.code === 'unimplemented');
    assert.equal(unimplAttempts, 1);
  } finally {
    f3.session.dispose();
  }

  // 4. Throws immediately on disconnect during busy retry without waiting or retrying on closed session.
  const f4 = fixture();
  let disconnectAttempts = 0;
  f4.transport.listGestures = async () => {
    disconnectAttempts++;
    throw Object.assign(new Error('busy'), { code: 'busy' });
  };
  try {
    await f4.session.connect(endpoint, 'doso-g20@robot');
    const pending = f4.session.listGestures();
    await tick();
    await f4.session.disconnect();
    await assert.rejects(pending, error => error.code === 'cancelled');
    assert.equal(disconnectAttempts, 1);
  } finally {
    f4.session.dispose();
  }
});

test('operationReadiness.stop stays ready whenever connected without a stick lease, and emergencyStop requires confirmed stopped reply', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true, grpcLeaseActive: false });
    await f.session.refresh();
    assert.equal(f.session.state.leaseActive, false);
    assert.equal(f.session.operationReadiness.stop.ready, true);

    // Idle internal interrupt() stays a no-op when no local lease/motion exists.
    await f.session.interrupt();
    assert.equal(f.calls.filter(c => c[0] === 'interrupt').length, 0);

    // Explicit emergencyStop() dispatches interrupt/emergencyStop over transport and confirms stopped status.
    f.transport.interrupt = async () => {
      f.calls.push(['interrupt']);
      f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
      return f.reply();
    };
    await f.session.emergencyStop();
    assert.equal(f.calls.filter(c => c[0] === 'interrupt').length, 1);

    // When transport provides dedicated emergencyStop (hardware stop for external LingTu/AskMe/YunZhuo), prefer it.
    let dedicatedCalls = 0;
    f.transport.emergencyStop = async () => {
      dedicatedCalls += 1;
      f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
      return f.reply();
    };
    await f.session.emergencyStop();
    assert.equal(dedicatedCalls, 1);
  } finally {
    f.session.dispose();
  }
});

test('running gesture allows App joystick acquire, sit-down, and stand-up interrupt while keeping playGesture blocked', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'transitioning', transition: 'gesture', motorOutputEnabled: true, readyForWalk: true });
    await f.session.refresh();
    assert.equal(f.session.canAcquire, true);
    assert.equal(f.session.operationReadiness.sit.ready, true);
    assert.equal(f.session.operationReadiness.stand.ready, true);
    assert.equal(f.session.operationReadiness.playGesture.ready, false);

    // Non-gesture transitions (stand_up / sit_down) remain strictly blocked.
    f.set({ fsmKind: 'transitioning', transition: 'stand_up', motorOutputEnabled: true, readyForWalk: false });
    await f.session.refresh();
    assert.equal(f.session.canAcquire, false);
    assert.equal(f.session.operationReadiness.sit.ready, false);
    assert.equal(f.session.operationReadiness.stand.ready, false);
  } finally {
    f.session.dispose();
  }
});

test('YunZhuo preemption yields local lease without disconnecting and resumes cleanly once remote releases', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true });
    await f.session.refresh();
    await f.session.acquire();
    assert.equal(f.session.state.leaseActive, true);

    // Physical YunZhuo remote preempts during WalkChecked: must yield cleanly without disconnect or interrupt!
    const origInput = f.transport.input;
    const origRead = f.transport.read;
    let preempted = false;
    f.transport.read = async () => preempted ? f.reply({ leaseActive: false, leaseOwnerMatched: false }) : origRead();
    f.transport.input = async () => {
      preempted = true;
      f.set({ owner: 'yunzhuo', grpcLeaseActive: false });
      throw { code: 'preempted' };
    };
    await f.session.drive({ x: 0, y: -0.5 });
    await tick();
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.state.phase, 'ready');
    assert.equal(f.session.state.leaseActive, false);
    assert.equal(f.session.state.error, null);
    assert.equal(f.session.state.status.owner, 'yunzhuo');
    assert.equal(f.calls.filter(c => c[0] === 'close').length, 0);
    assert.equal(f.calls.filter(c => c[0] === 'interrupt').length, 0);

    // Preempted acquire() also yields cleanly without closing the session.
    const origAcquire = f.transport.acquire;
    f.set({ owner: 'none', grpcLeaseActive: false });
    await f.session.refresh();
    f.transport.acquire = async () => {
      preempted = true;
      f.set({ owner: 'yunzhuo', grpcLeaseActive: false });
      throw { code: 'preempted' };
    };
    await f.session.acquire();
    await tick();
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.state.phase, 'ready');
    assert.equal(f.session.state.leaseActive, false);
    assert.equal(f.calls.filter(c => c[0] === 'close').length, 0);

    // Once YunZhuo releases (owner=none), the same open session immediately re-acquires and drives.
    f.transport.acquire = async (...args) => {
      preempted = false;
      return origAcquire(...args);
    };
    f.transport.input = origInput;
    f.set({ owner: 'none', grpcLeaseActive: false });
    await f.session.refresh();
    assert.equal(f.session.state.leaseActive, false);
    await f.session.acquire();
    assert.equal(f.session.state.leaseActive, true);
    await f.session.drive({ x: 0, y: -0.4 });
    assert.equal(f.session.state.sequence, 2);
  } finally {
    f.session.dispose();
  }
});

test('idle touch lease auto-releases after 1.5s inactivity so robot arbiter returns to None', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true });
    await f.session.refresh();
    f.session.prepareManualControl();
    await f.session.drive({ x: 0, y: -0.5 });
    await f.session.drive({ x: 0, y: -0.5 });
    await f.session.endTouchGesture();
    assert.equal(f.session.state.leaseActive, true);

    // At 1.0s idle, lease is still warm with zero keepalives.
    for (let i = 0; i < 50; i++) { f.advance(20); t.mock.timers.tick(20); await tick(); }
    assert.equal(f.session.state.leaseActive, true);
    assert.equal(f.calls.filter(c => c[0] === 'interrupt').length, 0);

    // Crossing 1.5s idle auto-releases cleanly back to ready while staying connected.
    for (let i = 0; i < 30; i++) { f.advance(20); t.mock.timers.tick(20); await tick(); }
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.state.phase, 'ready');
    assert.equal(f.session.state.leaseActive, false);
    assert.equal(f.calls.filter(c => c[0] === 'interrupt').length, 1);
  } finally {
    f.session.dispose();
  }
});

test('R3-P1-12: emergencyStop with null legacy interrupt reply or still-walking external status latches stop_unconfirmed', async () => {
  // 1. Legacy bridge lacking emergencyStopControl falls back to interruptControl returning null while robot walks.
  const fNull = fixture();
  try {
    await fNull.session.connect(endpoint, 'doso-g20@robot');
    fNull.set({ fsmKind: 'walking', motorOutputEnabled: true, grpcLeaseActive: false, owner: 'yunzhuo' });
    await fNull.session.refresh();
    fNull.transport.interrupt = async () => null;
    await assert.rejects(() => fNull.session.emergencyStop(), /停止请求未确认/);
    assert.equal(fNull.session.state.failureCode, 'stop_unconfirmed');
    assert.equal(fNull.session.canReconnectAfterFailure, false);
  } finally {
    fNull.session.dispose();
  }

  // 2. Fallback reply still reporting walking + motorOutputEnabled=true without local hold latches stop_unconfirmed.
  const fWalking = fixture();
  try {
    await fWalking.session.connect(endpoint, 'doso-g20@robot');
    fWalking.set({ fsmKind: 'walking', motorOutputEnabled: true, grpcLeaseActive: false, owner: 'yunzhuo' });
    await fWalking.session.refresh();
    fWalking.transport.interrupt = async () => fWalking.reply({ leaseActive: false, leaseOwnerMatched: false });
    await assert.rejects(() => fWalking.session.emergencyStop(), /停止请求未确认/);
    assert.equal(fWalking.session.state.failureCode, 'stop_unconfirmed');
    assert.equal(fWalking.session.canReconnectAfterFailure, false);
  } finally {
    fWalking.session.dispose();
  }

  // 3. Confirmed stopped reply (damping) keeps session cleanly ready without flickering disconnected.
  const fConfirmed = fixture();
  try {
    await fConfirmed.session.connect(endpoint, 'doso-g20@robot');
    fConfirmed.set({ fsmKind: 'standing', motorOutputEnabled: true, grpcLeaseActive: false, owner: 'none' });
    await fConfirmed.session.refresh();
    fConfirmed.transport.emergencyStop = async () => {
      fConfirmed.set({ fsmKind: 'damping', motorOutputEnabled: false, grpcLeaseActive: false, owner: 'none' });
      return fConfirmed.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    await fConfirmed.session.emergencyStop();
    assert.equal(fConfirmed.session.state.connected, true);
    assert.equal(fConfirmed.session.state.phase, 'ready');
    assert.equal(fConfirmed.session.runtimeState.controlLink, 'connected');
    assert.equal(fConfirmed.session.runtimeState.controlAuthority, 'not-held');
  } finally {
    fConfirmed.session.dispose();
  }
});

test('refreshRecovery stops polling once unimplemented (service=missing) and resets on reconnect', async () => {
  const f = fixture();
  let calls = 0;
  f.transport.readRecovery = async () => {
    calls++;
    throw { code: 'unimplemented' };
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    await f.session.refreshRecovery();
    assert.equal(calls, 1);
    assert.equal(f.session.recoveryStatus?.service, 'missing');

    // Subsequent polls short-circuit immediately without issuing RPCs or blocking auxReads.
    await f.session.refreshRecovery();
    await f.session.refreshRecovery();
    assert.equal(calls, 1);

    // Reconnecting clears cached missing state so a newly upgraded robot is probed again.
    await f.session.disconnect();
    await f.session.connect(endpoint, 'doso-g20@robot');
    assert.equal(f.session.recoveryStatus, null);
    await f.session.refreshRecovery();
    assert.equal(calls, 2);
  } finally {
    f.session.dispose();
  }
});

test('live ListenHistory stream reports real device speed even under YunZhuo remote ownership, dedupes idle frames, and expires cleanly', async () => {
  const f = fixture();
  let emitHistory = null;
  let stopped = 0;
  f.transport.listenHistory = (_id, onSample) => {
    emitHistory = onSample;
    return () => { stopped++; emitHistory = null; };
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ owner: 'yunzhuo', fsmKind: 'walking', motorOutputEnabled: true });
    await f.session.refresh();
    assert.equal(f.session.runtimeState.speed.source, 'unknown', 'without ListenHistory sample, remote ownership stays unknown');

    let notifications = 0;
    const unsub = f.session.subscribe(() => { notifications++; });

    // Hardware remote drives robot forward at ~1.4 m/s (wheel angular velocity = 1.4 / 0.093 ≈ 15.0538 rad/s).
    const omega = 1.4 / 0.093;
    emitHistory({
      commandKind: 'walk',
      walkX: 1.4,
      walkY: 0,
      walkZ: 0.1,
      wheelFr: omega,
      wheelFl: -omega,
      wheelRr: omega,
      wheelRl: -omega,
      gyroZ: 0.08,
      timestampMs: 500,
    });
    assert.equal(f.session.runtimeState.speed.source, 'device');
    assert.ok(Math.abs(f.session.runtimeState.speed.linearMps - 1.4) < 1e-4);
    assert.equal(f.session.runtimeState.speed.lateralMps, 0);
    assert.equal(f.session.runtimeState.speed.yawRps, 0.08);
    assert.equal(notifications, 1, 'live speed update notifies UI immediately');

    // Repeated stationary frames must not spam React re-renders.
    emitHistory({ commandKind: 'idle', walkX: 0, walkY: 0, walkZ: 0, wheelFr: 0, wheelFl: 0, wheelRr: 0, wheelRl: 0, gyroZ: 0 });
    assert.equal(f.session.runtimeState.speed.linearMps, 0);
    const afterZero = notifications;
    emitHistory({ commandKind: 'idle', walkX: 0, walkY: 0, walkZ: 0, wheelFr: 0.1, wheelFl: -0.1, wheelRr: 0.1, wheelRl: -0.1, gyroZ: 0 });
    assert.equal(notifications, afterZero, 'duplicate zero-speed frames do not re-render UI');

    // Stale ListenHistory (>=1000ms without fresh frames) falls back cleanly.
    emitHistory({ commandKind: 'walk', walkX: 1.0, walkY: 0, walkZ: 0, wheelFr: 10, wheelFl: -10, wheelRr: 10, wheelRl: -10 });
    assert.equal(f.session.runtimeState.speed.source, 'device');
    f.advance(1001);
    assert.equal(f.session.runtimeState.speed.source, 'unknown');

    unsub();
    await f.session.disconnect();
    assert.equal(stopped, 1, 'disconnect stops ListenHistory stream');
  } finally {
    f.session.dispose();
  }
});

test('continuous active driving keeps profile valid beyond 5s, ignores unused turn.y, and releases lease on pre-dispatch rejection', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true });
    await f.session.refresh();
    assert.equal(f.session.runtimeState.currentPolicy?.id, 'flat');

    // Pure turn.y deflection must NOT acquire a gRPC lease or send WalkChecked.
    f.session.prepareManualControl();
    await f.session.sticks({ x: 0, y: 0 }, { x: 0, y: -0.9 }, 1000);
    assert.equal(f.session.state.leaseActive, false, 'unused turn.y must not acquire lease');
    assert.equal(f.calls.some(call => call[0] === 'acquire'), false);

    // Acquire and drive continuously past the 5s profile TTL while keeping status fresh.
    await f.session.acquire();
    for (let step = 0; step < 60; step++) {
      f.advance(100);
      await f.session.drive({ x: 0, y: -0.5 });
      t.mock.timers.tick(20);
      await tick();
    }
    assert.equal(f.session.state.leaseActive, true);
    assert.equal(f.session.runtimeState.currentPolicy?.id, 'flat', 'profile must remain valid while lease is active and fresh');

    // Pre-dispatch rejection in setSpeedMode (e.g. status went stale while lease held) must release own native lease instead of desyncing.
    f.transport.setSpeedMode = async (_id, mode) => ({ ...f.reply(), leaseActive: false, leaseOwnerMatched: false, speedMode: mode });
    f.advance(1600);
    const interruptsBefore = f.calls.filter(call => call[0] === 'interrupt').length;
    await assert.rejects(() => f.session.setSpeedMode('high'));
    assert.equal(f.session.state.leaseActive, false, 'rejected setSpeedMode must clear leaseActive');
    assert.ok(f.calls.filter(call => call[0] === 'interrupt').length > interruptsBefore, 'rejected setSpeedMode must release own native lease');
  } finally {
    f.session.dispose();
  }
});

test('slow emergencyStop interrupt keeps controlLink connected while awaiting confirmation and stale IMU expires on refresh', async () => {
  const f = fixture();
  let emitImu = null;
  f.transport.listenImu = (_id, onSample) => {
    emitImu = onSample;
    return () => { emitImu = null; };
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true });
    await f.session.refresh();

    // IMU expires cleanly on refresh() when >= 1000ms old and notifies subscribers when enabled.
    f.session.setImuNotifyEnabled(true);
    emitImu({ quatW: 1, quatX: 0, quatY: 0, quatZ: 0, gyroX: 0, gyroY: 0, gyroZ: 0, accelX: 0, accelY: 0, accelZ: 9.8, timestampMs: 100 });
    assert.ok(f.session.runtimeState.imu);
    let imuNotifications = 0;
    const unsub = f.session.subscribe(() => { imuNotifications++; });
    f.advance(1100);
    await f.session.refresh();
    assert.equal(f.session.runtimeState.imu, undefined, 'stale IMU sample must expire on refresh');
    assert.ok(imuNotifications > 0, 'IMU expiry must notify UI when imuNotifyEnabled');
    unsub();

    // Slow emergencyStop > 1500ms must keep controlLink connected while in flight.
    await f.session.acquire();
    let resolveStop;
    f.transport.emergencyStop = () => new Promise(resolve => {
      resolveStop = () => {
        f.set({ grpcLeaseActive: false, owner: 'none' });
        resolve({ ...f.reply(), leaseActive: false, leaseOwnerMatched: false });
      };
    });
    const stopping = f.session.emergencyStop();
    f.advance(2000);
    assert.equal(f.session.runtimeState.controlLink, 'connected', 'in-flight emergencyStop must not flip controlLink to disconnected');
    resolveStop();
    await stopping;
  } finally {
    f.session.dispose();
  }
});

test('delegated RC avoidance reports robot-remote-avoid and 遥控避障中 instead of 其他设备操控中', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'grpc', grpcLeaseActive: true });
    await f.session.refresh();
    assert.equal(f.session.runtimeState.controlOwner, 'remote');
    assert.equal(f.session.touchBlockedReason, '其他设备操控中');
    assert.equal(f.session.operationReadiness.switchPolicy.blockedReason, '其他设备操控中');

    f.session.setDelegatedAvoid(true);
    assert.equal(f.session.runtimeState.controlOwner, 'robot-remote-avoid');
    assert.equal(f.session.touchBlockedReason, '遥控避障中');
    assert.equal(f.session.operationReadiness.switchPolicy.blockedReason, '遥控避障中');

    f.session.setDelegatedAvoid(false);
    assert.equal(f.session.runtimeState.controlOwner, 'remote');
    assert.equal(f.session.touchBlockedReason, '其他设备操控中');
  } finally {
    await f.session.disconnect();
  }
});

test('emergencyStop rejecting stop_unconfirmed after background disconnect preserves stop_unconfirmed latch across foreground return', async () => {
  const f = fixture();
  try {
    await f.session.connect(endpoint, 'fixture');
    // No local lease acquired (authorityTouched === false), e.g., robot moving autonomously.
    let rejectEmergencyStop;
    f.transport.emergencyStop = () => new Promise((_, reject) => {
      rejectEmergencyStop = reject;
    });
    const stopPromise = f.session.emergencyStop();
    // Simulate app backgrounding before emergencyStop settles.
    await f.session.disconnect();
    assert.equal(f.session.canReconnectAfterFailure, false, 'in-flight emergencyStop across disconnect must latch stop_unconfirmed');
    rejectEmergencyStop({ code: 'stop_unconfirmed' });
    await assert.rejects(stopPromise, /停止请求未确认/);
    assert.equal(f.session.canReconnectAfterFailure, false, 'late stop_unconfirmed after disconnect must keep automatic reconnect locked');
    assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
  } finally {
    f.session.dispose();
  }
});

test('spin (handstand) and jump slots switch cleanly and scale sticks yaw only in spin mode', async () => {
  const capabilities = ['flat', 'stairs', 'platform', 'handstand', 'jump'].map(id => ({
    id,
    kind: 'locomotion',
    available: true,
    availability: 'available',
    label: '',
    unavailableReason: '',
    profileId: `${id}_model`,
  }));
  const makeProfile = (activeModeId = 'flat') => ({
    current: `${activeModeId}_model`,
    available: capabilities.map(c => c.profileId),
    descriptions: capabilities.map(c => c.id),
    currentDescription: activeModeId,
    activeModeId,
    modeCapabilities: capabilities,
  });
  const f = fixture(makeProfile('flat'));
  let activeSlot = 'flat';
  f.transport.action = async (id, action, slot) => {
    f.calls.push(['action', action, slot]);
    if (action === 'switch-profile' && slot) activeSlot = slot;
    return f.reply({ profile: makeProfile(activeSlot) });
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true, readyForWalk: true });
    await f.session.refresh();
    await f.session.acquire();
    await f.session.sticks({ x: 0, y: 0 }, { x: -1, y: 0 });
    assert.deepEqual(f.calls.filter(c => c[0] === 'input').at(-1), ['input', 0, 0, 1]);

    await f.session.action('switch-profile', 'handstand');
    assert.equal(f.session.runtimeState.currentPolicy?.id, 'handstand');
    assert.equal(f.session.runtimeState.terrainMode?.current, 'spin');
    await f.session.acquire();
    await f.session.sticks({ x: 0, y: 0 }, { x: 1, y: 0 });
    assert.deepEqual(f.calls.filter(c => c[0] === 'input').at(-1), ['input', 0, 0, -9.5]);

    await f.session.action('switch-profile', 'jump');
    assert.equal(f.session.runtimeState.currentPolicy?.id, 'jump');
    assert.equal(f.session.runtimeState.terrainMode?.current, 'jump');
    await f.session.acquire();
    await f.session.sticks({ x: 0, y: 0 }, { x: 1, y: 0 });
    assert.deepEqual(f.calls.filter(c => c[0] === 'input').at(-1), ['input', 0, 0, -1]);
  } finally {
    f.session.dispose();
  }
});

test('dual-stance bodyHeight preserves elbow vs x stance on enter/exit and elbow_spin scales yaw to 9.5 rad/s', async () => {
  const capabilities = [
    { id: 'flat', kind: 'locomotion', available: true, availability: 'available', label: '', unavailableReason: '', profileId: 'flat_v1' },
    { id: 'height', kind: 'body-height', available: true, availability: 'available', label: '', unavailableReason: '', profileId: 'height_v1' },
    { id: 'elbow_flat', kind: 'locomotion', available: true, availability: 'available', label: '', unavailableReason: '', profileId: 'elbow_flat_v1' },
    { id: 'elbow_spin', kind: 'locomotion', available: true, availability: 'available', label: '', unavailableReason: '', profileId: 'elbow_spin_v1' },
    { id: 'elbow_jump', kind: 'locomotion', available: true, availability: 'available', label: '', unavailableReason: '', profileId: 'elbow_jump_v1' },
    { id: 'elbow_height', kind: 'body-height', available: true, availability: 'available', label: '', unavailableReason: '', profileId: 'elbow_height_v1' },
  ];
  let activeMode = 'elbow_flat';
  const makeProfile = () => ({
    current: `${activeMode}_v1`,
    available: capabilities.map(c => c.profileId),
    descriptions: [],
    currentDescription: '',
    activeModeId: activeMode,
    modeCapabilities: capabilities,
  });
  const f = fixture(makeProfile());
  f.transport.action = async (_id, action, slot) => {
    f.calls.push(['action', action, slot]);
    if (action === 'switch-profile' && slot) activeMode = slot;
    return f.reply({ profile: makeProfile() });
  };
  f.transport.getBodyHeightStatus = async () => ({
    supported: activeMode === 'height' || activeMode === 'elbow_height',
    currentHeightM: activeMode === 'height' || activeMode === 'elbow_height' ? 0.32 : 0.0,
    targetHeightM: activeMode === 'height' || activeMode === 'elbow_height' ? 0.32 : 0.0,
    minHeightM: 0.22,
    maxHeightM: 0.46,
    rateMps: 0.05,
  });
  f.transport.setBodyHeight = async (_id, heightM) => ({
    ...f.reply({ leaseActive: false, principalVerified: true }),
    bodyHeight: { supported: true, currentHeightM: heightM, targetHeightM: heightM, minHeightM: 0.22, maxHeightM: 0.46, rateMps: 0.05 },
  });
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true, readyForWalk: true });
    await f.session.refresh();
    assert.equal(f.session.runtimeState.currentPolicy?.stance, 'elbow');
    assert.equal(f.session.bodyHeight.modeId, 'elbow_height');

    await f.session.setBodyHeightMode(true);
    assert.equal(f.calls.filter(c => c[0] === 'action').at(-1)?.[2], 'elbow_height');
    assert.equal(f.session.bodyHeight.active, true);
    assert.equal(f.session.bodyHeight.modeId, 'elbow_height');

    await f.session.setBodyHeightMode(false);
    assert.equal(f.calls.filter(c => c[0] === 'action').at(-1)?.[2], 'elbow_flat');
    assert.equal(f.session.bodyHeight.active, false);

    await f.session.setBodyHeightMode(true, 'x');
    assert.equal(f.calls.filter(c => c[0] === 'action').at(-1)?.[2], 'height');
    await f.session.setBodyHeightMode(false, 'x');
    assert.equal(f.calls.filter(c => c[0] === 'action').at(-1)?.[2], 'flat');

    await f.session.action('switch-profile', 'elbow_spin');
    assert.equal(f.session.runtimeState.currentPolicy?.id, 'elbow_spin');
    assert.equal(f.session.runtimeState.currentPolicy?.stance, 'elbow');
    assert.equal(f.session.runtimeState.terrainMode?.current, 'spin');
    await f.session.acquire();
    await f.session.sticks({ x: 0, y: 0 }, { x: 1, y: 0 });
    assert.deepEqual(f.calls.filter(c => c[0] === 'input').at(-1), ['input', 0, 0, -9.5]);
  } finally {
    f.session.dispose();
  }
});

test('single-flight native lock: aux reads and recoveryCommand serialize cleanly with action, acquire, setSpeedMode, and refresh without busy disconnects', async () => {
  const f = fixture({
    current: 'flat',
    available: ['flat'],
    descriptions: ['flat: 平地'],
    currentDescription: 'flat: 平地',
    activeModeId: 'flat',
    modeCapabilities: [
      { id: 'flat', kind: 'locomotion', label: '平地', available: true, availability: 'available', profileId: 'flat', unavailableReason: '' },
      { id: 'height', kind: 'body-height', label: '身高', available: true, availability: 'available', profileId: 'height', unavailableReason: '', bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.2, maxHeightM: 0.45, rateMps: 0.05 } },
    ],
  });
  let inFlight = null;
  const serialized = (name, fn) => async (...args) => {
    if (inFlight !== null) throw { code: 'busy', message: `${name} collided with ${inFlight}` };
    inFlight = name;
    try {
      return await fn(...args);
    } finally {
      inFlight = null;
    }
  };

  let releaseSpeedRead, releaseRecoveryRead, releaseHeightRead, releaseRecoveryCmd;
  const origRead = f.transport.read.bind(f.transport);
  const origAction = f.transport.action.bind(f.transport);
  const origAcquire = f.transport.acquire.bind(f.transport);
  f.transport.read = serialized('read', origRead);
  f.transport.action = serialized('action', origAction);
  f.transport.acquire = serialized('acquire', origAcquire);
  f.transport.getSpeedMode = serialized('getSpeedMode', () => new Promise(resolve => { releaseSpeedRead = () => resolve('normal'); }));
  f.transport.setSpeedMode = serialized('setSpeedMode', async (_id, mode) => ({ ...f.reply(), speedMode: mode }));
  f.transport.readRecovery = serialized('readRecovery', () => new Promise(resolve => {
    releaseRecoveryRead = () => resolve({
      service: 'ready', phase: 'idle', modelConfigured: true, enableSequenceVerified: false,
      sessionSelected: false, stableStand: false, locomotionAvailable: true, activeModeId: 'flat',
      reason: '', detail: '', heartbeatFresh: false, heartbeatError: null,
    });
  }));
  f.transport.getBodyHeightStatus = serialized('getBodyHeightStatus', () => new Promise(resolve => {
    releaseHeightRead = () => resolve({ supported: false, currentHeightM: 0, targetHeightM: 0, minHeightM: 0.2, maxHeightM: 0.45, rateMps: 0.05 });
  }));
  f.transport.recoveryCommand = serialized('recoveryCommand', () => new Promise(resolve => {
    releaseRecoveryCmd = () => resolve({
      service: 'ready', phase: 'ready', modelConfigured: true, enableSequenceVerified: false,
      sessionSelected: true, stableStand: false, locomotionAvailable: false, activeModeId: 'recovery',
      reason: '', detail: '', heartbeatFresh: true, heartbeatError: null,
    });
  }));

  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'grounded', motorOutputEnabled: true, readyForWalk: false });
    await f.session.refresh();

    // 1. action() waits for in-flight refreshSpeedMode() instead of hitting native busy and disconnecting.
    const speedPoll = f.session.refreshSpeedMode();
    await tick();
    assert.equal(inFlight, 'getSpeedMode');
    const standTask = f.session.action('stand-up');
    await tick();
    releaseSpeedRead();
    await Promise.all([speedPoll, standTask]);
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.state.failureCode, null);

    // 2. acquire() waits for in-flight refreshRecovery() instead of hitting native busy and disconnecting.
    f.set({ fsmKind: 'standing', motorOutputEnabled: true, readyForWalk: true });
    await f.session.refresh();
    const recPoll = f.session.refreshRecovery();
    await tick();
    assert.equal(inFlight, 'readRecovery');
    const acquireTask = f.session.acquire();
    await tick();
    releaseRecoveryRead();
    await Promise.all([recPoll, acquireTask]);
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.state.leaseActive, true);
    await f.session.interrupt();

    // 3. setSpeedMode() waits for in-flight refreshBodyHeight() instead of hitting native busy.
    const heightPoll = f.session.refreshBodyHeight();
    await tick();
    assert.equal(inFlight, 'getBodyHeightStatus');
    const setSpeedTask = f.session.setSpeedMode('high');
    await tick();
    releaseHeightRead();
    await Promise.all([heightPoll, setSpeedTask]);
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.speedMode, 'high');

    // 4. 500ms refresh() skips cleanly while recoveryCommand() holds the single-flight lock.
    const cmdTask = f.session.recoveryCommand('enter');
    await tick();
    assert.equal(inFlight, 'recoveryCommand');
    await f.session.refresh();
    assert.equal(f.session.state.connected, true);
    releaseRecoveryCmd();
    await cmdTask;
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.state.failureCode, null);
  } finally {
    await f.session.disconnect();
  }
});

test('recoveryCommand cancel preempts an in-flight recovery start without waiting behind auxPending', async () => {
  const f = fixture();
  const cmdOrder = [];
  let releaseStart;
  f.transport.recoveryCommand = async (_id, command) => {
    cmdOrder.push(command);
    if (command === 'start') {
      return new Promise(resolve => {
        releaseStart = () => resolve({
          service: 'ready', phase: 'getting-up', modelConfigured: true, enableSequenceVerified: true,
          sessionSelected: true, stableStand: false, locomotionAvailable: false, activeModeId: 'recovery',
          reason: 'none', detail: '', heartbeatFresh: true, heartbeatError: null,
        });
      });
    }
    return {
      service: 'ready', phase: 'absent', modelConfigured: true, enableSequenceVerified: true,
      sessionSelected: false, stableStand: false, locomotionAvailable: true, activeModeId: 'flat',
      reason: 'none', detail: '', heartbeatFresh: false, heartbeatError: null,
    };
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    const startPromise = f.session.recoveryCommand('start');
    await tick();
    assert.deepEqual(cmdOrder, ['start']);

    // Cancel MUST reach transport immediately while Start is still pending!
    const cancelStatus = await f.session.recoveryCommand('cancel');
    assert.deepEqual(cmdOrder, ['start', 'cancel']);
    assert.equal(cancelStatus.sessionSelected, false);
    assert.equal(f.session.recoveryStatus?.phase, 'absent');

    releaseStart();
    await startPromise.catch(() => undefined);
  } finally {
    await f.session.disconnect();
  }
});

test('recoveryCommand cancel invalidates queued recovery enter/start waiting behind status read or busy retry', async () => {
  const f = fixture();
  const cmdOrder = [];
  let releaseRead;
  let busyOnce = true;
  const origRead = f.transport.read.bind(f.transport);
  f.transport.recoveryCommand = async (_id, command) => {
    cmdOrder.push(command);
    if (command === 'start' && busyOnce) {
      busyOnce = false;
      throw { code: 'busy' };
    }
    return {
      service: 'ready', phase: 'absent', modelConfigured: true, enableSequenceVerified: true,
      sessionSelected: false, stableStand: false, locomotionAvailable: true, activeModeId: 'flat',
      reason: 'none', detail: '', heartbeatFresh: false, heartbeatError: null,
    };
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');

    // 1. Recovery enter queued behind an in-flight read() MUST abort without dispatching after Cancel.
    f.transport.read = () => new Promise(resolve => { releaseRead = () => resolve(f.reply()); });
    const reading = f.session.refresh();
    await tick();
    const queuedEnter = f.session.recoveryCommand('enter');
    await tick();
    assert.deepEqual(cmdOrder, []);
    await f.session.recoveryCommand('cancel');
    assert.deepEqual(cmdOrder, ['cancel']);
    releaseRead();
    await reading;
    await assert.rejects(() => queuedEnter, /已取消摔倒恢复/);
    assert.deepEqual(cmdOrder, ['cancel'], 'queued enter must never dispatch after Cancel');

    // 2. Recovery start waiting in busy retry backoff MUST abort without retrying after Cancel.
    f.transport.read = origRead;
    cmdOrder.length = 0;
    const retryingStart = f.session.recoveryCommand('start');
    await tick();
    assert.deepEqual(cmdOrder, ['start']);
    await f.session.recoveryCommand('cancel');
    await assert.rejects(() => retryingStart, /已取消摔倒恢复/);
    await new Promise(resolve => setTimeout(resolve, 180));
    assert.deepEqual(cmdOrder, ['start', 'cancel'], 'busy retry must not dispatch start again after Cancel');
  } finally {
    await f.session.disconnect();
  }
});

test('recoveryCommand cancel fences in-flight and concurrent status polls without tearing down the control session', async () => {
  const f = fixture();
  let rejectInFlightRead;
  let releaseCancel;
  let readCalls = 0;
  f.transport.read = () => {
    readCalls += 1;
    return new Promise((_resolve, reject) => {
      rejectInFlightRead = () => reject(Object.assign(new Error('cancelled'), { code: 'cancelled' }));
    });
  };
  f.transport.recoveryCommand = async (_id, command) => {
    assert.equal(command, 'cancel');
    return await new Promise(resolve => {
      releaseCancel = () => resolve({
        service: 'ready', phase: 'absent', modelConfigured: true, enableSequenceVerified: true,
        sessionSelected: false, stableStand: false, locomotionAvailable: true, activeModeId: 'flat',
        reason: 'none', detail: '', heartbeatFresh: false, heartbeatError: null,
      });
    });
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');

    // 1. Start a status poll, then issue recovery cancel while that poll is in flight.
    const inFlightPoll = f.session.refresh();
    await tick();
    assert.equal(readCalls, 1);

    const cancelPromise = f.session.recoveryCommand('cancel');
    await tick();

    // 2. A new 500ms refresh tick while cancel is in flight MUST be fenced (must not invoke transport.read).
    await f.session.refresh();
    assert.equal(readCalls, 1, 'refresh() must not dispatch while recovery cancel is in flight');

    // 3. Even if the earlier in-flight status read rejects with cancelled/busy, session MUST remain connected.
    rejectInFlightRead();
    await inFlightPoll;
    assert.equal(f.session.state.connected, true, 'fenced pre-cancel status read rejection must not fail/close the session');
    assert.notEqual(f.session.state.phase, 'error');

    // 4. Finish recovery cancel -> session stays live and recovery status updates cleanly.
    releaseCancel();
    const status = await cancelPromise;
    assert.equal(status.phase, 'absent');
    assert.equal(f.session.state.connected, true);
  } finally {
    await f.session.disconnect();
  }
});

test('recoveryCommand cancel propagates stop_unconfirmed to the session unconfirmed-stop latch', async () => {
  const f = fixture();
  f.transport.recoveryCommand = async (_id, command) => {
    assert.equal(command, 'cancel');
    throw Object.assign(new Error('stop_unconfirmed'), { code: 'stop_unconfirmed' });
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    await assert.rejects(() => f.session.recoveryCommand('cancel'), /stop_unconfirmed/);
    assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
    assert.equal(f.session.canReconnectAfterFailure, false, 'stop_unconfirmed from recovery cancel must latch and block automatic reopen');
  } finally {
    f.session.dispose();
  }
});

test('robot-wide speedLimit scale syncs even while YunZhuo owns control and maps policy limits without double-scaling', async () => {
  const f = fixture();
  let mode = 'normal';
  let scale = 1.0;
  const snapshot = () => {
    const normalVxMax = 1.0;
    const highVxMax = 3.8;
    const baseVx = mode === 'high' ? highVxMax : normalVxMax;
    const baseVy = mode === 'high' ? 1.0 : 0.6;
    const baseYaw = mode === 'high' ? 1.7 : 1.0;
    return {
      speedMode: mode,
      speedScale: scale,
      serverScaleSupported: true,
      normalVxMax,
      highVxMax,
      effectiveVxMax: baseVx * scale,
      effectiveVyMax: baseVy * scale,
      effectiveYawMax: baseYaw * scale,
    };
  };
  f.transport.getSpeedMode = async () => snapshot();
  f.transport.setSpeedMode = async (_id, nextMode, nextScale) => {
    mode = nextMode;
    if (typeof nextScale === 'number') scale = nextScale;
    return { ...f.reply({ leaseActive: false, principalVerified: true }), ...snapshot() };
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    await f.session.refreshSpeedMode();
    assert.equal(f.session.speedMode, 'normal');
    assert.equal(f.session.speedLimit?.normalVxMax, 1.0);
    assert.equal(f.session.speedLimit?.highVxMax, 3.8);
    assert.equal(f.session.speedLimit?.serverScaleSupported, true);

    // 1. Even while physical YunZhuo owns the robot, App can lower global speed limit to 50%.
    f.set({ fsmKind: 'walking', motorOutputEnabled: true, owner: 'yunzhuo', grpcLeaseActive: false });
    await f.session.refresh();
    await f.session.setSpeedLimitScale(0.5);
    assert.equal(f.session.speedLimit?.scale, 0.5);
    assert.equal(f.session.speedLimit?.effectiveVxMax, 0.5);

    // 2. Switching to High @ 50% reports stairs effectiveVxMax = 1.9 m/s, and pre-scaled stick (-0.5) sends 1.9 m/s (no double scaling).
    f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
    await f.session.refresh();
    await f.session.setSpeedMode('high', 0.5);
    assert.equal(f.session.speedMode, 'high');
    assert.equal(f.session.speedLimit?.effectiveVxMax, 1.9);

    await f.session.acquire();
    await f.session.drive({ x: 0, y: -0.5 });
    const lastInput = f.calls.filter(c => c[0] === 'input').at(-1);
    assert.ok(Math.abs(lastInput[1] - 1.9) < 1e-6, `expected 1.9 m/s, got ${lastInput[1]}`);

    // 3. Adjusting speed scale while actively holding lease keeps canUseManualControl true and never interrupts lease.
    const interruptsBefore = f.calls.filter(c => c[0] === 'interrupt').length;
    f.transport.setSpeedMode = async (_id, nextMode, nextScale) => {
      mode = nextMode;
      if (typeof nextScale === 'number') scale = nextScale;
      return { ...f.reply({ leaseActive: true, principalVerified: true }), ...snapshot() };
    };
    const scalePromise = f.session.setSpeedLimitScale(0.3);
    assert.equal(f.session.canUseManualControl, true, 'scale-only update must not flip busy/canUseManualControl false mid-walk');
    await scalePromise;
    assert.equal(f.session.state.leaseActive, true, 'scale-only update must preserve active walking lease');
    assert.equal(f.calls.filter(c => c[0] === 'interrupt').length, interruptsBefore, 'scale-only update must not trigger interrupt');
    assert.ok(Math.abs((f.session.speedLimit?.effectiveVxMax ?? 0) - 3.8 * 0.3) < 1e-6);

    // 4. Remote/delayed policy switch observed in refresh() triggers immediate getSpeedMode() refresh for new policy limits.
    await f.session.interrupt();
    let getSpeedCalls = 0;
    f.transport.getSpeedMode = async () => {
      getSpeedCalls += 1;
      return {
        speedMode: mode,
        speedScale: scale,
        serverScaleSupported: true,
        normalVxMax: 1.0,
        highVxMax: 2.5,
        effectiveVxMax: 2.5 * scale,
        effectiveVyMax: 1.0 * scale,
        effectiveYawMax: 1.0 * scale,
      };
    };
    f.transport.read = async () => ({
      ...f.reply({ leaseActive: false, principalVerified: true }),
      profile: { current: 'flat', available: ['flat', 'stairs'], descriptions: ['平地', '楼梯'], currentDescription: '平地', activeModeId: 'flat' },
    });
    await f.session.refresh();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(getSpeedCalls, 1, 'profile change in refresh() must auto-refresh speed limits');
    assert.equal(f.session.speedLimit?.highVxMax, 2.5);
  } finally {
    f.session.dispose();
  }
});

test('stairs Normal mode hard-caps forward to <=1.0 m/s and reverse to <=0.75 m/s even if robot advertises legacy vx_max=3.8', async () => {
  const f = fixture();
  let mode = 'normal';
  let getSpeedCalls = 0;
  f.transport.getSpeedMode = async () => {
    getSpeedCalls += 1;
    if (getSpeedCalls === 1) throw Object.assign(new Error('busy'), { code: 'busy' });
    return {
      speedMode: mode,
      speedScale: 1.0,
      serverScaleSupported: true,
      normalVxMax: 3.8,
      highVxMax: 3.8,
      effectiveVxMax: 3.8,
      effectiveVyMax: 1.0,
      effectiveYawMax: 1.7,
    };
  };
  f.transport.setSpeedMode = async (_id, nextMode) => {
    mode = nextMode;
    return {
      ...f.reply({ leaseActive: false, principalVerified: true }),
      speedMode: mode,
      speedScale: 1.0,
      serverScaleSupported: true,
      normalVxMax: 3.8,
      highVxMax: 3.8,
      effectiveVxMax: 3.8,
      effectiveVyMax: 1.0,
      effectiveYawMax: 1.7,
    };
  };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
    f.transport.read = async () => ({
      ...f.reply({ leaseActive: false, principalVerified: true }),
      profile: { current: 'stairs', available: ['flat', 'stairs'], descriptions: ['平地', '楼梯'], currentDescription: '楼梯', activeModeId: 'stairs' },
    });
    await f.session.refresh();
    await f.session.refreshSpeedMode({ retryOnBusy: true });
    assert.equal(getSpeedCalls, 2, 'retryOnBusy must retry after transient busy error');

    await f.session.acquire();
    await f.session.drive({ x: 0, y: -1.0 });
    const fwdInput = f.calls.filter(c => c[0] === 'input').at(-1);
    assert.ok(Math.abs(fwdInput[1] - 1.0) < 1e-6, `stairs Normal forward must cap at 1.0 m/s, got ${fwdInput[1]}`);

    await f.session.interrupt();
    await f.session.acquire();
    await f.session.drive({ x: 0, y: 1.0 });
    const revInput = f.calls.filter(c => c[0] === 'input').at(-1);
    assert.ok(Math.abs(revInput[1] - (-0.75)) < 1e-6, `stairs Normal reverse must cap at -0.75 m/s, got ${revInput[1]}`);

    await f.session.interrupt();
    await f.session.setSpeedMode('high', 1.0);
    await f.session.acquire();
    await f.session.drive({ x: 0, y: -1.0 });
    const highInput = f.calls.filter(c => c[0] === 'input').at(-1);
    assert.ok(Math.abs(highInput[1] - 3.0) < 1e-6, `stairs High forward must clamp to ControlWire 3.0 m/s, got ${highInput[1]}`);
  } finally {
    f.session.dispose();
  }
});

test('P0-02: High mode clamps forward/lateral to ±3.0 m/s, applies highVxReverseMax, and clears stale reverse cap on policy refresh', async () => {
  const f = fixture();
  let snapshot = {
    speedMode: 'high',
    speedScale: 1.0,
    serverScaleSupported: true,
    normalVxMax: 1.0,
    highVxMax: 3.8,
    highVxReverseMax: 2.0,
    effectiveVxMax: 3.8,
    effectiveVyMax: 4.0,
    effectiveYawMax: 1.7,
  };
  f.transport.getSpeedMode = async () => snapshot;
  f.transport.setSpeedMode = async (_id, nextMode, nextScale) => ({
    ...f.reply({ leaseActive: false, principalVerified: true }),
    ...snapshot,
    speedMode: nextMode,
    ...(typeof nextScale === 'number' ? { speedScale: nextScale } : {}),
  });
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
    await f.session.refresh();
    await f.session.refreshSpeedMode();
    assert.equal(f.session.speedLimit?.highVxReverseMax, 2.0);

    await f.session.acquire();
    await f.session.drive({ x: 0, y: -1.0 });
    let lastInput = f.calls.filter(c => c[0] === 'input').at(-1);
    assert.equal(lastInput[1], 3.0, 'forward > 3.0 must clamp to +3.0 m/s');
    assert.equal(f.session.state.connected, true);
    assert.equal(f.session.state.leaseActive, true);

    await f.session.interrupt();
    await f.session.acquire();
    await f.session.drive({ x: 0, y: 1.0 });
    lastInput = f.calls.filter(c => c[0] === 'input').at(-1);
    assert.equal(lastInput[1], -2.0, 'reverse must honor highVxReverseMax (2.0 m/s)');

    await f.session.interrupt();
    await f.session.acquire();
    await f.session.drive({ x: 1.0, y: 0 });
    lastInput = f.calls.filter(c => c[0] === 'input').at(-1);
    assert.equal(lastInput[2], -3.0, 'lateral right > 3.0 must clamp to -3.0 m/s');

    await f.session.interrupt();
    await f.session.acquire();
    await f.session.drive({ x: -1.0, y: 0 });
    lastInput = f.calls.filter(c => c[0] === 'input').at(-1);
    assert.equal(lastInput[2], 3.0, 'lateral left > 3.0 must clamp to +3.0 m/s');

    await f.session.interrupt();
    snapshot = {
      speedMode: 'high',
      speedScale: 1.0,
      serverScaleSupported: true,
      normalVxMax: 1.0,
      highVxMax: 2.5,
      effectiveVxMax: 2.5,
      effectiveVyMax: 1.0,
      effectiveYawMax: 1.0,
    };
    await f.session.refreshSpeedMode();
    assert.equal(f.session.speedLimit?.highVxReverseMax, undefined, 'policy refresh without highVxReverseMax must clear stale value');
  } finally {
    f.session.dispose();
  }
});

test('P0-02 (transport): brainstemControlTransport getSpeedMode and setSpeedMode forward highVxReverseMax', async () => {
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/services/brainstemControl.ts', import.meta.url), 'utf8');
  const mod = { exports: {} };
  let replyReverseMax = 2.0;
  vm.runInNewContext(ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: mod,
    exports: mod.exports,
    Date,
    require(name) {
      if (name === 'expo') {
        return {
          requireOptionalNativeModule: () => ({
            openControl: async () => ({}),
            closeControl: async () => undefined,
            readControlStatus: async () => ({}),
            controlAction: async () => ({}),
            acquireControl: async () => ({}),
            sendControlInput: async () => ({}),
            interruptControl: async () => null,
            getSpeedMode: async () => ({
              speedMode: 'high',
              speedScale: 1.0,
              serverScaleSupported: true,
              normalVxMax: 1.0,
              highVxMax: 3.8,
              highVxReverseMax: replyReverseMax,
              effectiveVxMax: 3.8,
              effectiveVyMax: 1.0,
              effectiveYawMax: 1.7,
            }),
            setSpeedLimit: async (_id, mode, scale) => ({
              status: {
                fsmKind: 'standing', transition: 'none', owner: 'none',
                motorOutputEnabled: true, criticalMotorFault: false, grpcLeaseActive: false, readyForWalk: false,
              },
              leaseActive: false,
              principalVerified: false,
              leaseOwnerMatched: false,
              speedMode: mode,
              speedScale: scale,
              serverScaleSupported: true,
              normalVxMax: 1.0,
              highVxMax: 3.8,
              highVxReverseMax: replyReverseMax,
              effectiveVxMax: 3.8 * scale,
              effectiveVyMax: 1.0 * scale,
              effectiveYawMax: 1.7 * scale,
            }),
          }),
        };
      }
      if (name === 'react-native') return { Platform: { OS: 'android' } };
      if (name === './brainstemGrpc') return { validateBrainstemEndpoint: () => ({ host: '127.0.0.1', port: 13145 }), isBrainstemLanAvailable: () => false };
      if (name === '../features/control/robotRecovery') return { projectRobotRecoveryStatus: () => null };
      throw new Error(`Unexpected dep ${name}`);
    },
  });
  const snap = await mod.exports.brainstemControlTransport.getSpeedMode('s1');
  assert.equal(snap.highVxReverseMax, 2.0);
  const updated = await mod.exports.brainstemControlTransport.setSpeedMode('s1', 'high', 0.5);
  assert.equal(updated.highVxReverseMax, 2.0);
  replyReverseMax = 99;
  const clampedOut = await mod.exports.brainstemControlTransport.getSpeedMode('s1');
  assert.equal(clampedOut.highVxReverseMax, undefined);
});

test('failed emergencyStop latches stop_unconfirmed even when no local lease was touched and error is cancelled or background', async () => {
  for (const code of ['cancelled', 'background', 'unavailable']) {
    const f = fixture();
    f.transport.emergencyStop = async () => { throw Object.assign(new Error(code), { code }); };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await assert.rejects(() => f.session.emergencyStop(), /停止请求未确认/);
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', `code=${code} must latch stop_unconfirmed`);
      assert.equal(f.session.canReconnectAfterFailure, false, `code=${code} must block automatic reconnect`);
    } finally {
      f.session.dispose();
    }
  }
});

test('history speed crossing 0.05 m/s threshold (0.049 -> 0.051) immediately notifies listeners and blocks switch-profile', async () => {
  let emitHistory = null;
  const f = fixture();
  f.transport.listenHistory = (_id, cb) => { emitHistory = cb; return () => { emitHistory = null; }; };
  try {
    await f.session.connect(endpoint, 'doso-g20@robot');
    f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
    await f.session.refresh();
    assert.ok(emitHistory, 'history listener must be armed');
    emitHistory({ commandKind: 'walk', walkX: 0.049, walkY: 0, walkZ: 0 });
    assert.equal(f.session.operationReadiness.switchPolicy.ready, true);

    let notifications = 0;
    const unsub = f.session.subscribe(() => { notifications += 1; });
    emitHistory({ commandKind: 'walk', walkX: 0.051, walkY: 0, walkZ: 0 });
    assert.equal(notifications, 1, '0.049 -> 0.051 m/s threshold crossing must immediately notify React');
    assert.equal(f.session.operationReadiness.switchPolicy.ready, false);
    assert.equal(f.session.operationReadiness.switchPolicy.blockedReason, '行走中不可切换');
    const actionCallsBefore = f.calls.filter(c => c[0] === 'action').length;
    await assert.rejects(() => f.session.action('switch-profile', 'stairs'), /不允许/);
    assert.equal(f.calls.filter(c => c[0] === 'action').length, actionCallsBefore, 'moving speed > 0.05 m/s must block wire switch-profile');

    notifications = 0;
    emitHistory({ commandKind: 'walk', walkX: 0.049, walkY: 0, walkZ: 0 });
    assert.equal(notifications, 1, '0.051 -> 0.049 m/s threshold crossing back below gate must notify React');
    assert.equal(f.session.operationReadiness.switchPolicy.ready, true);
    unsub();
  } finally {
    f.session.dispose();
  }
});

test('R4-P0-01 / R4-P0-04 / R4-P0-07: external fatal gate blocks queued recovery/sit/disable after readDone, double-tap emergencyStop retries transport, and acquiring-state legacy interrupt latches stop_unconfirmed', async () => {
  for (const scenario of ['recovery-enter', 'ota-sit', 'ota-disable']) {
    const f = fixture();
    let fatalBlocked = false;
    let releaseRead = null;
    const dispatched = [];
    const origRead = f.transport.read;
    const origAction = f.transport.action;
    f.transport.action = async (id, act, profile, joints) => {
      dispatched.push(['action', act]);
      return origAction(id, act, profile, joints);
    };
    f.transport.recoveryCommand = async (_id, cmd) => {
      dispatched.push(['recovery', cmd]);
      return { service: 'available', active: false, phase: 'idle', sessionSelected: false, profileSupported: true };
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set(scenario === 'ota-disable'
        ? { fsmKind: 'grounded', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false, criticalMotorFault: false }
        : { fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false, criticalMotorFault: false });
      await f.session.refresh();
      f.session.setExternalFatalMotorFaultGate(() => fatalBlocked);

      f.transport.read = () => new Promise(resolve => { releaseRead = () => resolve(f.reply()); });
      const pendingRefresh = f.session.refresh();
      const opPromise = scenario === 'recovery-enter'
        ? f.session.recoveryCommand('enter')
        : scenario === 'ota-sit'
          ? f.session.action('sit-down', undefined, undefined, { blockOnExternalFatal: true })
          : f.session.action('disable', undefined, undefined, { blockOnExternalFatal: true });
      fatalBlocked = true;
      f.transport.read = origRead;
      releaseRead();
      await pendingRefresh;
      await assert.rejects(() => opPromise, /critical_motor_fault|存在严重电机故障/);
      assert.deepEqual(dispatched, [], `${scenario}: fatal fault during readDone must block transport dispatch`);
      if (scenario === 'recovery-enter') {
        await f.session.recoveryCommand('cancel');
        assert.deepEqual(dispatched, [['recovery', 'cancel']], 'recovery cancel must remain reachable under fatal fault');
      }
    } finally {
      f.session.dispose();
    }
  }

  {
    const f = fixture();
    let stopTransportCalls = 0;
    let resolveFirstStop = null;
    f.transport.emergencyStop = () => {
      stopTransportCalls += 1;
      if (stopTransportCalls === 1) {
        return new Promise(resolve => {
          resolveFirstStop = () => {
            f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
            resolve(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
          };
        });
      }
      f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
      return Promise.resolve(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      const first = f.session.emergencyStop();
      assert.equal(stopTransportCalls, 1);
      const second = f.session.emergencyStop();
      resolveFirstStop();
      await Promise.all([first, second]);
      assert.equal(stopTransportCalls, 2, 'R4-P0-04: second STOP during in-flight first STOP must dispatch a 2nd transport RPC');
    } finally {
      f.session.dispose();
    }
  }

  {
    const f = fixture();
    f.transport.emergencyStop = undefined;
    let resolveAcquire = null;
    f.transport.acquire = () => new Promise(resolve => { resolveAcquire = resolve; });
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      const acquiringPromise = f.session.acquire();
      f.set({ fsmKind: 'walking', motorOutputEnabled: true, owner: 'yunzhuo', grpcLeaseActive: false });
      f.transport.interrupt = async () => f.reply({ leaseActive: false, leaseOwnerMatched: false });
      await assert.rejects(() => f.session.emergencyStop(), /停止请求未确认/);
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', 'R4-P0-07: acquiring-state legacy interrupt with walking external remote must latch stop_unconfirmed');
      resolveAcquire?.(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
      await acquiringPromise.catch(() => undefined);
    } finally {
      f.session.dispose();
    }
  }
});

test('R5-P0-01 / R5-P0-02 / R5-P1-01 / R5-P1-02: double STOP retries on timeout/walking and never cross-fires to s2, Clear-All gate blocks J31 after readDone, acquire re-checks fatal after publish, and setSpeedMode high blocks external fatal', async () => {
  // 1a. R5-P0-01: First emergencyStop times out -> queued 2nd emergencyStop STILL dispatches on s1 BEFORE fail()!
  {
    const f = fixture();
    const stopSessions = [];
    let settleFirst = null;
    f.transport.emergencyStop = (id) => {
      stopSessions.push(id);
      if (stopSessions.length === 1) {
        return new Promise((_res, rej) => { settleFirst = () => rej({ code: 'timeout' }); });
      }
      f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
      return Promise.resolve(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      const p1 = f.session.emergencyStop();
      const p2 = f.session.emergencyStop();
      settleFirst();
      const [r1, r2] = await Promise.allSettled([p1, p2]);
      assert.deepEqual(stopSessions, ['s1', 's1'], 'R5-P0-01: timeout on 1st STOP must still dispatch queued 2nd STOP on s1');
      assert.equal(r1.status, 'rejected');
      assert.equal(r2.status, 'fulfilled');
      assert.equal(f.session.state.phase, 'ready');
    } finally {
      f.session.dispose();
    }
  }

  // 1b. R5-P0-01: First emergencyStop returns external walking -> queued 2nd STOP also returns walking -> BOTH dispatch on s1, BOTH reject, stop_unconfirmed latched!
  {
    const f = fixture();
    const stopSessions = [];
    let settleFirst = null;
    f.transport.emergencyStop = (id) => {
      stopSessions.push(id);
      f.set({ fsmKind: 'walking', motorOutputEnabled: true, owner: 'yunzhuo', grpcLeaseActive: false });
      if (stopSessions.length === 1) {
        return new Promise(res => { settleFirst = () => res(f.reply({ leaseActive: false, leaseOwnerMatched: false })); });
      }
      return Promise.resolve(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      const p1 = f.session.emergencyStop();
      const p2 = f.session.emergencyStop();
      settleFirst();
      const [r1, r2] = await Promise.allSettled([p1, p2]);
      assert.deepEqual(stopSessions, ['s1', 's1'], 'R5-P0-01: external walking on 1st STOP must still execute 2nd STOP on s1');
      assert.equal(r1.status, 'rejected');
      assert.equal(r2.status, 'rejected');
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
    } finally {
      f.session.dispose();
    }
  }

  // 1c. R5-P0-01: Disconnect s1 and connect s2 while 1st STOP + queued 2nd STOP are pending -> ZERO cross-fire on s2!
  {
    const f = fixture();
    const stopSessions = [];
    let settleFirst = null;
    f.transport.emergencyStop = (id) => {
      stopSessions.push(id);
      if (stopSessions.length === 1) {
        return new Promise(res => {
          settleFirst = () => {
            f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
            res(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
          };
        });
      }
      return Promise.resolve(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      const p1 = f.session.emergencyStop();
      const p2 = f.session.emergencyStop();
      await f.session.disconnect();
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', 'disconnect during in-flight force stop latches stop_unconfirmed');
      await assert.rejects(() => p2, /停止请求未确认/);
      assert.equal(await f.session.connect({ ...endpoint, host: '192.0.2.2' }, 'doso-g20@robot'), true);
      settleFirst();
      await p1;
      assert.deepEqual(stopSessions, ['s1'], 'R5-P0-01: queued STOP retry from s1 MUST NEVER fire on replacement session s2');
    } finally {
      f.session.dispose();
    }
  }

  // 2. R5-P0-02: Queued Clear-All (jointIds=undefined) blocked when externalClearFaultGate flips false during readDone!
  {
    const f = fixture();
    let allowClearAll = true;
    let releaseRead = null;
    const actionCalls = [];
    const origRead = f.transport.read;
    const origAction = f.transport.action;
    f.transport.action = async (id, act, profile, joints) => {
      actionCalls.push([act, joints ?? null]);
      return origAction(id, act, profile, joints);
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'grounded', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false, criticalMotorFault: true });
      await f.session.refresh();
      f.session.setExternalClearFaultGate(ids => (!ids || ids.length === 0 ? allowClearAll : true));
      f.transport.read = () => new Promise(resolve => { releaseRead = () => resolve(f.reply()); });
      const pendingRead = f.session.refresh();
      const clearPromise = f.session.action('clear-motor-fault', undefined, undefined);
      allowClearAll = false; // J31 0x40 arrives during readDone!
      f.transport.read = origRead;
      releaseRead();
      await pendingRead;
      await assert.rejects(() => clearPromise, /clear_motor_fault_blocked/);
      assert.deepEqual(actionCalls, [], 'R5-P0-02: queued Clear-All must NOT dispatch after J31 fault arrives during readDone');
    } finally {
      f.session.dispose();
    }
  }

  // 3. R5-P1-01: Fatal injected synchronously inside publish('operating') subscriber aborts acquire() before transport.acquire!
  {
    const f = fixture();
    let fatal = false;
    let acquireCalls = 0;
    const origAcquire = f.transport.acquire;
    f.transport.acquire = async (...args) => {
      acquireCalls += 1;
      return origAcquire(...args);
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false, criticalMotorFault: false });
      await f.session.refresh();
      f.session.setExternalFatalMotorFaultGate(() => fatal);
      const unsub = f.session.subscribe(() => {
        if (f.session.state.phase === 'operating') {
          fatal = true;
        }
      });
      await f.session.acquire();
      unsub();
      assert.equal(acquireCalls, 0, 'R5-P1-01: fatal injected during publish(operating) must abort BEFORE transport.acquire');
      assert.equal(f.session.state.leaseActive, false);
      assert.equal(f.session.state.phase, 'ready');
    } finally {
      f.session.dispose();
    }
  }

  // 4. R5-P1-02: External fatal arriving during refresh() blocks setSpeedMode('high', 0.7) AND setSpeedMode('high')!
  for (const scale of [0.7, undefined]) {
    const f = fixture();
    let fatal = false;
    let releaseRead = null;
    const speedCalls = [];
    const origRead = f.transport.read;
    f.transport.setSpeedMode = async (id, mode, s) => {
      speedCalls.push([id, mode, s]);
      return { ...f.reply(), speedMode: mode, speedScale: s ?? 1, serverScaleSupported: true };
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false, criticalMotorFault: false });
      await f.session.refresh();
      f.session.setExternalFatalMotorFaultGate(() => fatal);
      f.transport.read = () => new Promise(resolve => { releaseRead = () => resolve(f.reply()); });
      const pendingRead = f.session.refresh();
      const speedPromise = scale === undefined
        ? f.session.setSpeedMode('high')
        : f.session.setSpeedMode('high', scale);
      fatal = true;
      f.transport.read = origRead;
      releaseRead();
      await pendingRead;
      await assert.rejects(() => speedPromise, /不允许此操作/);
      assert.deepEqual(speedCalls, [], `R5-P1-02: external fatal must block setSpeedMode('high', ${String(scale)})`);
    } finally {
      f.session.dispose();
    }
  }
});

test('R6-P0-03 / R6-P0-06 / R6-P1-03: distinct s1->s2 E-Stop exit-window zero orphans, yunzhuo walking unconfirmed, per-target unconfirmedStopTargets, compensating interrupt failure, acquire & onBeforeDispatch re-entry', async () => {
  // 1. R6-P0-03 Variant A: Re-entrant emergencyStop() from subscriber AND microtask on exit window -> ZERO orphan promises!
  for (const mode of ['subscriber', 'microtask']) {
    const f = fixture();
    const stopIds = [];
    let callIdx = 0;
    let resolveFirst = null;
    f.transport.emergencyStop = (id) => {
      stopIds.push(id);
      callIdx += 1;
      if (callIdx === 1) {
        return new Promise(res => {
          resolveFirst = () => {
            f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
            res(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
          };
        });
      }
      f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
      return Promise.resolve(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      let secondPromise = null;
      let fired = false;
      const unsub = f.session.subscribe(() => {
        if (mode === 'subscriber' && !fired && f.session.state.status?.fsmKind === 'damping') {
          fired = true;
          secondPromise = f.session.emergencyStop();
        }
      });
      const firstPromise = f.session.emergencyStop();
      resolveFirst();
      if (mode === 'microtask') {
        queueMicrotask(() => {
          secondPromise = f.session.emergencyStop();
        });
      }
      await firstPromise;
      await Promise.resolve();
      assert.ok(secondPromise, `${mode}: second emergencyStop must have been invoked`);
      await Promise.race([
        secondPromise,
        new Promise((_, rej) => setTimeout(() => rej(new Error(`orphan promise in ${mode}`)), 150)),
      ]);
      unsub();
      assert.deepEqual(stopIds, ['s1', 's1'], `R6-P0-03 (${mode}): both emergencyStop calls must execute cleanly without hanging`);
    } finally {
      f.session.dispose();
    }
  }

  // 2. R6-P0-03 Variant C: Held local lease + external yunzhuo still walking MUST NOT confirm emergencyStop!
  {
    const f = fixture();
    f.transport.emergencyStop = async () => {
      f.set({ fsmKind: 'walking', motorOutputEnabled: true, owner: 'yunzhuo', grpcLeaseActive: false });
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);
      await assert.rejects(() => f.session.emergencyStop(), /停止请求未确认/);
      assert.equal(f.session.state.phase, 'error');
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', 'R6-P0-03 C: yunzhuo walking after local lease release must latch stop_unconfirmed');
      assert.equal(f.session.canReconnectAfterFailure, false);
    } finally {
      f.session.dispose();
    }
  }

  // 3. R6-P0-03 Variant D: Distinct session IDs s1 -> s2 preserve per-target unconfirmedStopTargets for Robot A!
  {
    const f = fixture();
    let openSeq = 0;
    const origOpen = f.transport.open;
    f.transport.open = async (ep, principal) => {
      const r = await origOpen(ep, principal);
      openSeq += 1;
      return { ...r, sessionId: `s${openSeq}` };
    };
    const stopSessions = [];
    let settleFirst = null;
    f.transport.emergencyStop = (id) => {
      stopSessions.push(id);
      if (stopSessions.length === 1) {
        return new Promise(res => {
          settleFirst = () => {
            f.set({ fsmKind: 'walking', motorOutputEnabled: true, owner: 'yunzhuo', grpcLeaseActive: false });
            res(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
          };
        });
      }
      return Promise.resolve(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
    };
    const epA = { ...endpoint, host: '192.0.2.1' };
    const epB = { ...endpoint, host: '192.0.2.2' };
    try {
      await f.session.connect(epA, 'doso-g20@robot');
      const seq1 = f.session.connectionSequence;
      const p1 = f.session.emergencyStop();
      await f.session.disconnect();
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
      assert.equal(f.session.hasUnconfirmedStopForTarget(epA), true);
      // Manual connect to Robot B succeeds with distinct session s2 and incremented connectionSequence,
      // while Robot A's unconfirmed-stop record remains tracked independently!
      assert.equal(await f.session.connect(epB, 'doso-g20@robot'), true);
      assert.ok(f.session.connectionSequence > seq1);
      assert.equal(f.session.state.phase, 'ready');
      assert.equal(f.session.hasUnconfirmedStopForTarget(epA), true, 'R6-P0-03 D: Robot B connect must NOT erase Robot A unconfirmed-stop record');
      assert.equal(f.session.hasUnconfirmedStopForTarget(epB), false);
      assert.deepEqual(f.session.unconfirmedStopTargets, ['192.0.2.1:13145']);
      // Automatic reconnect to Robot A remains blocked while Robot A has unconfirmed stop!
      await f.session.disconnect();
      assert.equal(await f.session.connect(epA, 'doso-g20@robot', true), false, 'automatic reconnect to unconfirmed target A must remain blocked');
      settleFirst();
      await assert.rejects(() => p1, /停止请求未确认/);
      assert.deepEqual(stopSessions, ['s1'], 'distinct session IDs prove s1 stop never fired on s2');
    } finally {
      f.session.dispose();
    }
  }

  // 4. R6-P0-06: Held local lease + external fatal precondition + failing compensating interrupt MUST latch stop_unconfirmed!
  for (const opKind of ['action', 'speed', 'bodyHeight']) {
    const f = fixture({
      current: 'height_v2',
      available: ['flat_v1', 'height_v2'],
      descriptions: [],
      currentDescription: '',
      activeModeId: 'height',
      modeCapabilities: [
        { id: 'flat', kind: 'locomotion', available: true, availability: 'available', label: '', unavailableReason: '', profileId: 'flat_v1' },
        {
          id: 'height', kind: 'body-height', available: true, availability: 'available', label: '', unavailableReason: '',
          profileId: 'height_v2', bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 },
        },
      ],
    });
    let fatal = false;
    f.transport.setSpeedMode = async () => { throw new Error('must not dispatch setSpeedMode'); };
    f.transport.setBodyHeight = async () => { throw new Error('must not dispatch setBodyHeight'); };
    f.transport.getBodyHeightStatus = async () => ({
      supported: true, currentHeightM: 0.375, targetHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05,
    });
    f.transport.interrupt = async () => { throw { code: 'stop_unconfirmed' }; };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshBodyHeight();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);
      f.session.setExternalFatalMotorFaultGate(() => fatal);
      fatal = true;
      const runOp = opKind === 'action'
        ? () => f.session.action('stand-up')
        : opKind === 'speed'
          ? () => f.session.setSpeedMode('high')
          : () => f.session.setBodyHeight(0.32);
      await assert.rejects(runOp, /停止请求未确认/);
      assert.equal(f.session.state.phase, 'error', `R6-P0-06 (${opKind}): failed compensating interrupt must NOT publish ready`);
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
      assert.equal(f.session.canReconnectAfterFailure, false);
    } finally {
      f.session.dispose();
    }
  }

  // 5. R6-P1-03: Subscriber emergencyStop() during acquire()'s publish('operating') must NOT have its busy flag cleared by old acquire(),
  //    AND emergencyStop() inside action()'s onBeforeDispatch MUST block transport.action!
  {
    const f = fixture();
    let resolveStop = null;
    let acquireWireCalls = 0;
    const origAcquire = f.transport.acquire;
    f.transport.acquire = async (...args) => {
      acquireWireCalls += 1;
      return origAcquire(...args);
    };
    f.transport.emergencyStop = () => new Promise(res => {
      resolveStop = () => {
        f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
        res(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
      };
    });
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      let stopTriggered = false;
      let stopPromise = null;
      const unsub = f.session.subscribe(() => {
        if (!stopTriggered && f.session.state.phase === 'operating') {
          stopTriggered = true;
          stopPromise = f.session.emergencyStop();
        }
      });
      await f.session.acquire();
      unsub();
      assert.ok(stopPromise);
      assert.equal(f.session.canAcquire, false, 'R6-P1-03: old acquire rollback must NOT clear busy while emergencyStop is pending');
      await f.session.acquire();
      assert.equal(acquireWireCalls, 0, 'R6-P1-03: second acquire while emergencyStop is pending must NOT hit wire');
      resolveStop();
      await stopPromise;
    } finally {
      f.session.dispose();
    }
  }
  {
    const f = fixture();
    const wire = [];
    const origAction = f.transport.action;
    f.transport.action = async (id, act, p, j) => {
      wire.push([act, id]);
      return origAction(id, act, p, j);
    };
    f.transport.emergencyStop = async (id) => {
      wire.push(['stop', id]);
      f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'grounded', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false, criticalMotorFault: true });
      await f.session.refresh();
      let stopPromise = null;
      await assert.rejects(() => f.session.action('clear-motor-fault', undefined, undefined, {
        onBeforeDispatch: () => {
          stopPromise = f.session.emergencyStop();
        },
      }), /控制连接已变化/);
      await stopPromise;
      assert.deepEqual(wire, [['stop', 's1']], 'R6-P1-03: emergencyStop inside onBeforeDispatch must prevent transport.action dispatch');
    } finally {
      f.session.dispose();
    }
  }
});

test('R7-P0-03 / R7-P0-04 / R7-P0-05 / R7-P0-06: stale s1 E-Stop never erases s2 failure, canonical host keys block equivalent reconnects, contradictory walking+disabled never confirms stop, and status-less/null lease release fails closed', async () => {
  // 1. R7-P0-03: s1 E-Stop hangs -> disconnect -> s2 connects to A & fails E-Stop -> connect B -> late s1 resolves confirmed
  //    -> Robot A's newer s2 unconfirmed-stop record MUST survive and block automatic reconnect!
  {
    const f = fixture();
    let openSeq = 0;
    const origOpen = f.transport.open;
    f.transport.open = async (ep, principal) => {
      const r = await origOpen(ep, principal);
      openSeq += 1;
      return { ...r, sessionId: `s${openSeq}` };
    };
    let resolveS1Stop = null;
    f.transport.emergencyStop = (id) => {
      if (id === 's1') {
        return new Promise(res => {
          resolveS1Stop = () => res({
            ...f.reply({ leaseActive: false, leaseOwnerMatched: false }),
            status: { fsmKind: 'damping', transition: 'none', motorOutputEnabled: false, owner: 'none', criticalMotorFault: false, grpcLeaseActive: false, readyForWalk: false },
          });
        });
      }
      return Promise.reject({ code: 'stop_unconfirmed' });
    };
    const epA = { ...endpoint, host: '192.0.2.10' };
    const epB = { ...endpoint, host: '192.0.2.20' };
    try {
      await f.session.connect(epA, 'doso-g20@robot');
      const p1 = f.session.emergencyStop();
      await f.session.disconnect();
      assert.equal(f.session.hasUnconfirmedStopForTarget(epA), true);
      // Manual reconnect s2 to Robot A, then s2 E-Stop fails!
      assert.equal(await f.session.connect(epA, 'doso-g20@robot'), true);
      await assert.rejects(() => f.session.emergencyStop(), /停止请求未确认/);
      assert.equal(f.session.hasUnconfirmedStopForTarget(epA), true);
      // Connect to Robot B, then late s1 E-Stop resolves confirmed!
      assert.equal(await f.session.connect(epB, 'doso-g20@robot'), true);
      resolveS1Stop();
      await p1;
      assert.equal(f.session.hasUnconfirmedStopForTarget(epA), true, 'R7-P0-03: late s1 E-Stop success must NOT delete newer s2 unconfirmed-stop record');
      await f.session.disconnect();
      assert.equal(await f.session.connect(epA, 'doso-g20@robot', true), false, 'R7-P0-03: automatic reconnect to A must remain blocked');
    } finally {
      f.session.dispose();
    }
  }

  // 2. R7-P0-04: Equivalent host representations (DNS casing & IPv6 brackets/zeros) share one canonical unconfirmed-stop key!
  for (const [firstHost, equivHost] of [
    ['Robot.EXAMPLE.test', 'robot.example.test'],
    ['[2001:0db8::1]', '2001:db8::1'],
  ]) {
    const f = fixture();
    f.transport.emergencyStop = async () => { throw { code: 'stop_unconfirmed' }; };
    try {
      await f.session.connect({ ...endpoint, host: firstHost }, 'doso-g20@robot');
      await assert.rejects(() => f.session.emergencyStop(), /停止请求未确认/);
      assert.equal(f.session.hasUnconfirmedStopForTarget({ ...endpoint, host: equivHost }), true, `R7-P0-04: ${firstHost} must match ${equivHost}`);
      const equivStr = equivHost.includes(':') ? `[${equivHost}]:13145` : `${equivHost}:13145`;
      assert.equal(f.session.hasUnconfirmedStopForTarget(equivStr), true);
      assert.equal(f.session.hasUnconfirmedStopForTarget(equivHost), true);
      // Connect to another robot to clear global stopUnconfirmed, then attempt automatic reconnect with equivalent host spelling!
      await f.session.connect({ ...endpoint, host: '192.0.2.99' }, 'doso-g20@robot');
      await f.session.disconnect();
      assert.equal(await f.session.connect({ ...endpoint, host: equivHost }, 'doso-g20@robot', true), false, `R7-P0-04: automatic reconnect via ${equivHost} must remain blocked`);
    } finally {
      f.session.dispose();
    }
  }

  // 3. R7-P0-05: Contradictory { walking/transitioning + motorOutputEnabled: false } MUST NEVER confirm E-Stop or clear unconfirmedStopTargets!
  for (const fsmKind of ['walking', 'transitioning']) {
    const f = fixture();
    f.transport.emergencyStop = async () => {
      f.set({ fsmKind, motorOutputEnabled: false, owner: 'yunzhuo', grpcLeaseActive: false });
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await assert.rejects(() => f.session.emergencyStop(), /停止请求未确认/);
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', `R7-P0-05: ${fsmKind}+motorOutputEnabled=false must NOT confirm stop`);
      assert.equal(f.session.hasUnconfirmedStopForTarget(endpoint), true);
      // Manual reconnect observing the same contradictory status must NOT clear unconfirmedStopTargets!
      f.set({ fsmKind, motorOutputEnabled: false, owner: 'yunzhuo', grpcLeaseActive: false });
      assert.equal(await f.session.connect(endpoint, 'doso-g20@robot'), true);
      assert.equal(f.session.hasUnconfirmedStopForTarget(endpoint), true, `R7-P0-05: apply(${fsmKind}+disabled) must NOT clear unconfirmed stop`);
    } finally {
      f.session.dispose();
    }
  }

  // 4. R7-P0-06: Compensating lease release receiving status-less still-leased reply or null without released readback MUST latch stop_unconfirmed!
  for (const opKind of ['action', 'speed', 'bodyHeight']) {
    const f = fixture({
      current: 'height_v2',
      available: ['flat_v1', 'height_v2'],
      descriptions: [],
      currentDescription: '',
      activeModeId: 'height',
      modeCapabilities: [
        { id: 'flat', kind: 'locomotion', available: true, availability: 'available', label: '', unavailableReason: '', profileId: 'flat_v1' },
        {
          id: 'height', kind: 'body-height', available: true, availability: 'available', label: '', unavailableReason: '',
          profileId: 'height_v2', bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 },
        },
      ],
    });
    let fatal = false;
    f.transport.setSpeedMode = async () => { throw new Error('must not dispatch setSpeedMode'); };
    f.transport.setBodyHeight = async () => { throw new Error('must not dispatch setBodyHeight'); };
    f.transport.getBodyHeightStatus = async () => ({
      supported: true, currentHeightM: 0.375, targetHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05,
    });
    // Transport returns null (status-less) while readback STILL shows grpcLeaseActive=true!
    f.transport.interrupt = async () => null;
    const origRead = f.transport.read;
    let keepLeasedOnRead = false;
    f.transport.read = async (id) => {
      const r = await origRead(id);
      if (!keepLeasedOnRead) return r;
      return { ...r, leaseActive: true, leaseOwnerMatched: true, status: { ...r.status, owner: 'grpc', grpcLeaseActive: true } };
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshBodyHeight();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.acquire();
      keepLeasedOnRead = true;
      f.session.setExternalFatalMotorFaultGate(() => fatal);
      fatal = true;
      const runOp = opKind === 'action'
        ? () => f.session.action('stand-up')
        : opKind === 'speed'
          ? () => f.session.setSpeedMode('high')
          : () => f.session.setBodyHeight(0.32);
      await assert.rejects(runOp, /停止请求未确认/);
      assert.equal(f.session.state.phase, 'error', `R7-P0-06 (${opKind}): null interrupt + still-leased readback must NOT publish ready`);
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
      assert.equal(f.session.canReconnectAfterFailure, false);
    } finally {
      f.session.dispose();
    }
  }

  // Also test real brainstemControl.ts transport rejecting status-less { leaseActive: true, leaseOwnerMatched: true }!
  {
    const vm = await import('node:vm');
    const ts = (await import('typescript')).default;
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/services/brainstemControl.ts', import.meta.url), 'utf8');
    const mod = { exports: {} };
    vm.runInNewContext(ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, {
      module: mod,
      exports: mod.exports,
      Date,
      require(name) {
        if (name === 'expo') {
          return {
            requireOptionalNativeModule: () => ({
              openControl: async () => ({}),
              closeControl: async () => undefined,
              readControlStatus: async () => ({}),
              controlAction: async () => ({}),
              acquireControl: async () => ({}),
              sendControlInput: async () => ({}),
              interruptControl: async () => ({ sessionId: 's1', leaseActive: true, leaseOwnerMatched: true }),
              emergencyStopControl: async () => ({ sessionId: 's1', leaseActive: true, leaseOwnerMatched: true }),
            }),
          };
        }
        if (name === 'react-native') return { Platform: { OS: 'android' } };
        if (name === './brainstemGrpc') return { validateBrainstemEndpoint: () => ({ host: '127.0.0.1', port: 13145 }), isBrainstemLanAvailable: () => false };
        if (name === '../features/control/robotRecovery') return { isValidRobotRecoveryPhase: () => false, isValidRobotRecoveryAvailability: () => false };
        if (name === '../features/control/robotModeCapabilities') return {};
        throw new Error(`Unexpected dep ${name}`);
      },
    });
    await assert.rejects(() => mod.exports.brainstemControlTransport.interrupt('s1'), /停止请求未确认/);
    await assert.rejects(() => mod.exports.brainstemControlTransport.emergencyStop('s1'), /停止请求未确认/);
  }
});

test('R8-P0-03 / R8-P0-04 / R8-P0-05 / R8-P2-01: unified lease release proof, cross-mode setSpeedMode release, sync disconnect during E-Stop publish(operating), and stale s1 failure after newer s2 confirmation', async () => {
  // 1. R8-P0-03 (a): Normal interrupt() receiving null with still-leased readback OR grpcLeaseActive=true OR contradictory owner='grpc' MUST latch stop_unconfirmed!
  for (const variant of ['null-still-leased', 'reply-still-leased', 'contradictory-owner-grpc']) {
    const f = fixture();
    const origRead = f.transport.read;
    let keepLeased = false;
    f.transport.read = async (id) => {
      const r = await origRead(id);
      if (!keepLeased) return r;
      return { ...r, leaseActive: true, leaseOwnerMatched: true, status: { ...r.status, owner: 'grpc', grpcLeaseActive: true } };
    };
    f.transport.interrupt = async () => {
      if (variant === 'null-still-leased') return null;
      if (variant === 'reply-still-leased') {
        return { ...f.reply({ leaseActive: true, leaseOwnerMatched: true }), status: { ...f.reply().status, owner: 'grpc', grpcLeaseActive: true } };
      }
      return { ...f.reply({ leaseActive: false, leaseOwnerMatched: false }), status: { ...f.reply().status, owner: 'grpc', grpcLeaseActive: false } };
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.acquire();
      keepLeased = true;
      await assert.rejects(() => f.session.interrupt(), /停止请求未确认/);
      assert.equal(f.session.state.phase, 'error', `R8-P0-03 normal interrupt (${variant}) must fail closed to error`);
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', `R8-P0-03 normal interrupt (${variant}) must latch stop_unconfirmed`);
      assert.equal(f.session.canReconnectAfterFailure, false);
    } finally {
      f.session.dispose();
    }
  }

  // 2. R8-P0-03 (b): disconnect() cleanup when interrupt() leaves lease active MUST latch stop_unconfirmed & mark unconfirmed target!
  {
    const f = fixture();
    f.transport.interrupt = async () => ({
      ...f.reply({ leaseActive: true, leaseOwnerMatched: true }),
      status: { ...f.reply().status, owner: 'grpc', grpcLeaseActive: true },
    });
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.acquire();
      await f.session.disconnect();
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', 'R8-P0-03 disconnect() with still-leased interrupt reply must latch stop_unconfirmed');
      assert.equal(f.session.hasUnconfirmedStopForTarget(endpoint), true);
      assert.equal(f.session.canReconnectAfterFailure, false);
    } finally {
      f.session.dispose();
    }
  }

  // 3. R8-P0-03 (c): action rejection recovery where interrupt() returns null (no release proof) + read() times out MUST latch stop_unconfirmed!
  {
    const f = fixture();
    f.transport.action = async () => { throw { code: 'precondition' }; };
    f.transport.interrupt = async () => null;
    const origRead = f.transport.read;
    let failReadAfterAction = false;
    f.transport.read = async (id) => {
      if (failReadAfterAction) throw { code: 'timeout' };
      return origRead(id);
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.acquire();
      failReadAfterAction = true;
      await assert.rejects(() => f.session.action('sit-down'), error => error.code === 'stop_unconfirmed');
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', 'R8-P0-03 action recovery interrupt->null + read->timeout must escalate to stop_unconfirmed');
      assert.equal(f.session.canReconnectAfterFailure, false);
    } finally {
      f.session.dispose();
    }
  }

  // 4. R8-P0-04: Cross-mode setSpeedMode('normal', 0.7) from 'high' while holding own lease MUST positively release lease BEFORE setSpeedMode
  //    (even when setSpeedMode fails with precondition)!
  {
    const f = fixture();
    const wire = [];
    let currentSpeedMode = 'high';
    f.transport.getSpeedMode = async () => ({
      speedMode: currentSpeedMode, speedScale: 1, serverScaleSupported: true,
      maxLinearSpeedMps: 2.0, maxLateralSpeedMps: 1.0, maxAngularSpeedRps: 2.0,
    });
    const origInterrupt = f.transport.interrupt;
    f.transport.interrupt = async (id) => {
      wire.push('interrupt');
      await origInterrupt(id);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    f.transport.setSpeedMode = async (_id, mode, scale) => {
      wire.push(`setSpeedMode:${mode}:${scale}`);
      throw { code: 'precondition' };
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);
      await assert.rejects(() => f.session.setSpeedMode('normal', 0.7), error => error.code === 'precondition');
      assert.deepEqual(wire, ['interrupt', 'setSpeedMode:normal:0.7'], 'R8-P0-04: cross-mode setSpeedMode(normal, 0.7) from high must release own lease BEFORE SetSpeedMode RPC');
      assert.equal(f.session.state.leaseActive, false);
    } finally {
      f.session.dispose();
    }
  }

  // 5. R8-P0-05: Synchronous subscriber calling disconnect() during emergencyStop()'s initial publish('operating')
  //    MUST still dispatch emergencyStop(s1) BEFORE close(s1) and keep stop_unconfirmed latched & automatic reconnect blocked!
  {
    const f = fixture();
    const wire = [];
    let resolveStop = null;
    f.transport.emergencyStop = (id) => {
      wire.push(['emergencyStop', id]);
      return new Promise(res => { resolveStop = res; });
    };
    f.transport.close = async (id) => {
      wire.push(['close', id]);
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      let fired = false;
      const unsub = f.session.subscribe(() => {
        if (!fired && f.session.state.phase === 'operating') {
          fired = true;
          void f.session.disconnect();
        }
      });
      const stopP = f.session.emergencyStop();
      unsub();
      assert.equal(fired, true, 'subscriber must have observed publish(operating)');
      assert.equal(f.session.hasUnconfirmedStopForTarget(endpoint), true, 'R8-P0-05: sync disconnect during E-Stop publish must latch unconfirmed target');
      assert.equal(f.session.canReconnectAfterFailure, false, 'R8-P0-05: sync disconnect during E-Stop publish must block canReconnectAfterFailure');
      assert.equal(await f.session.connect(endpoint, 'doso-g20@robot', true), false, 'R8-P0-05: automatic reconnect must stay blocked');
      assert.equal(wire[0]?.[0], 'emergencyStop', `R8-P0-05: emergencyStop(s1) MUST fire BEFORE close(s1), got ${JSON.stringify(wire)}`);
      assert.equal(wire[0]?.[1], 's1');
      if (resolveStop) {
        resolveStop(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
      }
      await assert.rejects(() => stopP, /停止请求未确认/);
      assert.equal(wire.some(([op, id]) => op === 'close' && id === 's1'), true);
      const stopIdx = wire.findIndex(([op]) => op === 'emergencyStop');
      const closeIdx = wire.findIndex(([op]) => op === 'close');
      assert.ok(stopIdx >= 0 && closeIdx > stopIdx, `R8-P0-05: emergencyStop(${stopIdx}) must strictly precede close(${closeIdx})`);
    } finally {
      f.session.dispose();
    }
  }

  // 6. R8-P2-01: s1 E-Stop hangs -> disconnect -> s2 reconnects & CONFIRMS stop -> late s1 rejects stop_unconfirmed
  //    MUST NOT re-poison unconfirmedStopTargets!
  {
    const f = fixture();
    let openSeq = 0;
    const origOpen = f.transport.open;
    f.transport.open = async (ep, principal) => {
      const r = await origOpen(ep, principal);
      openSeq += 1;
      return { ...r, sessionId: `s${openSeq}` };
    };
    let rejectS1Stop = null;
    f.transport.emergencyStop = (id) => {
      if (id === 's1') {
        return new Promise((_res, rej) => { rejectS1Stop = rej; });
      }
      f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
      return Promise.resolve({
        ...f.reply({ leaseActive: false, leaseOwnerMatched: false }),
        status: { fsmKind: 'damping', transition: 'none', motorOutputEnabled: false, owner: 'none', criticalMotorFault: false, grpcLeaseActive: false, readyForWalk: false },
      });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      const p1 = f.session.emergencyStop();
      await f.session.disconnect();
      assert.equal(f.session.hasUnconfirmedStopForTarget(endpoint), true);
      // s2 connects manually and CONFIRMS stop cleanly!
      assert.equal(await f.session.connect(endpoint, 'doso-g20@robot'), true);
      await f.session.emergencyStop();
      assert.deepEqual(f.session.unconfirmedStopTargets, [], 's2 confirmed stop clears target');
      // Now late s1 finally rejects!
      rejectS1Stop({ code: 'stop_unconfirmed' });
      await assert.rejects(() => p1, /停止请求未确认/);
      assert.deepEqual(f.session.unconfirmedStopTargets, [], 'R8-P2-01: late s1 stop failure must NOT re-add target after newer s2 confirmation');
      assert.equal(f.session.hasUnconfirmedStopForTarget(endpoint), false);
    } finally {
      f.session.dispose();
    }
  }
});

test('R9-B1..B4: leased damping reconnect stays latched, late s1 disconnect cleanup cannot overwrite newer s2 confirmed stop, stale interrupt cannot corrupt healthy session after emergencyStop, and cross-mode setSpeedMode rechecks preemption and fatal fault after lease release', async () => {
  // B1: Reconnect readback with fsmKind='damping' BUT owner='grpc' / grpcLeaseActive=true MUST keep target latched & block automatic reconnect!
  {
    const f = fixture();
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.transport.emergencyStop = async () => { throw { code: 'timeout' }; };
      await assert.rejects(() => f.session.emergencyStop());
      assert.deepEqual(f.session.unconfirmedStopTargets, ['192.0.2.1:13145']);
      // Manual reconnect reads back damping while gRPC lease is still active!
      f.set({ fsmKind: 'damping', motorOutputEnabled: true, owner: 'grpc', grpcLeaseActive: true, readyForWalk: false });
      assert.equal(await f.session.connect(endpoint, 'doso-g20@robot'), true);
      assert.deepEqual(f.session.unconfirmedStopTargets, ['192.0.2.1:13145'], 'R9-B1: damping with active gRPC lease must NOT clear unconfirmedStopTargets');
      await f.session.disconnect();
      assert.equal(await f.session.connect(endpoint, 'doso-g20@robot', true), false, 'R9-B1: automatic reconnect must stay blocked while target remains latched');
    } finally {
      f.session.dispose();
    }
  }

  // B2: Late s1 disconnect() cleanup failure after newer s2 confirmed emergencyStop() MUST NOT re-poison unconfirmedStopTargets!
  {
    const f = fixture();
    let openSeq = 0;
    const origOpen = f.transport.open;
    f.transport.open = async (ep, principal) => {
      const r = await origOpen(ep, principal);
      openSeq += 1;
      return { ...r, sessionId: `s${openSeq}` };
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true });
      await f.session.refresh();
      await f.session.acquire();
      let rejectS1Cleanup = null;
      f.transport.interrupt = () => new Promise((_res, rej) => { rejectS1Cleanup = rej; });
      const discP = f.session.disconnect();
      assert.equal(typeof rejectS1Cleanup, 'function');
      f.set({ fsmKind: 'grounded', owner: 'none', grpcLeaseActive: false, motorOutputEnabled: false });
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.transport.emergencyStop = async () => f.reply({ leaseActive: false, leaseOwnerMatched: false });
      await f.session.emergencyStop();
      assert.deepEqual(f.session.unconfirmedStopTargets, []);
      rejectS1Cleanup({ code: 'timeout' });
      await discP;
      assert.deepEqual(f.session.unconfirmedStopTargets, [], 'R9-B2: late s1 disconnect cleanup failure must NOT re-add target after newer s2 confirmed stop');
    } finally {
      f.session.dispose();
    }
  }

  // B3: Stale normal interrupt() superseded by emergencyStop() on the same connection MUST NOT overwrite ready session to error/stop_unconfirmed!
  {
    const f = fixture();
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true });
      await f.session.refresh();
      await f.session.acquire();
      let rejectStaleInterrupt = null;
      f.transport.interrupt = () => new Promise((_res, rej) => { rejectStaleInterrupt = rej; });
      const oldRelease = f.session.interrupt().catch(() => {});
      assert.equal(typeof rejectStaleInterrupt, 'function');
      f.transport.emergencyStop = async () => {
        f.set({ owner: 'none', grpcLeaseActive: false, fsmKind: 'damping' });
        return f.reply({ leaseActive: false, leaseOwnerMatched: false });
      };
      await f.session.emergencyStop();
      assert.equal(f.session.state.phase, 'ready');
      assert.equal(f.session.state.failureCode, null);
      assert.equal(f.session.canReconnectAfterFailure, true);
      rejectStaleInterrupt({ code: 'cancelled' });
      await oldRelease;
      assert.equal(f.session.state.phase, 'ready', 'R9-B3: stale superseded interrupt rejection must keep session ready');
      assert.equal(f.session.state.failureCode, null, 'R9-B3: stale superseded interrupt rejection must NOT set stop_unconfirmed');
      assert.deepEqual(f.session.unconfirmedStopTargets, []);
      assert.equal(f.session.canReconnectAfterFailure, true);
    } finally {
      f.session.dispose();
    }
  }

  // B4(a): Cross-mode setSpeedMode('high', 0.7) aborts with precondition if fatal fault arrives during lease release!
  {
    const f = fixture();
    let releaseInterrupt = null;
    let fatal = false;
    const wire = [];
    f.session.setExternalFatalMotorFaultGate(() => fatal);
    f.transport.getSpeedMode = async () => 'normal';
    f.transport.setSpeedMode = async (id, mode) => {
      wire.push({ id, mode, fatal });
      return f.reply({ leaseActive: false, leaseOwnerMatched: false, speedMode: mode });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true });
      await f.session.refresh();
      await f.session.acquire();
      f.transport.interrupt = async () => {
        await new Promise(resolve => { releaseInterrupt = resolve; });
        f.set({ owner: 'none', grpcLeaseActive: false });
        return f.reply({ leaseActive: false, leaseOwnerMatched: false });
      };
      const modeP = f.session.setSpeedMode('high', 0.7);
      fatal = true;
      releaseInterrupt();
      await assert.rejects(() => modeP, err => err.code === 'precondition');
      assert.deepEqual(wire, [], 'R9-B4(a): cross-mode setSpeedMode(high) must NOT hit wire when fatal fault arrived during lease release');
    } finally {
      f.session.dispose();
    }
  }

  // B4(b): Cross-mode setSpeedMode('high', 0.6) preempted by emergencyStop() right after lease release resolves MUST NOT dispatch high after E-Stop!
  {
    const f = fixture();
    const wire = [];
    let releaseInterrupt = null;
    f.transport.getSpeedMode = async () => 'normal';
    f.transport.setSpeedMode = async (_id, mode) => {
      wire.push(mode);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false, speedMode: mode });
    };
    f.transport.emergencyStop = async () => {
      wire.push('E-stop');
      f.set({ owner: 'none', grpcLeaseActive: false, fsmKind: 'damping' });
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true });
      await f.session.refresh();
      await f.session.acquire();
      f.transport.interrupt = () => new Promise(resolve => { releaseInterrupt = resolve; });
      const modeP = f.session.setSpeedMode('high', 0.6);
      f.set({ owner: 'none', grpcLeaseActive: false });
      releaseInterrupt(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
      await Promise.resolve();
      const stopP = f.session.emergencyStop();
      await assert.rejects(() => modeP);
      await stopP;
      assert.deepEqual(wire, ['E-stop'], 'R9-B4(b): emergencyStop preemption during cross-mode lease release must emit ZERO setSpeedMode after E-stop');
    } finally {
      f.session.dispose();
    }
  }
});

test('R10-P0-01 / R10-P1-02 / R10-P2-03 / R10-P2-04: malformed enum stop-proof rejection, release reply state sync, S2 grounded stop-proof ordering, and preempted release stopUnconfirmed cleanup', async () => {
  // 1. R10-P0-01: Malformed fsmKind:['walking'] or owner:['grpc'] MUST NEVER confirm emergencyStop() or clear unconfirmedStopTargets in apply()!
  {
    const f = fixture();
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'walking', motorOutputEnabled: true });
      await f.session.refresh();
      await f.session.acquire();
      f.transport.emergencyStop = async () => ({
        status: {
          fsmKind: ['walking'],
          transition: 'none',
          owner: 'none',
          motorOutputEnabled: false,
          criticalMotorFault: false,
          grpcLeaseActive: false,
          readyForWalk: false,
        },
        leaseActive: false,
        principalVerified: false,
        leaseOwnerMatched: false,
      });
      await assert.rejects(() => f.session.emergencyStop(), /停止请求未确认/);
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', 'R10-P0-01: array fsmKind must latch stop_unconfirmed');
      assert.deepEqual(f.session.unconfirmedStopTargets, ['192.0.2.1:13145']);

      // Reconnecting with a malformed fsmKind:['grounded'] must NOT clear unconfirmedStopTargets either!
      const origOpen = f.transport.open;
      f.transport.open = async (ep, principal) => {
        const opened = await origOpen(ep, principal);
        return {
          ...opened,
          status: {
            ...opened.status,
            fsmKind: ['grounded'],
            owner: 'none',
            motorOutputEnabled: false,
            grpcLeaseActive: false,
          },
          leaseActive: false,
          leaseOwnerMatched: false,
        };
      };
      assert.equal(await f.session.connect(endpoint, 'doso-g20@robot'), true);
      assert.deepEqual(f.session.unconfirmedStopTargets, ['192.0.2.1:13145'], 'R10-P0-01: apply() must reject malformed array fsmKind as stop proof');
    } finally {
      f.session.dispose();
    }
  }

  // 2. R10-P1-02 (Path A): Release reply reporting criticalMotorFault:true syncs onto session state so immediate retry ALSO blocks setSpeedMode('high')!
  {
    const f = fixture();
    const speedCalls = [];
    f.transport.getSpeedMode = async () => 'normal';
    f.transport.setSpeedMode = async (id, mode) => {
      speedCalls.push([id, mode]);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false, speedMode: mode });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, criticalMotorFault: false });
      await f.session.refresh();
      await f.session.acquire();
      f.transport.interrupt = async () => {
        f.set({ owner: 'none', grpcLeaseActive: false, criticalMotorFault: true });
        return f.reply({ leaseActive: false, leaseOwnerMatched: false });
      };
      await assert.rejects(() => f.session.setSpeedMode('high'), err => err.code === 'precondition');
      assert.equal(f.session.state.status?.criticalMotorFault, true, 'R10-P1-02A: release reply criticalMotorFault:true must persist in session state');
      await assert.rejects(() => f.session.setSpeedMode('high'), err => err.code === 'precondition');
      assert.deepEqual(speedCalls, [], 'R10-P1-02A: immediate retry after faulted release MUST NOT dispatch setSpeedMode(high)');
    } finally {
      f.session.dispose();
    }
  }

  // 3. R10-P1-02 (Path B): interrupt() returning null -> fallback read() returns released lease with profile.activeModeId==='recovery' MUST block setSpeedMode('high')!
  {
    const recoveryProfile = {
      current: 'recovery_v1',
      available: ['flat', 'recovery_v1'],
      descriptions: ['Flat', 'Recovery'],
      currentDescription: 'Recovery',
      activeModeId: 'recovery',
    };
    const f = fixture({
      current: 'flat',
      available: ['flat', 'recovery_v1'],
      descriptions: ['Flat', 'Recovery'],
      currentDescription: 'Flat',
      activeModeId: 'flat',
    });
    const speedCalls = [];
    f.transport.getSpeedMode = async () => 'normal';
    f.transport.setSpeedMode = async (id, mode) => {
      speedCalls.push([id, mode]);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false, speedMode: mode });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, criticalMotorFault: false });
      await f.session.refresh();
      await f.session.acquire();
      f.transport.interrupt = async () => null;
      f.transport.read = async () => {
        f.set({ owner: 'none', grpcLeaseActive: false });
        return f.reply({ leaseActive: false, leaseOwnerMatched: false, profile: recoveryProfile });
      };
      await assert.rejects(() => f.session.setSpeedMode('high'), err => err.code === 'precondition');
      assert.equal(f.session.state.profile?.activeModeId, 'recovery', 'R10-P1-02B: fallback read profile must sync onto session state');
      assert.deepEqual(speedCalls, [], 'R10-P1-02B: null interrupt + recovery fallback read MUST NOT dispatch setSpeedMode(high)');
    } finally {
      f.session.dispose();
    }
  }

  // 4. R10-P2-03: S1 disconnect cleanup hangs -> S2 reconnects reading grounded/no-lease/motors-off -> S1 cleanup fails -> target stays out of unconfirmedStopTargets!
  {
    const f = fixture();
    let openSeq = 0;
    const origOpen = f.transport.open;
    f.transport.open = async (ep, principal) => {
      const r = await origOpen(ep, principal);
      openSeq += 1;
      return { ...r, sessionId: `s${openSeq}` };
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true });
      await f.session.refresh();
      await f.session.acquire();
      let rejectS1Cleanup = null;
      f.transport.interrupt = () => new Promise((_res, rej) => { rejectS1Cleanup = rej; });
      const discP = f.session.disconnect();
      assert.equal(typeof rejectS1Cleanup, 'function');
      // S2 opens directly into grounded + motors off + no lease (no explicit emergencyStop called).
      f.set({ fsmKind: 'grounded', owner: 'none', grpcLeaseActive: false, motorOutputEnabled: false });
      assert.equal(await f.session.connect(endpoint, 'doso-g20@robot'), true);
      assert.deepEqual(f.session.unconfirmedStopTargets, []);
      // Now S1's older disconnect cleanup rejects.
      rejectS1Cleanup({ code: 'timeout' });
      await discP;
      assert.deepEqual(
        f.session.unconfirmedStopTargets,
        [],
        'R10-P2-03: S2 grounded/motors-off apply() must advance stop proof seq so older S1 cleanup failure cannot re-poison target',
      );
    } finally {
      f.session.dispose();
    }
  }

  // 5. R10-P2-04: Preempted setSpeedMode lease release failing right before emergencyStop() succeeds on same connection must leave canReconnectAfterFailure === true!
  {
    const f = fixture();
    let rejectRelease = null;
    let resolveStop = null;
    f.transport.getSpeedMode = async () => 'normal';
    f.transport.setSpeedMode = async (_id, mode) => f.reply({ leaseActive: false, leaseOwnerMatched: false, speedMode: mode });
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true });
      await f.session.refresh();
      await f.session.acquire();
      f.transport.interrupt = () => new Promise((_res, rej) => { rejectRelease = rej; });
      f.transport.emergencyStop = () => new Promise(res => {
        resolveStop = () => {
          f.set({ owner: 'none', grpcLeaseActive: false, fsmKind: 'damping', motorOutputEnabled: false });
          res(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
        };
      });
      const modeP = f.session.setSpeedMode('high');
      assert.equal(typeof rejectRelease, 'function');
      const stopP = f.session.emergencyStop();
      assert.equal(typeof resolveStop, 'function');
      // Release callback fails BEFORE preempting emergencyStop resolves!
      rejectRelease({ code: 'timeout' });
      await assert.rejects(() => modeP);
      // Now preempting emergencyStop succeeds!
      resolveStop();
      await stopP;
      assert.equal(f.session.state.phase, 'ready');
      assert.deepEqual(f.session.unconfirmedStopTargets, []);
      assert.equal(f.session.canReconnectAfterFailure, true, 'R10-P2-04: confirmed preempting emergencyStop must leave canReconnectAfterFailure === true');
    } finally {
      f.session.dispose();
    }
  }
});

test('R11-P1-01 / R11-P2-01 / R11-P2-02: setBodyHeight compensating lease release syncs fault/damping/profile, late stop proof clears disconnected stop_unconfirmed UI state, and malformed transition/boolean enums reject stop proofs', async () => {
  // 1. R11-P1-01: setBodyHeight precondition rejection while holding lease -> compensating release syncs
  //    (a) criticalMotorFault:true, (b) fsmKind:'damping', and (c) fallback read profile.activeModeId:'recovery'!
  for (const variant of ['critical-fault', 'damping', 'fallback-recovery-profile']) {
    const recoveryProfile = {
      current: 'recovery_v1',
      available: ['height_v2', 'recovery_v1'],
      descriptions: ['Height', 'Recovery'],
      currentDescription: 'Recovery',
      activeModeId: 'recovery',
    };
    const f = fixture({
      current: 'height_v2',
      available: ['height_v2', 'recovery_v1'],
      descriptions: ['Height', 'Recovery'],
      currentDescription: 'Height',
      activeModeId: 'height',
      modeCapabilities: [
        {
          id: 'height', kind: 'body-height', available: true, availability: 'available', label: '', unavailableReason: '',
          profileId: 'height_v2', bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 },
        },
      ],
    });
    const speedCalls = [];
    let fatalGate = false;
    f.transport.getSpeedMode = async () => 'normal';
    f.transport.setSpeedMode = async (id, mode) => {
      speedCalls.push([id, mode]);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false, speedMode: mode });
    };
    f.transport.getBodyHeightStatus = async () => ({
      supported: true, currentHeightM: 0.375, targetHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05,
    });
    f.transport.setBodyHeight = async () => { throw new Error('must not dispatch setBodyHeight'); };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      await f.session.refreshBodyHeight();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false, criticalMotorFault: false });
      await f.session.refresh();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);
      f.session.setExternalFatalMotorFaultGate(() => fatalGate);
      fatalGate = true;
      if (variant === 'critical-fault') {
        f.transport.interrupt = async () => {
          f.set({ owner: 'none', grpcLeaseActive: false, criticalMotorFault: true });
          return f.reply({ leaseActive: false, leaseOwnerMatched: false });
        };
      } else if (variant === 'damping') {
        f.transport.interrupt = async () => {
          f.set({ owner: 'none', grpcLeaseActive: false, fsmKind: 'damping', motorOutputEnabled: false });
          return f.reply({ leaseActive: false, leaseOwnerMatched: false });
        };
      } else {
        f.transport.interrupt = async () => null;
        f.transport.read = async () => {
          f.set({ owner: 'none', grpcLeaseActive: false });
          return f.reply({ leaseActive: false, leaseOwnerMatched: false, profile: recoveryProfile });
        };
      }
      await assert.rejects(() => f.session.setBodyHeight(0.32), err => err.code === 'precondition');
      // Clear external fatal gate so ONLY synced session status/profile can block the immediate setSpeedMode('high')!
      fatalGate = false;
      if (variant === 'critical-fault') {
        assert.equal(f.session.state.status?.criticalMotorFault, true, 'R11-P1-01(a): setBodyHeight compensating release must sync criticalMotorFault');
      } else if (variant === 'damping') {
        assert.equal(f.session.state.status?.fsmKind, 'damping', 'R11-P1-01(b): setBodyHeight compensating release must sync fsmKind:damping');
      } else {
        assert.equal(f.session.state.profile?.activeModeId, 'recovery', 'R11-P1-01(c): setBodyHeight fallback read must sync profile.activeModeId:recovery');
      }
      await assert.rejects(() => f.session.setSpeedMode('high'), err => err.code === 'precondition');
      assert.deepEqual(speedCalls, [], `R11-P1-01 (${variant}): immediate setSpeedMode(high) MUST NOT hit wire`);
    } finally {
      f.session.dispose();
    }
  }

  // 2. R11-P2-01: Pending emergencyStop -> disconnect() latches stop_unconfirmed -> original emergencyStop
  //    resolves with valid stop proof while disconnected -> clears error/stop_unconfirmed state & notifies UI!
  {
    const f = fixture();
    let resolveStop = null;
    f.transport.emergencyStop = () => new Promise(res => {
      resolveStop = () => {
        f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
        res(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
      };
    });
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      const stopP = f.session.emergencyStop();
      assert.equal(typeof resolveStop, 'function');
      await f.session.disconnect();
      assert.equal(f.session.state.phase, 'error');
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
      assert.equal(f.session.canReconnectAfterFailure, false);
      assert.deepEqual(f.session.unconfirmedStopTargets, ['192.0.2.1:13145']);

      let notifications = 0;
      const unsub = f.session.subscribe(() => { notifications += 1; });
      resolveStop();
      await stopP;
      unsub();
      assert.deepEqual(f.session.unconfirmedStopTargets, [], 'R11-P2-01: late valid stop proof must clear unconfirmedStopTargets');
      assert.equal(f.session.canReconnectAfterFailure, true, 'R11-P2-01: late valid stop proof must restore canReconnectAfterFailure');
      assert.equal(f.session.state.phase, 'disconnected', 'R11-P2-01: late valid stop proof must transition disconnected error state to disconnected');
      assert.equal(f.session.state.failureCode, null, 'R11-P2-01: late valid stop proof must clear failureCode');
      assert.equal(f.session.state.error, null, 'R11-P2-01: late valid stop proof must clear stale error banner');
      assert.ok(notifications >= 1, 'R11-P2-01: late valid stop proof must notify subscribers');
    } finally {
      f.session.dispose();
    }
  }

  // 3. R11-P2-02: Malformed transition:['stand_up'] or non-boolean motorOutputEnabled:'false' must NEVER confirm
  //    emergencyStop() or clear unconfirmedStopTargets during reconnect apply()!
  {
    const f = fixture();
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'walking', motorOutputEnabled: true });
      await f.session.refresh();
      await f.session.acquire();
      f.transport.emergencyStop = async () => ({
        status: {
          fsmKind: 'grounded',
          transition: ['stand_up'],
          owner: 'none',
          motorOutputEnabled: false,
          criticalMotorFault: false,
          grpcLeaseActive: false,
          readyForWalk: false,
        },
        leaseActive: false,
        principalVerified: false,
        leaseOwnerMatched: false,
      });
      await assert.rejects(() => f.session.emergencyStop(), /停止请求未确认/);
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', 'R11-P2-02: array transition must latch stop_unconfirmed');
      assert.deepEqual(f.session.unconfirmedStopTargets, ['192.0.2.1:13145']);

      const origOpen = f.transport.open;
      f.transport.open = async (ep, principal) => {
        const opened = await origOpen(ep, principal);
        return {
          ...opened,
          status: {
            ...opened.status,
            fsmKind: 'grounded',
            transition: ['stand_up'],
            owner: 'none',
            motorOutputEnabled: false,
            grpcLeaseActive: false,
          },
          leaseActive: false,
          leaseOwnerMatched: false,
        };
      };
      assert.equal(await f.session.connect(endpoint, 'doso-g20@robot'), true);
      assert.deepEqual(f.session.unconfirmedStopTargets, ['192.0.2.1:13145'], 'R11-P2-02: apply() must reject malformed array transition as stop proof');

      // Also verify non-boolean motorOutputEnabled:'false' is rejected in emergencyStop().
      f.transport.emergencyStop = async () => ({
        status: {
          fsmKind: 'grounded',
          transition: 'none',
          owner: 'none',
          motorOutputEnabled: 'false',
          criticalMotorFault: false,
          grpcLeaseActive: false,
          readyForWalk: false,
        },
        leaseActive: false,
        principalVerified: false,
        leaseOwnerMatched: false,
      });
      await assert.rejects(() => f.session.emergencyStop(), /停止请求未确认/);
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', 'R11-P2-02: non-boolean motorOutputEnabled must latch stop_unconfirmed');
    } finally {
      f.session.dispose();
    }
  }
  {
    // R13-P2-03: Isolated connected fixture verifying string leaseOwnerMatched:'true' actually invokes
    // transport.emergencyStop and latches stop_unconfirmed in isLeaseReleasedReply!
    const f = fixture();
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      let stopCalls = 0;
      f.transport.emergencyStop = async () => {
        stopCalls += 1;
        return {
          status: {
            fsmKind: 'damping',
            transition: 'none',
            owner: 'none',
            motorOutputEnabled: false,
            criticalMotorFault: false,
            grpcLeaseActive: false,
            readyForWalk: false,
          },
          leaseActive: false,
          principalVerified: false,
          leaseOwnerMatched: 'true',
        };
      };
      await assert.rejects(() => f.session.emergencyStop(), /停止请求未确认/);
      assert.equal(stopCalls, 1, 'R13-P2-03: isolated fixture must actually invoke emergencyStop transport');
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', 'R13-P2-03: string leaseOwnerMatched must latch stop_unconfirmed');
      assert.deepEqual(f.session.unconfirmedStopTargets, ['192.0.2.1:13145']);
    } finally {
      f.session.dispose();
    }
  }
});

test('R12-P1-01 / R12-P2-01: dispatched setBodyHeight/setSpeedMode native rejections re-read lease & fault state, and sync-subscriber disconnect emergencyStop proof clears stop_unconfirmed', async () => {
  // 1a. R12-P1-01: Dispatched setBodyHeight where native releases lease, then sees criticalMotorFault:true and throws precondition!
  {
    const f = fixture({
      current: 'height_v2',
      available: ['height_v2', 'recovery_v1'],
      descriptions: ['Height', 'Recovery'],
      currentDescription: 'Height',
      activeModeId: 'height',
      modeCapabilities: [
        {
          id: 'height', kind: 'body-height', available: true, availability: 'available', label: '', unavailableReason: '',
          profileId: 'height_v2', bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 },
        },
      ],
    });
    const speedCalls = [];
    f.transport.getSpeedMode = async () => 'normal';
    f.transport.setSpeedMode = async (id, mode) => {
      speedCalls.push([id, mode]);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false, speedMode: mode });
    };
    f.transport.getBodyHeightStatus = async () => ({
      supported: true, currentHeightM: 0.375, targetHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05,
    });
    f.transport.setBodyHeight = async () => {
      // Simulate Android ControlSession.kt:805 releasing lease first, then observing criticalMotorFault:true and throwing precondition!
      f.set({ owner: 'none', grpcLeaseActive: false, criticalMotorFault: true });
      throw Object.assign(new Error('precondition'), { code: 'precondition' });
    };
    const origInterrupt = f.transport.interrupt;
    f.transport.interrupt = async (id) => {
      await origInterrupt(id);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      await f.session.refreshBodyHeight();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false, criticalMotorFault: false });
      await f.session.refresh();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);
      await assert.rejects(() => f.session.setBodyHeight(0.32), err => err.code === 'precondition');
      assert.equal(f.session.state.phase, 'ready');
      assert.equal(f.session.state.leaseActive, false);
      assert.equal(f.session.state.leaseOwnerMatched, false);
      assert.equal(f.session.state.status?.owner, 'none');
      assert.equal(f.session.state.status?.grpcLeaseActive, false);
      assert.equal(f.session.state.status?.criticalMotorFault, true, 'R12-P1-01: dispatched setBodyHeight native rejection must re-read criticalMotorFault:true');
      await assert.rejects(() => f.session.setSpeedMode('high'), err => err.code === 'precondition');
      assert.deepEqual(speedCalls, [], 'R12-P1-01: immediate setSpeedMode(high) after dispatched setBodyHeight fault MUST NOT hit wire');
    } finally {
      f.session.dispose();
    }
  }

  // 1b. R12-P1-01 fail-closed: Dispatched setBodyHeight native precondition whose recovery interrupt cannot confirm release MUST latch stop_unconfirmed!
  {
    const f = fixture({
      current: 'height_v2',
      available: ['height_v2'],
      descriptions: ['Height'],
      currentDescription: 'Height',
      activeModeId: 'height',
      modeCapabilities: [
        {
          id: 'height', kind: 'body-height', available: true, availability: 'available', label: '', unavailableReason: '',
          profileId: 'height_v2', bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 },
        },
      ],
    });
    f.transport.getBodyHeightStatus = async () => ({
      supported: true, currentHeightM: 0.375, targetHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05,
    });
    f.transport.setBodyHeight = async () => { throw Object.assign(new Error('precondition'), { code: 'precondition' }); };
    f.transport.interrupt = async () => { throw { code: 'timeout' }; };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshBodyHeight();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false, criticalMotorFault: false });
      await f.session.refresh();
      await f.session.acquire();
      await assert.rejects(() => f.session.setBodyHeight(0.32), err => err.code === 'stop_unconfirmed');
      assert.equal(f.session.state.phase, 'error');
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
      assert.equal(f.session.canReconnectAfterFailure, false);
    } finally {
      f.session.dispose();
    }
  }

  // 2. R12-P2-01: Sync subscriber triggers disconnect() during emergencyStop()'s initial publish('operating') ->
  //    stop_unconfirmed is latched BEFORE stop settles -> valid stop proof returned to disconnect() clears
  //    unconfirmedStopTargets, restores canReconnectAfterFailure === true, and sets phase:'disconnected'!
  {
    const f = fixture();
    const wire = [];
    let resolveStop = null;
    let disconnectPromise = null;
    f.transport.emergencyStop = (id) => {
      wire.push(['emergencyStop', id]);
      return new Promise(res => {
        resolveStop = () => {
          f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
          res(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
        };
      });
    };
    f.transport.close = async (id) => {
      wire.push(['close', id]);
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      let fired = false;
      const unsub = f.session.subscribe(() => {
        if (!fired && f.session.state.phase === 'operating') {
          fired = true;
          disconnectPromise = f.session.disconnect();
        }
      });
      const stopP = f.session.emergencyStop();
      unsub();
      assert.equal(fired, true);
      assert.ok(disconnectPromise);
      assert.equal(f.session.state.phase, 'error', 'pre-proof state must stay error/stop_unconfirmed');
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed');
      assert.deepEqual(f.session.unconfirmedStopTargets, ['192.0.2.1:13145']);
      assert.equal(f.session.canReconnectAfterFailure, false);

      let postProofNotifications = 0;
      const unsubPost = f.session.subscribe(() => { postProofNotifications += 1; });
      resolveStop();
      await assert.rejects(() => stopP, /停止请求未确认/);
      await disconnectPromise;
      unsubPost();
      assert.deepEqual(wire, [['emergencyStop', 's1'], ['close', 's1']]);
      assert.deepEqual(f.session.unconfirmedStopTargets, [], 'R12-P2-01: valid stop proof in disconnect() must clear unconfirmedStopTargets');
      assert.equal(f.session.canReconnectAfterFailure, true, 'R12-P2-01: valid stop proof in disconnect() must restore canReconnectAfterFailure');
      assert.equal(f.session.state.phase, 'disconnected', 'R12-P2-01: valid stop proof in disconnect() must publish disconnected');
      assert.equal(f.session.state.failureCode, null);
      assert.equal(f.session.state.error, null);
      assert.ok(postProofNotifications >= 1);
    } finally {
      f.session.dispose();
    }
  }
});

test('R13-P1-01 / R13-P2-01 / R13-P2-02: dispatched setSpeedMode scaleOnly & cross-mode rejections re-read lease/fault, failed recovery read escalates stop_unconfirmed, and finishSettling notifies subscribers', async () => {
  // 1a. R13-P1-01 (scaleOnly): same-mode setSpeedMode('high', 0.7) while armed hits native criticalMotorFault ->
  //     must disarm lease, refresh criticalMotorFault:true, and block subsequent drive() with 0 input RPCs!
  {
    const f = fixture();
    const inputCalls = [];
    f.transport.getSpeedMode = async () => ({
      speedMode: 'high', speedScale: 1, serverScaleSupported: true,
      maxLinearSpeedMps: 2.0, maxLateralSpeedMps: 1.0, maxAngularSpeedRps: 2.0,
    });
    f.transport.setSpeedMode = async () => {
      f.set({ owner: 'none', grpcLeaseActive: false, criticalMotorFault: true });
      throw Object.assign(new Error('precondition'), { code: 'precondition' });
    };
    const origInterrupt = f.transport.interrupt;
    f.transport.interrupt = async (id) => {
      await origInterrupt(id);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    f.transport.input = async (id, input) => {
      inputCalls.push([id, input]);
      return f.reply();
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false, criticalMotorFault: false });
      await f.session.refresh();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);
      assert.equal(f.session.canUseManualControl, true);

      await assert.rejects(() => f.session.setSpeedMode('high', 0.7), err => err.code === 'precondition');
      assert.equal(f.session.state.phase, 'ready');
      assert.equal(f.session.state.leaseActive, false, 'R13-P1-01 (scaleOnly): lease must be disarmed after native rejection');
      assert.equal(f.session.canUseManualControl, false, 'R13-P1-01 (scaleOnly): manual control must be disabled after native rejection');
      assert.equal(f.session.state.status?.criticalMotorFault, true, 'R13-P1-01 (scaleOnly): live criticalMotorFault must be refreshed');
      await f.session.drive({ x: 0, y: -0.25 });
      assert.deepEqual(inputCalls, [], 'R13-P1-01 (scaleOnly): immediate drive() after faulted setSpeedMode must emit 0 input RPCs');
    } finally {
      f.session.dispose();
    }
  }

  // 1b. R13-P1-01 (cross-mode): setSpeedMode('high') from 'normal' releases lease once, fails natively on criticalMotorFault:true ->
  //     must re-read fault without duplicate interrupt, and immediate 2nd setSpeedMode('high') must fail locally with 0 extra wire calls!
  {
    const f = fixture();
    let interruptCalls = 0;
    const speedCalls = [];
    f.transport.getSpeedMode = async () => 'normal';
    const origInterrupt = f.transport.interrupt;
    f.transport.interrupt = async (id) => {
      interruptCalls += 1;
      await origInterrupt(id);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    f.transport.setSpeedMode = async (id, mode) => {
      speedCalls.push([id, mode]);
      f.set({ owner: 'none', grpcLeaseActive: false, criticalMotorFault: true });
      throw Object.assign(new Error('precondition'), { code: 'precondition' });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false, criticalMotorFault: false });
      await f.session.refresh();
      await f.session.acquire();
      await assert.rejects(() => f.session.setSpeedMode('high'), err => err.code === 'precondition');
      assert.equal(interruptCalls, 1, 'R13-P1-01 (cross-mode): must NOT emit duplicate interrupt after preRelease');
      assert.equal(f.session.state.status?.criticalMotorFault, true, 'R13-P1-01 (cross-mode): must re-read live criticalMotorFault:true');
      assert.equal(speedCalls.length, 1);

      await assert.rejects(() => f.session.setSpeedMode('high'), err => err.code === 'precondition');
      assert.equal(speedCalls.length, 1, 'R13-P1-01 (cross-mode): 2nd setSpeedMode(high) after refreshed fault must fail locally with 0 wire calls');
    } finally {
      f.session.dispose();
    }
  }

  // 2. R13-P2-01: Dispatched setBodyHeight rejection whose recovery interrupt confirms release, then recovery read() throws timeout ->
  //    MUST escalate to stop_unconfirmed and block auto-reconnect!
  {
    const f = fixture({
      current: 'height_v2',
      available: ['height_v2'],
      descriptions: ['Height'],
      currentDescription: 'Height',
      activeModeId: 'height',
      modeCapabilities: [
        {
          id: 'height', kind: 'body-height', available: true, availability: 'available', label: '', unavailableReason: '',
          profileId: 'height_v2', bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 },
        },
      ],
    });
    f.transport.getBodyHeightStatus = async () => ({
      supported: true, currentHeightM: 0.375, targetHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05,
    });
    f.transport.setBodyHeight = async () => { throw Object.assign(new Error('precondition'), { code: 'precondition' }); };
    const origInterrupt = f.transport.interrupt;
    f.transport.interrupt = async (id) => {
      await origInterrupt(id);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshBodyHeight();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false, criticalMotorFault: false });
      await f.session.refresh();
      await f.session.acquire();
      f.transport.read = async () => { throw Object.assign(new Error('timeout'), { code: 'timeout' }); };
      await assert.rejects(() => f.session.setBodyHeight(0.32), err => err.code === 'stop_unconfirmed');
      assert.equal(f.session.state.phase, 'error');
      assert.equal(f.session.state.failureCode, 'stop_unconfirmed', 'R13-P2-01: failed post-release read() must escalate to stop_unconfirmed');
      assert.equal(f.session.canReconnectAfterFailure, false);
      assert.deepEqual(f.session.unconfirmedStopTargets, ['192.0.2.1:13145']);
    } finally {
      f.session.dispose();
    }
  }

  // 3. R13-P2-02: finishSettling() notifies subscribers in ALL stop-proof / close() settlement orders!
  for (const order of ['sync-proof-before-close', 'dispatched-proof-before-close', 'dispatched-close-before-proof']) {
    const f = fixture();
    let resolveStop = null;
    let resolveClose = null;
    let disconnectPromise = null;
    f.transport.emergencyStop = () => new Promise(res => {
      resolveStop = () => {
        f.set({ fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false });
        res(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
      };
    });
    f.transport.close = () => new Promise(res => {
      resolveClose = res;
    });
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      let stopP = null;
      if (order === 'sync-proof-before-close') {
        let fired = false;
        const unsubTrigger = f.session.subscribe(() => {
          if (!fired && f.session.state.phase === 'operating') {
            fired = true;
            disconnectPromise = f.session.disconnect();
          }
        });
        stopP = f.session.emergencyStop();
        unsubTrigger();
        assert.equal(fired, true);
      } else {
        stopP = f.session.emergencyStop();
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(typeof resolveStop, 'function');
        disconnectPromise = f.session.disconnect();
        await Promise.resolve();
        assert.equal(typeof resolveClose, 'function');
      }
      assert.ok(disconnectPromise);

      const snapshots = [];
      const unsubWatch = f.session.subscribe(() => {
        snapshots.push([f.session.state.phase, f.session.canReconnectAfterFailure]);
      });

      if (order === 'dispatched-close-before-proof') {
        resolveClose();
        await disconnectPromise;
        assert.equal(f.session.canReconnectAfterFailure, false, 'R13-P2-02: still blocked while stop proof is pending');
        resolveStop();
        await stopP;
      } else {
        resolveStop();
        if (order === 'sync-proof-before-close') {
          await assert.rejects(() => stopP, /停止请求未确认/);
        } else {
          await stopP;
        }
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(typeof resolveClose, 'function', `R13-P2-02 (${order}): close() must be pending`);
        assert.equal(f.session.canReconnectAfterFailure, false, `R13-P2-02 (${order}): still settling while close() is pending`);
        resolveClose();
        await disconnectPromise;
      }
      unsubWatch();
      assert.equal(f.session.state.phase, 'disconnected');
      assert.equal(f.session.canReconnectAfterFailure, true);
      assert.deepEqual(
        snapshots[snapshots.length - 1],
        ['disconnected', true],
        `R13-P2-02 (${order}): final subscriber notification must observe canReconnectAfterFailure===true`,
      );
    } finally {
      f.session.dispose();
    }
  }
});

test('R14-P1-05 / R14-P2-01 / R14-P2-02: rejection recovery forces fresh profile (clears stale profile on status-only readback), queued cross-mode op survives scaleOnly rejection, and sync disconnect during scaleOnly recovery never double-interrupts', async () => {
  // 1a. R14-P1-05: Status-only recovery readback clears stale profile without falsely escalating stop_unconfirmed,
  //     closes canAcquire, and blocks immediate setSpeedMode('high') with 0 extra wire calls!
  {
    const f = fixture({ current: 'flat', available: ['flat'], descriptions: ['Flat'], currentDescription: 'Flat', activeModeId: 'flat' });
    const readOptions = [];
    let speedCalls = 0;
    f.transport.getSpeedMode = async () => ({
      speedMode: 'high', speedScale: 1, serverScaleSupported: true,
      maxLinearSpeedMps: 2.0, maxLateralSpeedMps: 1.0, maxAngularSpeedRps: 2.0,
    });
    f.transport.setSpeedMode = async () => {
      speedCalls += 1;
      throw Object.assign(new Error('precondition'), { code: 'precondition' });
    };
    const origInterrupt = f.transport.interrupt;
    f.transport.interrupt = async (id) => {
      await origInterrupt(id);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    f.transport.read = async (_id, opts) => {
      readOptions.push(opts ?? null);
      // Simulate status-only readback without fresh profile.
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      assert.equal(f.session.canAcquire, true);

      await assert.rejects(() => f.session.setSpeedMode('high', 0.7), err => err.code === 'precondition');
      assert.deepEqual(readOptions.at(-1), { refreshProfile: true }, 'R14-P1-05: recovery readback must request refreshProfile:true');
      assert.equal(f.session.state.phase, 'ready', 'R14-P1-05: confirmed release with unavailable profile must NOT falsely alarm stop_unconfirmed');
      assert.equal(f.session.state.profile, null, 'R14-P1-05: status-only recovery readback must clear stale cached profile');
      assert.equal(f.session.canAcquire, false, 'R14-P1-05: canAcquire must stay closed while profile is unverified');

      await assert.rejects(() => f.session.setSpeedMode('high'), err => err.code === 'precondition');
      assert.equal(speedCalls, 1, 'R14-P1-05: immediate setSpeedMode(high) after cleared profile must emit 0 extra RPCs');
    } finally {
      f.session.dispose();
    }
  }

  // 1b. R14-P1-05: Forced profile readback returning fresh activeModeId:'recovery' immediately blocks canAcquire and high speed!
  {
    const f = fixture({ current: 'flat', available: ['flat'], descriptions: ['Flat'], currentDescription: 'Flat', activeModeId: 'flat' });
    let speedCalls = 0;
    f.transport.getSpeedMode = async () => 'normal';
    f.transport.setSpeedMode = async () => {
      speedCalls += 1;
      throw Object.assign(new Error('precondition'), { code: 'precondition' });
    };
    f.transport.read = async (_id, opts) => {
      const freshProfile = opts?.refreshProfile
        ? { current: 'flat', available: ['flat'], descriptions: ['Flat'], currentDescription: 'Flat', activeModeId: 'recovery' }
        : undefined;
      return f.reply({ leaseActive: false, leaseOwnerMatched: false, ...(freshProfile ? { profile: freshProfile } : {}) });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await assert.rejects(() => f.session.setSpeedMode('high'), err => err.code === 'precondition');
      assert.equal(f.session.state.profile?.activeModeId, 'recovery');
      assert.equal(f.session.canAcquire, false);
      await assert.rejects(() => f.session.setSpeedMode('high'), err => err.code === 'precondition');
      assert.equal(speedCalls, 1);
    } finally {
      f.session.dispose();
    }
  }

  // 2. R14-P2-01: Queued cross-mode setSpeedMode('normal') behind an in-flight scaleOnly setSpeedMode('high', 0.7) that rejects
  //    MUST wait for scaleOnly's recovery, keep the session alive, and then execute cleanly!
  {
    const f = fixture({ current: 'flat', available: ['flat'], descriptions: ['Flat'], currentDescription: 'Flat', activeModeId: 'flat' });
    let rejectScaleOnly = null;
    const wire = [];
    f.transport.getSpeedMode = async () => ({
      speedMode: 'high', speedScale: 1, serverScaleSupported: true,
      maxLinearSpeedMps: 2.0, maxLateralSpeedMps: 1.0, maxAngularSpeedRps: 2.0,
    });
    f.transport.setSpeedMode = (_id, mode, scale) => {
      wire.push(`setSpeedMode:${mode}:${scale ?? 'none'}`);
      if (mode === 'high') {
        return new Promise((_res, rej) => {
          rejectScaleOnly = () => rej(Object.assign(new Error('precondition'), { code: 'precondition' }));
        });
      }
      return Promise.resolve({
        ...f.reply({ leaseActive: false, leaseOwnerMatched: false }),
        speedMode: mode, speedScale: scale ?? 1, serverScaleSupported: true,
        maxLinearSpeedMps: 1.0, maxLateralSpeedMps: 0.6, maxAngularSpeedRps: 1.0,
      });
    };
    const origInterrupt = f.transport.interrupt;
    f.transport.interrupt = async (id) => {
      wire.push('interrupt');
      await origInterrupt(id);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    f.transport.read = async () => {
      wire.push('read');
      return f.reply({
        leaseActive: false, leaseOwnerMatched: false,
        profile: { current: 'flat', available: ['flat'], descriptions: ['Flat'], currentDescription: 'Flat', activeModeId: 'flat' },
      });
    };
    f.transport.close = async () => { wire.push('close'); };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      wire.length = 0;

      const scaleP = f.session.setSpeedMode('high', 0.7);
      await Promise.resolve();
      assert.equal(typeof rejectScaleOnly, 'function');
      // Queue cross-mode switch while scaleOnly is in-flight!
      const crossP = f.session.setSpeedMode('normal');
      rejectScaleOnly();
      await assert.rejects(() => scaleP, err => err.code === 'precondition');
      await crossP;
      assert.equal(f.session.state.phase, 'ready', 'R14-P2-01: session must stay ready, not error');
      assert.equal(f.session.speedMode, 'normal', 'R14-P2-01: queued cross-mode switch must complete cleanly after recovery');
      assert.equal(wire.includes('close'), false, 'R14-P2-01: must emit 0 close calls');
      assert.deepEqual(wire, ['setSpeedMode:high:0.7', 'interrupt', 'read', 'setSpeedMode:normal:none']);
    } finally {
      f.session.dispose();
    }
  }

  // 3. R14-P2-02: Synchronous subscriber calling disconnect() during scaleOnly recovery's publish('operating')
  //    MUST NOT emit a duplicate transport.interrupt() or latch bogus stop_unconfirmed!
  {
    const f = fixture();
    let rejectScaleOnly = null;
    let interruptCalls = 0;
    let disconnectPromise = null;
    f.transport.getSpeedMode = async () => ({
      speedMode: 'high', speedScale: 1, serverScaleSupported: true,
      maxLinearSpeedMps: 2.0, maxLateralSpeedMps: 1.0, maxAngularSpeedRps: 2.0,
    });
    f.transport.setSpeedMode = () => new Promise((_res, rej) => {
      rejectScaleOnly = () => rej(Object.assign(new Error('precondition'), { code: 'precondition' }));
    });
    const origInterrupt = f.transport.interrupt;
    f.transport.interrupt = async (id) => {
      interruptCalls += 1;
      if (interruptCalls === 1) {
        await origInterrupt(id);
        return f.reply({ leaseActive: false, leaseOwnerMatched: false });
      }
      throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      const scaleP = f.session.setSpeedMode('high', 0.7);
      await Promise.resolve();
      let fired = false;
      const unsub = f.session.subscribe(() => {
        if (!fired && f.session.state.phase === 'operating') {
          fired = true;
          disconnectPromise = f.session.disconnect();
        }
      });
      rejectScaleOnly();
      await assert.rejects(() => scaleP, err => err.code === 'precondition');
      unsub();
      assert.equal(fired, true);
      await disconnectPromise;
      assert.equal(interruptCalls, 1, 'R14-P2-02: preempted scaleOnly recovery must NOT emit a 2nd interrupt');
      assert.equal(f.session.state.phase, 'disconnected');
      assert.equal(f.session.state.failureCode, null);
      assert.deepEqual(f.session.unconfirmedStopTargets, []);
      assert.equal(f.session.canReconnectAfterFailure, true);
    } finally {
      f.session.dispose();
    }
  }
});

test('R15-P1-01 / R15-P1-02 / R15-P2-02: >=5s armed profile invariant across setSpeedMode/action/setBodyHeight, refreshed heldOwnLease on remote takeover & scaleOnly recovery, and post-wait speedMode re-checks', async () => {
  // 1. R15-P1-01 (setSpeedMode('high'), action, setBodyHeight after >= 5s of continuous driving):
  //    (a) setSpeedMode('high') after 6s armed driving releases lease, forces read({ refreshProfile: true }), and succeeds when profile is non-recovery.
  {
    const flatProfile = {
      current: 'flat_v1',
      available: ['flat_v1', 'stairs_v1'],
      descriptions: ['平地', '楼梯'],
      modeCapabilities: [
        { id: 'flat', kind: 'locomotion', available: true, availability: 'available', profileId: 'flat_v1' },
        { id: 'stairs', kind: 'locomotion', available: true, availability: 'available', profileId: 'stairs_v1' },
      ],
      activeModeId: 'flat',
    };
    const f = fixture(flatProfile);
    const readOpts = [];
    const speedCalls = [];
    const origRead = f.transport.read;
    f.transport.read = async (id, opts) => {
      readOpts.push(opts ?? null);
      const base = await origRead(id, opts);
      return opts?.refreshProfile ? { ...base, profile: flatProfile } : base;
    };
    const origInterrupt = f.transport.interrupt;
    f.transport.interrupt = async (id) => {
      await origInterrupt(id);
      // Native ReleaseControl returns status WITHOUT profile (exactly as in ControlSession.kt).
      const base = f.reply({ leaseActive: false, leaseOwnerMatched: false });
      const { profile: _omitted, ...withoutProfile } = base;
      return withoutProfile;
    };
    f.transport.getSpeedMode = async () => ({
      speedMode: 'normal', speedScale: 1, serverScaleSupported: true,
      maxLinearSpeedMps: 1.0, maxLateralSpeedMps: 0.5, maxAngularSpeedRps: 1.0,
    });
    f.transport.setSpeedMode = async (_id, mode, scale) => {
      speedCalls.push([mode, scale ?? null]);
      return {
        ...f.reply({ leaseActive: false, leaseOwnerMatched: false }),
        speedMode: mode, speedScale: scale ?? 1, serverScaleSupported: true,
        maxLinearSpeedMps: mode === 'high' ? 3.8 : 1.0,
        maxLateralSpeedMps: mode === 'high' ? 1.5 : 0.5,
        maxAngularSpeedRps: mode === 'high' ? 2.0 : 1.0,
      };
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.refreshSpeedMode();
      await f.session.acquire();
      // Drive continuously for 6000ms (> PROFILE_FRESH_MS=5000ms) with WalkChecked ACKs omitting profile.
      const origInput = f.transport.input;
      f.transport.input = async (id, d, t) => {
        const ack = await origInput(id, d, t);
        const { profile: _omit, ...noProf } = ack;
        return noProf;
      };
      for (let i = 0; i < 6; i += 1) {
        f.advance(1000);
        await f.session.sticks({ x: 0, y: 0 }, { x: 0, y: 0 });
      }
      assert.equal(f.session.state.leaseActive, true);
      assert.ok(f.session.state.observedAt - f.session.state.profileObservedAt >= 5000, 'test precondition: profile must be >=5s old while lease & status stay fresh');
      readOpts.length = 0;

      // Cross-mode setSpeedMode('high') after 6s driving MUST force refreshProfile:true after release and succeed!
      await f.session.setSpeedMode('high');
      assert.deepEqual(speedCalls, [['high', null]], 'R15-P1-01: setSpeedMode(high) after >=5s driving must succeed');
      assert.equal(readOpts.some(o => o?.refreshProfile === true), true, 'R15-P1-01: must refresh profile after release when profile aged >=5s');
    } finally {
      f.session.dispose();
    }
  }

  //    (b) Same >=5s driving, but forced post-release read returns activeModeId:'recovery' -> MUST block setSpeedMode('high') with 0 wire calls!
  {
    const f = fixture({
      current: 'flat_v1',
      available: ['flat_v1'],
      descriptions: ['平地'],
      modeCapabilities: [
        { id: 'flat', kind: 'locomotion', available: true, availability: 'available', profileId: 'flat_v1' },
      ],
      activeModeId: 'flat',
    });
    const speedCalls = [];
    const origInterrupt = f.transport.interrupt;
    f.transport.interrupt = async (id) => {
      await origInterrupt(id);
      const { profile: _omit, ...withoutProfile } = f.reply({ leaseActive: false, leaseOwnerMatched: false });
      return withoutProfile;
    };
    let returnRecoveryOnRead = false;
    const readOpts1b = [];
    const origRead = f.transport.read;
    f.transport.read = async (id, opts) => {
      if (!returnRecoveryOnRead) return origRead(id, opts);
      readOpts1b.push(opts ?? null);
      return f.reply({
        leaseActive: false,
        leaseOwnerMatched: false,
        profile: {
          current: 'recovery_v1',
          available: ['flat_v1'],
          descriptions: ['平地'],
          activeModeId: 'recovery',
          modeCapabilities: [{ id: 'flat', kind: 'locomotion', available: true, availability: 'available', profileId: 'flat_v1' }],
        },
      });
    };
    f.transport.setSpeedMode = async (_id, mode) => { speedCalls.push(mode); return f.reply(); };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);
      returnRecoveryOnRead = true;
      const origInput = f.transport.input;
      f.transport.input = async (id, d, t) => {
        const { profile: _omit, ...noProf } = await origInput(id, d, t);
        return noProf;
      };
      for (let i = 0; i < 6; i += 1) {
        f.advance(1000);
        await f.session.sticks({ x: 0, y: 0 }, { x: 0, y: 0 });
      }
      assert.ok(f.session.state.observedAt - f.session.state.profileObservedAt >= 5000);
      await assert.rejects(() => f.session.setSpeedMode('high'), err => err.code === 'precondition');
      assert.equal(readOpts1b.some(o => o?.refreshProfile === true), true, 'R16-P2-03: sub-test 1(b) must prove forced refreshProfile:true readback ran');
      assert.equal(f.session.state.profile?.activeModeId, 'recovery', 'R16-P2-03: post-release readback must apply recovery profile');
      assert.deepEqual(speedCalls, [], 'R15-P1-01: recovery profile on forced post-release readback must block setSpeedMode(high)');
    } finally {
      f.session.dispose();
    }
  }

  //    (c) action('sit-down') and setBodyHeight(0.32) after >=5s armed driving MUST NOT self-reject on publish(leaseActive:false)!
  {
    const f = fixture({
      current: 'height_v2',
      available: ['flat_v1', 'height_v2'],
      descriptions: ['平地', '升降'],
      modeCapabilities: [
        { id: 'flat', kind: 'locomotion', available: true, availability: 'available', profileId: 'flat_v1' },
        { id: 'height', kind: 'body-height', available: true, availability: 'available', profileId: 'height_v2',
          bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 } },
      ],
      activeModeId: 'height',
    });
    const bhCalls = [];
    f.transport.getBodyHeightStatus = async () => ({
      supported: true, currentHeightM: 0.375, targetHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05,
    });
    f.transport.setBodyHeight = async (_id, h) => {
      bhCalls.push(h);
      return {
        ...f.reply({ leaseActive: false, leaseOwnerMatched: false }),
        bodyHeight: { supported: true, currentHeightM: h, targetHeightM: h, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 },
      };
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshBodyHeight();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);
      const origInput = f.transport.input;
      f.transport.input = async (id, d, t) => {
        const { profile: _omit, ...noProf } = await origInput(id, d, t);
        return noProf;
      };
      for (let i = 0; i < 6; i += 1) {
        f.advance(1000);
        await f.session.sticks({ x: 0, y: 0 }, { x: 0, y: 0 });
      }
      assert.ok(f.session.state.observedAt - f.session.state.profileObservedAt >= 5000);
      await f.session.setBodyHeight(0.32);
      assert.deepEqual(bhCalls, [0.32], 'R15-P1-01: setBodyHeight after >=5s driving must succeed');

      // Re-acquire, drive 6s, and call action('sit-down') -> MUST dispatch without self-rejecting!
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      const origRead2 = f.transport.read;
      f.transport.read = async () => ({
        ...f.reply({ leaseActive: false, leaseOwnerMatched: false }),
        profile: {
          current: 'height_v2',
          available: ['flat_v1', 'height_v2'],
          descriptions: ['平地', '升降'],
          modeCapabilities: [
            { id: 'flat', kind: 'locomotion', available: true, availability: 'available', profileId: 'flat_v1' },
            { id: 'height', kind: 'body-height', available: true, availability: 'available', profileId: 'height_v2',
              bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 } },
          ],
          activeModeId: 'height',
        },
      });
      await f.session.refresh();
      f.transport.read = origRead2;
      await f.session.acquire();
      for (let i = 0; i < 6; i += 1) {
        f.advance(1000);
        await f.session.sticks({ x: 0, y: 0 }, { x: 0, y: 0 });
      }
      assert.ok(f.session.state.observedAt - f.session.state.profileObservedAt >= 5000);
      const actionsBefore = f.calls.filter(c => c[0] === 'action').length;
      await f.session.action('sit-down');
      assert.equal(f.calls.filter(c => c[0] === 'action').length, actionsBefore + 1, 'R15-P1-01: action(sit-down) after >=5s driving must succeed');
    } finally {
      f.session.dispose();
    }
  }

  // 2. R15-P1-02:
  //    (a) setBodyHeight queued behind in-flight read() that observes remote gRPC takeover MUST reject locally
  //        with 0 SetBodyHeight calls, 0 interrupt() calls, and NO stop_unconfirmed!
  {
    const f = fixture({
      current: 'height_v2',
      available: ['height_v2'],
      descriptions: ['升降'],
      modeCapabilities: [
        { id: 'height', kind: 'body-height', available: true, availability: 'available', profileId: 'height_v2',
          bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 } },
      ],
      activeModeId: 'height',
    });
    let resolveRemoteRead = null;
    let bhCalls = 0;
    let interruptCalls = 0;
    f.transport.getBodyHeightStatus = async () => ({
      supported: true, currentHeightM: 0.375, targetHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05,
    });
    f.transport.setBodyHeight = async () => { bhCalls += 1; return f.reply(); };
    f.transport.interrupt = async () => { interruptCalls += 1; return null; };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshBodyHeight();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);
      const origRead = f.transport.read;
      f.transport.read = () => new Promise(resolve => {
        resolveRemoteRead = () => {
          f.set({ owner: 'grpc', grpcLeaseActive: true });
          resolve(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
        };
      });
      const refreshP = f.session.refresh();
      await Promise.resolve();
      const bhP = f.session.setBodyHeight(0.32);
      resolveRemoteRead();
      await refreshP;
      await assert.rejects(() => bhP, err => err.code === 'precondition');
      assert.equal(bhCalls, 0, 'R15-P1-02: setBodyHeight must NOT dispatch onto remote gRPC lease');
      assert.equal(interruptCalls, 0, 'R15-P1-02: setBodyHeight must NOT call interrupt after lease already yielded to remote');
      assert.equal(f.session.state.phase, 'ready');
      assert.equal(f.session.state.failureCode, null);
      assert.deepEqual(f.session.unconfirmedStopTargets, []);
      f.transport.read = origRead;
    } finally {
      f.session.dispose();
    }
  }

  //    (b) Cross-mode setSpeedMode('normal') queued behind read() observing remote takeover MUST NOT call interrupt() or latch stop_unconfirmed!
  {
    const f = fixture();
    let resolveRemoteRead = null;
    let interruptCalls = 0;
    f.transport.getSpeedMode = async () => ({
      speedMode: 'high', speedScale: 1, serverScaleSupported: true,
      maxLinearSpeedMps: 2.0, maxLateralSpeedMps: 1.0, maxAngularSpeedRps: 2.0,
    });
    f.transport.interrupt = async () => { interruptCalls += 1; return null; };
    f.transport.setSpeedMode = async (_id, mode) => ({
      ...f.reply({ leaseActive: false, leaseOwnerMatched: false }),
      speedMode: mode, speedScale: 1, serverScaleSupported: true,
      maxLinearSpeedMps: 1.0, maxLateralSpeedMps: 0.5, maxAngularSpeedRps: 1.0,
    });
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.refreshSpeedMode();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);
      f.transport.read = () => new Promise(resolve => {
        resolveRemoteRead = () => {
          f.set({ owner: 'grpc', grpcLeaseActive: true });
          resolve(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
        };
      });
      const refreshP = f.session.refresh();
      await Promise.resolve();
      const crossP = f.session.setSpeedMode('normal');
      resolveRemoteRead();
      await refreshP;
      await crossP;
      assert.equal(interruptCalls, 0, 'R15-P1-02: cross-mode setSpeedMode must NOT call interrupt/latch stop_unconfirmed after remote takeover');
      assert.equal(f.session.state.failureCode, null);
      assert.deepEqual(f.session.unconfirmedStopTargets, []);
    } finally {
      f.session.dispose();
    }
  }

  //    (c) setBodyHeight queued behind rejecting scaleOnly (which already recovered & released lease)
  //        MUST NOT send a duplicate interrupt() when setBodyHeight fails precondition!
  {
    const f = fixture({
      current: 'height_v2',
      available: ['height_v2'],
      descriptions: ['升降'],
      modeCapabilities: [
        { id: 'height', kind: 'body-height', available: true, availability: 'available', profileId: 'height_v2',
          bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 } },
      ],
      activeModeId: 'height',
    });
    let rejectScale = null;
    let interruptCalls = 0;
    let bhCalls = 0;
    f.transport.getBodyHeightStatus = async () => ({
      supported: true, currentHeightM: 0.375, targetHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05,
    });
    f.transport.getSpeedMode = async () => ({
      speedMode: 'high', speedScale: 1, serverScaleSupported: true,
      maxLinearSpeedMps: 2.0, maxLateralSpeedMps: 1.0, maxAngularSpeedRps: 2.0,
    });
    f.transport.setSpeedMode = () => new Promise((_res, rej) => {
      rejectScale = () => {
        f.set({ fsmKind: 'damping', owner: 'none', grpcLeaseActive: false });
        rej(Object.assign(new Error('precondition'), { code: 'precondition' }));
      };
    });
    const origInterrupt = f.transport.interrupt;
    f.transport.interrupt = async (id) => {
      interruptCalls += 1;
      await origInterrupt(id);
      return f.reply({ leaseActive: false, leaseOwnerMatched: false });
    };
    f.transport.setBodyHeight = async () => { bhCalls += 1; return f.reply(); };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshBodyHeight();
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.refreshSpeedMode();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);
      const scaleP = f.session.setSpeedMode('high', 0.7);
      await Promise.resolve();
      const bhP = f.session.setBodyHeight(0.32);
      rejectScale();
      await assert.rejects(() => scaleP, err => err.code === 'precondition');
      await assert.rejects(() => bhP, err => err.code === 'precondition');
      assert.equal(bhCalls, 0);
      assert.equal(interruptCalls, 1, 'R15-P1-02: setBodyHeight waking after scaleOnly recovery must NOT emit a duplicate interrupt()');
      assert.equal(f.session.state.phase, 'ready');
    } finally {
      f.session.dispose();
    }
  }

  // 3. R15-P2-02: Post-waitForAuxReads() currentSpeedMode re-checks in scaleOnly and cross-mode!
  {
    const f = fixture();
    let resolveRefreshMode = null;
    const speedCalls = [];
    f.transport.getSpeedMode = async () => {
      if (resolveRefreshMode === null) {
        resolveRefreshMode = 'ready';
        return { speedMode: 'high', speedScale: 1, serverScaleSupported: true, maxLinearSpeedMps: 2.0, maxLateralSpeedMps: 1.0, maxAngularSpeedRps: 2.0 };
      }
      return await new Promise(resolve => {
        resolveRefreshMode = () => resolve({
          speedMode: 'normal', speedScale: 1, serverScaleSupported: true,
          maxLinearSpeedMps: 1.0, maxLateralSpeedMps: 0.5, maxAngularSpeedRps: 1.0,
        });
      });
    };
    f.transport.setSpeedMode = async (_id, mode, scale) => {
      speedCalls.push([mode, scale ?? null]);
      return f.reply();
    };
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      await f.session.refreshSpeedMode();
      assert.equal(f.session.speedMode, 'high');
      const refreshP = f.session.refreshSpeedMode();
      await Promise.resolve();
      // Slider drag captured mode='high' while refreshSpeedMode() is flipping speedMode to 'normal'!
      const scaleP = f.session.setSpeedMode('high', 0.7);
      resolveRefreshMode();
      await refreshP;
      await assert.rejects(() => scaleP, err => err.code === 'precondition');
      assert.deepEqual(speedCalls, [], 'R15-P2-02: scaleOnly slider drag must NOT silently re-enable high speed after refreshSpeedMode flipped to normal');
    } finally {
      f.session.dispose();
    }

    // 3b. R16-P2-04: Cross-mode setSpeedMode('high') queued behind refreshSpeedMode() that commits 'unimplemented' inside trackAux
    //     MUST reject locally with code='unimplemented' and 0 transport.setSpeedMode calls!
    {
      const f = fixture();
      let rejectRefreshUnimpl = null;
      let speedCalls = 0;
      f.transport.getSpeedMode = () => new Promise((_res, rej) => {
        rejectRefreshUnimpl = () => rej(Object.assign(new Error('unimplemented'), { code: 'unimplemented' }));
      });
      f.transport.setSpeedMode = async () => { speedCalls += 1; return f.reply(); };
      try {
        await f.session.connect(endpoint, 'doso-g20@robot');
        f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
        await f.session.refresh();
        const refreshP = f.session.refreshSpeedMode();
        await Promise.resolve();
        const crossP = f.session.setSpeedMode('high');
        rejectRefreshUnimpl();
        await refreshP;
        await assert.rejects(() => crossP, err => err.code === 'unimplemented');
        assert.equal(speedCalls, 0, 'R16-P2-04: cross-mode setSpeedMode must not hit wire after refreshSpeedMode committed unimplemented');
      } finally {
        f.session.dispose();
      }
    }

    // 3c. R16-P2-04: setBodyHeight(0.32) queued behind refreshBodyHeight() that commits 'unimplemented' inside trackAux
    //     MUST reject locally with code='unimplemented' and 0 transport.setBodyHeight calls!
    {
      const f = fixture({
        current: 'height_v2',
        available: ['height_v2'],
        descriptions: ['升降'],
        modeCapabilities: [
          { id: 'height', kind: 'body-height', available: true, availability: 'available', profileId: 'height_v2',
            bodyHeight: { defaultHeightM: 0.375, minHeightM: 0.25, maxHeightM: 0.50, rateMps: 0.05 } },
        ],
        activeModeId: 'height',
      });
      let rejectHeightUnimpl = null;
      let bhCalls = 0;
      f.transport.getBodyHeightStatus = () => new Promise((_res, rej) => {
        rejectHeightUnimpl = () => rej(Object.assign(new Error('unimplemented'), { code: 'unimplemented' }));
      });
      f.transport.setBodyHeight = async () => { bhCalls += 1; return f.reply(); };
      try {
        await f.session.connect(endpoint, 'doso-g20@robot');
        // Note: connect() already auto-queues refreshBodyHeight() on microtask for active height mode.
        await Promise.resolve();
        assert.equal(typeof rejectHeightUnimpl, 'function');
        const bhP = f.session.setBodyHeight(0.32);
        rejectHeightUnimpl();
        await assert.rejects(() => bhP, err => err.code === 'unimplemented');
        assert.equal(bhCalls, 0, 'R16-P2-04: setBodyHeight must not hit wire after refreshBodyHeight committed unimplemented');
      } finally {
        f.session.dispose();
      }
    }
  }

  // 4. R16-P1-01: yieldToPhysicalRemote() while action('disable') is waiting on inputDone MUST keep busy=true & phase='operating',
  //    blocking overlapping refresh() so the native bridge never rejects with 'busy' and tears down the session mid-Disable!
  {
    const f = fixture();
    let rejectInputPreempted = null;
    let resolveDisable = null;
    let overlappingReads = 0;
    let disableInFlight = false;
    try {
      await f.session.connect(endpoint, 'doso-g20@robot');
      f.set({ fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', grpcLeaseActive: false });
      await f.session.refresh();
      await f.session.acquire();
      assert.equal(f.session.state.leaseActive, true);

      f.transport.input = () => new Promise((_res, rej) => {
        rejectInputPreempted = () => rej(Object.assign(new Error('preempted'), { code: 'preempted' }));
      });
      const origRead = f.transport.read;
      f.transport.read = async (id, opts) => {
        if (disableInFlight) {
          overlappingReads += 1;
          throw Object.assign(new Error('busy'), { code: 'busy' });
        }
        return origRead(id, opts);
      };
      f.transport.action = () => new Promise(resolve => {
        disableInFlight = true;
        resolveDisable = () => {
          disableInFlight = false;
          f.set({ motorOutputEnabled: false, owner: 'yunzhuo', grpcLeaseActive: false });
          resolve(f.reply({ leaseActive: false, leaseOwnerMatched: false }));
        };
      });

      const driveP = f.session.sticks({ x: 0.2, y: 0 }, { x: 0, y: 0 });
      await Promise.resolve();
      assert.equal(typeof rejectInputPreempted, 'function');
      const disableP = f.session.action('disable');

      // YunZhuo preempts in-flight input -> yieldToPhysicalRemote() runs while Disable is still queued!
      rejectInputPreempted();
      await driveP;
      await Promise.resolve();
      assert.equal(disableInFlight, true, 'R16-P1-01: Disable must dispatch after yieldToPhysicalRemote');
      assert.equal(f.session.state.phase, 'operating', 'R16-P1-01: yieldToPhysicalRemote must preserve operating phase for queued pendingAction');

      // Concurrent 500ms refresh() tick while Disable is in flight MUST be skipped (0 overlapping reads)!
      await f.session.refresh();
      assert.equal(overlappingReads, 0, 'R16-P1-01: refresh() must NOT overlap in-flight Disable after yieldToPhysicalRemote');
      resolveDisable();
      await disableP;
      assert.equal(f.session.state.phase, 'ready');
      assert.equal(f.session.state.connected, true);
      assert.equal(f.session.state.status?.motorOutputEnabled, false);
    } finally {
      f.session.dispose();
    }
  }
});
