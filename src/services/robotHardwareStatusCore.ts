import type { ControlImuReading, ControlJointState } from '../features/control/controlOperations';
import { buildRobotOtaOrigin, DEFAULT_ROBOT_OTA_PORT } from './directFirmwareOtaCore';

export type HardwareModuleId = 'motors' | 'voice' | 'camera' | 'depth' | 'lidar' | 'imu';
export type HardwareHealthTone = 'ok' | 'warn' | 'error' | 'idle';

export interface RobotHardwareStatusSnapshot {
  observedAtMs: number;
  motors: {
    reachable: boolean;
    brainstemReady: boolean;
    onlineCount: number;
    totalCount: number;
    canUpCount: number;
    canTotalCount: number;
    firmwareVersion?: string | null;
    motorOutputEnabled?: boolean | null;
    cmsState?: string | null;
    vbusMinV?: number | null;
  };
  imu: {
    online: boolean;
    hz?: number | null;
  };
  voice: {
    serviceOnline: boolean;
    audioRuntimeOnline: boolean;
    boardConnected: boolean;
    micStreaming: boolean;
    volume?: number | null;
    liveState?: string | null;
    version?: string | null;
    roleName?: string | null;
  };
  camera: {
    frontOnline: boolean;
    rearOnline: boolean;
    streaming: boolean;
    streamCount: number;
    usbDevicePresent: boolean;
    depthStatus: 'active' | 'standby' | 'offline' | string;
    depthFps?: number | null;
    colorFps?: number | null;
  };
  lidar: {
    serviceOnline: boolean;
    online: boolean;
    hz?: number | null;
    odomHz?: number | null;
    trackingStatus?: string | null;
  };
}

export interface HardwareModuleDetailRow {
  label: string;
  value: string;
  tone?: HardwareHealthTone;
}

export interface HardwareModuleCard {
  id: HardwareModuleId;
  label: string;
  statusLabel: string;
  tone: HardwareHealthTone;
  details: readonly HardwareModuleDetailRow[];
}

export interface HardwareOverviewSummary {
  modules: readonly HardwareModuleCard[];
  okCount: number;
  totalCount: number;
  issueCount: number;
}

function asBool(v: unknown): boolean {
  return v === true;
}

function asNum(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function asOptNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function asOptStr(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

export function parseRobotHardwareStatus(raw: unknown): RobotHardwareStatusSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const motors = (obj.motors ?? {}) as Record<string, unknown>;
  const imu = (obj.imu ?? {}) as Record<string, unknown>;
  const voice = (obj.voice ?? {}) as Record<string, unknown>;
  const camera = (obj.camera ?? {}) as Record<string, unknown>;
  const lidar = (obj.lidar ?? {}) as Record<string, unknown>;
  if (typeof obj.observedAtMs !== 'number' && !obj.motors && !obj.voice && !obj.camera) {
    return null;
  }
  return {
    observedAtMs: asNum(obj.observedAtMs, Date.now()),
    motors: {
      reachable: asBool(motors.reachable),
      brainstemReady: asBool(motors.brainstemReady),
      onlineCount: Math.max(0, Math.min(16, Math.round(asNum(motors.onlineCount, 0)))),
      totalCount: Math.max(1, Math.round(asNum(motors.totalCount, 16))),
      canUpCount: Math.max(0, Math.min(4, Math.round(asNum(motors.canUpCount, 0)))),
      canTotalCount: Math.max(1, Math.round(asNum(motors.canTotalCount, 4))),
      firmwareVersion: asOptStr(motors.firmwareVersion),
      motorOutputEnabled: typeof motors.motorOutputEnabled === 'boolean' ? motors.motorOutputEnabled : null,
      cmsState: asOptStr(motors.cmsState),
      vbusMinV: asOptNum(motors.vbusMinV),
    },
    imu: {
      online: asBool(imu.online),
      hz: asOptNum(imu.hz),
    },
    voice: {
      serviceOnline: asBool(voice.serviceOnline),
      audioRuntimeOnline: asBool(voice.audioRuntimeOnline),
      boardConnected: asBool(voice.boardConnected),
      micStreaming: asBool(voice.micStreaming),
      volume: asOptNum(voice.volume),
      liveState: asOptStr(voice.liveState),
      version: asOptStr(voice.version),
      roleName: asOptStr(voice.roleName),
    },
    camera: {
      frontOnline: asBool(camera.frontOnline),
      rearOnline: asBool(camera.rearOnline),
      streaming: asBool(camera.streaming),
      streamCount: Math.max(0, Math.round(asNum(camera.streamCount, 0))),
      usbDevicePresent: asBool(camera.usbDevicePresent),
      depthStatus: asOptStr(camera.depthStatus) ?? 'offline',
      depthFps: asOptNum(camera.depthFps),
      colorFps: asOptNum(camera.colorFps),
    },
    lidar: {
      serviceOnline: asBool(lidar.serviceOnline),
      online: asBool(lidar.online),
      hz: asOptNum(lidar.hz),
      odomHz: asOptNum(lidar.odomHz),
      trackingStatus: asOptStr(lidar.trackingStatus),
    },
  };
}

export async function readRobotHardwareStatusWithFetch(
  host: string,
  options?: { port?: number; timeoutMs?: number; fetchImpl?: typeof fetch },
): Promise<RobotHardwareStatusSnapshot | null> {
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const origin = buildRobotOtaOrigin(host, options?.port ?? DEFAULT_ROBOT_OTA_PORT);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), options?.timeoutMs ?? 2_500)
    : null;
  try {
    const response = await fetchFn(`${origin}/v1/hardware/status`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) return null;
    const raw = await response.json().catch(() => null);
    return parseRobotHardwareStatus(raw);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function formatVoiceLiveState(state: string | null | undefined): string {
  switch ((state ?? '').toLowerCase()) {
    case 'idle':
      return '待机';
    case 'listening':
      return '聆听中';
    case 'thinking':
      return '思考中';
    case 'speaking':
      return '播报中';
    default:
      return state ? state : '—';
  }
}

function formatLidarTracking(status: string | null | undefined): { label: string; tone: HardwareHealthTone } {
  switch ((status ?? '').toLowerCase()) {
    case 'tracking':
    case 'ready':
      return { label: '跟踪中', tone: 'ok' };
    case 'initializing':
    case 'relocalizing':
      return { label: '定位中', tone: 'warn' };
    case 'lost':
    case 'no_odometry':
      return { label: '定位丢失', tone: 'warn' };
    case 'degraded':
      return { label: '定位降级', tone: 'warn' };
    default:
      return { label: '—', tone: 'idle' };
  }
}

export function formatControlOwnerLabel(
  owner: string | null | undefined,
  leaseActive?: boolean | null,
  connected?: boolean,
): { label: string; tone: HardwareHealthTone } {
  if (owner === 'yunzhuo_avoid' || owner === 'robot-remote-avoid') {
    return { label: '遥控避障', tone: 'ok' };
  }
  if (owner === 'yunzhuo' || owner === 'robot-remote') {
    return { label: '遥控器', tone: 'warn' };
  }
  if (owner === 'this-device' || leaseActive === true) {
    return { label: '本机', tone: 'ok' };
  }
  if (owner === 'remote' || owner === 'grpc') {
    return { label: '远端', tone: 'warn' };
  }
  if (connected || owner === 'none') {
    return { label: '空闲', tone: 'idle' };
  }
  return { label: '—', tone: 'idle' };
}

function formatVersionTag(version: string): string {
  const trimmed = version.trim();
  if (!trimmed) return '—';
  return /^v/i.test(trimmed) ? `v${trimmed.slice(1)}` : `v${trimmed}`;
}

export function buildHardwareModulesSummary(input: {
  connected: boolean;
  hardware?: RobotHardwareStatusSnapshot | null;
  joints?: readonly ControlJointState[];
  imu?: ControlImuReading | null;
  maxJointTempC?: number | null;
  videoPhase?: 'unconfigured' | 'connecting' | 'receiving' | 'stalled' | 'error' | null;
  hasDedicatedRearCamera?: boolean;
  depthActive?: boolean;
  voicePhase?: string | null;
}): HardwareOverviewSummary {
  const hw = input.hardware ?? null;
  const deviceJoints = (input.joints ?? []).filter((j) => j.source === 'device');
  const reportedOnline = deviceJoints.filter((j) => j.online === true).length;
  const reportedFaults = deviceJoints.filter(
    (j) => j.fault === 'active' || (j.errors?.length ?? 0) > 0,
  ).length;
  const hasJointSnapshot = deviceJoints.length > 0;

  // 1. Motors
  const motorOnline = hasJointSnapshot ? reportedOnline : (hw?.motors.onlineCount ?? 0);
  const motorTotal = hw?.motors.totalCount ?? 16;
  let motorTone: HardwareHealthTone = 'idle';
  let motorStatus = '—';
  if (hasJointSnapshot || hw) {
    if (reportedFaults > 0) {
      motorTone = 'error';
      motorStatus = '有故障';
    } else if (motorOnline >= motorTotal) {
      motorTone = 'ok';
      motorStatus = `${motorOnline}/${motorTotal}`;
    } else if (motorOnline > 0) {
      motorTone = 'warn';
      motorStatus = `${motorOnline}/${motorTotal}`;
    } else {
      motorTone = 'error';
      motorStatus = '离线';
    }
  }
  const motorDetails: HardwareModuleDetailRow[] = [
    {
      label: '在线关节',
      value: hasJointSnapshot || hw ? `${motorOnline}/${motorTotal}` : '—',
      tone: motorTone,
    },
    ...(hw
      ? [{
        label: '驱动链路',
        value: `${hw.motors.canUpCount}/${hw.motors.canTotalCount}`,
        tone: (hw.motors.canUpCount >= hw.motors.canTotalCount ? 'ok' : hw.motors.canUpCount > 0 ? 'warn' : 'error') as HardwareHealthTone,
      }]
      : []),
    {
      label: '最高温度',
      value: typeof input.maxJointTempC === 'number' && Number.isFinite(input.maxJointTempC)
        ? `${Math.round(input.maxJointTempC)}°C`
        : '—',
    },
    ...(hw?.motors.firmwareVersion
      ? [{ label: '主控版本', value: formatVersionTag(hw.motors.firmwareVersion) }]
      : []),
  ];

  // 2. Voice
  let voiceTone: HardwareHealthTone = 'idle';
  let voiceStatus = '—';
  const voiceDetails: HardwareModuleDetailRow[] = [];
  if (hw) {
    const v = hw.voice;
    if (v.serviceOnline && v.boardConnected) {
      voiceTone = 'ok';
      voiceStatus = '在线';
    } else if (v.serviceOnline && !v.boardConnected) {
      voiceTone = 'error';
      voiceStatus = '板卡离线';
    } else if (!v.serviceOnline && v.boardConnected) {
      voiceTone = 'warn';
      voiceStatus = '服务离线';
    } else {
      voiceTone = 'error';
      voiceStatus = '离线';
    }
    voiceDetails.push(
      { label: '语音板', value: v.boardConnected ? '已连接' : '未连接', tone: v.boardConnected ? 'ok' : 'error' },
      { label: '麦克风', value: v.micStreaming ? '正常' : '未就绪', tone: v.micStreaming ? 'ok' : 'warn' },
      { label: '对话服务', value: v.serviceOnline ? '在线' : '离线', tone: v.serviceOnline ? 'ok' : 'error' },
      { label: '运行状态', value: formatVoiceLiveState(v.liveState) },
    );
    if (typeof v.volume === 'number') {
      voiceDetails.push({ label: '音量', value: `${v.volume}%` });
    }
    if (v.version) {
      voiceDetails.push({ label: '语音版本', value: formatVersionTag(v.version) });
    }
  } else if (input.voicePhase) {
    const p = input.voicePhase;
    if (p === 'ready' || p === 'listening' || p === 'thinking' || p === 'speaking' || p === 'awaiting') {
      voiceTone = 'ok';
      voiceStatus = '在线';
    } else if (p === 'connecting') {
      voiceTone = 'warn';
      voiceStatus = '连接中';
    } else if (p === 'unavailable') {
      voiceTone = 'error';
      voiceStatus = '离线';
    }
    voiceDetails.push({ label: '对话服务', value: voiceStatus, tone: voiceTone });
  } else {
    voiceDetails.push({ label: '语音状态', value: '未同步', tone: 'idle' });
  }

  // 3. Camera
  const videoReceiving = input.videoPhase === 'receiving';
  const frontOnline = videoReceiving || Boolean(hw?.camera.frontOnline);
  const rearOnline = Boolean(hw?.camera.rearOnline || input.hasDedicatedRearCamera);
  let camTone: HardwareHealthTone = 'idle';
  let camStatus = '—';
  if (frontOnline) {
    camTone = 'ok';
    camStatus = rearOnline ? '双摄' : '在线';
  } else if (hw?.camera.usbDevicePresent) {
    camTone = 'warn';
    camStatus = '待机';
  } else if (input.videoPhase === 'connecting') {
    camTone = 'warn';
    camStatus = '连接中';
  } else if (hw || input.connected) {
    camTone = 'error';
    camStatus = '无画面';
  }
  const camDetails: HardwareModuleDetailRow[] = [
    { label: '前摄画面', value: frontOnline ? '在线' : '无画面', tone: frontOnline ? 'ok' : hw || input.connected ? 'error' : 'idle' },
    { label: '后摄画面', value: rearOnline ? '在线' : '未接入', tone: rearOnline ? 'ok' : 'idle' },
    {
      label: '实时画面',
      value: videoReceiving || hw?.camera.streaming ? '传输中' : hw?.camera.usbDevicePresent ? '待机' : '离线',
      tone: videoReceiving || hw?.camera.streaming ? 'ok' : hw?.camera.usbDevicePresent ? 'warn' : 'idle',
    },
  ];

  // 4. Depth
  let depthTone: HardwareHealthTone = 'idle';
  let depthStatus = '—';
  if (input.depthActive || hw?.camera.depthStatus === 'active') {
    depthTone = 'ok';
    depthStatus = '在线';
  } else if (hw?.camera.depthStatus === 'standby') {
    depthTone = 'ok';
    depthStatus = '待机';
  } else if (hw) {
    depthTone = 'error';
    depthStatus = '离线';
  }
  const depthDetails: HardwareModuleDetailRow[] = [
    { label: '深度画面', value: depthStatus, tone: depthTone },
    ...(hw
      ? [{ label: '深度相机', value: hw.camera.usbDevicePresent || hw.camera.frontOnline ? '已接入' : '未接入', tone: (hw.camera.usbDevicePresent || hw.camera.frontOnline ? 'ok' : 'error') as HardwareHealthTone }]
      : []),
  ];

  // 5. LiDAR
  let lidarTone: HardwareHealthTone = 'idle';
  let lidarStatus = '—';
  const lidarDetails: HardwareModuleDetailRow[] = [];
  if (hw) {
    const tracking = formatLidarTracking(hw.lidar.trackingStatus);
    if (hw.lidar.online) {
      if (tracking.tone === 'warn') {
        lidarTone = 'warn';
        lidarStatus = tracking.label;
      } else {
        lidarTone = 'ok';
        lidarStatus = '正常';
      }
    } else if (hw.lidar.serviceOnline) {
      lidarTone = 'warn';
      lidarStatus = '无扫描';
    } else {
      lidarTone = 'error';
      lidarStatus = '离线';
    }
    lidarDetails.push(
      {
        label: '扫描状态',
        value: hw.lidar.online ? '正常' : hw.lidar.serviceOnline ? '无扫描' : '离线',
        tone: hw.lidar.online ? 'ok' : hw.lidar.serviceOnline ? 'warn' : 'error',
      },
      { label: '定位状态', value: tracking.label, tone: tracking.tone },
      ...(typeof hw.lidar.odomHz === 'number'
        ? [{ label: '里程定位', value: hw.lidar.odomHz > 0 ? '正常' : '未就绪', tone: (hw.lidar.odomHz > 0 ? 'ok' : 'warn') as HardwareHealthTone }]
        : []),
    );
  } else {
    lidarDetails.push({ label: '雷达状态', value: '未同步', tone: 'idle' });
  }

  // 6. IMU
  const imuHasPose = Boolean(input.imu?.quaternion);
  const imuOnline = Boolean(hw?.imu.online) || imuHasPose;
  let imuTone: HardwareHealthTone = 'idle';
  let imuStatus = '—';
  if (imuOnline) {
    imuTone = 'ok';
    imuStatus = '正常';
  } else if (hw || input.connected) {
    imuTone = 'error';
    imuStatus = '离线';
  }
  const imuDetails: HardwareModuleDetailRow[] = [
    { label: '传感器', value: imuOnline ? '正常' : hw || input.connected ? '离线' : '未同步', tone: imuTone },
    { label: '姿态同步', value: imuHasPose ? '已同步' : '未同步', tone: imuHasPose ? 'ok' : 'idle' },
  ];

  const modules: HardwareModuleCard[] = [
    { id: 'motors', label: '电机', statusLabel: motorStatus, tone: motorTone, details: motorDetails },
    { id: 'voice', label: '语音', statusLabel: voiceStatus, tone: voiceTone, details: voiceDetails },
    { id: 'camera', label: '摄像头', statusLabel: camStatus, tone: camTone, details: camDetails },
    { id: 'depth', label: '深度', statusLabel: depthStatus, tone: depthTone, details: depthDetails },
    { id: 'lidar', label: '雷达', statusLabel: lidarStatus, tone: lidarTone, details: lidarDetails },
    { id: 'imu', label: 'IMU', statusLabel: imuStatus, tone: imuTone, details: imuDetails },
  ];

  const okCount = modules.filter((m) => m.tone === 'ok').length;
  const issueCount = modules.filter((m) => m.tone === 'error').length;
  return {
    modules,
    okCount,
    totalCount: modules.length,
    issueCount,
  };
}
