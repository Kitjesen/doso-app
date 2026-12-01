import {
  buildRobotOtaOrigin,
  DEFAULT_ROBOT_OTA_PORT,
  isPrivateLanOrLoopbackHost,
} from './directFirmwareOtaCore';

export type RobotWifiMode = 'dual' | 'single' | 'none';

export type RobotWifiNetwork = Readonly<{
  ssid: string;
  signalPercent: number;
  security: string;
  secured: boolean;
  inUse: boolean;
  band: string | null;
}>;

export type RobotWifiStatus = Readonly<{
  mode: RobotWifiMode;
  hotspotSsid: string | null;
  connected: boolean;
  ssid: string | null;
  ipAddress: string | null;
  signalPercent: number | null;
  security: string | null;
  savedSsids: readonly string[];
}>;

export type RobotWifiScanResult = Readonly<{
  mode: RobotWifiMode;
  networks: readonly RobotWifiNetwork[];
}>;

export type RobotWifiActionResult = Readonly<{
  ok: boolean;
  errorCode: string | null;
  message: string | null;
  rolledBackToHotspot: boolean;
  status: RobotWifiStatus | null;
}>;

export type RobotWifiLanTransport = (
  method: 'GET' | 'POST',
  url: string,
  jsonBody: string | null,
  timeoutMs: number,
) => Promise<{ status: number; body: string }>;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asMode(value: unknown): RobotWifiMode {
  if (value === 'dual' || value === 'single') return value;
  return 'none';
}

function asSignal(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function parseRobotWifiStatus(raw: unknown): RobotWifiStatus | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const savedRaw = Array.isArray(obj.savedSsids) ? obj.savedSsids : [];
  const savedSsids: string[] = [];
  for (const item of savedRaw) {
    const s = asTrimmedString(item);
    if (s && !savedSsids.includes(s)) savedSsids.push(s);
  }
  return {
    mode: asMode(obj.mode),
    hotspotSsid: asTrimmedString(obj.hotspotSsid),
    connected: Boolean(obj.connected),
    ssid: asTrimmedString(obj.ssid),
    ipAddress: asTrimmedString(obj.ipAddress),
    signalPercent: asSignal(obj.signalPercent),
    security: asTrimmedString(obj.security),
    savedSsids,
  };
}

export function parseRobotWifiScan(raw: unknown): RobotWifiScanResult | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const listRaw = Array.isArray(obj.networks) ? obj.networks : [];
  const networks: RobotWifiNetwork[] = [];
  for (const entry of listRaw) {
    const rec = asRecord(entry);
    if (!rec) continue;
    const ssid = asTrimmedString(rec.ssid);
    if (!ssid) continue;
    networks.push({
      ssid,
      signalPercent: asSignal(rec.signalPercent) ?? 0,
      security: asTrimmedString(rec.security) ?? '',
      secured: Boolean(rec.secured),
      inUse: Boolean(rec.inUse),
      band: asTrimmedString(rec.band),
    });
  }
  return {
    mode: asMode(obj.mode),
    networks,
  };
}

export function mapRobotWifiErrorMessage(
  errorCode: string | null | undefined,
  fallback?: string | null,
): string {
  switch (errorCode) {
    case 'auth_failed':
      return '密码错误';
    case 'not_found':
      return '未找到网络';
    case 'timeout':
      return '连接超时';
    case 'invalid_ssid':
      return '名称无效';
    case 'invalid_password':
      return '密码无效';
    case 'no_wifi_interface':
      return '无可用网卡';
    case 'cannot_connect_self_hotspot':
      return '不能连自身热点';
    case 'cannot_forget_hotspot':
      return '不能移除热点';
    case 'wifi_operation_in_progress':
      return '正在配置';
    case 'nmcli_unavailable':
      return '网络不可用';
    case 'unsupported':
      return '当前版本不支持';
    case 'unreachable':
      return '未连接到机器狗';
    default: {
      const clean = asTrimmedString(fallback);
      return clean && clean.length <= 16 ? clean : '连接失败';
    }
  }
}

export function createFetchRobotWifiTransport(
  fetchImpl?: typeof fetch,
): RobotWifiLanTransport {
  return async (method, url, jsonBody, timeoutMs) => {
    const activeFetch = fetchImpl ?? globalThis.fetch;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await activeFetch(url, {
        method,
        headers: jsonBody ? { 'Content-Type': 'application/json' } : undefined,
        body: jsonBody ?? undefined,
        signal: controller?.signal,
      });
      const body = await res.text();
      return { status: res.status, body };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}

function tryParseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

export async function readRobotWifiStatus(
  host: string,
  transport: RobotWifiLanTransport = createFetchRobotWifiTransport(),
  timeoutMs = 4_000,
): Promise<{ status: RobotWifiStatus | null; errorCode: string | null }> {
  const cleanHost = host.trim();
  if (!isPrivateLanOrLoopbackHost(cleanHost)) {
    return { status: null, errorCode: 'unreachable' };
  }
  const origin = buildRobotOtaOrigin(cleanHost, DEFAULT_ROBOT_OTA_PORT);
  try {
    const res = await transport('GET', `${origin}/v1/wifi/status`, null, timeoutMs);
    if (res.status === 404 || res.status === 405) {
      return { status: null, errorCode: 'unsupported' };
    }
    if (res.status < 200 || res.status >= 300) {
      return { status: null, errorCode: 'unreachable' };
    }
    const parsed = parseRobotWifiStatus(tryParseJson(res.body));
    return parsed
      ? { status: parsed, errorCode: null }
      : { status: null, errorCode: 'unreachable' };
  } catch {
    return { status: null, errorCode: 'unreachable' };
  }
}

export async function scanRobotWifiNetworks(
  host: string,
  transport: RobotWifiLanTransport = createFetchRobotWifiTransport(),
  timeoutMs = 12_000,
): Promise<{ scan: RobotWifiScanResult | null; errorCode: string | null }> {
  const cleanHost = host.trim();
  if (!isPrivateLanOrLoopbackHost(cleanHost)) {
    return { scan: null, errorCode: 'unreachable' };
  }
  const origin = buildRobotOtaOrigin(cleanHost, DEFAULT_ROBOT_OTA_PORT);
  try {
    const res = await transport('GET', `${origin}/v1/wifi/scan`, null, timeoutMs);
    if (res.status === 404 || res.status === 405) {
      return { scan: null, errorCode: 'unsupported' };
    }
    if (res.status < 200 || res.status >= 300) {
      return { scan: null, errorCode: 'unreachable' };
    }
    const parsed = parseRobotWifiScan(tryParseJson(res.body));
    return parsed
      ? { scan: parsed, errorCode: null }
      : { scan: null, errorCode: 'unreachable' };
  } catch {
    return { scan: null, errorCode: 'unreachable' };
  }
}

export async function connectRobotWifi(
  host: string,
  ssid: string,
  password: string | null | undefined,
  transport: RobotWifiLanTransport = createFetchRobotWifiTransport(),
  timeoutMs = 26_000,
): Promise<RobotWifiActionResult> {
  const cleanHost = host.trim();
  const cleanSsid = ssid.trim();
  if (!cleanSsid) {
    return {
      ok: false,
      errorCode: 'invalid_ssid',
      message: mapRobotWifiErrorMessage('invalid_ssid'),
      rolledBackToHotspot: false,
      status: null,
    };
  }
  if (!isPrivateLanOrLoopbackHost(cleanHost)) {
    return {
      ok: false,
      errorCode: 'unreachable',
      message: mapRobotWifiErrorMessage('unreachable'),
      rolledBackToHotspot: false,
      status: null,
    };
  }
  const origin = buildRobotOtaOrigin(cleanHost, DEFAULT_ROBOT_OTA_PORT);
  const payload = password && password.length > 0
    ? JSON.stringify({ ssid: cleanSsid, password })
    : JSON.stringify({ ssid: cleanSsid });
  try {
    const res = await transport('POST', `${origin}/v1/wifi/connect`, payload, timeoutMs);
    if (res.status === 404 || res.status === 405) {
      return {
        ok: false,
        errorCode: 'unsupported',
        message: mapRobotWifiErrorMessage('unsupported'),
        rolledBackToHotspot: false,
        status: null,
      };
    }
    const obj = asRecord(tryParseJson(res.body));
    const status = parseRobotWifiStatus(obj?.status);
    const ok = res.status >= 200 && res.status < 300 && Boolean(obj?.ok);
    const errorCode = asTrimmedString(obj?.errorCode ?? obj?.error);
    const message = ok
      ? null
      : mapRobotWifiErrorMessage(errorCode, asTrimmedString(obj?.message));
    return {
      ok,
      errorCode: ok ? null : (errorCode ?? 'connect_failed'),
      message,
      rolledBackToHotspot: Boolean(obj?.rolledBackToHotspot),
      status,
    };
  } catch {
    return {
      ok: false,
      errorCode: 'timeout',
      message: mapRobotWifiErrorMessage('timeout'),
      rolledBackToHotspot: false,
      status: null,
    };
  }
}

export async function forgetRobotWifi(
  host: string,
  ssid: string,
  transport: RobotWifiLanTransport = createFetchRobotWifiTransport(),
  timeoutMs = 10_000,
): Promise<RobotWifiActionResult> {
  const cleanHost = host.trim();
  const cleanSsid = ssid.trim();
  if (!cleanSsid) {
    return {
      ok: false,
      errorCode: 'invalid_ssid',
      message: mapRobotWifiErrorMessage('invalid_ssid'),
      rolledBackToHotspot: false,
      status: null,
    };
  }
  if (!isPrivateLanOrLoopbackHost(cleanHost)) {
    return {
      ok: false,
      errorCode: 'unreachable',
      message: mapRobotWifiErrorMessage('unreachable'),
      rolledBackToHotspot: false,
      status: null,
    };
  }
  const origin = buildRobotOtaOrigin(cleanHost, DEFAULT_ROBOT_OTA_PORT);
  try {
    const res = await transport(
      'POST',
      `${origin}/v1/wifi/forget`,
      JSON.stringify({ ssid: cleanSsid }),
      timeoutMs,
    );
    if (res.status === 404 || res.status === 405) {
      return {
        ok: false,
        errorCode: 'unsupported',
        message: mapRobotWifiErrorMessage('unsupported'),
        rolledBackToHotspot: false,
        status: null,
      };
    }
    const obj = asRecord(tryParseJson(res.body));
    const status = parseRobotWifiStatus(obj?.status);
    const ok = res.status >= 200 && res.status < 300 && Boolean(obj?.ok);
    const errorCode = asTrimmedString(obj?.errorCode ?? obj?.error);
    const message = ok
      ? null
      : mapRobotWifiErrorMessage(errorCode, asTrimmedString(obj?.message));
    return {
      ok,
      errorCode: ok ? null : (errorCode ?? 'delete_failed'),
      message,
      rolledBackToHotspot: false,
      status,
    };
  } catch {
    return {
      ok: false,
      errorCode: 'unreachable',
      message: mapRobotWifiErrorMessage('unreachable'),
      rolledBackToHotspot: false,
      status: null,
    };
  }
}
