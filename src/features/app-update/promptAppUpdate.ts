import { requireOptionalNativeModule } from 'expo-modules-core';
import { Alert, Linking, Platform } from 'react-native';
import {
  checkAndroidApkUpdate,
  DEFAULT_OTA_CHANNEL,
  formatApkSize,
  formatAppUpdateStatus,
  resolveOtaBaseUrl,
  validateApkDownloadUrl,
  type AndroidApkReleaseInfo,
} from './androidApkUpdater';
import { INSTALLED_APP_VERSION_CODE } from './appVersion';

type NativeApkInstallerModule = {
  hasFile(cacheKey: string, expectedSize: number): Promise<boolean>;
  downloadFile(
    url: string,
    cacheKey: string,
    expectedSize: number,
    expectedSha256: string,
  ): Promise<{ cacheKey: string; sizeBytes: number; sha256: string }>;
  installCachedApk?: (cacheKey: string) => Promise<'installing' | 'permission_required'>;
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

function configuredOtaBaseUrl(): string {
  return resolveOtaBaseUrl(process.env.EXPO_PUBLIC_OTA_BASE_URL);
}

function configuredOtaChannel(): string {
  return process.env.EXPO_PUBLIC_OTA_CHANNEL?.trim() || DEFAULT_OTA_CHANNEL;
}

export async function openApkDownload(
  info: AndroidApkReleaseInfo,
  options?: { onStatus?: (label: string) => void },
): Promise<'installing' | 'permission_required' | 'browser'> {
  const url = validateApkDownloadUrl(info.downloadUrl);
  const nativeMod = getNativeApkInstaller();
  if (nativeMod?.installCachedApk) {
    const cacheKey = `doso-app-${info.versionCode}-${info.apkSha256.slice(0, 8)}.apk`;
    const alreadyCached = await nativeMod.hasFile(cacheKey, info.apkSizeBytes).catch(() => false);
    if (!alreadyCached) {
      options?.onStatus?.('下载中 0%');
      const sub = nativeMod.addListener?.('onTransferProgress', (ev) => {
        if (ev.key !== cacheKey || ev.kind !== 'download') return;
        const pct = ev.totalBytes > 0 ? Math.min(99, Math.round((ev.bytesTransferred / ev.totalBytes) * 100)) : 0;
        options?.onStatus?.(`下载中 ${pct}%`);
      });
      try {
        await nativeMod.downloadFile(url, cacheKey, info.apkSizeBytes, info.apkSha256);
      } finally {
        sub?.remove();
      }
    }
    const res = await nativeMod.installCachedApk(cacheKey);
    options?.onStatus?.(res === 'permission_required' ? '请允许安装后重试' : '正在安装');
    return res;
  }
  await Linking.openURL(url);
  return 'browser';
}

export function promptApkUpdateDialog(
  info: AndroidApkReleaseInfo,
  onDownloadError?: () => void,
  onStatus?: (label: string) => void,
): void {
  const title = info.forceUpdate ? `需更新 v${info.versionName}` : `发现新版本 v${info.versionName}`;
  const sizeLabel = formatApkSize(info.apkSizeBytes);
  const changelog = info.changelog.trim();
  const detailParts = [changelog, sizeLabel ? `安装包 ${sizeLabel}` : ''].filter(Boolean);
  const message = detailParts.length > 0 ? detailParts.join('\n') : undefined;

  const downloadAction = {
    text: '立即下载',
    onPress: () => {
      void openApkDownload(info, { onStatus }).catch(() => {
        onDownloadError?.();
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
  shouldPrompt?: (info: AndroidApkReleaseInfo) => boolean;
}): Promise<AndroidApkReleaseInfo | null> {
  const info = await checkAndroidApkUpdate({
    baseUrl: configuredOtaBaseUrl(),
    channel: configuredOtaChannel(),
    currentVersionCode: INSTALLED_APP_VERSION_CODE,
  });
  const presentation = formatAppUpdateStatus(info);
  options?.onStatus?.(presentation.statusLabel);
  if (info?.updateAvailable) {
    const allowPrompt = options?.shouldPrompt ? options.shouldPrompt(info) : true;
    options?.onAvailable?.(info);
    if (allowPrompt) {
      promptApkUpdateDialog(info, options?.onDownloadError, options?.onStatus);
    }
  } else {
    options?.onAvailable?.(null);
  }
  return info;
}

