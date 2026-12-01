export const THUNDER_WHEEL_RADIUS_M = 0.093;
export const WHEEL_SPEED_DEADBAND_MPS = 0.04;
export const CMD_SPEED_DEADBAND_MPS = 0.02;
export const GYRO_YAW_DEADBAND_RPS = 0.03;

const WALK_LIMIT = 25;
const WHEEL_VEL_LIMIT = 200;
const GYRO_LIMIT = 1000;

export type BrainstemHistorySpeed = Readonly<{
  linearMps: number;
  lateralMps: number;
  yawRps: number;
  wheelLinearMps: number | null;
  commandLinearMps: number;
  commandLateralMps: number;
  timestampMs: number | null;
  source: 'device';
}>;

function finite(value: unknown, limit: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
}

function cleanZero(value: number): number {
  return value === 0 ? 0 : value;
}

/**
 * Project one ListenHistory event into body-frame linear/lateral/yaw velocity.
 * Thunder V4 wheels have mirrored mounting axes: FR/RR = +Y, FL/RL = -Y, radius = 0.093 m.
 * Pure in-place spinning cancels out mathematically ((right - left) / 2 = 0).
 */
export function projectBrainstemHistorySpeed(raw: unknown): BrainstemHistorySpeed | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const walkX = finite(value.walkX, WALK_LIMIT);
  const walkY = finite(value.walkY, WALK_LIMIT);
  const walkZ = finite(value.walkZ, WALK_LIMIT);
  if (walkX === null || walkY === null || walkZ === null) return null;

  let wheelLinearMps: number | null = null;
  const hasWheels = 'wheelFr' in value || 'wheelFl' in value || 'wheelRr' in value || 'wheelRl' in value;
  if (hasWheels) {
    const fr = finite(value.wheelFr, WHEEL_VEL_LIMIT);
    const fl = finite(value.wheelFl, WHEEL_VEL_LIMIT);
    const rr = finite(value.wheelRr, WHEEL_VEL_LIMIT);
    const rl = finite(value.wheelRl, WHEEL_VEL_LIMIT);
    if (fr === null || fl === null || rr === null || rl === null) return null;
    const rawWheel = ((fr - fl + rr - rl) / 4) * THUNDER_WHEEL_RADIUS_M;
    wheelLinearMps = cleanZero(Math.abs(rawWheel) >= WHEEL_SPEED_DEADBAND_MPS ? rawWheel : 0);
  }

  let gyroZ: number | null = null;
  if ('gyroZ' in value) {
    gyroZ = finite(value.gyroZ, GYRO_LIMIT);
    if (gyroZ === null) return null;
  }

  const commandLinearMps = cleanZero(Math.abs(walkX) >= CMD_SPEED_DEADBAND_MPS ? walkX : 0);
  const commandLateralMps = cleanZero(Math.abs(walkY) >= CMD_SPEED_DEADBAND_MPS ? walkY : 0);
  const linearMps = wheelLinearMps !== null && wheelLinearMps !== 0 ? wheelLinearMps : commandLinearMps;
  const lateralMps = commandLateralMps;
  const yawRps = cleanZero(
    gyroZ !== null && Math.abs(gyroZ) >= GYRO_YAW_DEADBAND_RPS
      ? gyroZ
      : Math.abs(walkZ) >= CMD_SPEED_DEADBAND_MPS
        ? walkZ
        : 0,
  );

  const timestamp = value.timestampMs;
  const timestampMs = typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp >= 0 ? timestamp : null;

  return {
    linearMps,
    lateralMps,
    yawRps,
    wheelLinearMps,
    commandLinearMps,
    commandLateralMps,
    timestampMs,
    source: 'device',
  };
}
