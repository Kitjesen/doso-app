import type { CloudOtaRelease } from './firmwareOtaCore';

export const DEFAULT_OTA_BASE_URL = 'https://api.dosorobotics.com/ota';
export const DEFAULT_ROBOT_OTA_PORT = 13147;
export const DEFAULT_ROBOT_MODEL = 'THUNDER 01';
export const DEFAULT_ROBOT_HW_REV = 'arm64-universal';

const PHASE_LABELS: Record<string, string> = {
  idle: '就绪',
  scheduled: '等待下载',
  downloading: '下载中',
  waiting_safe_window: '待安全条件',
  verifying: '校验中',
  installing: '安装中',
  rebooting: '重启中',
  health_checking: '自检中',
  succeeded: '更新完成',
  failed: '更新失败',
  rollback_pending: '准备回滚',
  rolling_back: '回滚中',
  rolled_back: '已自动回滚',
  recovery_required: '需人工恢复',
  cancelled: '已取消',
};

export interface SignedManifestEnvelope {
  payload: string;
  signature: string;
}

export interface PublicFirmwareArtifact {
  component?: string;
  artifactType?: string;
  policySlot?: string;
  version: string;
  artifactSizeBytes: number;
  artifactSha256: string;
  downloadUrl: string;
}

export interface PublicBootstrapAgent {
  version: string;
  arch: string;
  sizeBytes: number;
  sha256: string;
  downloadUrl: string;
  verifyKeyPem: string;
}

export interface CachedBootstrapAgent extends PublicBootstrapAgent {
  cacheKey: string;
}

export interface PublicFirmwareLatestPayload {
  release: CloudOtaRelease;
  manifest: SignedManifestEnvelope;
  manifestExpiresAtMs: number;
  downloadUrl?: string | null;
  artifacts: PublicFirmwareArtifact[];
  availableReleases: CloudOtaRelease[];
  bootstrapAgent?: PublicBootstrapAgent | null;
}

export interface CachedFirmwareArtifact {
  cacheKey: string;
  component?: string;
  version: string;
  artifactSizeBytes: number;
  artifactSha256: string;
}

export interface CachedFirmwarePackage {
  release: CloudOtaRelease;
  manifest: SignedManifestEnvelope;
  manifestExpiresAtMs: number;
  cachedAtMs: number;
  artifacts: CachedFirmwareArtifact[];
  bootstrapAgent?: CachedBootstrapAgent | null;
}

export interface RobotLocalOtaProfile {
  deviceId: string;
  model: string;
  hardwareRevision: string;
  bootloaderVersion: string;
  brainstemVersion: string;
  currentVersion: string;
  batteryPercent: number;
  online: boolean;
  taskRunning: boolean;
  componentVersions?: Record<string, string>;
}

export interface RobotLocalOtaJob {
  jobId: string;
  idempotencyKey: string;
  deviceId: string;
  releaseId: string;
  version: string;
  phase: string;
  downloadedBytes: number;
  totalBytes: number;
  error?: string | null;
}

export interface RobotLiveSafetySummary {
  ready: boolean;
  reason?: string | null;
  motorOutputEnabled?: boolean | null;
  cmsState?: string | null;
  vbusMinV?: number | null;
  batteryPercent?: number | null;
  lowVoltageLockout?: boolean | null;
  batteryAlert?: 'normal' | 'low' | 'critical' | string | null;
}

export interface RobotLocalOtaStatus {
  profile: RobotLocalOtaProfile;
  job: RobotLocalOtaJob | null;
  lanDirectOta: boolean;
  safety?: RobotLiveSafetySummary | null;
}

export interface SafetyCheckChip {
  key: 'motor' | 'posture' | 'power';
  ok: boolean;
  label: string;
}

export const ROBOT_OTA_SERVICE_UNIT = 'doso-ota.service';

export interface RobotServiceStatus {
  unit: string;
  installed: boolean;
  active: boolean;
  state: string;
}

export interface RobotServicesSnapshot {
  services: RobotServiceStatus[];
  lanDirectOta: boolean;
  motorOutputEnabled: boolean | null;
}

export type RobotServiceAction = 'start' | 'restart' | 'stop';

const SERVICE_LABELS: Record<string, string> = {
  'doso-ota.service': '升级服务',
  'doso-brainstem.service': '主控服务',
  'doso-cloud-link.service': '连云服务',
  'doso-ops-tunnel.service': '运维隧道',
  'doso-voice.service': '语音服务',
  'lt-stack.target': '导航服务组',
  'lt-host.service': '导航网关',
  'lt-driver.service': '运动桥接',
  'lt-lidar.service': '雷达采集',
  'lt-slam.service': '定位建图',
  'lt-maps.service': '地图服务',
  'lt-nav.service': '自主导航',
  'lt-terrain.service': '地形感知',
  'lt-explore.service': '自主探索',
  'lt-camera.service': '相机采集',
};

export function describeRobotServiceLabel(unit: string): string {
  return SERVICE_LABELS[unit.trim()] ?? unit;
}

export function formatRobotServiceState(svc: Pick<RobotServiceStatus, 'installed' | 'active' | 'state'>): string {
  if (!svc.installed) return '未安装';
  if (svc.active) return '运行中';
  if (svc.state === 'failed') return '异常';
  if (svc.state === 'activating') return '启动中';
  return '已停止';
}

export function shouldDisplayRobotService(svc: Pick<RobotServiceStatus, 'unit' | 'installed'>): boolean {
  if (svc.installed) return true;
  // Always surface core OTA & brainstem status; hide optional services not installed on this robot.
  return svc.unit === 'doso-ota.service' || svc.unit === 'doso-brainstem.service';
}

export const DIRECT_OTA_STAGE_STEPS = ['推送', '校验', '安全', '安装', '完成'] as const;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);
const HEX64_RE = /^[0-9a-f]{64}$/i;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isPrivateLanOrLoopbackHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase();
  if (!host) return false;
  if (LOOPBACK_HOSTS.has(host)) return true;
  const match = IPV4_RE.exec(host);
  if (!match) return false;
  const parts = match.slice(1).map((segment) => Number(segment));
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  if (a === 127) return true;
  return false;
}

export function buildRobotOtaOrigin(rawHost: string, port = DEFAULT_ROBOT_OTA_PORT): string {
  const host = rawHost.trim();
  if (!isPrivateLanOrLoopbackHost(host)) {
    throw new Error('仅支持局域网或机器狗热点直连升级');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('设备升级端口无效');
  }
  return `http://${host}:${port}`;
}

export function validatePublicFirmwareDownloadUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('固件下载地址无效');
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = LOOPBACK_HOSTS.has(host);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new Error('固件下载地址必须使用安全连接');
  }
  if (parsed.username || parsed.password) {
    throw new Error('固件下载地址无效');
  }
  return parsed.toString();
}

function resolvePublicOtaBaseUrl(raw?: string | null): string {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_OTA_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('更新服务地址无效');
  }
  const isLoopback = LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new Error('更新服务必须使用安全连接');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('更新服务地址无效');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function buildPublicFirmwareLatestUrl(options?: {
  baseUrl?: string | null;
  model?: string | null;
  hardwareRevision?: string | null;
  releaseId?: string | null;
}): string {
  const base = resolvePublicOtaBaseUrl(options?.baseUrl ?? DEFAULT_OTA_BASE_URL);
  const params = new URLSearchParams();
  params.set('model', options?.model?.trim() || DEFAULT_ROBOT_MODEL);
  params.set('hardware_revision', options?.hardwareRevision?.trim() || DEFAULT_ROBOT_HW_REV);
  if (options?.releaseId?.trim()) {
    params.set('release_id', options.releaseId.trim());
  }
  return `${base}/v1/public/firmware/latest?${params.toString()}`;
}

export function makeArtifactCacheKey(releaseId: string, component?: string | null): string {
  const clean = (value: string) => value.trim().replace(/[^A-Za-z0-9._-]/g, '_');
  const rel = clean(releaseId) || 'firmware';
  const comp = component?.trim() ? clean(component) : '';
  const key = comp ? `${rel}__${comp}.tar.gz` : `${rel}.tar.gz`;
  return key.slice(0, 128);
}

export function makeBootstrapAgentCacheKey(sha256: string): string {
  const cleanSha = sha256.trim().toLowerCase().replace(/[^0-9a-f]/g, '').slice(0, 16) || 'agent';
  return `doso-ota-${cleanSha}.bin`;
}

export function isUniversalHardwareRevision(hw: string | null | undefined): boolean {
  const normalized = (hw ?? '').trim().toLowerCase();
  return normalized === '*' || normalized === 'any' || normalized === 'arm64-universal';
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64UrlToUtf8(input: string): string | null {
  const clean = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!clean) return null;
  const padLen = (4 - (clean.length % 4)) % 4;
  const padded = clean + '='.repeat(padLen);
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    const a = BASE64_ALPHABET.indexOf(padded[i]);
    const b = BASE64_ALPHABET.indexOf(padded[i + 1]);
    const c = padded[i + 2] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 2]);
    const d = padded[i + 3] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 3]);
    if (a < 0 || b < 0 || (padded[i + 2] !== '=' && c < 0) || (padded[i + 3] !== '=' && d < 0)) {
      return null;
    }
    bytes.push((a << 2) | (b >> 4));
    if (c >= 0) bytes.push(((b & 15) << 4) | (c >> 2));
    if (d >= 0) bytes.push(((c & 3) << 6) | d);
  }
  try {
    if (typeof TextDecoder === 'function') {
      return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
    }
  } catch {
    // Fall back to ASCII/UTF-8 decode below.
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  try {
    return decodeURIComponent(escape(out));
  } catch {
    return out;
  }
}

export function extractSignedManifestHardwareRevision(
  manifest: Pick<SignedManifestEnvelope, 'payload'> | null | undefined,
): string | null {
  if (!manifest?.payload) return null;
  const decoded = decodeBase64UrlToUtf8(manifest.payload);
  if (!decoded) return null;
  try {
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    const raw = typeof parsed.hardwareRevision === 'string'
      ? parsed.hardwareRevision
      : typeof parsed.hardware_revision === 'string'
        ? parsed.hardware_revision
        : null;
    const trimmed = raw?.trim();
    return trimmed ? trimmed : null;
  } catch {
    return null;
  }
}

export function isHardwareRevisionCompatible(
  targetHardwareRevision: string | null | undefined,
  robotHardwareRevision: string | null | undefined,
): boolean {
  const target = (targetHardwareRevision ?? '').trim();
  if (!target) return false;
  if (isUniversalHardwareRevision(target)) return true;
  const robot = (robotHardwareRevision ?? '').trim();
  if (!robot) return false;
  return target.toLowerCase() === robot.toLowerCase();
}

export function isSignedManifestCompatibleWithRobot(
  manifest: Pick<SignedManifestEnvelope, 'payload'> | null | undefined,
  profile: Pick<RobotLocalOtaProfile, 'hardwareRevision'>,
): boolean {
  const manifestHw = extractSignedManifestHardwareRevision(manifest);
  if (!manifestHw) return true;
  return isHardwareRevisionCompatible(manifestHw, profile.hardwareRevision);
}

export function resolveDownloadHardwareRevision(
  releaseHardwareRevision?: string | null,
  robotHardwareRevision?: string | null,
): string {
  if (isUniversalHardwareRevision(releaseHardwareRevision)) {
    return DEFAULT_ROBOT_HW_REV;
  }
  const robotHw = robotHardwareRevision?.trim();
  if (robotHw) return robotHw;
  const releaseHw = releaseHardwareRevision?.trim();
  if (releaseHw) return releaseHw;
  return DEFAULT_ROBOT_HW_REV;
}

export const OTA_MANIFEST_SAFETY_MARGIN_MS = 60_000;

export function isPublicFirmwareManifestFresh(
  payload: Pick<PublicFirmwareLatestPayload, 'manifestExpiresAtMs'> | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!payload) return false;
  return Number.isFinite(payload.manifestExpiresAtMs)
    && nowMs < payload.manifestExpiresAtMs - OTA_MANIFEST_SAFETY_MARGIN_MS;
}

export function isCachedPackageExpired(
  pkg: Pick<CachedFirmwarePackage, 'manifestExpiresAtMs'>,
  nowMs = Date.now(),
): boolean {
  return !Number.isFinite(pkg.manifestExpiresAtMs) || nowMs >= pkg.manifestExpiresAtMs - OTA_MANIFEST_SAFETY_MARGIN_MS;
}

export function isCachedPackageCompatibleWithRobot(
  pkg: Pick<CachedFirmwarePackage, 'release'>,
  profile: Pick<RobotLocalOtaProfile, 'model' | 'hardwareRevision'>,
): boolean {
  const pkgModel = (pkg.release.model ?? '').trim().toLowerCase();
  const robotModel = (profile.model ?? '').trim().toLowerCase();
  if (!pkgModel || pkgModel !== robotModel) return false;
  return isHardwareRevisionCompatible(pkg.release.hardwareRevision, profile.hardwareRevision);
}

export function parsePublicFirmwareLatestPayload(raw: unknown): PublicFirmwareLatestPayload {
  if (!raw || typeof raw !== 'object') {
    throw new Error('云端版本信息异常');
  }
  const obj = raw as Record<string, unknown>;
  const release = obj.release as CloudOtaRelease | undefined;
  const manifest = obj.manifest as SignedManifestEnvelope | undefined;
  const manifestExpiresAtMs = Number(obj.manifestExpiresAtMs);
  const rawArtifacts = Array.isArray(obj.artifacts) ? obj.artifacts : [];
  const availableReleases = Array.isArray(obj.availableReleases)
    ? (obj.availableReleases as CloudOtaRelease[])
    : [];

  if (
    !release
    || typeof release.releaseId !== 'string'
    || typeof release.version !== 'string'
    || release.channel !== 'stable'
    || !manifest
    || typeof manifest.payload !== 'string'
    || typeof manifest.signature !== 'string'
    || !manifest.payload.trim()
    || !manifest.signature.trim()
    || !Number.isFinite(manifestExpiresAtMs)
    || rawArtifacts.length === 0
  ) {
    throw new Error('云端版本信息异常');
  }

  const artifacts: PublicFirmwareArtifact[] = rawArtifacts.map((item) => {
    const entry = item as Record<string, unknown>;
    const size = Number(entry.artifactSizeBytes);
    const sha = typeof entry.artifactSha256 === 'string' ? entry.artifactSha256.trim().toLowerCase() : '';
    const version = typeof entry.version === 'string' ? entry.version.trim() : '';
    const downloadUrl = typeof entry.downloadUrl === 'string'
      ? validatePublicFirmwareDownloadUrl(entry.downloadUrl)
      : '';
    if (!version || !Number.isFinite(size) || size <= 0 || !HEX64_RE.test(sha) || !downloadUrl) {
      throw new Error('固件包校验信息缺失');
    }
    return {
      ...(typeof entry.component === 'string' && entry.component.trim()
        ? { component: entry.component.trim() }
        : {}),
      ...(typeof entry.artifactType === 'string' && entry.artifactType.trim()
        ? { artifactType: entry.artifactType.trim() }
        : {}),
      ...(typeof entry.policySlot === 'string' && entry.policySlot.trim()
        ? { policySlot: entry.policySlot.trim() }
        : {}),
      version,
      artifactSizeBytes: size,
      artifactSha256: sha,
      downloadUrl,
    };
  });

  let bootstrapAgent: PublicBootstrapAgent | null = null;
  if (obj.bootstrapAgent && typeof obj.bootstrapAgent === 'object') {
    const rawAgent = obj.bootstrapAgent as Record<string, unknown>;
    const version = typeof rawAgent.version === 'string' ? rawAgent.version.trim() : '';
    const arch = typeof rawAgent.arch === 'string' ? rawAgent.arch.trim() : '';
    const sizeBytes = Number(rawAgent.sizeBytes);
    const sha256 = typeof rawAgent.sha256 === 'string' ? rawAgent.sha256.trim().toLowerCase() : '';
    const downloadUrl = typeof rawAgent.downloadUrl === 'string'
      ? validatePublicFirmwareDownloadUrl(rawAgent.downloadUrl)
      : '';
    const verifyKeyPem = typeof rawAgent.verifyKeyPem === 'string' ? rawAgent.verifyKeyPem.trim() : '';
    if (
      !version
      || !arch
      || !Number.isFinite(sizeBytes)
      || sizeBytes <= 0
      || !HEX64_RE.test(sha256)
      || !downloadUrl
      || !verifyKeyPem.includes('-----BEGIN PUBLIC KEY-----')
    ) {
      throw new Error('初始化组件校验信息异常');
    }
    bootstrapAgent = {
      version,
      arch,
      sizeBytes,
      sha256,
      downloadUrl,
      verifyKeyPem,
    };
  }

  return {
    release,
    manifest,
    manifestExpiresAtMs,
    downloadUrl: typeof obj.downloadUrl === 'string'
      ? validatePublicFirmwareDownloadUrl(obj.downloadUrl)
      : null,
    artifacts,
    availableReleases,
    bootstrapAgent,
  };
}

function parseSemverTuple(raw: string): [number, number, number, string] | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const [core, pre = ''] = cleaned.split('-', 2);
  const parts = core.split('.');
  if (parts.length !== 3) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0)) return null;
  return [nums[0], nums[1], nums[2], pre];
}

export function compareFirmwareVersions(left: string, right: string): number | null {
  const a = parseSemverTuple(left);
  const b = parseSemverTuple(right);
  if (!a || !b) return null;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  if (a[3] === b[3]) return 0;
  if (!a[3]) return 1;
  if (!b[3]) return -1;
  return a[3] > b[3] ? 1 : -1;
}

export function policyBundleComponentKey(slot: string): string {
  const slug = slot
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug ? `policy-${slug}` : 'policy-default';
}

export function releaseCategoryKey(
  release: Pick<CloudOtaRelease, 'artifactType' | 'policySlot' | 'component'>,
): string {
  if (release.artifactType === 'policy_package') {
    return `policy:${(release.policySlot ?? 'default').trim().toLowerCase()}`;
  }
  if (release.artifactType === 'brainstem_release') {
    return 'comp:brainstem';
  }
  if (release.artifactType === 'component_release') {
    return `comp:${(release.component ?? 'default').trim().toLowerCase()}`;
  }
  return release.artifactType;
}

export function getBundleCoveredCategoryKeys(
  bundle: Pick<CloudOtaRelease, 'artifactType' | 'bundleItems'>,
): Set<string> {
  const covered = new Set<string>();
  if (bundle.artifactType !== 'release_bundle' || !Array.isArray(bundle.bundleItems)) {
    return covered;
  }
  for (const item of bundle.bundleItems) {
    const comp = (item.component ?? '').trim().toLowerCase();
    if (item.artifactType === 'policy_package' || Boolean(item.policySlot) || comp.startsWith('policy-')) {
      const slot = (
        item.policySlot ?? (comp.startsWith('policy-') ? comp.slice('policy-'.length) : 'default')
      ).trim().toLowerCase();
      if (slot) covered.add(`policy:${slot}`);
    } else if (comp === 'brainstem' || item.artifactType === 'brainstem_release') {
      covered.add('brainstem_release');
      covered.add('comp:brainstem');
    } else if (comp) {
      covered.add(`comp:${comp}`);
    }
  }
  return covered;
}

export function partitionCatalogForFirmwareScreen(rawList: readonly CloudOtaRelease[]): {
  selectableReleases: CloudOtaRelease[];
  archivedReleases: CloudOtaRelease[];
} {
  const seenIds = new Set<string>();
  const deduped: CloudOtaRelease[] = [];
  for (const item of rawList) {
    if (seenIds.has(item.releaseId)) continue;
    seenIds.add(item.releaseId);
    deduped.push(item);
  }
  const byCategory = new Map<string, CloudOtaRelease>();
  for (const item of deduped) {
    const key = releaseCategoryKey(item);
    const prev = byCategory.get(key);
    if (!prev || item.sequence > prev.sequence) {
      byCategory.set(key, item);
    }
  }
  const latestBundle = byCategory.get('release_bundle') ?? null;
  const coveredByBundle = latestBundle ? getBundleCoveredCategoryKeys(latestBundle) : new Set<string>();

  const coveredBundleVersions = new Map<string, string>();
  if (latestBundle && Array.isArray(latestBundle.bundleItems)) {
    for (const bi of latestBundle.bundleItems) {
      const comp = (bi.component ?? '').trim().toLowerCase();
      if (bi.artifactType === 'policy_package' || Boolean(bi.policySlot) || comp.startsWith('policy-')) {
        const slot = (bi.policySlot ?? (comp.startsWith('policy-') ? comp.slice('policy-'.length) : 'default')).trim().toLowerCase();
        if (slot && bi.version) coveredBundleVersions.set(`policy:${slot}`, bi.version);
      } else if (comp === 'brainstem' || bi.artifactType === 'brainstem_release') {
        if (bi.version) {
          coveredBundleVersions.set('brainstem_release', bi.version);
          coveredBundleVersions.set('comp:brainstem', bi.version);
        }
      } else if (comp && bi.version) {
        coveredBundleVersions.set(`comp:${comp}`, bi.version);
      }
    }
  }

  const primaryList: CloudOtaRelease[] = [];
  if (latestBundle) {
    primaryList.push(latestBundle);
  }
  const remainingLatest = Array.from(byCategory.entries())
    .filter(([cat, item]) => {
      if (cat === 'release_bundle') return false;
      if (!coveredByBundle.has(cat)) return true;
      const bundledVer = coveredBundleVersions.get(cat);
      if (!bundledVer) return false;
      const cmp = compareFirmwareVersions(item.version, bundledVer);
      return cmp !== null && cmp > 0;
    })
    .map(([, item]) => item)
    .sort((a, b) => b.sequence - a.sequence);
  primaryList.push(...remainingLatest);

  const primaryIds = new Set(primaryList.map((item) => item.releaseId));
  const archivedByVersion = new Map<string, CloudOtaRelease>();
  for (const item of deduped) {
    if (primaryIds.has(item.releaseId)) continue;
    const versionKey = `${releaseCategoryKey(item)}@${item.version.trim()}`;
    const prev = archivedByVersion.get(versionKey);
    if (!prev || item.sequence > prev.sequence) {
      archivedByVersion.set(versionKey, item);
    }
  }
  const archived = Array.from(archivedByVersion.values()).sort((a, b) => b.sequence - a.sequence);
  return { selectableReleases: primaryList, archivedReleases: archived };
}

/**
 * Resolves bulk "Select All" without queuing overlapping releases (e.g. a covering
 * release_bundle alongside a newer promoted standalone component_release for the same component).
 * Prefers the highest-priority non-conflicting set in catalog order.
 */
export function selectNonConflictingGroupIds(
  groups: readonly Readonly<{ id: string; releases: readonly Pick<CloudOtaRelease, 'artifactType' | 'component' | 'policySlot' | 'bundleItems'>[] }>[],
): string[] {
  const selectedIds: string[] = [];
  const selectedCategories = new Set<string>();
  const selectedBundleCovered = new Set<string>();

  for (const group of groups) {
    const primary = group.releases[0];
    if (!primary) continue;
    const primaryCat = releaseCategoryKey(primary);
    const groupCats = group.releases.map((r) => releaseCategoryKey(r));
    const bundleCovered = primary.artifactType === 'release_bundle'
      ? getBundleCoveredCategoryKeys(primary)
      : null;

    let conflicts = selectedCategories.has(primaryCat);
    if (!conflicts) {
      for (const cat of groupCats) {
        if (selectedCategories.has(cat) || selectedBundleCovered.has(cat)) {
          conflicts = true;
          break;
        }
      }
    }
    if (!conflicts && bundleCovered) {
      for (const cat of bundleCovered) {
        if (selectedCategories.has(cat)) {
          conflicts = true;
          break;
        }
      }
    }
    if (conflicts) continue;

    selectedIds.push(group.id);
    for (const cat of groupCats) {
      selectedCategories.add(cat);
    }
    if (bundleCovered) {
      for (const cat of bundleCovered) {
        selectedBundleCovered.add(cat);
      }
    }
  }
  return selectedIds;
}

export function isReleaseSupportedByApp(
  release: Pick<CloudOtaRelease, 'minAppVersion'>,
  currentAppVersion: string,
): boolean {
  const minVer = release.minAppVersion?.trim();
  if (!minVer) return true;
  const cmp = compareFirmwareVersions(currentAppVersion, minVer);
  return cmp === null ? true : cmp >= 0;
}

export function getRequiredAppVersionForReleases(
  releases: readonly Pick<CloudOtaRelease, 'minAppVersion'>[],
  currentAppVersion: string,
): string | null {
  let highestRequired: string | null = null;
  for (const rel of releases) {
    const minVer = rel.minAppVersion?.trim();
    if (!minVer) continue;
    if (isReleaseSupportedByApp(rel, currentAppVersion)) continue;
    if (!highestRequired) {
      highestRequired = minVer;
      continue;
    }
    const cmp = compareFirmwareVersions(minVer, highestRequired);
    if (cmp !== null && cmp > 0) {
      highestRequired = minVer;
    }
  }
  return highestRequired;
}

export function getRobotInstalledVersionForRelease(
  release: Pick<CloudOtaRelease, 'artifactType' | 'component' | 'policySlot'>,
  profile: Pick<RobotLocalOtaProfile, 'currentVersion' | 'componentVersions'> | null,
): string | null {
  if (!profile) return null;
  if (release.artifactType === 'component_release' && release.component) {
    return profile.componentVersions?.[release.component]?.trim() || null;
  }
  if (release.artifactType === 'policy_package' && release.policySlot) {
    const key = policyBundleComponentKey(release.policySlot);
    return profile.componentVersions?.[key]?.trim() || null;
  }
  if (release.artifactType === 'brainstem_release') {
    return profile.currentVersion?.trim() || null;
  }
  return null;
}

export function isRestartingOtaPhase(phase: string | null | undefined): boolean {
  return phase === 'installing' || phase === 'rebooting' || phase === 'health_checking';
}

const TERMINAL_OTA_PHASES = new Set<string>([
  'succeeded',
  'failed',
  'rolled_back',
  'recovery_required',
  'cancelled',
]);

const OTA_PHASE_RANK: Readonly<Record<string, number>> = Object.freeze({
  idle: 0,
  scheduled: 1,
  queued: 1,
  downloading: 2,
  verifying: 3,
  waiting_safe_window: 4,
  installing: 5,
  rebooting: 6,
  health_checking: 7,
  rollback_pending: 8,
  rolling_back: 9,
  succeeded: 100,
  failed: 100,
  rolled_back: 100,
  recovery_required: 100,
  cancelled: 100,
});

export function isCanonicalOtaId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

export function isKnownOtaPhase(phase: unknown): phase is string {
  return typeof phase === 'string' && Object.prototype.hasOwnProperty.call(OTA_PHASE_RANK, phase);
}

export function isUploadInProgressOtaPhase(phase: unknown): boolean {
  return phase === 'scheduled' || phase === 'queued' || phase === 'downloading';
}

export function isPostInstallOtaPhase(phase: unknown): boolean {
  return isKnownOtaPhase(phase) && phase !== 'idle' && !isUploadInProgressOtaPhase(phase);
}

export function isTerminalDirectOtaPhase(phase: unknown): boolean {
  return typeof phase === 'string' && TERMINAL_OTA_PHASES.has(phase);
}

export function isMalformedDirectOtaError(raw: unknown): boolean {
  if (raw && typeof raw === 'object' && (raw as { otaMalformed?: unknown }).otaMalformed === true) {
    return true;
  }
  const text = (raw instanceof Error ? raw.message : String(raw ?? '')).trim().toLowerCase();
  return text.includes('ota_job_invalid')
    || text.includes('ota_status_invalid')
    || text.includes('设备状态异常');
}

function createMalformedDirectOtaError(
  message: 'ota_job_invalid' | 'ota_status_invalid' | '设备状态异常' = 'ota_job_invalid',
): Error {
  return Object.assign(new Error(message), { otaMalformed: true });
}

export function parseRobotLocalOtaJobReceipt(
  raw: unknown,
  mode: 'start' | 'install' | 'cancel' | 'status' = 'status',
): RobotLocalOtaJob {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  const job = raw as Record<string, unknown>;
  if (!isCanonicalOtaId(job.jobId) || !isKnownOtaPhase(job.phase)) {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  if (job.deviceId !== undefined && job.deviceId !== null && typeof job.deviceId !== 'string') {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  if (job.releaseId !== undefined && job.releaseId !== null && typeof job.releaseId !== 'string') {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  if (job.version !== undefined && job.version !== null && typeof job.version !== 'string') {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  if (job.idempotencyKey !== undefined && job.idempotencyKey !== null && typeof job.idempotencyKey !== 'string') {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  if (job.error !== undefined && job.error !== null && typeof job.error !== 'string') {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  if (
    job.downloadedBytes !== undefined
    && job.downloadedBytes !== null
    && (typeof job.downloadedBytes !== 'number' || !Number.isFinite(job.downloadedBytes) || job.downloadedBytes < 0)
  ) {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  if (
    job.totalBytes !== undefined
    && job.totalBytes !== null
    && (typeof job.totalBytes !== 'number' || !Number.isFinite(job.totalBytes) || job.totalBytes < 0)
  ) {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  if (mode === 'start' && !isUploadInProgressOtaPhase(job.phase)) {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  if (mode === 'install' && !isPostInstallOtaPhase(job.phase)) {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  return {
    ...(job as unknown as RobotLocalOtaJob),
    jobId: job.jobId,
    phase: job.phase,
    idempotencyKey: typeof job.idempotencyKey === 'string' ? job.idempotencyKey : '',
    deviceId: typeof job.deviceId === 'string' ? job.deviceId : '',
    releaseId: typeof job.releaseId === 'string' ? job.releaseId : '',
    version: typeof job.version === 'string' ? job.version : '',
    downloadedBytes: typeof job.downloadedBytes === 'number' ? job.downloadedBytes : 0,
    totalBytes: typeof job.totalBytes === 'number' ? job.totalBytes : 0,
    error: typeof job.error === 'string' ? job.error : null,
  };
}

export function parseRobotLocalOtaStatusPayload(raw: unknown): RobotLocalOtaStatus {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw createMalformedDirectOtaError('设备状态异常');
  }
  const data = raw as {
    profile?: unknown;
    job?: unknown;
    lanDirectOta?: unknown;
    safety?: unknown;
  };
  if (
    !data.profile
    || typeof data.profile !== 'object'
    || Array.isArray(data.profile)
    || typeof (data.profile as { model?: unknown }).model !== 'string'
  ) {
    throw createMalformedDirectOtaError('设备状态异常');
  }
  const profileObj = data.profile as Record<string, unknown>;
  for (const field of ['deviceId', 'hardwareRevision', 'currentVersion', 'bootloaderVersion', 'brainstemVersion'] as const) {
    const val = profileObj[field];
    if (val !== undefined && val !== null && typeof val !== 'string') {
      throw createMalformedDirectOtaError('设备状态异常');
    }
  }
  const rawCompVersions = profileObj.componentVersions;
  if (rawCompVersions !== undefined && rawCompVersions !== null) {
    if (
      typeof rawCompVersions !== 'object'
      || Array.isArray(rawCompVersions)
      || Object.prototype.toString.call(rawCompVersions) !== '[object Object]'
    ) {
      throw createMalformedDirectOtaError('设备状态异常');
    }
    for (const val of Object.values(rawCompVersions as Record<string, unknown>)) {
      if (typeof val !== 'string') {
        throw createMalformedDirectOtaError('设备状态异常');
      }
    }
  }
  if (
    data.lanDirectOta !== undefined
    && data.lanDirectOta !== null
    && typeof data.lanDirectOta !== 'boolean'
  ) {
    throw createMalformedDirectOtaError('设备状态异常');
  }
  let parsedJob: RobotLocalOtaJob | null = null;
  if (data.job !== undefined && data.job !== null) {
    parsedJob = parseRobotLocalOtaJobReceipt(data.job, 'status');
  }
  return {
    profile: data.profile as RobotLocalOtaProfile,
    job: parsedJob,
    lanDirectOta: data.lanDirectOta === true,
    safety: (data.safety ?? null) as RobotLiveSafetySummary | null,
  };
}

export function tryParseRobotLocalOtaStatusPayload(raw: unknown): { ok: true; value: RobotLocalOtaStatus } | { ok: false; error: Error } {
  try {
    return { ok: true, value: parseRobotLocalOtaStatusPayload(raw) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err : createMalformedDirectOtaError('设备状态异常') };
  }
}

/**
 * Enforces monotonic OTA job state transitions for the same jobId:
 * - Rejects malformed jobs (missing/non-canonical jobId or unknown/undefined phase).
 * - A terminal phase is immutable (never reverts to non-terminal or mutates to another terminal phase).
 * - Non-terminal phases never regress backwards on stale out-of-order HTTP responses.
 */
export function mergeMonotonicOtaJob(
  prev: RobotLocalOtaJob | null,
  next: RobotLocalOtaJob | null,
  options?: { expectedJobId?: string | null },
): RobotLocalOtaJob | null {
  if (!next) return null;
  if (!isCanonicalOtaId(next.jobId) || !isKnownOtaPhase(next.phase)) {
    return prev;
  }
  const expectedJobId = options?.expectedJobId?.trim() || null;
  if (expectedJobId) {
    if (next.jobId !== expectedJobId) return prev;
    if (prev && prev.jobId !== expectedJobId) return prev;
  }
  if (!prev || prev.jobId !== next.jobId) return next;
  const prevDev = isCanonicalOtaId(prev.deviceId) ? prev.deviceId : null;
  const nextDev = isCanonicalOtaId(next.deviceId) ? next.deviceId : null;
  if (prevDev && nextDev && prevDev !== nextDev) return next;
  if (TERMINAL_OTA_PHASES.has(prev.phase)) return prev;
  if (TERMINAL_OTA_PHASES.has(next.phase)) return next;
  const prevRank = OTA_PHASE_RANK[prev.phase];
  const nextRank = OTA_PHASE_RANK[next.phase];
  if (typeof prevRank === 'number' && typeof nextRank === 'number' && nextRank < prevRank) {
    return prev;
  }
  return next;
}

/**
 * Returns milliseconds until the earliest non-expired cached package crosses its 60s expiry safety
 * margin (+25ms cushion), or null when no future expiry timer is needed.
 */
export function computeNextCacheExpiryDelayMs(
  packages: readonly Pick<CachedFirmwarePackage, 'manifestExpiresAtMs'>[],
  nowMs = Date.now(),
  safetyMarginMs = 60_000,
): number | null {
  let minDelay: number | null = null;
  for (const pkg of packages) {
    if (!Number.isFinite(pkg.manifestExpiresAtMs)) continue;
    const deadlineMs = pkg.manifestExpiresAtMs - safetyMarginMs;
    if (deadlineMs <= nowMs) continue;
    const delay = Math.max(100, Math.ceil(deadlineMs - nowMs + 25));
    if (minDelay === null || delay < minDelay) {
      minDelay = delay;
    }
  }
  return minDelay;
}

export function isReleaseNewerThanRobot(
  release: Pick<CloudOtaRelease, 'version' | 'artifactType' | 'component' | 'policySlot' | 'bundleItems'>,
  profile: Pick<RobotLocalOtaProfile, 'currentVersion' | 'componentVersions'> | null,
): boolean {
  if (!profile) return true;
  if (release.artifactType === 'release_bundle') {
    if (!Array.isArray(release.bundleItems) || release.bundleItems.length === 0) {
      return true;
    }
    return release.bundleItems.some((item) => {
      const comp = (item.component ?? '').trim();
      const installed = comp === 'brainstem'
        ? (profile.componentVersions?.brainstem?.trim() || profile.currentVersion?.trim() || null)
        : (profile.componentVersions?.[comp]?.trim() || null);
      if (!installed) return true;
      const cmp = compareFirmwareVersions(item.version, installed);
      return cmp === null ? item.version !== installed : cmp > 0;
    });
  }
  if (release.artifactType === 'policy_package') {
    const installed = getRobotInstalledVersionForRelease(release, profile);
    if (!installed) return true;
    const cmp = compareFirmwareVersions(release.version, installed);
    return cmp === null ? release.version !== installed : cmp > 0;
  }
  const installed = getRobotInstalledVersionForRelease(release, profile);
  if (!installed) return true;
  const cmp = compareFirmwareVersions(release.version, installed);
  return cmp === null ? release.version !== installed : cmp > 0;
}

export function totalCachedPackageBytes(pkg: Pick<CachedFirmwarePackage, 'artifacts'>): number {
  return pkg.artifacts.reduce((sum, item) => sum + Math.max(0, item.artifactSizeBytes), 0);
}

export function totalPublicDownloadBytes(
  payload: Pick<PublicFirmwareLatestPayload, 'artifacts' | 'bootstrapAgent'>,
): number {
  const firmwareBytes = payload.artifacts.reduce((sum, item) => sum + Math.max(0, item.artifactSizeBytes), 0);
  const agentBytes = payload.bootstrapAgent ? Math.max(0, payload.bootstrapAgent.sizeBytes) : 0;
  return firmwareBytes + agentBytes;
}

export function formatDirectOtaError(raw: unknown): string {
  const text = raw instanceof Error ? raw.message : String(raw ?? '');
  const lower = text.toLowerCase();
  if (lower.includes('ssh_auth_failed')) return '用户名或密码错误';
  if (lower.includes('ssh_username_invalid')) return '请输入用户名';
  if (lower.includes('ssh_password_invalid')) return '请输入密码';
  if (lower.includes('ssh_connect_failed') || lower.includes('ssh_command_timeout')) return '无法连接机器狗';
  if (lower.includes('legacy_robot_migration_required')) return '需先完成底层迁移';
  if (lower.includes('robot_can_mapping_missing')) return '未配置电机总线映射';
  if (lower.includes('robot_udev_rules_missing')) return '未固定通信口映射';
  if (lower.includes('ota_job_in_progress')) return '已有升级任务进行中';
  if (lower.includes('ota_job_invalid')) return '升级任务异常';
  if (lower.includes('ota_status_invalid')) return '设备状态异常';
  if (lower.includes('remote_controller_active')) return '请先退出遥控器控制';
  if (lower.includes('critical_motor_fault')) return '存在电机故障';
  if (lower.includes('recovery_mode_active')) return '请先退出恢复模式';
  if (lower.includes('robot_control_disconnected')) return '控制连接已断开';
  if (lower.includes('target_control_mismatch')) return '请先连接目标机器狗';
  if (lower.includes('target_device_mismatch')) return '目标设备已变更';
  if (lower.includes('bootstrap_arch_unsupported')) return '不支持当前设备';
  if (lower.includes('bootstrap_agent_missing')) return '请先在有网时下载固件';
  if (lower.includes('bootstrap_install_failed')) return '初始化升级服务失败';
  if (lower.includes('bootstrap_native_unavailable')) return '请使用客户端操作';
  if (lower.includes('service_unit_not_allowed') || lower.includes('service_action_not_allowed')) return '不支持该服务操作';
  if (lower.includes('service_control_failed')) return '服务操作失败';
  if (lower.includes('econnrefused') || lower.includes('connection refused')) return '设备未启动升级服务';
  if (lower.includes('ehostunreach') || lower.includes('enetunreach') || lower.includes('failed to connect')) return '无法连接机器狗';
  if (lower.includes('storage_insufficient')) return '手机存储空间不足';
  if (lower.includes('motor_output_enabled_during_health_check')) return '自检异常，已自动回滚';
  if (lower.includes('motor_output_enabled')) return '请先失能电机';
  if (lower.includes('cms_state_not_grounded')) return '请先让机器狗趴下';
  if (lower.includes('low_voltage_lockout')) return '低电锁止，请先充电';
  if (lower.includes('battery_alert_critical') || lower.includes('vbus_too_low') || lower.includes('battery_too_low')) return '电量过低，请先充电';
  if (lower.includes('task_running') || lower.includes('task_in_progress')) return '请先停止当前任务';
  if (lower.includes('safety_check_unreachable')) return '设备状态待就绪';
  if (lower.includes('release_revoked')) return '该版本已撤回';
  if (lower.includes('release_paused')) return '该版本已暂停';
  if (
    lower.includes('rollback_health_mismatch')
    || lower.includes('rollback_health_failed')
    || lower.includes('device_in_recovery_mode')
    || lower.includes('recovery_required')
  ) {
    return '异常，需人工恢复';
  }
  if (
    lower.includes('health_boot_id_mismatch')
    || lower.includes('health_version_mismatch')
    || lower.includes('health_release_mismatch')
    || lower.includes('health_timeout')
  ) {
    return '自检异常，已自动回滚';
  }
  if (lower.includes('manifest_signature')) return '签名校验未通过';
  if (lower.includes('manifest_expired')) return '固件包已过期，请重新下载';
  if (lower.includes('ota_lan_manifest_not_allowed')) return '该版本不支持直连升级';
  if (lower.includes('version_not_newer') || lower.includes('release_sequence_not_new')) return '机器狗已是最新';
  if (lower.includes('min_app_version')) return '请先升级 App';
  if (
    lower.includes('component_dependency_missing')
    || lower.includes('component_dependency_too_old')
    || lower.includes('brainstem_too_old')
    || lower.includes('bootloader_too_old')
  ) {
    return '需先升级主控固件';
  }
  if (lower.includes('bundle_item_health_failed') || lower.includes('bundle_item_policy_failed')) {
    return '安装异常，已自动回滚';
  }
  if (lower.includes('target_model_mismatch') || lower.includes('target_hardware_mismatch')) return '机型不匹配';
  if (lower.includes('artifact_hash_mismatch') || lower.includes('artifact_size_mismatch')) return '固件包校验失败';
  if (lower.includes('ota_job_already_active') || lower.includes('ota_upload_in_progress')) return '设备正在更新中';
  if (lower.includes('ota_job_changed')) return '升级任务已变更';
  if (
    lower.includes('ota_authorization_required')
    || lower.includes('ota_admin_required')
    || lower.includes('lan_direct_ota_unsupported')
  ) {
    return '设备未开启直连升级';
  }
  if (lower.includes('public_firmware_not_found')) return '暂无可用固件';
  if (lower.includes('(429)') || lower.includes('too many requests')) return '请求频繁，请稍后重试';
  if (lower.includes('abort') || lower.includes('timeout')) return '连接超时';
  if (
    lower.includes('internet_offline')
    || lower.includes('network')
    || lower.includes('failed to fetch')
    || lower.includes('unknownhost')
    || lower.includes('no address')
    || lower.includes('enetunreach')
  ) {
    return '当前无外网连接';
  }
  if (text && /[\u4e00-\u9fff]/.test(text) && text.length <= 28) return text;
  return '更新失败';
}

const POLICY_TITLE_MAP: Record<string, { title: string; shortLabel: string }> = {
  flat: { title: '平地运动策略', shortLabel: '平地策略' },
  stairs: { title: '爬楼越障策略', shortLabel: '爬楼策略' },
  height: { title: '机身高度策略', shortLabel: '高度策略' },
  recovery: { title: '自主起身策略', shortLabel: '起身策略' },
};

const COMPONENT_TITLE_RULES: readonly {
  keys: readonly string[];
  title: string;
  shortLabel: string;
}[] = [
  { keys: ['voice'], title: '语音交互固件', shortLabel: '语音' },
  { keys: ['brainstem'], title: '主控固件', shortLabel: '主控' },
  { keys: ['cloud-link', 'cloud_link'], title: '云端通信固件', shortLabel: '通信' },
  { keys: ['nav2', 'lingtu', 'nav'], title: '定位导航固件', shortLabel: '导航' },
  { keys: ['fw-esp32', 'esp32'], title: '外设控制板固件', shortLabel: '外设板' },
  { keys: ['fw-bms', 'bms'], title: '电池管理固件', shortLabel: '电池管理' },
  { keys: ['ota'], title: '升级服务固件', shortLabel: '升级服务' },
];

function findPolicyEntry(rawSlotOrKey: string): { title: string; shortLabel: string } | null {
  const lower = rawSlotOrKey.trim().toLowerCase();
  for (const [slot, entry] of Object.entries(POLICY_TITLE_MAP)) {
    if (lower === slot || lower.includes(`policy-${slot}`) || lower.includes(`pol-${slot}`)) {
      return entry;
    }
  }
  return null;
}

function findComponentEntry(rawKey: string, exactOnly: boolean): { title: string; shortLabel: string } | null {
  const lower = rawKey.trim().toLowerCase();
  if (!lower) return null;
  for (const rule of COMPONENT_TITLE_RULES) {
    for (const key of rule.keys) {
      if (lower === key) return rule;
      if (!exactOnly) {
        if (key === 'ota' && /(^|[-_])ota($|[-_v0-9])/.test(lower)) return rule;
        if (key === 'nav' && (lower.includes('nav-') || lower.includes('nav_'))) return rule;
        if (key !== 'ota' && key !== 'nav' && lower.includes(key)) return rule;
      }
    }
  }
  return null;
}

function resolveBundleSubItemLabel(rawKey: string): string {
  const lower = rawKey.trim().toLowerCase();
  if (!lower) return '';
  const policyEntry = findPolicyEntry(lower);
  if (policyEntry) return policyEntry.shortLabel;
  if (lower.startsWith('policy-') || lower.startsWith('policy_')) return '运动策略';
  const compEntry = findComponentEntry(lower, true);
  return compEntry ? compEntry.shortLabel : '组件';
}

export function resolveDirectOtaJobTitle(
  job: Pick<RobotLocalOtaJob, 'releaseId' | 'version'>,
  knownReleases?: readonly CloudOtaRelease[],
): string {
  const releaseId = typeof job.releaseId === 'string' ? job.releaseId.trim() : '';
  const matched = releaseId
    ? knownReleases?.find((item) => item.releaseId === releaseId)
    : undefined;
  if (matched) {
    if (matched.artifactType === 'release_bundle') return '整机固件包';
    if (matched.artifactType === 'brainstem_release') return '主控固件';
    if (matched.artifactType === 'policy_package') {
      return findPolicyEntry(matched.policySlot ?? '')?.title ?? '运动控制策略';
    }
    if (matched.artifactType === 'component_release') {
      return findComponentEntry(matched.component ?? '', true)?.title ?? '系统固件';
    }
  }
  const lower = releaseId.toLowerCase();
  if (lower.includes('bundle')) return '整机固件包';
  const policyEntry = findPolicyEntry(lower);
  if (policyEntry) return policyEntry.title;
  if (lower.includes('policy')) return '运动控制策略';
  const compEntry = findComponentEntry(lower, false);
  return compEntry ? compEntry.title : '系统固件';
}

export function formatDirectOtaTargetLabel(title: string, version?: string | null): string {
  const ver = typeof version === 'string' ? version.trim().replace(/^v/i, '') : '';
  return ver ? `${title} v${ver}` : title;
}

export function extractDirectOtaErrorReason(raw: unknown): string | null {
  const text = (raw instanceof Error ? raw.message : String(raw ?? '')).trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  if (lower.includes('motor_output_enabled_during_health_check')) return '自检期间电机未失能';
  if (lower.includes('health_version_mismatch')) return '版本校验未通过';
  if (lower.includes('health_boot_id_mismatch')) return '重启状态校验未通过';
  if (lower.includes('health_release_mismatch')) return '发布标识校验未通过';
  if (lower.includes('health_timeout')) return '启动自检超时';
  if (lower.includes('bundle_item_health_failed') || lower.includes('bundle_item_policy_failed')) {
    const match = /bundle_item_(?:health|policy)_failed\(([^)]+)\)/i.exec(text);
    const subKey = match?.[1]?.trim() ?? '';
    const subLabel = subKey ? resolveBundleSubItemLabel(subKey) : '';
    if (lower.includes('bundle_item_health_failed')) {
      return subLabel ? `子项「${subLabel}」自检未通过` : '组件自检未通过';
    }
    return subLabel ? `子项「${subLabel}」安装异常` : '组件安装异常';
  }
  if (lower.includes('rollback_health_mismatch') || lower.includes('rollback_health_failed')) {
    return '回滚后自检未通过';
  }
  if (lower.includes('device_in_recovery_mode') || lower.includes('recovery_required')) {
    return '设备已进入恢复模式';
  }
  const formatted = formatDirectOtaError(raw);
  return formatted && formatted !== '更新失败' ? formatted : null;
}

export interface DirectOtaJobStatusMessage {
  targetTitle: string;
  targetLabel: string;
  headerTitle: string;
  detailText: string | null;
  batchNote: string | null;
}

export function formatDirectOtaJobStatusMessage(
  job: Pick<RobotLocalOtaJob, 'releaseId' | 'version' | 'phase' | 'error'>,
  options?: {
    restartingPhase?: boolean;
    knownReleases?: readonly CloudOtaRelease[];
    completedBatchLabels?: readonly string[];
  },
): DirectOtaJobStatusMessage {
  const targetTitle = resolveDirectOtaJobTitle(job, options?.knownReleases);
  const targetLabel = formatDirectOtaTargetLabel(targetTitle, job.version);
  const headerTitle = options?.restartingPhase
    ? `${targetTitle} · 重启自检中…`
    : `${targetTitle} · ${formatDirectOtaPhaseLabel(job.phase, false)}`;
  const reason = extractDirectOtaErrorReason(job.error);

  let detailText: string | null = null;
  if (options?.restartingPhase) {
    detailText = `${targetLabel} 重启自检中，请勿断电`;
  } else if (job.phase === 'waiting_safe_window') {
    detailText = `${targetLabel} 等待安全条件：${job.error ? formatDirectOtaError(job.error) : '请先趴下并失能电机'}`;
  } else if (job.phase === 'succeeded') {
    detailText = `${targetLabel} 已升级完成`;
  } else if (job.phase === 'rollback_pending' || job.phase === 'rolling_back') {
    detailText = reason
      ? `「${targetLabel}」自检异常（${reason}），正在回滚，仅影响该固件`
      : `「${targetLabel}」自检异常，正在回滚，仅影响该固件`;
  } else if (job.phase === 'rolled_back') {
    detailText = reason
      ? `「${targetLabel}」启动异常（${reason}），已自动退回原版本，不影响其他固件`
      : `「${targetLabel}」启动异常，已自动退回原版本，不影响其他固件`;
  } else if (job.phase === 'recovery_required') {
    detailText = reason
      ? `「${targetLabel}」回滚异常（${reason}），需人工恢复`
      : `「${targetLabel}」回滚异常，需人工恢复`;
  } else if (job.phase === 'cancelled') {
    detailText = `已取消「${targetLabel}」更新`;
  } else if (job.phase === 'failed' || Boolean(job.error)) {
    detailText = reason
      ? `「${targetLabel}」更新异常：${reason}`
      : `「${targetLabel}」更新失败`;
  }

  const isAnomalyPhase =
    job.phase === 'rollback_pending'
    || job.phase === 'rolling_back'
    || job.phase === 'rolled_back'
    || job.phase === 'recovery_required'
    || job.phase === 'failed'
    || job.phase === 'cancelled'
    || (Boolean(job.error) && job.phase !== 'waiting_safe_window' && job.phase !== 'succeeded');
  const others = isAnomalyPhase
    ? Array.from(new Set((options?.completedBatchLabels ?? []).filter((label) => label && label !== targetLabel)))
    : [];
  const batchNote = others.length > 0
    ? `已成功升级：${others.join('、')}（不受本次异常影响）`
    : null;

  return {
    targetTitle,
    targetLabel,
    headerTitle,
    detailText,
    batchNote,
  };
}

export function buildRobotSafetyChecks(
  status: Pick<RobotLocalOtaStatus, 'profile' | 'safety'> | null,
): SafetyCheckChip[] {
  if (!status) return [];
  const safety = status.safety && typeof status.safety === 'object' ? status.safety : null;
  const motorKnown = typeof safety?.motorOutputEnabled === 'boolean';
  const motorDisabled = safety?.motorOutputEnabled === false;
  const cms = typeof safety?.cmsState === 'string' ? safety.cmsState.trim().toLowerCase() : '';
  const isGrounded = cms === 'grounded' || cms === 'zero';
  const rawSafetyBattery = safety?.batteryPercent;
  const safetyBatteryMalformed = rawSafetyBattery !== undefined && rawSafetyBattery !== null
    && (typeof rawSafetyBattery !== 'number' || !Number.isFinite(rawSafetyBattery) || rawSafetyBattery < 0 || rawSafetyBattery > 100);
  const safetyBattery = typeof rawSafetyBattery === 'number' && Number.isFinite(rawSafetyBattery) && rawSafetyBattery >= 0 && rawSafetyBattery <= 100
    ? rawSafetyBattery
    : null;
  const rawProfileBattery = status.profile.batteryPercent;
  const profileBatteryMalformed = rawProfileBattery !== undefined && rawProfileBattery !== null
    && (typeof rawProfileBattery !== 'number' || !Number.isFinite(rawProfileBattery) || rawProfileBattery < 0 || rawProfileBattery > 100);
  const profileBattery = !profileBatteryMalformed
    && typeof rawProfileBattery === 'number'
    && Number.isFinite(rawProfileBattery)
    && rawProfileBattery > 0
    && rawProfileBattery <= 100
    ? rawProfileBattery
    : null;
  const battery = safetyBatteryMalformed ? null : (safetyBattery ?? profileBattery);
  const rawVbus = safety?.vbusMinV;
  const vbusMalformed = rawVbus !== undefined && rawVbus !== null
    && (typeof rawVbus !== 'number' || !Number.isFinite(rawVbus) || rawVbus < 0);
  const vbus = !vbusMalformed && typeof rawVbus === 'number' && Number.isFinite(rawVbus) && rawVbus > 0
    ? rawVbus
    : null;
  const rawAlert = safety?.batteryAlert;
  const alertMalformed = rawAlert !== undefined && rawAlert !== null && typeof rawAlert !== 'string';
  const alert = typeof rawAlert === 'string' ? rawAlert.trim().toLowerCase() : '';
  const rawLockout = safety?.lowVoltageLockout;
  const lockoutMalformed = rawLockout !== undefined && rawLockout !== null && typeof rawLockout !== 'boolean';
  const lowVoltageLockout = rawLockout === true || lockoutMalformed || alert === 'critical';
  const hasPowerData = safety != null && !safetyBatteryMalformed && !vbusMalformed && !alertMalformed
    && (battery !== null || vbus !== null);
  const batteryLow = alert === 'low'
    || (battery !== null && battery < 20)
    || (vbus !== null && vbus < 44);
  const powerOk = hasPowerData && !lowVoltageLockout && !batteryLow;
  const powerLabel = !hasPowerData
    ? '电量未知'
    : lowVoltageLockout
      ? '低电锁止'
      : powerOk
        ? (vbus !== null ? `${vbus.toFixed(1)}V` : battery !== null ? `电量 ${battery}%` : '电量未知')
        : '电量偏低';
  return [
    {
      key: 'motor',
      ok: motorDisabled,
      label: !safety || !motorKnown ? '状态未知' : motorDisabled ? '电机已失能' : '需失能电机',
    },
    {
      key: 'posture',
      ok: isGrounded,
      label: !safety || !cms ? '姿态未知' : isGrounded ? '已趴地' : '需先趴下',
    },
    { key: 'power', ok: powerOk, label: powerLabel },
  ];
}

export function evaluateFreshSafetyForGatedOta(
  status: Pick<RobotLocalOtaStatus, 'profile' | 'safety'> | null,
): { ok: boolean; code: string | null; reason: string | null } {
  if (!status || !status.safety) {
    return { ok: false, code: 'safety_state_unknown', reason: '安全状态未确认' };
  }
  if (typeof status.safety !== 'object') {
    return { ok: false, code: 'safety_state_unknown', reason: '安全状态未确认' };
  }
  const safety = status.safety;
  const rawReason = typeof safety.reason === 'string' && safety.reason.trim() ? safety.reason.trim() : null;
  if (safety.lowVoltageLockout !== undefined && safety.lowVoltageLockout !== null && safety.lowVoltageLockout !== false) {
    return {
      ok: false,
      code: rawReason || 'low_voltage_lockout',
      reason: rawReason ? formatDirectOtaError(rawReason) : '低电锁止',
    };
  }
  if (safety.batteryAlert !== undefined && safety.batteryAlert !== null && typeof safety.batteryAlert !== 'string') {
    return { ok: false, code: rawReason || 'power_unsafe', reason: rawReason ? formatDirectOtaError(rawReason) : '电量未知' };
  }
  if (
    safety.batteryPercent !== undefined
    && safety.batteryPercent !== null
    && (typeof safety.batteryPercent !== 'number' || !Number.isFinite(safety.batteryPercent) || safety.batteryPercent < 0 || safety.batteryPercent > 100)
  ) {
    return { ok: false, code: rawReason || 'power_unsafe', reason: rawReason ? formatDirectOtaError(rawReason) : '电量未知' };
  }
  if (
    safety.vbusMinV !== undefined
    && safety.vbusMinV !== null
    && (typeof safety.vbusMinV !== 'number' || !Number.isFinite(safety.vbusMinV) || safety.vbusMinV < 0)
  ) {
    return { ok: false, code: rawReason || 'power_unsafe', reason: rawReason ? formatDirectOtaError(rawReason) : '电量未知' };
  }
  const checks = buildRobotSafetyChecks(status);
  const failedPower = checks.find((item) => item.key === 'power' && !item.ok);
  const failedPostureOrMotor = checks.find((item) => (item.key === 'posture' || item.key === 'motor') && !item.ok);
  if (failedPower) {
    return {
      ok: false,
      code: rawReason || 'power_unsafe',
      reason: rawReason ? formatDirectOtaError(rawReason) : failedPower.label,
    };
  }
  if (
    failedPostureOrMotor
    || safety.ready !== true
    || typeof safety.motorOutputEnabled !== 'boolean'
    || safety.motorOutputEnabled !== false
    || typeof safety.cmsState !== 'string'
  ) {
    const code = rawReason || 'cms_state_not_grounded';
    return {
      ok: false,
      code,
      reason: formatDirectOtaError(code),
    };
  }
  return { ok: true, code: null, reason: null };
}

export type SafePrepStep = 'waiting_transition' | 'sitting' | 'disabling' | 'verifying';

export interface LiveRobotControlSnapshot {
  connected: boolean;
  fsmKind?: string | null;
  motorOutputEnabled?: boolean | null;
  owner?: string | null;
  criticalMotorFault?: boolean | null;
  activeModeId?: string | null;
}

export function formatSafePrepStepLabel(step: SafePrepStep | null): string {
  switch (step) {
    case 'waiting_transition':
      return '等待姿态稳定…';
    case 'sitting':
      return '正在趴下…';
    case 'disabling':
      return '正在失能…';
    case 'verifying':
      return '确认状态…';
    default:
      return '安全待机中…';
  }
}

function isConfirmedGroundedFsm(fsmKind: string | null | undefined): boolean {
  const normalized = (fsmKind ?? '').trim().toLowerCase();
  return normalized === 'grounded' || normalized === 'zero';
}

function assertSafePrepControlReady(snap: LiveRobotControlSnapshot | null): asserts snap is LiveRobotControlSnapshot {
  if (!snap || !snap.connected) {
    throw new Error('robot_control_disconnected');
  }
  if (snap.owner === 'yunzhuo') {
    throw new Error('remote_controller_active');
  }
  if (snap.criticalMotorFault) {
    throw new Error('critical_motor_fault');
  }
}

/**
 * Safely prepares a physical robot for firmware installation:
 * never cuts motor power while standing, walking, or transitioning.
 * Waits for any in-progress transition to settle, commands `sit`, waits for
 * confirmed `grounded`/`zero` posture, and only then calls `disableMotor`.
 */
export async function runRobotSafePrepSequence(options: {
  readSnapshot: () => LiveRobotControlSnapshot | null;
  sit: () => Promise<void>;
  disableMotor: () => Promise<void>;
  onStep?: (step: SafePrepStep) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  transitionTimeoutMs?: number;
  sitTimeoutMs?: number;
  disableTimeoutMs?: number;
  pollIntervalMs?: number;
}): Promise<void> {
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? (() => Date.now());
  const pollIntervalMs = options.pollIntervalMs ?? 250;
  const transitionTimeoutMs = options.transitionTimeoutMs ?? 8_000;
  const sitTimeoutMs = options.sitTimeoutMs ?? 14_000;
  const disableTimeoutMs = options.disableTimeoutMs ?? 4_000;

  let snap = options.readSnapshot();
  assertSafePrepControlReady(snap);
  if (snap.motorOutputEnabled === false && (!snap.fsmKind || isConfirmedGroundedFsm(snap.fsmKind))) {
    options.onStep?.('verifying');
    return;
  }

  // Never disable motors mid-transition or soft-damp; wait until settling completes first.
  if (snap.fsmKind === 'transitioning' || snap.fsmKind === 'damping') {
    options.onStep?.('waiting_transition');
    const deadline = now() + transitionTimeoutMs;
    while (now() < deadline) {
      await sleep(pollIntervalMs);
      snap = options.readSnapshot();
      assertSafePrepControlReady(snap);
      if (snap.fsmKind !== 'transitioning' && snap.fsmKind !== 'damping') break;
    }
    if (snap.fsmKind === 'transitioning' || snap.fsmKind === 'damping') {
      throw new Error('cms_state_not_grounded');
    }
  }

  // If still not grounded while motors are enabled, command sit and wait for full touchdown.
  if (snap.motorOutputEnabled !== false && !isConfirmedGroundedFsm(snap.fsmKind)) {
    if (snap.activeModeId === 'recovery') {
      throw new Error('recovery_mode_active');
    }
    options.onStep?.('sitting');
    await options.sit();
    const deadline = now() + sitTimeoutMs;
    while (now() < deadline) {
      await sleep(pollIntervalMs);
      snap = options.readSnapshot();
      assertSafePrepControlReady(snap);
      if (snap.motorOutputEnabled === false && (!snap.fsmKind || isConfirmedGroundedFsm(snap.fsmKind))) {
        options.onStep?.('verifying');
        return;
      }
      if (isConfirmedGroundedFsm(snap.fsmKind)) break;
    }
    if (!isConfirmedGroundedFsm(snap.fsmKind)) {
      throw new Error('cms_state_not_grounded');
    }
  }

  // Only disable motors once grounded posture is confirmed.
  snap = options.readSnapshot();
  assertSafePrepControlReady(snap);
  if (snap.motorOutputEnabled !== false) {
    if (!isConfirmedGroundedFsm(snap.fsmKind)) {
      throw new Error('cms_state_not_grounded');
    }
    options.onStep?.('disabling');
    await options.disableMotor();
    const deadline = now() + disableTimeoutMs;
    while (now() < deadline) {
      await sleep(pollIntervalMs);
      snap = options.readSnapshot();
      assertSafePrepControlReady(snap);
      if (snap.motorOutputEnabled === false) break;
    }
    if (snap.motorOutputEnabled !== false) {
      throw new Error('motor_output_enabled');
    }
  }

  options.onStep?.('verifying');
}

const SAFETY_GATED_COMPONENTS = new Set(['brainstem', 'fw-bms', 'fw-esp32']);

export function releaseRequiresSafetyGate(
  release: Pick<CloudOtaRelease, 'artifactType' | 'component' | 'policySlot' | 'bundleItems'>,
): boolean {
  if (release.artifactType === 'brainstem_release') return true;
  if (release.artifactType === 'component_release') {
    return SAFETY_GATED_COMPONENTS.has((release.component ?? '').trim().toLowerCase());
  }
  if (release.artifactType === 'policy_package') {
    const slot = (release.policySlot ?? '').trim().toLowerCase();
    return slot !== 'recovery' && slot !== 'elbow_recovery' && slot !== 'elbow-recovery';
  }
  if (release.artifactType === 'release_bundle') {
    if (!Array.isArray(release.bundleItems) || release.bundleItems.length === 0) return true;
    return release.bundleItems.some((item) => {
      const comp = (item.component ?? '').trim().toLowerCase();
      if (SAFETY_GATED_COMPONENTS.has(comp) || item.artifactType === 'brainstem_release') return true;
      if (item.artifactType === 'policy_package' || Boolean(item.policySlot) || comp.startsWith('policy-')) {
        const slot = (item.policySlot ?? comp.replace(/^policy-/, '')).trim().toLowerCase();
        return slot !== 'recovery' && slot !== 'elbow_recovery' && slot !== 'elbow-recovery';
      }
      return false;
    });
  }
  return true;
}

export function packagesRequireSafetyGate(
  pkgs: readonly Pick<CachedFirmwarePackage, 'release'>[],
): boolean {
  return pkgs.some((pkg) => releaseRequiresSafetyGate(pkg.release));
}

export function isAlreadyAdvancingInstallError(raw: unknown): boolean {
  const text = raw instanceof Error ? raw.message : String(raw ?? '');
  return text.toLowerCase().includes('ota_install_phase_invalid');
}

export function getDirectOtaStageIndex(phase: string | null | undefined, pushing = false): number {
  if (pushing) return 0;
  switch (phase) {
    case 'scheduled':
    case 'downloading':
      return 0;
    case 'verifying':
      return 1;
    case 'waiting_safe_window':
      return 2;
    case 'installing':
    case 'rebooting':
    case 'health_checking':
    case 'rollback_pending':
    case 'rolling_back':
      return 3;
    case 'succeeded':
    case 'rolled_back':
    case 'recovery_required':
      return 4;
    default:
      return -1;
  }
}

export function formatDirectOtaPhaseLabel(phase: string | null | undefined, uploading = false): string {
  if (uploading) return '推送中';
  if (!phase) return '未知状态';
  return PHASE_LABELS[phase] ?? phase;
}

export function parseRetryAfterMs(headerValue: string | null | undefined, nowMs = Date.now()): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Number.parseFloat(trimmed);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(86_400_000, Math.max(5_000, Math.round(sec * 1000)));
    }
    return null;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - nowMs;
    if (delta > 0) {
      return Math.min(86_400_000, Math.max(5_000, Math.round(delta)));
    }
  }
  return null;
}

export async function fetchPublicStableFirmwareWithFetch(options?: {
  baseUrl?: string | null;
  model?: string | null;
  hardwareRevision?: string | null;
  releaseId?: string | null;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<PublicFirmwareLatestPayload | null> {
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const url = buildPublicFirmwareLatestUrl(options);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), options?.timeoutMs ?? 8_000)
    : null;
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    const errBody = (await response.json().catch(() => null)) as { error?: string } | null;
    const message = typeof errBody?.error === 'string' && errBody.error.trim()
      ? errBody.error.trim()
      : `检查固件失败 (${response.status})`;
    const error = new Error(message) as Error & { status?: number; retryAfterMs?: number };
    error.status = response.status;
    if (response.status === 429) {
      const retryHeader = typeof response.headers?.get === 'function' ? response.headers.get('retry-after') : null;
      const parsedRetry = parseRetryAfterMs(retryHeader);
      if (parsedRetry !== null) {
        error.retryAfterMs = parsedRetry;
      }
    }
    throw error;
  }
  const raw = await response.json();
  return parsePublicFirmwareLatestPayload(raw);
}

export type PublicFirmwareCatalogClient = Readonly<{
  fetch: (options?: {
    baseUrl?: string | null;
    model?: string | null;
    hardwareRevision?: string | null;
    releaseId?: string | null;
    timeoutMs?: number;
    force?: boolean;
    fetchImpl?: typeof fetch;
  }) => Promise<PublicFirmwareLatestPayload | null>;
  getCooldownRemainingMs: () => number;
  clear: () => void;
}>;

/**
 * Shared client-side TTL cache, in-flight deduplication, and HTTP 429 cooldown
 * for `/v1/public/firmware/latest` so App badge sync, FirmwareUpdateScreen open,
 * and batch downloads never burst-hit cloud rate limits or flicker on 429.
 */
export function createPublicFirmwareCatalogClient(config?: {
  ttlMs?: number;
  maxStaleFallbackAgeMs?: number;
  defaultRateLimitCooldownMs?: number;
  now?: () => number;
  fetcher?: typeof fetchPublicStableFirmwareWithFetch;
}): PublicFirmwareCatalogClient {
  const ttlMs = config?.ttlMs ?? 60_000;
  const maxStaleFallbackAgeMs = config?.maxStaleFallbackAgeMs ?? 5 * 60_000;
  const defaultCooldownMs = config?.defaultRateLimitCooldownMs ?? 30_000;
  const now = config?.now ?? (() => Date.now());
  const fetcher = config?.fetcher ?? fetchPublicStableFirmwareWithFetch;
  const cache = new Map<string, { payload: PublicFirmwareLatestPayload | null; storedAt: number }>();
  const inFlight = new Map<string, Promise<PublicFirmwareLatestPayload | null>>();
  let cooldownUntilMs = 0;

  const isManifestValid = (payload: PublicFirmwareLatestPayload | null, atMs: number): boolean => {
    if (!payload) return true;
    return isPublicFirmwareManifestFresh(payload, atMs);
  };

  const isFallbackUsable = (entry: { payload: PublicFirmwareLatestPayload | null; storedAt: number } | undefined, atMs: number): entry is { payload: PublicFirmwareLatestPayload | null; storedAt: number } => {
    if (!entry) return false;
    if (atMs - entry.storedAt > maxStaleFallbackAgeMs) return false;
    return isManifestValid(entry.payload, atMs);
  };

  const isRateLimitedError = (err: unknown): { limited: boolean; retryAfterMs: number } => {
    if (!err || typeof err !== 'object') return { limited: false, retryAfterMs: defaultCooldownMs };
    const status = (err as { status?: unknown }).status;
    const retryAfterMs = (err as { retryAfterMs?: unknown }).retryAfterMs;
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    const limited = status === 429 || msg.includes('(429)') || msg.includes('too many requests');
    const resolvedRetry = typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
      ? retryAfterMs
      : defaultCooldownMs;
    return { limited, retryAfterMs: resolvedRetry };
  };

  return {
    getCooldownRemainingMs() {
      return Math.max(0, cooldownUntilMs - now());
    },
    clear() {
      cache.clear();
      inFlight.clear();
      cooldownUntilMs = 0;
    },
    async fetch(options) {
      const key = buildPublicFirmwareLatestUrl({
        baseUrl: options?.baseUrl,
        model: options?.model,
        hardwareRevision: options?.hardwareRevision,
        releaseId: options?.releaseId,
      });
      const currentMs = now();
      const cached = cache.get(key);
      if (!options?.force && cached && currentMs - cached.storedAt < ttlMs && isManifestValid(cached.payload, currentMs)) {
        return cached.payload;
      }
      const existing = inFlight.get(key);
      if (existing) {
        return existing;
      }
      if (currentMs < cooldownUntilMs) {
        if (isFallbackUsable(cached, currentMs)) return cached.payload;
        const err = new Error('检查固件失败 (429)') as Error & { status?: number; retryAfterMs?: number };
        err.status = 429;
        err.retryAfterMs = cooldownUntilMs - currentMs;
        throw err;
      }
      const promise = fetcher(options)
        .then((payload) => {
          const atMs = now();
          if (payload && !isManifestValid(payload, atMs)) {
            throw new Error('manifest_expired');
          }
          cache.set(key, { payload, storedAt: atMs });
          return payload;
        })
        .catch((err) => {
          const { limited, retryAfterMs } = isRateLimitedError(err);
          if (limited) {
            const atMs = now();
            cooldownUntilMs = Math.max(cooldownUntilMs, atMs + retryAfterMs);
            if (isFallbackUsable(cached, atMs)) {
              return cached.payload;
            }
          }
          throw err;
        })
        .finally(() => {
          if (inFlight.get(key) === promise) {
            inFlight.delete(key);
          }
        });
      inFlight.set(key, promise);
      return promise;
    },
  };
}

export async function readRobotLocalOtaStatusWithFetch(
  host: string,
  options?: {
    port?: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<RobotLocalOtaStatus> {
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const origin = buildRobotOtaOrigin(host, options?.port ?? DEFAULT_ROBOT_OTA_PORT);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), options?.timeoutMs ?? 4_000)
    : null;
  try {
    const response = await fetchFn(`${origin}/v1/ota/status`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) {
      const errBody = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(errBody?.error || `robot_ota_http_${response.status}`);
    }
    let rawData: unknown;
    try {
      rawData = await response.json();
    } catch {
      throw createMalformedDirectOtaError('设备状态异常');
    }
    return parseRobotLocalOtaStatusPayload(rawData);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function startRobotLocalOtaJobWithFetch(
  host: string,
  manifest: SignedManifestEnvelope,
  idempotencyKey: string,
  options?: { port?: number; fetchImpl?: typeof fetch },
): Promise<RobotLocalOtaJob> {
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const origin = buildRobotOtaOrigin(host, options?.port ?? DEFAULT_ROBOT_OTA_PORT);
  const response = await fetchFn(`${origin}/v1/ota/jobs`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ manifest, idempotencyKey }),
  });
  const body = (await response.json().catch(() => null)) as
    | (RobotLocalOtaJob & { error?: string })
    | null;
  if (!response.ok) {
    throw new Error(body?.error || `robot_ota_start_http_${response.status}`);
  }
  return parseRobotLocalOtaJobReceipt(body, 'start');
}

export async function triggerRobotLocalOtaInstallWithFetch(
  host: string,
  jobId: string,
  options?: { port?: number; fetchImpl?: typeof fetch },
): Promise<RobotLocalOtaJob> {
  if (!isCanonicalOtaId(jobId)) {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const origin = buildRobotOtaOrigin(host, options?.port ?? DEFAULT_ROBOT_OTA_PORT);
  const response = await fetchFn(
    `${origin}/v1/ota/jobs/${encodeURIComponent(jobId)}/install?auto_verify=true`,
    {
      method: 'POST',
      headers: { Accept: 'application/json' },
    },
  );
  const body = (await response.json().catch(() => null)) as
    | (RobotLocalOtaJob & { error?: string })
    | null;
  if (!response.ok) {
    throw new Error(body?.error || `robot_ota_install_http_${response.status}`);
  }
  return parseRobotLocalOtaJobReceipt(body, 'install');
}

export async function cancelRobotLocalOtaJobWithFetch(
  host: string,
  jobId: string,
  options?: { port?: number; fetchImpl?: typeof fetch },
): Promise<RobotLocalOtaJob> {
  if (!isCanonicalOtaId(jobId)) {
    throw createMalformedDirectOtaError('ota_job_invalid');
  }
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;
  const origin = buildRobotOtaOrigin(host, options?.port ?? DEFAULT_ROBOT_OTA_PORT);
  const response = await fetchFn(
    `${origin}/v1/ota/jobs/${encodeURIComponent(jobId)}/cancel`,
    {
      method: 'POST',
      headers: { Accept: 'application/json' },
    },
  );
  const body = (await response.json().catch(() => null)) as
    | (RobotLocalOtaJob & { error?: string })
    | null;
  if (!response.ok) {
    throw new Error(body?.error || `robot_ota_cancel_http_${response.status}`);
  }
  return parseRobotLocalOtaJobReceipt(body, 'cancel');
}
