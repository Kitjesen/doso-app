import {
  createFetchTransport,
  DEFAULT_LINGTU_CLIENT_ID,
  formatLingtuError,
  type LingtuBadgeTone,
  type LingtuControlTransport,
  type LingtuHttpMethod,
  type LingtuHttpResponse,
  type LingtuTransportOptions,
} from './lingtuControl';

export const DEFAULT_NAV_CLIENT_ID = DEFAULT_LINGTU_CLIENT_ID;

export const GLOBAL_RELOCALIZE_TIMEOUT_MS = 38_000;
export const SEEDED_RELOCALIZE_TIMEOUT_MS = 35_000;

export type LingtuNavPoint = Readonly<{
  x: number;
  y: number;
  z: number;
}>;

export type LingtuNavGoal = Readonly<{
  x: number;
  y: number;
  z?: number | null;
  yaw: number | null;
}>;

export type LingtuNavTaskState =
  | 'IDLE'
  | 'PLANNING'
  | 'EXECUTING'
  | 'PAUSED'
  | 'RECOVERING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELLED';

export type LingtuWaypointLoopMode = 'once' | 'loop' | 'ping_pong' | 'return_home';

export type LingtuWaypointFailurePolicy = 'stop' | 'skip' | 'retry';

export type LingtuWaypointDraftPoint = Readonly<{
  id?: string;
  label?: string;
  x: number;
  y: number;
  z?: number | null;
  yaw?: number | null;
  tolerance?: number | null;
  dwell?: number | null;
  passThrough?: boolean;
  maxSpeedMps?: number | null;
  enabled?: boolean;
}>;

export type LingtuWaypointMissionItem = Readonly<{
  id: string;
  label: string;
  x: number;
  y: number;
  z?: number;
  yaw: number | null;
  acceptance_radius_m: number;
  max_speed_mps: number | null;
  dwell_s: number;
  pass_through: boolean;
}>;

export type LingtuWaypointMissionStatus = Readonly<{
  active: boolean;
  paused: boolean;
  taskId: string;
  state: string;
  loopMode: LingtuWaypointLoopMode | string;
  loopCount: number;
  currentLoop: number;
  waypointCount: number;
  completedWaypoints: number;
  skippedWaypoints: number;
  currentIndex: number;
  reverseLeg: boolean;
  returningHome: boolean;
  currentWaypointId: string;
  currentWaypointLabel: string;
  remainingDistanceM: number;
  dwellRemainingS: number;
  reason: string | null;
  waypoints: readonly LingtuWaypointDraftPoint[];
  updatedAt: number;
}>;

export type LingtuWaypointMissionAck = Readonly<{
  ok: boolean;
  supported: boolean;
  message: string;
  taskId?: string | null;
  mission?: LingtuWaypointMissionStatus | null;
}>;

export type LingtuMultiPlanLeg = Readonly<{
  legIndex: number;
  feasible: boolean;
  reason: string | null;
  distanceM: number;
  pathStartIndex: number;
  pathCount: number;
}>;

export type LingtuMultiPlanPreview = Readonly<{
  ok: boolean;
  supported: boolean;
  feasible: boolean;
  startValid: boolean;
  reason: string | null;
  elapsedMs: number;
  totalDistanceM: number;
  orderedIndices: readonly number[];
  legs: readonly LingtuMultiPlanLeg[];
  path: readonly LingtuNavPoint[];
}>;

export type LingtuExplorationStatus = Readonly<{
  available: boolean;
  backend: string;
  exploring: boolean;
  state: string;
  runId: string | null;
  frontierCount: number | null;
  canStart: boolean;
  blockers: readonly string[];
  reason: string | null;
}>;

export type LingtuDirectedExploreTarget = Readonly<{
  x: number;
  y: number;
  z?: number | null;
  ttlS: number;
}>;

export type LingtuNavStatus = Readonly<{
  taskState: LingtuNavTaskState;
  taskId: string | null;
  reason: string | null;
  remainingDistanceM: number | null;
  goalAdmissionState: string | null;
  goalBlockedReason: string | null;
  authority: string | null;
  resumeRequired: boolean;
  motionPermission: string | null;
  waypointMission?: LingtuWaypointMissionStatus | null;
}>;

export type LingtuActivePath = Readonly<{
  points: readonly LingtuNavPoint[];
  localPoints: readonly LingtuNavPoint[];
  goal: LingtuNavGoal | null;
}>;

export type LingtuLiveScanPoint = Readonly<{
  x: number;
  y: number;
  z?: number;
}>;

export type LingtuGlassWallSegment = Readonly<{
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}>;

export type LingtuLocalizationDiagnostics = Readonly<{
  state: string;
  ready: boolean;
  icpQuality: number | null;
  degeneracy: boolean;
  degeneracyScore: number | null;
  relocalizationProgress: number | null;
  relocalizationState: string | null;
  label: string;
  tone: LingtuBadgeTone;
}>;

export type LingtuSseEvent = Readonly<{
  type: string;
  seq: number | null;
  navStatus?: LingtuNavStatus | null;
  localizationDiag?: LingtuLocalizationDiagnostics | null;
  explorationStatus?: LingtuExplorationStatus | null;
  followPayload?: Record<string, unknown> | null;
  mapsChanged?: boolean;
  shouldRefreshPath?: boolean;
}>;

export type LingtuAvoidanceSnapshot = Readonly<{
  nearFieldStop: boolean;
  safetyStopped: boolean;
  safetyReason: string | null;
  glassDetected?: boolean;
  deadEndLatched?: boolean;
  reverseYielding?: boolean;
  glassWalls?: readonly LingtuGlassWallSegment[];
  liveScanPoints?: readonly LingtuLiveScanPoint[];
  localPathFound: boolean;
  localPathPoints: number;
  occupiedCells: number;
  product: string | null;
}>;

export type LingtuAvoidanceCue = Readonly<{
  label: string;
  tone: LingtuBadgeTone;
  nearFieldStop: boolean;
  safetyStopped: boolean;
}>;

export type LingtuGoalPreview = Readonly<{
  ok: boolean;
  reachable: boolean;
  reason: string | null;
  target: LingtuNavGoal;
  pathPoints: readonly LingtuNavPoint[];
  distanceM: number | null;
}>;

export type LingtuNoGoZone = Readonly<{
  id: string;
  name: string;
  points: readonly { x: number; y: number }[];
  minZ?: number;
  maxZ?: number;
}>;

export type LingtuPoi = Readonly<{
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number | null;
}>;

export type LingtuNavActionAck = Readonly<{
  ok: boolean;
  message: string;
  taskId?: string | null;
  contentEpoch?: number | null;
}>;

export type LingtuInspectionPoint = Readonly<{
  id: string;
  label?: string;
  x: number;
  y: number;
  z: number;
  yaw: number | null;
  tolerance: number;
  dwell: number;
  passThrough?: boolean;
  maxSpeedMps?: number | null;
  action: string;
  enabled: boolean;
}>;

export type LingtuInspectionRoute = Readonly<{
  id: string;
  name: string;
  mapId: string;
  mapContentEpoch: number;
  revision: number;
  loopMode?: LingtuWaypointLoopMode;
  loopCount: number;
  defaultSpeedMps?: number | null;
  failurePolicy: string;
  maxRetries: number;
  points: readonly LingtuInspectionPoint[];
}>;

export type LingtuInspectionStatus = Readonly<{
  state: string;
  active: boolean;
  paused: boolean;
  taskId: string | null;
  routeId: string | null;
  mapId: string | null;
  pointIndex: number;
  pointCount: number;
  loopIndex: number;
  reason: string | null;
}>;

export type LingtuInspectionRouteAck = Readonly<{
  ok: boolean;
  message: string;
  route?: LingtuInspectionRoute | null;
  taskId?: string | null;
}>;

export type LingtuNavSpeedPreset = 'slow' | 'normal' | 'fast';

export const NAV_SPEED_PRESETS: Readonly<Record<LingtuNavSpeedPreset, { label: string; mps: number }>> = {
  slow: { label: '慢 0.4', mps: 0.4 },
  normal: { label: '中 0.8', mps: 0.8 },
  fast: { label: '快 1.2', mps: 1.2 },
};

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

function parseJson(raw: string): Record<string, unknown> | null {
  if (!raw || !raw.trim()) return null;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

const GENERIC_ERROR_WRAPPER_CODES = new Set([
  'inspection_route_invalid',
  'inspection_task_rejected',
  'waypoints_rejected',
  'append_rejected',
  'checkpoint_resume_rejected',
]);

function extractErrorDetail(data: Record<string, unknown> | null): string | null {
  if (!data) return null;
  const nestedDetail = asRecord(data.detail);
  const specificCode = nonEmptyString(data.reason_code)
    ?? nonEmptyString(nestedDetail?.reason_code)
    ?? nonEmptyString(data.code)
    ?? nonEmptyString(nestedDetail?.code);
  const detailMsg = nonEmptyString(data.message)
    ?? nonEmptyString(nestedDetail?.message)
    ?? nonEmptyString(data.detail)
    ?? nonEmptyString(data.reason);
  if (specificCode && GENERIC_ERROR_WRAPPER_CODES.has(specificCode.toLowerCase()) && detailMsg) {
    return detailMsg;
  }
  const msg = specificCode
    ?? detailMsg
    ?? nonEmptyString(data.error)
    ?? nonEmptyString(nestedDetail?.error);
  if (msg) return msg;
  if (Array.isArray(data.reasons)) {
    const first = nonEmptyString(data.reasons[0]);
    if (first) return first;
  }
  return null;
}

function isEpochMismatchError(status: number, data: Record<string, unknown> | null): boolean {
  const nestedDetail = asRecord(data?.detail);
  const candidates = [
    data?.reason_code,
    data?.code,
    data?.error,
    data?.reason,
    data?.message,
    typeof data?.detail === 'string' ? data.detail : null,
    nestedDetail?.reason_code,
    nestedDetail?.code,
    nestedDetail?.error,
    nestedDetail?.message,
  ]
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .join(' ')
    .toLowerCase();
  if (
    candidates.includes('source_epoch_mismatch')
    || candidates.includes('content_epoch_conflict')
    || candidates.includes('epoch_mismatch')
  ) {
    return true;
  }
  return status === 409 && candidates.includes('epoch');
}

function parsePositiveEpoch(value: unknown): number | null {
  const num = finiteNumber(value);
  return num !== null && Number.isInteger(num) && num > 0 ? num : null;
}

function parsePointItem(item: unknown): LingtuNavPoint | null {
  if (Array.isArray(item) && item.length >= 2) {
    const x = finiteNumber(item[0]);
    const y = finiteNumber(item[1]);
    const z = finiteNumber(item[2]) ?? 0;
    if (x !== null && y !== null) return { x, y, z };
    return null;
  }
  const rec = asRecord(item);
  if (!rec) return null;
  const x = finiteNumber(rec.x);
  const y = finiteNumber(rec.y);
  const z = finiteNumber(rec.z) ?? 0;
  if (x !== null && y !== null) return { x, y, z };
  return null;
}

function parsePointArray(raw: unknown): LingtuNavPoint[] {
  if (!Array.isArray(raw)) return [];
  const out: LingtuNavPoint[] = [];
  for (const item of raw) {
    const pt = parsePointItem(item);
    if (pt) out.push(pt);
  }
  return out;
}

export function computePolylineDistanceM(points: readonly { x: number; y: number }[]): number | null {
  if (points.length < 2) return null;
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return Number.isFinite(total) ? total : null;
}

export function normalizeNavTaskState(raw: unknown): LingtuNavTaskState {
  const text = (nonEmptyString(raw) ?? '').toUpperCase();
  if (text === 'PLANNING') return 'PLANNING';
  if (text === 'EXECUTING' || text === 'RUNNING' || text === 'ACTIVE') return 'EXECUTING';
  if (text === 'PAUSED') return 'PAUSED';
  if (text === 'RECOVERING' || text === 'RECOVERY') return 'RECOVERING';
  if (text === 'SUCCESS' || text === 'SUCCEEDED' || text === 'COMPLETED' || text === 'DONE') return 'SUCCEEDED';
  if (text === 'FAILED' || text === 'ERROR' || text === 'REJECTED') return 'FAILED';
  if (text === 'CANCELLED' || text === 'CANCELED') return 'CANCELLED';
  return 'IDLE';
}

export function parseLingtuNavStatus(payload: unknown): LingtuNavStatus | null {
  const obj = asRecord(payload);
  if (!obj) return null;
  const task = asRecord(obj.task);
  const goalAdm = asRecord(obj.goal_admission);
  const control = asRecord(obj.control);
  const motion = asRecord(obj.motion);
  const progress = asRecord(obj.progress);

  const taskState = normalizeNavTaskState(task?.state ?? obj.state);
  const taskId = nonEmptyString(task?.task_id) ?? nonEmptyString(obj.task_id);
  const reason = nonEmptyString(task?.reason) ?? nonEmptyString(obj.reason);
  const remainingDistanceM =
    finiteNumber(task?.remaining_distance_m)
    ?? finiteNumber(progress?.remaining_distance_m)
    ?? finiteNumber(obj.remaining_distance_m);

  return {
    taskState,
    taskId,
    reason,
    remainingDistanceM,
    goalAdmissionState: nonEmptyString(goalAdm?.state),
    goalBlockedReason: nonEmptyString(goalAdm?.reason),
    authority: nonEmptyString(control?.authority),
    resumeRequired: Boolean(control?.resume_required),
    motionPermission: nonEmptyString(motion?.permission),
    waypointMission: parseLingtuWaypointMissionStatus(obj.waypoint_mission),
  };
}

export function parseLingtuActivePath(payload: unknown): LingtuActivePath {
  const obj = asRecord(payload);
  if (!obj) return { points: [], localPoints: [], goal: null };

  const globalPts = parsePointArray(obj.global_path);
  const pathPts = parsePointArray(obj.path);
  const localPts = parsePointArray(obj.local_path);
  const rawGoal = asRecord(obj.goal);
  let goal: LingtuNavGoal | null = null;
  if (rawGoal) {
    const gx = finiteNumber(rawGoal.x);
    const gy = finiteNumber(rawGoal.y);
    if (gx !== null && gy !== null) {
      goal = {
        x: gx,
        y: gy,
        z: finiteNumber(rawGoal.z) ?? 0,
        yaw: finiteNumber(rawGoal.yaw),
      };
    }
  } else if (Array.isArray(obj.goal) && obj.goal.length >= 2) {
    const gx = finiteNumber(obj.goal[0]);
    const gy = finiteNumber(obj.goal[1]);
    if (gx !== null && gy !== null) {
      goal = {
        x: gx,
        y: gy,
        z: finiteNumber(obj.goal[2]) ?? 0,
        yaw: finiteNumber(obj.goal[3]),
      };
    }
  }

  return {
    points: globalPts.length > 0 ? globalPts : pathPts,
    localPoints: localPts,
    goal,
  };
}

function parseLiveScanItem(item: unknown): LingtuLiveScanPoint | null {
  if (Array.isArray(item) && item.length >= 2) {
    const x = finiteNumber(item[0]);
    const y = finiteNumber(item[1]);
    const z = finiteNumber(item[2]);
    if (x !== null && y !== null) return z !== null ? { x, y, z } : { x, y };
    return null;
  }
  const rec = asRecord(item);
  if (!rec) return null;
  const x = finiteNumber(rec.x);
  const y = finiteNumber(rec.y);
  const z = finiteNumber(rec.z);
  if (x !== null && y !== null) return z !== null ? { x, y, z } : { x, y };
  return null;
}

export function parseLingtuLiveScanPoints(payload: unknown, maxPoints = 600): LingtuLiveScanPoint[] {
  const cap = Math.max(1, Math.min(2_000, Math.round(maxPoints)));
  let raw: unknown = null;
  if (Array.isArray(payload)) {
    raw = payload;
  } else {
    const obj = asRecord(payload);
    if (!obj) return [];
    const nav = asRecord(obj.nav_endpoint) ?? asRecord(obj.nav_status) ?? asRecord(obj.navigation) ?? obj;
    const localMap = asRecord(nav.local_map);
    raw = nav.live_scan_points
      ?? nav.live_scan
      ?? nav.scan_points
      ?? localMap?.scan_points
      ?? localMap?.live_scan
      ?? localMap?.points
      ?? obj.live_scan_points
      ?? obj.live_scan
      ?? obj.scan_points
      ?? obj.points;
  }
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const stride = raw.length > cap ? Math.ceil(raw.length / cap) : 1;
  const out: LingtuLiveScanPoint[] = [];
  for (let i = 0; i < raw.length && out.length < cap; i += stride) {
    const pt = parseLiveScanItem(raw[i]);
    if (pt) out.push(pt);
  }
  return out;
}

function parseGlassWallItem(item: unknown): LingtuGlassWallSegment | null {
  if (Array.isArray(item) && item.length >= 2) {
    const p1 = parseLiveScanItem(item[0]);
    const p2 = parseLiveScanItem(item[1]);
    if (p1 && p2) return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
    if (item.length >= 4) {
      const x1 = finiteNumber(item[0]);
      const y1 = finiteNumber(item[1]);
      const x2 = finiteNumber(item[2]);
      const y2 = finiteNumber(item[3]);
      if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
        return { x1, y1, x2, y2 };
      }
    }
    return null;
  }
  const rec = asRecord(item);
  if (!rec) return null;
  const x1 = finiteNumber(rec.x1);
  const y1 = finiteNumber(rec.y1);
  const x2 = finiteNumber(rec.x2);
  const y2 = finiteNumber(rec.y2);
  if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
    return { x1, y1, x2, y2 };
  }
  const start = parseLiveScanItem(rec.start ?? rec.a ?? rec.p1);
  const end = parseLiveScanItem(rec.end ?? rec.b ?? rec.p2);
  if (start && end) {
    return { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
  }
  // Plane representation: center + normal/tangent + length
  const center = parseLiveScanItem(rec.center) ?? (
    finiteNumber(rec.cx) !== null && finiteNumber(rec.cy) !== null
      ? { x: finiteNumber(rec.cx)!, y: finiteNumber(rec.cy)! }
      : null
  );
  if (center) {
    const halfLen = finiteNumber(rec.half_length)
      ?? ((finiteNumber(rec.length) ?? finiteNumber(rec.width) ?? 1.2) * 0.5);
    const normal = parseLiveScanItem(rec.normal) ?? (
      finiteNumber(rec.nx) !== null && finiteNumber(rec.ny) !== null
        ? { x: finiteNumber(rec.nx)!, y: finiteNumber(rec.ny)! }
        : null
    );
    const nNorm = normal ? Math.hypot(normal.x, normal.y) : 0;
    const tx = nNorm > 1e-4 ? -normal!.y / nNorm : 1;
    const ty = nNorm > 1e-4 ? normal!.x / nNorm : 0;
    return {
      x1: Number((center.x - tx * halfLen).toFixed(3)),
      y1: Number((center.y - ty * halfLen).toFixed(3)),
      x2: Number((center.x + tx * halfLen).toFixed(3)),
      y2: Number((center.y + ty * halfLen).toFixed(3)),
    };
  }
  return null;
}

export function parseLingtuGlassWalls(payload: unknown): LingtuGlassWallSegment[] {
  let raw: unknown = null;
  if (Array.isArray(payload)) {
    raw = payload;
  } else {
    const obj = asRecord(payload);
    if (!obj) return [];
    const nav = asRecord(obj.nav_endpoint) ?? asRecord(obj.nav_status) ?? asRecord(obj.navigation) ?? obj;
    const lastLocal = asRecord(nav.last_local);
    const glassShield = asRecord(nav.glass_shield) ?? asRecord(lastLocal?.glass_shield);
    const glassGuard = asRecord(nav.glass_guard) ?? asRecord(lastLocal?.glass_guard);
    raw = nav.glass_walls
      ?? glassShield?.segments
      ?? glassShield?.walls
      ?? glassShield?.planes
      ?? glassGuard?.segments
      ?? glassGuard?.walls
      ?? glassGuard?.planes
      ?? obj.glass_walls;
  }
  if (!Array.isArray(raw)) return [];
  const out: LingtuGlassWallSegment[] = [];
  for (const item of raw) {
    const seg = parseGlassWallItem(item);
    if (seg) out.push(seg);
  }
  return out;
}

export function parseLingtuLocalizationDiagnostics(payload: unknown): LingtuLocalizationDiagnostics | null {
  const root = asRecord(payload);
  if (!root) return null;
  const obj = asRecord(root.localization) ?? root;
  const hasAnyLocField = (
    'icp_quality' in obj
    || 'quality' in obj
    || 'ltlio_degeneracy' in obj
    || 'relocalization_progress' in obj
    || 'relocalization_state' in obj
    || 'state' in obj
    || 'ready' in obj
  );
  if (!hasAnyLocField) return null;

  const state = (nonEmptyString(obj.state) ?? nonEmptyString(obj.reported_state) ?? 'unknown').toLowerCase();
  const ready = obj.ready === true || state === 'ready' || state === 'tracking' || state === 'localized';

  const rawQuality = finiteNumber(obj.icp_quality)
    ?? finiteNumber(obj.quality)
    ?? finiteNumber(obj.confidence);
  const icpQuality = rawQuality !== null
    ? Math.max(0, Math.min(1, rawQuality > 1 ? rawQuality / 100 : rawQuality))
    : null;

  const rawDeg = obj.ltlio_degeneracy;
  let degeneracy = false;
  let degeneracyScore: number | null = null;
  if (typeof rawDeg === 'boolean') {
    degeneracy = rawDeg;
  } else if (typeof rawDeg === 'number' && Number.isFinite(rawDeg)) {
    degeneracyScore = rawDeg;
    degeneracy = rawDeg >= 0.5;
  } else {
    const degRec = asRecord(rawDeg);
    if (degRec) {
      degeneracyScore = finiteNumber(degRec.score)
        ?? finiteNumber(degRec.ratio)
        ?? finiteNumber(degRec.level)
        ?? finiteNumber(degRec.value);
      degeneracy = Boolean(
        degRec.degenerate
        || degRec.is_degenerate
        || degRec.active
        || degRec.warning
        || (degeneracyScore !== null && degeneracyScore >= 0.5),
      );
    }
  }

  const relocalizationState = nonEmptyString(obj.relocalization_state)?.toLowerCase() ?? null;
  const rawProg = obj.relocalization_progress;
  let relocalizationProgress: number | null = null;
  if (typeof rawProg === 'number' && Number.isFinite(rawProg)) {
    relocalizationProgress = rawProg <= 1 && rawProg > 0
      ? Math.round(rawProg * 100)
      : Math.max(0, Math.min(100, Math.round(rawProg)));
  } else {
    const progRec = asRecord(rawProg);
    if (progRec) {
      const pNum = finiteNumber(progRec.percent) ?? finiteNumber(progRec.progress);
      if (pNum !== null) {
        relocalizationProgress = pNum <= 1 && pNum > 0
          ? Math.round(pNum * 100)
          : Math.max(0, Math.min(100, Math.round(pNum)));
      }
    }
  }

  const isRelocalizing = state === 'relocalizing'
    || relocalizationState === 'running'
    || relocalizationState === 'searching'
    || relocalizationState === 'active'
    || (relocalizationProgress !== null && relocalizationProgress > 0 && relocalizationProgress < 100);

  let label = ready ? '定位正常' : '待定位';
  let tone: LingtuBadgeTone = ready ? 'ok' : 'idle';
  if (isRelocalizing) {
    label = relocalizationProgress !== null ? `重定位 ${relocalizationProgress}%` : '重定位中';
    tone = 'warn';
  } else if (state === 'lost' || state === 'failed') {
    label = '定位丢失';
    tone = 'error';
  } else if (degeneracy) {
    label = '特征退化';
    tone = 'warn';
  } else if (icpQuality !== null) {
    const pct = Math.round(icpQuality * 100);
    if (icpQuality >= 0.75) {
      label = `定位优 ${pct}%`;
      tone = 'ok';
    } else if (icpQuality >= 0.45) {
      label = `定位中 ${pct}%`;
      tone = 'warn';
    } else {
      label = `定位弱 ${pct}%`;
      tone = 'error';
    }
  }

  return {
    state,
    ready,
    icpQuality,
    degeneracy,
    degeneracyScore,
    relocalizationProgress,
    relocalizationState,
    label,
    tone,
  };
}

export function parseLingtuSseEvent(raw: unknown): LingtuSseEvent | null {
  const envelope = typeof raw === 'string' ? parseJson(raw) : asRecord(raw);
  if (!envelope) return null;
  const type = (nonEmptyString(envelope.type) ?? '').toLowerCase();
  if (!type) return null;
  const seq = finiteNumber(envelope.seq) ?? finiteNumber(envelope.event_id);
  const data = asRecord(envelope.data) ?? envelope;

  if (type === 'snapshot') {
    const navPayload = asRecord(data.navigation);
    const locPayload = asRecord(data.localization);
    const expPayload = asRecord(data.exploration);
    const followPayload = asRecord(data.follow) ?? asRecord(data.visual_servo);
    return {
      type,
      seq,
      navStatus: navPayload ? parseLingtuNavStatus(navPayload) : null,
      localizationDiag: locPayload ? parseLingtuLocalizationDiagnostics(locPayload) : null,
      explorationStatus: expPayload ? parseLingtuExplorationStatus(expPayload) : null,
      followPayload,
    };
  }
  if (
    type === 'navigation_status'
    || type === 'goal'
    || type === 'navigation_cancelled'
    || type === 'navigation_paused'
    || type === 'navigation_resumed'
  ) {
    return {
      type,
      seq,
      navStatus: parseLingtuNavStatus(data),
      shouldRefreshPath: true,
    };
  }
  if (type === 'localization') {
    return {
      type,
      seq,
      localizationDiag: parseLingtuLocalizationDiagnostics(data),
    };
  }
  if (type === 'exploration' || type === 'exploration_directed') {
    return {
      type,
      seq,
      explorationStatus: parseLingtuExplorationStatus(data),
    };
  }
  if (type === 'maps_changed') {
    return {
      type,
      seq,
      mapsChanged: true,
    };
  }
  if (type === 'follow' || type === 'visual_servo') {
    return {
      type,
      seq,
      followPayload: data,
    };
  }
  return { type, seq };
}

export function parseLingtuAvoidanceSnapshot(payload: unknown): LingtuAvoidanceSnapshot | null {
  const obj = asRecord(payload);
  if (!obj) return null;
  const nav = asRecord(obj.nav_endpoint)
    ?? asRecord(obj.nav_status)
    ?? asRecord(obj.navigation)
    ?? obj;
  const lastLocal = asRecord(nav.last_local);
  const finalSafety = asRecord(lastLocal?.final_safety);
  const localMap = asRecord(nav.local_map);
  const nativeProduct = asRecord(nav.native_product) ?? asRecord(obj.native_product);
  const trav = asRecord(obj.traversability_endpoint) ?? asRecord(obj.traversability_status);
  const glassShield = asRecord(nav.glass_shield) ?? asRecord(lastLocal?.glass_shield);
  const glassGuard = asRecord(nav.glass_guard) ?? asRecord(lastLocal?.glass_guard);
  const glassWalls = parseLingtuGlassWalls(obj);
  const liveScanPoints = parseLingtuLiveScanPoints(obj);

  if (
    !lastLocal
    && !localMap
    && !nativeProduct
    && !trav
    && !glassShield
    && !glassGuard
    && glassWalls.length === 0
    && liveScanPoints.length === 0
  ) {
    return null;
  }

  const occupiedCells =
    finiteNumber(localMap?.occupied_cells)
    ?? finiteNumber(nav.local_map_occupied_cells)
    ?? finiteNumber(asRecord(trav?.exploration_map)?.occupied_cells)
    ?? 0;

  const teleopAvoid = asRecord(nav.teleop_avoid) ?? asRecord(obj.teleop_avoid);
  const finalSafetyReason = nonEmptyString(finalSafety?.reason);
  const lastLocalReason = nonEmptyString(lastLocal?.reason);
  const safetyReason = finalSafetyReason ?? lastLocalReason;
  const reasonLow = [finalSafetyReason, lastLocalReason]
    .filter((item): item is string => Boolean(item))
    .join(' ')
    .toLowerCase();
  const glassDetected = Boolean(
    glassWalls.length > 0
    || (finiteNumber(glassShield?.glass_guard_planes) ?? 0) > 0
    || (finiteNumber(glassShield?.specular_planes) ?? 0) > 0
    || (finiteNumber(glassShield?.caution_zones) ?? 0) > 0
    || (finiteNumber(glassShield?.proprio_barriers) ?? 0) > 0
    || glassGuard?.active
    || glassGuard?.blocked
    || (finiteNumber(glassGuard?.confirmed_planes) ?? 0) > 0
    || reasonLow.includes('glass')
    || reasonLow.includes('proprio_barrier'),
  );
  const deadEndLatched = Boolean(
    teleopAvoid?.dead_end_latched
    || lastLocal?.dead_end_latched
    || reasonLow.includes('dead_end'),
  );
  const reverseYielding = Boolean(
    lastLocal?.reverse_yield
    || teleopAvoid?.reverse_yielding
    || reasonLow.includes('reverse_yield'),
  );
  const localPathPoints =
    finiteNumber(lastLocal?.local_path_points)
    ?? finiteNumber(nav.local_path_points)
    ?? finiteNumber(asRecord(obj.local_path)?.count)
    ?? 0;

  return {
    nearFieldStop: Boolean(lastLocal?.near_field_stop),
    safetyStopped: Boolean(finalSafety?.stopped),
    safetyReason,
    ...(glassDetected ? { glassDetected: true } : {}),
    ...(deadEndLatched ? { deadEndLatched: true } : {}),
    ...(reverseYielding ? { reverseYielding: true } : {}),
    ...(glassWalls.length > 0 ? { glassWalls } : {}),
    ...(liveScanPoints.length > 0 ? { liveScanPoints } : {}),
    localPathFound: Boolean(lastLocal?.path_found),
    localPathPoints: Math.max(0, Math.round(localPathPoints)),
    occupiedCells: Math.max(0, Math.round(occupiedCells)),
    product: nonEmptyString(nativeProduct?.product),
  };
}

export function formatAvoidanceCue(
  snapshot: LingtuAvoidanceSnapshot | null | undefined,
  avoidEnabled: boolean,
): LingtuAvoidanceCue | null {
  if (!avoidEnabled) return null;
  if (!snapshot) {
    return {
      label: '避障保护已开',
      tone: 'ok',
      nearFieldStop: false,
      safetyStopped: false,
    };
  }
  if (snapshot.nearFieldStop || snapshot.safetyStopped) {
    const label = snapshot.glassDetected
      ? '前方玻璃停障'
      : snapshot.deadEndLatched
        ? '前方通道受阻'
        : snapshot.nearFieldStop
          ? '前方近场刹停'
          : '障碍物触发停障';
    return {
      label,
      tone: 'warn',
      nearFieldStop: snapshot.nearFieldStop,
      safetyStopped: snapshot.safetyStopped,
    };
  }
  if (snapshot.reverseYielding) {
    return {
      label: '避障主动退让',
      tone: 'warn',
      nearFieldStop: false,
      safetyStopped: false,
    };
  }
  if (snapshot.glassDetected) {
    return {
      label: '前方玻璃避让',
      tone: 'warn',
      nearFieldStop: false,
      safetyStopped: false,
    };
  }
  if (snapshot.localPathFound && snapshot.localPathPoints > 0) {
    return {
      label: '自主避障绕行中',
      tone: 'ok',
      nearFieldStop: false,
      safetyStopped: false,
    };
  }
  return {
    label: snapshot.occupiedCells > 0 ? `避障监测中 · ${snapshot.occupiedCells} 障点` : '避障保护已开',
    tone: 'ok',
    nearFieldStop: false,
    safetyStopped: false,
  };
}

export function formatNavStatusReason(reason: string | null | undefined): string {
  const clean = (reason ?? '').trim();
  if (!clean) return '导航未就绪';
  const low = clean.toLowerCase();
  if (low === 'navigation_session_inactive') return '请先启用地图进入导航模式';
  if (low === 'estop_latched') return '急停已触发，请先解除急停';
  if (low === 'no_control_authority') return '尚未获取导航控制租约';
  if (low.includes('route_map_content_epoch_mismatch')) return '地图已更新，请重存路线';
  if (
    low.includes('source_epoch_mismatch')
    || low.includes('content_epoch_conflict')
    || low.includes('epoch_mismatch')
  ) {
    return '地图已更新，请重试';
  }
  if (low.includes('no_go') || low.includes('nogo') || low.includes('forbidden')) {
    return '目标点位于禁行区内';
  }
  if (
    low.includes('unreachable')
    || low.includes('no_path')
    || low.includes('blocked')
    || low.includes('infeasible')
    || low.includes('obstacle')
    || low.includes('occupied')
    || low.includes('out_of_bounds')
  ) {
    return '目标点不可达或路径被障碍物阻挡';
  }
  if (low.includes('localization') || low.includes('relocal')) return '定位未就绪，请先重定位';
  if (low.includes('lease')) return '控制权被占用或租约已失效';
  if (low.includes('operator_joystick')) return '摇杆介入，已切换手动接管';
  if (low.includes('loop_count_zero')) return '不支持无限循环';
  if (low.includes('inspection_store_unconfigured')) return '路线存储未配置';
  if (low.includes('route_revision_mismatch') || low.includes('inspection_route_revision_mismatch')) return '路线已更新，请刷新';
  if (low.includes('route_not_found') || low.includes('inspection_route_not_found')) return '未找到该路线';
  if (low.includes('inspection_map_mismatch')) return '路线与当前地图不符';
  if (low.includes('no_active_map')) return '请先启用地图';
  if (low.includes('control_mode_not_autonomy')) return '请先切至导航模式';
  if (low.includes('route_has_no_enabled_points')) return '路线无可用航点';
  if (low.includes('waypoints_empty')) return '至少添加 1 个航点';
  if (low.includes('waypoint_mission_not_active')) return '无活动多点任务';
  if (low.includes('inspection_route_invalid')) return '路线参数无效';
  if (low.includes('inspection_task_rejected') || low.includes('waypoints_rejected')) return '路线任务被拒';
  return clean;
}

export function parseLingtuNoGoZones(payload: unknown): LingtuNoGoZone[] {
  const arr = Array.isArray(payload)
    ? payload
    : asRecord(payload)?.regions
      ?? asRecord(payload)?.zones
      ?? asRecord(payload)?.no_go
      ?? asRecord(payload)?.items;
  if (!Array.isArray(arr)) return [];

  const out: LingtuNoGoZone[] = [];
  for (let idx = 0; idx < arr.length; idx += 1) {
    const rec = asRecord(arr[idx]);
    if (!rec) continue;
    const rawPts = rec.points ?? rec.polygon ?? rec.vertices;
    let pts = parsePointArray(rawPts).map(p => ({ x: p.x, y: p.y }));
    let minZ: number | undefined;
    let maxZ: number | undefined;
    if (pts.length < 2) {
      const bounds = asRecord(rec.bounds) ?? rec;
      const minArr = Array.isArray(bounds.min) ? bounds.min : null;
      const maxArr = Array.isArray(bounds.max) ? bounds.max : null;
      const minX = finiteNumber(bounds.min_x) ?? finiteNumber(minArr?.[0]);
      const minY = finiteNumber(bounds.min_y) ?? finiteNumber(minArr?.[1]);
      const maxX = finiteNumber(bounds.max_x) ?? finiteNumber(maxArr?.[0]);
      const maxY = finiteNumber(bounds.max_y) ?? finiteNumber(maxArr?.[1]);
      const parsedMinZ = finiteNumber(bounds.min_z) ?? finiteNumber(minArr?.[2]);
      const parsedMaxZ = finiteNumber(bounds.max_z) ?? finiteNumber(maxArr?.[2]);
      if (minX !== null && minY !== null && maxX !== null && maxY !== null) {
        const x0 = Math.min(minX, maxX);
        const x1 = Math.max(minX, maxX);
        const y0 = Math.min(minY, maxY);
        const y1 = Math.max(minY, maxY);
        pts = [
          { x: x0, y: y0 },
          { x: x1, y: y0 },
          { x: x1, y: y1 },
          { x: x0, y: y1 },
        ];
        if (parsedMinZ !== null) minZ = parsedMinZ;
        if (parsedMaxZ !== null) maxZ = parsedMaxZ;
      }
    }
    if (pts.length < 2) continue;
    const id = nonEmptyString(rec.id) ?? nonEmptyString(rec.region_id) ?? `nogo-${idx + 1}`;
    const name = nonEmptyString(rec.region_label) ?? nonEmptyString(rec.name) ?? nonEmptyString(rec.label) ?? `禁行区 ${idx + 1}`;
    out.push({
      id,
      name,
      points: pts,
      ...(minZ !== undefined ? { minZ } : {}),
      ...(maxZ !== undefined ? { maxZ } : {}),
    });
  }
  return out;
}

export function parseLingtuPois(payload: unknown): LingtuPoi[] {
  const obj = asRecord(payload);
  const arr = Array.isArray(payload)
    ? payload
    : obj?.pois ?? obj?.locations ?? obj?.items ?? obj?.places;
  if (!Array.isArray(arr)) return [];

  const out: LingtuPoi[] = [];
  for (let idx = 0; idx < arr.length; idx += 1) {
    const rec = asRecord(arr[idx]);
    if (!rec) continue;
    const pose = asRecord(rec.pose);
    const x = finiteNumber(rec.x) ?? finiteNumber(pose?.x);
    const y = finiteNumber(rec.y) ?? finiteNumber(pose?.y);
    const z = finiteNumber(rec.z) ?? finiteNumber(pose?.z) ?? 0;
    const yaw = finiteNumber(rec.yaw) ?? finiteNumber(pose?.yaw);
    if (x === null || y === null) continue;
    const name = nonEmptyString(rec.name) ?? nonEmptyString(rec.label) ?? `点位 ${idx + 1}`;
    const id = nonEmptyString(rec.id) ?? nonEmptyString(rec.poi_id) ?? name;
    out.push({ id, name, x, y, z, yaw });
  }
  return out;
}

async function sendFirstSupported(
  transport: LingtuControlTransport,
  method: LingtuHttpMethod,
  urls: readonly string[],
  jsonBody: string | null,
  timeoutMs: number,
  options?: LingtuTransportOptions,
): Promise<LingtuHttpResponse> {
  let lastRes: LingtuHttpResponse = { status: 404, body: '' };
  for (let i = 0; i < urls.length; i += 1) {
    const res = await transport(method, urls[i], jsonBody, timeoutMs, options);
    lastRes = res;
    if (res.status !== 404 && res.status !== 405 && res.status !== 501) {
      return res;
    }
  }
  return lastRes;
}

export async function acquireLingtuLease(
  origin: string,
  clientId = DEFAULT_NAV_CLIENT_ID,
  ttlS = 180,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/lease`,
      JSON.stringify({ action: 'acquire', client_id: clientId, ttl: ttlS, ttl_s: ttlS }),
      3_500,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: '已获取控制租约' };
    }
    return {
      ok: false,
      message: extractErrorDetail(data) ?? formatLingtuError(res.status, null),
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '获取控制租约失败' };
  }
}

export async function renewLingtuLease(
  origin: string,
  clientId = DEFAULT_NAV_CLIENT_ID,
  ttlS = 180,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuNavActionAck> {
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/lease`,
      JSON.stringify({ action: 'renew', client_id: clientId, ttl: ttlS, ttl_s: ttlS }),
      3_500,
      options,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: '已续期控制租约' };
    }
    return {
      ok: false,
      message: extractErrorDetail(data) ?? formatLingtuError(res.status, null),
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '续期控制租约失败' };
  }
}

export async function releaseLingtuLease(
  origin: string,
  clientId = DEFAULT_NAV_CLIENT_ID,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<void> {
  try {
    await transport(
      'POST',
      `${origin}/api/v1/lease`,
      JSON.stringify({ action: 'release', client_id: clientId }),
      2_500,
    );
  } catch {
    // Best-effort release.
  }
}

export async function readLingtuNavigationStatus(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuNavStatus | null> {
  try {
    const res = await transport('GET', `${origin}/api/v1/navigation/status`, null, 2_500, options);
    if (res.status < 200 || res.status >= 300) return null;
    return parseLingtuNavStatus(parseJson(res.body));
  } catch {
    return null;
  }
}

export async function readLingtuActivePath(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuActivePath | null> {
  try {
    const res = await transport('GET', `${origin}/api/v1/path`, null, 2_500, options);
    if (res.status < 200 || res.status >= 300) return null;
    return parseLingtuActivePath(parseJson(res.body));
  } catch {
    return null;
  }
}

export async function readLingtuAvoidanceSnapshot(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuAvoidanceSnapshot | null> {
  try {
    const res = await transport('GET', `${origin}/api/v1/navigation/dds_snapshot`, null, 2_500, options);
    if (res.status < 200 || res.status >= 300) return null;
    return parseLingtuAvoidanceSnapshot(parseJson(res.body));
  } catch {
    return null;
  }
}

export async function readLingtuLocalizationDiagnostics(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuLocalizationDiagnostics | null> {
  try {
    const res = await transport('GET', `${origin}/api/v1/localization/status`, null, 2_500, options);
    if (res.status < 200 || res.status >= 300) return null;
    return parseLingtuLocalizationDiagnostics(parseJson(res.body));
  } catch {
    return null;
  }
}

export async function previewLingtuGoal(
  origin: string,
  goal: { x: number; y: number; z?: number | null; yaw?: number | null },
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuGoalPreview> {
  const z = finiteNumber(goal.z);
  const yaw = finiteNumber(goal.yaw);
  const target: LingtuNavGoal = { x: goal.x, y: goal.y, ...(z !== null ? { z } : {}), yaw };

  try {
    const candRes = await transport(
      'POST',
      `${origin}/api/v1/navigation/goal_candidate`,
      JSON.stringify({
        x: target.x,
        y: target.y,
        ...(z !== null ? { z } : {}),
        ...(yaw !== null ? { yaw } : {}),
        preview: true,
        acceptance_radius_m: 0.5,
      }),
      4_000,
      options,
    );
    const candUnsupported = candRes.status === 404 || candRes.status === 405 || candRes.status === 501;
    const candData = candUnsupported ? null : parseJson(candRes.body);
    const candPreview = asRecord(candData?.preview);
    let pts = parsePointArray(candPreview?.path ?? candData?.path ?? candData?.global_path);
    const candStatus = (nonEmptyString(candData?.status) ?? '').toLowerCase();
    const candInfeasible = !candUnsupported && (
      candStatus === 'preview_infeasible'
      || candPreview?.feasible === false
      || candData?.feasible === false
      || candPreview?.reachable === false
      || candData?.reachable === false
      || candPreview?.ok === false
      || candPreview?.start_valid === false
    );
    const candBlocked = !candUnsupported && (
      candInfeasible
      || candRes.status >= 400
      || candData?.ok === false
      || candStatus === 'invalid'
      || candStatus === 'blocked'
      || candStatus === 'preview_unavailable'
    );
    if (candBlocked) {
      const rawReason = extractErrorDetail(candPreview) ?? extractErrorDetail(candData);
      return {
        ok: true,
        reachable: false,
        reason: formatNavStatusReason(rawReason ?? 'unreachable'),
        target,
        pathPoints: [],
        distanceM: null,
      };
    }

    let reachable = true;
    let reason: string | null = null;
    let planDist: number | null = null;

    if (pts.length < 2) {
      const planRes = await transport(
        'POST',
        `${origin}/api/v1/navigation/plan`,
        JSON.stringify({
          x: target.x,
          y: target.y,
          ...(z !== null ? { z } : {}),
          acceptance_radius_m: 0.5,
          timeout_s: 3.0,
        }),
        4_500,
        options,
      );
      const planData = parseJson(planRes.body);
      const planRec = asRecord(planData?.plan) ?? planData;
      const planInfeasible = planRes.status >= 400
        || planData?.ok === false
        || planRec?.ok === false
        || planRec?.feasible === false
        || planData?.feasible === false
        || planRec?.reachable === false
        || planData?.reachable === false
        || planRec?.start_valid === false;
      if (planInfeasible) {
        const planMsg = extractErrorDetail(planRec) ?? extractErrorDetail(planData);
        return {
          ok: true,
          reachable: false,
          reason: formatNavStatusReason(planMsg ?? 'unreachable'),
          target,
          pathPoints: [],
          distanceM: null,
        };
      }
      const planPts = parsePointArray(planRec?.path ?? planRec?.points ?? planRec?.global_path);
      if (planPts.length >= 2) {
        pts = planPts;
        planDist = finiteNumber(planRec?.distance_m);
      }
    }

    const fallbackDist = computePolylineDistanceM(pts);
    const apiDist = finiteNumber(candPreview?.distance_m) ?? finiteNumber(candData?.distance_m) ?? planDist;
    return {
      ok: true,
      reachable,
      reason,
      target,
      pathPoints: pts,
      distanceM: apiDist ?? fallbackDist,
    };
  } catch (error) {
    return {
      ok: false,
      reachable: false,
      reason: error instanceof Error ? error.message : '路径预览失败',
      target,
      pathPoints: [],
      distanceM: null,
    };
  }
}

export async function dispatchLingtuGoal(
  origin: string,
  goal: {
    x: number;
    y: number;
    z?: number | null;
    yaw?: number | null;
    maxSpeedMps?: number | null;
    clientId?: string;
  },
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const clientId = goal.clientId ?? DEFAULT_NAV_CLIENT_ID;
  const leaseRes = await acquireLingtuLease(origin, clientId, 180, transport);
  if (!leaseRes.ok) {
    return leaseRes;
  }

  const z = finiteNumber(goal.z);
  const body: Record<string, unknown> = {
    x: goal.x,
    y: goal.y,
    ...(z !== null ? { z } : {}),
    acceptance_radius_m: 0.45,
    client_id: clientId,
  };
  if (typeof goal.yaw === 'number' && Number.isFinite(goal.yaw)) body.yaw = goal.yaw;
  if (typeof goal.maxSpeedMps === 'number' && Number.isFinite(goal.maxSpeedMps) && goal.maxSpeedMps > 0) {
    body.max_speed_mps = goal.maxSpeedMps;
  }

  try {
    const res = await sendFirstSupported(
      transport,
      'POST',
      [`${origin}/api/v1/navigation/goal`, `${origin}/api/v1/goal`, `${origin}/api/v1/navigate/click`],
      JSON.stringify(body),
      6_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      const taskId = nonEmptyString(data?.task_id) ?? nonEmptyString(asRecord(data?.task)?.task_id);
      return { ok: true, message: '导航任务已下发', taskId };
    }
    const detail = extractErrorDetail(data);
    return {
      ok: false,
      message: detail ? formatNavStatusReason(detail) : formatLingtuError(res.status, null),
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '发送目标点失败' };
  }
}

export async function pauseLingtuTask(
  origin: string,
  taskId: string,
  reason = 'operator task pause',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const cleanId = taskId.trim();
  if (!cleanId) return { ok: false, message: '当前无运行中的任务' };
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/navigation/tasks/${encodeURIComponent(cleanId)}/pause`,
      JSON.stringify({ reason, client_id: DEFAULT_NAV_CLIENT_ID }),
      4_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: '导航已暂停', taskId: cleanId };
    }
    return { ok: false, message: formatNavStatusReason(extractErrorDetail(data)) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '暂停失败' };
  }
}

export async function resumeLingtuTask(
  origin: string,
  taskId: string | null | undefined,
  reason = 'operator task resume',
  clientId = DEFAULT_NAV_CLIENT_ID,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  await acquireLingtuLease(origin, clientId, 180, transport);
  const cleanId = (taskId ?? '').trim();
  const urls = cleanId
    ? [`${origin}/api/v1/navigation/tasks/${encodeURIComponent(cleanId)}/resume`, `${origin}/api/v1/navigation/resume`]
    : [`${origin}/api/v1/navigation/resume`];
  try {
    const res = await sendFirstSupported(
      transport,
      'POST',
      urls,
      JSON.stringify({ reason, client_id: clientId }),
      4_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: '导航已恢复', taskId: cleanId || null };
    }
    return { ok: false, message: formatNavStatusReason(extractErrorDetail(data)) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '恢复失败' };
  }
}

export async function cancelLingtuTask(
  origin: string,
  taskId: string | null | undefined,
  reason = 'operator cancel',
  clientId = DEFAULT_NAV_CLIENT_ID,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const cleanId = (taskId ?? '').trim();
  const urls = cleanId
    ? [`${origin}/api/v1/navigation/tasks/${encodeURIComponent(cleanId)}/cancel`, `${origin}/api/v1/navigation/cancel`]
    : [`${origin}/api/v1/navigation/cancel`];
  try {
    const res = await sendFirstSupported(
      transport,
      'POST',
      urls,
      JSON.stringify({ ...(cleanId ? { task_id: cleanId } : {}), reason, client_id: clientId }),
      4_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: '已取消导航' };
    }
    return { ok: false, message: formatNavStatusReason(extractErrorDetail(data)) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '取消失败' };
  }
}

export async function setLingtuTaskSpeedLimit(
  origin: string,
  taskId: string,
  maxSpeedMps: number,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const cleanId = taskId.trim();
  if (!cleanId) return { ok: false, message: '无活动任务可调速' };
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/navigation/tasks/${encodeURIComponent(cleanId)}/speed-limit`,
      JSON.stringify({ max_speed_mps: maxSpeedMps, speed_limit_mps: maxSpeedMps, client_id: DEFAULT_NAV_CLIENT_ID }),
      3_500,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: `已限速 ${maxSpeedMps.toFixed(1)} m/s` };
    }
    return { ok: false, message: formatNavStatusReason(extractErrorDetail(data)) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '限速设置失败' };
  }
}

export async function stopLingtuMotionAndNav(
  origin: string,
  taskId: string | null | undefined,
  reason = 'operator stop',
  clientId = DEFAULT_NAV_CLIENT_ID,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const stopReq = transport(
    'POST',
    `${origin}/api/v1/motion/stop`,
    JSON.stringify({ client_id: clientId, reason }),
    2_500,
  ).catch(() => ({ status: 0, body: '' }));
  const cancelReq = cancelLingtuTask(origin, taskId, reason, clientId, transport);
  const [stopRes, cancelRes] = await Promise.all([stopReq, cancelReq]);
  if (stopRes.status >= 200 && stopRes.status < 300) {
    return { ok: true, message: '已停止导航并刹停机身' };
  }
  return cancelRes;
}

export async function triggerLingtuGlobalRelocalize(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  mapName?: string | null,
): Promise<LingtuNavActionAck> {
  const cleanMap = (mapName ?? '').trim();
  try {
    let res: LingtuHttpResponse;
    if (cleanMap) {
      res = await transport(
        'POST',
        `${origin}/api/v1/localization/relocalizations`,
        JSON.stringify({ map_name: cleanMap, mode: 'global' }),
        GLOBAL_RELOCALIZE_TIMEOUT_MS,
      );
      if (res.status === 404 || res.status === 405 || res.status === 501) {
        res = await transport(
          'POST',
          `${origin}/api/v1/localization/relocalize`,
          JSON.stringify({ mode: 'global', client_id: DEFAULT_NAV_CLIENT_ID }),
          GLOBAL_RELOCALIZE_TIMEOUT_MS,
        );
      }
    } else {
      res = await transport(
        'POST',
        `${origin}/api/v1/localization/relocalize`,
        JSON.stringify({ mode: 'global', client_id: DEFAULT_NAV_CLIENT_ID }),
        GLOBAL_RELOCALIZE_TIMEOUT_MS,
      );
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      const taskId = nonEmptyString(data?.operation_id)
        ?? nonEmptyString(data?.job_id)
        ?? nonEmptyString(data?.request_id);
      return {
        ok: true,
        message: res.status === 202 ? '已提交全局重定位' : '已触发全局重定位',
        ...(taskId ? { taskId } : {}),
      };
    }
    return { ok: false, message: formatNavStatusReason(extractErrorDetail(data)) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '全局重定位失败' };
  }
}

export async function sendLingtuInitialPose(
  origin: string,
  pose: { x: number; y: number; z?: number | null; yaw: number },
  transport: LingtuControlTransport = createFetchTransport(),
  mapName?: string | null,
): Promise<LingtuNavActionAck> {
  const cleanMap = (mapName ?? '').trim();
  const z = finiteNumber(pose.z) ?? 0;
  const legacyPayload = {
    mode: 'seeded',
    x: pose.x,
    y: pose.y,
    z,
    yaw: pose.yaw,
    client_id: DEFAULT_NAV_CLIENT_ID,
  };
  try {
    let res: LingtuHttpResponse | null = null;
    if (cleanMap) {
      const pluralRes = await transport(
        'POST',
        `${origin}/api/v1/localization/relocalizations`,
        JSON.stringify({
          map_name: cleanMap,
          mode: 'seeded',
          initial_pose: {
            x: pose.x,
            y: pose.y,
            z,
            yaw: pose.yaw,
          },
        }),
        SEEDED_RELOCALIZE_TIMEOUT_MS,
      );
      if (pluralRes.status !== 404 && pluralRes.status !== 405 && pluralRes.status !== 501) {
        res = pluralRes;
      }
    }
    if (!res) {
      res = await sendFirstSupported(
        transport,
        'POST',
        [`${origin}/api/v1/localization/relocalize`, `${origin}/api/v1/localization/initial-pose`],
        JSON.stringify(legacyPayload),
        SEEDED_RELOCALIZE_TIMEOUT_MS,
      );
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: '已下发初始位姿校准' };
    }
    return { ok: false, message: formatNavStatusReason(extractErrorDetail(data)) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '初始位姿设置失败' };
  }
}

export async function readLingtuNoGoZones(
  origin: string,
  mapName: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuNoGoZone[]> {
  const clean = mapName.trim();
  if (!clean) return [];
  try {
    const res = await transport(
      'GET',
      `${origin}/api/v1/maps/${encodeURIComponent(clean)}/no_go`,
      null,
      4_000,
      options,
    );
    if (res.status < 200 || res.status >= 300) return [];
    return parseLingtuNoGoZones(JSON.parse(res.body));
  } catch {
    return [];
  }
}

export async function saveLingtuNoGoZone(
  origin: string,
  mapName: string,
  input: {
    id?: string;
    label?: string;
    cornerA?: { x: number; y: number; z?: number | null };
    cornerB?: { x: number; y: number; z?: number | null };
    points?: readonly { x: number; y: number; z?: number | null }[];
    expectedContentEpoch?: number | null;
  },
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const cleanMap = mapName.trim();
  if (!cleanMap) return { ok: false, message: '请先选定地图' };

  const polyVertices = Array.isArray(input.points)
    ? input.points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y))
    : [];
  const isPolygon = polyVertices.length >= 3;

  let minX: number;
  let maxX: number;
  let minY: number;
  let maxY: number;
  let baseZ: number;
  if (isPolygon) {
    minX = Infinity;
    maxX = -Infinity;
    minY = Infinity;
    maxY = -Infinity;
    let foundZ: number | null = null;
    for (const pt of polyVertices) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
      if (foundZ === null) foundZ = finiteNumber(pt.z);
    }
    baseZ = foundZ ?? 0;
  } else if (input.cornerA && input.cornerB) {
    minX = Math.min(input.cornerA.x, input.cornerB.x);
    maxX = Math.max(input.cornerA.x, input.cornerB.x);
    minY = Math.min(input.cornerA.y, input.cornerB.y);
    maxY = Math.max(input.cornerA.y, input.cornerB.y);
    baseZ = finiteNumber(input.cornerA.z) ?? finiteNumber(input.cornerB.z) ?? 0;
  } else {
    return { ok: false, message: '禁区顶点不足' };
  }

  if (Math.hypot(maxX - minX, maxY - minY) < 0.2) {
    return { ok: false, message: '禁区范围过小，请重新框选' };
  }
  const minZ = baseZ - 0.5;
  const maxZ = baseZ + 2.2;
  const regionId = (input.id ?? '').trim() || `nogo-${Date.now().toString(36)}`;
  const regionLabel = (input.label ?? '').trim() || '禁行区';
  const expectedEpoch = typeof input.expectedContentEpoch === 'number' && Number.isFinite(input.expectedContentEpoch) && input.expectedContentEpoch >= 0
    ? Math.round(input.expectedContentEpoch)
    : 0;
  const payloadObj: Record<string, unknown> = {
    region_id: regionId,
    region_label: regionLabel,
    expected_content_epoch: expectedEpoch,
    client_id: DEFAULT_NAV_CLIENT_ID,
    min_x: Number(minX.toFixed(3)),
    min_y: Number(minY.toFixed(3)),
    min_z: Number(minZ.toFixed(3)),
    max_x: Number(maxX.toFixed(3)),
    max_y: Number(maxY.toFixed(3)),
    max_z: Number(maxZ.toFixed(3)),
  };
  if (isPolygon) {
    payloadObj.region_kind = 'polygon';
    payloadObj.polygon = polyVertices.map(p => ({ x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)) }));
    payloadObj.points = polyVertices.map(p => [Number(p.x.toFixed(3)), Number(p.y.toFixed(3))]);
  }
  const body = JSON.stringify(payloadObj);
  try {
    const res = await transport(
      'PUT',
      `${origin}/api/v1/maps/${encodeURIComponent(cleanMap)}/no_go`,
      body,
      5_000,
    );
    const data = parseJson(res.body);
    const nextEpoch = parsePositiveEpoch(
      data?.content_epoch ?? asRecord(data?.map)?.content_epoch ?? asRecord(data?.result)?.content_epoch,
    );
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return {
        ok: true,
        message: `已添加禁区「${regionLabel}」`,
        ...(nextEpoch !== null ? { contentEpoch: nextEpoch } : {}),
      };
    }
    if (isEpochMismatchError(res.status, data)) {
      return {
        ok: false,
        message: '地图已更新，请重试',
        ...(nextEpoch !== null ? { contentEpoch: nextEpoch } : {}),
      };
    }
    const detail = extractErrorDetail(data);
    return {
      ok: false,
      message: detail ? formatNavStatusReason(detail) : formatLingtuError(res.status, null),
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '保存禁区失败' };
  }
}

export async function deleteLingtuNoGoZone(
  origin: string,
  mapName: string,
  regionId: string,
  expectedContentEpoch?: number | null,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const cleanMap = mapName.trim();
  const cleanId = regionId.trim();
  if (!cleanMap || !cleanId) return { ok: false, message: '无效禁区' };
  const epochQuery = typeof expectedContentEpoch === 'number' && Number.isFinite(expectedContentEpoch) && expectedContentEpoch >= 0
    ? `?expected_content_epoch=${Math.round(expectedContentEpoch)}`
    : '';
  try {
    const res = await sendFirstSupported(
      transport,
      'DELETE',
      [
        `${origin}/api/v1/maps/${encodeURIComponent(cleanMap)}/no_go/${encodeURIComponent(cleanId)}${epochQuery}`,
        `${origin}/api/v1/maps/${encodeURIComponent(cleanMap)}/no_go?region_id=${encodeURIComponent(cleanId)}${epochQuery ? `&expected_content_epoch=${Math.round(expectedContentEpoch!)}` : ''}`,
      ],
      null,
      4_500,
    );
    const data = parseJson(res.body);
    const nextEpoch = parsePositiveEpoch(
      data?.content_epoch ?? asRecord(data?.map)?.content_epoch ?? asRecord(data?.result)?.content_epoch,
    );
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return {
        ok: true,
        message: '已删除禁区',
        ...(nextEpoch !== null ? { contentEpoch: nextEpoch } : {}),
      };
    }
    if (isEpochMismatchError(res.status, data)) {
      return {
        ok: false,
        message: '地图已更新，请重试',
        ...(nextEpoch !== null ? { contentEpoch: nextEpoch } : {}),
      };
    }
    const detail = extractErrorDetail(data);
    return {
      ok: false,
      message: detail ? formatNavStatusReason(detail) : formatLingtuError(res.status, null),
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '删除禁区失败' };
  }
}

export async function readLingtuPois(
  origin: string,
  mapName: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuPoi[]> {
  const clean = mapName.trim();
  if (!clean) return [];
  try {
    const res = await sendFirstSupported(
      transport,
      'GET',
      [
        `${origin}/api/v1/maps/${encodeURIComponent(clean)}/pois`,
        `${origin}/api/v1/locations?map_name=${encodeURIComponent(clean)}`,
        `${origin}/api/v1/locations`,
      ],
      null,
      4_000,
      options,
    );
    if (res.status < 200 || res.status >= 300) return [];
    return parseLingtuPois(JSON.parse(res.body));
  } catch {
    return [];
  }
}

export async function saveLingtuPoi(
  origin: string,
  mapName: string,
  poi: { name: string; x: number; y: number; z?: number | null; yaw?: number | null },
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const cleanMap = mapName.trim();
  const cleanName = poi.name.trim();
  if (!cleanMap || !cleanName) return { ok: false, message: '地图或点位名称不能为空' };

  const z = finiteNumber(poi.z);
  const body = JSON.stringify({
    name: cleanName,
    label: cleanName,
    map_name: cleanMap,
    client_id: DEFAULT_NAV_CLIENT_ID,
    x: poi.x,
    y: poi.y,
    ...(z !== null ? { z } : {}),
    ...(typeof poi.yaw === 'number' && Number.isFinite(poi.yaw) ? { yaw: poi.yaw } : {}),
  });
  try {
    const res = await sendFirstSupported(
      transport,
      'POST',
      [
        `${origin}/api/v1/maps/${encodeURIComponent(cleanMap)}/pois`,
        `${origin}/api/v1/locations`,
      ],
      body,
      4_500,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: `已保存点位「${cleanName}」` };
    }
    const rawErr = extractErrorDetail(data);
    return { ok: false, message: rawErr ? formatNavStatusReason(rawErr) : formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '保存点位失败' };
  }
}

export async function deleteLingtuPoi(
  origin: string,
  mapName: string,
  poi: { id: string; name: string },
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const cleanMap = mapName.trim();
  if (!cleanMap) return { ok: false, message: '未选中地图' };
  try {
    const res = await sendFirstSupported(
      transport,
      'DELETE',
      [
        `${origin}/api/v1/maps/${encodeURIComponent(cleanMap)}/pois/${encodeURIComponent(poi.id)}`,
        `${origin}/api/v1/locations/${encodeURIComponent(poi.name)}`,
      ],
      null,
      4_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: `已删除点位「${poi.name}」` };
    }
    const rawErr = extractErrorDetail(data);
    return { ok: false, message: rawErr ? formatNavStatusReason(rawErr) : formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '删除点位失败' };
  }
}

function normalizeLoopMode(raw: unknown, fallbackLoopCount: number): LingtuWaypointLoopMode {
  const text = (nonEmptyString(raw) ?? '').toLowerCase();
  if (text === 'loop' || text === 'repeat' || text === 'patrol') return 'loop';
  if (text === 'ping_pong' || text === 'pingpong' || text === 'shuttle' || text === 'round_trip') return 'ping_pong';
  if (text === 'return_home' || text === 'return' || text === 'home') return 'return_home';
  if (text === 'once') return 'once';
  return fallbackLoopCount === 0 || fallbackLoopCount > 1 ? 'loop' : 'once';
}

function sanitizeSafePointId(rawId: string | undefined, index: number): string {
  const candidate = (rawId ?? '').trim();
  if (candidate && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(candidate)) {
    return candidate;
  }
  return `point-${index + 1}`;
}

export function parseLingtuInspectionRoute(payload: unknown): LingtuInspectionRoute | null {
  const rec = asRecord(payload);
  if (!rec) return null;
  const id = nonEmptyString(rec.id) ?? nonEmptyString(rec.route_id);
  const name = nonEmptyString(rec.name) ?? id;
  if (!id || !name) return null;

  const rawPoints = Array.isArray(rec.points) ? rec.points : [];
  const points: LingtuInspectionPoint[] = [];
  for (let idx = 0; idx < rawPoints.length; idx += 1) {
    const pt = asRecord(rawPoints[idx]);
    if (!pt) continue;
    const x = finiteNumber(pt.x);
    const y = finiteNumber(pt.y);
    if (x === null || y === null) continue;
    const z = finiteNumber(pt.z) ?? 0;
    const yaw = finiteNumber(pt.yaw);
    const tolerance = finiteNumber(pt.tolerance) ?? finiteNumber(pt.position_tolerance_m) ?? 0.35;
    const dwell = finiteNumber(pt.dwell) ?? finiteNumber(pt.dwell_s) ?? 0;
    const label = nonEmptyString(pt.label) ?? nonEmptyString(pt.name) ?? undefined;
    const passThrough = typeof pt.pass_through === 'boolean'
      ? pt.pass_through
      : typeof pt.passThrough === 'boolean'
        ? pt.passThrough
        : undefined;
    const maxSpeedMps = finiteNumber(pt.max_speed_mps);
    points.push({
      id: nonEmptyString(pt.id) ?? `point-${idx + 1}`,
      ...(label ? { label } : {}),
      x,
      y,
      z,
      yaw,
      tolerance,
      dwell,
      ...(passThrough !== undefined ? { passThrough } : {}),
      ...(maxSpeedMps !== null && maxSpeedMps > 0 ? { maxSpeedMps } : {}),
      action: typeof pt.action === 'string' ? pt.action : '',
      enabled: pt.enabled !== false,
    });
  }

  const rawEpoch = finiteNumber(rec.map_content_epoch) ?? 0;
  const rawRev = finiteNumber(rec.revision) ?? 1;
  const rawLoops = finiteNumber(rec.loop_count) ?? 1;
  const loopCount = Math.max(0, Math.round(rawLoops));
  const loopMode = normalizeLoopMode(rec.loop_mode, loopCount);
  const defaultSpeedMps = finiteNumber(rec.default_speed_mps);
  const rawRetries = finiteNumber(rec.max_retries) ?? 0;

  return {
    id,
    name,
    mapId: nonEmptyString(rec.map_id) ?? '',
    mapContentEpoch: rawEpoch >= 0 ? Math.round(rawEpoch) : 0,
    revision: Math.max(1, Math.round(rawRev)),
    loopMode,
    loopCount,
    ...(defaultSpeedMps !== null && defaultSpeedMps > 0 ? { defaultSpeedMps } : {}),
    failurePolicy: nonEmptyString(rec.failure_policy) ?? 'stop',
    maxRetries: Math.max(0, Math.round(rawRetries)),
    points,
  };
}

export function parseLingtuInspectionStatus(payload: unknown): LingtuInspectionStatus | null {
  const obj = asRecord(payload);
  if (!obj) return null;
  const st = asRecord(obj.status) ?? obj;
  const state = (nonEmptyString(st.state) ?? 'idle').toLowerCase();
  const active = !['', 'idle', 'completed', 'succeeded', 'cancelled', 'failed', 'error'].includes(state);
  const paused = state === 'paused';
  return {
    state,
    active,
    paused,
    taskId: nonEmptyString(st.task_id),
    routeId: nonEmptyString(st.route_id),
    mapId: nonEmptyString(st.map_id),
    pointIndex: Math.max(0, Math.round(finiteNumber(st.point_index) ?? 0)),
    pointCount: Math.max(0, Math.round(finiteNumber(st.point_count) ?? 0)),
    loopIndex: Math.max(0, Math.round(finiteNumber(st.loop_index) ?? 0)),
    reason: nonEmptyString(st.reason),
  };
}

export async function readLingtuInspectionRoutes(
  origin: string,
  mapName: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuInspectionRoute[]> {
  const clean = mapName.trim();
  if (!clean) return [];
  try {
    const res = await transport(
      'GET',
      `${origin}/api/v1/inspection/routes?map_id=${encodeURIComponent(clean)}`,
      null,
      4_500,
      options,
    );
    if (res.status < 200 || res.status >= 300) return [];
    const parsed = parseJson(res.body);
    const arr = Array.isArray(parsed?.routes) ? parsed.routes : [];
    return arr.map(parseLingtuInspectionRoute).filter((item): item is LingtuInspectionRoute => Boolean(item));
  } catch {
    return [];
  }
}

export async function saveLingtuInspectionRoute(
  origin: string,
  input: {
    id?: string;
    name: string;
    mapId: string;
    mapContentEpoch?: number | null;
    revision?: number;
    loopMode?: LingtuWaypointLoopMode;
    loopCount?: number;
    defaultSpeedMps?: number | null;
    failurePolicy?: LingtuWaypointFailurePolicy;
    maxRetries?: number;
    points: readonly {
      id?: string;
      label?: string;
      x: number;
      y: number;
      z?: number | null;
      yaw?: number | null;
      tolerance?: number | null;
      dwell?: number | null;
      passThrough?: boolean;
      maxSpeedMps?: number | null;
      enabled?: boolean;
    }[];
  },
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuInspectionRouteAck> {
  const cleanMap = input.mapId.trim();
  const cleanName = input.name.trim();
  if (!cleanMap || !cleanName) return { ok: false, message: '地图或路线名称不能为空' };
  if (input.points.length < 2) return { ok: false, message: '多点路线至少需要 2 个航点' };

  const routeId = (input.id ?? '').trim() || `route-${Date.now().toString(36)}`;
  const epoch = typeof input.mapContentEpoch === 'number' && Number.isFinite(input.mapContentEpoch) && input.mapContentEpoch >= 0
    ? Math.round(input.mapContentEpoch)
    : 0;
  const failurePolicy: LingtuWaypointFailurePolicy =
    input.failurePolicy === 'skip' || input.failurePolicy === 'retry' ? input.failurePolicy : 'stop';
  const maxRetries = typeof input.maxRetries === 'number' && Number.isFinite(input.maxRetries)
    ? Math.max(0, Math.round(input.maxRetries))
    : (failurePolicy === 'retry' ? 2 : 0);
  const rawLoopCount = typeof input.loopCount === 'number' && Number.isFinite(input.loopCount)
    ? Math.max(0, Math.round(input.loopCount))
    : 1;
  const loopMode: LingtuWaypointLoopMode = input.loopMode ?? (rawLoopCount === 0 || rawLoopCount > 1 ? 'loop' : 'once');
  const loopCount = loopMode === 'loop' || loopMode === 'ping_pong' ? rawLoopCount : 1;
  const defaultSpeedMps = finiteNumber(input.defaultSpeedMps);
  const payload: Record<string, unknown> = {
    id: routeId,
    name: cleanName,
    map_id: cleanMap,
    map_content_epoch: epoch,
    revision: Math.max(1, Math.round(input.revision ?? 1)),
    loop_mode: loopMode,
    loop_count: loopCount,
    ...(defaultSpeedMps !== null && defaultSpeedMps > 0 ? { default_speed_mps: defaultSpeedMps } : {}),
    failure_policy: failurePolicy,
    max_retries: maxRetries,
    client_id: DEFAULT_NAV_CLIENT_ID,
    points: input.points.map((pt, idx) => {
      const z = finiteNumber(pt.z);
      const yaw = finiteNumber(pt.yaw);
      const dwell = Math.max(0, finiteNumber(pt.dwell) ?? 0);
      const tolerance = finiteNumber(pt.tolerance) ?? 0.35;
      const passThrough = typeof pt.passThrough === 'boolean'
        ? (pt.passThrough && dwell <= 0 && yaw === null)
        : (dwell <= 0 && yaw === null && idx < input.points.length - 1);
      const maxSpeed = finiteNumber(pt.maxSpeedMps);
      const label = nonEmptyString(pt.label);
      return {
        id: sanitizeSafePointId(pt.id, idx),
        ...(label ? { label } : {}),
        x: pt.x,
        y: pt.y,
        ...(z !== null ? { z } : {}),
        yaw,
        tolerance,
        position_tolerance_m: tolerance,
        dwell: passThrough ? 0 : dwell,
        dwell_s: passThrough ? 0 : dwell,
        pass_through: passThrough,
        ...(maxSpeed !== null && maxSpeed > 0 ? { max_speed_mps: maxSpeed } : {}),
        action: '',
        enabled: pt.enabled !== false,
      };
    }),
  };

  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/inspection/routes`,
      JSON.stringify(payload),
      5_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      const saved = parseLingtuInspectionRoute(data?.route ?? payload);
      return { ok: true, message: `路线「${cleanName}」已保存`, route: saved };
    }
    const rawErr = extractErrorDetail(data);
    return { ok: false, message: rawErr ? formatNavStatusReason(rawErr) : formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '保存路线失败' };
  }
}

export async function deleteLingtuInspectionRoute(
  origin: string,
  routeId: string,
  mapName?: string | null,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const cleanId = routeId.trim();
  if (!cleanId) return { ok: false, message: '无效路线' };
  const suffix = mapName && mapName.trim() ? `?map_id=${encodeURIComponent(mapName.trim())}` : '';
  try {
    const res = await transport(
      'DELETE',
      `${origin}/api/v1/inspection/routes/${encodeURIComponent(cleanId)}${suffix}`,
      null,
      4_500,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: '已删除路线' };
    }
    const rawErr = extractErrorDetail(data);
    return { ok: false, message: rawErr ? formatNavStatusReason(rawErr) : formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '删除路线失败' };
  }
}

export async function startLingtuInspectionTask(
  origin: string,
  params: { routeId: string; mapId: string; revision?: number; clientId?: string },
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const cleanRoute = params.routeId.trim();
  const cleanMap = params.mapId.trim();
  if (!cleanRoute || !cleanMap) return { ok: false, message: '请先选定地图与路线' };

  const clientId = params.clientId ?? DEFAULT_NAV_CLIENT_ID;
  const leaseRes = await acquireLingtuLease(origin, clientId, 180, transport);
  if (!leaseRes.ok) return leaseRes;

  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/inspection/tasks`,
      JSON.stringify({
        route_id: cleanRoute,
        map_id: cleanMap,
        revision: Math.max(1, Math.round(params.revision ?? 1)),
        client_id: clientId,
        request_id: `inspection_start_${Date.now().toString(36)}`,
      }),
      6_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      return {
        ok: true,
        message: '多点路线任务已下发',
        taskId: nonEmptyString(data?.task_id) ?? nonEmptyString(asRecord(data?.task)?.task_id),
      };
    }
    const detail = extractErrorDetail(data);
    return { ok: false, message: detail ? formatNavStatusReason(detail) : formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '启动多点路线失败' };
  }
}

export async function readLingtuInspectionStatus(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuInspectionStatus | null> {
  try {
    const res = await transport('GET', `${origin}/api/v1/inspection/status`, null, 2_500, options);
    if (res.status < 200 || res.status >= 300) return null;
    return parseLingtuInspectionStatus(parseJson(res.body));
  } catch {
    return null;
  }
}

async function postInspectionTaskAction(
  origin: string,
  taskId: string | null | undefined,
  action: 'pause' | 'resume' | 'cancel',
  reason: string,
  successMsg: string,
  failMsg: string,
  transport: LingtuControlTransport,
): Promise<LingtuNavActionAck> {
  const cleanId = (taskId ?? '').trim();
  if (!cleanId) return { ok: false, message: '当前无活动的多点路线任务' };
  if (action === 'resume') {
    await acquireLingtuLease(origin, DEFAULT_NAV_CLIENT_ID, 180, transport);
  }
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/inspection/tasks/${encodeURIComponent(cleanId)}/${action}`,
      JSON.stringify({
        reason,
        client_id: DEFAULT_NAV_CLIENT_ID,
        request_id: `inspection_${action}_${Date.now().toString(36)}`,
      }),
      4_500,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      return { ok: true, message: successMsg, taskId: cleanId };
    }
    return { ok: false, message: formatNavStatusReason(extractErrorDetail(data)) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : failMsg };
  }
}

export function pauseLingtuInspectionTask(
  origin: string,
  taskId: string | null | undefined,
  reason = 'operator_pause',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  return postInspectionTaskAction(origin, taskId, 'pause', reason, '多点路线已暂停', '暂停路线失败', transport);
}

export function resumeLingtuInspectionTask(
  origin: string,
  taskId: string | null | undefined,
  reason = 'operator_resume',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  return postInspectionTaskAction(origin, taskId, 'resume', reason, '多点路线已恢复', '恢复路线失败', transport);
}

export function cancelLingtuInspectionTask(
  origin: string,
  taskId: string | null | undefined,
  reason = 'operator_cancel',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  return postInspectionTaskAction(origin, taskId, 'cancel', reason, '已取消多点路线', '取消路线失败', transport);
}

// --- Native Continuous Multi-Point Waypoint Engine (aligned with LingTu /api/v1/navigation/waypoints/*) ---

const ACTIVE_WAYPOINT_STATES = new Set([
  'PLANNING',
  'RUNNING',
  'EXECUTING',
  'DWELLING',
  'PAUSED',
  'WAITING_NEXT_LOOP',
  'RECOVERING',
]);

export function formatWaypointMissionStateLabel(state: string | null | undefined): string {
  switch ((state ?? '').trim().toUpperCase()) {
    case 'PLANNING': return '规划中';
    case 'RUNNING':
    case 'EXECUTING': return '多点导航中';
    case 'DWELLING': return '点位停留中';
    case 'RECOVERING': return '避障恢复中';
    case 'WAITING_NEXT_LOOP': return '等待下轮';
    case 'PAUSED': return '多点已暂停';
    case 'SUCCEEDED':
    case 'COMPLETED': return '多点已完成';
    case 'FAILED': return '执行失败';
    case 'CANCELLED':
    case 'CANCELED': return '已取消';
    default: return '多点导航中';
  }
}

export function formatWaypointLoopModeLabel(mode: string | null | undefined): string {
  switch ((mode ?? '').trim().toLowerCase()) {
    case 'loop': return '循环';
    case 'ping_pong': return '往返';
    case 'return_home': return '返航';
    default: return '单次';
  }
}

export function parseLingtuWaypointMissionStatus(payload: unknown): LingtuWaypointMissionStatus | null {
  const root = asRecord(payload);
  if (!root) return null;
  const rec = asRecord(root.mission) ?? root;
  const state = (nonEmptyString(rec.state) ?? '').toUpperCase();
  const taskId = nonEmptyString(rec.task_id) ?? '';
  if (!state && !taskId) return null;

  const rawWaypoints = Array.isArray(rec.waypoints) ? rec.waypoints : [];
  const waypoints: LingtuWaypointDraftPoint[] = [];
  for (let idx = 0; idx < rawWaypoints.length; idx += 1) {
    const item = asRecord(rawWaypoints[idx]);
    if (!item) continue;
    const x = finiteNumber(item.x);
    const y = finiteNumber(item.y);
    if (x === null || y === null) continue;
    const z = finiteNumber(item.z) ?? 0;
    const yaw = finiteNumber(item.yaw);
    const dwell = finiteNumber(item.dwell_s) ?? finiteNumber(item.dwell) ?? 0;
    const tolerance = finiteNumber(item.acceptance_radius_m) ?? finiteNumber(item.tolerance);
    const maxSpeedMps = finiteNumber(item.max_speed_mps);
    waypoints.push({
      id: nonEmptyString(item.id) ?? `wp-${idx + 1}`,
      label: nonEmptyString(item.label) ?? String(idx + 1),
      x,
      y,
      z,
      yaw,
      dwell,
      tolerance,
      maxSpeedMps,
      passThrough: typeof item.pass_through === 'boolean' ? item.pass_through : undefined,
      enabled: item.enabled !== false,
    });
  }

  const active = typeof rec.active === 'boolean'
    ? rec.active
    : ACTIVE_WAYPOINT_STATES.has(state);
  const paused = state === 'PAUSED';
  const waypointCount = Math.max(
    waypoints.length,
    Math.round(finiteNumber(rec.waypoint_count) ?? 0),
  );

  return {
    active,
    paused,
    taskId,
    state: state || 'IDLE',
    loopMode: nonEmptyString(rec.loop_mode) ?? 'once',
    loopCount: Math.max(0, Math.round(finiteNumber(rec.loop_count) ?? 1)),
    currentLoop: Math.max(0, Math.round(finiteNumber(rec.current_loop) ?? 0)),
    waypointCount,
    completedWaypoints: Math.max(0, Math.round(finiteNumber(rec.completed_waypoints) ?? 0)),
    skippedWaypoints: Math.max(0, Math.round(finiteNumber(rec.skipped_waypoints) ?? 0)),
    currentIndex: Math.max(0, Math.round(finiteNumber(rec.current_index) ?? 0)),
    reverseLeg: Boolean(rec.reverse_leg),
    returningHome: Boolean(rec.returning_home),
    currentWaypointId: nonEmptyString(rec.current_waypoint_id) ?? '',
    currentWaypointLabel: nonEmptyString(rec.current_waypoint_label) ?? '',
    remainingDistanceM: Math.max(0, finiteNumber(rec.remaining_distance_m) ?? 0),
    dwellRemainingS: Math.max(0, finiteNumber(rec.dwell_remaining_s) ?? 0),
    reason: nonEmptyString(rec.reason),
    waypoints,
    updatedAt: finiteNumber(rec.updated_at) ?? finiteNumber(root.ts) ?? 0,
  };
}

function weightedWaypointDist(
  a: { x: number; y: number; z?: number | null },
  b: { x: number; y: number; z?: number | null },
): number {
  const az = finiteNumber(a.z) ?? 0;
  const bz = finiteNumber(b.z) ?? 0;
  const dz = (bz - az) * 2.5;
  return Math.hypot(b.x - a.x, b.y - a.y, dz);
}

/**
 * Nearest-neighbor + 2-opt TSP route order optimizer with 2.5x vertical elevation weight
 * (mirrors LingTu Web `optimizeRouteDraftOrder`).
 */
export function optimizeWaypointOrder<T extends { x: number; y: number; z?: number | null }>(
  points: readonly T[],
  start?: { x: number; y: number; z?: number | null } | null,
  closedLoop = false,
): T[] {
  if (points.length <= 2) return [...points];
  const origin = start && Number.isFinite(start.x) && Number.isFinite(start.y)
    ? { x: start.x, y: start.y, z: finiteNumber(start.z) ?? 0 }
    : points[0];
  const remaining = points.map((_, idx) => idx);
  const order: number[] = [];
  let cur: { x: number; y: number; z?: number | null } = origin;
  while (remaining.length > 0) {
    let bestPos = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const d = weightedWaypointDist(cur, points[remaining[i]]);
      if (d < bestDist) {
        bestDist = d;
        bestPos = i;
      }
    }
    const chosen = remaining.splice(bestPos, 1)[0];
    order.push(chosen);
    cur = points[chosen];
  }
  const routeCost = (seq: number[]) => {
    let total = weightedWaypointDist(origin, points[seq[0]]);
    for (let i = 1; i < seq.length; i += 1) {
      total += weightedWaypointDist(points[seq[i - 1]], points[seq[i]]);
    }
    if (closedLoop && seq.length > 1) {
      total += weightedWaypointDist(points[seq[seq.length - 1]], origin);
    }
    return total;
  };
  let bestCost = routeCost(order);
  for (let pass = 0; pass < 16; pass += 1) {
    let improved = false;
    for (let i = 0; i < order.length - 1; i += 1) {
      for (let j = i + 1; j < order.length; j += 1) {
        const candidate = [
          ...order.slice(0, i),
          ...order.slice(i, j + 1).reverse(),
          ...order.slice(j + 1),
        ];
        const cost = routeCost(candidate);
        if (cost + 1e-4 < bestCost) {
          order.splice(0, order.length, ...candidate);
          bestCost = cost;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return order.map(idx => points[idx]);
}

export function buildWaypointMissionItems(
  points: readonly LingtuWaypointDraftPoint[],
  defaultRadiusM = 0.4,
  defaultSpeedMps: number | null = null,
): LingtuWaypointMissionItem[] {
  const enabled = points.filter(point => point.enabled !== false);
  return enabled.map((point, index) => {
    const dwell = Math.max(0, finiteNumber(point.dwell) ?? 0);
    const yaw = finiteNumber(point.yaw);
    const hasYaw = yaw !== null;
    const isLast = index === enabled.length - 1;
    const explicitPassThrough = typeof point.passThrough === 'boolean' ? point.passThrough : undefined;
    const passThrough = explicitPassThrough !== undefined
      ? (explicitPassThrough && dwell <= 0 && !hasYaw)
      : (!isLast && dwell <= 0 && !hasYaw);
    const z = finiteNumber(point.z);
    return {
      id: sanitizeSafePointId(point.id, index),
      label: nonEmptyString(point.label) ?? String(index + 1),
      x: point.x,
      y: point.y,
      ...(z !== null ? { z } : {}),
      yaw: hasYaw ? yaw : null,
      acceptance_radius_m: finiteNumber(point.tolerance) ?? defaultRadiusM,
      max_speed_mps: finiteNumber(point.maxSpeedMps) ?? defaultSpeedMps,
      dwell_s: passThrough ? 0 : dwell,
      pass_through: passThrough,
    };
  });
}

export async function previewLingtuMultiPlan(
  origin: string,
  input: {
    waypoints: readonly LingtuWaypointDraftPoint[];
    acceptanceRadiusM?: number;
    optimizeOrder?: boolean;
    closedLoop?: boolean;
    timeoutS?: number;
  },
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuMultiPlanPreview> {
  const items = buildWaypointMissionItems(input.waypoints, input.acceptanceRadiusM ?? 0.4);
  if (items.length === 0) {
    return {
      ok: false,
      supported: true,
      feasible: false,
      startValid: true,
      reason: '至少需要 1 个航点',
      elapsedMs: 0,
      totalDistanceM: 0,
      orderedIndices: [],
      legs: [],
      path: [],
    };
  }
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/navigation/plan/multi`,
      JSON.stringify({
        waypoints: items,
        acceptance_radius_m: input.acceptanceRadiusM ?? 0.4,
        optimize_order: Boolean(input.optimizeOrder),
        closed_loop: Boolean(input.closedLoop),
        timeout_s: input.timeoutS ?? 5.0,
      }),
      6_000,
      options,
    );
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      return {
        ok: false,
        supported: false,
        feasible: true,
        startValid: true,
        reason: null,
        elapsedMs: 0,
        totalDistanceM: computePolylineDistanceM(items) ?? 0,
        orderedIndices: items.map((_, i) => i),
        legs: [],
        path: [],
      };
    }
    const data = parseJson(res.body);
    if (res.status < 200 || res.status >= 300 || !data) {
      return {
        ok: false,
        supported: true,
        feasible: false,
        startValid: true,
        reason: formatNavStatusReason(extractErrorDetail(data)),
        elapsedMs: 0,
        totalDistanceM: 0,
        orderedIndices: [],
        legs: [],
        path: [],
      };
    }
    const rawLegs = Array.isArray(data.legs) ? data.legs : [];
    const legs: LingtuMultiPlanLeg[] = [];
    for (let i = 0; i < rawLegs.length; i += 1) {
      const leg = asRecord(rawLegs[i]);
      if (!leg) continue;
      legs.push({
        legIndex: Math.max(0, Math.round(finiteNumber(leg.leg_index) ?? i)),
        feasible: leg.feasible !== false,
        reason: nonEmptyString(leg.reason),
        distanceM: Math.max(0, finiteNumber(leg.distance_m) ?? 0),
        pathStartIndex: Math.max(0, Math.round(finiteNumber(leg.path_start_index) ?? 0)),
        pathCount: Math.max(0, Math.round(finiteNumber(leg.path_count) ?? 0)),
      });
    }
    const path = parsePointArray(data.path);
    const orderedIndices = Array.isArray(data.ordered_indices)
      ? data.ordered_indices.filter((v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0)
      : items.map((_, i) => i);
    const totalDistanceM = finiteNumber(data.total_distance_m) ?? computePolylineDistanceM(path) ?? 0;
    const feasible = data.feasible !== false;
    return {
      ok: data.ok !== false,
      supported: true,
      feasible,
      startValid: data.start_valid !== false,
      reason: nonEmptyString(data.reason) ? formatNavStatusReason(nonEmptyString(data.reason)) : null,
      elapsedMs: Math.max(0, finiteNumber(data.elapsed_ms) ?? 0),
      totalDistanceM,
      orderedIndices,
      legs,
      path,
    };
  } catch (error) {
    return {
      ok: false,
      supported: true,
      feasible: false,
      startValid: true,
      reason: error instanceof Error ? error.message : '路线预演失败',
      elapsedMs: 0,
      totalDistanceM: 0,
      orderedIndices: [],
      legs: [],
      path: [],
    };
  }
}

export async function readLingtuWaypointMission(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<{ supported: boolean; mission: LingtuWaypointMissionStatus | null }> {
  try {
    const res = await transport('GET', `${origin}/api/v1/navigation/waypoints`, null, 2_500, options);
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      return { supported: false, mission: null };
    }
    if (res.status < 200 || res.status >= 300) {
      return { supported: true, mission: null };
    }
    const data = parseJson(res.body);
    if (!data || data.mission === null || data.mission === undefined) {
      return { supported: true, mission: null };
    }
    return { supported: true, mission: parseLingtuWaypointMissionStatus(data) };
  } catch {
    return { supported: true, mission: null };
  }
}

export async function startLingtuWaypointMission(
  origin: string,
  input: {
    waypoints: readonly LingtuWaypointDraftPoint[];
    loopMode?: LingtuWaypointLoopMode;
    loopCount?: number;
    failurePolicy?: LingtuWaypointFailurePolicy;
    maxRetries?: number;
    defaultSpeedMps?: number | null;
    defaultRadiusM?: number;
    passThrough?: boolean;
    optimizeOrder?: boolean;
    clientId?: string;
    reason?: string;
  },
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuWaypointMissionAck> {
  const defaultRadiusM = finiteNumber(input.defaultRadiusM) ?? 0.4;
  const defaultSpeedMps = finiteNumber(input.defaultSpeedMps);
  const items = buildWaypointMissionItems(input.waypoints, defaultRadiusM, defaultSpeedMps);
  if (items.length === 0) {
    return { ok: false, supported: true, message: '至少需要 1 个航点' };
  }

  const clientId = input.clientId ?? DEFAULT_NAV_CLIENT_ID;
  const leaseRes = await acquireLingtuLease(origin, clientId, 180, transport);
  if (!leaseRes.ok) {
    return { ok: false, supported: true, message: leaseRes.message };
  }

  const loopMode: LingtuWaypointLoopMode = input.loopMode ?? 'once';
  const loopCount = loopMode === 'loop' || loopMode === 'ping_pong'
    ? Math.max(0, Math.round(input.loopCount ?? 1))
    : 1;
  const failurePolicy: LingtuWaypointFailurePolicy = input.failurePolicy ?? 'stop';
  const maxRetries = typeof input.maxRetries === 'number' && Number.isFinite(input.maxRetries)
    ? Math.max(0, Math.round(input.maxRetries))
    : (failurePolicy === 'retry' ? 2 : 0);

  const body: Record<string, unknown> = {
    waypoints: items,
    loop_mode: loopMode,
    loop_count: loopCount,
    failure_policy: failurePolicy,
    max_retries: maxRetries,
    default_radius_m: defaultRadiusM,
    pass_through: input.passThrough !== false,
    optimize_order: Boolean(input.optimizeOrder),
    client_id: clientId,
    request_id: `wpreq-${Date.now().toString(36)}`,
    reason: input.reason ?? 'operator_start',
  };
  if (defaultSpeedMps !== null && defaultSpeedMps > 0) {
    body.default_speed_mps = defaultSpeedMps;
  }

  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/navigation/waypoints`,
      JSON.stringify(body),
      6_000,
    );
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      return { ok: false, supported: false, message: '当前设备暂不支持连续多点任务' };
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      const mission = parseLingtuWaypointMissionStatus(data);
      const taskId = nonEmptyString(data?.task_id) ?? mission?.taskId ?? null;
      return { ok: true, supported: true, message: '多点导航已开始', taskId, mission };
    }
    const detail = extractErrorDetail(data);
    return {
      ok: false,
      supported: true,
      message: detail ? formatNavStatusReason(detail) : formatLingtuError(res.status, null),
    };
  } catch (error) {
    return {
      ok: false,
      supported: true,
      message: error instanceof Error ? error.message : '启动多点导航失败',
    };
  }
}

export async function appendLingtuWaypoints(
  origin: string,
  waypoints: readonly LingtuWaypointDraftPoint[],
  options?: { passThrough?: boolean; clientId?: string; reason?: string; defaultRadiusM?: number },
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuWaypointMissionAck> {
  const items = buildWaypointMissionItems(waypoints, options?.defaultRadiusM ?? 0.4);
  if (items.length === 0) return { ok: false, supported: true, message: '无效追点坐标' };
  const clientId = options?.clientId ?? DEFAULT_NAV_CLIENT_ID;
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/navigation/waypoints/append`,
      JSON.stringify({
        waypoints: items,
        pass_through: options?.passThrough ?? false,
        client_id: clientId,
        request_id: `wpapp-${Date.now().toString(36)}`,
        reason: options?.reason ?? 'operator_append',
      }),
      4_500,
    );
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      return { ok: false, supported: false, message: '不支持途中追点' };
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      return {
        ok: true,
        supported: true,
        message: '已追加航点',
        taskId: nonEmptyString(data?.task_id),
        mission: parseLingtuWaypointMissionStatus(data),
      };
    }
    const detail = extractErrorDetail(data);
    return { ok: false, supported: true, message: detail ? formatNavStatusReason(detail) : formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, supported: true, message: error instanceof Error ? error.message : '追点失败' };
  }
}

async function postWaypointControl(
  origin: string,
  action: 'skip' | 'jump' | 'pause' | 'resume' | 'cancel',
  payload: Record<string, unknown>,
  successMsg: string,
  failMsg: string,
  requireLease: boolean,
  transport: LingtuControlTransport,
): Promise<LingtuWaypointMissionAck> {
  const clientId = typeof payload.client_id === 'string' && payload.client_id ? payload.client_id : DEFAULT_NAV_CLIENT_ID;
  if (requireLease) {
    await acquireLingtuLease(origin, clientId, 180, transport);
  }
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/navigation/waypoints/${action}`,
      JSON.stringify({
        client_id: clientId,
        request_id: `wpctl-${action}-${Date.now().toString(36)}`,
        ...payload,
      }),
      4_500,
    );
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      return { ok: false, supported: false, message: failMsg };
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      return {
        ok: true,
        supported: true,
        message: successMsg,
        taskId: nonEmptyString(data?.task_id),
        mission: parseLingtuWaypointMissionStatus(data),
      };
    }
    const detail = extractErrorDetail(data);
    return { ok: false, supported: true, message: detail ? formatNavStatusReason(detail) : formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, supported: true, message: error instanceof Error ? error.message : failMsg };
  }
}

export function skipLingtuWaypoint(
  origin: string,
  reason = 'operator_skip',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuWaypointMissionAck> {
  return postWaypointControl(origin, 'skip', { reason }, '已跳过当前点', '跳过失败', false, transport);
}

export function jumpLingtuWaypoint(
  origin: string,
  targetIndex: number,
  reason = 'operator_jump',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuWaypointMissionAck> {
  const idx = Math.max(0, Math.round(targetIndex));
  return postWaypointControl(origin, 'jump', { target_index: idx, reason }, `前往第 ${idx + 1} 点`, '切换航点失败', true, transport);
}

export function pauseLingtuWaypointMission(
  origin: string,
  reason = 'operator_pause',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuWaypointMissionAck> {
  return postWaypointControl(origin, 'pause', { reason }, '多点导航已暂停', '暂停失败', false, transport);
}

export function resumeLingtuWaypointMission(
  origin: string,
  reason = 'operator_resume',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuWaypointMissionAck> {
  return postWaypointControl(origin, 'resume', { reason }, '多点导航已恢复', '恢复失败', true, transport);
}

export function cancelLingtuWaypointMission(
  origin: string,
  reason = 'operator_cancel',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuWaypointMissionAck> {
  return postWaypointControl(origin, 'cancel', { reason }, '已取消多点导航', '取消失败', false, transport);
}

// --- Autonomous & Directed Exploration (aligned with LingTu /api/v1/exploration/* & /api/v1/explore/directed) ---

export function parseLingtuExplorationStatus(payload: unknown): LingtuExplorationStatus | null {
  const obj = asRecord(payload);
  if (!obj) return null;
  const tare = asRecord(obj.tare);
  const nestedExp = asRecord(obj.exploration);
  const exploring = Boolean(obj.exploring ?? obj.active ?? nestedExp?.active);
  const blockers = Array.isArray(obj.blockers)
    ? obj.blockers.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  const frontierCount = finiteNumber(obj.frontier_count)
    ?? finiteNumber(obj.frontiers_count)
    ?? finiteNumber(tare?.frontier_count)
    ?? finiteNumber(tare?.frontiers)
    ?? finiteNumber(nestedExp?.frontier_count)
    ?? finiteNumber(nestedExp?.frontiers);
  return {
    available: obj.available !== false,
    backend: nonEmptyString(obj.backend) ?? 'tare',
    exploring,
    state: nonEmptyString(obj.state) ?? (exploring ? 'running' : 'idle'),
    runId: nonEmptyString(obj.run_id),
    frontierCount: frontierCount !== null ? Math.max(0, Math.round(frontierCount)) : null,
    canStart: obj.can_start !== false,
    blockers,
    reason: nonEmptyString(obj.reason),
  };
}

export async function readLingtuExplorationStatus(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuExplorationStatus | null> {
  try {
    const res = await sendFirstSupported(
      transport,
      'GET',
      [`${origin}/api/v1/exploration/status`, `${origin}/api/v1/explore/status`],
      null,
      2_500,
      options,
    );
    if (res.status < 200 || res.status >= 300) return null;
    return parseLingtuExplorationStatus(parseJson(res.body));
  } catch {
    return null;
  }
}

export async function startLingtuExploration(
  origin: string,
  options?: { mapId?: string | null; route?: string; clientId?: string; reason?: string },
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const clientId = options?.clientId ?? DEFAULT_NAV_CLIENT_ID;
  const leaseRes = await acquireLingtuLease(origin, clientId, 180, transport);
  if (!leaseRes.ok) return leaseRes;
  try {
    const res = await sendFirstSupported(
      transport,
      'POST',
      [`${origin}/api/v1/exploration/start`, `${origin}/api/v1/explore/start`],
      JSON.stringify({
        route: options?.route ?? 'live',
        ...(options?.mapId ? { map_id: options.mapId } : {}),
        client_id: clientId,
        reason: options?.reason ?? 'operator_start_exploration',
      }),
      5_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      return { ok: true, message: '自主探索已启动', taskId: nonEmptyString(data?.run_id) };
    }
    const detail = extractErrorDetail(data);
    return { ok: false, message: detail ? formatNavStatusReason(detail) : formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '启动探索失败' };
  }
}

export async function stopLingtuExploration(
  origin: string,
  reason = 'operator_stop_exploration',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  try {
    const res = await sendFirstSupported(
      transport,
      'POST',
      [`${origin}/api/v1/exploration/stop`, `${origin}/api/v1/explore/stop`],
      JSON.stringify({ reason, client_id: DEFAULT_NAV_CLIENT_ID }),
      4_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: '已停止自主探索' };
    }
    const detail = extractErrorDetail(data);
    return { ok: false, message: detail ? formatNavStatusReason(detail) : formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '停止探索失败' };
  }
}

export async function sendLingtuDirectedExploration(
  origin: string,
  target: { x: number; y: number; z?: number | null; ttlS?: number; reason?: string; clientId?: string },
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const clientId = target.clientId ?? DEFAULT_NAV_CLIENT_ID;
  const leaseRes = await acquireLingtuLease(origin, clientId, 180, transport);
  if (!leaseRes.ok) return leaseRes;
  const z = finiteNumber(target.z);
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/explore/directed`,
      JSON.stringify({
        x: target.x,
        y: target.y,
        ...(z !== null ? { z } : {}),
        ttl_s: finiteNumber(target.ttlS) ?? 30,
        reason: target.reason ?? 'operator_directed_exploration',
        client_id: clientId,
      }),
      4_500,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      return { ok: true, message: '已引导探索方向' };
    }
    const detail = extractErrorDetail(data);
    return { ok: false, message: detail ? formatNavStatusReason(detail) : formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '设置探索方向失败' };
  }
}

export async function clearLingtuDirectedExploration(
  origin: string,
  reason = 'operator_clear_directed',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/explore/directed/clear`,
      JSON.stringify({ reason, client_id: DEFAULT_NAV_CLIENT_ID }),
      3_500,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: '已恢复自由探索' };
    }
    const detail = extractErrorDetail(data);
    return { ok: false, message: detail ? formatNavStatusReason(detail) : formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '清除引导失败' };
  }
}
