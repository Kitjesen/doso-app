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
  teleop_avoid: '避障遥控',
  map: '建图',
  nav: '导航',
  explore: '探索',
};

export type LingtuModeSnapshot = Readonly<{
  mode: LingtuRuntimeMode;
  activeMap: string | null;
  teleopAvoid: boolean;
  mapSaveAllowed: boolean;
  switching: boolean;
  estopActive: boolean;
  availableModes: readonly LingtuRuntimeMode[];
}>;

export type LingtuHttpResponse = Readonly<{
  status: number;
  body: string;
}>;

export type LingtuControlTransport = (
  method: 'GET' | 'POST',
  url: string,
  jsonBody: string | null,
  timeoutMs: number,
) => Promise<LingtuHttpResponse>;

export type LingtuActionResult =
  | Readonly<{ ok: true; state: LingtuModeSnapshot | null }>
  | Readonly<{ ok: false; message: string }>;

const MODE_SET = new Set<string>(LINGTU_RUNTIME_MODES);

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
  if (!mode) return '避障遥控';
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
    payload.error,
    payload.message,
    payload.last_error,
    typeof payload.detail === 'string' ? payload.detail : null,
    detail?.error,
    detail?.code,
    detail?.message,
  ].filter((item): item is string => typeof item === 'string' && item.length > 0);
  return parts.join(' ');
}

export function parseLingtuModePayload(
  payload: unknown,
  estopActive = false,
): LingtuModeSnapshot | null {
  const obj = asRecord(payload);
  if (!obj || obj.available === false) return null;

  const rawMode = obj.mode;
  const mode: LingtuRuntimeMode = isRuntimeMode(rawMode) ? rawMode : 'teleop_avoid';
  const rawMap = typeof obj.active_map === 'string' && obj.active_map.trim()
    ? obj.active_map.trim()
    : typeof obj.map_name === 'string' && obj.map_name.trim()
      ? obj.map_name.trim()
      : null;

  const rawAvailable = Array.isArray(obj.available_modes)
    ? obj.available_modes.filter(isRuntimeMode)
    : [];

  return {
    mode,
    activeMap: rawMap,
    teleopAvoid: typeof obj.teleop_avoid === 'boolean' ? obj.teleop_avoid : mode === 'teleop_avoid',
    mapSaveAllowed: Boolean(obj.map_save_allowed),
    switching: Boolean(obj.switching),
    estopActive,
    availableModes: rawAvailable.length > 0 ? rawAvailable : LINGTU_RUNTIME_MODES,
  };
}

export function createFetchTransport(fetchImpl: typeof fetch = fetch): LingtuControlTransport {
  return async (method, url, jsonBody, timeoutMs) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (jsonBody !== null) headers['Content-Type'] = 'application/json';
      const response = await fetchImpl(url, {
        method,
        headers,
        body: jsonBody ?? undefined,
        signal: controller.signal,
      });
      const body = await response.text();
      return { status: response.status, body };
    } finally {
      clearTimeout(timer);
    }
  };
}

export async function readLingtuControlState(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuModeSnapshot | null> {
  try {
    const [modeRes, estopRes] = await Promise.all([
      transport('GET', `${origin}/api/v1/mode`, null, 2_500),
      transport('GET', `${origin}/api/v1/safety/modes/estop`, null, 2_500).catch(() => null),
    ]);
    if (modeRes.status < 200 || modeRes.status >= 300) return null;
    const modeJson = parseJson(modeRes.body);
    const estopJson = estopRes && estopRes.status >= 200 && estopRes.status < 300
      ? parseJson(estopRes.body)
      : null;
    const estopActive = Boolean(estopJson?.active || estopJson?.enabled);
    return parseLingtuModePayload(modeJson, estopActive);
  } catch {
    return null;
  }
}

export async function readLingtuMapNames(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<readonly string[]> {
  try {
    const res = await transport('GET', `${origin}/api/v1/slam/maps`, null, 3_000);
    if (res.status < 200 || res.status >= 300) return [];
    const data = parseJson(res.body);
    if (!data || !Array.isArray(data.maps)) return [];
    const names: string[] = [];
    for (const item of data.maps) {
      const record = asRecord(item);
      const name = typeof record?.name === 'string' ? record.name.trim() : '';
      if (name && !names.includes(name)) names.push(name);
    }
    return names;
  } catch {
    return [];
  }
}

export async function switchLingtuMode(
  origin: string,
  mode: LingtuRuntimeMode,
  options: { mapName?: string | null; teleopAvoid?: boolean; reason?: string } = {},
  transport: LingtuControlTransport = createFetchTransport(),
): Promise<LingtuActionResult> {
  const body: Record<string, unknown> = { mode };
  if (options.mapName) body.map_name = options.mapName;
  if (typeof options.teleopAvoid === 'boolean') body.teleop_avoid = options.teleopAvoid;
  if (options.reason) body.reason = options.reason;

  try {
    const res = await transport('POST', `${origin}/api/v1/mode/switch`, JSON.stringify(body), 8_000);
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, state: parseLingtuModePayload(data, false) };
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
      JSON.stringify({ reason }),
      4_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300 && data?.ok !== false) {
      return { ok: true, state: parseLingtuModePayload(data, false) };
    }
    return { ok: false, message: formatLingtuError(res.status, extractErrorDetail(data)) };
  } catch {
    return { ok: false, message: '停止失败' };
  }
}

export async function triggerLingtuEstop(
  origin: string,
  transport: LingtuControlTransport = createFetchTransport(),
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
