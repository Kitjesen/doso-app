import assert from 'node:assert/strict';
import test from 'node:test';

import {
  calibrateUwbFollow,
  formatUwbAngleText,
  formatUwbFollowLabel,
  parseUwbFollowPayload,
  readUwbFollowStatus,
  resolveUwbFollowOrigin,
  startUwbFollow,
  stopUwbFollow,
} from '../src/services/uwbFollow.ts';

test('resolveUwbFollowOrigin strips scheme/port and defaults to 5060', () => {
  assert.equal(resolveUwbFollowOrigin({ host: '192.168.1.83' }), 'http://192.168.1.83:5060');
  assert.equal(resolveUwbFollowOrigin({ host: 'http://10.81.36.66:13145/' }), 'http://10.81.36.66:5060');
  assert.equal(resolveUwbFollowOrigin({ host: '  ' }), null);
});

test('parseUwbFollowPayload & formatting handle active/preempted states', () => {
  const active = parseUwbFollowPayload({
    available: true,
    enabled: true,
    state: 'following',
    mode: 'full',
    uwb_connected: true,
    signal_fresh: true,
    fps: 35.2,
    tag_a16: '051F',
    distance_m: 1.42,
    angle_deg: -14.6,
    cmd_vx: 0.25,
    cmd_vyaw: 0.14,
    robot_ready: true,
    last_error: null,
  });
  assert.ok(active);
  assert.equal(active.mode, 'full');
  assert.equal(formatUwbFollowLabel(active), '跟随中');
  assert.equal(formatUwbAngleText(active.angleDeg), '左 15°');
  assert.equal(formatUwbAngleText(1.4), '正前 1°');
  assert.equal(formatUwbAngleText(22.3), '右 22°');

  const preempted = parseUwbFollowPayload({
    available: true,
    enabled: false,
    state: 'preempted',
    mode: 'yaw_only',
    uwb_connected: true,
    signal_fresh: false,
  });
  assert.equal(formatUwbFollowLabel(preempted), '已接管');
});

test('HTTP client helpers invoke expected :5060 endpoints', async () => {
  const calls = [];
  const transport = async (method, url, body) => {
    calls.push({ method, url, body });
    return {
      status: 200,
      body: JSON.stringify({
        available: true,
        enabled: url.endsWith('/start'),
        state: url.endsWith('/start') ? 'following' : 'idle',
        mode: 'yaw_only',
        uwb_connected: true,
        signal_fresh: true,
      }),
    };
  };

  const st = await readUwbFollowStatus('http://192.168.1.83:5060', transport);
  assert.ok(st);
  const startRes = await startUwbFollow('http://192.168.1.83:5060', 'yaw_only', transport);
  assert.equal(startRes.ok, true);
  const stopRes = await stopUwbFollow('http://192.168.1.83:5060', transport);
  assert.equal(stopRes.ok, true);
  const calRes = await calibrateUwbFollow('http://192.168.1.83:5060', 1.0, transport);
  assert.equal(calRes.ok, true);

  assert.deepEqual(
    calls.map(c => `${c.method} ${c.url}`),
    [
      'GET http://192.168.1.83:5060/status',
      'POST http://192.168.1.83:5060/start',
      'POST http://192.168.1.83:5060/stop',
      'POST http://192.168.1.83:5060/calibrate',
    ],
  );
});
