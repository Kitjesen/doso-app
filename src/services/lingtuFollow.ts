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

export const DEFAULT_FOLLOW_CLIENT_ID = DEFAULT_LINGTU_CLIENT_ID;

export type LingtuFollowStatus = Readonly<{
  supported: boolean;
  available: boolean;
  detectorReady: boolean;
  active: boolean;
  mode: string;
  state: string;
  followTaskId: string | null;
  productSessionId: string | null;
  target: string | null;
  targetId: string | null;
  targetVisible: boolean;
  searchActive: boolean;
  distanceM: number | null;
  desiredDistanceM: number | null;
  reason: string | null;
  label: string;
  tone: LingtuBadgeTone;
}>;

export type LingtuFollowActionAck = Readonly<{
  ok: boolean;
  supported: boolean;
  message: string;
  followTaskId?: string | null;
  productSessionId?: string | null;
  status?: LingtuFollowStatus | null;
}>;

export type LingtuServiceActionAck = Readonly<{
  ok: boolean;
  supported: boolean;
  message: string;
  name?: string | null;
}>;

export type LingtuBlackboxSaveAck = Readonly<{
  ok: boolean;
  supported: boolean;
  message: string;
  sessionId?: string | null;
  timestampNs?: number | null;
}>;

export type LingtuInspectionSchedule = Readonly<{
  id: string;
  name: string;
  routeId: string;
  mapId: string;
  revision: number;
  startDate: string;
  endDate: string;
  localTime: string;
  frequency: string;
  weekdays: readonly number[];
  timezone: string;
  enabled: boolean;
  updatedAt: number | null;
}>;

export type LingtuInspectionSchedulesResult = Readonly<{
  ok: boolean;
  supported: boolean;
  schedulerRunning: boolean;
  schedules: readonly LingtuInspectionSchedule[];
}>;

export type LingtuInspectionReportSummary = Readonly<{
  taskId: string;
  routeId: string;
  mapId: string;
  state: string;
  totalPoints: number;
  completedPoints: number;
  evidenceCount: number;
  timelineEvents: number;
  createdAt: number | null;
  updatedAt: number | null;
  reason: string | null;
}>;

export type LingtuInspectionReportsResult = Readonly<{
  ok: boolean;
  supported: boolean;
  reports: readonly LingtuInspectionReportSummary[];
  evidenceCount: number;
}>;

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

function extractErrorCode(data: Record<string, unknown> | null): string | null {
  if (!data) return null;
  const nested = asRecord(data.detail);
  return (
    nonEmptyString(data.reason_code)
    ?? nonEmptyString(nested?.reason_code)
    ?? nonEmptyString(data.code)
    ?? nonEmptyString(nested?.code)
    ?? nonEmptyString(data.error)
    ?? nonEmptyString(nested?.error)
    ?? nonEmptyString(data.reason)
    ?? nonEmptyString(nested?.reason)
    ?? nonEmptyString(data.message)
    ?? nonEmptyString(nested?.message)
    ?? nonEmptyString(data.detail)
  );
}

function isUnsupportedStatus(status: number, data: Record<string, unknown> | null): boolean {
  if (status === 405 || status === 501) return true;
  if (status !== 404) return false;
  const code = (extractErrorCode(data) ?? '').toLowerCase();
  // Domain 404 errors mean the route IS supported, only the resource was not found.
  if (
    code.includes('map_not_found')
    || code.includes('not_found')
    || code.includes('inspection_task_not_found')
    || code.includes('schedule_not_found')
    || code.includes('recording_not_found')
  ) {
    return false;
  }
  return true;
}

function appendClientIdQuery(url: string, clientId: string): string {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}client_id=${encodeURIComponent(clientId)}`;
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
    const data = parseJson(res.body);
    if (!isUnsupportedStatus(res.status, data)) {
      return res;
    }
  }
  return lastRes;
}

export function formatFollowStatusCue(stateRaw: string, active: boolean, targetVisible: boolean): Readonly<{
  label: string;
  tone: LingtuBadgeTone;
}> {
  const state = stateRaw.trim().toLowerCase();
  if (!active || state === 'idle') {
    return { label: '跟随待机', tone: 'idle' };
  }
  if (state === 'following' || (active && targetVisible)) {
    return { label: '跟随中', tone: 'ok' };
  }
  if (state === 'awaiting_confirmation') {
    return { label: '待选目标', tone: 'warn' };
  }
  if (state === 'selecting' || state === 'approaching') {
    return { label: '锁定目标', tone: 'warn' };
  }
  if (state === 'searching' || state === 'reacquiring') {
    return { label: '搜寻目标', tone: 'warn' };
  }
  if (state === 'lost') {
    return { label: '目标丢失', tone: 'warn' };
  }
  if (state === 'stopping') {
    return { label: '停止跟随', tone: 'idle' };
  }
  if (state === 'failed') {
    return { label: '跟随异常', tone: 'error' };
  }
  return { label: '跟随中', tone: 'ok' };
}

function formatTransportError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  const low = raw.toLowerCase();
  if (low.includes('timeout') || low.includes('timed out') || low.includes('abort')) {
    return '请求超时';
  }
  if (
    low.includes('network')
    || low.includes('fetch')
    || low.includes('econn')
    || low.includes('socket')
    || low.includes('dns')
    || low.includes('failed to connect')
    || low.includes('offline')
  ) {
    return '连接异常';
  }
  return fallback;
}

function formatFollowError(codeRaw: string | null, status: number): string {
  const low = (codeRaw ?? '').toLowerCase();
  if (low.includes('estop')) return '请先解除急停';
  if (low.includes('detector_unavailable')) return '视觉未就绪';
  if (low.includes('lease') || low.includes('authority')) return '控权被占用';
  if (low.includes('follow_task_ref_required')) return '跟随任务已结束';
  if (low.includes('busy') || low.includes('switch')) return '模式切换中';
  return formatLingtuError(status, codeRaw);
}

export function parseLingtuFollowStatus(payload: unknown): LingtuFollowStatus | null {
  const root = asRecord(payload);
  if (!root) return null;
  const obj = asRecord(root.follow) ?? asRecord(root.visual_servo) ?? root;
  const mode = (nonEmptyString(obj.mode) ?? 'idle').toLowerCase();
  const state = (nonEmptyString(obj.state) ?? (mode === 'follow' ? 'following' : 'idle')).toLowerCase();
  const taskTerminal = typeof obj.task_terminal === 'boolean' ? obj.task_terminal : null;
  const followTaskId = nonEmptyString(obj.follow_task_id);
  const productSessionId = nonEmptyString(obj.product_session_id);
  const detectorReady = Boolean(obj.detector_ready);
  const followAvailable = Boolean(obj.follow_available ?? detectorReady);
  const targetVisible = Boolean(obj.target_visible);
  const searchActive = Boolean(obj.search_active);
  const active =
    mode === 'follow'
    || (state !== 'idle' && state !== 'failed' && state !== 'stopping' && taskTerminal !== true)
    || Boolean(followTaskId && taskTerminal === false);
  const cue = formatFollowStatusCue(state, active, targetVisible);

  return {
    supported: true,
    available: followAvailable || detectorReady,
    detectorReady,
    active,
    mode,
    state,
    followTaskId,
    productSessionId,
    target: nonEmptyString(obj.target),
    targetId: nonEmptyString(obj.target_id),
    targetVisible,
    searchActive,
    distanceM: finiteNumber(obj.distance_m),
    desiredDistanceM: finiteNumber(obj.desired_distance_m),
    reason: nonEmptyString(obj.reason),
    label: cue.label,
    tone: cue.tone,
  };
}

const UNSUPPORTED_FOLLOW_STATUS: LingtuFollowStatus = {
  supported: false,
  available: false,
  detectorReady: false,
  active: false,
  mode: 'idle',
  state: 'idle',
  followTaskId: null,
  productSessionId: null,
  target: null,
  targetId: null,
  targetVisible: false,
  searchActive: false,
  distanceM: null,
  desiredDistanceM: null,
  reason: null,
  label: '未支持',
  tone: 'idle',
};

export async function readLingtuFollowStatus(
  origin: string,
  transport?: LingtuControlTransport,
  options?: LingtuTransportOptions & Readonly<{ clientId?: string }>,
): Promise<LingtuFollowStatus> {
  const clientId = options?.clientId ?? DEFAULT_FOLLOW_CLIENT_ID;
  const resolvedTransport = transport ?? createFetchTransport(undefined, undefined, clientId);
  try {
    const res = await sendFirstSupported(
      resolvedTransport,
      'GET',
      [
        appendClientIdQuery(`${origin}/api/v1/follow/status`, clientId),
        appendClientIdQuery(`${origin}/api/v1/visual_servo/status`, clientId),
      ],
      null,
      2_500,
      options,
    );
    const data = parseJson(res.body);
    if (isUnsupportedStatus(res.status, data)) {
      return UNSUPPORTED_FOLLOW_STATUS;
    }
    if (res.status < 200 || res.status >= 300) {
      return {
        ...UNSUPPORTED_FOLLOW_STATUS,
        supported: true,
      };
    }
    return parseLingtuFollowStatus(data) ?? { ...UNSUPPORTED_FOLLOW_STATUS, supported: true };
  } catch {
    return { ...UNSUPPORTED_FOLLOW_STATUS, supported: true };
  }
}

export async function startLingtuFollow(
  origin: string,
  options?: Readonly<{
    target?: string;
    targetId?: string;
    requireConfirmation?: boolean;
    clientId?: string;
    reason?: string;
  }>,
  transport?: LingtuControlTransport,
): Promise<LingtuFollowActionAck> {
  const clientId = options?.clientId ?? DEFAULT_FOLLOW_CLIENT_ID;
  const resolvedTransport = transport ?? createFetchTransport(undefined, undefined, clientId);
  const target = (options?.target ?? 'person').trim() || 'person';
  const body = JSON.stringify({
    mode: 'follow',
    target,
    target_id: (options?.targetId ?? '').trim(),
    require_confirmation: Boolean(options?.requireConfirmation),
    client_id: clientId,
    request_id: `follow-start-${Date.now().toString(36)}`,
    reason: options?.reason ?? 'operator_start_follow',
  });
  try {
    const res = await resolvedTransport(
      'POST',
      `${origin}/api/v1/visual_servo`,
      body,
      5_000,
    );
    const data = parseJson(res.body);
    if (isUnsupportedStatus(res.status, data)) {
      return { ok: false, supported: false, message: '设备未支持' };
    }
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      const followTaskId = nonEmptyString(data?.follow_task_id);
      const productSessionId = nonEmptyString(data?.product_session_id);
      return {
        ok: true,
        supported: true,
        message: '已开启跟随',
        followTaskId,
        productSessionId,
        status: parseLingtuFollowStatus(data),
      };
    }
    return {
      ok: false,
      supported: true,
      message: formatFollowError(extractErrorCode(data), res.status),
    };
  } catch (error) {
    return {
      ok: false,
      supported: true,
      message: formatTransportError(error, '开启跟随失败'),
    };
  }
}

export async function stopLingtuFollow(
  origin: string,
  options?: Readonly<{
    followTaskId?: string | null;
    productSessionId?: string | null;
    reason?: string;
    clientId?: string;
  }>,
  transport?: LingtuControlTransport,
): Promise<LingtuFollowActionAck> {
  const clientId = options?.clientId ?? DEFAULT_FOLLOW_CLIENT_ID;
  const resolvedTransport = transport ?? createFetchTransport(undefined, undefined, clientId);
  const reason = options?.reason ?? 'operator_stop_follow';
  const requestId = `follow-stop-${Date.now().toString(36)}`;
  const followTaskId = nonEmptyString(options?.followTaskId);
  const productSessionId = nonEmptyString(options?.productSessionId);

  try {
    const stopActiveRes = await resolvedTransport(
      'POST',
      `${origin}/api/v1/follow/stop_active`,
      JSON.stringify({
        reason,
        request_id: requestId,
        client_id: clientId,
      }),
      4_500,
    );
    const stopActiveData = parseJson(stopActiveRes.body);
    if (!isUnsupportedStatus(stopActiveRes.status, stopActiveData)) {
      if (stopActiveRes.status >= 200 && stopActiveRes.status < 300 && stopActiveData?.ok !== false && stopActiveData?.accepted !== false) {
        return {
          ok: true,
          supported: true,
          message: '已停止跟随',
          followTaskId: nonEmptyString(stopActiveData?.follow_task_id) ?? followTaskId,
          productSessionId: nonEmptyString(stopActiveData?.product_session_id) ?? productSessionId,
        };
      }
      return {
        ok: false,
        supported: true,
        message: formatFollowError(extractErrorCode(stopActiveData), stopActiveRes.status),
      };
    }

    const fallbackUrls: string[] = [];
    if (followTaskId) {
      fallbackUrls.push(`${origin}/api/v1/follow/${encodeURIComponent(followTaskId)}/cancel`);
    }
    fallbackUrls.push(`${origin}/api/v1/visual_servo`);
    const fallbackBody = JSON.stringify({
      mode: 'stop',
      force_active: true,
      ...(followTaskId ? { follow_task_id: followTaskId } : {}),
      ...(productSessionId ? { product_session_id: productSessionId } : {}),
      reason,
      request_id: requestId,
      client_id: clientId,
    });
    const res = await sendFirstSupported(resolvedTransport, 'POST', fallbackUrls, fallbackBody, 4_500);
    const data = parseJson(res.body);
    if (isUnsupportedStatus(res.status, data)) {
      return { ok: false, supported: false, message: '设备未支持' };
    }
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.accepted !== false) {
      return { ok: true, supported: true, message: '已停止跟随', followTaskId, productSessionId };
    }
    return {
      ok: false,
      supported: true,
      message: formatFollowError(extractErrorCode(data), res.status),
    };
  } catch (error) {
    return {
      ok: false,
      supported: true,
      message: formatTransportError(error, '停止跟随失败'),
    };
  }
}

export async function deleteLingtuSavedMap(
  origin: string,
  mapName: string,
  options?: Readonly<{ clientId?: string }>,
  transport?: LingtuControlTransport,
): Promise<LingtuServiceActionAck> {
  const cleanName = mapName.trim();
  if (!cleanName) return { ok: false, supported: true, message: '地图名为空' };
  const clientId = options?.clientId ?? DEFAULT_FOLLOW_CLIENT_ID;
  const resolvedTransport = transport ?? createFetchTransport(undefined, undefined, clientId);
  try {
    const res = await resolvedTransport(
      'DELETE',
      appendClientIdQuery(`${origin}/api/v1/maps/${encodeURIComponent(cleanName)}`, clientId),
      null,
      5_000,
    );
    const data = parseJson(res.body);
    if (isUnsupportedStatus(res.status, data)) {
      return { ok: false, supported: false, message: '不支持删图' };
    }
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.success !== false) {
      return { ok: true, supported: true, message: '已删除地图', name: cleanName };
    }
    const code = (extractErrorCode(data) ?? '').toLowerCase();
    if (code.includes('map_not_found')) {
      return { ok: false, supported: true, message: '地图不存在' };
    }
    if (code.includes('save') && code.includes('progress')) {
      return { ok: false, supported: true, message: '保存地图中' };
    }
    if (code.includes('active')) {
      return { ok: false, supported: true, message: '当前图禁删' };
    }
    return {
      ok: false,
      supported: true,
      message: formatLingtuError(res.status, extractErrorCode(data)),
    };
  } catch (error) {
    return {
      ok: false,
      supported: true,
      message: formatTransportError(error, '删图失败'),
    };
  }
}

export async function renameLingtuSavedMap(
  origin: string,
  oldName: string,
  newName: string,
  options?: Readonly<{ clientId?: string }>,
  transport?: LingtuControlTransport,
): Promise<LingtuServiceActionAck> {
  const cleanOld = oldName.trim();
  const cleanNew = newName.trim().replace(/\s+/g, '_');
  if (!cleanOld || !cleanNew) return { ok: false, supported: true, message: '名称不能为空' };
  if (cleanOld === cleanNew) return { ok: false, supported: true, message: '名称未变化' };
  const clientId = options?.clientId ?? DEFAULT_FOLLOW_CLIENT_ID;
  const resolvedTransport = transport ?? createFetchTransport(undefined, undefined, clientId);
  const body = JSON.stringify({
    from: cleanOld,
    old_name: cleanOld,
    new_name: cleanNew,
    to: cleanNew,
    client_id: clientId,
  });
  try {
    const res = await sendFirstSupported(
      resolvedTransport,
      'POST',
      [
        `${origin}/api/v1/maps/${encodeURIComponent(cleanOld)}/rename`,
        `${origin}/api/v1/map/rename`,
      ],
      body,
      5_000,
    );
    const data = parseJson(res.body);
    if (isUnsupportedStatus(res.status, data)) {
      return { ok: false, supported: false, message: '不支持改名' };
    }
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.success !== false) {
      const resolvedName = nonEmptyString(data?.name) ?? nonEmptyString(data?.new_name) ?? cleanNew;
      return { ok: true, supported: true, message: '已重命名', name: resolvedName };
    }
    const code = (extractErrorCode(data) ?? '').toLowerCase();
    if (code.includes('map_exists') || code.includes('already_exists')) {
      return { ok: false, supported: true, message: '名称已存在' };
    }
    if (code.includes('invalid_map_name')) {
      return { ok: false, supported: true, message: '名称不合法' };
    }
    if (code.includes('map_not_found')) {
      return { ok: false, supported: true, message: '地图不存在' };
    }
    return {
      ok: false,
      supported: true,
      message: formatLingtuError(res.status, extractErrorCode(data)),
    };
  } catch (error) {
    return {
      ok: false,
      supported: true,
      message: formatTransportError(error, '改名失败'),
    };
  }
}

export async function saveLingtuBlackbox(
  origin: string,
  options?: Readonly<{
    beforeS?: number;
    afterS?: number;
    note?: string;
    clientId?: string;
    autoStartIfInactive?: boolean;
  }>,
  transport?: LingtuControlTransport,
): Promise<LingtuBlackboxSaveAck> {
  const clientId = options?.clientId ?? DEFAULT_FOLLOW_CLIENT_ID;
  const resolvedTransport = transport ?? createFetchTransport(undefined, undefined, clientId);
  const beforeS = Math.max(0, Math.min(3600, Math.round(options?.beforeS ?? 60)));
  const afterS = Math.max(0, Math.min(600, Math.round(options?.afterS ?? 10)));
  const note = (options?.note ?? 'operator_mark').trim().slice(0, 200);
  const body = JSON.stringify({
    before_s: beforeS,
    after_s: afterS,
    note,
    client_id: clientId,
  });

  const postSave = () => resolvedTransport('POST', `${origin}/api/v1/recordings/blackbox/save`, body, 6_000);

  try {
    let res = await postSave();
    let data = parseJson(res.body);
    if (isUnsupportedStatus(res.status, data)) {
      return { ok: false, supported: false, message: '未支持黑匣子' };
    }
    const code = (extractErrorCode(data) ?? '').toLowerCase();
    if (
      res.status === 409
      && code.includes('blackbox_inactive')
      && options?.autoStartIfInactive !== false
    ) {
      const startRes = await resolvedTransport(
        'POST',
        `${origin}/api/v1/recordings/blackbox/start`,
        JSON.stringify({ client_id: clientId }),
        4_500,
      );
      if (startRes.status >= 200 && startRes.status < 300) {
        res = await postSave();
        data = parseJson(res.body);
      }
    }
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return {
        ok: true,
        supported: true,
        message: '已存黑匣子',
        sessionId: nonEmptyString(data?.session_id),
        timestampNs: finiteNumber(data?.t_ns),
      };
    }
    const finalCode = (extractErrorCode(data) ?? '').toLowerCase();
    if (finalCode.includes('blackbox_inactive')) {
      return { ok: false, supported: true, message: '黑匣子未启' };
    }
    if (finalCode.includes('recorder_unavailable')) {
      return { ok: false, supported: false, message: '未支持黑匣子' };
    }
    return {
      ok: false,
      supported: true,
      message: formatLingtuError(res.status, extractErrorCode(data)),
    };
  } catch (error) {
    return {
      ok: false,
      supported: true,
      message: error instanceof Error ? error.message : '留档失败',
    };
  }
}

export function parseLingtuInspectionSchedule(payload: unknown): LingtuInspectionSchedule | null {
  const rec = asRecord(payload);
  if (!rec) return null;
  const id = nonEmptyString(rec.id);
  const name = nonEmptyString(rec.name) ?? id;
  if (!id || !name) return null;
  const weekdays = Array.isArray(rec.weekdays)
    ? rec.weekdays.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6)
    : [];
  return {
    id,
    name,
    routeId: nonEmptyString(rec.route_id) ?? '',
    mapId: nonEmptyString(rec.map_id) ?? '',
    revision: Math.max(1, Math.round(finiteNumber(rec.revision) ?? 1)),
    startDate: nonEmptyString(rec.start_date) ?? '',
    endDate: nonEmptyString(rec.end_date) ?? '',
    localTime: nonEmptyString(rec.local_time) ?? '',
    frequency: nonEmptyString(rec.frequency) ?? 'once',
    weekdays,
    timezone: nonEmptyString(rec.timezone) ?? 'Asia/Shanghai',
    enabled: rec.enabled !== false,
    updatedAt: finiteNumber(rec.updated_at),
  };
}

export async function readLingtuInspectionSchedules(
  origin: string,
  options?: Readonly<{ start?: string; end?: string; clientId?: string }>,
  transport?: LingtuControlTransport,
  transportOptions?: LingtuTransportOptions,
): Promise<LingtuInspectionSchedulesResult> {
  const clientId = options?.clientId ?? DEFAULT_FOLLOW_CLIENT_ID;
  const resolvedTransport = transport ?? createFetchTransport(undefined, undefined, clientId);
  const params: string[] = [`client_id=${encodeURIComponent(clientId)}`];
  if (options?.start?.trim()) params.push(`start=${encodeURIComponent(options.start.trim())}`);
  if (options?.end?.trim()) params.push(`end=${encodeURIComponent(options.end.trim())}`);
  const url = `${origin}/api/v1/inspection/schedules?${params.join('&')}`;
  try {
    const res = await resolvedTransport('GET', url, null, 4_000, transportOptions);
    const data = parseJson(res.body);
    if (isUnsupportedStatus(res.status, data)) {
      return { ok: false, supported: false, schedulerRunning: false, schedules: [] };
    }
    if (res.status < 200 || res.status >= 300 || !data) {
      return { ok: false, supported: true, schedulerRunning: false, schedules: [] };
    }
    const arr = Array.isArray(data.schedules) ? data.schedules : [];
    const schedules = arr
      .map(parseLingtuInspectionSchedule)
      .filter((item): item is LingtuInspectionSchedule => Boolean(item));
    return {
      ok: true,
      supported: true,
      schedulerRunning: Boolean(data.scheduler_running),
      schedules,
    };
  } catch {
    return { ok: false, supported: true, schedulerRunning: false, schedules: [] };
  }
}

export function parseLingtuInspectionReport(payload: unknown): LingtuInspectionReportSummary | null {
  const rec = asRecord(payload);
  if (!rec) return null;
  const taskId = nonEmptyString(rec.task_id) ?? nonEmptyString(rec.id);
  if (!taskId) return null;
  const summary = asRecord(rec.summary);
  const progress = asRecord(rec.progress);
  const route = asRecord(rec.route);
  const timeline = Array.isArray(rec.timeline) ? rec.timeline : [];
  const routePts = Array.isArray(route?.points) ? route.points.length : 0;
  const totalPoints = Math.max(
    0,
    Math.round(
      finiteNumber(summary?.total_points)
      ?? finiteNumber(progress?.point_count)
      ?? routePts,
    ),
  );
  const completedPoints = Math.max(
    0,
    Math.round(
      finiteNumber(progress?.completed_points)
      ?? (
        ['succeeded', 'completed'].includes((nonEmptyString(rec.state) ?? '').toLowerCase())
          ? totalPoints
          : 0
      ),
    ),
  );
  const evidenceCount = Math.max(
    0,
    Math.round(
      finiteNumber(summary?.evidence_count)
      ?? timeline.filter(item => asRecord(item)?.kind === 5).length,
    ),
  );
  const timelineEvents = Math.max(
    timeline.length,
    Math.round(finiteNumber(summary?.timeline_events) ?? 0),
  );
  return {
    taskId,
    routeId: nonEmptyString(rec.route_id) ?? '',
    mapId: nonEmptyString(rec.map_id) ?? '',
    state: (nonEmptyString(rec.state) ?? nonEmptyString(rec.current_state) ?? 'unknown').toLowerCase(),
    totalPoints,
    completedPoints,
    evidenceCount,
    timelineEvents,
    createdAt: finiteNumber(rec.created_at),
    updatedAt: finiteNumber(rec.updated_at) ?? finiteNumber(rec.ts),
    reason: nonEmptyString(rec.reason),
  };
}

export async function readLingtuInspectionReports(
  origin: string,
  options?: Readonly<{
    mapId?: string | null;
    taskId?: string | null;
    limit?: number;
    clientId?: string;
  }>,
  transport?: LingtuControlTransport,
  transportOptions?: LingtuTransportOptions,
): Promise<LingtuInspectionReportsResult> {
  const clientId = options?.clientId ?? DEFAULT_FOLLOW_CLIENT_ID;
  const resolvedTransport = transport ?? createFetchTransport(undefined, undefined, clientId);
  const cleanTaskId = nonEmptyString(options?.taskId);
  const cleanMapId = nonEmptyString(options?.mapId);
  const limit = Math.max(1, Math.min(100, Math.round(options?.limit ?? 20)));

  try {
    if (cleanTaskId) {
      const url = appendClientIdQuery(
        `${origin}/api/v1/inspection/tasks/${encodeURIComponent(cleanTaskId)}/report`,
        clientId,
      );
      const res = await resolvedTransport('GET', url, null, 4_500, transportOptions);
      const data = parseJson(res.body);
      if (isUnsupportedStatus(res.status, data)) {
        return { ok: false, supported: false, reports: [], evidenceCount: 0 };
      }
      if (res.status < 200 || res.status >= 300 || !data) {
        return { ok: false, supported: true, reports: [], evidenceCount: 0 };
      }
      const parsed = parseLingtuInspectionReport(data);
      return {
        ok: true,
        supported: true,
        reports: parsed ? [parsed] : [],
        evidenceCount: parsed?.evidenceCount ?? 0,
      };
    }

    const taskParams = [
      'include_terminal=true',
      `limit=${limit}`,
      `client_id=${encodeURIComponent(clientId)}`,
    ];
    if (cleanMapId) taskParams.push(`map_id=${encodeURIComponent(cleanMapId)}`);
    const tasksUrl = `${origin}/api/v1/inspection/tasks?${taskParams.join('&')}`;
    const evidenceUrl = `${origin}/api/v1/inspection/evidence?limit=${limit}&client_id=${encodeURIComponent(clientId)}`;

    const [tasksRes, evidenceRes] = await Promise.all([
      resolvedTransport('GET', tasksUrl, null, 4_500, transportOptions),
      resolvedTransport('GET', evidenceUrl, null, 4_500, transportOptions).catch(() => ({ status: 404, body: '' })),
    ]);

    const tasksData = parseJson(tasksRes.body);
    const evidenceData = parseJson(evidenceRes.body);
    if (isUnsupportedStatus(tasksRes.status, tasksData) && isUnsupportedStatus(evidenceRes.status, evidenceData)) {
      return { ok: false, supported: false, reports: [], evidenceCount: 0 };
    }

    const rawTasks = Array.isArray(tasksData?.tasks) ? tasksData.tasks : [];
    const reports = rawTasks
      .map(parseLingtuInspectionReport)
      .filter((item): item is LingtuInspectionReportSummary => Boolean(item));
    const evidenceList = Array.isArray(evidenceData?.evidence) ? evidenceData.evidence : [];
    const evidenceCount = Math.max(
      evidenceList.length,
      Math.round(finiteNumber(evidenceData?.count) ?? 0),
    );
    return {
      ok: tasksRes.status >= 200 && tasksRes.status < 300,
      supported: true,
      reports,
      evidenceCount,
    };
  } catch {
    return { ok: false, supported: true, reports: [], evidenceCount: 0 };
  }
}
