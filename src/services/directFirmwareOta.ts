import { requireOptionalNativeModule } from 'expo-modules-core';
import {
  buildRobotOtaOrigin,
  cancelRobotLocalOtaJobWithFetch,
  DEFAULT_ROBOT_OTA_PORT,
  fetchPublicStableFirmwareWithFetch,
  makeArtifactCacheKey,
  makeBootstrapAgentCacheKey,
  readRobotLocalOtaStatusWithFetch,
  startRobotLocalOtaJobWithFetch,
  totalPublicDownloadBytes,
  triggerRobotLocalOtaInstallWithFetch,
  type CachedBootstrapAgent,
  type CachedFirmwareArtifact,
  type CachedFirmwarePackage,
  type PublicFirmwareLatestPayload,
  type RobotLocalOtaJob,
  type RobotLocalOtaStatus,
  type RobotServiceAction,
  type RobotServicesSnapshot,
  type RobotServiceStatus,
} from './directFirmwareOtaCore';

export * from './directFirmwareOtaCore';

type NativeTransferEvent = {
  key: string;
  kind: 'download' | 'upload' | 'bootstrap';
  bytesTransferred: number;
  totalBytes: number;
};

type NativeFirmwareCacheModule = {
  readMetadata(): Promise<string | null>;
  writeMetadata(json: string): Promise<boolean>;
  hasFile(cacheKey: string, expectedSize: number): Promise<boolean>;
  hasVerifiedFile?: (cacheKey: string, expectedSize: number, expectedSha256: string) => Promise<boolean>;
  deleteFile?: (cacheKey: string) => Promise<boolean>;
  clearCache(): Promise<boolean>;
  lanRequest?: (
    method: 'GET' | 'POST',
    url: string,
    jsonBody: string | null,
    timeoutMs: number | null,
  ) => Promise<{ status: number; body: string }>;
  internetGet?: (
    url: string,
    timeoutMs: number | null,
  ) => Promise<{ status: number; body: string }>;
  lanRequestCancellable?: (
    requestId: string,
    method: 'GET' | 'POST',
    url: string,
    jsonBody: string | null,
    timeoutMs: number | null,
  ) => Promise<{ status: number; body: string }>;
  cancelLanRequest?: (requestId: string) => Promise<boolean>;
  downloadFile(
    url: string,
    cacheKey: string,
    expectedSize: number,
    expectedSha256: string,
  ): Promise<{ cacheKey: string; sizeBytes: number; sha256: string }>;
  uploadFile(
    cacheKey: string,
    uploadUrl: string,
  ): Promise<{ status: number; body: string }>;
  bootstrapRobotOta?: (
    host: string,
    port: number,
    username: string,
    password: string,
    agentCacheKey: string,
    expectedSha256: string,
    verifyKeyPem: string,
  ) => Promise<{
    ok: boolean;
    lanDirectOta: boolean;
    deviceId: string;
    hardwareRevision: string;
    udevMapped?: boolean;
    services?: RobotServiceStatus[];
  }>;
  inspectRobotServices?: (
    host: string,
    port: number,
    username: string,
    password: string,
  ) => Promise<RobotServicesSnapshot>;
  controlRobotService?: (
    host: string,
    port: number,
    username: string,
    password: string,
    unit: string,
    action: RobotServiceAction,
  ) => Promise<RobotServicesSnapshot>;
  addListener?: (
    eventName: 'onTransferProgress',
    listener: (event: NativeTransferEvent) => void,
  ) => { remove: () => void };
};

export interface BootstrapRobotResult {
  ok: boolean;
  lanDirectOta: boolean;
  deviceId: string;
  hardwareRevision: string;
  udevMapped?: boolean;
  services?: RobotServiceStatus[];
}

export interface TransferProgress {
  transferredBytes: number;
  totalBytes: number;
  bytesPerSec?: number;
}

export function formatTransferSpeed(bytesPerSec?: number): string {
  if (!bytesPerSec || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bytesPerSec >= 1024) return `${Math.round(bytesPerSec / 1024)} KB/s`;
  return `${Math.round(bytesPerSec)} B/s`;
}

const nativeCache = requireOptionalNativeModule<NativeFirmwareCacheModule>('DosoFirmwareCache');

// In-memory fallback for web preview / environments without the Android native module.
const memoryPackages = new Map<string, CachedFirmwarePackage>();
const memoryBlobs = new Map<string, Uint8Array>();

// Serializes read-modify-write cache metadata mutations so concurrent package saves/clears never clobber each other.
let metadataWriteChain: Promise<unknown> = Promise.resolve();
function withMetadataLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = metadataWriteChain.then(fn, fn);
  metadataWriteChain = next.catch(() => undefined);
  return next;
}

type MultiPackageCacheEnvelope = {
  version: 2;
  packages: Record<string, CachedFirmwarePackage>;
};

function isValidCachedPackageShape(pkg: unknown): pkg is CachedFirmwarePackage {
  const p = pkg as CachedFirmwarePackage | null | undefined;
  return Boolean(
    p?.release?.releaseId
    && p?.manifest?.payload
    && p?.manifest?.signature
    && Array.isArray(p.artifacts)
    && p.artifacts.length > 0,
  );
}

function parseCacheMetadataRaw(raw: string): Record<string, CachedFirmwarePackage> {
  const parsed = JSON.parse(raw) as Partial<MultiPackageCacheEnvelope> & Partial<CachedFirmwarePackage>;
  if (parsed && parsed.version === 2 && parsed.packages && typeof parsed.packages === 'object') {
    const out: Record<string, CachedFirmwarePackage> = {};
    for (const [id, item] of Object.entries(parsed.packages)) {
      if (isValidCachedPackageShape(item)) {
        out[id] = item;
      }
    }
    return out;
  }
  if (isValidCachedPackageShape(parsed)) {
    return { [parsed.release.releaseId]: parsed };
  }
  return {};
}

function serializeCacheMetadata(packages: Record<string, CachedFirmwarePackage>): string {
  const envelope: MultiPackageCacheEnvelope = { version: 2, packages };
  return JSON.stringify(envelope);
}

function configuredOtaBaseUrl(): string | undefined {
  return process.env.EXPO_PUBLIC_OTA_BASE_URL?.trim() || undefined;
}

async function computeSha256HexWeb(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('当前环境不支持离线校验');
  }
  const view = bytes.buffer instanceof ArrayBuffer
    ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    : new Uint8Array(bytes).buffer;
  const digest = await subtle.digest('SHA-256', view);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function createInternetFetchImpl(timeoutMs = 8_000): typeof fetch | undefined {
  const internetGet = nativeCache?.internetGet?.bind(nativeCache);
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

export async function fetchPublicStableFirmware(options?: {
  model?: string | null;
  hardwareRevision?: string | null;
  releaseId?: string | null;
}): Promise<PublicFirmwareLatestPayload | null> {
  return await fetchPublicStableFirmwareWithFetch({
    baseUrl: configuredOtaBaseUrl(),
    model: options?.model,
    hardwareRevision: options?.hardwareRevision,
    releaseId: options?.releaseId,
    fetchImpl: createInternetFetchImpl(8_000),
  });
}

export async function loadCachedFirmwarePackages(): Promise<Record<string, CachedFirmwarePackage>> {
  if (nativeCache) {
    try {
      const raw = await nativeCache.readMetadata();
      if (!raw) return {};
      const parsedMap = parseCacheMetadataRaw(raw);
      const valid: Record<string, CachedFirmwarePackage> = {};
      for (const [releaseId, pkg] of Object.entries(parsedMap)) {
        let allArtifactsPresent = true;
        for (const item of pkg.artifacts) {
          const exists = await nativeCache.hasFile(item.cacheKey, item.artifactSizeBytes);
          if (!exists) {
            allArtifactsPresent = false;
            break;
          }
        }
        if (!allArtifactsPresent) continue;
        if (pkg.bootstrapAgent) {
          const agentExists = await nativeCache.hasFile(
            pkg.bootstrapAgent.cacheKey,
            pkg.bootstrapAgent.sizeBytes,
          );
          if (!agentExists) {
            pkg.bootstrapAgent = null;
          }
        }
        valid[releaseId] = pkg;
      }
      return valid;
    } catch {
      return {};
    }
  }
  const valid: Record<string, CachedFirmwarePackage> = {};
  for (const [releaseId, pkg] of memoryPackages.entries()) {
    const ok = pkg.artifacts.every((item) => {
      const buf = memoryBlobs.get(item.cacheKey);
      return Boolean(buf && buf.byteLength === item.artifactSizeBytes);
    });
    if (ok) valid[releaseId] = pkg;
  }
  return valid;
}

export async function loadCachedFirmwarePackage(): Promise<CachedFirmwarePackage | null> {
  const all = Object.values(await loadCachedFirmwarePackages());
  if (all.length === 0) return null;
  all.sort((a, b) => b.cachedAtMs - a.cachedAtMs);
  return all[0];
}

export async function updateCachedPackageManifest(
  releaseId: string,
  manifest: CachedFirmwarePackage['manifest'],
  manifestExpiresAtMs: number,
): Promise<CachedFirmwarePackage | null> {
  return await withMetadataLock(async () => {
    const existing = await loadCachedFirmwarePackages();
    const current = existing[releaseId];
    if (!current) return null;
    const updated: CachedFirmwarePackage = {
      ...current,
      manifest,
      manifestExpiresAtMs,
    };
    if (nativeCache) {
      existing[releaseId] = updated;
      await nativeCache.writeMetadata(serializeCacheMetadata(existing));
    } else {
      memoryPackages.set(releaseId, updated);
    }
    return updated;
  });
}

export async function clearCachedFirmwarePackage(releaseId?: string): Promise<void> {
  return await withMetadataLock(async () => {
    if (!releaseId) {
      memoryPackages.clear();
      memoryBlobs.clear();
      if (nativeCache) {
        await nativeCache.clearCache();
      }
      return;
    }
    const removedMem = memoryPackages.get(releaseId);
    memoryPackages.delete(releaseId);
    if (removedMem) {
      const remainingMemKeys = new Set<string>();
      for (const pkg of memoryPackages.values()) {
        for (const item of pkg.artifacts) remainingMemKeys.add(item.cacheKey);
        if (pkg.bootstrapAgent) remainingMemKeys.add(pkg.bootstrapAgent.cacheKey);
      }
      for (const item of removedMem.artifacts) {
        if (!remainingMemKeys.has(item.cacheKey)) {
          memoryBlobs.delete(item.cacheKey);
        }
      }
    }
    if (nativeCache) {
      const raw = await nativeCache.readMetadata().catch(() => null);
      const existing = raw ? parseCacheMetadataRaw(raw) : {};
      const removed = existing[releaseId];
      delete existing[releaseId];
      await nativeCache.writeMetadata(serializeCacheMetadata(existing));
      if (removed && nativeCache.deleteFile) {
        const stillUsedKeys = new Set<string>();
        for (const pkg of Object.values(existing)) {
          for (const item of pkg.artifacts) stillUsedKeys.add(item.cacheKey);
          if (pkg.bootstrapAgent) stillUsedKeys.add(pkg.bootstrapAgent.cacheKey);
        }
        for (const item of removed.artifacts) {
          if (!stillUsedKeys.has(item.cacheKey)) {
            await nativeCache.deleteFile(item.cacheKey).catch(() => false);
          }
        }
        if (removed.bootstrapAgent && !stillUsedKeys.has(removed.bootstrapAgent.cacheKey)) {
          await nativeCache.deleteFile(removed.bootstrapAgent.cacheKey).catch(() => false);
        }
      }
    }
  });
}

export async function downloadFirmwareToPhone(
  payload: PublicFirmwareLatestPayload,
  onProgress?: (progress: TransferProgress) => void,
): Promise<CachedFirmwarePackage> {
  const artifactOnlyBytes = payload.artifacts.reduce((sum, item) => sum + item.artifactSizeBytes, 0);

  if (nativeCache) {
    const agent = payload.bootstrapAgent ?? null;
    const agentKey = agent ? makeBootstrapAgentCacheKey(agent.sha256) : null;
    const agentAlreadyCached = Boolean(
      agent && agentKey && await (
        nativeCache.hasVerifiedFile
          ? nativeCache.hasVerifiedFile(agentKey, agent.sizeBytes, agent.sha256)
          : nativeCache.hasFile(agentKey, agent.sizeBytes)
      ).catch(() => false),
    );
    const totalBytes = artifactOnlyBytes + (agent && !agentAlreadyCached ? agent.sizeBytes : 0);
    let completedBytes = 0;

    const cachedArtifacts: CachedFirmwareArtifact[] = [];
    let cachedAgent: CachedBootstrapAgent | null = null;
    let currentKey = '';
    const startedAt = Date.now();
    let initialBytes = -1;
    const subscription = nativeCache.addListener?.('onTransferProgress', (ev) => {
      if (ev.kind === 'download' && ev.key === currentKey) {
        const transferredBytes = Math.min(totalBytes, completedBytes + ev.bytesTransferred);
        if (initialBytes < 0) initialBytes = transferredBytes;
        const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
        const bytesPerSec = Math.max(0, (transferredBytes - initialBytes) / elapsedSec);
        onProgress?.({
          transferredBytes,
          totalBytes,
          bytesPerSec,
        });
      }
    });
    try {
      for (const item of payload.artifacts) {
        const cacheKey = makeArtifactCacheKey(payload.release.releaseId, item.component);
        currentKey = cacheKey;
        const alreadyCached = nativeCache.hasVerifiedFile
          ? await nativeCache.hasVerifiedFile(cacheKey, item.artifactSizeBytes, item.artifactSha256).catch(() => false)
          : await nativeCache.hasFile(cacheKey, item.artifactSizeBytes).catch(() => false);
        if (!alreadyCached) {
          await nativeCache.downloadFile(
            item.downloadUrl,
            cacheKey,
            item.artifactSizeBytes,
            item.artifactSha256,
          );
        }
        completedBytes += item.artifactSizeBytes;
        onProgress?.({ transferredBytes: completedBytes, totalBytes });
        cachedArtifacts.push({
          cacheKey,
          ...(item.component ? { component: item.component } : {}),
          version: item.version,
          artifactSizeBytes: item.artifactSizeBytes,
          artifactSha256: item.artifactSha256,
        });
      }
      if (agent && agentKey) {
        currentKey = agentKey;
        if (!agentAlreadyCached) {
          await nativeCache.downloadFile(
            agent.downloadUrl,
            agentKey,
            agent.sizeBytes,
            agent.sha256,
          );
          completedBytes += agent.sizeBytes;
          onProgress?.({ transferredBytes: completedBytes, totalBytes });
        }
        cachedAgent = {
          ...agent,
          cacheKey: agentKey,
        };
      }
      const pkg: CachedFirmwarePackage = {
        release: payload.release,
        manifest: payload.manifest,
        manifestExpiresAtMs: payload.manifestExpiresAtMs,
        cachedAtMs: Date.now(),
        artifacts: cachedArtifacts,
        bootstrapAgent: cachedAgent,
      };
      await withMetadataLock(async () => {
        const existing = await loadCachedFirmwarePackages();
        existing[payload.release.releaseId] = pkg;
        await nativeCache.writeMetadata(serializeCacheMetadata(existing));
      });
      return pkg;
    } finally {
      subscription?.remove();
    }
  }

  // Fallback for non-native preview environments.
  const totalBytes = totalPublicDownloadBytes(payload);
  let completedBytes = 0;
  const cachedArtifacts: CachedFirmwareArtifact[] = [];
  for (const item of payload.artifacts) {
    const cacheKey = makeArtifactCacheKey(payload.release.releaseId, item.component);
    const resp = await fetch(item.downloadUrl);
    if (!resp.ok) {
      throw new Error(`下载失败 (${resp.status})`);
    }
    const bytes = new Uint8Array(await resp.arrayBuffer());
    if (bytes.byteLength !== item.artifactSizeBytes) {
      throw new Error('artifact_size_mismatch');
    }
    const sha = await computeSha256HexWeb(bytes);
    if (sha !== item.artifactSha256.toLowerCase()) {
      throw new Error('artifact_hash_mismatch');
    }
    memoryBlobs.set(cacheKey, bytes);
    completedBytes += bytes.byteLength;
    onProgress?.({ transferredBytes: completedBytes, totalBytes });
    cachedArtifacts.push({
      cacheKey,
      ...(item.component ? { component: item.component } : {}),
      version: item.version,
      artifactSizeBytes: item.artifactSizeBytes,
      artifactSha256: item.artifactSha256,
    });
  }
  const cachedAgent: CachedBootstrapAgent | null = payload.bootstrapAgent
    ? {
        ...payload.bootstrapAgent,
        cacheKey: makeBootstrapAgentCacheKey(payload.bootstrapAgent.sha256),
      }
    : null;
  const pkg: CachedFirmwarePackage = {
    release: payload.release,
    manifest: payload.manifest,
    manifestExpiresAtMs: payload.manifestExpiresAtMs,
    cachedAtMs: Date.now(),
    artifacts: cachedArtifacts,
    bootstrapAgent: cachedAgent,
  };
  memoryPackages.set(payload.release.releaseId, pkg);
  return pkg;
}

let lanOtaRequestSeq = 0;

function createLanFetchImpl(timeoutMs = 8_000): typeof fetch | undefined {
  if (!nativeCache?.lanRequest && !nativeCache?.lanRequestCancellable) return undefined;
  const lanRequestCancellable = nativeCache.lanRequestCancellable?.bind(nativeCache);
  const cancelLanRequest = nativeCache.cancelLanRequest?.bind(nativeCache);
  const lanRequest = nativeCache.lanRequest?.bind(nativeCache);
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const rawMethod = (init?.method ?? 'GET').toUpperCase();
    const method = (
      rawMethod === 'POST' || rawMethod === 'PATCH' || rawMethod === 'DELETE'
        ? rawMethod
        : 'GET'
    ) as 'GET' | 'POST';
    const bodyStr = typeof init?.body === 'string' ? init.body : null;
    const signal = init?.signal;
    if (signal?.aborted) {
      throw new Error('lan_request_cancelled');
    }
    let res: { status: number; body: string };
    if (lanRequestCancellable && cancelLanRequest && signal) {
      const reqId = `ota-${++lanOtaRequestSeq}-${Date.now().toString(36)}`;
      const onAbort = () => { void cancelLanRequest(reqId).catch(() => undefined); };
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        res = await lanRequestCancellable(reqId, method, url, bodyStr, timeoutMs);
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    } else if (lanRequest) {
      res = await lanRequest(method, url, bodyStr, timeoutMs);
    } else {
      throw new Error('lan_transport_unavailable');
    }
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

export async function readRobotLocalOtaStatus(
  host: string,
  port = DEFAULT_ROBOT_OTA_PORT,
): Promise<RobotLocalOtaStatus> {
  return await readRobotLocalOtaStatusWithFetch(host, {
    port,
    fetchImpl: createLanFetchImpl(4_000),
  });
}

export async function pushCachedFirmwareToRobot(
  host: string,
  pkg: CachedFirmwarePackage,
  options?: {
    port?: number;
    onUploadProgress?: (progress: TransferProgress) => void;
  },
): Promise<RobotLocalOtaJob> {
  const port = options?.port ?? DEFAULT_ROBOT_OTA_PORT;
  const origin = buildRobotOtaOrigin(host, port);

  // Verify every cached artifact's SHA-256 locally BEFORE scheduling a robot OTA job
  // or pushing hundreds of megabytes over Wi-Fi. If corrupted, evict both the bad file
  // and stale metadata entry so the UI cleanly prompts re-download instead of looping.
  if (nativeCache?.hasVerifiedFile) {
    for (const item of pkg.artifacts) {
      const ok = await nativeCache.hasVerifiedFile(
        item.cacheKey,
        item.artifactSizeBytes,
        item.artifactSha256,
      ).catch(() => false);
      if (!ok) {
        await clearCachedFirmwarePackage(pkg.release.releaseId).catch(() => undefined);
        await nativeCache.deleteFile?.(item.cacheKey).catch(() => false);
        throw new Error('artifact_hash_mismatch');
      }
    }
  }

  const rand = Math.random().toString(36).slice(2, 10);
  const idempotencyKey = `lan-${pkg.release.releaseId.slice(0, 24)}-${Date.now().toString(36)}-${rand}`;
  const lanFetch = createLanFetchImpl(15_000);

  const scheduled = await startRobotLocalOtaJobWithFetch(host, pkg.manifest, idempotencyKey, {
    port,
    fetchImpl: lanFetch,
  });

  const isBundle = pkg.release.artifactType === 'release_bundle';
  const totalBytes = pkg.artifacts.reduce((sum, item) => sum + item.artifactSizeBytes, 0);
  let sentBefore = 0;
  let uploadCompleted = false;

  try {
    if (nativeCache) {
      let currentKey = '';
      const startedAt = Date.now();
      const subscription = nativeCache.addListener?.('onTransferProgress', (ev) => {
        if (ev.kind === 'upload' && ev.key === currentKey) {
          const transferredBytes = Math.min(totalBytes, sentBefore + ev.bytesTransferred);
          const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
          options?.onUploadProgress?.({
            transferredBytes,
            totalBytes,
            bytesPerSec: transferredBytes / elapsedSec,
          });
        }
      });
      try {
        for (const item of pkg.artifacts) {
          currentKey = item.cacheKey;
          const uploadPath = isBundle && item.component
            ? `/v1/ota/jobs/${encodeURIComponent(scheduled.jobId)}/upload/${encodeURIComponent(item.component)}`
            : `/v1/ota/jobs/${encodeURIComponent(scheduled.jobId)}/upload`;
          const res = await nativeCache.uploadFile(item.cacheKey, `${origin}${uploadPath}`);
          if (res.status < 200 || res.status >= 300) {
            let errCode = `robot_upload_http_${res.status}`;
            try {
              const parsed = JSON.parse(res.body) as { error?: string };
              if (parsed.error) errCode = parsed.error;
            } catch {
              // Keep HTTP status error.
            }
            throw new Error(errCode);
          }
          sentBefore += item.artifactSizeBytes;
          options?.onUploadProgress?.({ transferredBytes: sentBefore, totalBytes });
        }
      } finally {
        subscription?.remove();
      }
    } else {
      for (const item of pkg.artifacts) {
        const bytes = memoryBlobs.get(item.cacheKey);
        if (!bytes) {
          throw new Error('本地固件包已失效，请重新下载');
        }
        const uploadPath = isBundle && item.component
          ? `/v1/ota/jobs/${encodeURIComponent(scheduled.jobId)}/upload/${encodeURIComponent(item.component)}`
          : `/v1/ota/jobs/${encodeURIComponent(scheduled.jobId)}/upload`;
        const bodyBuffer = bytes.buffer instanceof ArrayBuffer
          ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
          : new Uint8Array(bytes).buffer;
        const resp = await fetch(`${origin}${uploadPath}`, {
          method: 'PUT',
          headers: {
            'content-type': 'application/octet-stream',
            Accept: 'application/json',
          },
          body: bodyBuffer,
        });
        if (!resp.ok) {
          const errBody = (await resp.json().catch(() => null)) as { error?: string } | null;
          throw new Error(errBody?.error || `robot_upload_http_${resp.status}`);
        }
        sentBefore += bytes.byteLength;
        options?.onUploadProgress?.({ transferredBytes: sentBefore, totalBytes });
      }
    }
    uploadCompleted = true;

    return await triggerRobotLocalOtaInstallWithFetch(host, scheduled.jobId, {
      port,
      fetchImpl: createLanFetchImpl(30_000),
    });
  } catch (err) {
    if (!uploadCompleted) {
      await cancelRobotLocalOtaJobWithFetch(host, scheduled.jobId, {
        port,
        fetchImpl: createLanFetchImpl(6_000),
      }).catch(() => undefined);
    }
    throw err;
  }
}

export async function retryRobotLocalOtaInstall(
  host: string,
  jobId: string,
  port = DEFAULT_ROBOT_OTA_PORT,
): Promise<RobotLocalOtaJob> {
  return await triggerRobotLocalOtaInstallWithFetch(host, jobId, {
    port,
    fetchImpl: createLanFetchImpl(30_000),
  });
}

export async function cancelRobotLocalOtaJob(
  host: string,
  jobId: string,
  port = DEFAULT_ROBOT_OTA_PORT,
): Promise<RobotLocalOtaJob> {
  return await cancelRobotLocalOtaJobWithFetch(host, jobId, {
    port,
    fetchImpl: createLanFetchImpl(8_000),
  });
}

export async function bootstrapRobotOtaService(
  host: string,
  options: {
    username: string;
    password: string;
    port?: number;
    agent: CachedBootstrapAgent;
    onProgress?: (progress: TransferProgress) => void;
  },
): Promise<BootstrapRobotResult> {
  const port = options.port ?? 22;
  buildRobotOtaOrigin(host, port);
  if (!nativeCache?.bootstrapRobotOta) {
    throw new Error('bootstrap_native_unavailable');
  }
  const totalBytes = Math.max(1, options.agent.sizeBytes);
  const startedAt = Date.now();
  const subscription = nativeCache.addListener?.('onTransferProgress', (ev) => {
    if (ev.kind === 'bootstrap' && ev.key === options.agent.cacheKey) {
      const transferredBytes = Math.min(totalBytes, ev.bytesTransferred);
      const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
      options.onProgress?.({
        transferredBytes,
        totalBytes,
        bytesPerSec: transferredBytes / elapsedSec,
      });
    }
  });
  try {
    return await nativeCache.bootstrapRobotOta(
      host.trim(),
      port,
      options.username.trim(),
      options.password,
      options.agent.cacheKey,
      options.agent.sha256,
      options.agent.verifyKeyPem,
    );
  } finally {
    subscription?.remove();
  }
}

export async function inspectRobotServicesOverHotspot(
  host: string,
  options: { username: string; password: string; port?: number },
): Promise<RobotServicesSnapshot> {
  const port = options.port ?? 22;
  buildRobotOtaOrigin(host, port);
  if (!nativeCache?.inspectRobotServices) {
    throw new Error('bootstrap_native_unavailable');
  }
  return await nativeCache.inspectRobotServices(
    host.trim(),
    port,
    options.username.trim(),
    options.password,
  );
}

export async function controlRobotServiceOverHotspot(
  host: string,
  options: {
    username: string;
    password: string;
    unit: string;
    action: RobotServiceAction;
    port?: number;
  },
): Promise<RobotServicesSnapshot> {
  const port = options.port ?? 22;
  buildRobotOtaOrigin(host, port);
  if (!nativeCache?.controlRobotService) {
    throw new Error('bootstrap_native_unavailable');
  }
  return await nativeCache.controlRobotService(
    host.trim(),
    port,
    options.username.trim(),
    options.password,
    options.unit,
    options.action,
  );
}
