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
  sameSsidConflict: boolean;
  conflictingStaSsids: readonly string[];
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

export type RobotHotspotRenameResult = Readonly<{
  ok: boolean;
  errorCode: string | null;
  message: string | null;
  ssid: string | null;
  previousSsid: string | null;
  reloadScheduled: boolean;
}>;

export type RobotHotspotStatus = Readonly<{
  available: boolean;
  active: boolean;
  mode: RobotWifiMode;
  ssid: string | null;
  ipAddress: string | null;
  band: string | null;
  channel: number | null;
  secured: boolean;
  usingDefaultPassword: boolean;
  minPasswordLength: number;
  maxPasswordLength: number;
}>;

export type RobotHotspotPasswordResult = Readonly<{
  ok: boolean;
  errorCode: string | null;
  message: string | null;
  ssid: string | null;
  usingDefaultPassword: boolean;
  reloadScheduled: boolean;
  status: RobotHotspotStatus | null;
}>;

export const MIN_ROBOT_HOTSPOT_PASSWORD_LEN = 8;
export const MAX_ROBOT_HOTSPOT_PASSWORD_LEN = 63;

const HOTSPOT_SUFFIX_PATTERN = /^[A-Za-z0-9_-]{2,24}$/;
const HOTSPOT_PREFIX_PATTERN = /^DOSO([-_])([A-Za-z0-9_-]{2,24})$/i;

export function validateRobotHotspotPassword(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length < MIN_ROBOT_HOTSPOT_PASSWORD_LEN || raw.length > MAX_ROBOT_HOTSPOT_PASSWORD_LEN) {
    return null;
  }
  if (raw.startsWith(' ') || raw.endsWith(' ')) {
    return null;
  }
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return null;
  }
  return raw;
}

/**
 * Normalizes user input into a discoverable `DOSO-*` hotspot SSID.
 * Accepts either bare suffix (`01`, `Alpha`) or prefixed (`DOSO-01`, `doso_02`).
 */
export function normalizeRobotHotspotSsidInput(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const prefixed = HOTSPOT_PREFIX_PATTERN.exec(trimmed);
  if (prefixed) {
    return `DOSO${prefixed[1]}${prefixed[2]}`;
  }
  if (/^DOSO[-_]/i.test(trimmed)) {
    return null;
  }
  if (!HOTSPOT_SUFFIX_PATTERN.test(trimmed)) {
    return null;
  }
  return `DOSO-${trimmed}`;
}

export function extractRobotHotspotSuffix(ssid: string | null | undefined): string {
  if (typeof ssid !== 'string') return '';
  const match = HOTSPOT_PREFIX_PATTERN.exec(ssid.trim());
  return match ? match[2] : '';
}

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

function asCleanIp(value: unknown): string | null {
  const raw = asTrimmedString(value);
  if (!raw) return null;
  const slashIdx = raw.indexOf('/');
  const bare = (slashIdx > 0 ? raw.slice(0, slashIdx) : raw).trim();
  return bare.length > 0 ? bare : null;
}

export function resolveProvisionedRobotIp(
  status: RobotWifiStatus | null | undefined,
  currentHost?: string | null,
): string | null {
  if (!status?.connected) return null;
  const candidate = asCleanIp(status.ipAddress);
  if (!candidate || !isPrivateLanOrLoopbackHost(candidate)) return null;
  const cleanHost = currentHost?.trim() ?? '';
  // When provisioning over the robot's own hotspot (192.168.50.1) in dual-NIC mode,
  // never mistake the hotspot AP address for the newly assigned router LAN IP.
  if (cleanHost === '192.168.50.1' && status.mode !== 'single' && candidate === '192.168.50.1') {
    return null;
  }
  return candidate;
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
  const hotspotSsid = asTrimmedString(obj.hotspotSsid);
  const conflictRaw = Array.isArray(obj.conflictingStaSsids) ? obj.conflictingStaSsids : [];
  const conflictingStaSsids: string[] = [];
  for (const item of conflictRaw) {
    const s = asTrimmedString(item);
    if (s && !conflictingStaSsids.includes(s)) conflictingStaSsids.push(s);
  }
  if (hotspotSsid) {
    const hsLower = hotspotSsid.toLowerCase();
    for (const saved of savedSsids) {
      if (saved.toLowerCase() === hsLower && !conflictingStaSsids.includes(saved)) {
        conflictingStaSsids.push(saved);
      }
    }
  }
  const sameSsidConflict = Boolean(obj.sameSsidConflict) || conflictingStaSsids.length > 0;
  return {
    mode: asMode(obj.mode),
    hotspotSsid,
    connected: Boolean(obj.connected),
    ssid: asTrimmedString(obj.ssid),
    ipAddress: asCleanIp(
      obj.ipAddress ?? obj.ip_address ?? obj.staIp ?? obj.sta_ip ?? obj.lanIp ?? obj.lan_ip ?? obj.ip,
    ),
    signalPercent: asSignal(obj.signalPercent),
    security: asTrimmedString(obj.security),
    savedSsids,
    sameSsidConflict,
    conflictingStaSsids,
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
    case 'invalid_hotspot_ssid':
      return '名称格式无效';
    case 'invalid_hotspot_password':
      return '密码须 8-63 位字符';
    case 'missing_hotspot_password':
      return '请输入新密码';
    case 'hotspot_ssid_conflicts_wifi':
      return '与已存网络同名';
    case 'hotspot_not_configured':
      return '未找到热点';
    case 'hotspot_modify_failed':
      return '修改失败';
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
  } catch (err) {
    const errName = err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name ?? '').toLowerCase()
      : '';
    const errMsg = err instanceof Error ? err.message.toLowerCase() : String(err ?? '').toLowerCase();
    const isTimeout = errName === 'aborterror'
      || errMsg.includes('abort')
      || errMsg.includes('timeout')
      || errMsg.includes('timed out');
    const errorCode = isTimeout ? 'timeout' : 'unreachable';
    return {
      ok: false,
      errorCode,
      message: mapRobotWifiErrorMessage(errorCode),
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

export async function renameRobotHotspotSsid(
  host: string,
  rawSsid: string,
  transport: RobotWifiLanTransport = createFetchRobotWifiTransport(),
  timeoutMs = 10_000,
): Promise<RobotHotspotRenameResult> {
  const cleanHost = host.trim();
  const normalizedSsid = normalizeRobotHotspotSsidInput(rawSsid);
  if (!normalizedSsid) {
    return {
      ok: false,
      errorCode: 'invalid_hotspot_ssid',
      message: mapRobotWifiErrorMessage('invalid_hotspot_ssid'),
      ssid: null,
      previousSsid: null,
      reloadScheduled: false,
    };
  }
  if (!isPrivateLanOrLoopbackHost(cleanHost)) {
    return {
      ok: false,
      errorCode: 'unreachable',
      message: mapRobotWifiErrorMessage('unreachable'),
      ssid: null,
      previousSsid: null,
      reloadScheduled: false,
    };
  }
  const origin = buildRobotOtaOrigin(cleanHost, DEFAULT_ROBOT_OTA_PORT);
  try {
    const res = await transport(
      'POST',
      `${origin}/v1/hotspot/ssid`,
      JSON.stringify({ ssid: normalizedSsid }),
      timeoutMs,
    );
    if (res.status === 404 || res.status === 405) {
      return {
        ok: false,
        errorCode: 'unsupported',
        message: mapRobotWifiErrorMessage('unsupported'),
        ssid: null,
        previousSsid: null,
        reloadScheduled: false,
      };
    }
    const obj = asRecord(tryParseJson(res.body));
    const ok = res.status >= 200 && res.status < 300 && Boolean(obj?.ok);
    const errorCode = asTrimmedString(obj?.errorCode ?? obj?.error);
    return {
      ok,
      errorCode: ok ? null : (errorCode ?? 'hotspot_modify_failed'),
      message: ok ? null : mapRobotWifiErrorMessage(errorCode, asTrimmedString(obj?.message)),
      ssid: ok ? (asTrimmedString(obj?.ssid) ?? normalizedSsid) : null,
      previousSsid: asTrimmedString(obj?.previousSsid),
      reloadScheduled: Boolean(obj?.reloadScheduled),
    };
  } catch {
    return {
      ok: false,
      errorCode: 'timeout',
      message: mapRobotWifiErrorMessage('timeout'),
      ssid: null,
      previousSsid: null,
      reloadScheduled: false,
    };
  }
}

export function parseRobotHotspotStatus(raw: unknown): RobotHotspotStatus | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const channelRaw = obj.channel;
  const channel = typeof channelRaw === 'number' && Number.isFinite(channelRaw) && channelRaw > 0
    ? Math.round(channelRaw)
    : null;
  const minRaw = obj.minPasswordLength;
  const maxRaw = obj.maxPasswordLength;
  return {
    available: Boolean(obj.available),
    active: Boolean(obj.active),
    mode: asMode(obj.mode),
    ssid: asTrimmedString(obj.ssid),
    ipAddress: asTrimmedString(obj.ipAddress),
    band: asTrimmedString(obj.band),
    channel,
    secured: Boolean(obj.secured),
    usingDefaultPassword: Boolean(obj.usingDefaultPassword),
    minPasswordLength: typeof minRaw === 'number' && Number.isFinite(minRaw) && minRaw > 0
      ? Math.round(minRaw)
      : MIN_ROBOT_HOTSPOT_PASSWORD_LEN,
    maxPasswordLength: typeof maxRaw === 'number' && Number.isFinite(maxRaw) && maxRaw >= MIN_ROBOT_HOTSPOT_PASSWORD_LEN
      ? Math.round(maxRaw)
      : MAX_ROBOT_HOTSPOT_PASSWORD_LEN,
  };
}

export async function readRobotHotspotStatus(
  host: string,
  transport: RobotWifiLanTransport = createFetchRobotWifiTransport(),
  timeoutMs = 4_000,
): Promise<{ status: RobotHotspotStatus | null; errorCode: string | null }> {
  const cleanHost = host.trim();
  if (!isPrivateLanOrLoopbackHost(cleanHost)) {
    return { status: null, errorCode: 'unreachable' };
  }
  const origin = buildRobotOtaOrigin(cleanHost, DEFAULT_ROBOT_OTA_PORT);
  try {
    const res = await transport('GET', `${origin}/v1/hotspot/status`, null, timeoutMs);
    if (res.status === 404 || res.status === 405) {
      return { status: null, errorCode: 'unsupported' };
    }
    if (res.status < 200 || res.status >= 300) {
      return { status: null, errorCode: 'unreachable' };
    }
    const parsed = parseRobotHotspotStatus(tryParseJson(res.body));
    return parsed
      ? { status: parsed, errorCode: null }
      : { status: null, errorCode: 'unreachable' };
  } catch {
    return { status: null, errorCode: 'unreachable' };
  }
}

export async function updateRobotHotspotPassword(
  host: string,
  options: { password?: string | null; resetToDefault?: boolean },
  transport: RobotWifiLanTransport = createFetchRobotWifiTransport(),
  timeoutMs = 10_000,
): Promise<RobotHotspotPasswordResult> {
  const cleanHost = host.trim();
  const resetToDefault = Boolean(options.resetToDefault);
  let bodyPayload: string;
  if (resetToDefault) {
    bodyPayload = JSON.stringify({ resetToDefault: true });
  } else {
    const valid = validateRobotHotspotPassword(options.password);
    if (!valid) {
      return {
        ok: false,
        errorCode: 'invalid_hotspot_password',
        message: mapRobotWifiErrorMessage('invalid_hotspot_password'),
        ssid: null,
        usingDefaultPassword: false,
        reloadScheduled: false,
        status: null,
      };
    }
    bodyPayload = JSON.stringify({ password: valid });
  }
  if (!isPrivateLanOrLoopbackHost(cleanHost)) {
    return {
      ok: false,
      errorCode: 'unreachable',
      message: mapRobotWifiErrorMessage('unreachable'),
      ssid: null,
      usingDefaultPassword: false,
      reloadScheduled: false,
      status: null,
    };
  }
  const origin = buildRobotOtaOrigin(cleanHost, DEFAULT_ROBOT_OTA_PORT);
  try {
    const res = await transport(
      'POST',
      `${origin}/v1/hotspot/password`,
      bodyPayload,
      timeoutMs,
    );
    if (res.status === 404 || res.status === 405) {
      return {
        ok: false,
        errorCode: 'unsupported',
        message: mapRobotWifiErrorMessage('unsupported'),
        ssid: null,
        usingDefaultPassword: false,
        reloadScheduled: false,
        status: null,
      };
    }
    const obj = asRecord(tryParseJson(res.body));
    const ok = res.status >= 200 && res.status < 300 && Boolean(obj?.ok);
    const errorCode = asTrimmedString(obj?.errorCode ?? obj?.error);
    const parsedStatus = parseRobotHotspotStatus(obj?.status);
    return {
      ok,
      errorCode: ok ? null : (errorCode ?? 'hotspot_modify_failed'),
      message: ok ? null : mapRobotWifiErrorMessage(errorCode, asTrimmedString(obj?.message)),
      ssid: asTrimmedString(obj?.ssid) ?? parsedStatus?.ssid ?? null,
      usingDefaultPassword: ok
        ? (typeof obj?.usingDefaultPassword === 'boolean' ? obj.usingDefaultPassword : resetToDefault)
        : false,
      reloadScheduled: ok && Boolean(obj?.reloadScheduled),
      status: parsedStatus,
    };
  } catch {
    return {
      ok: false,
      errorCode: 'timeout',
      message: mapRobotWifiErrorMessage('timeout'),
      ssid: null,
      usingDefaultPassword: false,
      reloadScheduled: false,
      status: null,
    };
  }
}
