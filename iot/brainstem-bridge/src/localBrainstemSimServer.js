import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import grpc from '@grpc/grpc-js';
import {
  DEFAULT_CONTRACTS_ROOT,
  MAX_LINEAR_MPS,
  MAX_MESSAGE_BYTES,
  MAX_YAW_RPS,
  PRINCIPAL_PATTERN,
  loadBrainstemContractServices,
  shutdownGrpcServer,
} from './brainstemContractProto.js';

// Dart 16-motor order matching quadruped_v3.xml / walk_ref.py:
// [FR(hip, thigh, calf), FL(hip, thigh, calf), RR(hip, thigh, calf), RL(hip, thigh, calf), feet(FR, FL, RR, RL)]
const SITTING_POSE = Object.freeze([
  -0.1, -1.35, 2.65,
  0.1, 1.35, -2.65,
  0.1, 1.35, -2.65,
  -0.1, -1.35, 2.65,
  0, 0, 0, 0,
]);
const STANDING_POSE = Object.freeze([
  -0.1, -0.8, 1.8,
  0.1, 0.8, -1.8,
  0.1, 0.8, -1.8,
  -0.1, -0.8, 1.8,
  0, 0, 0, 0,
]);
const BASE_VOLTAGES = Object.freeze(
  Array.from({ length: 16 }, (_, id) => Number((24.8 + ((id % 3) - 1) * 0.05).toFixed(2))),
);
const PROFILES = Object.freeze({
  'mini-flat': Object.freeze({ modeId: 'flat', description: 'flat: 平地行走策略（本机仿真）' }),
  'mini-stairs': Object.freeze({ modeId: 'stairs', description: 'stairs: 楼梯地形策略（本机仿真）' }),
});
const PLATFORM_PROFILE = Object.freeze({ modeId: 'platform', description: 'platform: 高台越障策略（本机仿真）' });
const MODE_TO_PROFILE = Object.freeze({
  flat: 'mini-flat',
  stairs: 'mini-stairs',
  'mini-flat': 'mini-flat',
  'mini-stairs': 'mini-stairs',
});
const PLATFORM_MODE_TO_PROFILE = Object.freeze({
  platform: 'mini-platform',
  'mini-platform': 'mini-platform',
});
const FALLBACK_SIM_GESTURES = Object.freeze([
  Object.freeze({ name: 'stand_idle', description: '原地待命', durationMs: 4020, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'sit', description: '坐下', durationMs: 2820, endPose: 'sitting', keyframes: null }),
  Object.freeze({ name: 'lie_down', description: '趴下', durationMs: 3220, endPose: 'lying', keyframes: null }),
  Object.freeze({ name: 'sit_wait', description: '坐姿待命', durationMs: 6220, endPose: 'sitting', keyframes: null }),
  Object.freeze({ name: 'ready_alert', description: '警戒就绪', durationMs: 3620, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'stretch', description: '伸懒腰', durationMs: 4820, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'sit_greet', description: '坐下打招呼', durationMs: 7560, endPose: 'sitting', keyframes: null }),
  Object.freeze({ name: 'greet_stand', description: '站立打招呼', durationMs: 9200, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'offer_paw', description: '站立伸爪', durationMs: 4820, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'nod_yes', description: '点头同意', durationMs: 4020, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'shake_no', description: '摇头拒绝', durationMs: 3620, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'play_bow', description: '玩耍鞠躬', durationMs: 3220, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'celebrate', description: '庆祝', durationMs: 3220, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'shake_body', description: '抖毛', durationMs: 3220, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'curious_look', description: '好奇张望', durationMs: 4020, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'look_back', description: '回头看', durationMs: 4020, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'inspect_down', description: '低头查看', durationMs: 4020, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'listen_tilt', description: '侧耳倾听', durationMs: 3820, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'step_back', description: '后退两步', durationMs: 3020, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'wiggle', description: '后摆扭身', durationMs: 4620, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'breathing_squat', description: '呼吸下蹲', durationMs: 2820, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'body_sway', description: '机身横摆', durationMs: 6920, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'side_dip', description: '侧向压肩', durationMs: 4940, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'body_circle', description: '机身画圆', durationMs: 10620, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'diagonal_curtsy', description: '对角屈身', durationMs: 5320, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'flip_play_bow', description: '玩耍深鞠躬（长版）', durationMs: 16020, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'new_year_bow', description: '拜年鞠躬', durationMs: 12520, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'curious_peek', description: '好奇探头', durationMs: 6820, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'head_tilt', description: '歪头观察', durationMs: 5620, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'happy_bounce', description: '开心弹跳', durationMs: 5620, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'shake', description: '快速甩身', durationMs: 5520, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'figure8', description: '8字摆动', durationMs: 10020, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'hip_pop', description: '髋部弹点', durationMs: 5620, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'hello', description: '你好问候', durationMs: 8420, endPose: 'standing', keyframes: null }),
  Object.freeze({ name: 'dance', description: '组合舞蹈', durationMs: 26740, endPose: 'standing', keyframes: null }),
]);
const LEGACY_GESTURE_ALIASES = Object.freeze({
  bow: 'play_bow',
  nod: 'nod_yes',
});

function loadMergedSimGestures() {
  const gestureDir = path.resolve(import.meta.dirname, '../../../gesture');
  const indexPath = path.join(gestureDir, 'index.json');
  const libraryPath = path.join(gestureDir, 'library.json');
  if (!existsSync(indexPath) || !existsSync(libraryPath)) return FALLBACK_SIM_GESTURES;
  try {
    const indexJson = JSON.parse(readFileSync(indexPath, 'utf8'));
    const libraryJson = JSON.parse(readFileSync(libraryPath, 'utf8'));
    const keyframesByName = new Map(
      Array.isArray(libraryJson)
        ? libraryJson.map((item) => [item.name, Array.isArray(item.keyframes) ? item.keyframes : null])
        : [],
    );
    const items = (indexJson?.gestures ?? [])
      .filter((item) => item?.standing_trigger_allowed !== false && item?.start_pose === 'standing')
      .map((item) => Object.freeze({
        name: String(item.name),
        description: String(item.description || item.name),
        durationMs: Math.max(20, Math.round(Number(item.duration_ms) || 2000)),
        endPose: String(item.end_pose || 'standing'),
        keyframes: keyframesByName.get(item.name) ?? null,
      }));
    return items.length > 0 ? Object.freeze(items) : FALLBACK_SIM_GESTURES;
  } catch {
    return FALLBACK_SIM_GESTURES;
  }
}

const SIM_GESTURES = loadMergedSimGestures();

function sampleGestureKeyframes(keyframes, elapsedGestureMs) {
  if (!Array.isArray(keyframes) || keyframes.length === 0) return null;
  let prev = Array.isArray(keyframes[0]?.targetPose) && keyframes[0].targetPose.length >= 16
    ? keyframes[0].targetPose
    : STANDING_POSE;
  if (keyframes.length === 1 || elapsedGestureMs <= 0) return prev;
  let remainingTicks = elapsedGestureMs / 20;
  for (let i = 1; i < keyframes.length; i += 1) {
    const kf = keyframes[i];
    const target = Array.isArray(kf?.targetPose) && kf.targetPose.length >= 16 ? kf.targetPose : prev;
    const segTicks = Math.max(1, Number(kf?.counts) || 0);
    if (remainingTicks <= segTicks) {
      const alpha = Math.max(0, Math.min(1, remainingTicks / segTicks));
      return prev.map((v, idx) => v + (target[idx] - v) * alpha);
    }
    remainingTicks -= segTicks;
    prev = target;
  }
  return prev;
}
const REASONS = Object.freeze({
  NONE: 0,
  INVALID_VECTOR: 1,
  RATE_LIMITED: 2,
  FSM_NOT_READY: 3,
  MOTORS_DISABLED: 4,
  MOTOR_FAULT: 5,
  CONTROL_BUSY: 6,
  LEASE_MISSING: 7,
  LEASE_EXPIRED: 8,
  PREEMPTED: 9,
});

function grpcError(code, details) {
  return { code, details };
}

/**
 * Stateful loopback-only Brainstem gRPC simulation server for local development and automated tests.
 * Never binds outside 127.0.0.1 and never accesses CAN hardware.
 */
export async function createLocalBrainstemSimServer({
  protoRoot = DEFAULT_CONTRACTS_ROOT,
  host = '127.0.0.1',
  port = 13145,
  statePort = null,
  leaseDurationMs = 300,
  transitionDurationMs = 300,
  imuIntervalMs = 100,
  platformConfigured = false,
  heightConfigured = false,
  recoveryConfigured = false,
  extraModeCapabilities = [],
  recoveryDurationMs = 1800,
  recoveryStartDelayMs = 0,
  recoveryHeartbeatTimeoutMs = 1500,
} = {}) {
  if (host !== '127.0.0.1') {
    throw new Error('Local Brainstem simulation server only binds to loopback 127.0.0.1');
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('Invalid simulation server port');
  }
  if (statePort !== null && (!Number.isInteger(statePort) || statePort < 0 || statePort > 65535)) {
    throw new Error('Invalid simulation state HTTP port');
  }

  const { RobotControl, RobotRecovery } = await loadBrainstemContractServices(protoRoot);
  const enabledProfiles = platformConfigured
    ? Object.freeze({ ...PROFILES, 'mini-platform': PLATFORM_PROFILE })
    : PROFILES;
  const enabledModeToProfile = platformConfigured
    ? Object.freeze({ ...MODE_TO_PROFILE, ...PLATFORM_MODE_TO_PROFILE })
    : MODE_TO_PROFILE;
  const startedMs = performance.now();
  const elapsedMs = () => Math.max(0, performance.now() - startedMs);

  let fsmKind = 1; // GROUNDED
  let transitionKind = 0; // NONE
  let motorOutputEnabled = false;
  let activeProfile = 'mini-flat';
  let activeModeId = 'flat';
  let token = '';
  let leasePrincipal = '';
  let leaseExpiresAt = 0;
  let lastAcceptedSequence = 0n;
  let lastPayload = '';
  let lastWalkAt = null;
  let initialZeroConfirmed = false;
  let lastDecision = REASONS.NONE;
  let acceptedCount = 0n;
  let rejectedCount = 0n;
  let cmdVelocity = { x: 0, y: 0, z: 0 };
  let poseBlend = 0; // 0 = sitting/grounded, 1 = standing/walking
  let gaitPhase = 0;
  let yawAngle = 0;
  const wheelPositions = [0, 0, 0, 0];
  let leaseTimer = null;
  let transitionTimer = null;
  let gestureName = '';
  let activeGesture = null;
  let gestureStartedAt = 0;
  let zeroCalibratedAt = 0;
  let zeroCount = 0;
  let speedMode = 0; // 0 = SPEED_MODE_NORMAL (1.0 m/s), 1 = SPEED_MODE_HIGH (2.5 m/s)
  let recoveryPhase = 1; // RECOVERY_PHASE_DISABLED
  let recoverySelected = false;
  let recoverySessionToken = '';
  let recoveryOperationId = '';
  let recoveryReason = '';
  let recoveryHeartbeatAt = 0;
  let recoveryTimer = null;
  let closed = false;
  const imuStreams = new Set();

  function clearLeaseTimer() {
    if (leaseTimer) clearTimeout(leaseTimer);
    leaseTimer = null;
  }

  function clearTransitionTimer() {
    if (transitionTimer) clearTimeout(transitionTimer);
    transitionTimer = null;
  }

  function clearRecoveryTimer() {
    if (recoveryTimer) clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }

  function resetMotionToStandIfWalking() {
    cmdVelocity = { x: 0, y: 0, z: 0 };
    if (fsmKind === 3) fsmKind = 2; // WALKING -> STANDING
  }

  function revokeLease(reason = REASONS.NONE) {
    clearLeaseTimer();
    token = '';
    leasePrincipal = '';
    leaseExpiresAt = 0;
    lastAcceptedSequence = 0n;
    lastPayload = '';
    lastWalkAt = null;
    initialZeroConfirmed = false;
    lastDecision = reason;
    resetMotionToStandIfWalking();
  }

  function armLeaseTimer() {
    clearLeaseTimer();
    leaseExpiresAt = elapsedMs() + leaseDurationMs;
    leaseTimer = setTimeout(() => {
      if (!closed && token) revokeLease(REASONS.LEASE_EXPIRED);
    }, leaseDurationMs);
    leaseTimer.unref?.();
  }

  function syncLeaseFreshness() {
    if (token && elapsedMs() >= leaseExpiresAt) revokeLease(REASONS.LEASE_EXPIRED);
  }

  function buildControlStatus() {
    syncLeaseFreshness();
    const active = Boolean(token);
    return {
      fsm: { kind: fsmKind, transition: transitionKind, gestureName: transitionKind === 3 ? gestureName : '' },
      motorOutputEnabled,
      owner: active ? 1 : 0,
      criticalMotorFault: false,
      grpcLeaseActive: active,
      leaseRemainingMs: active ? Math.max(0, Math.floor(leaseExpiresAt - elapsedMs())) : 0,
      lastAcceptedSequence: lastAcceptedSequence.toString(),
      lastDecision,
      readyForWalk: motorOutputEnabled && (fsmKind === 2 || fsmKind === 3),
      ownerId: active ? leasePrincipal : '',
      acceptedCount: acceptedCount.toString(),
      rejectedCount: rejectedCount.toString(),
    };
  }

  function buildProfileInfo() {
    const names = Object.keys(enabledProfiles);
    return {
      current: activeProfile,
      available: names,
      descriptions: names.map((name) => enabledProfiles[name].description),
      currentDescription: enabledProfiles[activeProfile].description,
      modeCapabilities: [
        { id: 'flat', kind: 1, availability: 2, profileId: 'mini-flat', unavailableReason: '' },
        { id: 'stairs', kind: 1, availability: 2, profileId: 'mini-stairs', unavailableReason: '' },
        platformConfigured
          ? { id: 'platform', kind: 1, availability: 2, profileId: 'mini-platform', unavailableReason: '' }
          : { id: 'platform', kind: 1, availability: 1, profileId: '', unavailableReason: '本机仿真未配置高台策略' },
        ...(heightConfigured
          ? [{ id: 'height', kind: 3, availability: 2, profileId: 'single_frame_height_v2', unavailableReason: '' }]
          : []),
        recoveryConfigured
          ? { id: 'recovery', kind: 2, availability: 2, profileId: 'mujica-v89', unavailableReason: '' }
          : { id: 'recovery', kind: 2, availability: 1, profileId: '', unavailableReason: '本机仿真未配置摔倒恢复模型' },
        ...extraModeCapabilities,
      ],
      activeModeId,
    };
  }

  function syncRecoveryHeartbeat() {
    if (!recoveryConfigured) return;
    if (recoverySelected && recoveryPhase >= 2 && recoveryPhase <= 8 && recoveryHeartbeatAt > 0
        && elapsedMs() - recoveryHeartbeatAt > recoveryHeartbeatTimeoutMs) {
      clearRecoveryTimer();
      recoveryPhase = 12; // RECOVERY_PHASE_FAILED
      recoverySelected = false;
      recoverySessionToken = '';
      recoveryReason = 'heartbeat_expired';
      recoveryHeartbeatAt = 0;
      activeModeId = enabledProfiles[activeProfile].modeId;
    }
  }

  function buildRecoveryStatus(includeToken = false) {
    if (!recoveryConfigured) {
      return {
        availability: 1,
        phase: 1, // RECOVERY_PHASE_DISABLED
        operationId: '',
        unavailableReason: 'recovery_not_configured',
        selected: false,
        sessionToken: '',
        motorDisableConfirmed: !motorOutputEnabled,
      };
    }
    syncRecoveryHeartbeat();
    return {
      availability: 2,
      phase: recoveryPhase,
      operationId: recoveryOperationId,
      unavailableReason: recoveryReason,
      selected: recoverySelected,
      sessionToken: includeToken ? recoverySessionToken : '',
      motorDisableConfirmed: !motorOutputEnabled,
    };
  }

  function buildImuSample() {
    const moving = fsmKind === 3 && (cmdVelocity.x !== 0 || cmdVelocity.y !== 0 || cmdVelocity.z !== 0);
    const roll = moving ? 0.03 * Math.sin(gaitPhase) : 0;
    const pitch = moving ? 0.025 * Math.cos(gaitPhase * 2) - cmdVelocity.x * 0.04 : 0;
    const halfYaw = yawAngle * 0.5;
    const halfRoll = roll * 0.5;
    const halfPitch = pitch * 0.5;
    const cy = Math.cos(halfYaw), sy = Math.sin(halfYaw);
    const cp = Math.cos(halfPitch), sp = Math.sin(halfPitch);
    const cr = Math.cos(halfRoll), sr = Math.sin(halfRoll);
    const totalMs = Math.floor(elapsedMs());
    return {
      gyroscope: {
        x: moving ? 0.08 * Math.cos(gaitPhase) : 0,
        y: moving ? -0.05 * Math.sin(gaitPhase * 2) : 0,
        z: cmdVelocity.z,
      },
      quaternion: {
        w: cr * cp * cy + sr * sp * sy,
        x: sr * cp * cy - cr * sp * sy,
        y: cr * sp * cy + sr * cp * sy,
        z: cr * cp * sy - sr * sp * cy,
      },
      timestamp: {
        seconds: String(Math.floor(totalMs / 1000)),
        nanos: (totalMs % 1000) * 1_000_000,
      },
      linearAcceleration: {
        x: cmdVelocity.x * 0.2,
        y: cmdVelocity.y * 0.2,
        z: 9.81,
      },
    };
  }

  function buildMotorStates() {
    const moving = fsmKind === 3 && (cmdVelocity.x !== 0 || cmdVelocity.y !== 0 || cmdVelocity.z !== 0);
    const speedMag = Math.hypot(cmdVelocity.x, cmdVelocity.y);
    const activeScale = Math.min(1, speedMag + Math.abs(cmdVelocity.z) * 0.3);
    const gesturePose = fsmKind === 4 && transitionKind === 3 && activeGesture?.keyframes
      ? sampleGestureKeyframes(activeGesture.keyframes, elapsedMs() - gestureStartedAt)
      : null;
    return Array.from({ length: 16 }, (_, id) => {
      const leg = Math.floor(id / 3);
      const jointInLeg = id % 3;
      const basePos = SITTING_POSE[id] + (STANDING_POSE[id] - SITTING_POSE[id]) * poseBlend;
      const legPhase = gaitPhase + (leg === 0 || leg === 3 ? 0 : Math.PI);
      const legSign = leg === 0 || leg === 3 ? 1 : -1;
      const hipSwing = jointInLeg === 0 ? 0.05 * cmdVelocity.y * Math.sin(legPhase) : 0;
      const thighSwing = jointInLeg === 1 ? -0.18 * legSign * Math.sin(legPhase) : 0;
      const calfSwing = jointInLeg === 2 ? 0.24 * legSign * Math.sin(legPhase) : 0;
      const swing = moving && id < 12 ? (hipSwing + (thighSwing + calfSwing) * activeScale) : 0;
      const wheelIdx = id >= 12 ? id - 12 : -1;
      const wheelSideSign = wheelIdx === 0 || wheelIdx === 2 ? -1 : 1; // right vs left turn differential
      const wheelVel = wheelIdx >= 0
        ? cmdVelocity.x * 8 + wheelSideSign * cmdVelocity.z * 2.5
        : moving ? 1.4 * Math.cos(legPhase) * speedMag : 0;
      const pos = gesturePose ? gesturePose[id] : id < 12 ? basePos + swing : wheelPositions[wheelIdx];
      return {
        id,
        online: true,
        statusCode: motorOutputEnabled ? 2 : 1,
        temperature: Number((34.5 + (id % 4) * 0.4 + (motorOutputEnabled ? 1.2 : 0)).toFixed(1)),
        voltage: 0,
        position: Number(pos.toFixed(4)),
        velocity: Number(wheelVel.toFixed(4)),
        torque: Number((motorOutputEnabled ? (id >= 12 ? cmdVelocity.x * 1.6 : (jointInLeg === 2 ? -14.2 : 8.5)) : 0.1).toFixed(3)),
        errors: [],
      };
    });
  }

  const tickTimer = setInterval(() => {
    syncLeaseFreshness();
    if (fsmKind === 2 || fsmKind === 3) poseBlend = Math.min(1, poseBlend + 0.15);
    else if (fsmKind === 1 || fsmKind === 0) poseBlend = Math.max(0, poseBlend - 0.15);
    const moving = fsmKind === 3 && (cmdVelocity.x !== 0 || cmdVelocity.y !== 0 || cmdVelocity.z !== 0);
    if (moving) {
      gaitPhase += 0.25;
      yawAngle += cmdVelocity.z * 0.02;
      for (let w = 0; w < 4; w += 1) {
        const wheelSideSign = w === 0 || w === 2 ? -1 : 1;
        const wheelVel = cmdVelocity.x * 8 + wheelSideSign * cmdVelocity.z * 2.5;
        wheelPositions[w] += wheelVel * 0.02;
      }
    }
  }, 20);
  tickTimer.unref?.();

  const imuTimer = setInterval(() => {
    if (!imuStreams.size) return;
    const sample = buildImuSample();
    for (const stream of [...imuStreams]) {
      if (stream.cancelled || stream.destroyed) {
        imuStreams.delete(stream);
        continue;
      }
      try { stream.write(sample); } catch { imuStreams.delete(stream); }
    }
  }, imuIntervalMs);
  imuTimer.unref?.();

  function requireDevPrincipal(call, requireLeaseOwner = false) {
    const values = call.metadata.get('x-doso-dev-client');
    if (values.length !== 1 || typeof values[0] !== 'string' || !PRINCIPAL_PATTERN.test(values[0])) {
      throw grpcError(grpc.status.PERMISSION_DENIED, 'Missing or invalid x-doso-dev-client principal');
    }
    syncLeaseFreshness();
    if (requireLeaseOwner && token && values[0] !== leasePrincipal) {
      throw grpcError(grpc.status.PERMISSION_DENIED, 'Principal does not match active lease');
    }
    return values[0];
  }

  function sendSimMetadata(call) {
    const metadata = new grpc.Metadata();
    metadata.set('x-doso-simulation', 'true');
    call.sendMetadata(metadata);
  }

  function unaryHandler(fn, { write = false, requireLeaseOwner = false } = {}) {
    return (call, callback) => {
      sendSimMetadata(call);
      try {
        const principal = write ? requireDevPrincipal(call, requireLeaseOwner) : null;
        callback(null, fn(call.request ?? {}, call, principal));
      } catch (error) {
        callback({
          code: Number.isInteger(error?.code) ? error.code : grpc.status.FAILED_PRECONDITION,
          details: error?.details || 'SIMULATION rejected',
        });
      }
    };
  }

  function finishTransition(targetKind) {
    clearTransitionTimer();
    const apply = () => {
      transitionTimer = null;
      if (closed || !motorOutputEnabled) return;
      fsmKind = targetKind;
      transitionKind = 0;
      poseBlend = targetKind === 2 ? 1 : 0;
    };
    if (transitionDurationMs <= 0) {
      apply();
      return;
    }
    fsmKind = 4; // TRANSITIONING
    transitionKind = targetKind === 2 ? 1 : 2;
    transitionTimer = setTimeout(apply, transitionDurationMs);
    transitionTimer.unref?.();
  }

  const controlImpl = {
    GetControlStatus: unaryHandler(() => buildControlStatus()),
    GetProfile: unaryHandler(() => buildProfileInfo()),
    GetVoltage: unaryHandler(() => ({ values: [...BASE_VOLTAGES] })),
    GetMotorStatus: unaryHandler(() => ({ motors: buildMotorStates() })),
    SwitchProfile: unaryHandler((request) => {
      syncLeaseFreshness();
      if (token || (fsmKind !== 1 && fsmKind !== 2)) {
        throw grpcError(grpc.status.FAILED_PRECONDITION, 'SwitchProfile requires Grounded or Standing with no lease');
      }
      const mapped = enabledModeToProfile[String(request.name ?? '').trim()];
      if (!mapped || !enabledProfiles[mapped]) {
        throw grpcError(grpc.status.INVALID_ARGUMENT, 'Unknown profile');
      }
      activeProfile = mapped;
      activeModeId = enabledProfiles[mapped].modeId;
      return buildProfileInfo();
    }, { write: true }),
    ListGestures: unaryHandler(() => ({
      gestures: SIM_GESTURES.map(({ name, description, durationMs }) => ({ name, description, durationMs })),
    })),
    PlayGesture: unaryHandler((request) => {
      syncLeaseFreshness();
      const rawName = String(request.name ?? '').trim();
      const resolvedName = LEGACY_GESTURE_ALIASES[rawName] ?? rawName;
      const gesture = SIM_GESTURES.find((item) => item.name === resolvedName);
      if (!gesture) throw grpcError(grpc.status.INVALID_ARGUMENT, 'Unknown gesture');
      if (token || !motorOutputEnabled || fsmKind !== 2) {
        throw grpcError(grpc.status.FAILED_PRECONDITION, 'PlayGesture requires Standing with motors enabled and no lease');
      }
      clearTransitionTimer();
      fsmKind = 4;
      transitionKind = 3;
      gestureName = gesture.name;
      activeGesture = gesture;
      gestureStartedAt = elapsedMs();
      transitionTimer = setTimeout(() => {
        transitionTimer = null;
        if (closed) return;
        const endsGrounded = gesture.endPose === 'sitting' || gesture.endPose === 'lying';
        gestureName = '';
        activeGesture = null;
        transitionKind = 0;
        if (!motorOutputEnabled || endsGrounded) {
          fsmKind = 1;
          poseBlend = 0;
        } else {
          fsmKind = 2;
          poseBlend = 1;
        }
      }, Math.max(0, Math.min(gesture.durationMs, transitionDurationMs > 0 ? gesture.durationMs : 0)));
      transitionTimer.unref?.();
      return {};
    }, { write: true }),
    SetZero: unaryHandler(() => {
      syncLeaseFreshness();
      if (token || fsmKind !== 1) throw grpcError(grpc.status.FAILED_PRECONDITION, 'SetZero requires Grounded with no lease');
      zeroCalibratedAt = Date.now();
      zeroCount += 1;
      return {};
    }, { write: true }),
    GetSpeedMode: unaryHandler(() => ({ mode: speedMode })),
    SetSpeedMode: unaryHandler((request) => {
      syncLeaseFreshness();
      if (fsmKind === 4) throw grpcError(grpc.status.FAILED_PRECONDITION, 'SetSpeedMode disallowed during transition');
      const raw = request?.mode;
      const next = raw === 1 || raw === 'SPEED_MODE_HIGH'
        ? 1
        : raw === 0 || raw === 'SPEED_MODE_NORMAL' || raw === undefined
          ? 0
          : -1;
      if (next < 0) throw grpcError(grpc.status.INVALID_ARGUMENT, 'Invalid speed mode');
      revokeLease(REASONS.NONE);
      speedMode = next;
      return {};
    }, { write: true }),
    ClearMotorFault: unaryHandler(() => ({}), { write: true }),
    Enable: unaryHandler(() => {
      motorOutputEnabled = true;
      return {};
    }, { write: true }),
    Disable: unaryHandler(() => {
      clearTransitionTimer();
      clearRecoveryTimer();
      revokeLease(REASONS.NONE);
      motorOutputEnabled = false;
      fsmKind = 1;
      transitionKind = 0;
      if (recoveryConfigured) {
        recoveryPhase = 1;
        recoverySelected = false;
        recoverySessionToken = '';
        recoveryOperationId = '';
        recoveryReason = '';
        recoveryHeartbeatAt = 0;
        activeModeId = enabledProfiles[activeProfile].modeId;
      }
      return {};
    }, { write: true }),
    StandUp: unaryHandler(() => {
      syncLeaseFreshness();
      if (!motorOutputEnabled || fsmKind === 4 || (fsmKind === 3 && token)) {
        throw grpcError(grpc.status.FAILED_PRECONDITION, 'StandUp precondition not met');
      }
      if (fsmKind === 2) return {};
      if (fsmKind === 3) resetMotionToStandIfWalking();
      finishTransition(2);
      return {};
    }, { write: true }),
    SitDown: unaryHandler(() => {
      if (!motorOutputEnabled || (fsmKind !== 2 && fsmKind !== 3)) {
        throw grpcError(grpc.status.FAILED_PRECONDITION, 'SitDown requires Standing or Walking with motors enabled');
      }
      revokeLease(REASONS.NONE);
      finishTransition(1);
      return {};
    }, { write: true }),
    AcquireControl: unaryHandler((request, _call, principal) => {
      if (request.clientId !== principal) {
        throw grpcError(grpc.status.PERMISSION_DENIED, 'client_id mismatch');
      }
      syncLeaseFreshness();
      if (token) return { accepted: false, token: '', leaseDurationMs, reason: REASONS.CONTROL_BUSY, status: buildControlStatus() };
      if (!motorOutputEnabled) return { accepted: false, token: '', leaseDurationMs, reason: REASONS.MOTORS_DISABLED, status: buildControlStatus() };
      if (fsmKind !== 2 && fsmKind !== 3) return { accepted: false, token: '', leaseDurationMs, reason: REASONS.FSM_NOT_READY, status: buildControlStatus() };
      token = randomBytes(24).toString('hex');
      leasePrincipal = principal;
      lastAcceptedSequence = 0n;
      lastPayload = '';
      lastWalkAt = null;
      initialZeroConfirmed = false;
      lastDecision = REASONS.NONE;
      armLeaseTimer();
      return { accepted: true, token, leaseDurationMs, reason: REASONS.NONE, status: buildControlStatus() };
    }, { write: true }),
    RenewControlLease: unaryHandler((request) => {
      syncLeaseFreshness();
      if (!token || request.token !== token) {
        return { accepted: false, token: '', leaseDurationMs, reason: request.token ? REASONS.LEASE_EXPIRED : REASONS.LEASE_MISSING, status: buildControlStatus() };
      }
      armLeaseTimer();
      return { accepted: true, token, leaseDurationMs, reason: REASONS.NONE, status: buildControlStatus() };
    }, { write: true, requireLeaseOwner: true }),
    ReleaseControl: unaryHandler((request) => {
      syncLeaseFreshness();
      if (token && request.token === token) revokeLease(REASONS.NONE);
      return buildControlStatus();
    }, { write: true, requireLeaseOwner: true }),
    WalkChecked: unaryHandler((request) => {
      const at = elapsedMs();
      syncLeaseFreshness();
      let sequence;
      try { sequence = BigInt(String(request.sequence ?? '0')); } catch { sequence = 0n; }
      const dir = request.direction ?? {};
      const vec = { x: Number(dir.x ?? 0), y: Number(dir.y ?? 0), z: Number(dir.z ?? 0) };
      const payload = JSON.stringify(vec);
      const duplicate = Boolean(token && sequence === lastAcceptedSequence && payload === lastPayload);
      let reason = REASONS.NONE;
      if (!token || request.token !== token) reason = request.token ? REASONS.LEASE_EXPIRED : REASONS.LEASE_MISSING;
      else if (![vec.x, vec.y, vec.z].every(Number.isFinite) || Math.abs(vec.x) > MAX_LINEAR_MPS || Math.abs(vec.y) > MAX_LINEAR_MPS || Math.abs(vec.z) > MAX_YAW_RPS) reason = REASONS.INVALID_VECTOR;
      else if (!motorOutputEnabled) reason = REASONS.MOTORS_DISABLED;
      else if (fsmKind !== 2 && fsmKind !== 3) reason = REASONS.FSM_NOT_READY;
      else if (sequence <= 0n || (!duplicate && lastAcceptedSequence !== 0n && sequence !== lastAcceptedSequence + 1n) || (!duplicate && lastAcceptedSequence === 0n && sequence !== 1n)) reason = REASONS.RATE_LIMITED;
      else if (!duplicate && lastWalkAt !== null && at - lastWalkAt < 18) reason = REASONS.RATE_LIMITED;
      else if (!initialZeroConfirmed && (vec.x !== 0 || vec.y !== 0 || vec.z !== 0)) reason = REASONS.CONTROL_BUSY;

      if (reason !== REASONS.NONE) {
        rejectedCount += 1n;
        if (reason !== REASONS.CONTROL_BUSY && token && request.token === token) revokeLease(reason);
        else lastDecision = reason;
        return { accepted: false, reason, sequence: sequence.toString(), status: buildControlStatus() };
      }
      armLeaseTimer();
      if (!duplicate) {
        acceptedCount += 1n;
        lastAcceptedSequence = sequence;
        lastPayload = payload;
        lastWalkAt = at;
      }
      if (vec.x === 0 && vec.y === 0 && vec.z === 0) {
        initialZeroConfirmed = true;
        cmdVelocity = { x: 0, y: 0, z: 0 };
        fsmKind = 2;
      } else {
        cmdVelocity = vec;
        fsmKind = 3;
      }
      lastDecision = REASONS.NONE;
      return { accepted: true, reason: REASONS.NONE, sequence: sequence.toString(), status: buildControlStatus() };
    }, { write: true, requireLeaseOwner: true }),
    ListenImu(call) {
      sendSimMetadata(call);
      if (closed) {
        call.end();
        return;
      }
      imuStreams.add(call);
      const cleanup = () => imuStreams.delete(call);
      call.once('cancelled', cleanup);
      call.once('close', cleanup);
      call.once('error', cleanup);
      try { call.write(buildImuSample()); } catch { cleanup(); }
    },
  };

  for (const methodName of Object.keys(RobotControl.service)) {
    if (!controlImpl[methodName]) {
      const def = RobotControl.service[methodName];
      controlImpl[methodName] = def.responseStream
        ? (call) => { sendSimMetadata(call); call.destroy(grpcError(grpc.status.UNIMPLEMENTED, 'SIMULATION unsupported')); }
        : (_call, callback) => callback(grpcError(grpc.status.UNIMPLEMENTED, 'SIMULATION unsupported'));
    }
  }

  const recoveryImpl = {
    GetStatus: unaryHandler(() => buildRecoveryStatus(false)),
    Enter: unaryHandler((req) => {
      if (!recoveryConfigured) return buildRecoveryStatus(false);
      syncRecoveryHeartbeat();
      if (fsmKind === 3) {
        throw grpcError(grpc.status.FAILED_PRECONDITION, 'walking');
      }
      clearTransitionTimer();
      clearRecoveryTimer();
      revokeLease(REASONS.PREEMPTED);
      recoverySelected = true;
      recoveryPhase = 2; // RECOVERY_PHASE_PREPARING
      recoveryOperationId = (req?.operationId && String(req.operationId)) || `sim-rec-${elapsedMs()}`;
      recoverySessionToken = `rec-sim-${randomBytes(8).toString('hex')}`;
      recoveryReason = '';
      recoveryHeartbeatAt = elapsedMs();
      activeModeId = 'recovery';
      return buildRecoveryStatus(true);
    }),
    Enable: unaryHandler((req) => {
      if (!recoveryConfigured) return buildRecoveryStatus(false);
      syncRecoveryHeartbeat();
      if (!recoverySelected || (req?.sessionToken && req.sessionToken !== recoverySessionToken)) {
        throw grpcError(grpc.status.FAILED_PRECONDITION, 'not_selected');
      }
      motorOutputEnabled = true;
      recoveryPhase = 3; // RECOVERY_PHASE_WAITING
      recoveryReason = '';
      recoveryHeartbeatAt = elapsedMs();
      return buildRecoveryStatus(false);
    }),
    Heartbeat: unaryHandler((req) => {
      if (!recoveryConfigured) return buildRecoveryStatus(false);
      if (recoverySelected && (!req?.sessionToken || req.sessionToken === recoverySessionToken)) {
        recoveryHeartbeatAt = elapsedMs();
        if (recoveryReason === 'heartbeat_expired') recoveryReason = '';
      }
      return buildRecoveryStatus(false);
    }),
    Start(call, callback) {
      const req = call.request || {};
      const execute = () => {
        if (call.cancelled || closed) return;
        try {
          if (!recoveryConfigured) {
            callback(null, { operationId: req.operationId || '', decision: 2, phase: 1, reason: 'recovery_not_configured' });
            return;
          }
          syncRecoveryHeartbeat();
          if (!recoverySelected || (req.sessionToken && req.sessionToken !== recoverySessionToken)) {
            callback(null, { operationId: req.operationId || '', decision: 2, phase: recoveryPhase, reason: 'not_selected' });
            return;
          }
          motorOutputEnabled = true;
          clearRecoveryTimer();
          recoveryPhase = 4; // RECOVERY_PHASE_RECOVERING
          recoveryReason = '';
          recoveryHeartbeatAt = elapsedMs();
          const applyStable = () => {
            recoveryTimer = null;
            if (closed) return;
            recoveryPhase = 9; // RECOVERY_PHASE_STANDING
            fsmKind = 2;
            transitionKind = 0;
            poseBlend = 1;
          };
          if (recoveryDurationMs <= 0) {
            applyStable();
          } else {
            recoveryTimer = setTimeout(applyStable, recoveryDurationMs);
            recoveryTimer.unref?.();
          }
          callback(null, { operationId: req.operationId || recoveryOperationId, decision: 1, phase: recoveryPhase, reason: '' });
        } catch (error) {
          callback({ code: grpc.status.INTERNAL, message: error instanceof Error ? error.message : 'sim error' });
        }
      };
      if (recoveryStartDelayMs > 0) {
        const delayTimer = setTimeout(execute, recoveryStartDelayMs);
        delayTimer.unref?.();
        call.on('cancelled', () => clearTimeout(delayTimer));
      } else {
        execute();
      }
    },
    Cancel: unaryHandler((req) => {
      if (!recoveryConfigured) return { operationId: req?.operationId || '', decision: 2, phase: 1, reason: 'recovery_not_configured' };
      clearRecoveryTimer();
      motorOutputEnabled = false;
      recoveryPhase = 12; // RECOVERY_PHASE_FAILED
      recoveryReason = '';
      recoveryHeartbeatAt = 0;
      return { operationId: req?.operationId || recoveryOperationId, decision: 1, phase: 12, reason: 'cancelled' };
    }),
    Exit: unaryHandler((req) => {
      if (!recoveryConfigured) return buildRecoveryStatus(false);
      syncRecoveryHeartbeat();
      if (recoverySelected && req?.sessionToken && req.sessionToken !== recoverySessionToken) {
        throw grpcError(grpc.status.PERMISSION_DENIED, 'token_mismatch');
      }
      clearRecoveryTimer();
      const wasStanding = recoveryPhase === 9;
      recoverySelected = false;
      recoverySessionToken = '';
      recoveryOperationId = '';
      recoveryPhase = 1; // RECOVERY_PHASE_DISABLED
      recoveryReason = '';
      recoveryHeartbeatAt = 0;
      activeModeId = enabledProfiles[activeProfile].modeId;
      if (wasStanding && motorOutputEnabled) {
        fsmKind = 2;
        transitionKind = 0;
        poseBlend = 1;
      }
      return buildRecoveryStatus(false);
    }),
  };

  const server = new grpc.Server({
    'grpc.max_receive_message_length': MAX_MESSAGE_BYTES,
    'grpc.max_send_message_length': MAX_MESSAGE_BYTES,
  });
  server.addService(RobotControl.service, controlImpl);
  server.addService(RobotRecovery.service, recoveryImpl);

  const boundPort = await new Promise((resolve, reject) => {
    server.bindAsync(`${host}:${port}`, grpc.ServerCredentials.createInsecure(), (error, value) => {
      if (error) reject(error);
      else resolve(value);
    });
  });

  let stateServer = null;
  let boundStatePort = null;
  if (statePort !== null) {
    stateServer = http.createServer((req, res) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && reqUrl.pathname === '/api/v1/sim/state') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify({
          ok: true,
          simulation: true,
          status: buildControlStatus(),
          profile: buildProfileInfo(),
          velocity: { ...cmdVelocity },
          poseBlend,
          gaitPhase,
          yawAngle,
          imu: buildImuSample(),
          motors: buildMotorStates(),
          calibration: { zeroCount, zeroCalibratedAt },
          recovery: buildRecoveryStatus(),
        }));
        return;
      }
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, code: 'not_found' }));
    });
    const addr = await new Promise((resolve, reject) => {
      stateServer.once('error', reject);
      stateServer.listen(statePort, '127.0.0.1', () => {
        stateServer.off('error', reject);
        resolve(stateServer.address());
      });
    });
    boundStatePort = typeof addr === 'object' && addr ? addr.port : statePort;
  }

  async function close() {
    if (closed) return;
    closed = true;
    clearInterval(tickTimer);
    clearInterval(imuTimer);
    clearLeaseTimer();
    clearTransitionTimer();
    clearRecoveryTimer();
    for (const stream of [...imuStreams]) {
      try { stream.end(); } catch { /* Ignore closed stream. */ }
    }
    imuStreams.clear();
    if (stateServer) {
      stateServer.closeIdleConnections?.();
      stateServer.closeAllConnections?.();
      await new Promise((resolve) => stateServer.close(() => resolve()));
    }
    await shutdownGrpcServer(server);
  }

  return Object.freeze({
    source: 'SIMULATION',
    simulation: true,
    host,
    port: boundPort,
    statePort: boundStatePort,
    snapshot: () => ({ status: buildControlStatus(), profile: buildProfileInfo(), velocity: { ...cmdVelocity } }),
    close,
  });
}
