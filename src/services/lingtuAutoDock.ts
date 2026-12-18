import type {
  LingtuBadgeTone,
  LingtuControlTransport,
  LingtuHttpMethod,
  LingtuHttpResponse,
  LingtuTransportOptions,
} from './lingtuControl';

export const DEFAULT_AUTO_DOCK_CLIENT_ID = 'doso-app';
export const MAX_AUTO_DOCK_RESPONSE_BYTES = 1_048_576;

export const AUTO_DOCK_ACTIVE_STAGES = [
  'approaching',
  'aligning',
  'docking',
  'charging',
  'undocking',
] as const;

export const AUTO_DOCK_STAGES = [
  'idle',
  ...AUTO_DOCK_ACTIVE_STAGES,
  'failed',
] as const;

export type AutoDockActiveStage = (typeof AUTO_DOCK_ACTIVE_STAGES)[number];
export type AutoDockStage = (typeof AUTO_DOCK_STAGES)[number];

export const AUTO_DOCK_STAGE_LABELS: Readonly<Record<AutoDockStage, string>> = {
  idle: '待机',
  approaching: '返航中',
  aligning: '对准中',
  docking: '入桩中',
  charging: '充电中',
  undocking: '离桩中',
  failed: '回充异常',
};

export type AutoDockStageBadge = Readonly<{
  label: string;
  tone: LingtuBadgeTone;
}>;

export type DockTargetBboxNorm = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
}>;

export type DockAlignmentTolerance = Readonly<{
  lateralCm: number;
  yawDeg: number;
  engageDistM: number;
}>;

export const DEFAULT_DOCK_ALIGNMENT_TOLERANCE: DockAlignmentTolerance = {
  lateralCm: 2.0,
  yawDeg: 2.0,
  engageDistM: 0.45,
};

export type DockAlignmentError = Readonly<{
  /** Horizontal offset in cm (negative = left of target, positive = right of target). */
  lateralErrCm: number;
  /** Heading error in degrees (negative = left yaw, positive = right yaw). */
  yawErrDeg: number;
  /** Forward distance to charging dock in meters. */
  distanceM: number;
  /** Whether the dock fiducial/reflector target is currently locked. */
  targetLocked: boolean;
  /** Optional normalized target bounding box in [0, 1] image coordinates. */
  targetBboxNorm: DockTargetBboxNorm | null;
  /** Whether lateral & yaw errors are within docking engagement tolerance while locked. */
  withinTolerance: boolean;
}>;

export type DockAlignmentEvaluation = Readonly<{
  lateralOk: boolean;
  yawOk: boolean;
  distanceReady: boolean;
  readyToEngage: boolean;
  /** Normalized [-1, 1] lateral gauge ratio (full scale = 10 cm). */
  lateralRatio: number;
  /** Normalized [-1, 1] yaw gauge ratio (full scale = 15 deg). */
  yawRatio: number;
  /** Normalized [0, 1] proximity progress (0 = far >= 2m, 1 = seated 0m). */
  proximityRatio: number;
  lateralLabel: string;
  yawLabel: string;
  distanceLabel: string;
  summaryText: string;
}>;

export type DockChargingMetrics = Readonly<{
  socPct: number | null;
  voltageV: number | null;
  currentA: number | null;
  etaMin: number | null;
  chargingConnected: boolean;
  motorSleeping: boolean;
}>;

export type DockSuspendedMission = Readonly<{
  taskId: string | null;
  name: string;
  completedPoints: number;
  totalPoints: number;
  resumePointIndex: number | null;
}>;

export type AutoDockPolicy = Readonly<{
  lowSocPct: number;
  lowVoltageV: number;
  resumeSocPct: number;
  autoResume: boolean;
  countdownS: number;
  snoozeS: number;
}>;

export const DEFAULT_AUTO_DOCK_POLICY: AutoDockPolicy = {
  lowSocPct: 20,
  lowVoltageV: 44.5,
  resumeSocPct: 85,
  autoResume: true,
  countdownS: 10,
  snoozeS: 300,
};

export type AutoDockStatus = Readonly<{
  stage: AutoDockStage;
  active: boolean;
  rawStage: string | null;
  remainingDistanceM: number | null;
  alignment: DockAlignmentError | null;
  charging: DockChargingMetrics;
  retryCount: number;
  maxRetries: number;
  autoResume: boolean;
  resumeSocPct: number;
  suspendedMission: DockSuspendedMission | null;
  reason: string | null;
  updatedAtMs: number;
}>;

export type DockEntryMode = 'front' | 'rear';

export type DockStationPose = Readonly<{
  mapName: string;
  x: number;
  y: number;
  z: number;
  approachYaw: number;
  preDockDistM: number;
  entryMode: DockEntryMode;
  dockId: string | null;
  updatedAtMs: number | null;
}>;

export type SaveDockStationInput = Readonly<{
  x: number;
  y: number;
  z?: number;
  approachYaw: number;
  preDockDistM?: number;
  entryMode?: DockEntryMode;
  dockId?: string | null;
  clientId?: string;
}>;

export type LingtuAutoDockHttpMethod = LingtuHttpMethod | 'PATCH';

export type LingtuAutoDockTransport = (
  method: LingtuAutoDockHttpMethod,
  url: string,
  jsonBody: string | null,
  timeoutMs: number,
  options?: LingtuTransportOptions,
) => Promise<LingtuHttpResponse>;

export type AutoDockActionAck = Readonly<{
  ok: boolean;
  supported: boolean;
  message: string;
  status: AutoDockStatus | null;
}>;

export type AutoDockStatusReadResult = Readonly<{
  ok: boolean;
  supported: boolean;
  status: AutoDockStatus | null;
  message?: string;
}>;

export type DockStationReadResult = Readonly<{
  ok: boolean;
  supported: boolean;
  station: DockStationPose | null;
  message?: string;
}>;

export type DockStationSaveAck = Readonly<{
  ok: boolean;
  supported: boolean;
  message: string;
  station: DockStationPose | null;
}>;

export type AutoDockPolicyAck = Readonly<{
  ok: boolean;
  supported: boolean;
  message: string;
  policy: AutoDockPolicy | null;
}>;

export type LowBatteryCountdownPhase =
  | 'idle'
  | 'counting'
  | 'triggered'
  | 'cancelled'
  | 'suppressed';

export type LowBatterySuppressReason =
  | 'disabled'
  | 'estop'
  | 'dock_busy'
  | 'charging'
  | 'no_dock'
  | 'manual_override'
  | 'snoozed'
  | 'healthy_battery';

export type LowBatteryCountdownState = Readonly<{
  phase: LowBatteryCountdownPhase;
  startedAtMs: number | null;
  deadlineAtMs: number | null;
  remainingMs: number;
  remainingSec: number;
  triggerSocPct: number | null;
  triggerVoltageV: number | null;
  triggerReason: 'soc' | 'voltage' | null;
  snoozedUntilMs: number | null;
  suppressedReason: LowBatterySuppressReason | null;
}>;

export type LowBatteryArbitrationInput = Readonly<{
  nowMs: number;
  socPct: number | null;
  voltageV?: number | null;
  dockStage: AutoDockStage;
  chargingConnected?: boolean;
  dockConfigured?: boolean;
  estopActive?: boolean;
  manualOverrideActive?: boolean;
  enabled?: boolean;
}>;

export type LowBatteryArbitrationConfig = Readonly<{
  lowSocPct?: number;
  lowVoltageV?: number;
  hysteresisSocPct?: number;
  hysteresisVoltageV?: number;
  countdownMs?: number;
  snoozeMs?: number;
  bypassSnoozeBelowSocPct?: number | null;
}>;

export type LowBatteryArbitrationResult = Readonly<{
  state: LowBatteryCountdownState;
  shouldStartAutoDock: boolean;
}>;

const RAD_TO_DEG = 180 / Math.PI;
const LATERAL_GAUGE_FULL_CM = 10;
const YAW_GAUGE_FULL_DEG = 15;
const PROXIMITY_FAR_M = 2.0;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseJson(raw: string): Record<string, unknown> | null {
  if (!raw || !raw.trim()) return null;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

function normalizeOrigin(origin: string): string | null {
  const trimmed = origin.trim();
  if (!trimmed) return null;
  return trimmed.replace(/\/+$/, '');
}

function isUnsupportedStatus(status: number): boolean {
  return status === 404 || status === 405 || status === 501;
}

function extractErrorDetail(data: Record<string, unknown> | null): string | null {
  if (!data) return null;
  const nested = asRecord(data.detail);
  return nonEmptyString(data.reason_code)
    ?? nonEmptyString(nested?.reason_code)
    ?? nonEmptyString(data.code)
    ?? nonEmptyString(nested?.code)
    ?? nonEmptyString(data.reason)
    ?? nonEmptyString(data.error)
    ?? nonEmptyString(nested?.error)
    ?? nonEmptyString(data.message)
    ?? nonEmptyString(nested?.message)
    ?? nonEmptyString(data.detail);
}

/**
 * Normalize backend `dock_controller` or gateway stage strings into the canonical
 * 5 active FSM states (`approaching`/`aligning`/`docking`/`charging`/`undocking`)
 * plus `idle` and `failed`.
 */
export function normalizeAutoDockStage(raw: unknown): AutoDockStage {
  const token = (nonEmptyString(raw) ?? '').toUpperCase().replace(/[\s/-]+/g, '_');
  if (!token) return 'idle';

  switch (token) {
    case 'IDLE':
    case 'NONE':
    case 'STANDBY':
    case 'INACTIVE':
    case 'COMPLETED':
    case 'CANCELLED':
    case 'CANCELED':
      return 'idle';

    case 'APPROACHING':
    case 'APPROACH':
    case 'NAV_TO_PRE_DOCK':
    case 'PRE_DOCK':
    case 'RETURNING':
    case 'RETURN_TO_DOCK':
    case 'NAVIGATING_TO_DOCK':
      return 'approaching';

    case 'ALIGNING':
    case 'ALIGN':
    case 'DOCK_SEARCH':
    case 'SEARCHING':
    case 'SERVO_ALIGN':
    case 'VISUAL_ALIGN':
    case 'BACK_OFF':
    case 'BACKOFF':
    case 'RETRYING':
      return 'aligning';

    case 'DOCKING':
    case 'FINAL_ENGAGE':
    case 'ENGAGING':
    case 'ENGAGE':
    case 'PUSH_IN':
    case 'SEATING':
      return 'docking';

    case 'CHARGING':
    case 'DOCKED':
    case 'CHARGED':
    case 'FULL':
    case 'ON_DOCK':
      return 'charging';

    case 'UNDOCKING':
    case 'UNDOCK':
    case 'UNDOCK_RESUME':
    case 'LEAVING_DOCK':
    case 'RESUMING':
      return 'undocking';

    case 'FAILED':
    case 'FAULT':
    case 'FAULT_HOLD':
    case 'HOLD':
    case 'ERROR':
    case 'ABORTED':
    case 'TIMEOUT':
      return 'failed';

    default:
      if (token.includes('UNDOCK')) return 'undocking';
      if (token.includes('CHARG')) return 'charging';
      if (token.includes('ENGAG') || token.includes('DOCKING')) return 'docking';
      if (token.includes('ALIGN') || token.includes('SEARCH') || token.includes('BACK_OFF')) return 'aligning';
      if (token.includes('APPROACH') || token.includes('PRE_DOCK') || token.includes('RETURN')) return 'approaching';
      if (token.includes('FAIL') || token.includes('FAULT') || token.includes('ERR')) return 'failed';
      return 'idle';
  }
}

export function isActiveAutoDockStage(stage: AutoDockStage): stage is AutoDockActiveStage {
  return stage !== 'idle' && stage !== 'failed';
}

export function formatAutoDockStageBadge(stage: AutoDockStage): AutoDockStageBadge {
  switch (stage) {
    case 'charging':
      return { label: AUTO_DOCK_STAGE_LABELS.charging, tone: 'ok' };
    case 'approaching':
    case 'aligning':
    case 'docking':
    case 'undocking':
      return { label: AUTO_DOCK_STAGE_LABELS[stage], tone: 'warn' };
    case 'failed':
      return { label: AUTO_DOCK_STAGE_LABELS.failed, tone: 'error' };
    case 'idle':
    default:
      return { label: AUTO_DOCK_STAGE_LABELS.idle, tone: 'idle' };
  }
}

/** Map raw dock failure/error tokens to concise 2–6 char user-facing copy. */
export function formatAutoDockErrorReason(
  raw: string | null | undefined,
  httpStatus?: number,
): string {
  const text = (raw ?? '').trim().toLowerCase();
  if (text.includes('estop')) return '请先解除急停';
  if (httpStatus === 403 || text.includes('lease') || text.includes('authority')) return '控权被占用';
  if (text.includes('no_dock') || text.includes('not_configured') || text.includes('missing_dock')) return '未设充电桩';
  if (text.includes('target_lost') || text.includes('no_target') || text.includes('tag_lost') || text.includes('search_failed')) {
    return '未找到桩位';
  }
  if (text.includes('no_contact') || text.includes('no_current') || text.includes('engage')) return '未接通充电';
  if (text.includes('timeout')) return '对准超时';
  if (text.includes('retry') || text.includes('max_retries')) return '多次对准失败';
  if (text.includes('blocked') || text.includes('obstacle') || text.includes('unreachable')) return '桩前有障碍';
  if (text.includes('localization') || text.includes('reloc')) return '定位未就绪';
  if (httpStatus === 409 || text.includes('conflict') || text.includes('busy')) return '当前状态冲突';
  return '回充异常';
}

function formatCompactCm(absCm: number): string {
  const rounded = Math.round(absCm * 10) / 10;
  if (Math.abs(rounded - Math.round(rounded)) < 0.05) {
    return String(Math.round(rounded));
  }
  return rounded.toFixed(1);
}

/** Format lateral offset into concise directional copy (e.g. `左偏 2cm`, `右偏 0.8cm`, `居中`). */
export function formatLateralErrorLabel(lateralErrCm: number): string {
  if (!Number.isFinite(lateralErrCm)) return '居中';
  const abs = Math.abs(lateralErrCm);
  if (abs < 0.5) return '居中';
  const dir = lateralErrCm < 0 ? '左偏' : '右偏';
  return `${dir} ${formatCompactCm(abs)}cm`;
}

/** Format yaw angle error into signed compact label (e.g. `-0.4°`, `+1.2°`, `0.0°`). */
export function formatYawErrorLabel(yawErrDeg: number): string {
  if (!Number.isFinite(yawErrDeg) || Math.abs(yawErrDeg) < 0.05) return '0.0°';
  const sign = yawErrDeg > 0 ? '+' : '';
  return `${sign}${yawErrDeg.toFixed(1)}°`;
}

/** Format dock distance into compact label (e.g. `距 0.45m`). */
export function formatDockDistanceLabel(distanceM: number): string {
  const safe = Number.isFinite(distanceM) ? Math.max(0, distanceM) : 0;
  return `距 ${safe.toFixed(2)}m`;
}

/** Combine lateral error & distance into concise HUD readout (e.g. `左偏 2cm · 距 0.45m`). */
export function formatDockAlignmentSummary(alignment: DockAlignmentError): string {
  return `${formatLateralErrorLabel(alignment.lateralErrCm)} · ${formatDockDistanceLabel(alignment.distanceM)}`;
}

/** Evaluate 3-axis alignment error against docking tolerance and compute normalized gauge ratios. */
export function evaluateDockAlignment(
  alignment: DockAlignmentError,
  tolerance: DockAlignmentTolerance = DEFAULT_DOCK_ALIGNMENT_TOLERANCE,
): DockAlignmentEvaluation {
  const lateralOk = Number.isFinite(alignment.lateralErrCm)
    && Math.abs(alignment.lateralErrCm) <= tolerance.lateralCm;
  const yawOk = Number.isFinite(alignment.yawErrDeg)
    && Math.abs(alignment.yawErrDeg) <= tolerance.yawDeg;
  const distanceReady = Number.isFinite(alignment.distanceM)
    && alignment.distanceM >= 0
    && alignment.distanceM <= tolerance.engageDistM + 0.15;
  const readyToEngage = alignment.targetLocked && lateralOk && yawOk;

  const lateralRatio = clamp(alignment.lateralErrCm / LATERAL_GAUGE_FULL_CM, -1, 1);
  const yawRatio = clamp(alignment.yawErrDeg / YAW_GAUGE_FULL_DEG, -1, 1);
  const proximityRatio = clamp(1 - Math.max(0, alignment.distanceM) / PROXIMITY_FAR_M, 0, 1);

  return {
    lateralOk,
    yawOk,
    distanceReady,
    readyToEngage,
    lateralRatio,
    yawRatio,
    proximityRatio,
    lateralLabel: formatLateralErrorLabel(alignment.lateralErrCm),
    yawLabel: formatYawErrorLabel(alignment.yawErrDeg),
    distanceLabel: formatDockDistanceLabel(alignment.distanceM),
    summaryText: formatDockAlignmentSummary(alignment),
  };
}

function parseTargetBboxNorm(raw: unknown): DockTargetBboxNorm | null {
  if (Array.isArray(raw) && raw.length >= 4) {
    const x = finiteNumber(raw[0]);
    const y = finiteNumber(raw[1]);
    const w = finiteNumber(raw[2]);
    const h = finiteNumber(raw[3]);
    if (x !== null && y !== null && w !== null && h !== null && w > 0 && h > 0) {
      return {
        x: clamp(x, 0, 1),
        y: clamp(y, 0, 1),
        width: clamp(w, 0.02, 1),
        height: clamp(h, 0.02, 1),
      };
    }
    return null;
  }
  const obj = asRecord(raw);
  if (!obj) return null;
  const x = finiteNumber(obj.x) ?? finiteNumber(obj.left);
  const y = finiteNumber(obj.y) ?? finiteNumber(obj.top);
  const w = finiteNumber(obj.width) ?? finiteNumber(obj.w);
  const h = finiteNumber(obj.height) ?? finiteNumber(obj.h);
  if (x === null || y === null || w === null || h === null || w <= 0 || h <= 0) return null;
  return {
    x: clamp(x, 0, 1),
    y: clamp(y, 0, 1),
    width: clamp(w, 0.02, 1),
    height: clamp(h, 0.02, 1),
  };
}

export function parseDockAlignmentError(
  payload: unknown,
  tolerance: DockAlignmentTolerance = DEFAULT_DOCK_ALIGNMENT_TOLERANCE,
): DockAlignmentError | null {
  const root = asRecord(payload);
  if (!root) return null;
  const obj = asRecord(root.alignment) ?? root;

  const lateralCmRaw = finiteNumber(obj.lateral_err_cm)
    ?? finiteNumber(obj.lateralErrCm)
    ?? finiteNumber(obj.ey_cm);
  const lateralMRaw = finiteNumber(obj.lateral_err_m)
    ?? finiteNumber(obj.ey_m)
    ?? finiteNumber(obj.y_err_m);
  const lateralErrCm = lateralCmRaw ?? (lateralMRaw !== null ? lateralMRaw * 100 : null);

  const yawDegRaw = finiteNumber(obj.yaw_err_deg)
    ?? finiteNumber(obj.yawErrDeg)
    ?? finiteNumber(obj.e_theta_deg);
  const yawRadRaw = finiteNumber(obj.yaw_err_rad)
    ?? finiteNumber(obj.e_theta_rad);
  const yawErrDeg = yawDegRaw ?? (yawRadRaw !== null ? yawRadRaw * RAD_TO_DEG : null);

  const distanceM = finiteNumber(obj.dist_m)
    ?? finiteNumber(obj.distance_m)
    ?? finiteNumber(obj.distanceM)
    ?? finiteNumber(obj.ex_m);

  if (lateralErrCm === null && yawErrDeg === null && distanceM === null) {
    return null;
  }

  const safeLateral = Math.round((lateralErrCm ?? 0) * 100) / 100;
  const safeYaw = Math.round((yawErrDeg ?? 0) * 100) / 100;
  const safeDist = Math.max(0, Math.round((distanceM ?? 0) * 1000) / 1000);
  const targetBboxNorm = parseTargetBboxNorm(obj.target_bbox_norm ?? obj.targetBboxNorm ?? obj.bbox_norm);
  const targetLocked = typeof obj.target_locked === 'boolean'
    ? obj.target_locked
    : typeof obj.locked === 'boolean'
      ? obj.locked
      : typeof obj.marker_locked === 'boolean'
        ? obj.marker_locked
        : targetBboxNorm !== null || (lateralErrCm !== null && distanceM !== null);

  const withinTolerance = typeof obj.within_tolerance === 'boolean'
    ? obj.within_tolerance
    : targetLocked
      && Math.abs(safeLateral) <= tolerance.lateralCm
      && Math.abs(safeYaw) <= tolerance.yawDeg;

  return {
    lateralErrCm: safeLateral,
    yawErrDeg: safeYaw,
    distanceM: safeDist,
    targetLocked,
    targetBboxNorm,
    withinTolerance,
  };
}

function parseSuspendedMission(raw: unknown): DockSuspendedMission | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const name = nonEmptyString(obj.name)
    ?? nonEmptyString(obj.route_name)
    ?? nonEmptyString(obj.label);
  const taskId = nonEmptyString(obj.task_id) ?? nonEmptyString(obj.taskId);
  const totalPoints = Math.max(0, Math.round(
    finiteNumber(obj.total_points)
    ?? finiteNumber(obj.waypoint_count)
    ?? finiteNumber(obj.totalPoints)
    ?? 0,
  ));
  if (!name && !taskId && totalPoints === 0) return null;
  const completedPoints = Math.max(0, Math.round(
    finiteNumber(obj.completed_points)
    ?? finiteNumber(obj.completed_waypoints)
    ?? finiteNumber(obj.completedPoints)
    ?? finiteNumber(obj.current_index)
    ?? 0,
  ));
  const resumeIdx = finiteNumber(obj.resume_point_index) ?? finiteNumber(obj.next_index);
  return {
    taskId,
    name: name ?? '巡检任务',
    completedPoints: totalPoints > 0 ? Math.min(completedPoints, totalPoints) : completedPoints,
    totalPoints,
    resumePointIndex: resumeIdx !== null ? Math.max(0, Math.round(resumeIdx)) : null,
  };
}

export function parseAutoDockStatus(payload: unknown): AutoDockStatus | null {
  const root = asRecord(payload);
  if (!root) return null;
  const obj = asRecord(root.dock) ?? asRecord(root.status) ?? asRecord(root.data) ?? root;

  const rawStage = nonEmptyString(obj.stage)
    ?? nonEmptyString(obj.state)
    ?? nonEmptyString(obj.fsm_state)
    ?? nonEmptyString(obj.dock_state);

  const hasDockSignal = rawStage !== null
    || 'lateral_err_cm' in obj
    || 'charging_soc' in obj
    || 'charge_current_a' in obj
    || 'alignment' in obj;
  if (!hasDockSignal) return null;

  const stage = normalizeAutoDockStage(rawStage);
  const alignment = parseDockAlignmentError(obj);

  const chargingRec = asRecord(obj.charging);
  const socRaw = finiteNumber(obj.charging_soc)
    ?? finiteNumber(obj.soc_pct)
    ?? finiteNumber(chargingRec?.soc_pct)
    ?? finiteNumber(chargingRec?.socPct);
  const voltageRaw = finiteNumber(obj.voltage_v)
    ?? finiteNumber(obj.battery_voltage_v)
    ?? finiteNumber(chargingRec?.voltage_v)
    ?? finiteNumber(chargingRec?.voltageV);
  const currentRaw = finiteNumber(obj.charge_current_a)
    ?? finiteNumber(obj.current_a)
    ?? finiteNumber(chargingRec?.current_a)
    ?? finiteNumber(chargingRec?.currentA);
  const etaRaw = finiteNumber(obj.eta_min)
    ?? finiteNumber(obj.eta_minutes)
    ?? finiteNumber(chargingRec?.eta_min)
    ?? finiteNumber(chargingRec?.etaMin);
  const chargingConnected = typeof obj.charging_connected === 'boolean'
    ? obj.charging_connected
    : typeof chargingRec?.connected === 'boolean'
      ? chargingRec.connected
      : stage === 'charging' || (currentRaw !== null && currentRaw > 0.5);
  const motorSleeping = typeof obj.motor_sleeping === 'boolean'
    ? obj.motor_sleeping
    : typeof chargingRec?.motor_sleeping === 'boolean'
      ? chargingRec.motor_sleeping
      : stage === 'charging';

  const remainingDistanceM = finiteNumber(obj.remaining_distance_m)
    ?? finiteNumber(obj.remainingDistanceM)
    ?? (stage === 'approaching' ? alignment?.distanceM ?? null : null);

  const retryCount = Math.max(0, Math.round(finiteNumber(obj.retry_count) ?? finiteNumber(obj.retryCount) ?? 0));
  const maxRetries = Math.max(1, Math.round(finiteNumber(obj.max_retries) ?? finiteNumber(obj.maxRetries) ?? 3));
  const autoResume = typeof obj.auto_resume === 'boolean'
    ? obj.auto_resume
    : typeof obj.autoResume === 'boolean'
      ? obj.autoResume
      : DEFAULT_AUTO_DOCK_POLICY.autoResume;
  const resumeSocPct = clamp(
    Math.round(
      finiteNumber(obj.resume_soc_pct)
      ?? finiteNumber(obj.resumeSocPct)
      ?? DEFAULT_AUTO_DOCK_POLICY.resumeSocPct,
    ),
    50,
    100,
  );
  const suspendedMission = parseSuspendedMission(obj.suspended_mission ?? obj.suspendedMission);

  const rawReason = nonEmptyString(obj.reason_code) ?? nonEmptyString(obj.reason) ?? nonEmptyString(obj.error);
  const reason = stage === 'failed'
    ? formatAutoDockErrorReason(rawReason)
    : rawReason ? formatAutoDockErrorReason(rawReason) : null;

  const updatedAtMs = Math.max(
    0,
    Math.round(finiteNumber(obj.updated_at_ms) ?? finiteNumber(obj.ts_ms) ?? finiteNumber(root.ts_ms) ?? 0),
  );

  return {
    stage,
    active: isActiveAutoDockStage(stage),
    rawStage,
    remainingDistanceM: remainingDistanceM !== null ? Math.max(0, remainingDistanceM) : null,
    alignment,
    charging: {
      socPct: socRaw !== null ? clamp(Math.round(socRaw), 0, 100) : null,
      voltageV: voltageRaw !== null ? Math.round(voltageRaw * 10) / 10 : null,
      currentA: currentRaw !== null ? Math.round(currentRaw * 10) / 10 : null,
      etaMin: etaRaw !== null ? Math.max(0, Math.round(etaRaw)) : null,
      chargingConnected,
      motorSleeping,
    },
    retryCount,
    maxRetries,
    autoResume,
    resumeSocPct,
    suspendedMission,
    reason,
    updatedAtMs,
  };
}

/** Parse SSE `dock.state` / `dock.status` event payloads into `AutoDockStatus`. */
export function parseAutoDockSseEvent(eventType: string, payload: unknown): AutoDockStatus | null {
  const kind = eventType.trim().toLowerCase();
  if (kind !== 'dock.state' && kind !== 'dock.status' && kind !== 'dock') {
    return null;
  }
  return parseAutoDockStatus(payload);
}

export function parseDockStationPose(
  payload: unknown,
  fallbackMapName = '',
): DockStationPose | null {
  const root = asRecord(payload);
  if (!root) return null;
  if (root.dock === null || root.station === null || root.configured === false) return null;
  const obj = asRecord(root.dock) ?? asRecord(root.station) ?? root;
  const pose = asRecord(obj.pose);

  const x = finiteNumber(obj.x) ?? finiteNumber(pose?.x);
  const y = finiteNumber(obj.y) ?? finiteNumber(pose?.y);
  if (x === null || y === null) return null;

  const z = finiteNumber(obj.z) ?? finiteNumber(pose?.z) ?? 0;
  const approachYaw = finiteNumber(obj.approach_yaw)
    ?? finiteNumber(obj.approachYaw)
    ?? finiteNumber(obj.yaw)
    ?? finiteNumber(pose?.yaw)
    ?? 0;
  const preDockDistM = clamp(
    finiteNumber(obj.pre_dock_dist_m) ?? finiteNumber(obj.preDockDistM) ?? 1.5,
    0.4,
    5.0,
  );
  const rawMode = (nonEmptyString(obj.entry_mode) ?? nonEmptyString(obj.entryMode) ?? 'front').toLowerCase();
  const entryMode: DockEntryMode = rawMode === 'rear' ? 'rear' : 'front';
  const mapName = nonEmptyString(obj.map_name)
    ?? nonEmptyString(obj.mapName)
    ?? nonEmptyString(root.map_name)
    ?? fallbackMapName.trim();

  return {
    mapName,
    x,
    y,
    z,
    approachYaw,
    preDockDistM,
    entryMode,
    dockId: nonEmptyString(obj.dock_id) ?? nonEmptyString(obj.dockId) ?? nonEmptyString(obj.id),
    updatedAtMs: finiteNumber(obj.updated_at_ms) ?? finiteNumber(obj.updatedAtMs),
  };
}

export function parseAutoDockPolicy(payload: unknown): AutoDockPolicy | null {
  const root = asRecord(payload);
  if (!root) return null;
  const obj = asRecord(root.policy) ?? root;
  const hasAny = 'low_soc_pct' in obj
    || 'lowSocPct' in obj
    || 'resume_soc_pct' in obj
    || 'resumeSocPct' in obj
    || 'auto_resume' in obj
    || 'autoResume' in obj
    || 'low_voltage_v' in obj;
  if (!hasAny) return null;

  const lowSocPct = clamp(
    Math.round(finiteNumber(obj.low_soc_pct) ?? finiteNumber(obj.lowSocPct) ?? DEFAULT_AUTO_DOCK_POLICY.lowSocPct),
    5,
    50,
  );
  const lowVoltageV = clamp(
    finiteNumber(obj.low_voltage_v) ?? finiteNumber(obj.lowVoltageV) ?? DEFAULT_AUTO_DOCK_POLICY.lowVoltageV,
    36,
    56,
  );
  const resumeSocPct = clamp(
    Math.round(finiteNumber(obj.resume_soc_pct) ?? finiteNumber(obj.resumeSocPct) ?? DEFAULT_AUTO_DOCK_POLICY.resumeSocPct),
    50,
    100,
  );
  const autoResume = typeof obj.auto_resume === 'boolean'
    ? obj.auto_resume
    : typeof obj.autoResume === 'boolean'
      ? obj.autoResume
      : DEFAULT_AUTO_DOCK_POLICY.autoResume;
  const countdownS = clamp(
    Math.round(finiteNumber(obj.countdown_s) ?? finiteNumber(obj.countdownS) ?? DEFAULT_AUTO_DOCK_POLICY.countdownS),
    3,
    60,
  );
  const snoozeS = clamp(
    Math.round(finiteNumber(obj.snooze_s) ?? finiteNumber(obj.snoozeS) ?? DEFAULT_AUTO_DOCK_POLICY.snoozeS),
    30,
    3600,
  );

  return {
    lowSocPct,
    lowVoltageV: Math.round(lowVoltageV * 10) / 10,
    resumeSocPct,
    autoResume,
    countdownS,
    snoozeS,
  };
}

// --- Pure Low-Battery 10s Countdown Trigger Arbitrator ---

export function createInitialLowBatteryCountdownState(): LowBatteryCountdownState {
  return {
    phase: 'idle',
    startedAtMs: null,
    deadlineAtMs: null,
    remainingMs: 0,
    remainingSec: 0,
    triggerSocPct: null,
    triggerVoltageV: null,
    triggerReason: null,
    snoozedUntilMs: null,
    suppressedReason: null,
  };
}

/**
 * Pure arbitration function for the 10-second low-battery auto-return countdown.
 * Handles hysteresis, E-Stop / manual-override / dock-busy / no-dock suppression,
 * operator snooze window, and single-shot firing when countdown hits 0.
 */
export function evaluateLowBatteryReturnCountdown(
  prev: LowBatteryCountdownState,
  input: LowBatteryArbitrationInput,
  config: LowBatteryArbitrationConfig = {},
): LowBatteryArbitrationResult {
  const lowSocPct = config.lowSocPct ?? DEFAULT_AUTO_DOCK_POLICY.lowSocPct;
  const lowVoltageV = config.lowVoltageV ?? DEFAULT_AUTO_DOCK_POLICY.lowVoltageV;
  const hysteresisSocPct = Math.max(0, config.hysteresisSocPct ?? 3);
  const hysteresisVoltageV = Math.max(0, config.hysteresisVoltageV ?? 1.0);
  const countdownMs = Math.max(0, config.countdownMs ?? DEFAULT_AUTO_DOCK_POLICY.countdownS * 1000);
  const bypassSnoozeBelowSocPct = config.bypassSnoozeBelowSocPct ?? null;

  const nowMs = Number.isFinite(input.nowMs) ? input.nowMs : 0;
  const soc = finiteNumber(input.socPct);
  const voltage = finiteNumber(input.voltageV);
  const validVoltage = voltage !== null && voltage > 0 ? voltage : null;

  const suppress = (reason: LowBatterySuppressReason, preserveSnooze = true): LowBatteryArbitrationResult => ({
    state: {
      phase: reason === 'healthy_battery' ? 'idle' : 'suppressed',
      startedAtMs: null,
      deadlineAtMs: null,
      remainingMs: 0,
      remainingSec: 0,
      triggerSocPct: null,
      triggerVoltageV: null,
      triggerReason: null,
      snoozedUntilMs: preserveSnooze ? prev.snoozedUntilMs : null,
      suppressedReason: reason === 'healthy_battery' ? null : reason,
    },
    shouldStartAutoDock: false,
  });

  if (input.enabled === false) return suppress('disabled');
  if (input.estopActive) return suppress('estop');
  if (input.chargingConnected) return suppress('charging', false);
  if (input.dockStage !== 'idle') return suppress('dock_busy', false);
  if (input.dockConfigured === false) return suppress('no_dock');
  if (input.manualOverrideActive) return suppress('manual_override');

  const isLowSoc = soc !== null && soc <= lowSocPct;
  const isLowVoltage = validVoltage !== null && validVoltage < lowVoltageV;
  const isLow = isLowSoc || isLowVoltage;
  const triggerReason: 'soc' | 'voltage' | null = isLowSoc ? 'soc' : isLowVoltage ? 'voltage' : null;

  const socRecovered = soc === null || soc >= lowSocPct + hysteresisSocPct;
  const voltageRecovered = validVoltage === null || validVoltage >= lowVoltageV + hysteresisVoltageV;
  const isRecovered = (soc !== null || validVoltage !== null)
    ? (socRecovered && voltageRecovered)
    : true;

  const inSnooze = prev.snoozedUntilMs !== null && nowMs < prev.snoozedUntilMs;
  const bypassSnooze = bypassSnoozeBelowSocPct !== null
    && soc !== null
    && soc <= bypassSnoozeBelowSocPct;

  if (inSnooze && !bypassSnooze) {
    return {
      state: {
        phase: 'cancelled',
        startedAtMs: null,
        deadlineAtMs: null,
        remainingMs: 0,
        remainingSec: 0,
        triggerSocPct: null,
        triggerVoltageV: null,
        triggerReason: null,
        snoozedUntilMs: prev.snoozedUntilMs,
        suppressedReason: 'snoozed',
      },
      shouldStartAutoDock: false,
    };
  }

  // Already fired once while waiting for dock controller to leave idle: keep latched until recovered or dock starts.
  if (prev.phase === 'triggered') {
    if (isRecovered) {
      return suppress('healthy_battery', false);
    }
    return {
      state: {
        ...prev,
        remainingMs: 0,
        remainingSec: 0,
        triggerSocPct: soc,
        triggerVoltageV: validVoltage,
      },
      shouldStartAutoDock: false,
    };
  }

  // Active countdown: honor hysteresis so slight ±1-2% voltage/SOC bounce does not reset timer.
  if (prev.phase === 'counting') {
    if (isRecovered) {
      return suppress('healthy_battery', false);
    }
    const deadline = prev.deadlineAtMs ?? (nowMs + countdownMs);
    const remainingMs = clamp(deadline - nowMs, 0, countdownMs);
    if (remainingMs <= 0) {
      return {
        state: {
          phase: 'triggered',
          startedAtMs: prev.startedAtMs,
          deadlineAtMs: deadline,
          remainingMs: 0,
          remainingSec: 0,
          triggerSocPct: soc,
          triggerVoltageV: validVoltage,
          triggerReason: triggerReason ?? prev.triggerReason,
          snoozedUntilMs: null,
          suppressedReason: null,
        },
        shouldStartAutoDock: true,
      };
    }
    return {
      state: {
        phase: 'counting',
        startedAtMs: prev.startedAtMs,
        deadlineAtMs: deadline,
        remainingMs,
        remainingSec: Math.ceil(remainingMs / 1000),
        triggerSocPct: soc,
        triggerVoltageV: validVoltage,
        triggerReason: triggerReason ?? prev.triggerReason,
        snoozedUntilMs: null,
        suppressedReason: null,
      },
      shouldStartAutoDock: false,
    };
  }

  // Idle / suppressed / snooze-expired: only start countdown when strictly at or below threshold.
  if (!isLow) {
    return suppress('healthy_battery', false);
  }

  if (countdownMs <= 0) {
    return {
      state: {
        phase: 'triggered',
        startedAtMs: nowMs,
        deadlineAtMs: nowMs,
        remainingMs: 0,
        remainingSec: 0,
        triggerSocPct: soc,
        triggerVoltageV: validVoltage,
        triggerReason,
        snoozedUntilMs: null,
        suppressedReason: null,
      },
      shouldStartAutoDock: true,
    };
  }

  return {
    state: {
      phase: 'counting',
      startedAtMs: nowMs,
      deadlineAtMs: nowMs + countdownMs,
      remainingMs: countdownMs,
      remainingSec: Math.ceil(countdownMs / 1000),
      triggerSocPct: soc,
      triggerVoltageV: validVoltage,
      triggerReason,
      snoozedUntilMs: null,
      suppressedReason: null,
    },
    shouldStartAutoDock: false,
  };
}

/** Operator cancels/snoozes the low-battery countdown bar. */
export function cancelLowBatteryReturnCountdown(
  _prev: LowBatteryCountdownState,
  nowMs: number,
  snoozeMs = DEFAULT_AUTO_DOCK_POLICY.snoozeS * 1000,
): LowBatteryCountdownState {
  const safeNow = Number.isFinite(nowMs) ? nowMs : 0;
  const safeSnooze = Math.max(0, Number.isFinite(snoozeMs) ? snoozeMs : 0);
  return {
    phase: 'cancelled',
    startedAtMs: null,
    deadlineAtMs: null,
    remainingMs: 0,
    remainingSec: 0,
    triggerSocPct: null,
    triggerVoltageV: null,
    triggerReason: null,
    snoozedUntilMs: safeNow + safeSnooze,
    suppressedReason: 'snoozed',
  };
}

/** Operator confirms immediate auto-return before the 10s countdown expires. */
export function triggerLowBatteryReturnImmediately(
  prev: LowBatteryCountdownState,
  nowMs: number,
): LowBatteryArbitrationResult {
  const safeNow = Number.isFinite(nowMs) ? nowMs : 0;
  return {
    state: {
      ...prev,
      phase: 'triggered',
      startedAtMs: prev.startedAtMs ?? safeNow,
      deadlineAtMs: safeNow,
      remainingMs: 0,
      remainingSec: 0,
      snoozedUntilMs: null,
      suppressedReason: null,
    },
    shouldStartAutoDock: true,
  };
}

// --- Gateway Transport & API Wrappers (404/405/501 -> supported: false) ---

export function createAutoDockFetchTransport(
  fetchImpl: typeof fetch = fetch,
  maxResponseBytes = MAX_AUTO_DOCK_RESPONSE_BYTES,
  clientId = DEFAULT_AUTO_DOCK_CLIENT_ID,
): LingtuAutoDockTransport {
  const resolvedClientId = clientId.trim() || DEFAULT_AUTO_DOCK_CLIENT_ID;
  return async (method, url, jsonBody, timeoutMs, options) => {
    const controller = new AbortController();
    const externalSignal = options?.signal;
    if (externalSignal?.aborted) {
      controller.abort();
      throw new Error('lan_request_cancelled');
    }
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'X-Client-Id': resolvedClientId,
      };
      if (jsonBody !== null) headers['Content-Type'] = 'application/json';
      const response = await fetchImpl(url, {
        method,
        headers,
        body: jsonBody ?? undefined,
        signal: controller.signal,
      });
      const body = await response.text();
      if (body.length > maxResponseBytes) {
        throw new Error('lan_response_too_large');
      }
      return { status: response.status, body };
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  };
}

export async function readDockStation(
  origin: string,
  mapName: string,
  transport: LingtuControlTransport = createAutoDockFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<DockStationReadResult> {
  const cleanOrigin = normalizeOrigin(origin);
  const cleanMap = mapName.trim();
  if (!cleanOrigin || !cleanMap) {
    return { ok: false, supported: true, station: null, message: '请先选图' };
  }
  try {
    const res = await transport(
      'GET',
      `${cleanOrigin}/api/v1/maps/${encodeURIComponent(cleanMap)}/dock`,
      null,
      3_000,
      options,
    );
    const data = parseJson(res.body);
    if (isUnsupportedStatus(res.status)) {
      const code = (extractErrorDetail(data) ?? '').toLowerCase();
      if (
        res.status === 404
        && (data?.configured === false || code.includes('not_configured') || code.includes('no_dock'))
      ) {
        return { ok: true, supported: true, station: null };
      }
      return { ok: false, supported: false, station: null, message: '不支持回充' };
    }
    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false,
        supported: true,
        station: null,
        message: formatAutoDockErrorReason(extractErrorDetail(data), res.status),
      };
    }
    return {
      ok: true,
      supported: true,
      station: parseDockStationPose(data, cleanMap),
    };
  } catch {
    return { ok: false, supported: true, station: null, message: '读取桩位失败' };
  }
}

export async function saveDockStation(
  origin: string,
  mapName: string,
  input: SaveDockStationInput,
  transport: LingtuControlTransport = createAutoDockFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<DockStationSaveAck> {
  const cleanOrigin = normalizeOrigin(origin);
  const cleanMap = mapName.trim();
  if (!cleanOrigin || !cleanMap) {
    return { ok: false, supported: true, message: '请先选图', station: null };
  }
  if (!Number.isFinite(input.x) || !Number.isFinite(input.y) || !Number.isFinite(input.approachYaw)) {
    return { ok: false, supported: true, message: '桩位坐标无效', station: null };
  }
  const z = finiteNumber(input.z) ?? 0;
  const preDockDistM = clamp(finiteNumber(input.preDockDistM) ?? 1.5, 0.4, 5.0);
  const entryMode: DockEntryMode = input.entryMode === 'rear' ? 'rear' : 'front';
  const clientId = input.clientId?.trim() || DEFAULT_AUTO_DOCK_CLIENT_ID;

  try {
    const res = await transport(
      'PUT',
      `${cleanOrigin}/api/v1/maps/${encodeURIComponent(cleanMap)}/dock`,
      JSON.stringify({
        x: input.x,
        y: input.y,
        z,
        approach_yaw: input.approachYaw,
        pre_dock_dist_m: preDockDistM,
        entry_mode: entryMode,
        ...(input.dockId ? { dock_id: input.dockId } : {}),
        client_id: clientId,
      }),
      4_500,
      options,
    );
    if (isUnsupportedStatus(res.status)) {
      return { ok: false, supported: false, message: '不支持回充', station: null };
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      const parsed = parseDockStationPose(data, cleanMap) ?? {
        mapName: cleanMap,
        x: input.x,
        y: input.y,
        z,
        approachYaw: input.approachYaw,
        preDockDistM,
        entryMode,
        dockId: input.dockId ?? null,
        updatedAtMs: null,
      };
      return { ok: true, supported: true, message: '已设充电桩', station: parsed };
    }
    return {
      ok: false,
      supported: true,
      message: formatAutoDockErrorReason(extractErrorDetail(data), res.status),
      station: null,
    };
  } catch {
    return { ok: false, supported: true, message: '保存桩位失败', station: null };
  }
}

export async function deleteDockStation(
  origin: string,
  mapName: string,
  transport: LingtuControlTransport = createAutoDockFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<AutoDockActionAck> {
  const cleanOrigin = normalizeOrigin(origin);
  const cleanMap = mapName.trim();
  if (!cleanOrigin || !cleanMap) {
    return { ok: false, supported: true, message: '请先选图', status: null };
  }
  try {
    const res = await transport(
      'DELETE',
      `${cleanOrigin}/api/v1/maps/${encodeURIComponent(cleanMap)}/dock`,
      null,
      3_500,
      options,
    );
    if (isUnsupportedStatus(res.status)) {
      return { ok: false, supported: false, message: '不支持回充', status: null };
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, supported: true, message: '已清除桩位', status: null };
    }
    return {
      ok: false,
      supported: true,
      message: formatAutoDockErrorReason(extractErrorDetail(data), res.status),
      status: null,
    };
  } catch {
    return { ok: false, supported: true, message: '清除桩位失败', status: null };
  }
}

export async function readAutoDockStatus(
  origin: string,
  transport: LingtuControlTransport = createAutoDockFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<AutoDockStatusReadResult> {
  const cleanOrigin = normalizeOrigin(origin);
  if (!cleanOrigin) {
    return { ok: false, supported: true, status: null, message: '设备未连接' };
  }
  try {
    const res = await transport('GET', `${cleanOrigin}/api/v1/dock/status`, null, 2_500, options);
    if (isUnsupportedStatus(res.status)) {
      return { ok: false, supported: false, status: null, message: '不支持回充' };
    }
    const data = parseJson(res.body);
    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false,
        supported: true,
        status: null,
        message: formatAutoDockErrorReason(extractErrorDetail(data), res.status),
      };
    }
    return {
      ok: true,
      supported: true,
      status: parseAutoDockStatus(data),
    };
  } catch {
    return { ok: false, supported: true, status: null, message: '状态读取失败' };
  }
}

export type StartAutoDockOptions = Readonly<{
  reason?: 'low_battery' | 'manual_return' | string;
  mapName?: string | null;
  autoResume?: boolean;
  resumeSocPct?: number;
  suspendMission?: boolean;
  clientId?: string;
  signal?: AbortSignal;
}>;

export async function startAutoDock(
  origin: string,
  options: StartAutoDockOptions = {},
  transport: LingtuControlTransport = createAutoDockFetchTransport(),
): Promise<AutoDockActionAck> {
  const cleanOrigin = normalizeOrigin(origin);
  if (!cleanOrigin) {
    return { ok: false, supported: true, message: '设备未连接', status: null };
  }
  const clientId = options.clientId?.trim() || DEFAULT_AUTO_DOCK_CLIENT_ID;
  const body: Record<string, unknown> = {
    reason: options.reason ?? 'manual_return',
    client_id: clientId,
    request_id: `dock_return_${Date.now().toString(36)}`,
  };
  if (options.mapName?.trim()) body.map_name = options.mapName.trim();
  if (typeof options.autoResume === 'boolean') body.auto_resume = options.autoResume;
  if (typeof options.resumeSocPct === 'number' && Number.isFinite(options.resumeSocPct)) {
    body.resume_soc_pct = clamp(Math.round(options.resumeSocPct), 50, 100);
  }
  if (typeof options.suspendMission === 'boolean') body.suspend_mission = options.suspendMission;

  try {
    const res = await transport(
      'POST',
      `${cleanOrigin}/api/v1/dock/return`,
      JSON.stringify(body),
      5_000,
      options.signal ? { signal: options.signal } : undefined,
    );
    if (isUnsupportedStatus(res.status)) {
      return { ok: false, supported: false, message: '不支持回充', status: null };
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      return {
        ok: true,
        supported: true,
        message: '已开始返航',
        status: parseAutoDockStatus(data),
      };
    }
    return {
      ok: false,
      supported: true,
      message: formatAutoDockErrorReason(extractErrorDetail(data), res.status),
      status: parseAutoDockStatus(data),
    };
  } catch {
    return { ok: false, supported: true, message: '返航启动失败', status: null };
  }
}

export async function retryAutoDock(
  origin: string,
  options: Readonly<{ reason?: string; clientId?: string; signal?: AbortSignal }> = {},
  transport: LingtuControlTransport = createAutoDockFetchTransport(),
): Promise<AutoDockActionAck> {
  const cleanOrigin = normalizeOrigin(origin);
  if (!cleanOrigin) {
    return { ok: false, supported: true, message: '设备未连接', status: null };
  }
  const clientId = options.clientId?.trim() || DEFAULT_AUTO_DOCK_CLIENT_ID;
  try {
    const res = await transport(
      'POST',
      `${cleanOrigin}/api/v1/dock/retry`,
      JSON.stringify({
        reason: options.reason ?? 'operator_retry',
        client_id: clientId,
        request_id: `dock_retry_${Date.now().toString(36)}`,
      }),
      4_500,
      options.signal ? { signal: options.signal } : undefined,
    );
    if (isUnsupportedStatus(res.status)) {
      return { ok: false, supported: false, message: '不支持回充', status: null };
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      return {
        ok: true,
        supported: true,
        message: '已重试对准',
        status: parseAutoDockStatus(data),
      };
    }
    return {
      ok: false,
      supported: true,
      message: formatAutoDockErrorReason(extractErrorDetail(data), res.status),
      status: parseAutoDockStatus(data),
    };
  } catch {
    return { ok: false, supported: true, message: '重试对准失败', status: null };
  }
}

export async function cancelAutoDock(
  origin: string,
  options: Readonly<{ reason?: string; clientId?: string; signal?: AbortSignal }> = {},
  transport: LingtuControlTransport = createAutoDockFetchTransport(),
): Promise<AutoDockActionAck> {
  const cleanOrigin = normalizeOrigin(origin);
  if (!cleanOrigin) {
    return { ok: false, supported: true, message: '设备未连接', status: null };
  }
  const clientId = options.clientId?.trim() || DEFAULT_AUTO_DOCK_CLIENT_ID;
  try {
    const res = await transport(
      'POST',
      `${cleanOrigin}/api/v1/dock/cancel`,
      JSON.stringify({
        reason: options.reason ?? 'operator_cancel',
        client_id: clientId,
        request_id: `dock_cancel_${Date.now().toString(36)}`,
      }),
      4_000,
      options.signal ? { signal: options.signal } : undefined,
    );
    if (isUnsupportedStatus(res.status)) {
      return { ok: false, supported: false, message: '不支持回充', status: null };
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return {
        ok: true,
        supported: true,
        message: '已终止回充',
        status: parseAutoDockStatus(data),
      };
    }
    return {
      ok: false,
      supported: true,
      message: formatAutoDockErrorReason(extractErrorDetail(data), res.status),
      status: parseAutoDockStatus(data),
    };
  } catch {
    return { ok: false, supported: true, message: '终止回充失败', status: null };
  }
}

export type UndockAndResumeOptions = Readonly<{
  resumeMission?: boolean;
  backoutDistM?: number;
  reason?: string;
  clientId?: string;
  signal?: AbortSignal;
}>;

export async function undockAndResume(
  origin: string,
  options: UndockAndResumeOptions = {},
  transport: LingtuControlTransport = createAutoDockFetchTransport(),
): Promise<AutoDockActionAck> {
  const cleanOrigin = normalizeOrigin(origin);
  if (!cleanOrigin) {
    return { ok: false, supported: true, message: '设备未连接', status: null };
  }
  const clientId = options.clientId?.trim() || DEFAULT_AUTO_DOCK_CLIENT_ID;
  const resumeMission = options.resumeMission !== false;
  const backoutDistM = clamp(finiteNumber(options.backoutDistM) ?? 0.8, 0.3, 2.5);

  try {
    const res = await transport(
      'POST',
      `${cleanOrigin}/api/v1/dock/undock`,
      JSON.stringify({
        resume_mission: resumeMission,
        backout_dist_m: backoutDistM,
        reason: options.reason ?? (resumeMission ? 'operator_undock_resume' : 'operator_undock'),
        client_id: clientId,
        request_id: `dock_undock_${Date.now().toString(36)}`,
      }),
      5_000,
      options.signal ? { signal: options.signal } : undefined,
    );
    if (isUnsupportedStatus(res.status)) {
      return { ok: false, supported: false, message: '不支持回充', status: null };
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      return {
        ok: true,
        supported: true,
        message: resumeMission ? '离桩续巡' : '正在离桩',
        status: parseAutoDockStatus(data),
      };
    }
    return {
      ok: false,
      supported: true,
      message: formatAutoDockErrorReason(extractErrorDetail(data), res.status),
      status: parseAutoDockStatus(data),
    };
  } catch {
    return { ok: false, supported: true, message: '离桩失败', status: null };
  }
}

export type AutoDockPolicyPatch = Readonly<{
  lowSocPct?: number;
  lowVoltageV?: number;
  resumeSocPct?: number;
  autoResume?: boolean;
  clientId?: string;
}>;

export async function updateAutoDockPolicy(
  origin: string,
  patch: AutoDockPolicyPatch,
  transport: LingtuAutoDockTransport = createAutoDockFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<AutoDockPolicyAck> {
  const cleanOrigin = normalizeOrigin(origin);
  if (!cleanOrigin) {
    return { ok: false, supported: true, message: '设备未连接', policy: null };
  }
  const clientId = patch.clientId?.trim() || DEFAULT_AUTO_DOCK_CLIENT_ID;
  const body: Record<string, unknown> = { client_id: clientId };
  if (typeof patch.lowSocPct === 'number' && Number.isFinite(patch.lowSocPct)) {
    body.low_soc_pct = clamp(Math.round(patch.lowSocPct), 5, 50);
  }
  if (typeof patch.lowVoltageV === 'number' && Number.isFinite(patch.lowVoltageV)) {
    body.low_voltage_v = Math.round(clamp(patch.lowVoltageV, 36, 56) * 10) / 10;
  }
  if (typeof patch.resumeSocPct === 'number' && Number.isFinite(patch.resumeSocPct)) {
    body.resume_soc_pct = clamp(Math.round(patch.resumeSocPct), 50, 100);
  }
  if (typeof patch.autoResume === 'boolean') {
    body.auto_resume = patch.autoResume;
  }

  try {
    const res = await transport(
      'PATCH',
      `${cleanOrigin}/api/v1/dock/policy`,
      JSON.stringify(body),
      4_000,
      options,
    );
    if (isUnsupportedStatus(res.status)) {
      return { ok: false, supported: false, message: '不支持回充', policy: null };
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return {
        ok: true,
        supported: true,
        message: '策略已更新',
        policy: parseAutoDockPolicy(data),
      };
    }
    return {
      ok: false,
      supported: true,
      message: formatAutoDockErrorReason(extractErrorDetail(data), res.status),
      policy: null,
    };
  } catch {
    return { ok: false, supported: true, message: '策略更新失败', policy: null };
  }
}
