import { requireOptionalNativeModule } from 'expo-modules-core';
import { Alert, Linking, Platform } from 'react-native';
import {
  checkAndroidApkUpdate,
  formatApkSize,
  formatAppUpdateCheckError,
  formatAppUpdateDownloadError,
  formatAppUpdateStatus,
  resolveOtaBaseUrl,
  resolveOtaChannel,
  validateApkDownloadUrl,
  type AndroidApkReleaseInfo,
} from './androidApkUpdater';
import {
  INSTALLED_APP_VERSION_CODE,
  INSTALLED_APP_VERSION_NAME,
} from './appVersion';

export { formatAppUpdateCheckError, formatAppUpdateDownloadError };

type NativeAppUpdateContext = {
  packageName?: string;
  versionName?: string;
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
  internetGet?: (url: string, timeoutMs: number | null) => Promise<{ status: number; body: string }>;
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

export function getInstalledAppVersionLabel(): string {
  const nativeCtx = readNativeUpdateContext();
  const code = resolvedInstalledVersionCode();
  const nativeName = nativeCtx?.versionName?.trim();
  const fallbackName = typeof INSTALLED_APP_VERSION_NAME === 'string' ? INSTALLED_APP_VERSION_NAME.trim() : '';
  const name = nativeName || fallbackName;
  return name ? `${name} (${code})` : `${code}`;
}

function createInternetFetchImpl(timeoutMs = 12_000): typeof fetch | undefined {
  const nativeMod = getNativeApkInstaller();
  const internetGet = nativeMod?.internetGet?.bind(nativeMod);
  if (!internetGet) return undefined;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string'
      ? input
      : 'url' in input
        ? input.url
        : String(input);
    const signal = init?.signal;
    if (signal?.aborted) {
      throw new Error('internet_timeout');
    }
    const pending = internetGet(url, timeoutMs);
    const res = signal
      ? await new Promise<{ status: number; body: string }>((resolve, reject) => {
          const onAbort = () => reject(new Error('internet_timeout'));
          signal.addEventListener('abort', onAbort, { once: true });
          pending.then(
            (value) => {
              signal.removeEventListener('abort', onAbort);
              resolve(value);
            },
            (err) => {
              signal.removeEventListener('abort', onAbort);
              reject(err);
            },
          );
        })
      : await pending;
    const bodyText = typeof res?.body === 'string' ? res.body : '';
    const status = typeof res?.status === 'number' ? res.status : 0;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => bodyText,
      json: async () => JSON.parse(bodyText),
    } as unknown as Response;
  }) as typeof fetch;
}

type ActiveApkDownload = {
  cacheKey: string;
  promise: Promise<'installing' | 'permission_required' | 'browser'>;
  listeners: Set<(label: string) => void>;
  lastStatus: string | null;
};

const PENDING_APK_STORAGE_KEY = 'doso.app_update.pending_apk.v1';
const PENDING_APK_HANDOFF_TTL_MS = 5 * 60 * 1000;

export type ResumePendingApkResult = 'installing' | 'permission_required' | 'browser' | 'prompted' | null;

type PendingApkRecord = {
  info: AndroidApkReleaseInfo;
  savedAtMs: number;
  awaitingInstallConfirm?: boolean;
  onStatus?: (label: string) => void;
};

let activeApkDownload: ActiveApkDownload | null = null;
let pendingPermissionApk: PendingApkRecord | null = null;
let activeResumePromise: Promise<ResumePendingApkResult> | null = null;

function isPendingHandoffStale(savedAtMs: number | undefined): boolean {
  const now = Date.now();
  return typeof savedAtMs !== 'number'
    || !Number.isFinite(savedAtMs)
    || now - savedAtMs > PENDING_APK_HANDOFF_TTL_MS
    || savedAtMs > now + 60_000;
}

async function persistPendingApkInfo(
  info: AndroidApkReleaseInfo | null,
  options?: { savedAtMs?: number; awaitingInstallConfirm?: boolean },
): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const store = await import('expo-secure-store');
    if (!info) {
      await store.deleteItemAsync(PENDING_APK_STORAGE_KEY);
      return;
    }
    await store.setItemAsync(
      PENDING_APK_STORAGE_KEY,
      JSON.stringify({
        info,
        savedAtMs: options?.savedAtMs ?? Date.now(),
        ...(options?.awaitingInstallConfirm ? { awaitingInstallConfirm: true } : {}),
      }),
      { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY },
    );
  } catch {
    /* Optional persistence; in-memory state remains active */
  }
}

async function loadPersistedPendingApkInfo(): Promise<{
  info: AndroidApkReleaseInfo;
  savedAtMs: number;
  stale: boolean;
  awaitingInstallConfirm: boolean;
} | null> {
  if (Platform.OS === 'web') return null;
  try {
    const store = await import('expo-secure-store');
    const raw = await store.getItemAsync(PENDING_APK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      info?: AndroidApkReleaseInfo;
      savedAtMs?: number;
      awaitingInstallConfirm?: boolean;
    } | null;
    const info = parsed?.info;
    if (!info || typeof info.versionCode !== 'number' || typeof info.downloadUrl !== 'string') return null;
    if (info.versionCode <= resolvedInstalledVersionCode()) {
      await persistPendingApkInfo(null);
      return null;
    }
    const savedAtMs = typeof parsed?.savedAtMs === 'number' && Number.isFinite(parsed.savedAtMs)
      ? parsed.savedAtMs
      : 0;
    return {
      info,
      savedAtMs,
      stale: isPendingHandoffStale(parsed?.savedAtMs),
      awaitingInstallConfirm: Boolean(parsed?.awaitingInstallConfirm),
    };
  } catch {
    return null;
  }
}

export function clearPendingApkInstall(): void {
  pendingPermissionApk = null;
  void persistPendingApkInfo(null);
}

function fetchLatestAndroidApkUpdate(): Promise<AndroidApkReleaseInfo | null> {
  return checkAndroidApkUpdate({
    baseUrl: configuredOtaBaseUrl(),
    channel: configuredOtaChannel(),
    currentVersionCode: resolvedInstalledVersionCode(),
    fetchImpl: createInternetFetchImpl(12_000),
  });
}

export type PromptApkUpdateOptions = {
  refreshBeforeDownload?: boolean;
  onAvailable?: (info: AndroidApkReleaseInfo | null) => void;
  recheckUpdate?: () => Promise<AndroidApkReleaseInfo | null>;
  downloadApk?: typeof openApkDownload;
  scheduleRetry?: (fn: () => void, delayMs: number) => void;
};

function scheduleMandatoryRetryPrompt(
  fallbackInfo: AndroidApkReleaseInfo,
  onDownloadError?: (reason?: string) => void,
  onStatus?: (label: string) => void,
  onDownloadStateChange?: (downloading: boolean) => void,
  options?: PromptApkUpdateOptions,
): void {
  const schedule = options?.scheduleRetry ?? ((fn: () => void, delayMs: number) => {
    setTimeout(fn, delayMs);
  });
  const recheck = options?.recheckUpdate ?? fetchLatestAndroidApkUpdate;
  schedule(() => {
    void recheck()
      .then((refreshed) => {
        onStatus?.(formatAppUpdateStatus(refreshed).statusLabel);
        if (!refreshed || !refreshed.updateAvailable) {
          clearPendingApkInstall();
          options?.onAvailable?.(null);
          return;
        }
        options?.onAvailable?.(refreshed);
        promptApkUpdateDialog(refreshed, onDownloadError, onStatus, onDownloadStateChange, {
          ...options,
          refreshBeforeDownload: false,
        });
      })
      .catch(() => {
        promptApkUpdateDialog(fallbackInfo, onDownloadError, onStatus, onDownloadStateChange, {
          ...options,
          refreshBeforeDownload: true,
        });
      });
  }, 350);
}

export function resumePendingApkInstall(options?: {
  onStatus?: (label: string) => void;
  onDownloadError?: (reason?: string) => void;
  onAvailable?: (info: AndroidApkReleaseInfo | null) => void;
  recheckUpdate?: () => Promise<AndroidApkReleaseInfo | null>;
}): Promise<ResumePendingApkResult> {
  if (activeResumePromise) return activeResumePromise;
  const run = (async (): Promise<ResumePendingApkResult> => {
    let pending = pendingPermissionApk;
    let handoffStale = pending ? isPendingHandoffStale(pending.savedAtMs) : false;
    if (!pending) {
      const restored = await loadPersistedPendingApkInfo();
      if (restored) {
        pending = {
          info: restored.info,
          savedAtMs: restored.savedAtMs,
          awaitingInstallConfirm: restored.awaitingInstallConfirm,
        };
        handoffStale = restored.stale;
      }
    }
    if (!pending) return null;
    if (pending.info.versionCode <= resolvedInstalledVersionCode()) {
      clearPendingApkInstall();
      return null;
    }
    const isMandatory = Boolean(pending.info.forceUpdate || pending.info.mandatory);
    if (pending.awaitingInstallConfirm) {
      // Android package installer returned to the old version (user cancelled or installer aborted).
      // Revalidate before re-prompting so withdrawn mandatory updates clear cleanly.
      const recheck = options?.recheckUpdate ?? fetchLatestAndroidApkUpdate;
      try {
        const refreshed = await recheck();
        if (!refreshed || !refreshed.updateAvailable) {
          clearPendingApkInstall();
          options?.onAvailable?.(null);
          return null;
        }
        options?.onAvailable?.(refreshed);
        if (refreshed.forceUpdate || refreshed.mandatory) {
          promptApkUpdateDialog(refreshed, options?.onDownloadError, options?.onStatus, undefined, {
            refreshBeforeDownload: false,
            onAvailable: options?.onAvailable,
            recheckUpdate: options?.recheckUpdate,
          });
          return 'prompted';
        }
        clearPendingApkInstall();
        return null;
      } catch {
        if (isMandatory) {
          promptApkUpdateDialog(pending.info, options?.onDownloadError, options?.onStatus, undefined, {
            refreshBeforeDownload: true,
            onAvailable: options?.onAvailable,
            recheckUpdate: options?.recheckUpdate,
          });
          return 'prompted';
        }
        clearPendingApkInstall();
        return null;
      }
    }
    const nativeMod = getNativeApkInstaller();
    if (!nativeMod?.installCachedApk) {
      pendingPermissionApk = null;
      void persistPendingApkInfo(null);
      return null;
    }
    if (nativeMod.canRequestPackageInstalls && !nativeMod.canRequestPackageInstalls()) {
      pendingPermissionApk = null;
      pending.onStatus?.('未授权安装');
      options?.onStatus?.('未授权安装');
      if (isMandatory) {
        promptApkUpdateDialog(pending.info, options?.onDownloadError, options?.onStatus, undefined, {
          refreshBeforeDownload: true,
          onAvailable: options?.onAvailable,
          recheckUpdate: options?.recheckUpdate,
        });
        return 'prompted';
      }
      void persistPendingApkInfo(null);
      return null;
    }
    if (handoffStale) {
      // Either cold launch or in-memory return after the Unknown Sources handoff TTL:
      // revalidate with the release service before launching a cached APK that may have been withdrawn.
      const recheck = options?.recheckUpdate ?? fetchLatestAndroidApkUpdate;
      try {
        const refreshed = await recheck();
        if (!refreshed || !refreshed.updateAvailable) {
          clearPendingApkInstall();
          options?.onAvailable?.(null);
          return null;
        }
        const sameArtifact = refreshed.versionCode === pending.info.versionCode
          && refreshed.apkSha256.toLowerCase() === pending.info.apkSha256.toLowerCase();
        if (!sameArtifact) {
          // A newer/different release superseded the APK the operator originally approved.
          // Present the new version/size/changelog for confirmation instead of silently installing it.
          clearPendingApkInstall();
          options?.onAvailable?.(refreshed);
          promptApkUpdateDialog(refreshed, options?.onDownloadError, options?.onStatus, undefined, {
            refreshBeforeDownload: false,
            onAvailable: options?.onAvailable,
            recheckUpdate: options?.recheckUpdate,
          });
          return 'prompted';
        }
        pending = { ...pending, info: refreshed, savedAtMs: Date.now() };
        await persistPendingApkInfo(refreshed, { savedAtMs: pending.savedAtMs });
        options?.onAvailable?.(refreshed);
      } catch {
        if (isMandatory) {
          promptApkUpdateDialog(pending.info, options?.onDownloadError, options?.onStatus, undefined, {
            refreshBeforeDownload: true,
            onAvailable: options?.onAvailable,
            recheckUpdate: options?.recheckUpdate,
          });
          return 'prompted';
        }
        clearPendingApkInstall();
        return null;
      }
    }
    const targetMandatory = Boolean(pending.info.forceUpdate || pending.info.mandatory);
    pendingPermissionApk = null;
    try {
      const outcome = await openApkDownload(pending.info, {
        onStatus: label => {
          pending.onStatus?.(label);
          options?.onStatus?.(label);
        },
      });
      if (outcome === 'browser' && !targetMandatory) {
        clearPendingApkInstall();
      }
      return outcome;
    } catch (err) {
      const reason = formatAppUpdateDownloadError(err);
      options?.onDownloadError?.(reason);
      if (targetMandatory) {
        scheduleMandatoryRetryPrompt(pending.info, options?.onDownloadError, options?.onStatus, undefined, {
          onAvailable: options?.onAvailable,
          recheckUpdate: options?.recheckUpdate,
        });
        return 'prompted';
      }
      clearPendingApkInstall();
      return null;
    }
  })().finally(() => {
    if (activeResumePromise === run) activeResumePromise = null;
  });
  activeResumePromise = run;
  return run;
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
        // Commit pending install record BEFORE installCachedApk launches Android settings or installer,
        // so an OS process kill during the handoff still resumes/restores mandatory prompts offline.
        const isMandatory = Boolean(info.forceUpdate || info.mandatory);
        const mayPromptPermission = typeof nativeMod.canRequestPackageInstalls === 'function'
          ? !nativeMod.canRequestPackageInstalls()
          : true;
        const handoffSavedAtMs = Date.now();
        if (mayPromptPermission) {
          await persistPendingApkInfo(info, { savedAtMs: handoffSavedAtMs });
        } else if (isMandatory) {
          await persistPendingApkInfo(info, {
            savedAtMs: handoffSavedAtMs,
            awaitingInstallConfirm: true,
          });
        }
        let res: 'installing' | 'permission_required';
        try {
          res = await nativeMod.installCachedApk!(cacheKey);
        } catch (installErr) {
          if (!isMandatory) {
            void persistPendingApkInfo(null);
          }
          throw installErr;
        }
        if (res === 'permission_required') {
          pendingPermissionApk = {
            info,
            savedAtMs: handoffSavedAtMs,
            onStatus: (label: string) => {
              for (const listener of entry.listeners) {
                try { listener(label); } catch { /* Ignore UI listener error. */ }
              }
            },
          };
          if (!mayPromptPermission) {
            await persistPendingApkInfo(info, { savedAtMs: handoffSavedAtMs });
          }
        } else if (isMandatory) {
          // Retain an install-confirmation guard for mandatory updates until the upgraded
          // versionCode actually launches, so cancelling Android's package installer re-prompts.
          const confirmSavedAtMs = mayPromptPermission ? Date.now() : handoffSavedAtMs;
          pendingPermissionApk = {
            info,
            savedAtMs: confirmSavedAtMs,
            awaitingInstallConfirm: true,
          };
          if (mayPromptPermission) {
            await persistPendingApkInfo(info, {
              savedAtMs: confirmSavedAtMs,
              awaitingInstallConfirm: true,
            });
          }
        } else {
          pendingPermissionApk = null;
          void persistPendingApkInfo(null);
        }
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
  onDownloadError?: (reason?: string) => void,
  onStatus?: (label: string) => void,
  onDownloadStateChange?: (downloading: boolean) => void,
  options?: PromptApkUpdateOptions,
): void {
  const isMandatory = Boolean(info.forceUpdate || info.mandatory);
  const title = isMandatory ? `需更新 v${info.versionName}` : `发现新版本 v${info.versionName}`;
  const sizeLabel = formatApkSize(info.apkSizeBytes);
  const changelog = info.changelog.trim();
  const detailParts = [changelog, sizeLabel ? `安装包 ${sizeLabel}` : ''].filter(Boolean);
  const message = detailParts.length > 0 ? detailParts.join('\n') : undefined;

  const downloadAction = {
    text: '立即下载',
    onPress: () => {
      onDownloadStateChange?.(true);
      void (async () => {
        let targetInfo = info;
        if (options?.refreshBeforeDownload) {
          const refreshed = await (options.recheckUpdate ?? fetchLatestAndroidApkUpdate)();
          onStatus?.(formatAppUpdateStatus(refreshed).statusLabel);
          if (!refreshed || !refreshed.updateAvailable) {
            clearPendingApkInstall();
            options.onAvailable?.(null);
            return;
          }
          const sameArtifact = refreshed.versionCode === info.versionCode
            && refreshed.apkSha256.toLowerCase() === info.apkSha256.toLowerCase();
          options.onAvailable?.(refreshed);
          if (!sameArtifact) {
            // Release artifact changed while the retry dialog was shown; re-present the new version,
            // size, changelog, and optionality for explicit confirmation before downloading.
            clearPendingApkInstall();
            promptApkUpdateDialog(refreshed, onDownloadError, onStatus, onDownloadStateChange, {
              ...options,
              refreshBeforeDownload: false,
            });
            return;
          }
          targetInfo = refreshed;
        }
        await (options?.downloadApk ?? openApkDownload)(targetInfo, { onStatus });
      })()
        .catch((err) => {
          const reason = formatAppUpdateDownloadError(err);
          onDownloadError?.(reason);
          if (isMandatory) {
            scheduleMandatoryRetryPrompt(info, onDownloadError, onStatus, onDownloadStateChange, options);
          }
        })
        .finally(() => {
          onDownloadStateChange?.(false);
        });
    },
  };
  const buttons = isMandatory
    ? [downloadAction]
    : [{ text: '稍后', style: 'cancel' as const }, downloadAction];

  Alert.alert(title, message, buttons, { cancelable: !isMandatory });
}

export async function checkAndPromptAppUpdate(options?: {
  onStatus?: (label: string) => void;
  onAvailable?: (info: AndroidApkReleaseInfo | null) => void;
  onDownloadError?: (reason?: string) => void;
  onDownloadStateChange?: (downloading: boolean) => void;
  shouldPrompt?: (info: AndroidApkReleaseInfo) => boolean;
}): Promise<AndroidApkReleaseInfo | null> {
  const info = await fetchLatestAndroidApkUpdate();
  const presentation = formatAppUpdateStatus(info);
  options?.onStatus?.(presentation.statusLabel);
  if (info?.updateAvailable) {
    const allowPrompt = options?.shouldPrompt ? options.shouldPrompt(info) : true;
    options?.onAvailable?.(info);
    if (allowPrompt) {
      promptApkUpdateDialog(info, options?.onDownloadError, options?.onStatus, options?.onDownloadStateChange, {
        onAvailable: options?.onAvailable,
      });
    }
  } else {
    clearPendingApkInstall();
    options?.onAvailable?.(null);
  }
  return info;
}

