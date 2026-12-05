import { requireOptionalNativeModule } from 'expo-modules-core';
import { Alert, Linking, Platform } from 'react-native';
import {
  checkAndroidApkUpdate,
  formatApkSize,
  formatAppUpdateStatus,
  resolveOtaBaseUrl,
  resolveOtaChannel,
  validateApkDownloadUrl,
  type AndroidApkReleaseInfo,
} from './androidApkUpdater';
import { INSTALLED_APP_VERSION_CODE } from './appVersion';

type NativeAppUpdateContext = {
  packageName?: string;
  versionCode?: number;
  defaultOtaChannel?: string;
};

type NativeApkInstallerModule = {
  hasFile(cacheKey: string, expectedSize: number): Promise<boolean>;
  hasVerifiedFile?: (cacheKey: string, expectedSize: number, expectedSha256: string) => Promise<boolean>;
  downloadFile(
    url: string,
    cacheKey: string,
    expectedSize: number,
    expectedSha256: string,
  ): Promise<{ cacheKey: string; sizeBytes: number; sha256: string }>;
  installCachedApk?: (cacheKey: string) => Promise<'installing' | 'permission_required'>;
  pruneStaleApks?: (keepCacheKey: string) => Promise<number>;
  getAppUpdateContext?: () => NativeAppUpdateContext;
  canRequestPackageInstalls?: () => boolean;
  addListener?: (
    eventName: 'onTransferProgress',
    listener: (event: { key: string; kind: string; bytesTransferred: number; totalBytes: number }) => void,
  ) => { remove: () => void };
};

function getNativeApkInstaller(): NativeApkInstallerModule | null {
  if (Platform.OS !== 'android') return null;
  try {
    const mod = requireOptionalNativeModule<NativeApkInstallerModule>('DosoFirmwareCache');
    return mod?.installCachedApk ? mod : null;
  } catch {
    return null;
  }
}

function readNativeUpdateContext(): NativeAppUpdateContext | null {
  try {
    return getNativeApkInstaller()?.getAppUpdateContext?.() ?? null;
  } catch {
    return null;
  }
}

function configuredOtaBaseUrl(): string {
  return resolveOtaBaseUrl(process.env.EXPO_PUBLIC_OTA_BASE_URL);
}

function configuredOtaChannel(): string {
  const nativeCtx = readNativeUpdateContext();
  return resolveOtaChannel(
    process.env.EXPO_PUBLIC_OTA_CHANNEL,
    nativeCtx?.packageName ?? (nativeCtx?.defaultOtaChannel === 'qa' ? 'com.doso.robot.qa' : null),
  );
}

function resolvedInstalledVersionCode(): number {
  const nativeCode = readNativeUpdateContext()?.versionCode;
  return typeof nativeCode === 'number' && Number.isInteger(nativeCode) && nativeCode > 0
    ? nativeCode
    : INSTALLED_APP_VERSION_CODE;
}

type ActiveApkDownload = {
  cacheKey: string;
  promise: Promise<'installing' | 'permission_required' | 'browser'>;
  listeners: Set<(label: string) => void>;
  lastStatus: string | null;
};

let activeApkDownload: ActiveApkDownload | null = null;
let pendingPermissionApk: { info: AndroidApkReleaseInfo; onStatus?: (label: string) => void } | null = null;

export function clearPendingApkInstall(): void {
  pendingPermissionApk = null;
}

export async function resumePendingApkInstall(options?: {
  onStatus?: (label: string) => void;
  onDownloadError?: () => void;
}): Promise<'installing' | 'permission_required' | 'browser' | null> {
  const pending = pendingPermissionApk;
  if (!pending) return null;
  const nativeMod = getNativeApkInstaller();
  if (!nativeMod?.installCachedApk) {
    pendingPermissionApk = null;
    return null;
  }
  if (nativeMod.canRequestPackageInstalls && !nativeMod.canRequestPackageInstalls()) {
    pendingPermissionApk = null;
    pending.onStatus?.('未授权安装');
    return null;
  }
  pendingPermissionApk = null;
  try {
    return await openApkDownload(pending.info, {
      onStatus: label => {
        pending.onStatus?.(label);
        options?.onStatus?.(label);
      },
    });
  } catch {
    options?.onDownloadError?.();
    return null;
  }
}

export async function openApkDownload(
  info: AndroidApkReleaseInfo,
  options?: { onStatus?: (label: string) => void },
): Promise<'installing' | 'permission_required' | 'browser'> {
  const url = validateApkDownloadUrl(info.downloadUrl);
  const nativeMod = getNativeApkInstaller();
  if (nativeMod?.installCachedApk) {
    const cacheKey = `doso-app-${info.versionCode}-${info.apkSha256.slice(0, 8)}.apk`;
    if (activeApkDownload && activeApkDownload.cacheKey === cacheKey) {
      if (options?.onStatus) {
        activeApkDownload.listeners.add(options.onStatus);
        if (activeApkDownload.lastStatus) options.onStatus(activeApkDownload.lastStatus);
      }
      return activeApkDownload.promise;
    }
    const listeners = new Set<(label: string) => void>();
    if (options?.onStatus) listeners.add(options.onStatus);
    const entry: ActiveApkDownload = {
      cacheKey,
      listeners,
      lastStatus: null,
      promise: Promise.resolve('installing' as const),
    };
    const emitStatus = (label: string) => {
      entry.lastStatus = label;
      for (const listener of entry.listeners) {
        try { listener(label); } catch { /* Ignore UI listener error. */ }
      }
    };
    entry.promise = (async () => {
      try {
        const alreadyCached = nativeMod.hasVerifiedFile
          ? await nativeMod.hasVerifiedFile(cacheKey, info.apkSizeBytes, info.apkSha256).catch(() => false)
          : await nativeMod.hasFile(cacheKey, info.apkSizeBytes).catch(() => false);
        if (!alreadyCached) {
          emitStatus('下载中 0%');
          const sub = nativeMod.addListener?.('onTransferProgress', (ev) => {
            if (ev.key !== cacheKey || ev.kind !== 'download') return;
            const pct = ev.totalBytes > 0 ? Math.min(99, Math.round((ev.bytesTransferred / ev.totalBytes) * 100)) : 0;
            emitStatus(`下载中 ${pct}%`);
          });
          try {
            await nativeMod.downloadFile(url, cacheKey, info.apkSizeBytes, info.apkSha256);
          } finally {
            sub?.remove();
          }
        }
        // Clean up older cached APKs once the target APK is verified on disk.
        void nativeMod.pruneStaleApks?.(cacheKey).catch(() => 0);
        const res = await nativeMod.installCachedApk!(cacheKey);
        pendingPermissionApk = res === 'permission_required'
          ? {
              info,
              onStatus: (label: string) => {
                for (const listener of entry.listeners) {
                  try { listener(label); } catch { /* Ignore UI listener error. */ }
                }
              },
            }
          : null;
        emitStatus(res === 'permission_required' ? '请允许安装后返回' : '正在安装');
        return res;
      } finally {
        if (activeApkDownload === entry) activeApkDownload = null;
      }
    })();
    activeApkDownload = entry;
    return entry.promise;
  }
  await Linking.openURL(url);
  return 'browser';
}

export function promptApkUpdateDialog(
  info: AndroidApkReleaseInfo,
  onDownloadError?: () => void,
  onStatus?: (label: string) => void,
  onDownloadStateChange?: (downloading: boolean) => void,
): void {
  const title = info.forceUpdate ? `需更新 v${info.versionName}` : `发现新版本 v${info.versionName}`;
  const sizeLabel = formatApkSize(info.apkSizeBytes);
  const changelog = info.changelog.trim();
  const detailParts = [changelog, sizeLabel ? `安装包 ${sizeLabel}` : ''].filter(Boolean);
  const message = detailParts.length > 0 ? detailParts.join('\n') : undefined;

  const downloadAction = {
    text: '立即下载',
    onPress: () => {
      onDownloadStateChange?.(true);
      void openApkDownload(info, { onStatus })
        .catch(() => {
          onDownloadError?.();
        })
        .finally(() => {
          onDownloadStateChange?.(false);
        });
    },
  };
  const buttons = info.forceUpdate
    ? [downloadAction]
    : [{ text: '稍后', style: 'cancel' as const }, downloadAction];

  Alert.alert(title, message, buttons, { cancelable: !info.forceUpdate });
}

export async function checkAndPromptAppUpdate(options?: {
  onStatus?: (label: string) => void;
  onAvailable?: (info: AndroidApkReleaseInfo | null) => void;
  onDownloadError?: () => void;
  onDownloadStateChange?: (downloading: boolean) => void;
  shouldPrompt?: (info: AndroidApkReleaseInfo) => boolean;
}): Promise<AndroidApkReleaseInfo | null> {
  const info = await checkAndroidApkUpdate({
    baseUrl: configuredOtaBaseUrl(),
    channel: configuredOtaChannel(),
    currentVersionCode: resolvedInstalledVersionCode(),
  });
  const presentation = formatAppUpdateStatus(info);
  options?.onStatus?.(presentation.statusLabel);
  if (info?.updateAvailable) {
    const allowPrompt = options?.shouldPrompt ? options.shouldPrompt(info) : true;
    options?.onAvailable?.(info);
    if (allowPrompt) {
      promptApkUpdateDialog(info, options?.onDownloadError, options?.onStatus, options?.onDownloadStateChange);
    }
  } else {
    options?.onAvailable?.(null);
  }
  return info;
}

