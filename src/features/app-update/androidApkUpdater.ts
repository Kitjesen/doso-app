export const DEFAULT_OTA_BASE_URL = 'https://api.dosorobotics.com/ota';
export const DEFAULT_OTA_CHANNEL = 'prod';

export interface AndroidApkReleaseInfo {
  channel: string;
  versionName: string;
  versionCode: number;
  minSupportedCode: number;
  mandatory: boolean;
  updateAvailable: boolean;
  forceUpdate: boolean;
  changelog: string;
  apkSha256: string;
  apkSizeBytes: number;
  downloadUrl: string;
  publishedAtMs: number;
}

export interface CheckAndroidApkOptions {
  /** Base URL of `doso-ota-release` (defaults to `https://api.dosorobotics.com/ota`). */
  baseUrl?: string;
  /** Release channel (`prod`, `beta`, `qa`). Defaults to `prod`. */
  channel?: string;
  /** Installed Android `versionCode` (integer). */
  currentVersionCode: number;
  /** Optional custom fetch implementation for unit tests. */
  fetchImpl?: typeof fetch;
  /** Optional request timeout in ms (defaults to 12000ms). */
  timeoutMs?: number;
}

export interface AppUpdateStatusPresentation {
  statusLabel: string;
  actionLabel: string | null;
  canDownload: boolean;
  isMandatory: boolean;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', '::1', 'localhost']);

function validateOtaHttpUrl(raw: string, allowQueryAndHash: boolean): string {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error('Invalid OTA URL');
  }
  const isLoopback = LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new Error('Unsupported OTA URL scheme');
  }
  if (parsed.username || parsed.password) {
    throw new Error('OTA URL must not include credentials');
  }
  if (!allowQueryAndHash && (parsed.search || parsed.hash)) {
    throw new Error('OTA base URL must not include query or fragment');
  }
  return parsed.toString();
}

export function resolveOtaBaseUrl(raw?: string | null): string {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return DEFAULT_OTA_BASE_URL;
  }
  return validateOtaHttpUrl(trimmed, false).replace(/\/+$/, '');
}

export function resolveOtaChannel(envChannel?: string | null, packageName?: string | null): string {
  const explicit = envChannel?.trim();
  if (explicit) {
    return explicit;
  }
  const pkg = packageName?.trim().toLowerCase() ?? '';
  if (pkg.endsWith('.qa') || pkg.endsWith('.dev')) {
    return 'qa';
  }
  return DEFAULT_OTA_CHANNEL;
}

export function validateApkDownloadUrl(raw: string): string {
  return validateOtaHttpUrl(raw, true);
}

export function formatApkSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '';
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatAppUpdateStatus(info: AndroidApkReleaseInfo | null): AppUpdateStatusPresentation {
  if (!info || !info.updateAvailable) {
    return {
      statusLabel: '已是最新',
      actionLabel: null,
      canDownload: false,
      isMandatory: false,
    };
  }
  const isMandatory = Boolean(info.forceUpdate || info.mandatory);
  return {
    statusLabel: isMandatory ? `需更新 v${info.versionName}` : `新版本 v${info.versionName}`,
    actionLabel: '下载更新',
    canDownload: true,
    isMandatory,
  };
}

export function formatAppUpdateDownloadError(raw: unknown): string {
  const errName = raw && typeof raw === 'object' && 'name' in raw
    ? String((raw as { name?: unknown }).name ?? '').toLowerCase()
    : '';
  const text = raw instanceof Error ? raw.message : String(raw ?? '');
  const lower = text.toLowerCase();
  if (
    errName === 'aborterror'
    || lower.includes('abort')
    || lower.includes('timeout')
    || lower.includes('timed out')
    || lower.includes('internet_timeout')
  ) {
    return '下载超时';
  }
  if (
    lower.includes('internet_offline')
    || lower.includes('network request failed')
    || lower.includes('failed to fetch')
    || lower.includes('unknownhost')
    || lower.includes('no address')
    || lower.includes('enetunreach')
    || lower.includes('ehostunreach')
    || lower.includes('eai_again')
    || lower.includes('offline')
    || lower.includes('dns')
  ) {
    return '未连外网';
  }
  if (lower.includes('enospc') || lower.includes('no space') || lower.includes('storage')) {
    return '存储空间不足';
  }
  if (lower.includes('sha') || lower.includes('hash') || lower.includes('checksum') || lower.includes('size')) {
    return '校验失败，请重试';
  }
  return '下载失败';
}

export function formatAppUpdateCheckError(raw: unknown): string {
  const errName = raw && typeof raw === 'object' && 'name' in raw
    ? String((raw as { name?: unknown }).name ?? '').toLowerCase()
    : '';
  const text = raw instanceof Error ? raw.message : String(raw ?? '');
  const lower = text.toLowerCase();
  if (
    errName === 'aborterror'
    || lower.includes('abort')
    || lower.includes('timeout')
    || lower.includes('timed out')
    || lower.includes('internet_timeout')
  ) {
    return '连接超时';
  }
  if (
    lower.includes('internet_offline')
    || lower.includes('network request failed')
    || lower.includes('failed to fetch')
    || lower.includes('unknownhost')
    || lower.includes('no address')
    || lower.includes('enetunreach')
    || lower.includes('ehostunreach')
    || lower.includes('eai_again')
    || lower.includes('offline')
    || lower.includes('dns')
  ) {
    return '未连外网';
  }
  return '检查失败';
}

export async function checkAndroidApkUpdate(
  options: CheckAndroidApkOptions,
): Promise<AndroidApkReleaseInfo | null> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const channel = encodeURIComponent(options.channel?.trim() || DEFAULT_OTA_CHANNEL);
  const code = Math.max(0, Math.floor(options.currentVersionCode));
  const base = resolveOtaBaseUrl(options.baseUrl);
  const url = `${base}/v1/apps/android/latest?channel=${channel}&version_code=${code}`;

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timeoutMs = Math.max(1_000, Math.floor(options.timeoutMs ?? 12_000));
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`APK OTA check failed with HTTP ${response.status}`);
  }
  const data = (await response.json()) as AndroidApkReleaseInfo;
  if (
    typeof data.versionName !== 'string'
    || !Number.isInteger(data.versionCode)
    || data.versionCode <= 0
    || !Number.isFinite(data.apkSizeBytes)
    || data.apkSizeBytes <= 0
    || typeof data.downloadUrl !== 'string'
    || !/^[0-9a-f]{64}$/i.test(data.apkSha256)
  ) {
    throw new Error('Invalid Android APK OTA response payload');
  }
  return {
    ...data,
    downloadUrl: validateApkDownloadUrl(data.downloadUrl),
  };
}
