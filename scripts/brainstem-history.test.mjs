import test from 'node:test';
import assert from 'node:assert/strict';
import {
  projectBrainstemHistorySpeed,
  THUNDER_WHEEL_RADIUS_M,
} from '../src/services/brainstemHistory.ts';

test('projects Thunder V4 mirrored wheel velocities into accurate forward/reverse speed and cancels pure in-place spin', () => {
  const omega1Mps = 1.0 / THUNDER_WHEEL_RADIUS_M;
  const forward = projectBrainstemHistorySpeed({
    commandKind: 'walk',
    walkX: 1.0,
    walkY: 0,
    walkZ: 0,
    wheelFr: omega1Mps,
    wheelFl: -omega1Mps,
    wheelRr: omega1Mps,
    wheelRl: -omega1Mps,
    gyroZ: 0.01,
    timestampMs: 1200,
  });
  assert.ok(forward);
  assert.equal(forward.source, 'device');
  assert.ok(Math.abs(forward.linearMps - 1.0) < 1e-6);
  assert.equal(forward.lateralMps, 0);
  assert.equal(forward.yawRps, 0);

  const reverse = projectBrainstemHistorySpeed({
    commandKind: 'walk',
    walkX: -0.8,
    walkY: 0,
    walkZ: 0,
    wheelFr: -omega1Mps * 0.8,
    wheelFl: omega1Mps * 0.8,
    wheelRr: -omega1Mps * 0.8,
    wheelRl: omega1Mps * 0.8,
  });
  assert.ok(reverse);
  assert.ok(Math.abs(reverse.linearMps - (-0.8)) < 1e-6);

  // Pure CCW spin: right wheels (+omega) and left wheels (+omega) cancel out in ((fr - fl + rr - rl) / 4).
  const spin = projectBrainstemHistorySpeed({
    commandKind: 'walk',
    walkX: 0,
    walkY: 0,
    walkZ: 1.2,
    wheelFr: 8.5,
    wheelFl: 8.5,
    wheelRr: 8.5,
    wheelRl: 8.5,
    gyroZ: 1.15,
  });
  assert.ok(spin);
  assert.equal(spin.linearMps, 0);
  assert.equal(spin.wheelLinearMps, 0);
  assert.equal(spin.yawRps, 1.15);
});

test('deadbands stationary wheel wobble and falls back to walk command for stair stepping and lateral strafing', () => {
  const stationary = projectBrainstemHistorySpeed({
    commandKind: 'idle',
    walkX: 0,
    walkY: 0,
    walkZ: 0,
    wheelFr: 0.3,
    wheelFl: -0.25,
    wheelRr: 0.2,
    wheelRl: -0.3,
    gyroZ: 0.01,
  });
  assert.ok(stationary);
  assert.equal(stationary.linearMps, 0);
  assert.equal(stationary.lateralMps, 0);
  assert.equal(stationary.yawRps, 0);

  // Stairs / lateral walk where wheels are held near zero: walk command keeps speed truthful.
  const stairStrafe = projectBrainstemHistorySpeed({
    commandKind: 'walk',
    walkX: 0.45,
    walkY: -0.3,
    walkZ: 0.2,
    wheelFr: 0,
    wheelFl: 0,
    wheelRr: 0,
    wheelRl: 0,
  });
  assert.ok(stairStrafe);
  assert.equal(stairStrafe.linearMps, 0.45);
  assert.equal(stairStrafe.lateralMps, -0.3);
  assert.equal(stairStrafe.yawRps, 0.2);

  // Rejects malformed / non-finite payloads.
  assert.equal(projectBrainstemHistorySpeed(null), null);
  assert.equal(projectBrainstemHistorySpeed({ walkX: Number.NaN, walkY: 0, walkZ: 0 }), null);
  assert.equal(projectBrainstemHistorySpeed({ walkX: 0, walkY: 0, walkZ: 0, wheelFr: 999, wheelFl: 0, wheelRr: 0, wheelRl: 0 }), null);
});
