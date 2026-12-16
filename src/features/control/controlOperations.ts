export type ControlOperation = 'stop' | 'stand' | 'sit' | 'enableMotor' | 'disableMotor' | 'switchPolicy' | 'setZero' | 'clearMotorFault' | 'playGesture';
export type ControlActionReadiness = Readonly<{ ready: boolean; blockedReason?: string }>;
export type ControlStanceId = 'x' | 'elbow';
export type ControlStanceOption = Readonly<{ id: ControlStanceId; label: string }>;
export const CONTROL_STANCE_OPTIONS: readonly ControlStanceOption[] = Object.freeze([
  Object.freeze({ id: 'x', label: 'X式' }),
  Object.freeze({ id: 'elbow', label: '全肘' }),
]);
export type ControlPolicyOption = Readonly<{
  id: string;
  label: string;
  terrainModeId?: ControlTerrainModeId;
  stance?: ControlStanceId;
}>;
export type ControlTerrainModeId = 'flat' | 'stairs' | 'platform' | 'spin' | 'jump' | 'runjump';
export type ControlTerrainModeOption = Readonly<{ id: ControlTerrainModeId; label: string }>;
export type ControlTerrainModeState = Readonly<{
  current: ControlTerrainModeId | null;
  options: readonly ControlTerrainModeOption[];
  catalogStatus: 'unknown' | 'unavailable' | 'synced';
  source: 'device' | 'unknown';
  updatedAt?: string | null;
}>;
export type ControlBodyHeightState = Readonly<{
  available: boolean;
  modeId: string | null;
  active: boolean;
  supported: boolean;
  currentHeightM: number | null;
  targetHeightM: number | null;
  defaultHeightM: number;
  minHeightM: number;
  maxHeightM: number;
  rateMps: number | null;
}>;
export const DEFAULT_BODY_HEIGHT_MIN_M = 0.15;
export const DEFAULT_BODY_HEIGHT_MAX_M = 0.50;
export const DEFAULT_BODY_HEIGHT_M = 0.375;
export type ControlOperationStatus = 'idle' | 'blocked' | 'submitted' | 'accepted' | 'executing' | 'completed' | 'failed' | 'timeout';
export type ControlOperationState = Readonly<{ status: ControlOperationStatus; detail?: string; updatedAt?: string }>;
export type ControlInputSource = 'touch' | 'physical';
export type ControlOwner = 'unknown' | 'none' | 'this-device' | 'remote' | 'robot-remote' | 'robot-remote-avoid';
export type ControlSpeedState = Readonly<{
  linearMps: number | null;
  lateralMps: number | null;
  yawRps: number | null;
  source: 'device' | 'command' | 'unknown';
  updatedAt?: string | null;
}>;
export type ControlBatteryState = Readonly<{
  percent: number | null;
  /** Brainstem currently exposes motor-bus voltage, not battery SOC. */
  voltageV?: number | null;
  source: 'device' | 'unknown';
  updatedAt?: string | null;
}>;
export type ControlSignalState = Readonly<{
  rssiDbm?: number | null;
  qualityPercent?: number | null;
  latencyMs?: number | null;
  source: 'device' | 'controller' | 'unknown';
  updatedAt?: string | null;
}>;
export type ControlCellularSignalState = Readonly<{
  connected: boolean;
  networkLabel?: string | null;
  bars?: 0 | 1 | 2 | 3 | 4 | null;
  qualityPercent?: number | null;
  source: 'controller' | 'unknown';
}>;
export type ControlVector3 = Readonly<{ x: number; y: number; z: number }>;
export type ControlQuaternion = Readonly<{ w: number; x: number; y: number; z: number }>;
/** ListenImu sample. linearAcceleration is null when the server omits field 4. */
export type ControlImuReading = Readonly<{
  gyroscope: ControlVector3;
  quaternion: ControlQuaternion;
  linearAcceleration: ControlVector3 | null;
  timestampMs: number | null;
  source: 'device';
}>;
export type ControlJointState = Readonly<{
  id: string;
  label: string;
  online?: boolean | null;
  statusCode?: number | null;
  positionDeg?: number | null;
  velocityRps?: number | null;
  torqueNm?: number | null;
  voltageV?: number | null;
  temperatureC?: number | null;
  driverTemperatureC?: number | null;
  errors?: readonly number[];
  fault?: 'unknown' | 'clear' | 'active';
  source: 'device' | 'unknown';
  updatedAt?: string | null;
}>;
export type ControlRuntimeState = Readonly<{
  recoveryMode?: Readonly<{ status: 'unknown' | 'available' | 'unavailable'; selected: boolean }>;
  controlLink?: 'unknown' | 'disconnected' | 'connected';
  controlAuthority?: 'unknown' | 'not-held' | 'held';
  controlOwner?: ControlOwner;
  fsmState?: 'grounded' | 'standing' | 'walking' | 'transitioning' | 'damping' | 'zero' | 'unknown';
  posture?: 'unknown' | 'standing' | 'sitting';
  motorState?: 'unknown' | 'enabled' | 'disabled';
  deviceIdentity?: 'unknown' | 'unbound' | 'bound-unverified' | 'verified';
  faultStatus?: 'unknown' | 'clear' | 'active';
  faultSummary?: string;
  speed?: ControlSpeedState;
  battery?: ControlBatteryState;
  signal?: ControlSignalState;
  cellular?: ControlCellularSignalState;
  robotLinkLatencyMs?: number | null;
  remainingRangeKm?: number | null;
  joints?: readonly ControlJointState[];
  /** Hardware observation timestamp of the latest device motor snapshot (never changes on UI remaps). */
  motorTelemetryObservedAt?: string | null;
  /** Monotonic hardware-poll sequence incremented only when a new motor snapshot completes from device. */
  motorTelemetrySeq?: number;
  /** Monotonic sequence stamped right BEFORE GetMotorStatus starts on the wire. */
  motorTelemetryStartSeq?: number;
  /** Authoritative event sequence from useBrainstemTelemetry for this motor sample. */
  motorTelemetryEventSeq?: number;
  /** Producer-verified motor freshness verdict (never re-upgraded from connection snapshot freshness). */
  motorTelemetryFresh?: boolean;
  /** Producer-verified monotonic + fresh acceptance verdict for safety/clear confirmation. */
  motorTelemetryAccepted?: boolean;
  /** Present only while a fresh ListenImu sample is held. */
  imu?: ControlImuReading;
  /** ControlStatus.owner. Omitted until a fresh status read. */
  inputSource?: ControlInputSource;
  currentPolicy?: ControlPolicyOption | null;
  policyCatalogStatus?: 'unknown' | 'unavailable' | 'synced';
  policyOptions?: readonly ControlPolicyOption[];
  /**
   * Terrain modes are an optional projection of a verified Brainstem profile
   * catalogue. They are never inferred from posture, speed, or a button press.
   */
  terrainMode?: ControlTerrainModeState;
}>;
export type ControlClearMotorFaultOptions = Readonly<{
  authorizeBeforeDispatch?: () => boolean;
  onBeforeDispatch?: () => void;
}>;
export type ControlOperationCallbacks = Readonly<{
  stop?: () => void | Promise<void>;
  stand?: () => void | Promise<void>;
  sit?: () => void | Promise<void>;
  enableMotor?: () => void | Promise<void>;
  disableMotor?: () => void | Promise<void>;
  switchPolicy?: (policyId: string) => void | Promise<void>;
  setZero?: () => void | Promise<void>;
  clearMotorFault?: (jointIds?: readonly number[], options?: ControlClearMotorFaultOptions) => void | Promise<void>;
  playGesture?: (gestureName: string) => void | Promise<void>;
}>;

export const controlOperationLabels: Readonly<Record<ControlOperation, string>> = {
  stop: '停止', stand: '站立', sit: '坐下', enableMotor: '使能电机', disableMotor: '失能电机', switchPolicy: '切换策略模型',
  setZero: '电机标零', clearMotorFault: '清除电机故障', playGesture: '动作',
};

export const controlOperationStatusLabels: Readonly<Record<ControlOperationStatus, string>> = {
  idle: '待命', blocked: '未接入', submitted: '已提交', accepted: '已接受', executing: '执行中',
  completed: '已完成', failed: '失败', timeout: '超时',
};

export const CONTROL_TERRAIN_MODE_OPTIONS: readonly ControlTerrainModeOption[] = Object.freeze([
  Object.freeze({ id: 'flat', label: '平地模式' }),
  Object.freeze({ id: 'stairs', label: '楼梯模式' }),
  Object.freeze({ id: 'platform', label: '高台模式' }),
  Object.freeze({ id: 'spin', label: '陀螺模式' }),
  Object.freeze({ id: 'jump', label: '跳跃模式' }),
  Object.freeze({ id: 'runjump', label: '助跑跳模式' }),
]);

export function getPolicyStance(option?: Pick<ControlPolicyOption, 'id' | 'stance'> | null): ControlStanceId {
  if (option?.stance === 'elbow') return 'elbow';
  return /^elbow([_-]|$)/i.test((option?.id ?? '').trim()) ? 'elbow' : 'x';
}

export function getBodyHeightStance(bodyHeight?: Pick<ControlBodyHeightState, 'modeId'> | null): ControlStanceId {
  return /^elbow([_-]|$)/i.test((bodyHeight?.modeId ?? '').trim()) ? 'elbow' : 'x';
}

export function getAvailableStances(
  state?: ControlRuntimeState,
  bodyHeight?: Pick<ControlBodyHeightState, 'available' | 'modeId' | 'active'> | null,
  extraStances?: readonly ControlStanceId[],
): readonly ControlStanceId[] {
  const present = new Set<ControlStanceId>();
  for (const opt of getControlPolicyOptions(state)) {
    present.add(getPolicyStance(opt));
  }
  if (bodyHeight?.available || bodyHeight?.active) {
    present.add(getBodyHeightStance(bodyHeight));
  }
  if (extraStances) {
    for (const s of extraStances) present.add(s);
  }
  return CONTROL_STANCE_OPTIONS.map(s => s.id).filter(id => present.has(id));
}

export function getActiveStance(
  state?: ControlRuntimeState,
  bodyHeight?: Pick<ControlBodyHeightState, 'available' | 'modeId' | 'active'> | null,
): ControlStanceId {
  if (bodyHeight?.active) return getBodyHeightStance(bodyHeight);
  const policies = getControlPolicyOptions(state);
  if (state?.currentPolicy) {
    const matched = policies.find(opt => opt.id === state.currentPolicy!.id);
    if (matched) return getPolicyStance(matched);
    return getPolicyStance(state.currentPolicy);
  }
  return getAvailableStances(state, bodyHeight)[0] ?? 'x';
}

export function resolveStanceSwitchTarget(
  state: ControlRuntimeState | undefined,
  targetStance: ControlStanceId,
  preferredTerrain?: ControlTerrainModeId | null,
): string | null {
  const candidates = getControlPolicyOptions(state).filter(opt => getPolicyStance(opt) === targetStance);
  if (candidates.length === 0) return null;
  if (preferredTerrain) {
    const prefMatches = candidates.filter(opt => (opt.terrainModeId ?? opt.id) === preferredTerrain);
    if (prefMatches.length === 1) return prefMatches[0].id;
  }
  const defaultMatch = targetStance === 'x'
    ? (candidates.find(opt => (opt.terrainModeId ?? opt.id) === 'stairs')
      ?? candidates.find(opt => (opt.terrainModeId ?? opt.id) === 'flat'))
    : candidates.find(opt => (opt.terrainModeId ?? opt.id) === 'flat');
  return defaultMatch?.id ?? candidates[0].id;
}

// Keep the advertised model ID on the wire; a slot name is only a UI binding.
export function getControlTerrainPolicies(state?: ControlRuntimeState, stance?: ControlStanceId) {
  const targetStance = stance ?? getActiveStance(state);
  const policies = getControlPolicyOptions(state).filter(candidate => getPolicyStance(candidate) === targetStance);
  return CONTROL_TERRAIN_MODE_OPTIONS.map(mode => {
    const matches = policies.filter(candidate => (candidate.terrainModeId ?? candidate.id) === mode.id);
    const policy = matches.length === 1 ? matches[0] : undefined;
    return { ...mode, profileId: policy?.id ?? null,
      selected: Boolean(policy && state?.currentPolicy?.id === policy.id) };
  });
}

const TERRAIN_MOTION_MPS = 0.05;

/** Device-reported speed above the deadband counts as walking. Unknown speed does not invent motion. */
export function controlTerrainMotionBlock(state?: ControlRuntimeState): string | null {
  const speed = state?.speed;
  if (speed?.source === 'device') {
    const moving = [speed.linearMps, speed.lateralMps, speed.yawRps].some(value =>
      typeof value === 'number' && Number.isFinite(value) && Math.abs(value) > TERRAIN_MOTION_MPS);
    if (moving) return '行走中不可切换';
  }
  return null;
}

/**
 * Landscape terrain controls: standing, prone (grounded), or stationary walking
 * (robot settles / stands automatically before switching), never while actively moving.
 */
export function controlTerrainSwitchBlock(state?: ControlRuntimeState): string | null {
  const moving = controlTerrainMotionBlock(state);
  if (moving) return moving;
  if (state?.posture !== 'standing' && state?.posture !== 'sitting' && state?.fsmState !== 'walking') {
    return '当前不可切换模式';
  }
  return null;
}

export function getControlTerrainModeOptions(state?: ControlRuntimeState): readonly ControlTerrainModeOption[] {
  if (state?.terrainMode?.catalogStatus !== 'synced') return [];
  const seen = new Set<ControlTerrainModeId>();
  return (state.terrainMode.options ?? []).filter(option => {
    if (!CONTROL_TERRAIN_MODE_OPTIONS.some(candidate => candidate.id === option?.id)
      || typeof option.label !== 'string' || !option.label.trim() || seen.has(option.id)) return false;
    seen.add(option.id);
    return true;
  });
}

const CONTROL_OPERATION_TRANSITIONS: Readonly<Record<ControlOperationStatus, readonly ControlOperationStatus[]>> = {
  idle: ['blocked', 'submitted'],
  blocked: ['idle', 'submitted'],
  submitted: ['accepted', 'failed', 'timeout'],
  accepted: ['executing', 'failed', 'timeout', 'submitted'],
  executing: ['completed', 'failed', 'timeout'],
  completed: ['idle', 'submitted'],
  failed: ['idle', 'submitted'],
  timeout: ['idle', 'submitted'],
};

/**
 * Pure state-machine guard for action feedback. It never performs transport
 * work; callers must still validate capability and callback ownership before
 * dispatching. Invalid or out-of-order ACK states are retained unchanged.
 */
export function transitionControlOperationState(
  current: ControlOperationState,
  next: ControlOperationStatus,
  detail?: string,
): { accepted: boolean; state: ControlOperationState } {
  if (!CONTROL_OPERATION_TRANSITIONS[current.status]?.includes(next)) {
    return { accepted: false, state: current };
  }
  return {
    accepted: true,
    state: { status: next, ...(detail ? { detail } : {}), updatedAt: new Date().toISOString() },
  };
}

// Only an explicitly supplied, synchronized device catalogue can offer policies.
export function getControlPolicyOptions(state?: ControlRuntimeState): readonly ControlPolicyOption[] {
  if (state?.policyCatalogStatus !== 'synced') return [];
  const seen = new Set<string>();
  return (state.policyOptions ?? []).filter(option => {
    if (typeof option?.id !== 'string' || !option.id.trim() || typeof option.label !== 'string' || !option.label.trim() || seen.has(option.id)) return false;
    seen.add(option.id); return true;
  });
}

export function getControlOperationReadiness({ action, readiness, callbacks, runtimeState, foreground, leaving, inFlight, policyId }: {
  action: ControlOperation;
  readiness?: Partial<Record<ControlOperation, ControlActionReadiness>>;
  callbacks?: ControlOperationCallbacks;
  runtimeState?: ControlRuntimeState;
  foreground: boolean;
  leaving: boolean;
  inFlight: boolean;
  policyId?: string;
}): ControlActionReadiness {
  if (!foreground) return { ready: false, blockedReason: '应用不在前台，操作已暂停。' };
  if (leaving) return { ready: false, blockedReason: '正在离开控制中心，操作已撤销。' };
  if (inFlight) return { ready: false, blockedReason: '上一项操作尚未结束，请等待设备响应。' };
  if (readiness?.[action]?.ready !== true) return { ready: false, blockedReason: readiness?.[action]?.blockedReason || `${controlOperationLabels[action]}尚未接通，请检查连接与控制权限。` };
  if (typeof callbacks?.[action] !== 'function') return { ready: false, blockedReason: `应用尚未接通${controlOperationLabels[action]}操作链路。` };
  if (action === 'playGesture') {
    if (runtimeState?.controlLink !== 'connected') {
      return { ready: false, blockedReason: readiness?.playGesture?.blockedReason || '请先连接机器狗。' };
    }
    if (runtimeState.motorState !== 'enabled') {
      return { ready: false, blockedReason: readiness?.playGesture?.blockedReason || '请先使能电机。' };
    }
    if (runtimeState.posture !== 'standing') {
      return { ready: false, blockedReason: readiness?.playGesture?.blockedReason || '请先站立。' };
    }
  }
  if (action === 'switchPolicy') {
    const options = getControlPolicyOptions(runtimeState);
    if (!options.length) return { ready: false, blockedReason: '尚未读取机器人策略列表，暂无可切换策略。' };
    if (policyId !== undefined && !options.some(option => option.id === policyId)) return { ready: false, blockedReason: '所选策略已不可用，请重新同步策略目录。' };
  }
  return { ready: true };
}
