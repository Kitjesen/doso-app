export const DEFAULT_UWB_FOLLOW_PORT = 5060;

export const UWB_FOLLOW_MODES = ['yaw_only', 'full'] as const;

export type UwbFollowMode = (typeof UWB_FOLLOW_MODES)[number];

export type UwbFollowState =
  | 'idle'
  | 'following'
  | 'waiting_signal'
  | 'preempted'
  | 'error';

export const UWB_FOLLOW_MODE_LABELS: Readonly<Record<UwbFollowMode, string>> = {
  yaw_only: '纯转头',
  full: '低速跟随',
};

export type UwbFollowSnapshot = Readonly<{
  available: boolean;
  enabled: boolean;
  state: UwbFollowState;
  mode: UwbFollowMode;
  uwbConnected: boolean;
  signalFresh: boolean;
  fps: number;
  tagA16: string | null;
  distanceM: number | null;
  angleDeg: number | null;
  cmdVx: number;
  cmdVyaw: number;
  robotReady: boolean;
  lastError: string | null;
}>;

export type UwbHttpResponse = Readonly<{
  status: number;
  body: string;
}>;

export type UwbFollowTransport = (
  method: 'GET' | 'POST',
  url: string,
  jsonBody: string | null,
  timeoutMs: number,
) => Promise<UwbHttpResponse>;

export type UwbFollowActionResult =
  | Readonly<{ ok: true; state: UwbFollowSnapshot | null }>
  | Readonly<{ ok: false; message: string }>;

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

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseMode(value: unknown): UwbFollowMode {
  return value === 'full' ? 'full' : 'yaw_only';
}

function parseState(value: unknown): UwbFollowState {
  if (
    value === 'idle' ||
    value === 'following' ||
    value === 'waiting_signal' ||
    value === 'preempted' ||
    value === 'error'
  ) {
    return value;
  }
  return 'idle';
}

export function resolveUwbFollowOrigin(options: {
  host?: string | null;
  port?: number;
}): string | null {
  const rawHost = options.host?.trim();
  if (!rawHost) return null;
  const withoutScheme = rawHost.replace(/^https?:\/\//i, '').split('/')[0] ?? '';
  const hostOnly = withoutScheme.replace(/:[0-9]+$/, '').trim();
  if (!hostOnly || /[\s/?#]/.test(hostOnly)) return null;
  const port = options.port ?? DEFAULT_UWB_FOLLOW_PORT;
  return `http://${hostOnly}:${port}`;
}

export function parseUwbFollowPayload(payload: unknown): UwbFollowSnapshot | null {
  const obj = asRecord(payload);
  if (!obj || obj.available === false) return null;
  return {
    available: true,
    enabled: Boolean(obj.enabled),
    state: parseState(obj.state),
    mode: parseMode(obj.mode),
    uwbConnected: Boolean(obj.uwb_connected),
    signalFresh: Boolean(obj.signal_fresh),
    fps: asFiniteNumber(obj.fps) ?? 0,
    tagA16: typeof obj.tag_a16 === 'string' && obj.tag_a16.trim() ? obj.tag_a16.trim() : null,
    distanceM: asFiniteNumber(obj.distance_m),
    angleDeg: asFiniteNumber(obj.angle_deg),
    cmdVx: asFiniteNumber(obj.cmd_vx) ?? 0,
    cmdVyaw: asFiniteNumber(obj.cmd_vyaw) ?? 0,
    robotReady: Boolean(obj.robot_ready),
    lastError: typeof obj.last_error === 'string' && obj.last_error.trim() ? obj.last_error.trim() : null,
  };
}

export function formatUwbFollowLabel(snapshot: UwbFollowSnapshot | null | undefined): string {
  if (!snapshot) return 'UWB 跟随';
  if (snapshot.enabled) {
    return snapshot.signalFresh ? '跟随中' : '等UWB信号';
  }
  if (snapshot.state === 'preempted') return '已接管';
  return 'UWB 跟随';
}

export function formatUwbAngleText(angleDeg: number | null): string {
  if (angleDeg === null || !Number.isFinite(angleDeg)) return '--';
  const rounded = Math.round(angleDeg);
  if (Math.abs(rounded) <= 3) return `正前 ${rounded}°`;
  if (rounded < 0) return `左 ${Math.abs(rounded)}°`;
  return `右 ${rounded}°`;
}

export function createUwbFetchTransport(fetchImpl: typeof fetch = fetch): UwbFollowTransport {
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

export async function readUwbFollowStatus(
  origin: string,
  transport: UwbFollowTransport = createUwbFetchTransport(),
): Promise<UwbFollowSnapshot | null> {
  try {
    const res = await transport('GET', `${origin}/status`, null, 1_500);
    if (res.status < 200 || res.status >= 300) return null;
    return parseUwbFollowPayload(parseJson(res.body));
  } catch {
    return null;
  }
}

export async function startUwbFollow(
  origin: string,
  mode: UwbFollowMode,
  transport: UwbFollowTransport = createUwbFetchTransport(),
): Promise<UwbFollowActionResult> {
  try {
    const res = await transport('POST', `${origin}/start`, JSON.stringify({ mode }), 3_000);
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, state: parseUwbFollowPayload(data) };
    }
    const errText = typeof data?.error === 'string' && data.error.trim()
      ? data.error.trim()
      : '启动 UWB 跟随失败';
    return { ok: false, message: errText };
  } catch {
    return { ok: false, message: 'UWB 跟随服务无响应' };
  }
}

export async function stopUwbFollow(
  origin: string,
  transport: UwbFollowTransport = createUwbFetchTransport(),
): Promise<UwbFollowActionResult> {
  try {
    const res = await transport('POST', `${origin}/stop`, JSON.stringify({}), 2_500);
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, state: parseUwbFollowPayload(data) };
    }
    const errText = typeof data?.error === 'string' && data.error.trim()
      ? data.error.trim()
      : '停止 UWB 跟随失败';
    return { ok: false, message: errText };
  } catch {
    return { ok: false, message: '停止 UWB 跟随超时' };
  }
}

export async function calibrateUwbFollow(
  origin: string,
  knownDistM = 1.0,
  transport: UwbFollowTransport = createUwbFetchTransport(),
): Promise<UwbFollowActionResult> {
  try {
    const res = await transport(
      'POST',
      `${origin}/calibrate`,
      JSON.stringify({ known_dist_m: knownDistM }),
      3_000,
    );
    const data = parseJson(res.body);
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, state: parseUwbFollowPayload(data) };
    }
    const errText = typeof data?.error === 'string' && data.error.trim()
      ? data.error.trim()
      : '校零失败';
    return { ok: false, message: errText };
  } catch {
    return { ok: false, message: '校零请求超时' };
  }
}
