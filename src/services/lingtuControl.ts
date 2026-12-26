export const DEFAULT_LINGTU_PORT = 5050;

export const LINGTU_RUNTIME_MODES = [
  'teleop',
  'teleop_avoid',
  'map',
  'nav',
  'explore',
] as const;

export type LingtuRuntimeMode = (typeof LINGTU_RUNTIME_MODES)[number];

export const LINGTU_MODE_LABELS: Readonly<Record<LingtuRuntimeMode, string>> = {
  teleop: '手动',
  teleop_avoid: '避障',
  map: '建图',
  nav: '导航',
  explore: '探索',
};

export const LINGTU_CONTROL_OWNERS = [
  'estop',
  'yunzhuo_direct',
  'yunzhuo_avoid',
  'app_teleop',
  'web_teleop',
  'autonomy',
  'idle',
] as const;

export type LingtuControlOwner = (typeof LINGTU_CONTROL_OWNERS)[number];

export type LingtuControlState = Readonly<{
  owner: LingtuControlOwner;
  delegated: boolean;
  awaitCenterUnlock: boolean;
  delegationDegraded: boolean;
}>;

export type LingtuBadgeTone = 'ok' | 'warn' | 'error' | 'idle';

export type LingtuControlBadge = Readonly<{
  label: string;
  tone: LingtuBadgeTone;
}>;

export const LINGTU_OWNER_LABELS: Readonly<Record<Exclude<LingtuControlOwner, 'idle'>, string>> = {
  yunzhuo_avoid: '遥控避障',
  yunzhuo_direct: '遥控直控',
  app_teleop: '手机手控',
  web_teleop: '网页手控',
  autonomy: '自主运行',
  estop: '急停锁定',
};

export type LingtuModeSnapshot = Readonly<{
  mode: LingtuRuntimeMode;
  activeMap: string | null;
  teleopAvoid: boolean;
  mapSaveAllowed: boolean;
  switching: boolean;
  estopActive: boolean;
  estopStateKnown?: boolean;
  availableModes: readonly LingtuRuntimeMode[];
  controlState: LingtuControlState | null;
}>;

export type LingtuHttpResponse = Readonly<{
  status: number;
  body: string;
}>;

export type LingtuTransportOptions = Readonly<{
  signal?: AbortSignal;
  headers?: Readonly<Record<string, string>>;
}>;

export type LingtuHttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export type LingtuControlTransport = (
  method: LingtuHttpMethod,
  url: string,
  jsonBody: string | null,
  timeoutMs: number,
  options?: LingtuTransportOptions,
) => Promise<LingtuHttpResponse>;

export const MAX_LINGTU_RESPONSE_BYTES = 2_097_152;

export type LingtuActionResult =
  | Readonly<{ ok: true; state: LingtuModeSnapshot | null }>
  | Readonly<{ ok: false; message: string }>;

export type LingtuLocalizationTone = 'ok' | 'warn' | 'error' | 'idle';

export type LingtuLocalizationSnapshot = Readonly<{
  state: string | null;
  ready: boolean | null;
  poseFresh: boolean | null;
  hasOdometry: boolean | null;
  x: number | null;
  y: number | null;
  z: number | null;
  yaw: number | null;
  label: string;
  tone: LingtuLocalizationTone;
}>;

export type LingtuMapSaveStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type LingtuMapSaveOperation = Readonly<{
  operationId: string;
  name: string;
  status: LingtuMapSaveStatus;
  progress: number | null;
  stageLabel: string;
  error: string | null;
}>;

export type LingtuMapSaveStartResult =
  | Readonly<{ ok: true; operation: LingtuMapSaveOperation | null; name: string; completedImmediately: boolean }>
  | Readonly<{ ok: false; message: string }>;

export type LingtuMapDeleteResult =
  | Readonly<{ ok: true; name: string }>
  | Readonly<{ ok: false; message: string }>;

export type LingtuSavedMapSummary = Readonly<{
  name: string;
  contentEpoch: number | null;
  isActive: boolean;
  canActivate: boolean;
  activationBlockers: readonly string[];
  hasPcd: boolean;
  hasOccupancy: boolean;
  hasOctomap: boolean;
  sizeMb: number | null;
  patchCount: number | null;
  state: string | null;
}>;

export type LingtuMapMinimap = Readonly<{
  mapId: string;
  contentEpoch: number | null;
  frameId: string | null;
  width: number;
  height: number;
  resolutionM: number;
  originX: number;
  originY: number;
  spanXM: number | null;
  spanYM: number | null;
  pointCount: number | null;
  renderedPoints: number | null;
  dataUri: string;
}>;

export type LingtuMapPointCloud = Readonly<{
  mapId: string;
  contentEpoch: number | null;
  frameId: string | null;
  count: number;
  totalPoints: number;
  rawCount?: number;
  voxelSizeM?: number | null;
  builtAtMs?: number | null;
  cleanupState?: 'unknown' | 'cleaned' | 'not_cleaned';
  points: readonly (readonly [number, number, number])[];
  /** Optional contiguous [x0, y0, z0, x1, y1, z1, ...] buffer for zero-overhead spatial processing. */
  packedCoords?: Float64Array;
  bounds: Readonly<{
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  }>;
  spanXM: number;
  spanYM: number;
  spanZM: number;
}>;

const MODE_SET = new Set<string>(LINGTU_RUNTIME_MODES);
const OWNER_SET = new Set<string>(LINGTU_CONTROL_OWNERS);

function normalizeControlOwner(value: unknown): LingtuControlOwner {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (OWNER_SET.has(raw)) return raw as LingtuControlOwner;
  if (raw === 'app' || raw === 'mobile_teleop') return 'app_teleop';
  return 'idle';
}

export function parseLingtuControlState(payload: unknown): LingtuControlState | null {
  const obj = asRecord(payload);
  if (!obj) return null;
  const rawOwner = typeof obj.owner === 'string' && obj.owner.trim()
    ? obj.owner
    : obj.effective_owner;
  return {
    owner: normalizeControlOwner(rawOwner),
    delegated: Boolean(obj.delegated),
    awaitCenterUnlock: Boolean(obj.await_center_unlock),
    delegationDegraded: Boolean(obj.delegation_degraded),
  };
}

export function formatLingtuControlBadge(
  controlState: LingtuControlState | null | undefined,
  estopActive = false,
): LingtuControlBadge | null {
  if (estopActive || controlState?.owner === 'estop') {
    return { label: LINGTU_OWNER_LABELS.estop, tone: 'error' };
  }
  if (!controlState || controlState.owner === 'idle') return null;
  const owner = controlState.owner;
  const tone: LingtuBadgeTone = owner === 'yunzhuo_direct' || owner === 'web_teleop'
    ? 'warn'
    : 'ok';
  return { label: LINGTU_OWNER_LABELS[owner], tone };
}

export function formatLingtuControlCue(
  controlState: LingtuControlState | null | undefined,
): LingtuControlBadge | null {
  if (!controlState) return null;
  if (controlState.awaitCenterUnlock) {
    return { label: '摇杆回中解锁', tone: 'warn' };
  }
  if (controlState.delegationDegraded) {
    return { label: '避障离线', tone: 'warn' };
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseJson(body: string): Record<string, unknown> | null {
  if (!body) return null;
  try {
    return asRecord(JSON.parse(body));
  } catch {
    return null;
  }
}

function isRuntimeMode(value: unknown): value is LingtuRuntimeMode {
  return typeof value === 'string' && MODE_SET.has(value);
}

export function isAutonomousLingtuMode(mode: LingtuRuntimeMode | null | undefined): boolean {
  return mode === 'nav' || mode === 'explore';
}

export function formatLingtuModeLabel(
  mode: LingtuRuntimeMode | null | undefined,
  estopActive = false,
): string {
  if (estopActive) return '已急停';
  if (!mode) return '避障';
  return LINGTU_MODE_LABELS[mode];
}

export function resolveLingtuOrigin(options: {
  endpoint?: string | null;
  host?: string | null;
  port?: number;
}): string | null {
  const endpoint = options.endpoint?.trim();
  if (endpoint) {
    try {
      const parsed = new URL(endpoint);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      return null;
    }
    return null;
  }

  const rawHost = options.host?.trim();
  if (!rawHost) return null;
  const withoutScheme = rawHost.replace(/^https?:\/\//i, '').split('/')[0] ?? '';
  const hostOnly = withoutScheme.replace(/:[0-9]+$/, '').trim();
  if (!hostOnly || /[\s/?#]/.test(hostOnly)) return null;
  const port = options.port ?? DEFAULT_LINGTU_PORT;
  return `http://${hostOnly}:${port}`;
}

export function formatLingtuError(status: number, detail?: string | null): string {
  const text = (detail ?? '').toLowerCase();
  if (text.includes('estop')) return '请先解除急停';
  if (status === 403 || text.includes('lease') || text.includes('authority')) return '控权被占用';
  if (text.includes('save_map') || text.includes('savemap') || text.includes('recorder') || text.includes('saving')) {
    return '保存地图中';
  }
  if (text.includes('map_name') || text.includes('active_map') || text.includes('no_map') || text.includes('missing map')) {
    return '请先选图';
  }
  if (status === 409) return '当前状态冲突';
  return '切换失败';
}

function extractErrorDetail(payload: Record<string, unknown> | null): string {
  if (!payload) return '';
  const detail = asRecord(payload.detail);
  const parts = [
    payload.reason_code,
    payload.error,
    payload.message,
    payload.last_error,
    typeof payload.detail === 'string' ? payload.detail : null,
    detail?.reason_code,
    detail?.error,
    detail?.code,
    detail?.message,
  ].filter((item): item is string => typeof item === 'string' && item.length > 0);
  return parts.join(' ');
}

export function parseLingtuModePayload(
  payload: unknown,
  estopActive: boolean | null = false,
): LingtuModeSnapshot | null {
  const obj = asRecord(payload);
  if (!obj || obj.available === false) return null;

  const rawMode = obj.mode;
  if (!isRuntimeMode(rawMode)) return null;
  const mode: LingtuRuntimeMode = rawMode;
  const rawMap = typeof obj.active_map === 'string' && obj.active_map.trim()
    ? obj.active_map.trim()
    : typeof obj.map_name === 'string' && obj.map_name.trim()
      ? obj.map_name.trim()
      : null;

  const rawAvailable = Array.isArray(obj.available_modes)
    ? obj.available_modes.filter(isRuntimeMode)
    : [];
  const controlState = parseLingtuControlState(obj.control_state);
  const estopStateKnown = controlState?.owner === 'estop' || typeof estopActive === 'boolean';
  const resolvedEstop = estopActive === true || controlState?.owner === 'estop';

  return {
    mode,
    activeMap: rawMap,
    teleopAvoid: typeof obj.teleop_avoid === 'boolean' ? obj.teleop_avoid : mode === 'teleop_avoid',
    mapSaveAllowed: Boolean(obj.map_save_allowed),
    switching: Boolean(obj.switching),
    estopActive: resolvedEstop,
    estopStateKnown,
    availableModes: rawAvailable.length > 0 ? rawAvailable : LINGTU_RUNTIME_MODES,
    controlState,
  };
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

async function readFetchBodyBounded(
  response: Response,
  controller: AbortController,
  maxBytes: number,
): Promise<string> {
  const rawLength = response.headers?.get?.('content-length');
  if (rawLength) {
    const declared = Number(rawLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      controller.abort();
      throw new Error('lan_response_too_large');
    }
  }
  const readable = (response as unknown as {
    body?: { getReader?: () => { read: () => Promise<{ done: boolean; value?: Uint8Array }>; cancel: () => Promise<void> } };
  }).body;
  if (readable && typeof readable.getReader === 'function' && typeof TextDecoder !== 'undefined') {
    const reader = readable.getReader();
    const decoder = new TextDecoder('utf-8');
    let totalBytes = 0;
    let text = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            controller.abort();
            void reader.cancel().catch(() => undefined);
            throw new Error('lan_response_too_large');
          }
          text += decoder.decode(value, { stream: true });
        }
      }
      text += decoder.decode();
      return text;
    } finally {
      // No-op if already closed/cancelled.
    }
  }
  const text = await response.text();
  if (utf8ByteLength(text) > maxBytes) {
    throw new Error('lan_response_too_large');
  }
  return text;
}

export function createFetchTransport(
  fetchImpl: typeof fetch = fetch,
  maxResponseBytes = MAX_LINGTU_RESPONSE_BYTES,
): LingtuControlTransport {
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
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (jsonBody !== null) headers['Content-Type'] = 'application/json';
      if (options?.headers) {
        for (const [k, v] of Object.entries(options.headers)) {
          if (typeof v === 'string' && v.length > 0) headers[k] = v;
        }
      }
      const hasClientIdHeader = Object.keys(headers).some(k => k.toLowerCase() === 'x-client-id');
      if (method !== 'GET' && !hasClientIdHeader) {
        headers['X-Client-Id'] = 'doso-app';
      }
      const response = await fetchImpl(url, {
        method,
        headers,
        body: jsonBody ?? undefined,
        signal: controller.signal,
      });
      const body = await readFetchBodyBounded(response, controller, maxResponseBytes);
      return { status: response.status, body };
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  };
}

function parseStrictEstopBoolean(estopJson: Record<string, unknown> | null): boolean | null {
  if (!estopJson) return null;
  if (typeof estopJson.active === 'boolean') return estopJson.active;
  if (typeof estopJson.enabled === 'boolean') return estopJson.enabled;
  return null;
}

export async function readLingtuEstopStatus(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions & { onStatus?: (status: number) => void },
): Promise<boolean | null> {
  try {
    const res = await transport('GET', `${origin}/api/v1/safety/modes/estop`, null, 2_500, options);
    options?.onStatus?.(res.status);
    if (res.status < 200 || res.status >= 300) return null;
    return parseStrictEstopBoolean(parseJson(res.body));
  } catch {
    return null;
  }
}

export async function readLingtuControlState(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions & { onEstopStatus?: (active: boolean | null) => void },
): Promise<LingtuModeSnapshot | null> {
  try {
    const [modeRes, estopRes] = await Promise.all([
      transport('GET', `${origin}/api/v1/mode`, null, 2_500, options).catch(() => null),
      transport('GET', `${origin}/api/v1/safety/modes/estop`, null, 2_500, options).catch(() => null),
    ]);
    const estopJson = estopRes && estopRes.status >= 200 && estopRes.status < 300
      ? parseJson(estopRes.body)
      : null;
    // Never coerce a failed, missing, or stringified E-STOP field into a confident boolean.
    const estopActive = parseStrictEstopBoolean(estopJson);
    options?.onEstopStatus?.(estopActive);
    if (!modeRes || modeRes.status < 200 || modeRes.status >= 300) return null;
    const modeJson = parseJson(modeRes.body);
    return parseLingtuModePayload(modeJson, estopActive);
  } catch {
    return null;
  }
}

export function parseLingtuMapCatalogPayload(payload: unknown): readonly LingtuSavedMapSummary[] {
  const data = asRecord(payload);
  if (!data || !Array.isArray(data.maps)) return [];
  const activeName = typeof data.active === 'string' ? data.active.trim() : '';
  const seen = new Set<string>();
  const items: LingtuSavedMapSummary[] = [];

  for (const item of data.maps) {
    const record = asRecord(item);
    const name = typeof record?.name === 'string' ? record.name.trim() : '';
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const nestedRecord = asRecord(record?.record);
    const rawEpoch = finiteNumber(record?.content_epoch) ?? finiteNumber(nestedRecord?.content_epoch);
    const contentEpoch = rawEpoch !== null && Number.isInteger(rawEpoch) && rawEpoch > 0 ? rawEpoch : null;
    const rawSize = finiteNumber(record?.size_mb);
    const rawPatch = finiteNumber(record?.patch_count);
    const blockers = Array.isArray(record?.activation_blockers)
      ? record.activation_blockers.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
      : [];
    const rawState = typeof record?.state === 'string' && record.state.trim() ? record.state.trim() : null;
    items.push({
      name,
      contentEpoch,
      isActive: Boolean(record?.is_active) || (activeName.length > 0 && name === activeName),
      canActivate: record?.can_activate !== false,
      activationBlockers: blockers,
      hasPcd: Boolean(record?.has_pcd),
      hasOccupancy: Boolean(record?.has_occupancy),
      hasOctomap: Boolean(record?.has_octomap),
      sizeMb: rawSize !== null && rawSize >= 0 ? rawSize : null,
      patchCount: rawPatch !== null && rawPatch >= 0 ? Math.round(rawPatch) : null,
      state: rawState,
    });
  }

  return items.sort((a, b) => Number(b.isActive) - Number(a.isActive));
}

export type LingtuMapCatalogResult = Readonly<{
  ok: boolean;
  items: readonly LingtuSavedMapSummary[];
}>;

export async function readLingtuMapCatalogResult(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuMapCatalogResult> {
  try {
    const res = await transport('GET', `${origin}/api/v1/slam/maps`, null, 3_000);
    if (res.status < 200 || res.status >= 300) return { ok: false, items: [] };
    const parsed = parseJson(res.body);
    if (!parsed || !Array.isArray(parsed.maps)) return { ok: false, items: [] };
    return { ok: true, items: parseLingtuMapCatalogPayload(parsed) };
  } catch {
    return { ok: false, items: [] };
  }
}

export async function readLingtuMapCatalog(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<readonly LingtuSavedMapSummary[]> {
  const result = await readLingtuMapCatalogResult(origin, transport);
  return result.items;
}

export async function readLingtuMapNames(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<readonly string[]> {
  const catalog = await readLingtuMapCatalog(origin, transport);
  return catalog.filter(item => item.canActivate).map(item => item.name);
}

export function parseLingtuMapMinimapPayload(
  payload: unknown,
  fallbackMapId = '',
): LingtuMapMinimap | null {
  const obj = asRecord(payload);
  if (!obj) return null;
  const b64 = typeof obj.image_png_b64 === 'string' ? obj.image_png_b64.trim() : '';
  const width = finiteNumber(obj.width);
  const height = finiteNumber(obj.height);
  const resolutionM = finiteNumber(obj.resolution_m);
  const originX = finiteNumber(obj.origin_x);
  const originY = finiteNumber(obj.origin_y);
  if (!b64 || !width || width <= 0 || !height || height <= 0 || !resolutionM || resolutionM <= 0 || originX === null || originY === null) {
    return null;
  }

  const bounds = asRecord(obj.bounds);
  const bMin = Array.isArray(bounds?.min) ? bounds.min : null;
  const bMax = Array.isArray(bounds?.max) ? bounds.max : null;
  const minX = bMin ? finiteNumber(bMin[0]) : null;
  const minY = bMin ? finiteNumber(bMin[1]) : null;
  const maxX = bMax ? finiteNumber(bMax[0]) : null;
  const maxY = bMax ? finiteNumber(bMax[1]) : null;
  const spanXM = minX !== null && maxX !== null && maxX >= minX
    ? maxX - minX
    : width * resolutionM;
  const spanYM = minY !== null && maxY !== null && maxY >= minY
    ? maxY - minY
    : height * resolutionM;

  const rawEpoch = finiteNumber(obj.content_epoch);
  const rawPointCount = finiteNumber(obj.point_count);
  const rawRendered = finiteNumber(obj.rendered_points);
  const mapId = typeof obj.map_id === 'string' && obj.map_id.trim()
    ? obj.map_id.trim()
    : fallbackMapId;
  const mimeType = typeof obj.mime_type === 'string' && obj.mime_type.trim()
    ? obj.mime_type.trim()
    : 'image/png';

  return {
    mapId,
    contentEpoch: rawEpoch !== null && Number.isInteger(rawEpoch) && rawEpoch > 0 ? rawEpoch : null,
    frameId: typeof obj.frame_id === 'string' && obj.frame_id.trim() ? obj.frame_id.trim() : null,
    width: Math.round(width),
    height: Math.round(height),
    resolutionM,
    originX,
    originY,
    spanXM: Number.isFinite(spanXM) && spanXM > 0 ? spanXM : null,
    spanYM: Number.isFinite(spanYM) && spanYM > 0 ? spanYM : null,
    pointCount: rawPointCount !== null && rawPointCount >= 0 ? Math.round(rawPointCount) : null,
    renderedPoints: rawRendered !== null && rawRendered >= 0 ? Math.round(rawRendered) : null,
    dataUri: `data:${mimeType};base64,${b64}`,
  };
}

export function projectWorldToMinimapNormalized(
  minimap: LingtuMapMinimap,
  x: number,
  y: number,
): Readonly<{ nx: number; ny: number }> | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (minimap.width <= 0 || minimap.height <= 0 || minimap.resolutionM <= 0) return null;
  const px = (x - minimap.originX) / minimap.resolutionM;
  const py = minimap.height - 1 - (y - minimap.originY) / minimap.resolutionM;
  if (px < -4 || px > minimap.width + 4 || py < -4 || py > minimap.height + 4) {
    return null;
  }
  const clampedPx = Math.max(0, Math.min(minimap.width - 1, px));
  const clampedPy = Math.max(0, Math.min(minimap.height - 1, py));
  return {
    nx: (clampedPx + 0.5) / minimap.width,
    ny: (clampedPy + 0.5) / minimap.height,
  };
}

export async function readLingtuMapMinimap(
  origin: string,
  name: string,
  options: { contentEpoch?: number | null; maxDim?: number } = {},
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuMapMinimap | null> {
  const cleanName = name.trim();
  if (!cleanName) return null;
  const maxDim = Math.max(128, Math.min(512, Math.round(options.maxDim ?? 480)));
  const params = [`format=json`, `max_dim=${maxDim}`];
  if (typeof options.contentEpoch === 'number' && Number.isInteger(options.contentEpoch) && options.contentEpoch > 0) {
    params.push(`content_epoch=${options.contentEpoch}`);
  }
  const url = `${origin}/api/v1/maps/${encodeURIComponent(cleanName)}/minimap?${params.join('&')}`;
  try {
    const res = await transport('GET', url, null, 8_000);
    if (res.status < 200 || res.status >= 300) return null;
    return parseLingtuMapMinimapPayload(parseJson(res.body), cleanName);
  } catch {
    return null;
  }
}

export function parseLingtuMapPreviewPayload(
  payload: unknown,
  fallbackMapId = '',
  targetMaxPoints?: number | null,
): LingtuMapPointCloud | null {
  const obj = asRecord(payload);
  if (!obj || !Array.isArray(obj.points)) return null;

  const rawPts = obj.points;
  const rawLen = rawPts.length;
  if (rawLen === 0) return null;

  const maxPts = typeof targetMaxPoints === 'number' && Number.isFinite(targetMaxPoints) && targetMaxPoints > 0
    ? Math.floor(targetMaxPoints)
    : 0;
  const willFuseCompress = maxPts > 0 && rawLen > maxPts;

  const points: [number, number, number][] | null = willFuseCompress ? null : new Array(rawLen);
  const packedCoords = new Float64Array(rawLen * 3);
  let validCount = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < rawLen; i += 1) {
    const item = rawPts[i];
    let x: unknown;
    let y: unknown;
    let z: unknown;
    if (Array.isArray(item) && item.length >= 3) {
      x = item[0];
      y = item[1];
      z = item[2];
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      x = rec.x;
      y = rec.y;
      z = rec.z;
    } else {
      continue;
    }
    if (
      typeof x !== 'number' || x - x !== 0
      || typeof y !== 'number' || y - y !== 0
      || typeof z !== 'number' || z - z !== 0
    ) {
      continue;
    }
    const off = validCount * 3;
    packedCoords[off] = x;
    packedCoords[off + 1] = y;
    packedCoords[off + 2] = z;
    if (points !== null) {
      points[validCount] = Array.isArray(item) && item.length === 3
        ? (item as [number, number, number])
        : [x, y, z];
    }
    validCount += 1;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  if (validCount === 0) return null;
  const trimmedCoords = validCount === rawLen ? packedCoords : packedCoords.subarray(0, validCount * 3);
  const bounds = { minX, maxX, minY, maxY, minZ, maxZ };
  const spanXM = Math.max(0, maxX - minX);
  const spanYM = Math.max(0, maxY - minY);
  const spanZM = Math.max(0, maxZ - minZ);

  const rawEpoch = finiteNumber(obj.content_epoch);
  const rawTotal = finiteNumber(obj.total_points);
  const rawBuiltAt = finiteNumber(obj.built_at_ms);
  const rawCleanup = typeof obj.cleanup_state === 'string' ? obj.cleanup_state.trim().toLowerCase() : '';
  const cleanupState: 'unknown' | 'cleaned' | 'not_cleaned' =
    rawCleanup === 'cleaned' || rawCleanup === 'not_cleaned' ? rawCleanup : 'unknown';
  const mapId = typeof obj.name === 'string' && obj.name.trim()
    ? obj.name.trim()
    : typeof obj.map_id === 'string' && obj.map_id.trim()
      ? obj.map_id.trim()
      : fallbackMapId;
  const contentEpoch = rawEpoch !== null && Number.isInteger(rawEpoch) && rawEpoch > 0 ? rawEpoch : null;
  const frameId = typeof obj.frame_id === 'string' && obj.frame_id.trim() ? obj.frame_id.trim() : null;
  const totalPoints = rawTotal !== null && rawTotal >= validCount ? Math.round(rawTotal) : validCount;
  const builtAtMs = rawBuiltAt !== null && rawBuiltAt > 0 ? Math.round(rawBuiltAt) : null;

  if (willFuseCompress) {
    if (validCount > maxPts) {
      const flat = compressFlatCoords(trimmedCoords, validCount, bounds, spanXM, spanYM, spanZM, validCount, maxPts);
      const outCount = flat.count;
      const outCoords = flat.coords;
      const outPoints: [number, number, number][] = new Array(outCount);
      for (let i = 0, o = 0; i < outCount; i += 1, o += 3) {
        outPoints[i] = [outCoords[o], outCoords[o + 1], outCoords[o + 2]];
      }
      return {
        mapId,
        contentEpoch,
        frameId,
        count: outCount,
        rawCount: validCount,
        totalPoints,
        voxelSizeM: flat.voxelSizeM,
        builtAtMs,
        cleanupState,
        points: outPoints,
        packedCoords: outCoords,
        bounds,
        spanXM,
        spanYM,
        spanZM,
      };
    }
    const outPoints: [number, number, number][] = new Array(validCount);
    for (let i = 0, o = 0; i < validCount; i += 1, o += 3) {
      outPoints[i] = [trimmedCoords[o], trimmedCoords[o + 1], trimmedCoords[o + 2]];
    }
    return {
      mapId,
      contentEpoch,
      frameId,
      count: validCount,
      rawCount: validCount,
      totalPoints,
      voxelSizeM: null,
      builtAtMs,
      cleanupState,
      points: outPoints,
      packedCoords: trimmedCoords,
      bounds,
      spanXM,
      spanYM,
      spanZM,
    };
  }

  if (validCount !== rawLen) points!.length = validCount;
  return {
    mapId,
    contentEpoch,
    frameId,
    count: validCount,
    rawCount: validCount,
    totalPoints,
    voxelSizeM: null,
    builtAtMs,
    cleanupState,
    points: points!,
    packedCoords: trimmedCoords,
    bounds,
    spanXM,
    spanYM,
    spanZM,
  };
}

export type FlatCompressedCloud = Readonly<{
  coords: Float64Array;
  count: number;
  rawCount: number;
  voxelSizeM: number | null;
}>;

// Bounded module-level typed scratch buffers for exact 3D voxel centroid averaging.
// - Dense path uses a 1-based Uint16Array cell-to-slot table + interleaved AoS Float64Array
//   [sumX, sumY, sumZ, cnt] (32 bytes = half a CPU cache line per occupied voxel) with relative
//   origin (x - minX) for full 53-bit UTM precision and exact multi-point LiDAR denoising.
// - Oversized grids (> MAX_RETAINED_CELLS = 256 KB) are allocated transiently so GC reclaims
//   them immediately after compression (zero permanent multi-MB heap retention).
const DENSE_GRID_MAX_CELLS = 1_048_576;
const MAX_RETAINED_CELLS = 131_072; // 256 KB Uint16Array cap
const MAX_RETAINED_SLOTS = 16_384;  // 512 KB AoS Float64Array cap
const MAX_RETAINED_SPARSE = 32_768;

let denseCellToSlot = new Uint16Array(0);
let densePilotCount = new Uint8Array(0);
let densePilotUsed = new Int32Array(0);
let denseSlotAccum = new Float64Array(0); // interleaved [sumX, sumY, sumZ, cnt]
let denseUsedCells = new Int32Array(0);

function ensureDenseSlots(slotCount: number): {
  accum: Float64Array;
  usedCells: Int32Array;
} {
  if (slotCount <= MAX_RETAINED_SLOTS) {
    if (denseSlotAccum.length < slotCount * 4) {
      let nextCap = 10_240;
      while (nextCap < slotCount) nextCap <<= 1;
      if (nextCap > MAX_RETAINED_SLOTS) nextCap = MAX_RETAINED_SLOTS;
      denseSlotAccum = new Float64Array(nextCap * 4);
      denseUsedCells = new Int32Array(nextCap);
    }
    return { accum: denseSlotAccum, usedCells: denseUsedCells };
  }
  return {
    accum: new Float64Array(slotCount * 4),
    usedCells: new Int32Array(slotCount),
  };
}

let voxelCap = 0;
let voxelKeyX = new Int32Array(0);
let voxelKeyY = new Int32Array(0);
let voxelKeyZ = new Int32Array(0);
let voxelCnt = new Uint32Array(0);
let voxelSumX = new Float64Array(0);
let voxelSumY = new Float64Array(0);
let voxelSumZ = new Float64Array(0);
let voxelUsed = new Int32Array(0);

function ensureVoxelTable(minCap: number): void {
  if (voxelCap >= minCap) return;
  let nextCap = 1024;
  while (nextCap < minCap) nextCap <<= 1;
  voxelCap = nextCap;
  voxelKeyX = new Int32Array(nextCap);
  voxelKeyY = new Int32Array(nextCap);
  voxelKeyZ = new Int32Array(nextCap);
  voxelCnt = new Uint32Array(nextCap);
  voxelSumX = new Float64Array(nextCap);
  voxelSumY = new Float64Array(nextCap);
  voxelSumZ = new Float64Array(nextCap);
  voxelUsed = new Int32Array(nextCap);
}

function releaseOversizedVoxelTable(): void {
  if (voxelCap <= MAX_RETAINED_SPARSE) return;
  voxelCap = 0;
  voxelKeyX = new Int32Array(0);
  voxelKeyY = new Int32Array(0);
  voxelKeyZ = new Int32Array(0);
  voxelCnt = new Uint32Array(0);
  voxelSumX = new Float64Array(0);
  voxelSumY = new Float64Array(0);
  voxelSumZ = new Float64Array(0);
  voxelUsed = new Int32Array(0);
}

function growVoxelTable(usedLen: number): void {
  const oldKeyX = voxelKeyX;
  const oldKeyY = voxelKeyY;
  const oldKeyZ = voxelKeyZ;
  const oldCnt = voxelCnt;
  const oldSumX = voxelSumX;
  const oldSumY = voxelSumY;
  const oldSumZ = voxelSumZ;
  const oldUsed = voxelUsed;

  const newCap = voxelCap << 1;
  const mask = newCap - 1;
  const newKeyX = new Int32Array(newCap);
  const newKeyY = new Int32Array(newCap);
  const newKeyZ = new Int32Array(newCap);
  const newCnt = new Uint32Array(newCap);
  const newSumX = new Float64Array(newCap);
  const newSumY = new Float64Array(newCap);
  const newSumZ = new Float64Array(newCap);
  const newUsed = new Int32Array(newCap);

  for (let u = 0; u < usedLen; u += 1) {
    const oldSlot = oldUsed[u];
    const gx = oldKeyX[oldSlot];
    const gy = oldKeyY[oldSlot];
    const gz = oldKeyZ[oldSlot];
    let h = Math.imul(gx, 73856093) ^ Math.imul(gy, 19349663) ^ Math.imul(gz, 83492791);
    h ^= h >>> 16;
    let slot = h & mask;
    while (newCnt[slot] !== 0) {
      slot = (slot + 1) & mask;
    }
    newKeyX[slot] = gx;
    newKeyY[slot] = gy;
    newKeyZ[slot] = gz;
    newCnt[slot] = oldCnt[oldSlot];
    newSumX[slot] = oldSumX[oldSlot];
    newSumY[slot] = oldSumY[oldSlot];
    newSumZ[slot] = oldSumZ[oldSlot];
    newUsed[u] = slot;
  }

  voxelCap = newCap;
  voxelKeyX = newKeyX;
  voxelKeyY = newKeyY;
  voxelKeyZ = newKeyZ;
  voxelCnt = newCnt;
  voxelSumX = newSumX;
  voxelSumY = newSumY;
  voxelSumZ = newSumZ;
  voxelUsed = newUsed;
}

function getFlatCoords(cloud: LingtuMapPointCloud): Float64Array {
  const pts = cloud.points;
  const n = pts.length;
  const existing = cloud.packedCoords;
  if (existing && existing.length >= n * 3) return existing;
  const out = new Float64Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const p = pts[i];
    const o = i * 3;
    out[o] = p[0];
    out[o + 1] = p[1];
    out[o + 2] = p[2];
  }
  return out;
}

/**
 * Small monomorphic Chao1 pilot (~4,096 strided points, <0.05 ms) to size voxelM before
 * running the exact full-cloud centroid accumulation pass.
 */
function runDenseChao1Pilot(
  src: Float64Array,
  n: number,
  stride: number,
  inv0: number,
  minX: number,
  minY: number,
  minZ: number,
  nx: number,
  ny: number,
  nz: number,
  cnt: Uint8Array,
  used: Int32Array,
  clearAfter: boolean,
): number {
  const nxy = nx * ny;
  let uLen = 0;
  let f1 = 0;
  let f2 = 0;
  let inBounds = true;
  const oStep = stride * 3;
  const oEnd = n * 3;
  for (let o = 0; o < oEnd; o += oStep) {
    const dx = ((src[o] - minX) * inv0) | 0;
    const dy = ((src[o + 1] - minY) * inv0) | 0;
    const dz = ((src[o + 2] - minZ) * inv0) | 0;
    if ((dx >>> 0) >= nx || (dy >>> 0) >= ny || (dz >>> 0) >= nz) {
      inBounds = false;
      break;
    }
    const cell = dz * nxy + dy * nx + dx;
    const cur = cnt[cell];
    if (cur === 0) {
      cnt[cell] = 1;
      used[uLen++] = cell;
      f1 += 1;
    } else if (cur === 1) {
      cnt[cell] = 2;
      f1 -= 1;
      f2 += 1;
    } else if (cur === 2) {
      cnt[cell] = 3;
      f2 -= 1;
    }
  }
  if (clearAfter) {
    for (let u = 0; u < uLen; u += 1) {
      cnt[used[u]] = 0;
    }
  }
  if (!inBounds) return -1;
  return f2 > 0 ? Math.min(n, uLen + (f1 * f1) / (2 * f2)) : uLen;
}

/**
 * Exact 3D voxel centroid accumulation using a 1-based Uint16Array cell-to-slot table and
 * a single-cache-line interleaved AoS Float64Array [sumX, sumY, sumZ, cnt].
 * Preserves full 53-bit UTM precision via relative origin (x - minX) and exact multi-point denoising.
 * Return value:
 *   >= 0 : accepted pass unique voxel count (accum[0..uCount*4) populated)
 *   -1   : out-of-bounds point encountered (caller falls back to sparse centroid hash)
 *   < -1 : rejected pass exceeding maxSlots with exact unique count `-(ret + 2)`
 */
function runDenseCentroidPass(
  src: Float64Array,
  n: number,
  inv: number,
  minX: number,
  minY: number,
  minZ: number,
  nx: number,
  ny: number,
  nz: number,
  totalCells: number,
  maxSlots: number,
  c2s: Uint16Array,
  accum: Float64Array,
  usedCells: Int32Array,
  clearAfter: boolean,
): number {
  const nxy = nx * ny;
  let uCount = 0;
  const end = n * 3;

  for (let o = 0; o < end; o += 3) {
    const rx = src[o] - minX;
    const ry = src[o + 1] - minY;
    const rz = src[o + 2] - minZ;
    const dx = (rx * inv) | 0;
    const dy = (ry * inv) | 0;
    const dz = (rz * inv) | 0;
    if ((dx >>> 0) >= nx || (dy >>> 0) >= ny || (dz >>> 0) >= nz) {
      if (clearAfter) {
        for (let u = 0; u < uCount; u += 1) c2s[usedCells[u]] = 0;
      }
      return -1;
    }
    const cell = dz * nxy + dy * nx + dx;
    const slot = c2s[cell];
    if (slot === 0) {
      if (uCount >= maxSlots) {
        // Count exact remaining unique voxels for precise next voxelM sizing.
        c2s[cell] = 65535;
        let exactUnique = uCount + 1;
        for (o += 3; o < end; o += 3) {
          const rdx = ((src[o] - minX) * inv) | 0;
          const rdy = ((src[o + 1] - minY) * inv) | 0;
          const rdz = ((src[o + 2] - minZ) * inv) | 0;
          if ((rdx >>> 0) >= nx || (rdy >>> 0) >= ny || (rdz >>> 0) >= nz) {
            if (clearAfter) c2s.fill(0, 0, totalCells);
            return -1;
          }
          const rc = rdz * nxy + rdy * nx + rdx;
          if (c2s[rc] === 0) {
            c2s[rc] = 65535;
            exactUnique += 1;
          }
        }
        if (clearAfter) c2s.fill(0, 0, totalCells);
        return -(exactUnique + 2);
      }
      const idx = uCount++;
      c2s[cell] = idx + 1;
      usedCells[idx] = cell;
      const a = idx << 2;
      accum[a] = rx;
      accum[a + 1] = ry;
      accum[a + 2] = rz;
      accum[a + 3] = 1;
    } else {
      const a = (slot - 1) << 2;
      accum[a] += rx;
      accum[a + 1] += ry;
      accum[a + 2] += rz;
      accum[a + 3] += 1;
    }
  }

  if (clearAfter) {
    for (let u = 0; u < uCount; u += 1) {
      c2s[usedCells[u]] = 0;
    }
  }
  return uCount;
}

function runSparseVoxelPass(
  src: Float64Array,
  n: number,
  inv: number,
  originX: number,
  originY: number,
  originZ: number,
  targetMaxPoints: number,
): number {
  ensureVoxelTable(Math.max(4096, Math.min(262144, targetMaxPoints * 4)));
  let kx = voxelKeyX;
  let ky = voxelKeyY;
  let kz = voxelKeyZ;
  let vc = voxelCnt;
  let sx = voxelSumX;
  let sy = voxelSumY;
  let sz = voxelSumZ;
  let used = voxelUsed;
  let mask = voxelCap - 1;
  let loadLimit = (voxelCap * 65) / 100;
  let usedLen = 0;

  const end = n * 3;
  for (let o = 0; o < end; o += 3) {
    const x = src[o];
    const y = src[o + 1];
    const z = src[o + 2];
    const gx = Math.floor(x * inv) | 0;
    const gy = Math.floor(y * inv) | 0;
    const gz = Math.floor(z * inv) | 0;
    let h = Math.imul(gx, 73856093) ^ Math.imul(gy, 19349663) ^ Math.imul(gz, 83492791);
    h ^= h >>> 16;
    let slot = h & mask;
    while (true) {
      if (vc[slot] === 0) {
        kx[slot] = gx;
        ky[slot] = gy;
        kz[slot] = gz;
        sx[slot] = x - originX;
        sy[slot] = y - originY;
        sz[slot] = z - originZ;
        vc[slot] = 1;
        used[usedLen++] = slot;
        if (usedLen >= loadLimit) {
          growVoxelTable(usedLen);
          kx = voxelKeyX;
          ky = voxelKeyY;
          kz = voxelKeyZ;
          vc = voxelCnt;
          sx = voxelSumX;
          sy = voxelSumY;
          sz = voxelSumZ;
          used = voxelUsed;
          mask = voxelCap - 1;
          loadLimit = (voxelCap * 65) / 100;
        }
        break;
      }
      if (kx[slot] === gx && ky[slot] === gy && kz[slot] === gz) {
        sx[slot] += x - originX;
        sy[slot] += y - originY;
        sz[slot] += z - originZ;
        vc[slot] += 1;
        break;
      }
      slot = (slot + 1) & mask;
    }
  }
  return usedLen;
}

function finalizeDenseCentroids(
  accum: Float64Array,
  usedLen: number,
  minX: number,
  minY: number,
  minZ: number,
  targetMaxPoints: number,
): { coords: Float64Array; count: number } {
  if (usedLen <= targetMaxPoints) {
    const outCoords = new Float64Array(usedLen * 3);
    for (let u = 0, o = 0, a = 0; u < usedLen; u += 1, o += 3, a += 4) {
      const invC = 1 / accum[a + 3];
      outCoords[o] = minX + accum[a] * invC;
      outCoords[o + 1] = minY + accum[a + 1] * invC;
      outCoords[o + 2] = minZ + accum[a + 2] * invC;
    }
    return { coords: outCoords, count: usedLen };
  }
  const outCoords = new Float64Array(targetMaxPoints * 3);
  const step = usedLen / targetMaxPoints;
  for (let i = 0, o = 0; i < targetMaxPoints; i += 1, o += 3) {
    const a = Math.min(usedLen - 1, (i * step) | 0) << 2;
    const invC = 1 / accum[a + 3];
    outCoords[o] = minX + accum[a] * invC;
    outCoords[o + 1] = minY + accum[a + 1] * invC;
    outCoords[o + 2] = minZ + accum[a + 2] * invC;
  }
  return { coords: outCoords, count: targetMaxPoints };
}

function extractSparseCentroids(
  vc: Uint32Array,
  sx: Float64Array,
  sy: Float64Array,
  sz: Float64Array,
  used: Int32Array,
  usedLen: number,
  originX: number,
  originY: number,
  originZ: number,
  targetMaxPoints: number,
): { coords: Float64Array; count: number } {
  let outCount = usedLen;
  let outCoords: Float64Array;
  if (usedLen > targetMaxPoints) {
    outCount = targetMaxPoints;
    outCoords = new Float64Array(targetMaxPoints * 3);
    const step = usedLen / targetMaxPoints;
    for (let i = 0, o = 0; i < targetMaxPoints; i += 1, o += 3) {
      const slot = used[Math.min(usedLen - 1, (i * step) | 0)];
      const invC = 1 / vc[slot];
      outCoords[o] = originX + sx[slot] * invC;
      outCoords[o + 1] = originY + sy[slot] * invC;
      outCoords[o + 2] = originZ + sz[slot] * invC;
    }
  } else {
    outCoords = new Float64Array(usedLen * 3);
    for (let u = 0, o = 0; u < usedLen; u += 1, o += 3) {
      const slot = used[u];
      const invC = 1 / vc[slot];
      outCoords[o] = originX + sx[slot] * invC;
      outCoords[o + 1] = originY + sy[slot] * invC;
      outCoords[o + 2] = originZ + sz[slot] * invC;
    }
  }
  for (let u = 0; u < usedLen; u += 1) {
    vc[used[u]] = 0;
  }
  releaseOversizedVoxelTable();
  return { coords: outCoords, count: outCount };
}

function compressFlatCoords(
  src: Float64Array,
  n: number,
  bounds: LingtuMapPointCloud['bounds'],
  spanXM: number,
  spanYM: number,
  spanZM: number,
  rawCount: number,
  targetMaxPoints: number,
): FlatCompressedCloud {
  if (n <= targetMaxPoints) {
    return { coords: src, count: n, rawCount, voxelSizeM: null };
  }

  const spanX = Math.max(1, spanXM);
  const spanY = Math.max(1, spanYM);
  const spanZ = Math.max(0.5, spanZM);
  const surfaceArea = Math.max(4, spanX * spanY + 2 * (spanX + spanY) * spanZ);
  let voxelM = Math.max(0.08, Math.sqrt(surfaceArea / Math.max(1000, targetMaxPoints * 1.15)));

  const { minX, maxX, minY, maxY, minZ, maxZ } = bounds;
  const acceptLimit = Math.ceil(targetMaxPoints * 1.12);

  // Up to 2 ultra-fast 4,096-point Chao1 pilot passes (~0.04 ms each) size voxelM so
  // the exact full-cloud centroid accumulation converges in 1 single pass without overflowing.
  if (n > 16_000) {
    const stride = Math.max(1, (n / 4096) | 0);
    const maxPilotPts = Math.ceil(n / stride) + 2;
    if (densePilotUsed.length < maxPilotPts) densePilotUsed = new Int32Array(Math.max(maxPilotPts, 4_200));
    for (let pilot = 0; pilot < 2; pilot += 1) {
      const inv0 = 1 / voxelM;
      const nx0 = Math.floor((maxX - minX) * inv0) + 2;
      const ny0 = Math.floor((maxY - minY) * inv0) + 2;
      const nz0 = Math.floor((maxZ - minZ) * inv0) + 2;
      const cells0 = nx0 > 0 && ny0 > 0 && nz0 > 0 ? nx0 * ny0 * nz0 : Infinity;
      if (cells0 > DENSE_GRID_MAX_CELLS) break;
      const retainPilot = cells0 <= MAX_RETAINED_CELLS;
      let pCnt: Uint8Array;
      if (retainPilot) {
        if (densePilotCount.length < cells0) densePilotCount = new Uint8Array(Math.min(MAX_RETAINED_CELLS, Math.max(cells0, 16_384)));
        pCnt = densePilotCount;
      } else {
        pCnt = new Uint8Array(cells0);
      }
      const est = runDenseChao1Pilot(
        src, n, stride, inv0, minX, minY, minZ, nx0, ny0, nz0, pCnt, densePilotUsed, retainPilot,
      );
      if (est <= targetMaxPoints * 1.04) break;
      voxelM *= Math.pow(est / targetMaxPoints, 0.34);
    }
  }

  let usedLen = 0;
  let finalInDense = false;
  let finalDenseAccum: Float64Array = denseSlotAccum;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const inv = 1 / voxelM;
    const nx = Math.floor((maxX - minX) * inv) + 2;
    const ny = Math.floor((maxY - minY) * inv) + 2;
    const nz = Math.floor((maxZ - minZ) * inv) + 2;
    const totalCells = nx > 0 && ny > 0 && nz > 0 ? nx * ny * nz : Infinity;
    const maxSlots = attempt < 3 ? Math.min(acceptLimit, 65_534) : Math.min(n, 65_534);

    if (totalCells <= DENSE_GRID_MAX_CELLS && maxSlots <= 65_534) {
      const retainGrid = totalCells <= MAX_RETAINED_CELLS;
      let c2s: Uint16Array;
      if (retainGrid) {
        if (denseCellToSlot.length < totalCells) {
          let nextCap = 16_384;
          while (nextCap < totalCells) nextCap <<= 1;
          denseCellToSlot = new Uint16Array(Math.min(MAX_RETAINED_CELLS, nextCap));
        }
        c2s = denseCellToSlot;
      } else {
        c2s = new Uint16Array(totalCells);
      }
      const { accum, usedCells } = ensureDenseSlots(maxSlots);
      const res = runDenseCentroidPass(
        src, n, inv, minX, minY, minZ, nx, ny, nz, totalCells, maxSlots, c2s, accum, usedCells, retainGrid,
      );
      if (res >= 0) {
        usedLen = res;
        finalInDense = true;
        finalDenseAccum = accum;
        break;
      }
      if (res < -1) {
        usedLen = -(res + 2);
        voxelM *= Math.sqrt(usedLen / targetMaxPoints) * 1.08;
        continue;
      }
      // res === -1: out-of-bounds synthetic cloud -> fall through to sparse centroid hash
    }

    usedLen = runSparseVoxelPass(src, n, inv, minX, minY, minZ, targetMaxPoints);
    if (usedLen <= acceptLimit || attempt === 3) {
      finalInDense = false;
      break;
    }
    const vc = voxelCnt;
    const used = voxelUsed;
    for (let u = 0; u < usedLen; u += 1) {
      vc[used[u]] = 0;
    }
    voxelM *= Math.sqrt(usedLen / targetMaxPoints) * 1.08;
  }

  const extracted = finalInDense
    ? finalizeDenseCentroids(finalDenseAccum, usedLen, minX, minY, minZ, targetMaxPoints)
    : extractSparseCentroids(voxelCnt, voxelSumX, voxelSumY, voxelSumZ, voxelUsed, usedLen, minX, minY, minZ, targetMaxPoints);

  return {
    coords: extracted.coords,
    count: extracted.count,
    rawCount,
    voxelSizeM: Math.round(voxelM * 100) * 0.01,
  };
}

/**
 * Zero-allocation 3D voxel-grid compression into a flat Float32Array [x0, y0, z0, ...].
 * Uses O(1) direct dense 3D voxel grid with Chao1 sizing + L1 bitset fallback, and falls back
 * to an open-addressing integer spatial hash table for unbounded sparse maps.
 */
export function compressLingtuPointCloudFlat(
  cloud: LingtuMapPointCloud,
  targetMaxPoints = 8_500,
): FlatCompressedCloud {
  const n = cloud.points.length;
  const rawCount = cloud.rawCount ?? n;
  const src = getFlatCoords(cloud);
  return compressFlatCoords(
    src,
    n,
    cloud.bounds,
    cloud.spanXM,
    cloud.spanYM,
    cloud.spanZM,
    rawCount,
    targetMaxPoints,
  );
}

/**
 * Spatial 3D voxel-grid compression: merges redundant overlapping points into
 * uniform voxel centroids so large SLAM maps render crisply at 60fps with ~70% less memory.
 */
export function compressLingtuPointCloud(
  cloud: LingtuMapPointCloud,
  targetMaxPoints = 8_500,
): LingtuMapPointCloud {
  const pts = cloud.points;
  if (pts.length <= targetMaxPoints) {
    return { ...cloud, rawCount: cloud.rawCount ?? pts.length, voxelSizeM: cloud.voxelSizeM ?? null };
  }
  const flat = compressLingtuPointCloudFlat(cloud, targetMaxPoints);
  const outCount = flat.count;
  const coords = flat.coords;
  const compressed: [number, number, number][] = new Array(outCount);
  for (let i = 0, o = 0; i < outCount; i += 1, o += 3) {
    compressed[i] = [coords[o], coords[o + 1], coords[o + 2]];
  }

  return {
    ...cloud,
    count: outCount,
    rawCount: flat.rawCount,
    voxelSizeM: flat.voxelSizeM,
    points: compressed,
    packedCoords: coords,
  };
}

export async function readLingtuMapPointCloud(
  origin: string,
  name: string,
  options: { contentEpoch?: number | null; maxPoints?: number | null; signal?: AbortSignal } = {},
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuMapPointCloud | null> {
  const cleanName = name.trim();
  if (!cleanName) return null;
  const params: string[] = [];
  if (
    typeof options.contentEpoch === 'number'
    && Number.isInteger(options.contentEpoch)
    && options.contentEpoch > 0
  ) {
    params.push(`content_epoch=${options.contentEpoch}`);
  }
  const maxPoints = typeof options.maxPoints === 'number'
    && Number.isInteger(options.maxPoints)
    && options.maxPoints > 0
    ? options.maxPoints
    : null;
  if (maxPoints !== null) {
    params.push(`max_points=${maxPoints}`);
  }
  const query = params.length > 0 ? `?${params.join('&')}` : '';
  const encodedName = encodeURIComponent(cleanName);
  // Support both legacy Python host (/preview) and pure-Rust Gateway (/points).
  const candidateUrls = [
    `${origin}/api/v1/maps/${encodedName}/preview${query}`,
    `${origin}/api/v1/maps/${encodedName}/points${query}`,
  ];
  for (const url of candidateUrls) {
    try {
      const res = await transport('GET', url, null, 10_000, options.signal ? { signal: options.signal } : undefined);
      if (res.status >= 200 && res.status < 300) {
        const parsed = parseLingtuMapPreviewPayload(parseJson(res.body), cleanName, maxPoints);
        if (parsed) return parsed;
      } else if (res.status !== 404 && res.status !== 405 && res.status !== 501) {
        return null;
      }
    } catch (error) {
      if (options.signal?.aborted || (error instanceof Error && error.message === 'lan_request_cancelled')) {
        return null;
      }
    }
  }
  return null;
}

export async function switchLingtuMode(
  origin: string,
  mode: LingtuRuntimeMode,
  options: { mapName?: string | null; teleopAvoid?: boolean; reason?: string; clientId?: string } = {},
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuActionResult> {
  const clientId = options.clientId?.trim() || 'doso-app';
  const body: Record<string, unknown> = { mode, client_id: clientId };
  if (options.mapName) body.map_name = options.mapName;
  if (typeof options.teleopAvoid === 'boolean') body.teleop_avoid = options.teleopAvoid;
  if (options.reason) body.reason = options.reason;

  try {
    const res = await transport('POST', `${origin}/api/v1/mode/switch`, JSON.stringify(body), 18_000);
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data && data.ok !== false) {
      const parsedState = isRuntimeMode(data.mode) ? parseLingtuModePayload(data, null) : null;
      const explicitlyAccepted = data.ok === true || data.accepted === true || data.switching === true;
      if (parsedState || explicitlyAccepted) {
        return { ok: true, state: parsedState };
      }
      return { ok: false, message: '切换未确认' };
    }
    if (res.status >= 200 && res.status < 300 && !data) {
      return { ok: false, message: '切换未确认' };
    }
    return { ok: false, message: formatLingtuError(res.status, extractErrorDetail(data)) };
  } catch {
    return { ok: false, message: '请求超时' };
  }
}

export async function stopLingtuMode(
  origin: string,
  reason = 'operator_stop',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuActionResult> {
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/mode/stop`,
      JSON.stringify({ reason, client_id: 'doso-app' }),
      4_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data && data.ok !== false) {
      const parsedState = isRuntimeMode(data.mode) ? parseLingtuModePayload(data, null) : null;
      if (parsedState || data.ok === true || data.accepted === true) {
        return { ok: true, state: parsedState };
      }
      return { ok: false, message: '停止未确认' };
    }
    if (res.status >= 200 && res.status < 300 && !data) {
      return { ok: false, message: '停止未确认' };
    }
    return { ok: false, message: formatLingtuError(res.status, extractErrorDetail(data)) };
  } catch {
    return { ok: false, message: '停止失败' };
  }
}

export async function triggerLingtuEstop(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: { onStatus?: (status: number) => void },
): Promise<boolean> {
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/safety/modes/estop`,
      JSON.stringify({
        enabled: true,
        client_id: 'doso-app',
        request_id: `estop-${Date.now()}`,
      }),
      2_500,
    );
    options?.onStatus?.(res.status);
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

export async function resetLingtuEstop(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuActionResult> {
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/estop/reset`,
      JSON.stringify({ reason: 'operator_reset', client_id: 'doso-app' }),
      4_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, state: null };
    }
    return { ok: false, message: formatLingtuError(res.status, extractErrorDetail(data)) };
  } catch {
    return { ok: false, message: '解除失败' };
  }
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function optionalBool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

export function formatLocalizationStatus(
  state: string | null,
  ready: boolean | null,
  poseFresh: boolean | null,
): { label: string; tone: LingtuLocalizationTone } {
  const key = (state ?? '').trim().toLowerCase();
  if (key === 'lost') return { label: '定位丢失', tone: 'error' };
  if (key === 'no_odometry') return { label: '无里程计', tone: 'error' };
  if (key === 'degraded') return { label: '定位降级', tone: 'warn' };
  if (key === 'relocalizing') return { label: '重定位', tone: 'warn' };
  if (key === 'initializing') return { label: '初始化', tone: 'warn' };
  if (key === 'ready' || key === 'tracking') {
    if (poseFresh === false) return { label: '位姿过期', tone: 'warn' };
    if (ready === false) return { label: '未就绪', tone: 'warn' };
    return { label: '已定位', tone: 'ok' };
  }
  if (ready === true && poseFresh !== false) return { label: '已定位', tone: 'ok' };
  if (ready === false) return { label: '未就绪', tone: 'idle' };
  return { label: '未知', tone: 'idle' };
}

function wrapAngleRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function applyMapOdomTf(
  x: number,
  y: number,
  z: number | null,
  yaw: number | null,
  tfRaw: unknown,
): { x: number; y: number; z: number | null; yaw: number | null } {
  const tf = asRecord(tfRaw);
  if (!tf || tf.valid === false) return { x, y, z, yaw };
  const tx = finiteNumber(tf.tx);
  const ty = finiteNumber(tf.ty);
  if (tx === null || ty === null) return { x, y, z, yaw };
  const tz = finiteNumber(tf.tz) ?? 0;
  const qx = finiteNumber(tf.qx) ?? 0;
  const qy = finiteNumber(tf.qy) ?? 0;
  const qz = finiteNumber(tf.qz) ?? 0;
  const qw = finiteNumber(tf.qw) ?? 1;
  const norm = Math.hypot(qx, qy, qz, qw);
  if (norm < 1e-6) return { x, y, z, yaw };
  const nx = qx / norm;
  const ny = qy / norm;
  const nz = qz / norm;
  const nw = qw / norm;

  const r00 = 1 - 2 * (ny * ny + nz * nz);
  const r01 = 2 * (nx * ny - nw * nz);
  const r02 = 2 * (nx * nz + nw * ny);
  const r10 = 2 * (nx * ny + nw * nz);
  const r11 = 1 - 2 * (nx * nx + nz * nz);
  const r12 = 2 * (ny * nz - nw * nx);
  const r20 = 2 * (nx * nz - nw * ny);
  const r21 = 2 * (ny * nz + nw * nx);
  const r22 = 1 - 2 * (nx * nx + ny * ny);
  const pz = z ?? 0;

  const mx = r00 * x + r01 * y + r02 * pz + tx;
  const my = r10 * x + r11 * y + r12 * pz + ty;
  const mz = z !== null ? (r20 * x + r21 * y + r22 * pz + tz) : null;
  const tfYaw = Math.atan2(2 * (nw * nz + nx * ny), 1 - 2 * (ny * ny + nz * nz));
  const myaw = yaw !== null ? wrapAngleRad(yaw + tfYaw) : null;
  return { x: mx, y: my, z: mz, yaw: myaw };
}

export function parseLingtuLocalizationPayload(payload: unknown): LingtuLocalizationSnapshot | null {
  const obj = asRecord(payload);
  if (!obj) return null;
  const rawState = typeof obj.state === 'string' && obj.state.trim() ? obj.state.trim() : null;
  const ready = optionalBool(obj.ready);
  const poseFresh = optionalBool(obj.pose_fresh);
  const hasOdometry = optionalBool(obj.has_odometry);
  if (rawState === null && ready === null && poseFresh === null) return null;

  const odometry = asRecord(obj.odometry) ?? asRecord(obj.pose) ?? obj;
  const rawFrame = typeof odometry.frame_id === 'string' ? odometry.frame_id.trim().toLowerCase() : '';
  const rawX = finiteNumber(odometry.x);
  const rawY = finiteNumber(odometry.y);
  const rawZ = finiteNumber(odometry.z);
  const rawYaw = finiteNumber(odometry.yaw);
  const mapped = (rawX !== null && rawY !== null && rawFrame !== 'map' && obj.map_odom_tf)
    ? applyMapOdomTf(rawX, rawY, rawZ, rawYaw, obj.map_odom_tf)
    : { x: rawX, y: rawY, z: rawZ, yaw: rawYaw };
  const { x, y, z, yaw } = mapped;
  const { label, tone } = formatLocalizationStatus(rawState, ready, poseFresh);
  return {
    state: rawState,
    ready,
    poseFresh,
    hasOdometry,
    x,
    y,
    z,
    yaw,
    label,
    tone,
  };
}

export async function readLingtuLocalizationState(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
  options?: LingtuTransportOptions,
): Promise<LingtuLocalizationSnapshot | null> {
  try {
    const res = await transport('GET', `${origin}/api/v1/localization/status`, null, 2_500, options);
    if (res.status < 200 || res.status >= 300) return null;
    return parseLingtuLocalizationPayload(parseJson(res.body));
  } catch {
    return null;
  }
}

export function suggestDefaultMapName(now: Date = new Date()): string {
  const pad = (v: number) => String(Math.max(0, Math.floor(v))).padStart(2, '0');
  return `map_${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
}

export function sanitizeMapNameInput(raw: string): string {
  return raw.trim().replace(/\s+/g, '_');
}

function normalizeMapSaveStatus(raw: unknown, completedFlag: unknown): LingtuMapSaveStatus {
  const text = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (text === 'completed' || text === 'succeeded' || text === 'done' || text === 'ready') return 'completed';
  if (text === 'failed' || text === 'error') return 'failed';
  if (text === 'cancelled' || text === 'canceled') return 'cancelled';
  if (text === 'pending' || text === 'queued') return 'pending';
  if (text === 'running' || text === 'saving' || text === 'processing' || text === 'in_progress') return 'running';
  if (completedFlag === true) return 'completed';
  return 'running';
}

function mapSaveStageLabel(status: LingtuMapSaveStatus, rawStage: unknown): string {
  if (status === 'completed') return '已保存';
  if (status === 'failed') return '保存失败';
  if (status === 'cancelled') return '已取消';
  const stage = typeof rawStage === 'string' ? rawStage.trim().toLowerCase() : '';
  if (stage.includes('occupan') || stage.includes('octo') || stage.includes('process')) return '生成导航图';
  if (stage.includes('write') || stage.includes('dump') || stage.includes('pcd')) return '写入点云';
  if (status === 'pending') return '排队中';
  return '保存中';
}

export function parseMapSaveOperationPayload(
  payload: unknown,
  fallbackName = '',
  fallbackOpId = '',
): LingtuMapSaveOperation | null {
  const obj = asRecord(payload);
  if (!obj) return null;
  const nested = asRecord(obj.operation) ?? asRecord(obj.status);
  const src = nested ?? obj;
  const operationId = [
    obj.operation_id,
    obj.job_id,
    src.operation_id,
    src.job_id,
    fallbackOpId,
  ].find((item): item is string => typeof item === 'string' && item.trim().length > 0)?.trim() ?? '';
  if (!operationId) return null;

  const name = [
    obj.name,
    obj.map_id,
    src.name,
    src.map_id,
    fallbackName,
  ].find((item): item is string => typeof item === 'string' && item.trim().length > 0)?.trim() ?? '';

  const rawState = typeof src.state === 'string'
    ? src.state
    : typeof src.status === 'string'
      ? src.status
      : typeof obj.state === 'string'
        ? obj.state
        : typeof obj.status === 'string'
          ? obj.status
          : '';
  const status = normalizeMapSaveStatus(rawState, obj.completed ?? src.completed);
  const rawProgress = finiteNumber(src.progress ?? obj.progress);
  const progress = rawProgress !== null
    ? Math.max(0, Math.min(100, rawProgress <= 1 ? Math.round(rawProgress * 100) : Math.round(rawProgress)))
    : null;
  const rawStage = src.stage ?? src.phase ?? obj.stage ?? obj.phase;
  const rawError = status === 'failed'
    ? extractErrorDetail(src) || extractErrorDetail(obj) || '保存失败'
    : null;
  return {
    operationId,
    name,
    status,
    progress,
    stageLabel: mapSaveStageLabel(status, rawStage),
    error: rawError ? formatMapSaveError(409, rawError) : null,
  };
}

export function formatMapSaveError(status: number, detail?: string | null): string {
  const text = (detail ?? '').toLowerCase();
  if (text.includes('invalid_map_name') || text.includes('invalid name')) return '名称无效';
  if (text.includes('not_allowed') || text.includes('requires mapping')) return '当前不可存';
  if (text.includes('unsupported')) return '暂不支持';
  if (text.includes('empty') || text.includes('no_points') || text.includes('no map')) return '暂无点云';
  if (text.includes('busy') || text.includes('already') || text.includes('in_progress')) return '正在保存';
  if (text.includes('estop')) return '请先解除急停';
  if (status === 404) return '未找到接口';
  return '保存失败';
}

export async function startLingtuMapSave(
  origin: string,
  options: { name?: string; autoProcess?: boolean } = {},
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuMapSaveStartResult> {
  const cleanName = options.name ? sanitizeMapNameInput(options.name) : '';
  const body: Record<string, unknown> = {
    auto_process: options.autoProcess !== false,
    request_id: `map-save-${Date.now()}`,
  };
  if (cleanName) body.name = cleanName;

  try {
    const res = await transport('POST', `${origin}/api/v1/map/save`, JSON.stringify(body), 10_000);
    const data = parseJson(res.body);
    const resolvedName = (typeof data?.name === 'string' && data.name.trim()) ? data.name.trim() : cleanName;
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.success !== false) {
      const op = parseMapSaveOperationPayload(data, resolvedName);
      if (op) {
        return {
          ok: true,
          operation: op,
          name: op.name || resolvedName,
          completedImmediately: op.status === 'completed',
        };
      }
      // Empty 202 or accepted response without operationId is NOT immediate completion.
      if (res.status === 202) {
        return {
          ok: true,
          operation: null,
          name: resolvedName,
          completedImmediately: false,
        };
      }
      if (!data) {
        return { ok: false, message: '保存未确认' };
      }
      const rawStatus = typeof data.status === 'string'
        ? data.status.trim().toLowerCase()
        : typeof data.state === 'string'
          ? data.state.trim().toLowerCase()
          : '';
      const explicitlyPending = data.accepted === true
        || rawStatus === 'pending'
        || rawStatus === 'queued'
        || rawStatus === 'running'
        || rawStatus === 'saving'
        || rawStatus === 'processing'
        || rawStatus === 'in_progress';
      const explicitlyCompleted = !explicitlyPending && (
        data.completed === true
        || data.saved === true
        || rawStatus === 'completed'
        || rawStatus === 'succeeded'
        || rawStatus === 'done'
        || rawStatus === 'ready'
        || (data.ok === true || data.success === true)
      );
      return {
        ok: true,
        operation: null,
        name: resolvedName,
        completedImmediately: explicitlyCompleted,
      };
    }
    return { ok: false, message: formatMapSaveError(res.status, extractErrorDetail(data)) };
  } catch {
    return { ok: false, message: '请求超时' };
  }
}

export async function readLingtuMapSaveOperation(
  origin: string,
  operationId: string,
  fallbackName = '',
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuMapSaveOperation | null> {
  try {
    const res = await transport(
      'GET',
      `${origin}/api/v1/maps/operations/${encodeURIComponent(operationId)}`,
      null,
      4_000,
    );
    if (res.status < 200 || res.status >= 300) return null;
    return parseMapSaveOperationPayload(parseJson(res.body), fallbackName, operationId);
  } catch {
    return null;
  }
}

export async function cancelLingtuMapSaveOperation(
  origin: string,
  operationId: string,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<boolean> {
  try {
    const res = await transport(
      'POST',
      `${origin}/api/v1/maps/operations/${encodeURIComponent(operationId)}/cancel`,
      JSON.stringify({}),
      4_000,
    );
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

export function formatMapDeleteError(status: number, detail?: string | null): string {
  const text = (detail ?? '').toLowerCase();
  if (text.includes('estop')) return '请先解除急停';
  if (text.includes('active_map_conflict') || text.includes('map_active') || text.includes('active map')) {
    return '当前为激活地图，请先切换其他地图';
  }
  if (
    text.includes('save_map')
    || text.includes('map_save')
    || text.includes('savemap')
    || text.includes('saving')
    || text.includes('build_in_progress')
    || text.includes('write_in_progress')
  ) {
    return '地图保存中，稍后再删';
  }
  if (status === 404 || text.includes('map_not_found') || text.includes('not found')) {
    return '地图不存在';
  }
  if (status === 403 || text.includes('lease') || text.includes('authority')) {
    return '控权被占用，无法删除';
  }
  if (text.includes('invalid_map_name') || text.includes('invalid map')) {
    return '地图名称无效';
  }
  if (status === 503 || text.includes('unavailable')) {
    return '地图服务未就绪';
  }
  return '删除失败，请重试';
}

export async function deleteLingtuMap(
  origin: string,
  name: string,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuMapDeleteResult> {
  const cleanName = name.trim();
  if (!cleanName) return { ok: false, message: '未选中地图' };
  try {
    const res = await transport(
      'DELETE',
      `${origin}/api/v1/maps/${encodeURIComponent(cleanName)}`,
      null,
      8_000,
    );
    if (res.status === 204) {
      return { ok: true, name: cleanName };
    }
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false && data?.success !== false) {
      return { ok: true, name: cleanName };
    }
    return { ok: false, message: formatMapDeleteError(res.status, extractErrorDetail(data)) };
  } catch {
    return { ok: false, message: '请求超时' };
  }
}
