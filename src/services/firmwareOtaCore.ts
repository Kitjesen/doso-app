export interface CloudOtaDevice {
  id: string;
  displayName: string;
  serialNumber: string | null;
  modelCode: string | null;
  firmwareVersion: string | null;
  isSimulated: boolean;
}

export interface CloudOtaDeviceSafetySnapshot {
  motorOutputEnabled?: boolean;
  cmsState?: string;
  vbusMinV?: number;
  batteryPercent?: number;
  onlineMask?: number;
  imuFresh?: boolean;
  lowVoltageLockout?: boolean;
  batteryAlert?: 'normal' | 'low' | 'critical' | string;
}

export interface CloudOtaDeviceLocalJob {
  jobId: string;
  origin: string;
  releaseId: string;
  phase: string;
  error?: string | null;
}

export interface CloudOtaDeviceStatus {
  deviceId: string;
  reportedAtMs?: number;
  lastSeenAgeMs?: number;
  bootId?: string;
  firmwareVersion?: string;
  releaseId?: string;
  agentVersion?: string;
  canReadOnly?: boolean;
  brainstemReady?: boolean;
  strategyReady?: boolean;
  activeProfile?: string;
  slots?: Record<string, string>;
  safety?: CloudOtaDeviceSafetySnapshot | null;
  localJob?: CloudOtaDeviceLocalJob | null;
}

export interface CloudOtaBundleItem {
  component: string;
  version: string;
  artifactType?: string;
  policySlot?: string;
  artifactSizeBytes?: number;
  requires?: Record<string, string>;
}

export interface CloudOtaRelease {
  releaseId: string;
  version: string;
  sequence: number;
  channel: string;
  model: string;
  hardwareRevision: string;
  artifactSizeBytes: number;
  artifactSha256: string;
  artifactType: 'brainstem_release' | 'policy_package' | 'component_release' | 'release_bundle' | string;
  policySlot?: string;
  component?: string;
  minAppVersion?: string;
  requires?: Record<string, string>;
  bundleItems?: CloudOtaBundleItem[];
  adminOnly?: boolean;
  changelog?: string;
  publishedAtMs?: number;
  status?: 'active' | 'paused' | 'revoked';
  statusReason?: string | null;
  statusUpdatedAtMs?: number | null;
}

export interface CloudOtaJobPhaseEvent {
  phase: string;
  atMs: number;
  bytesDownloaded?: number;
  currentVersion?: string;
  message?: string;
}

export interface CloudOtaInspectResult {
  deviceId: string;
  deviceName: string;
  serialNumber: string | null;
  isAdmin: boolean;
  registeredForOta: boolean;
  status: CloudOtaDeviceStatus | null;
  releases: CloudOtaRelease[];
  activeJob?: CloudOtaJob | null;
  recentJobs?: CloudOtaJob[];
}

export interface CloudOtaJob {
  jobId: string;
  deviceId: string;
  releaseId: string;
  idempotencyKey: string;
  phase: string;
  createdAtMs?: number;
  updatedAtMs?: number;
  bytesDownloaded?: number;
  totalBytes?: number | null;
  targetVersion?: string | null;
  currentVersion?: string | null;
  message?: string | null;
  phaseHistory?: CloudOtaJobPhaseEvent[];
}

export interface FirmwareOtaTransport {
  accessToken: string;
  baseUrl: string;
  publishableKey?: string;
  fetchImpl?: typeof fetch;
}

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

const TERMINAL_PHASES = new Set([
  'succeeded',
  'failed',
  'rolled_back',
  'recovery_required',
  'cancelled',
]);

export function formatFirmwarePhase(phase: string | null | undefined): string {
  if (!phase) return '未知状态';
  return PHASE_LABELS[phase] ?? phase;
}

export function isTerminalOtaPhase(phase: string | null | undefined): boolean {
  return Boolean(phase && TERMINAL_PHASES.has(phase));
}

export function canCancelOtaPhase(phase: string | null | undefined): boolean {
  return phase === 'scheduled' || phase === 'downloading' || phase === 'waiting_safe_window';
}

export function formatFirmwareBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

export function formatFirmwareDate(timestampMs: number | null | undefined, compact = false): string {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs) || timestampMs <= 0) return '—';
  const d = new Date(timestampMs);
  if (Number.isNaN(d.getTime())) return '—';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return compact ? `${m}-${day}` : `${y}-${m}-${day}`;
}

function parsePolicySlotLabel(rawSlot: string): { isElbow: boolean; base: string } {
  const norm = rawSlot.trim().toLowerCase();
  if (norm === 'elbow') return { isElbow: true, base: 'flat' };
  if (norm.startsWith('elbow_') || norm.startsWith('elbow-')) {
    return { isElbow: true, base: norm.slice(6) };
  }
  if (norm.startsWith('x_') || norm.startsWith('x-')) {
    return { isElbow: false, base: norm.slice(2) };
  }
  return { isElbow: false, base: norm };
}

export function describeBundleItemLabel(
  item: Pick<CloudOtaBundleItem, 'component' | 'artifactType' | 'policySlot'>,
): string {
  const comp = (item.component ?? '').trim().toLowerCase();
  const rawSlot = (
    item.policySlot
    ?? (comp.startsWith('policy-') ? comp.slice('policy-'.length) : '')
  ).trim().toLowerCase();
  if (item.artifactType === 'policy_package' || Boolean(item.policySlot) || comp.startsWith('policy-')) {
    const { isElbow, base } = parsePolicySlotLabel(rawSlot);
    const prefix = isElbow ? '全肘' : '';
    if (base === 'flat') return `${prefix}平地策略`;
    if (base === 'stairs') return `${prefix}爬楼策略`;
    if (base === 'platform' || base === 'high_platform' || base === 'high-platform') return `${prefix}高台策略`;
    if (base === 'spin' || base === 'handstand' || base === 'handstand_spin' || base === 'handstand-spin' || base === 'gyro') return `${prefix}陀螺策略`;
    if (base === 'jump' || base === 'jumping' || base === 'broadjump' || base === 'broad_jump' || base === 'broad-jump') return `${prefix}跳跃策略`;
    if (base === 'runjump' || base === 'run_jump' || base === 'run-jump') return `${prefix}助跑跳策略`;
    if (base === 'backflip' || base === 'motion_jump' || base === 'motion-jump') return `${prefix}后空翻策略`;
    if (base === 'height') return `${prefix}高度策略`;
    if (base === 'recovery') return `${prefix}起身策略`;
    return isElbow ? '全肘策略' : '运动策略';
  }
  if (comp === 'brainstem' || item.artifactType === 'brainstem_release') return '主控';
  if (comp === 'voice') return '语音';
  if (comp === 'cloud-link') return '通信';
  if (comp === 'nav' || comp === 'nav2' || comp === 'lingtu') return '导航';
  return '组件';
}

export function describeReleaseTitle(release: CloudOtaRelease): string {
  if (release.artifactType === 'release_bundle') return '整机固件包';
  if (release.artifactType === 'brainstem_release') return '主控固件';
  if (release.artifactType === 'policy_package') {
    const { isElbow, base } = parsePolicySlotLabel(release.policySlot ?? '');
    const prefix = isElbow ? '全肘' : '';
    if (base === 'flat') return `${prefix}平地运动策略`;
    if (base === 'stairs') return `${prefix}爬楼越障策略`;
    if (base === 'platform' || base === 'high_platform' || base === 'high-platform') return `${prefix}高台越障策略`;
    if (base === 'spin' || base === 'handstand' || base === 'handstand_spin' || base === 'handstand-spin' || base === 'gyro') return `${prefix}陀螺运动策略`;
    if (base === 'jump' || base === 'jumping' || base === 'broadjump' || base === 'broad_jump' || base === 'broad-jump') return `${prefix}跳跃运动策略`;
    if (base === 'runjump' || base === 'run_jump' || base === 'run-jump') return `${prefix}助跑跳策略`;
    if (base === 'backflip' || base === 'motion_jump' || base === 'motion-jump') return `${prefix}后空翻策略`;
    if (base === 'height') return `${prefix}机身高度策略`;
    if (base === 'recovery') return `${prefix}自主起身策略`;
    return isElbow ? '全肘运动策略' : '运动控制策略';
  }
  if (release.artifactType === 'component_release') {
    const comp = (release.component ?? '').toLowerCase();
    if (comp === 'voice') return '语音交互固件';
    if (comp === 'brainstem') return '主控固件';
    if (comp === 'cloud-link') return '云端通信固件';
    if (comp === 'nav' || comp === 'nav2' || comp === 'lingtu') return '定位导航固件';
    if (comp === 'fw-esp32') return '外设控制板固件';
    if (comp === 'fw-bms') return '电池管理固件';
    if (comp === 'ota') return '升级服务固件';
  }
  return '系统固件';
}

export function partitionFirmwareReleases(releases: readonly CloudOtaRelease[]): {
  primaryRelease: CloudOtaRelease | null;
  userReleases: CloudOtaRelease[];
  adminHardwareReleases: CloudOtaRelease[];
} {
  const userReleases = releases
    .filter((r) => !r.adminOnly)
    .slice()
    .sort((a, b) => b.sequence - a.sequence);
  const adminHardwareReleases = releases
    .filter((r) => Boolean(r.adminOnly))
    .slice()
    .sort((a, b) => b.sequence - a.sequence);
  const bundle = userReleases.find((r) => r.artifactType === 'release_bundle');
  const primaryRelease = bundle ?? userReleases[0] ?? null;
  return { primaryRelease, userReleases, adminHardwareReleases };
}

export function isDeviceOnlineFromStatus(status: CloudOtaDeviceStatus | null): boolean {
  if (!status) return false;
  if (typeof status.lastSeenAgeMs === 'number') {
    return status.lastSeenAgeMs >= 0 && status.lastSeenAgeMs <= 90_000;
  }
  return Boolean(status.brainstemReady);
}

export async function callFirmwareOtaEndpoint<T>(
  payload: Record<string, unknown>,
  transport: FirmwareOtaTransport,
): Promise<T> {
  const baseUrl = transport.baseUrl.replace(/\/+$/, '');
  if (!baseUrl) throw new Error('未连接云服务');
  if (!transport.accessToken) throw new Error('请先登录账号');

  const fetchImpl = transport.fetchImpl ?? globalThis.fetch;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${transport.accessToken}`,
    'content-type': 'application/json',
    Accept: 'application/json',
  };
  if (transport.publishableKey) {
    headers.apikey = transport.publishableKey;
  }

  const response = await fetchImpl(`${baseUrl}/functions/v1/firmware-ota`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => null)) as
    | { error?: { message?: string; code?: string } }
    | T
    | null;
  if (!response.ok) {
    const code = data && typeof data === 'object' && 'error' in data
      ? data.error?.code
      : undefined;
    if (response.status === 401) throw new Error('登录状态已失效');
    if (response.status === 403 && code === 'firmware_admin_only') {
      throw new Error('仅管理员可升级底层固件');
    }
    if (response.status === 403) throw new Error('无权操作该设备');
    if (code === 'release_revoked') throw new Error('该版本已撤回');
    if (code === 'release_paused') throw new Error('该版本已暂停');
    if (code === 'job_already_active') throw new Error('设备正在更新');
    if (code === 'job_already_terminal') throw new Error('任务已结束');
    if (code === 'job_not_cancellable' || code === 'job_cancel_too_late') {
      throw new Error('安装中无法取消');
    }
    if (code === 'release_incompatible') throw new Error('机型不匹配');
    if (code === 'firmware_release_not_found') throw new Error('未找到该版本');
    if (code === 'firmware_ota_unavailable') throw new Error('更新服务异常');
    throw new Error('更新请求失败');
  }
  return data as T;
}
