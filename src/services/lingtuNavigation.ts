import {
  createFetchTransport,
  formatLingtuError,
  type LingtuBadgeTone,
  type LingtuControlTransport,
  type LingtuHttpMethod,
  type LingtuHttpResponse,
  type LingtuTransportOptions,
} from './lingtuControl';

export const DEFAULT_NAV_CLIENT_ID = 'doso-app';

export type LingtuNavPoint = Readonly<{
  x: number;
  y: number;
  z: number;
}>;

export type LingtuNavGoal = Readonly<{
  x: number;
  y: number;
  z: number;
  yaw: number | null;
}>;

export type LingtuNavTaskState =
  | 'IDLE'
  | 'EXECUTING'
  | 'PAUSED'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELLED';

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
}>;

export type LingtuActivePath = Readonly<{
  points: readonly LingtuNavPoint[];
  localPoints: readonly LingtuNavPoint[];
  goal: LingtuNavGoal | null;
}>;

export type LingtuAvoidanceSnapshot = Readonly<{
  nearFieldStop: boolean;
  safetyStopped: boolean;
  safetyReason: string | null;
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
}>;

export type LingtuInspectionPoint = Readonly<{
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number | null;
  tolerance: number;
  dwell: number;
  action: string;
  enabled: boolean;
}>;

export type LingtuInspectionRoute = Readonly<{
  id: string;
  name: string;
  mapId: string;
  mapContentEpoch: number;
  revision: number;
  loopCount: number;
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

function extractErrorDetail(data: Record<string, unknown> | null): string | null {
  if (!data) return null;
  const msg = nonEmptyString(data.message)
    ?? nonEmptyString(data.detail)
    ?? nonEmptyString(data.error)
    ?? nonEmptyString(data.reason);
  if (msg) return msg;
  if (Array.isArray(data.reasons)) {
    const first = nonEmptyString(data.reasons[0]);
    if (first) return first;
  }
  return null;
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
  if (text === 'EXECUTING' || text === 'RUNNING' || text === 'ACTIVE') return 'EXECUTING';
  if (text === 'PAUSED') return 'PAUSED';
  if (text === 'SUCCEEDED' || text === 'COMPLETED' || text === 'DONE') return 'SUCCEEDED';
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

export function parseLingtuAvoidanceSnapshot(payload: unknown): LingtuAvoidanceSnapshot | null {
  const obj = asRecord(payload);
  if (!obj) return null;
  const nav = asRecord(obj.nav_status) ?? asRecord(obj.navigation) ?? obj;
  const lastLocal = asRecord(nav.last_local);
  const finalSafety = asRecord(lastLocal?.final_safety);
  const localMap = asRecord(nav.local_map);
  const nativeProduct = asRecord(nav.native_product) ?? asRecord(obj.native_product);
  const trav = asRecord(obj.traversability_status);

  if (!lastLocal && !localMap && !nativeProduct && !trav) return null;

  const occupiedCells =
    finiteNumber(localMap?.occupied_cells)
    ?? finiteNumber(nav.local_map_occupied_cells)
    ?? finiteNumber(asRecord(trav?.exploration_map)?.occupied_cells)
    ?? 0;

  return {
    nearFieldStop: Boolean(lastLocal?.near_field_stop),
    safetyStopped: Boolean(finalSafety?.stopped),
    safetyReason: nonEmptyString(finalSafety?.reason) ?? nonEmptyString(lastLocal?.reason),
    localPathFound: Boolean(lastLocal?.path_found),
    localPathPoints: finiteNumber(lastLocal?.local_path_points) ?? 0,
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
    return {
      label: snapshot.nearFieldStop ? '前方近场刹停' : '障碍物触发停障',
      tone: 'warn',
      nearFieldStop: snapshot.nearFieldStop,
      safetyStopped: snapshot.safetyStopped,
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
  if (low.includes('unreachable') || low.includes('no_path') || low.includes('blocked')) return '目标点不可达或路径被障碍物阻挡';
  if (low.includes('localization') || low.includes('relocal')) return '定位未就绪，请先重定位';
  if (low.includes('content_epoch_mismatch')) return '地图已更新，请重新保存路线';
  if (low.includes('lease')) return '控制权被占用或租约已失效';
  if (low.includes('settling_timeout')) return '等待停稳超时';
  if (low.includes('body_still_moving') || low.includes('point_reached_settling') || low === 'settling') return '已到点，等待机身停稳';
  if (low.includes('driver_not_ready')) return '底盘驱动未就绪';
  if (low.includes('loop_count_zero')) return '循环圈数无效';
  if (low.includes('control_mode_not_autonomy')) return '请先切换到导航模式';
  if (low.includes('leg_failed')) return '该段路径执行失败';
  if (low.includes('inspection_not_active') || low.includes('inspection_task_not_found')) return '当前任务已结束';
  if (low.includes('operator_joystick')) return '摇杆介入，已切换手动接管';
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
    const pts = parsePointArray(rawPts).map(p => ({ x: p.x, y: p.y }));
    if (pts.length < 2) continue;
    const id = nonEmptyString(rec.id) ?? nonEmptyString(rec.region_id) ?? `nogo-${idx + 1}`;
    const name = nonEmptyString(rec.name) ?? nonEmptyString(rec.label) ?? `禁行区 ${idx + 1}`;
    out.push({ id, name, points: pts });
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

export async function previewLingtuGoal(
  origin: string,
  goal: { x: number; y: number; z?: number; yaw?: number | null },
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuGoalPreview> {
  const z = finiteNumber(goal.z) ?? 0;
  const yaw = finiteNumber(goal.yaw);
  const target: LingtuNavGoal = { x: goal.x, y: goal.y, z, yaw };

  try {
    const candRes = await transport(
      'POST',
      `${origin}/api/v1/navigation/goal_candidate`,
      JSON.stringify({
        x: target.x,
        y: target.y,
        z: target.z,
        ...(yaw !== null ? { yaw } : {}),
        preview: true,
        acceptance_radius_m: 0.5,
      }),
      4_000,
      options,
    );
    const candData = parseJson(candRes.body);
    const candPreview = asRecord(candData?.preview);
    let pts = parsePointArray(candPreview?.path ?? candData?.path ?? candData?.global_path);
    const candStatus = (nonEmptyString(candData?.status) ?? '').toLowerCase();
    const candBlocked = candRes.status >= 400 || candData?.ok === false || candStatus === 'invalid' || candStatus === 'blocked';
    let reachable = !candBlocked;
    let reason = candBlocked ? formatNavStatusReason(extractErrorDetail(candData)) : null;

    if (pts.length < 2) {
      const planRes = await transport(
        'POST',
        `${origin}/api/v1/navigation/plan`,
        JSON.stringify({
          x: target.x,
          y: target.y,
          z: target.z,
          acceptance_radius_m: 0.5,
          timeout_s: 3.0,
        }),
        4_500,
        options,
      );
      const planData = parseJson(planRes.body);
      const planRec = asRecord(planData?.plan) ?? planData;
      const planPts = parsePointArray(planRec?.path ?? planRec?.points ?? planRec?.global_path);
      if (planPts.length >= 2) {
        pts = planPts;
        if (planRec?.ok !== false && planRec?.reachable !== false) {
          reachable = true;
          reason = null;
        }
      } else if (planRes.status >= 400 || planData?.ok === false || planRec?.reachable === false) {
        const planMsg = extractErrorDetail(planRec) ?? extractErrorDetail(planData);
        if (!reason && planMsg) {
          reason = formatNavStatusReason(planMsg);
          reachable = false;
        }
      }
    }

    const fallbackDist = computePolylineDistanceM(pts);
    const apiDist = finiteNumber(candPreview?.distance_m) ?? finiteNumber(candData?.distance_m);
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
    z?: number;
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

  const body: Record<string, unknown> = {
    x: goal.x,
    y: goal.y,
    z: finiteNumber(goal.z) ?? 0,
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
        6_000,
      );
      if (res.status === 404 || res.status === 405 || res.status === 501) {
        res = await transport(
          'POST',
          `${origin}/api/v1/localization/relocalize`,
          JSON.stringify({ mode: 'global', client_id: DEFAULT_NAV_CLIENT_ID }),
          6_000,
        );
      }
    } else {
      res = await transport(
        'POST',
        `${origin}/api/v1/localization/relocalize`,
        JSON.stringify({ mode: 'global', client_id: DEFAULT_NAV_CLIENT_ID }),
        6_000,
      );
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, message: '已触发全局重定位' };
    }
    return { ok: false, message: formatNavStatusReason(extractErrorDetail(data)) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '全局重定位失败' };
  }
}

export async function sendLingtuInitialPose(
  origin: string,
  pose: { x: number; y: number; z?: number; yaw: number },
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
        6_000,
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
        6_000,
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
  poi: { name: string; x: number; y: number; z?: number; yaw?: number | null },
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuNavActionAck> {
  const cleanMap = mapName.trim();
  const cleanName = poi.name.trim();
  if (!cleanMap || !cleanName) return { ok: false, message: '地图或点位名称不能为空' };

  const body = JSON.stringify({
    name: cleanName,
    label: cleanName,
    map_name: cleanMap,
    x: poi.x,
    y: poi.y,
    z: finiteNumber(poi.z) ?? 0,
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
    return { ok: false, message: extractErrorDetail(data) ?? formatLingtuError(res.status, null) };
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
    return { ok: false, message: extractErrorDetail(data) ?? formatLingtuError(res.status, null) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '删除点位失败' };
  }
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
    points.push({
      id: nonEmptyString(pt.id) ?? `point-${idx + 1}`,
      x,
      y,
      z,
      yaw,
      tolerance,
      dwell,
      action: typeof pt.action === 'string' ? pt.action : '',
      enabled: pt.enabled !== false,
    });
  }

  const rawEpoch = finiteNumber(rec.map_content_epoch) ?? 0;
  const rawRev = finiteNumber(rec.revision) ?? 1;
  const rawLoops = finiteNumber(rec.loop_count) ?? 1;
  const rawRetries = finiteNumber(rec.max_retries) ?? 0;

  return {
    id,
    name,
    mapId: nonEmptyString(rec.map_id) ?? '',
    mapContentEpoch: rawEpoch >= 0 ? Math.round(rawEpoch) : 0,
    revision: Math.max(1, Math.round(rawRev)),
    loopCount: Math.max(1, Math.round(rawLoops)),
    failurePolicy: nonEmptyString(rec.failure_policy) ?? 'stop',
    maxRetries: Math.max(0, Math.round(rawRetries)),
    points,
  };
}

export function parseLingtuInspectionStatus(payload: unknown): LingtuInspectionStatus | null {
  const obj = asRecord(payload);
  if (!obj) return null;
  const st = asRecord(obj.status) ?? obj;
  const rawState = (nonEmptyString(st.state) ?? 'idle').toLowerCase();
  const pointIndex = Math.max(0, Math.round(finiteNumber(st.point_index) ?? 0));
  const pointCount = Math.max(0, Math.round(finiteNumber(st.point_count) ?? 0));
  const reason = nonEmptyString(st.reason);
  const reasonLow = (reason ?? '').toLowerCase();
  const isCompletedReason = reasonLow === 'route_complete';
  const isTerminatedReason =
    isCompletedReason
    || reasonLow === 'operator_cancel'
    || reasonLow === 'cancelled_after_restart'
    || reasonLow === 'route_stop_requested'
    || reasonLow === 'navigation_failed'
    || reasonLow === 'active_map_changed'
    || reasonLow === 'route_map_content_epoch_mismatch'
    || reasonLow === 'settling_timeout';
  const completedBeyondEnd = rawState === 'validating' && pointCount > 0 && pointIndex >= pointCount;
  const state = isCompletedReason || completedBeyondEnd
    ? 'succeeded'
    : isTerminatedReason && (rawState === 'validating' || rawState === 'navigating' || rawState === 'paused')
      ? (reasonLow.includes('cancel') || reasonLow.includes('stop') ? 'cancelled' : 'failed')
      : rawState;
  const active = !['', 'idle', 'completed', 'succeeded', 'cancelled', 'failed', 'error'].includes(state);
  const paused = state === 'paused';
  return {
    state,
    active,
    paused,
    taskId: nonEmptyString(st.task_id),
    routeId: nonEmptyString(st.route_id),
    mapId: nonEmptyString(st.map_id),
    pointIndex,
    pointCount,
    loopIndex: Math.max(0, Math.round(finiteNumber(st.loop_index) ?? 0)),
    reason,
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
    loopCount?: number;
    points: readonly { x: number; y: number; z?: number | null; yaw?: number | null; tolerance?: number; dwell?: number }[];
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
  const payload = {
    id: routeId,
    name: cleanName,
    map_id: cleanMap,
    map_content_epoch: epoch,
    revision: Math.max(1, Math.round(input.revision ?? 1)),
    loop_count: Math.max(1, Math.round(input.loopCount ?? 1)),
    failure_policy: 'stop',
    max_retries: 0,
    points: input.points.map((pt, idx) => {
      const tol = finiteNumber(pt.tolerance) ?? 0.5;
      const dwell = finiteNumber(pt.dwell) ?? 0;
      return {
        id: `point-${idx + 1}`,
        x: pt.x,
        y: pt.y,
        z: finiteNumber(pt.z) ?? 0,
        yaw: typeof pt.yaw === 'number' && Number.isFinite(pt.yaw) ? pt.yaw : null,
        position_tolerance_m: tol,
        dwell_s: dwell,
        action: '',
        enabled: true,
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
    return { ok: false, message: extractErrorDetail(data) ?? formatLingtuError(res.status, null) };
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
    return { ok: false, message: extractErrorDetail(data) ?? formatLingtuError(res.status, null) };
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
        request_id: `inspection_start_${Date.now().toString(36)}`,
      }),
      6_000,
      { headers: { 'X-Client-Id': clientId } },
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
        request_id: `inspection_${action}_${Date.now().toString(36)}`,
      }),
      4_500,
      { headers: { 'X-Client-Id': DEFAULT_NAV_CLIENT_ID } },
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      return { ok: true, message: successMsg, taskId: cleanId };
    }
    const detail = extractErrorDetail(data);
    const detailLow = (detail ?? '').toLowerCase();
    if (
      action === 'cancel'
      && (
        res.status === 404
        || detailLow.includes('inspection_not_active')
        || detailLow.includes('inspection_task_not_found')
      )
    ) {
      return { ok: true, message: '当前任务已结束', taskId: cleanId };
    }
    return { ok: false, message: formatNavStatusReason(detail) };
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
