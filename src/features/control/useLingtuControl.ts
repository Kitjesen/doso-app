import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { requireOptionalNativeModule } from 'expo-modules-core';

import { isPrivateLanOrLoopbackHost } from '../../services/directFirmwareOtaCore';
import {
  cancelLingtuMapSaveOperation,
  compressLingtuPointCloud,
  createFetchTransport,
  DEFAULT_LINGTU_CLIENT_ID,
  formatLingtuControlBadge,
  formatLingtuControlCue,
  formatLingtuModeLabel,
  isAutonomousLingtuMode,
  LINGTU_MODE_LABELS,
  readLingtuControlState,
  readLingtuEstopStatus,
  readLingtuLocalizationState,
  readLingtuMapCatalogResult,
  readLingtuMapMinimap,
  readLingtuMapPointCloud,
  readLingtuMapSaveOperation,
  resetLingtuEstop,
  resolveLingtuOrigin,
  startLingtuMapSave,
  stopLingtuMode,
  switchLingtuMode,
  triggerLingtuEstop,
  type LingtuControlBadge,
  type LingtuControlState,
  type LingtuControlTransport,
  type LingtuLocalizationSnapshot,
  type LingtuMapMinimap,
  type LingtuMapPointCloud,
  type LingtuModeSnapshot,
  type LingtuRuntimeMode,
  type LingtuSavedMapSummary,
} from '../../services/lingtuControl';

type NativeLanRequestModule = {
  lanHttp?: (
    method: string,
    url: string,
    bodyText: string | null,
    rawHeaders: Record<string, string> | null,
    timeoutMs: number | null,
  ) => Promise<{ status: number; body: string }>;
  lanHttpCancellable?: (
    requestId: string,
    method: string,
    url: string,
    bodyText: string | null,
    rawHeaders: Record<string, string> | null,
    timeoutMs: number | null,
  ) => Promise<{ status: number; body: string }>;
  lanRequest?: (
    method: 'GET' | 'POST',
    url: string,
    jsonBody: string | null,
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
};

const nativeCache = requireOptionalNativeModule<NativeLanRequestModule>('DosoFirmwareCache');

const POLL_INTERVAL_MS = 2_500;
const RECONNECT_MISS_THRESHOLD = 2;
const RECONNECT_GRACE_MS = 20_000;
const RECONNECT_MAX_MISSES = 8;
let lanReqSeq = 0;

function createPlatformTransport(): LingtuControlTransport {
  const fetchTransport = createFetchTransport();
  if (!nativeCache?.lanHttp && !nativeCache?.lanRequest) return fetchTransport;
  const lanHttp = typeof nativeCache.lanHttp === 'function'
    ? nativeCache.lanHttp.bind(nativeCache)
    : null;
  const lanHttpCancellable = typeof nativeCache.lanHttpCancellable === 'function'
    ? nativeCache.lanHttpCancellable.bind(nativeCache)
    : null;
  const lanRequest = typeof nativeCache.lanRequest === 'function'
    ? nativeCache.lanRequest.bind(nativeCache)
    : null;
  const lanRequestCancellable = typeof nativeCache.lanRequestCancellable === 'function'
    ? nativeCache.lanRequestCancellable.bind(nativeCache)
    : null;
  const cancelLanRequest = typeof nativeCache.cancelLanRequest === 'function'
    ? nativeCache.cancelLanRequest.bind(nativeCache)
    : null;
  return (method, url, jsonBody, timeoutMs, options) => {
    try {
      const host = new URL(url).hostname;
      if (isPrivateLanOrLoopbackHost(host)) {
        const signal = options?.signal;
        if (signal?.aborted) {
          return Promise.reject(new Error('lan_request_cancelled'));
        }
        const headers: Record<string, string> = {
          Accept: 'application/json',
          'X-Client-Id': DEFAULT_LINGTU_CLIENT_ID,
          ...(jsonBody !== null ? { 'Content-Type': 'application/json' } : {}),
        };
        if (signal && lanHttpCancellable && cancelLanRequest) {
          const requestId = `lingtu-${Date.now()}-${++lanReqSeq}`;
          return new Promise<{ status: number; body: string }>((resolve, reject) => {
            const onAbort = () => {
              void cancelLanRequest(requestId).catch(() => undefined);
              reject(new Error('lan_request_cancelled'));
            };
            signal.addEventListener('abort', onAbort, { once: true });
            lanHttpCancellable(requestId, method, url, jsonBody, headers, timeoutMs).then(
              value => {
                signal.removeEventListener('abort', onAbort);
                resolve(value);
              },
              error => {
                signal.removeEventListener('abort', onAbort);
                reject(error);
              },
            );
          });
        }
        if (lanHttp) {
          return lanHttp(method, url, jsonBody, headers, timeoutMs);
        }
        if (method === 'GET' || method === 'POST') {
          if (signal && lanRequestCancellable && cancelLanRequest) {
            const requestId = `lingtu-${Date.now()}-${++lanReqSeq}`;
            return new Promise<{ status: number; body: string }>((resolve, reject) => {
              const onAbort = () => {
                void cancelLanRequest(requestId).catch(() => undefined);
                reject(new Error('lan_request_cancelled'));
              };
              signal.addEventListener('abort', onAbort, { once: true });
              lanRequestCancellable(requestId, method, url, jsonBody, timeoutMs).then(
                value => {
                  signal.removeEventListener('abort', onAbort);
                  resolve(value);
                },
                error => {
                  signal.removeEventListener('abort', onAbort);
                  reject(error);
                },
              );
            });
          }
          if (lanRequest) {
            return lanRequest(method, url, jsonBody, timeoutMs);
          }
        }
      }
    } catch {
      // Fall through to standard fetch.
    }
    return fetchTransport(method, url, jsonBody, timeoutMs, options);
  };
}

export type UseLingtuControlOptions = Readonly<{
  appActive: boolean;
  connected: boolean;
  endpoint?: string | null;
  host?: string | null;
  transport?: LingtuControlTransport;
  onNotice?: (message: string) => void;
}>;

export type LingtuMapSaveUiState = Readonly<{
  phase: 'idle' | 'saving' | 'saved' | 'failed' | 'unknown';
  operationId: string | null;
  mapName: string | null;
  stageLabel: string | null;
  progress: number | null;
  error: string | null;
}>;

export type LingtuEstopOutcome = 'confirmed' | 'unconfirmed' | 'skipped';

const IDLE_MAP_SAVE: LingtuMapSaveUiState = {
  phase: 'idle',
  operationId: null,
  mapName: null,
  stageLabel: null,
  progress: null,
  error: null,
};

export type LingtuControlController = Readonly<{
  available: boolean;
  reconnecting: boolean;
  origin: string | null;
  state: LingtuModeSnapshot | null;
  controlState: LingtuControlState | null;
  controlBadge: LingtuControlBadge | null;
  controlCue: LingtuControlBadge | null;
  localization: LingtuLocalizationSnapshot | null;
  mapSave: LingtuMapSaveUiState;
  estopActive?: boolean;
  estopUnconfirmed?: boolean;
  canResetEstop?: boolean;
  modeLabel: string;
  modeTone: 'normal' | 'active' | 'estop';
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  busy: boolean;
  maps: readonly string[];
  mapCatalog?: readonly LingtuSavedMapSummary[];
  mapsLoading: boolean;
  mapsError?: string | null;
  pickingMap: boolean;
  setPickingMap: (picking: boolean) => void;
  refreshMaps: () => Promise<readonly string[]>;
  loadMapMinimap?: (name: string, contentEpoch?: number | null) => Promise<LingtuMapMinimap | null>;
  loadMapPointCloud?: (name: string, contentEpoch?: number | null) => Promise<LingtuMapPointCloud | null>;
  switchMode: (mode: LingtuRuntimeMode, mapName?: string | null) => Promise<boolean | void>;
  toggleAvoid: () => Promise<void>;
  stopMode: () => Promise<boolean | void>;
  saveMap: (name?: string) => Promise<boolean>;
  cancelMapSave: () => Promise<void>;
  clearMapSave: () => void;
  onEstop: () => Promise<LingtuEstopOutcome> | void;
  resetEstop: () => Promise<void>;
  onManualTakeover: () => Promise<boolean> | void;
}>;

type TrackedSaveRecord = {
  runSeq: number;
  operationId: string | null;
  mapName: string | null;
  baselineKnown: boolean;
  existedBefore: boolean;
  baselineEpoch: number | null;
  startedAtMs: number;
};

export function useLingtuControl(options: UseLingtuControlOptions): LingtuControlController {
  const { appActive, connected, endpoint, host, onNotice } = options;
  const origin = useMemo(
    () => resolveLingtuOrigin({ endpoint, host }),
    [endpoint, host],
  );
  const transport = useMemo(
    () => options.transport ?? createPlatformTransport(),
    [options.transport],
  );

  const [state, setState] = useState<LingtuModeSnapshot | null>(null);
  const [localization, setLocalization] = useState<LingtuLocalizationSnapshot | null>(null);
  const [mapSave, setMapSave] = useState<LingtuMapSaveUiState>(IDLE_MAP_SAVE);
  const [safetyEstopActive, setSafetyEstopActive] = useState(false);
  const [estopUnconfirmed, setEstopUnconfirmed] = useState(false);
  const [estopInFlight, setEstopInFlight] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [maps, setMaps] = useState<readonly string[]>([]);
  const [mapCatalog, setMapCatalog] = useState<readonly LingtuSavedMapSummary[]>([]);
  const [mapsLoading, setMapsLoading] = useState(false);
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [pickingMap, setPickingMap] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);

  const mountedRef = useRef(true);
  const minimapCacheRef = useRef<Map<string, LingtuMapMinimap>>(new Map());
  const pointCloudCacheRef = useRef<Map<string, LingtuMapPointCloud>>(new Map());
  const inFlightMinimapRef = useRef<Map<string, Promise<LingtuMapMinimap | null>>>(new Map());
  const inFlightPointCloudRef = useRef<Map<string, Promise<LingtuMapPointCloud | null>>>(new Map());
  const trackedSavesByOriginRef = useRef<Map<string, TrackedSaveRecord>>(new Map());
  const stateRef = useRef<LingtuModeSnapshot | null>(null);
  const mapSaveRef = useRef<LingtuMapSaveUiState>(IDLE_MAP_SAVE);
  const mapCatalogRef = useRef<readonly LingtuSavedMapSummary[]>([]);
  const mapCatalogLoadedRef = useRef(false);
  const everAvailableOriginRef = useRef<string | null>(null);
  const unreachableCountRef = useRef(0);
  const pollMissesRef = useRef(0);
  const pollOutageStartedAtRef = useRef<number | null>(null);
  const disconnectGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const originRef = useRef<string | null>(origin);
  const prevOriginRef = useRef<string | null>(origin);
  const connectedRef = useRef<boolean>(connected);
  const appActiveRef = useRef<boolean>(appActive);
  const sessionEpochRef = useRef<number>(0);
  const pollSeqRef = useRef<number>(0);
  const safetyOpSeqRef = useRef<number>(0);
  const estopInFlightCountRef = useRef<number>(0);
  const estopUnconfirmedRef = useRef<boolean>(false);
  const pollAbortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const takeoverPromiseRef = useRef<Promise<boolean> | null>(null);
  const saveRunSeqRef = useRef(0);
  const cancelledSaveRunsRef = useRef<Set<number>>(new Set());
  const onNoticeRef = useRef(onNotice);

  stateRef.current = state;
  estopUnconfirmedRef.current = estopUnconfirmed;
  mapSaveRef.current = mapSave;
  mapCatalogRef.current = mapCatalog;
  originRef.current = origin;
  connectedRef.current = connected;
  appActiveRef.current = appActive;
  onNoticeRef.current = onNotice;

  const deleteTrackedSaveIfRun = useCallback((targetOrigin: string, runSeq: number) => {
    const existing = trackedSavesByOriginRef.current.get(targetOrigin);
    if (existing && existing.runSeq === runSeq) {
      trackedSavesByOriginRef.current.delete(targetOrigin);
    }
  }, []);

  const isSessionCurrent = useCallback((expectedOrigin: string, expectedEpoch: number) => (
    mountedRef.current
    && originRef.current === expectedOrigin
    && sessionEpochRef.current === expectedEpoch
    && connectedRef.current
    && appActiveRef.current
  ), []);

  const clearDisconnectGraceTimer = useCallback(() => {
    if (disconnectGraceTimerRef.current !== null) {
      clearTimeout(disconnectGraceTimerRef.current);
      disconnectGraceTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionEpochRef.current += 1;
      pollSeqRef.current += 1;
      safetyOpSeqRef.current += 1;
      clearDisconnectGraceTimer();
      pollAbortRef.current?.abort();
      pollAbortRef.current = null;
    };
  }, [clearDisconnectGraceTimer]);

  const refreshState = useCallback(async (): Promise<LingtuModeSnapshot | null> => {
    const currentOrigin = originRef.current;
    const expectedEpoch = sessionEpochRef.current;
    if (!currentOrigin || !connectedRef.current || !appActiveRef.current) return null;
    const pollSeq = ++pollSeqRef.current;
    const pollSafetySeq = safetyOpSeqRef.current;
    pollAbortRef.current?.abort();
    const abortController = new AbortController();
    pollAbortRef.current = abortController;
    let observedSafetyEstop: boolean | null = null;
    const [next, nextLoc] = await Promise.all([
      readLingtuControlState(currentOrigin, transport, {
        signal: abortController.signal,
        onEstopStatus: active => { observedSafetyEstop = active; },
      }),
      readLingtuLocalizationState(currentOrigin, transport, { signal: abortController.signal }),
    ]);
    if (pollAbortRef.current === abortController) {
      pollAbortRef.current = null;
    }
    if (!isSessionCurrent(currentOrigin, expectedEpoch) || pollSeq !== pollSeqRef.current) return null;
    const safetyFresh = safetyOpSeqRef.current === pollSafetySeq;
    if (next) {
      everAvailableOriginRef.current = currentOrigin;
      unreachableCountRef.current = 0;
      pollMissesRef.current = 0;
      pollOutageStartedAtRef.current = null;
      setReconnecting(false);
      setState(prev => {
        const merged = safetyFresh || !prev
          ? next
          : { ...next, estopActive: prev.estopActive, estopStateKnown: prev.estopStateKnown };
        return prev && JSON.stringify(prev) === JSON.stringify(merged) ? prev : merged;
      });
      setLocalization(prev => (prev && nextLoc && JSON.stringify(prev) === JSON.stringify(nextLoc) ? prev : nextLoc));
      if (safetyFresh) {
        if (next.estopStateKnown !== false) {
          setSafetyEstopActive(next.estopActive);
        }
        if (next.estopActive) {
          setEstopUnconfirmed(false);
        }
      }
      return next;
    }
    // Even when /api/v1/mode is unavailable, apply confirmed safety-endpoint readback so
    // an active E-STOP banner and its reset control stay visible after link interruptions.
    // Never clear a failed/unconfirmed E-STOP attempt on a negative (false) readback or on a
    // poll started before a newer safety operation (onEstop / resetEstop).
    if (observedSafetyEstop !== null && safetyFresh) {
      everAvailableOriginRef.current = currentOrigin;
      unreachableCountRef.current = 0;
      setSafetyEstopActive(observedSafetyEstop);
      setState(prev => (prev ? { ...prev, estopActive: observedSafetyEstop!, estopStateKnown: true } : prev));
      if (observedSafetyEstop === true) {
        setEstopUnconfirmed(false);
      }
    }
    if (everAvailableOriginRef.current !== currentOrigin) {
      unreachableCountRef.current += 1;
    }
    pollMissesRef.current += 1;
    const hadLiveState = everAvailableOriginRef.current === currentOrigin && stateRef.current !== null;
    if (!hadLiveState) {
      pollOutageStartedAtRef.current = null;
      setReconnecting(false);
      setState(null);
      setLocalization(null);
      setPanelOpen(false);
      setPickingMap(false);
      return null;
    }
    const nowMs = Date.now();
    pollOutageStartedAtRef.current ??= nowMs;
    const outageElapsedMs = nowMs - pollOutageStartedAtRef.current;
    // Distinguish brief Wi-Fi/link blips (reconnecting grace window) from sustained outage
    // so 3D map views and unsaved route/no-go drafts are never forcefully unmounted on a 5s drop.
    if (outageElapsedMs >= RECONNECT_GRACE_MS || pollMissesRef.current >= RECONNECT_MAX_MISSES) {
      pollOutageStartedAtRef.current = null;
      setReconnecting(false);
      setState(null);
      setLocalization(null);
      setPanelOpen(false);
      setPickingMap(false);
    } else if (pollMissesRef.current >= RECONNECT_MISS_THRESHOLD) {
      setReconnecting(true);
    }
    return null;
  }, [isSessionCurrent, transport]);

  useEffect(() => {
    sessionEpochRef.current += 1;
    pollSeqRef.current += 1;
    safetyOpSeqRef.current += 1;
    clearDisconnectGraceTimer();
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    const originChanged = prevOriginRef.current !== origin;
    prevOriginRef.current = origin;
    const clearLiveSession = (resetOriginHistory: boolean) => {
      pollOutageStartedAtRef.current = null;
      setReconnecting(false);
      setState(null);
      setLocalization(null);
      if (resetOriginHistory) {
        // Only clear E-STOP state when switching to a different robot or clearing origin;
        // preserve same-origin safety indication across brief control link interruptions.
        setSafetyEstopActive(false);
        setEstopUnconfirmed(false);
      }
      setPanelOpen(false);
      setPickingMap(false);
      setMaps([]);
      setMapCatalog([]);
      setMapsError(null);
      mapCatalogLoadedRef.current = false;
      if (resetOriginHistory) {
        // Keep LingTu presence history across brief same-origin disconnects so an active safety
        // service can never be reclassified as absent on a transient drop.
        everAvailableOriginRef.current = null;
      }
      unreachableCountRef.current = 0;
      pollMissesRef.current = 0;
      minimapCacheRef.current.clear();
      pointCloudCacheRef.current.clear();
      inFlightMinimapRef.current.clear();
      inFlightPointCloudRef.current.clear();
    };
    if (!origin || originChanged) {
      clearLiveSession(true);
      const nextTracked = origin ? trackedSavesByOriginRef.current.get(origin) : undefined;
      setMapSave(nextTracked ? {
        phase: 'saving',
        operationId: nextTracked.operationId,
        mapName: nextTracked.mapName,
        stageLabel: nextTracked.operationId ? '保存中' : '已提交',
        progress: null,
        error: null,
      } : IDLE_MAP_SAVE);
      if (!origin || !connected) {
        return;
      }
    } else if (!connected) {
      const canGracefullyReconnect = appActive
        && everAvailableOriginRef.current === origin
        && stateRef.current !== null;
      if (canGracefullyReconnect) {
        const nowMs = Date.now();
        pollOutageStartedAtRef.current ??= nowMs;
        const remainingGraceMs = Math.max(0, RECONNECT_GRACE_MS - (nowMs - pollOutageStartedAtRef.current));
        if (remainingGraceMs > 0) {
          const graceOrigin = origin;
          setReconnecting(true);
          disconnectGraceTimerRef.current = setTimeout(() => {
            disconnectGraceTimerRef.current = null;
            if (!mountedRef.current || originRef.current !== graceOrigin || connectedRef.current) return;
            clearLiveSession(false);
          }, remainingGraceMs);
          return () => {
            clearDisconnectGraceTimer();
          };
        }
      }
      clearLiveSession(false);
      return;
    }
    if (!appActive) return;

    // Restore any tracked map-save task for this robot origin on reconnect/foreground resume.
    const tracked = trackedSavesByOriginRef.current.get(origin);
    if (tracked && mapSaveRef.current.phase !== 'saving') {
      setMapSave({
        phase: 'saving',
        operationId: tracked.operationId,
        mapName: tracked.mapName,
        stageLabel: tracked.operationId ? '保存中' : '已提交',
        progress: null,
        error: null,
      });
    } else if (!tracked && mapSaveRef.current.phase === 'saving') {
      setMapSave(IDLE_MAP_SAVE);
    }

    void refreshState();
    const timer = setInterval(() => {
      void refreshState();
    }, POLL_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      clearDisconnectGraceTimer();
      sessionEpochRef.current += 1;
      pollSeqRef.current += 1;
      pollAbortRef.current?.abort();
      pollAbortRef.current = null;
    };
  }, [appActive, clearDisconnectGraceTimer, connected, origin, refreshState]);

  const refreshMaps = useCallback(async (): Promise<readonly string[]> => {
    const currentOrigin = originRef.current;
    const expectedEpoch = sessionEpochRef.current;
    if (!currentOrigin || !connectedRef.current || !appActiveRef.current) return [];
    setMapsLoading(true);
    setMapsError(null);
    try {
      const res = await readLingtuMapCatalogResult(currentOrigin, transport);
      if (!res.ok) {
        if (isSessionCurrent(currentOrigin, expectedEpoch)) {
          setMapsError('读取地图失败');
        }
        return mapCatalogRef.current.filter(item => item.canActivate).map(item => item.name);
      }
      const catalog = res.items;
      const activatableNames = catalog.filter(item => item.canActivate).map(item => item.name);
      if (isSessionCurrent(currentOrigin, expectedEpoch)) {
        mapCatalogLoadedRef.current = true;
        setMapsError(null);
        setMapCatalog(catalog);
        setMaps(activatableNames);
      }
      return activatableNames;
    } finally {
      if (mountedRef.current) setMapsLoading(false);
    }
  }, [isSessionCurrent, transport]);

  const loadMapMinimap = useCallback(async (
    name: string,
    contentEpoch?: number | null,
  ): Promise<LingtuMapMinimap | null> => {
    const currentOrigin = originRef.current;
    const expectedEpoch = sessionEpochRef.current;
    const cleanName = name.trim();
    if (!currentOrigin || !cleanName || !connectedRef.current || !appActiveRef.current) return null;
    const cacheKey = `${currentOrigin}|${cleanName}|${contentEpoch ?? ''}`;
    const cached = minimapCacheRef.current.get(cacheKey);
    if (cached) return cached;
    const pending = inFlightMinimapRef.current.get(cacheKey);
    if (pending) return pending;
    const promise = readLingtuMapMinimap(
      currentOrigin,
      cleanName,
      { contentEpoch, maxDim: 480 },
      transport,
    ).then(result => {
      if (result && isSessionCurrent(currentOrigin, expectedEpoch)) {
        if (minimapCacheRef.current.size >= 12) {
          const oldestKey = minimapCacheRef.current.keys().next().value;
          if (oldestKey) minimapCacheRef.current.delete(oldestKey);
        }
        minimapCacheRef.current.set(cacheKey, result);
      }
      return result;
    }).finally(() => {
      if (inFlightMinimapRef.current.get(cacheKey) === promise) {
        inFlightMinimapRef.current.delete(cacheKey);
      }
    });
    inFlightMinimapRef.current.set(cacheKey, promise);
    return promise;
  }, [isSessionCurrent, transport]);

  const loadMapPointCloud = useCallback(async (
    name: string,
    contentEpoch?: number | null,
  ): Promise<LingtuMapPointCloud | null> => {
    const currentOrigin = originRef.current;
    const expectedEpoch = sessionEpochRef.current;
    const cleanName = name.trim();
    if (!currentOrigin || !cleanName || !connectedRef.current || !appActiveRef.current) return null;
    const cacheKey = `${currentOrigin}|${cleanName}|${contentEpoch ?? ''}`;
    const cached = pointCloudCacheRef.current.get(cacheKey);
    if (cached) return cached;
    const pending = inFlightPointCloudRef.current.get(cacheKey);
    if (pending) return pending;
    const promise = readLingtuMapPointCloud(
      currentOrigin,
      cleanName,
      { contentEpoch, maxPoints: 8_500 },
      transport,
    ).then(raw => {
      const result = raw ? compressLingtuPointCloud(raw, 8_500) : null;
      if (result && isSessionCurrent(currentOrigin, expectedEpoch)) {
        if (pointCloudCacheRef.current.size >= 12) {
          const oldestKey = pointCloudCacheRef.current.keys().next().value;
          if (oldestKey) pointCloudCacheRef.current.delete(oldestKey);
        }
        pointCloudCacheRef.current.set(cacheKey, result);
      }
      return result;
    }).finally(() => {
      if (inFlightPointCloudRef.current.get(cacheKey) === promise) {
        inFlightPointCloudRef.current.delete(cacheKey);
      }
    });
    inFlightPointCloudRef.current.set(cacheKey, promise);
    return promise;
  }, [isSessionCurrent, transport]);

  const switchMode = useCallback(async (mode: LingtuRuntimeMode, mapName?: string | null): Promise<boolean> => {
    const currentOrigin = originRef.current;
    const expectedEpoch = sessionEpochRef.current;
    if (!currentOrigin || !connectedRef.current || !appActiveRef.current || busyRef.current || estopInFlightCountRef.current > 0) return false;
    if (mode === 'nav' && stateRef.current && !stateRef.current.availableModes.includes('nav')) return false;

    const targetMap = mapName ?? (mode === 'nav' ? stateRef.current?.activeMap : null);
    if (mode === 'nav' && !targetMap) {
      setPickingMap(true);
      const list = await refreshMaps();
      if (isSessionCurrent(currentOrigin, expectedEpoch) && estopInFlightCountRef.current === 0 && list.length === 0) {
        onNoticeRef.current?.('暂无地图');
      }
      return false;
    }

    if (!currentOrigin || !connectedRef.current || !appActiveRef.current || busyRef.current || estopInFlightCountRef.current > 0) return false;
    const mySafetySeq = safetyOpSeqRef.current;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await switchLingtuMode(
        currentOrigin,
        mode,
        {
          mapName: targetMap ?? undefined,
          ...(mode === 'teleop' ? { teleopAvoid: false } : mode === 'teleop_avoid' ? { teleopAvoid: true } : {}),
        },
        transport,
      );
      if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
      const timedOutOnSwitch = !res.ok && res.message === '请求超时';
      if (!res.ok && !timedOutOnSwitch) {
        onNoticeRef.current?.(res.message);
        return false;
      }
      const matchesTarget = (snap: LingtuModeSnapshot | null): boolean => Boolean(
        snap
        && !snap.switching
        && snap.mode === mode
        && (mode !== 'nav' || !targetMap || snap.activeMap === targetMap),
      );
      let confirmed = res.ok ? matchesTarget(res.state) : false;
      if (res.ok && res.state) {
        pollSeqRef.current += 1;
        setState(res.state);
      }
      if (!confirmed) {
        for (let attempt = 0; attempt < 12; attempt += 1) {
          const polled = await readLingtuControlState(currentOrigin, transport);
          if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
          if (polled) {
            pollSeqRef.current += 1;
            setState(polled);
          }
          if (matchesTarget(polled)) {
            confirmed = true;
            break;
          }
          if (attempt < 11) {
            await new Promise(resolve => setTimeout(resolve, 400));
            if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
          }
        }
      }
      if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
      if (!confirmed) {
        onNoticeRef.current?.(timedOutOnSwitch ? '请求超时' : '切换未确认');
        return false;
      }
      setPickingMap(false);
      onNoticeRef.current?.(`已切至${LINGTU_MODE_LABELS[mode]}`);
      void refreshState();
      return true;
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [isSessionCurrent, refreshMaps, refreshState, transport]);

  const toggleAvoid = useCallback(async () => {
    const next: LingtuRuntimeMode = stateRef.current?.mode === 'teleop_avoid'
      ? 'teleop'
      : 'teleop_avoid';
    await switchMode(next);
  }, [switchMode]);

  const ensurePlainTeleopAfterStop = useCallback(async (
    currentOrigin: string,
    expectedEpoch: number,
    expectedSafetySeq: number,
    stoppedState: LingtuModeSnapshot | null,
    reason: string,
  ): Promise<LingtuModeSnapshot | null> => {
    if (safetyOpSeqRef.current !== expectedSafetySeq || estopInFlightCountRef.current > 0) return null;
    let candidate = stoppedState;
    // Closing obstacle avoidance requires confirmed control ownership and known E-STOP state.
    // Minimal stop responses omit controlState/estopStateKnown, so read full state first.
    if (
      candidate
      && candidate.mode === 'teleop_avoid'
      && (candidate.controlState === null || candidate.estopStateKnown !== true)
    ) {
      const fresh = await readLingtuControlState(currentOrigin, transport).catch(() => null);
      if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== expectedSafetySeq || estopInFlightCountRef.current > 0) return null;
      if (fresh) {
        candidate = fresh;
        pollSeqRef.current += 1;
        setState(fresh);
        if (fresh.estopStateKnown !== false) {
          setSafetyEstopActive(fresh.estopActive);
        }
      }
    }
    if (safetyOpSeqRef.current !== expectedSafetySeq || estopInFlightCountRef.current > 0) return null;
    if (
      !candidate
      || candidate.mode !== 'teleop_avoid'
      || candidate.estopStateKnown !== true
      || candidate.estopActive
      || !candidate.controlState
      || !candidate.availableModes.includes('teleop')
      || candidate.controlState.owner === 'yunzhuo_avoid'
      || candidate.controlState.owner === 'yunzhuo_direct'
    ) {
      return candidate;
    }
    const res = await switchLingtuMode(
      currentOrigin,
      'teleop',
      { teleopAvoid: false, reason },
      transport,
    ).catch(() => null);
    if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== expectedSafetySeq || estopInFlightCountRef.current > 0) return null;
    if (!res?.ok) {
      return null;
    }
    const isConfirmedPlainTeleop = (snap: LingtuModeSnapshot | null): boolean => Boolean(
      snap && !snap.switching && snap.mode === 'teleop',
    );
    if (res.state) {
      pollSeqRef.current += 1;
      setState(res.state);
      if (res.state.estopStateKnown !== false) {
        setSafetyEstopActive(res.state.estopActive);
      }
      if (isConfirmedPlainTeleop(res.state)) {
        return res.state;
      }
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const polled = await readLingtuControlState(currentOrigin, transport).catch(() => null);
      if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== expectedSafetySeq || estopInFlightCountRef.current > 0) return null;
      if (polled) {
        pollSeqRef.current += 1;
        setState(polled);
        if (polled.estopStateKnown !== false) {
          setSafetyEstopActive(polled.estopActive);
        }
        if (isConfirmedPlainTeleop(polled)) {
          return polled;
        }
      }
      if (attempt < 2) {
        await new Promise(resolve => setTimeout(resolve, 250));
        if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== expectedSafetySeq || estopInFlightCountRef.current > 0) return null;
      }
    }
    return null;
  }, [isSessionCurrent, transport]);

  const stopMode = useCallback(async (): Promise<boolean> => {
    const currentOrigin = originRef.current;
    const expectedEpoch = sessionEpochRef.current;
    if (!currentOrigin || !connectedRef.current || !appActiveRef.current || busyRef.current || estopInFlightCountRef.current > 0) return false;
    const mySafetySeq = safetyOpSeqRef.current;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await stopLingtuMode(currentOrigin, 'operator_stop', transport);
      if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
      if (!res.ok) {
        onNoticeRef.current?.(res.message);
        return false;
      }
      const isStopped = (snap: LingtuModeSnapshot | null): boolean => Boolean(
        snap && !snap.switching && !isAutonomousLingtuMode(snap.mode),
      );
      let stoppedState = res.state;
      let confirmed = isStopped(stoppedState);
      if (stoppedState) {
        pollSeqRef.current += 1;
        setState(stoppedState);
      }
      if (!confirmed) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const polled = await readLingtuControlState(currentOrigin, transport);
          if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
          if (polled) {
            stoppedState = polled;
            pollSeqRef.current += 1;
            setState(polled);
          }
          if (isStopped(polled)) {
            confirmed = true;
            break;
          }
          if (attempt < 2) {
            await new Promise(resolve => setTimeout(resolve, 300));
            if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
          }
        }
      }
      if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
      if (!confirmed) {
        onNoticeRef.current?.('结束未确认');
        return false;
      }
      const finalState = await ensurePlainTeleopAfterStop(currentOrigin, expectedEpoch, mySafetySeq, stoppedState, 'operator_stop');
      if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
      if (!isStopped(finalState)) {
        onNoticeRef.current?.('结束未确认');
        return false;
      }
      setPickingMap(false);
      onNoticeRef.current?.('已结束任务');
      void refreshState();
      return true;
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [ensurePlainTeleopAfterStop, isSessionCurrent, refreshState, transport]);

  const onEstop = useCallback(async (): Promise<LingtuEstopOutcome> => {
    const currentOrigin = originRef.current;
    const expectedEpoch = sessionEpochRef.current;
    if (!currentOrigin) return 'skipped';
    // Track in-flight E-STOP synchronously and advance safetyOpSeqRef on BOTH start and commit so
    // any mode switch / stop / takeover started before OR during E-STOP is strictly blocked/revoked.
    estopInFlightCountRef.current += 1;
    setEstopInFlight(true);
    const mySafetySeq = ++safetyOpSeqRef.current;
    pollSeqRef.current += 1;
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    try {
      let estopPostStatus: number | null = null;
      const triggered = await triggerLingtuEstop(currentOrigin, transport, {
        onStatus: status => { estopPostStatus = status; },
      }).catch(() => false);
      if (!mountedRef.current || originRef.current !== currentOrigin || sessionEpochRef.current !== expectedEpoch
        || safetyOpSeqRef.current !== mySafetySeq) {
        return 'unconfirmed';
      }
      if (triggered) {
        everAvailableOriginRef.current = currentOrigin;
        unreachableCountRef.current = 0;
      }
      let estopGetStatus: number | null = null;
      const confirmedEstop = await readLingtuEstopStatus(currentOrigin, transport, {
        onStatus: status => { estopGetStatus = status; },
      }).catch(() => null);
      if (!mountedRef.current || originRef.current !== currentOrigin || sessionEpochRef.current !== expectedEpoch
        || safetyOpSeqRef.current !== mySafetySeq) {
        return 'unconfirmed';
      }
      if (confirmedEstop === true) {
        everAvailableOriginRef.current = currentOrigin;
        safetyOpSeqRef.current += 1;
        pollSeqRef.current += 1;
        setSafetyEstopActive(true);
        setState(prev => (prev ? { ...prev, estopActive: true, estopStateKnown: true } : prev));
        setEstopUnconfirmed(false);
        return 'confirmed';
      }
      if (confirmedEstop === false) {
        everAvailableOriginRef.current = currentOrigin;
        safetyOpSeqRef.current += 1;
        pollSeqRef.current += 1;
        setSafetyEstopActive(false);
        setState(prev => (prev ? { ...prev, estopActive: false, estopStateKnown: true } : prev));
        setEstopUnconfirmed(true);
        return 'unconfirmed';
      }
      // Fail-closed: only treat LingTu as absent when never observed on this origin AND BOTH
      // safety endpoints positively reply with HTTP non-existence (404/405/501 on POST and 404/501 on GET).
      // Any network failure (including ECONNREFUSED/timeouts/mixed errors) MUST remain unconfirmed.
      const seenLingtuNow = everAvailableOriginRef.current === currentOrigin
        || stateRef.current !== null
        || estopUnconfirmedRef.current;
      const postConfirmedAbsent = estopPostStatus === 404 || estopPostStatus === 405 || estopPostStatus === 501;
      const getConfirmedAbsent = estopGetStatus === 404 || estopGetStatus === 501;
      if (!triggered && !seenLingtuNow && postConfirmedAbsent && getConfirmedAbsent) {
        unreachableCountRef.current += 1;
        return 'skipped';
      }
      safetyOpSeqRef.current += 1;
      setEstopUnconfirmed(true);
      return 'unconfirmed';
    } finally {
      estopInFlightCountRef.current = Math.max(0, estopInFlightCountRef.current - 1);
      if (mountedRef.current && estopInFlightCountRef.current === 0) {
        setEstopInFlight(false);
      }
    }
  }, [transport]);

  const resetEstop = useCallback(async () => {
    const currentOrigin = originRef.current;
    const expectedEpoch = sessionEpochRef.current;
    if (!currentOrigin || !connectedRef.current || !appActiveRef.current || busyRef.current || estopInFlightCountRef.current > 0) return;
    const mySafetySeq = ++safetyOpSeqRef.current;
    pollSeqRef.current += 1;
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await resetLingtuEstop(currentOrigin, transport);
      if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return;
      if (res.ok) {
        // Confirm E-STOP actually cleared on the safety endpoint before removing the HUD banner;
        // a 2xx reset reply alone does not confirm release when mode polling is unavailable.
        const confirmedEstop = await readLingtuEstopStatus(currentOrigin, transport).catch(() => null);
        if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return;
        if (confirmedEstop === false) {
          pollSeqRef.current += 1;
          setSafetyEstopActive(false);
          setEstopUnconfirmed(false);
          setState(prev => (prev ? { ...prev, estopActive: false, estopStateKnown: true } : prev));
          onNoticeRef.current?.('已解除急停');
          await refreshState();
        } else if (confirmedEstop === true) {
          pollSeqRef.current += 1;
          setSafetyEstopActive(true);
          setEstopUnconfirmed(false);
          setState(prev => (prev ? { ...prev, estopActive: true, estopStateKnown: true } : prev));
          onNoticeRef.current?.('解除未确认');
        } else {
          setEstopUnconfirmed(true);
          onNoticeRef.current?.('解除未确认');
        }
      } else {
        onNoticeRef.current?.(res.message);
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [isSessionCurrent, refreshState, transport]);

  const clearMapSave = useCallback(() => {
    const currentOrigin = originRef.current;
    if (currentOrigin) {
      trackedSavesByOriginRef.current.delete(currentOrigin);
    }
    setMapSave(IDLE_MAP_SAVE);
  }, []);

  const saveMap = useCallback(async (name?: string): Promise<boolean> => {
    const currentOrigin = originRef.current;
    const expectedEpoch = sessionEpochRef.current;
    if (!currentOrigin || !connectedRef.current || !appActiveRef.current || mapSaveRef.current.phase === 'saving') {
      return false;
    }
    const cleanName = name?.trim() || null;
    const baselineKnown = mapCatalogLoadedRef.current;
    const baselineItem = baselineKnown && cleanName
      ? mapCatalogRef.current.find(item => item.name === cleanName)
      : undefined;
    const existedBefore = Boolean(baselineItem);
    const baselineEpoch = baselineItem?.contentEpoch ?? null;
    const runSeq = ++saveRunSeqRef.current;
    setMapSave({
      phase: 'saving',
      operationId: null,
      mapName: cleanName,
      stageLabel: '保存中',
      progress: null,
      error: null,
    });
    const res = await startLingtuMapSave(currentOrigin, { name, autoProcess: true }, transport);
    if (cancelledSaveRunsRef.current.has(runSeq)) {
      cancelledSaveRunsRef.current.delete(runSeq);
      if (res.ok && res.operation?.operationId) {
        void cancelLingtuMapSaveOperation(currentOrigin, res.operation.operationId, transport).catch(() => undefined);
      }
      deleteTrackedSaveIfRun(currentOrigin, runSeq);
      return false;
    }
    if (!isSessionCurrent(currentOrigin, expectedEpoch)) {
      if (res.ok && res.operation?.operationId && !res.completedImmediately) {
        trackedSavesByOriginRef.current.set(currentOrigin, {
          runSeq,
          operationId: res.operation.operationId,
          mapName: res.operation.name || res.name || cleanName,
          baselineKnown,
          existedBefore,
          baselineEpoch,
          startedAtMs: Date.now(),
        });
      }
      return false;
    }
    if (!res.ok) {
      deleteTrackedSaveIfRun(currentOrigin, runSeq);
      setMapSave({
        phase: 'failed',
        operationId: null,
        mapName: cleanName,
        stageLabel: '保存失败',
        progress: null,
        error: res.message,
      });
      onNoticeRef.current?.(res.message);
      return false;
    }
    if (res.completedImmediately) {
      deleteTrackedSaveIfRun(currentOrigin, runSeq);
      const savedName = res.name || cleanName;
      setMapSave({
        phase: 'saved',
        operationId: res.operation?.operationId ?? null,
        mapName: savedName,
        stageLabel: '已保存',
        progress: 100,
        error: null,
      });
      onNoticeRef.current?.('地图已保存');
      void refreshMaps();
      return true;
    }
    const resolvedName = res.operation?.name || res.name || cleanName;
    const resolvedOpId = res.operation?.operationId ?? null;
    trackedSavesByOriginRef.current.set(currentOrigin, {
      runSeq,
      operationId: resolvedOpId,
      mapName: resolvedName,
      baselineKnown,
      existedBefore,
      baselineEpoch,
      startedAtMs: Date.now(),
    });
    setMapSave({
      phase: 'saving',
      operationId: resolvedOpId,
      mapName: resolvedName,
      stageLabel: res.operation?.stageLabel ?? '已提交',
      progress: res.operation?.progress ?? null,
      error: null,
    });
    return true;
  }, [deleteTrackedSaveIfRun, isSessionCurrent, refreshMaps, transport]);

  const cancelMapSave = useCallback(async () => {
    const currentOrigin = originRef.current;
    const expectedEpoch = sessionEpochRef.current;
    const opId = mapSaveRef.current.operationId;
    const currentRunSeq = saveRunSeqRef.current;
    if (!currentOrigin || !opId) {
      // Mark the in-flight start request as cancelled so a late response cannot revive "saving".
      cancelledSaveRunsRef.current.add(currentRunSeq);
      const existing = currentOrigin ? trackedSavesByOriginRef.current.get(currentOrigin) : undefined;
      if (currentOrigin) deleteTrackedSaveIfRun(currentOrigin, currentRunSeq);
      if (existing && existing.runSeq === currentRunSeq && existing.operationId === null) {
        // Server accepted an unkeyed 202 without operationId; cancellation cannot be verified remotely.
        setMapSave({
          phase: 'unknown',
          operationId: null,
          mapName: existing.mapName,
          stageLabel: '结果未知',
          progress: null,
          error: '无法确认已取消',
        });
        return;
      }
      setMapSave(IDLE_MAP_SAVE);
      return;
    }
    const ok = await cancelLingtuMapSaveOperation(currentOrigin, opId, transport);
    if (!isSessionCurrent(currentOrigin, expectedEpoch)) return;
    if (ok) {
      deleteTrackedSaveIfRun(currentOrigin, currentRunSeq);
      setMapSave(IDLE_MAP_SAVE);
      onNoticeRef.current?.('已取消保存');
    } else {
      onNoticeRef.current?.('取消失败');
    }
  }, [deleteTrackedSaveIfRun, isSessionCurrent, transport]);

  useEffect(() => {
    if (!origin || !connected || !appActive) return;
    if (mapSave.phase !== 'saving') return;
    const expectedEpoch = sessionEpochRef.current;
    const opId = mapSave.operationId;
    const fallbackName = mapSave.mapName ?? '';
    let cancelled = false;
    let opIdMisses = 0;
    let outageStartedAtMs: number | null = null;
    const poll = async () => {
      if (opId) {
        const op = await readLingtuMapSaveOperation(origin, opId, fallbackName, transport);
        if (cancelled || !isSessionCurrent(origin, expectedEpoch)) return;
        const activeTracked = trackedSavesByOriginRef.current.get(origin);
        if (activeTracked && activeTracked.operationId && activeTracked.operationId !== opId) return;
        if (!op) {
          opIdMisses += 1;
          outageStartedAtMs ??= Date.now();
          if (opIdMisses >= 10 || Date.now() - outageStartedAtMs >= 60_000) {
            if (activeTracked) deleteTrackedSaveIfRun(origin, activeTracked.runSeq);
            setMapSave({
              phase: 'unknown',
              operationId: opId,
              mapName: fallbackName || null,
              stageLabel: '结果未知',
              progress: null,
              error: '保存结果未确认',
            });
            onNoticeRef.current?.('保存结果未确认');
          }
          return;
        }
        opIdMisses = 0;
        outageStartedAtMs = null;
        if (op.status === 'completed') {
          if (activeTracked) deleteTrackedSaveIfRun(origin, activeTracked.runSeq);
          setMapSave({
            phase: 'saved',
            operationId: op.operationId,
            mapName: op.name || fallbackName || null,
            stageLabel: '已保存',
            progress: 100,
            error: null,
          });
          onNoticeRef.current?.('地图已保存');
          void refreshMaps();
        } else if (op.status === 'failed') {
          if (activeTracked) deleteTrackedSaveIfRun(origin, activeTracked.runSeq);
          const err = op.error ?? '保存失败';
          setMapSave({
            phase: 'failed',
            operationId: op.operationId,
            mapName: op.name || fallbackName || null,
            stageLabel: '保存失败',
            progress: op.progress,
            error: err,
          });
          onNoticeRef.current?.(err);
        } else if (op.status === 'cancelled') {
          if (activeTracked) deleteTrackedSaveIfRun(origin, activeTracked.runSeq);
          setMapSave(IDLE_MAP_SAVE);
        } else {
          setMapSave({
            phase: 'saving',
            operationId: op.operationId,
            mapName: op.name || fallbackName || null,
            stageLabel: op.stageLabel,
            progress: op.progress,
            error: null,
          });
        }
        return;
      }

      // Legacy / 202 without operationId: verify save completion strictly against a known baseline.
      const tracked = trackedSavesByOriginRef.current.get(origin);
      if (!tracked || tracked.operationId !== null) return;
      const runSeq = tracked.runSeq;
      if (tracked.baselineKnown) {
        const catalogRes = await readLingtuMapCatalogResult(origin, transport);
        const catalog = catalogRes.items;
        if (cancelled || !isSessionCurrent(origin, expectedEpoch)) return;
        const latestTracked = trackedSavesByOriginRef.current.get(origin);
        if (!latestTracked || latestTracked.runSeq !== runSeq) return;
        const matched = fallbackName && catalogRes.ok
          ? catalog.find(item => item.name === fallbackName)
          : null;
        const confirmed = Boolean(
          matched && (
            !tracked.existedBefore
            || (
              matched.contentEpoch !== null
              && tracked.baselineEpoch !== null
              && matched.contentEpoch !== tracked.baselineEpoch
            )
          ),
        );
        if (confirmed) {
          deleteTrackedSaveIfRun(origin, runSeq);
          mapCatalogLoadedRef.current = true;
          setMapCatalog(catalog);
          setMaps(catalog.filter(item => item.canActivate).map(item => item.name));
          setMapSave({
            phase: 'saved',
            operationId: null,
            mapName: fallbackName || null,
            stageLabel: '已保存',
            progress: 100,
            error: null,
          });
          onNoticeRef.current?.('地图已保存');
          return;
        }
      }
      if (Date.now() - tracked.startedAtMs >= 15_000) {
        deleteTrackedSaveIfRun(origin, runSeq);
        setMapSave({
          phase: 'unknown',
          operationId: null,
          mapName: fallbackName || null,
          stageLabel: '结果未知',
          progress: null,
          error: '保存结果未确认',
        });
        onNoticeRef.current?.('保存结果未确认');
      }
    };
    const timer = setInterval(() => {
      void poll();
    }, 1_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [appActive, connected, deleteTrackedSaveIfRun, isSessionCurrent, mapSave.mapName, mapSave.operationId, mapSave.phase, origin, refreshMaps, transport]);

  const onManualTakeover = useCallback((): Promise<boolean> => {
    const currentOrigin = originRef.current;
    const expectedEpoch = sessionEpochRef.current;
    if (estopInFlightCountRef.current > 0) {
      return Promise.resolve(false);
    }
    const mySafetySeq = safetyOpSeqRef.current;
    const currentState = stateRef.current;
    if (!currentOrigin || (currentState && !isAutonomousLingtuMode(currentState.mode))) {
      return Promise.resolve(true);
    }
    if (takeoverPromiseRef.current) return takeoverPromiseRef.current;
    const isManualConfirmed = (snap: LingtuModeSnapshot | null): boolean => Boolean(
      snap && !snap.switching && !isAutonomousLingtuMode(snap.mode),
    );
    const promise = stopLingtuMode(currentOrigin, 'operator_takeover', transport)
      .then(async res => {
        if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
        if (!res.ok) {
          onNoticeRef.current?.('接管失败');
          return false;
        }
        let nextState = res.state;
        if (nextState) {
          pollSeqRef.current += 1;
          setState(nextState);
        }
        if (!isManualConfirmed(nextState)) {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            nextState = await readLingtuControlState(currentOrigin, transport);
            if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
            if (nextState) {
              pollSeqRef.current += 1;
              setState(nextState);
            }
            if (isManualConfirmed(nextState)) break;
            if (attempt < 1) {
              await new Promise(resolve => setTimeout(resolve, 250));
              if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
            }
          }
        }
        if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
        if (isManualConfirmed(nextState)) {
          const finalState = await ensurePlainTeleopAfterStop(currentOrigin, expectedEpoch, mySafetySeq, nextState, 'operator_takeover');
          if (!isSessionCurrent(currentOrigin, expectedEpoch) || safetyOpSeqRef.current !== mySafetySeq || estopInFlightCountRef.current > 0) return false;
          if (!isManualConfirmed(finalState)) {
            onNoticeRef.current?.('接管未确认');
            return false;
          }
          onNoticeRef.current?.('已接管操控');
          return true;
        }
        onNoticeRef.current?.('接管未确认');
        return false;
      })
      .catch(() => {
        if (isSessionCurrent(currentOrigin, expectedEpoch) && safetyOpSeqRef.current === mySafetySeq && estopInFlightCountRef.current === 0) {
          onNoticeRef.current?.('接管失败');
        }
        return false;
      })
      .finally(() => {
        if (takeoverPromiseRef.current === promise) {
          takeoverPromiseRef.current = null;
        }
      });
    takeoverPromiseRef.current = promise;
    return promise;
  }, [ensurePlainTeleopAfterStop, isSessionCurrent, transport]);

  const controlState = state?.controlState ?? null;
  const estopActive = state && state.estopStateKnown !== false
    ? state.estopActive
    : safetyEstopActive;
  const controlBadge = formatLingtuControlBadge(controlState, estopActive);
  const controlCue = formatLingtuControlCue(controlState);
  const canResetEstop = Boolean(origin && connected && appActive && !busy && !estopInFlight);
  const modeLabel = estopUnconfirmed
    ? '停止未确认'
    : formatLingtuModeLabel(state?.mode, estopActive);
  const modeTone: 'normal' | 'active' | 'estop' = (estopActive || estopUnconfirmed)
    ? 'estop'
    : state && (state.mode === 'nav' || state.mode === 'explore' || state.mode === 'map')
      ? 'active'
      : 'normal';

  return useMemo(() => ({
    available: state !== null,
    reconnecting,
    origin,
    state,
    controlState,
    controlBadge,
    controlCue,
    localization,
    mapSave,
    estopActive,
    estopUnconfirmed,
    canResetEstop,
    modeLabel,
    modeTone,
    panelOpen,
    setPanelOpen,
    busy,
    maps,
    mapCatalog,
    mapsLoading,
    mapsError,
    pickingMap,
    setPickingMap,
    refreshMaps,
    loadMapMinimap,
    loadMapPointCloud,
    switchMode,
    toggleAvoid,
    stopMode,
    saveMap,
    cancelMapSave,
    clearMapSave,
    onEstop,
    resetEstop,
    onManualTakeover,
  }), [
    busy,
    canResetEstop,
    cancelMapSave,
    clearMapSave,
    controlBadge,
    controlCue,
    controlState,
    estopActive,
    estopUnconfirmed,
    loadMapMinimap,
    loadMapPointCloud,
    localization,
    mapCatalog,
    mapSave,
    maps,
    mapsError,
    mapsLoading,
    modeLabel,
    modeTone,
    onEstop,
    onManualTakeover,
    origin,
    panelOpen,
    pickingMap,
    reconnecting,
    refreshMaps,
    resetEstop,
    saveMap,
    state,
    stopMode,
    switchMode,
    toggleAvoid,
  ]);
}
