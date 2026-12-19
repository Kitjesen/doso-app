import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { requireOptionalNativeModule } from 'expo-modules-core';

import { isPrivateLanOrLoopbackHost } from '../../services/directFirmwareOtaCore';
import {
  createFetchTransport,
  type LingtuControlTransport,
  type LingtuHttpMethod,
  type LingtuRuntimeMode,
} from '../../services/lingtuControl';
import {
  deleteLingtuSavedMap,
  parseLingtuFollowStatus,
  readLingtuFollowStatus,
  readLingtuInspectionReports,
  readLingtuInspectionSchedules,
  renameLingtuSavedMap,
  saveLingtuBlackbox,
  startLingtuFollow,
  stopLingtuFollow,
  type LingtuBlackboxSaveAck,
  type LingtuFollowActionAck,
  type LingtuFollowStatus,
  type LingtuInspectionReportSummary,
  type LingtuInspectionSchedule,
  type LingtuServiceActionAck,
} from '../../services/lingtuFollow';
import {
  appendLingtuWaypoints,
  cancelLingtuInspectionTask,
  cancelLingtuTask,
  cancelLingtuWaypointMission,
  clearLingtuDirectedExploration,
  DEFAULT_NAV_CLIENT_ID,
  deleteLingtuInspectionRoute,
  deleteLingtuNoGoZone,
  deleteLingtuPoi,
  dispatchLingtuGoal,
  formatAvoidanceCue,
  jumpLingtuWaypoint,
  NAV_SPEED_PRESETS,
  optimizeWaypointOrder,
  parseLingtuSseEvent,
  pauseLingtuInspectionTask,
  pauseLingtuTask,
  pauseLingtuWaypointMission,
  previewLingtuGoal,
  previewLingtuMultiPlan,
  readLingtuActivePath,
  readLingtuAvoidanceSnapshot,
  readLingtuExplorationStatus,
  readLingtuInspectionRoutes,
  readLingtuInspectionStatus,
  readLingtuLocalizationDiagnostics,
  readLingtuNavigationStatus,
  readLingtuNoGoZones,
  readLingtuPois,
  readLingtuWaypointMission,
  releaseLingtuLease,
  renewLingtuLease,
  resumeLingtuInspectionTask,
  resumeLingtuTask,
  resumeLingtuWaypointMission,
  saveLingtuInspectionRoute,
  saveLingtuNoGoZone,
  saveLingtuPoi,
  sendLingtuDirectedExploration,
  sendLingtuInitialPose,
  setLingtuTaskSpeedLimit,
  skipLingtuWaypoint,
  startLingtuExploration,
  startLingtuInspectionTask,
  startLingtuWaypointMission,
  stopLingtuExploration,
  stopLingtuMotionAndNav,
  triggerLingtuGlobalRelocalize,
  type LingtuActivePath,
  type LingtuAvoidanceCue,
  type LingtuAvoidanceSnapshot,
  type LingtuDirectedExploreTarget,
  type LingtuExplorationStatus,
  type LingtuGlassWallSegment,
  type LingtuGoalPreview,
  type LingtuInspectionRoute,
  type LingtuInspectionRouteAck,
  type LingtuInspectionStatus,
  type LingtuLiveScanPoint,
  type LingtuLocalizationDiagnostics,
  type LingtuMultiPlanPreview,
  type LingtuNavActionAck,
  type LingtuNavGoal,
  type LingtuNavPoint,
  type LingtuNavSpeedPreset,
  type LingtuNavStatus,
  type LingtuNoGoZone,
  type LingtuPoi,
  type LingtuWaypointDraftPoint,
  type LingtuWaypointFailurePolicy,
  type LingtuWaypointLoopMode,
  type LingtuWaypointMissionAck,
  type LingtuWaypointMissionStatus,
} from '../../services/lingtuNavigation';

type NativeLanHttpModule = {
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
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    jsonBody: string | null,
    timeoutMs: number | null,
  ) => Promise<{ status: number; body: string }>;
  cancelLanRequest?: (requestId: string) => Promise<boolean>;
};

const nativeCache = requireOptionalNativeModule<NativeLanHttpModule>('DosoFirmwareCache');
let navReqSeq = 0;

function createNavPlatformTransport(): LingtuControlTransport {
  const fetchTransport = createFetchTransport();
  if (!nativeCache?.lanHttp && !nativeCache?.lanRequest) return fetchTransport;

  return (method: LingtuHttpMethod, url, jsonBody, timeoutMs, options) => {
    try {
      const host = new URL(url).hostname;
      if (isPrivateLanOrLoopbackHost(host)) {
        const signal = options?.signal;
        if (signal?.aborted) {
          return Promise.reject(new Error('lan_request_cancelled'));
        }
        const headers: Record<string, string> = {
          Accept: 'application/json',
          'X-Client-Id': DEFAULT_NAV_CLIENT_ID,
          ...(jsonBody !== null ? { 'Content-Type': 'application/json' } : {}),
        };
        if (signal && nativeCache.lanHttpCancellable && nativeCache.cancelLanRequest) {
          const reqId = `lingtu-nav-${Date.now()}-${++navReqSeq}`;
          return new Promise((resolve, reject) => {
            const onAbort = () => {
              void nativeCache.cancelLanRequest?.(reqId).catch(() => undefined);
              reject(new Error('lan_request_cancelled'));
            };
            signal.addEventListener('abort', onAbort, { once: true });
            nativeCache.lanHttpCancellable!(reqId, method, url, jsonBody, headers, timeoutMs).then(
              res => {
                signal.removeEventListener('abort', onAbort);
                resolve(res);
              },
              err => {
                signal.removeEventListener('abort', onAbort);
                reject(err);
              },
            );
          });
        }
        if (nativeCache.lanHttp) {
          return nativeCache.lanHttp(method, url, jsonBody, headers, timeoutMs);
        }
        // Only use native LAN bridge when custom headers (X-Client-Id) can be sent;
        // otherwise fall through to fetchTransport so control-lease auth headers stay intact.
      }
    } catch {
      // Fall through to standard fetch.
    }
    return fetchTransport(method, url, jsonBody, timeoutMs, options);
  };
}

export type LingtuSseClientLike = {
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event?: unknown) => void) | null;
  onopen?: ((event?: unknown) => void) | null;
  close: () => void;
};

const EMPTY_SCAN_POINTS: readonly LingtuLiveScanPoint[] = [];
const EMPTY_GLASS_WALLS: readonly LingtuGlassWallSegment[] = [];

function openDefaultEventSource(url: string): LingtuSseClientLike | null {
  try {
    const ctor = (globalThis as Record<string, unknown>).EventSource as
      | (new (targetUrl: string) => LingtuSseClientLike)
      | undefined;
    if (typeof ctor !== 'function') return null;
    return new ctor(url);
  } catch {
    return null;
  }
}

export type UseLingtuNavigationOptions = Readonly<{
  available: boolean;
  appActive: boolean;
  origin: string | null;
  mode: LingtuRuntimeMode | null;
  activeMapName: string | null;
  activeMapContentEpoch?: number | null;
  selectedMapName?: string | null;
  mapOpen: boolean;
  estopActive: boolean;
  robotPose: Readonly<{ x: number; y: number; z?: number | null; yaw?: number | null }> | null;
  transport?: LingtuControlTransport;
  eventSourceFactory?: (url: string) => LingtuSseClientLike | null;
  onNotice?: (message: string) => void;
  onMapEpochMutated?: () => void | Promise<unknown>;
}>;

export function useLingtuNavigation({
  available,
  appActive,
  origin,
  mode,
  activeMapName,
  activeMapContentEpoch = null,
  selectedMapName = null,
  mapOpen,
  estopActive,
  robotPose,
  transport: injectedTransport,
  eventSourceFactory,
  onNotice,
  onMapEpochMutated,
}: UseLingtuNavigationOptions) {
  const transport = useMemo(
    () => injectedTransport ?? createNavPlatformTransport(),
    [injectedTransport],
  );
  const mountedRef = useRef(true);
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;
  const onMapEpochMutatedRef = useRef(onMapEpochMutated);
  onMapEpochMutatedRef.current = onMapEpochMutated;
  const mapEpochByKeyRef = useRef<Map<string, number>>(new Map());

  const [navStatus, setNavStatus] = useState<LingtuNavStatus | null>(null);
  const [activePath, setActivePath] = useState<LingtuActivePath>({ points: [], localPoints: [], goal: null });
  const [avoidSnapshot, setAvoidSnapshot] = useState<LingtuAvoidanceSnapshot | null>(null);
  const [localizationDiag, setLocalizationDiag] = useState<LingtuLocalizationDiagnostics | null>(null);
  const [followStatus, setFollowStatus] = useState<LingtuFollowStatus | null>(null);
  const [blackboxSupported, setBlackboxSupported] = useState(true);
  const [inspectionSchedules, setInspectionSchedules] = useState<readonly LingtuInspectionSchedule[]>([]);
  const [inspectionReports, setInspectionReports] = useState<readonly LingtuInspectionReportSummary[]>([]);
  const [inspectionEvidenceCount, setInspectionEvidenceCount] = useState(0);
  const [sseConnected, setSseConnected] = useState(false);

  const [speedPreset, setSpeedPresetState] = useState<LingtuNavSpeedPreset>('normal');
  const [previewTarget, setPreviewTarget] = useState<LingtuNavGoal | null>(null);
  const [previewResult, setPreviewResult] = useState<LingtuGoalPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [noGoZones, setNoGoZones] = useState<readonly LingtuNoGoZone[]>([]);
  const [pois, setPois] = useState<readonly LingtuPoi[]>([]);
  const [poisLoading, setPoisLoading] = useState(false);
  const [inspectionRoutes, setInspectionRoutes] = useState<readonly LingtuInspectionRoute[]>([]);
  const [inspectionStatus, setInspectionStatus] = useState<LingtuInspectionStatus | null>(null);
  const [waypointMission, setWaypointMission] = useState<LingtuWaypointMissionStatus | null>(null);
  const [multiPlanPreview, setMultiPlanPreview] = useState<LingtuMultiPlanPreview | null>(null);
  const [multiPlanLoading, setMultiPlanLoading] = useState(false);
  const [explorationStatus, setExplorationStatus] = useState<LingtuExplorationStatus | null>(null);
  const [directedExploreTarget, setDirectedExploreTarget] = useState<LingtuDirectedExploreTarget | null>(null);

  const [busy, setBusy] = useState(false);
  const [relocalizing, setRelocalizing] = useState(false);
  const [navError, setNavError] = useState<string | null>(null);

  const previewSeqRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const multiPlanSeqRef = useRef(0);
  const multiPlanAbortRef = useRef<AbortController | null>(null);
  const waypointApiSupportedRef = useRef(true);
  const multiPlanApiSupportedRef = useRef(true);
  const followApiSupportedRef = useRef(true);
  const schedulesApiSupportedRef = useRef(true);
  const reportsApiSupportedRef = useRef(true);
  const sessionKeyRef = useRef('');
  const navPollInFlightRef = useRef<object | null>(null);

  const targetMapForAssets = (selectedMapName ?? activeMapName ?? '').trim() || null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewAbortRef.current?.abort();
      multiPlanAbortRef.current?.abort();
    };
  }, []);

  // Reset state cleanly when robot origin changes or gateway goes offline.
  useEffect(() => {
    const nextKey = available && origin ? origin : '';
    if (sessionKeyRef.current !== nextKey) {
      sessionKeyRef.current = nextKey;
      previewAbortRef.current?.abort();
      multiPlanAbortRef.current?.abort();
      mapEpochByKeyRef.current.clear();
      waypointApiSupportedRef.current = true;
      multiPlanApiSupportedRef.current = true;
      followApiSupportedRef.current = true;
      schedulesApiSupportedRef.current = true;
      reportsApiSupportedRef.current = true;
      setNavStatus(null);
      setActivePath({ points: [], localPoints: [], goal: null });
      setAvoidSnapshot(null);
      setLocalizationDiag(null);
      setFollowStatus(null);
      setBlackboxSupported(true);
      setInspectionSchedules([]);
      setInspectionReports([]);
      setInspectionEvidenceCount(0);
      setSseConnected(false);
      setPreviewTarget(null);
      setPreviewResult(null);
      setPreviewLoading(false);
      setMultiPlanPreview(null);
      setMultiPlanLoading(false);
      setNoGoZones([]);
      setPois([]);
      setInspectionRoutes([]);
      setInspectionStatus(null);
      setWaypointMission(null);
      setExplorationStatus(null);
      setDirectedExploreTarget(null);
      setNavError(null);
    }
  }, [available, origin]);

  // Optional SSE stream acceleration (/api/v1/realtime/events); silently falls back to polling when unsupported.
  useEffect(() => {
    if (!available || !appActive || !origin) {
      setSseConnected(false);
      return;
    }
    if (mode !== 'nav' && mode !== 'explore' && !mapOpen) {
      setSseConnected(false);
      return;
    }
    const factory = eventSourceFactory ?? openDefaultEventSource;
    const retryDelaysMs = [1_000, 2_000, 5_000] as const;
    let disposed = false;
    let retryAttempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let currentSource: LingtuSseClientLike | null = null;

    const clearRetryTimer = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed || retryTimer !== null) return;
      const delayMs = retryDelaysMs[Math.min(retryAttempt, retryDelaysMs.length - 1)];
      retryAttempt += 1;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!disposed && mountedRef.current) {
          connect();
        }
      }, delayMs);
    };

    const connect = () => {
      if (disposed) return;
      let source: LingtuSseClientLike | null = null;
      try {
        source = factory(`${origin}/api/v1/realtime/events`);
      } catch {
        source = null;
      }
      if (!source) {
        if (mountedRef.current) setSseConnected(false);
        return;
      }
      currentSource = source;
      let closed = false;
      source.onopen = () => {
        if (closed || disposed || !mountedRef.current) return;
        retryAttempt = 0;
        setSseConnected(true);
      };
      source.onmessage = event => {
        if (closed || disposed || !mountedRef.current) return;
        retryAttempt = 0;
        setSseConnected(true);
        const parsed = parseLingtuSseEvent(event?.data);
        if (!parsed) return;
        if (parsed.navStatus) {
          setNavStatus(parsed.navStatus);
          if (parsed.navStatus.waypointMission) {
            setWaypointMission(parsed.navStatus.waypointMission);
          }
        }
        if (parsed.localizationDiag) {
          setLocalizationDiag(parsed.localizationDiag);
        }
        if (parsed.explorationStatus) {
          setExplorationStatus(parsed.explorationStatus);
        }
        if (parsed.followPayload) {
          const parsedFollow = parseLingtuFollowStatus(parsed.followPayload);
          if (parsedFollow) setFollowStatus(parsedFollow);
        }
        if (parsed.mapsChanged) {
          void onMapEpochMutatedRef.current?.();
        }
        if (parsed.shouldRefreshPath) {
          void readLingtuActivePath(origin, transport).then(nextPath => {
            if (!closed && !disposed && mountedRef.current && nextPath) {
              setActivePath(nextPath);
            }
          });
        }
      };
      source.onerror = () => {
        if (closed || disposed) return;
        closed = true;
        try {
          source?.close();
        } catch {
          // Ignore close errors.
        }
        if (currentSource === source) currentSource = null;
        if (mountedRef.current) setSseConnected(false);
        scheduleReconnect();
      };
    };

    connect();
    return () => {
      disposed = true;
      clearRetryTimer();
      const activeSource = currentSource;
      currentSource = null;
      try {
        activeSource?.close();
      } catch {
        // Ignore close errors.
      }
      if (mountedRef.current) setSseConnected(false);
    };
  }, [appActive, available, eventSourceFactory, mapOpen, mode, origin, transport]);

  // Poll navigation status + planned path + waypoint mission + inspection status + localization diagnostics + follow status.
  useEffect(() => {
    if (!available || !appActive || !origin) return;
    if (mode !== 'nav' && mode !== 'explore' && !mapOpen) return;

    const runToken = {};
    let cancelled = false;
    const poll = async () => {
      if (cancelled || navPollInFlightRef.current === runToken) return;
      navPollInFlightRef.current = runToken;
      try {
        const [status, path, inspStatus, wpPoll, locDiag, followPoll] = await Promise.all([
          readLingtuNavigationStatus(origin, transport),
          readLingtuActivePath(origin, transport),
          readLingtuInspectionStatus(origin, transport),
          waypointApiSupportedRef.current
            ? readLingtuWaypointMission(origin, transport)
            : Promise.resolve({ supported: false, mission: null }),
          readLingtuLocalizationDiagnostics(origin, transport),
          followApiSupportedRef.current
            ? readLingtuFollowStatus(origin, transport)
            : Promise.resolve(null),
        ]);
        if (cancelled || !mountedRef.current) return;
        if (status) setNavStatus(status);
        if (path) setActivePath(path);
        if (inspStatus) setInspectionStatus(inspStatus);
        if (locDiag) setLocalizationDiag(locDiag);
        if (followPoll) {
          if (!followPoll.supported) {
            followApiSupportedRef.current = false;
          }
          setFollowStatus(followPoll);
        }
        if (!wpPoll.supported) {
          waypointApiSupportedRef.current = false;
        }
        const nextMission = wpPoll.mission ?? status?.waypointMission ?? null;
        if (nextMission) {
          setWaypointMission(nextMission);
        } else if (wpPoll.supported) {
          setWaypointMission(prev => (prev?.active ? null : prev));
        }
      } finally {
        if (navPollInFlightRef.current === runToken) {
          navPollInFlightRef.current = null;
        }
      }
    };
    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 1_000);
    return () => {
      cancelled = true;
      if (navPollInFlightRef.current === runToken) {
        navPollInFlightRef.current = null;
      }
      clearInterval(timer);
    };
  }, [appActive, available, mapOpen, mode, origin, transport]);

  // Poll exploration status when in explore mode.
  useEffect(() => {
    if (!available || !appActive || !origin || mode !== 'explore') {
      setExplorationStatus(null);
      setDirectedExploreTarget(null);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      const st = await readLingtuExplorationStatus(origin, transport);
      if (!cancelled && mountedRef.current) {
        setExplorationStatus(st);
        if (st && !st.exploring) {
          setDirectedExploreTarget(null);
        }
      }
    };
    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 1_500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [appActive, available, mode, origin, transport]);

  // Poll teleop_avoid / local avoidance snapshot when avoid, nav, or explore is active.
  useEffect(() => {
    if (!available || !appActive || !origin) {
      setAvoidSnapshot(null);
      return;
    }
    if (mode !== 'teleop_avoid' && mode !== 'nav' && mode !== 'explore') {
      setAvoidSnapshot(null);
      return;
    }
    let cancelled = false;
    const poll = async () => {
      const snap = await readLingtuAvoidanceSnapshot(origin, transport);
      if (!cancelled && mountedRef.current) {
        setAvoidSnapshot(snap);
      }
    };
    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 1_500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [appActive, available, mode, origin, transport]);

  const refreshMapAssets = useCallback(async (mapName?: string | null) => {
    const name = (mapName ?? targetMapForAssets ?? '').trim();
    if (!available || !origin || !name) {
      setNoGoZones([]);
      setPois([]);
      setInspectionRoutes([]);
      setInspectionSchedules([]);
      setInspectionReports([]);
      setInspectionEvidenceCount(0);
      return;
    }
    setPoisLoading(true);
    try {
      const [zones, loadedPois, loadedRoutes, schedulesRes, reportsRes] = await Promise.all([
        readLingtuNoGoZones(origin, name, transport),
        readLingtuPois(origin, name, transport),
        readLingtuInspectionRoutes(origin, name, transport),
        schedulesApiSupportedRef.current
          ? readLingtuInspectionSchedules(origin, {}, transport)
          : Promise.resolve(null),
        reportsApiSupportedRef.current
          ? readLingtuInspectionReports(origin, { mapId: name, limit: 20 }, transport)
          : Promise.resolve(null),
      ]);
      if (!mountedRef.current) return;
      setNoGoZones(zones);
      setPois(loadedPois);
      setInspectionRoutes(loadedRoutes);
      if (schedulesRes) {
        if (!schedulesRes.supported) schedulesApiSupportedRef.current = false;
        setInspectionSchedules(schedulesRes.schedules);
      }
      if (reportsRes) {
        if (!reportsRes.supported) reportsApiSupportedRef.current = false;
        setInspectionReports(reportsRes.reports);
        setInspectionEvidenceCount(reportsRes.evidenceCount);
      }
    } finally {
      if (mountedRef.current) setPoisLoading(false);
    }
  }, [available, origin, targetMapForAssets, transport]);

  useEffect(() => {
    if (!available || !origin || !targetMapForAssets || (!mapOpen && mode !== 'nav')) return;
    void refreshMapAssets(targetMapForAssets);
  }, [available, mapOpen, mode, origin, refreshMapAssets, targetMapForAssets]);

  const clearPreview = useCallback(() => {
    previewSeqRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreviewTarget(null);
    setPreviewResult(null);
    setPreviewLoading(false);
    setNavError(null);
  }, []);

  const pickNavigationPoint = useCallback(async (pt: { x: number; y: number; z?: number | null; yaw?: number | null }) => {
    if (!available || !origin) return;
    const seq = ++previewSeqRef.current;
    previewAbortRef.current?.abort();
    const ac = new AbortController();
    previewAbortRef.current = ac;

    const explicitZ = typeof pt.z === 'number' && Number.isFinite(pt.z) ? pt.z : null;
    const target: LingtuNavGoal = {
      x: pt.x,
      y: pt.y,
      ...(explicitZ !== null ? { z: explicitZ } : {}),
      yaw: typeof pt.yaw === 'number' && Number.isFinite(pt.yaw) ? pt.yaw : null,
    };
    setPreviewTarget(target);
    setPreviewResult(null);
    setPreviewLoading(true);
    setNavError(null);

    const result = await previewLingtuGoal(origin, target, transport, { signal: ac.signal });
    if (!mountedRef.current || previewSeqRef.current !== seq || ac.signal.aborted) return;

    setPreviewLoading(false);
    setPreviewResult(result);
    if (!result.reachable && result.reason) {
      setNavError(result.reason);
    }
  }, [available, origin, transport]);

  const dispatchGoalTarget = useCallback(async (goal: { x: number; y: number; z?: number | null; yaw?: number | null }) => {
    if (!available || !origin) return { ok: false, message: '导航服务未就绪' } as LingtuNavActionAck;
    if (estopActive) {
      const msg = '急停已锁定，请先解除急停';
      setNavError(msg);
      onNoticeRef.current?.(msg);
      return { ok: false, message: msg };
    }
    setBusy(true);
    setNavError(null);
    try {
      const ack = await dispatchLingtuGoal(
        origin,
        {
          ...goal,
          maxSpeedMps: NAV_SPEED_PRESETS[speedPreset].mps,
        },
        transport,
      );
      if (!mountedRef.current) return ack;
      if (ack.ok) {
        clearPreview();
        const [status, path] = await Promise.all([
          readLingtuNavigationStatus(origin, transport),
          readLingtuActivePath(origin, transport),
        ]);
        if (mountedRef.current) {
          if (status) setNavStatus(status);
          if (path) setActivePath(path);
        }
        onNoticeRef.current?.(ack.message);
      } else {
        setNavError(ack.message);
        onNoticeRef.current?.(ack.message);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, clearPreview, estopActive, origin, speedPreset, transport]);

  const confirmGoToPreview = useCallback(async () => {
    if (!previewTarget) return { ok: false, message: '请先在地图上点选目标点' } as LingtuNavActionAck;
    return dispatchGoalTarget(previewTarget);
  }, [dispatchGoalTarget, previewTarget]);

  const goToPoi = useCallback(async (poi: LingtuPoi) => {
    return dispatchGoalTarget({ x: poi.x, y: poi.y, z: poi.z, yaw: poi.yaw });
  }, [dispatchGoalTarget]);

  const saveCurrentAsPoi = useCallback(async (name: string) => {
    if (!available || !origin || !targetMapForAssets) {
      return { ok: false, message: '请先选定地图' } as LingtuNavActionAck;
    }
    if (!robotPose) {
      return { ok: false, message: '当前无有效定位坐标' } as LingtuNavActionAck;
    }
    const ack = await saveLingtuPoi(
      origin,
      targetMapForAssets,
      {
        name,
        x: robotPose.x,
        y: robotPose.y,
        ...(typeof robotPose.z === 'number' && Number.isFinite(robotPose.z) ? { z: robotPose.z } : {}),
        yaw: robotPose.yaw ?? null,
      },
      transport,
    );
    if (ack.ok) {
      void refreshMapAssets(targetMapForAssets);
    }
    onNoticeRef.current?.(ack.message);
    return ack;
  }, [available, origin, refreshMapAssets, robotPose, targetMapForAssets, transport]);

  const savePointAsPoi = useCallback(async (
    name: string,
    point: { x: number; y: number; z?: number | null; yaw?: number | null },
  ) => {
    if (!available || !origin || !targetMapForAssets) {
      return { ok: false, message: '请先选定地图' } as LingtuNavActionAck;
    }
    const ack = await saveLingtuPoi(
      origin,
      targetMapForAssets,
      {
        name,
        x: point.x,
        y: point.y,
        ...(typeof point.z === 'number' && Number.isFinite(point.z) ? { z: point.z } : {}),
        yaw: point.yaw ?? null,
      },
      transport,
    );
    if (ack.ok) {
      void refreshMapAssets(targetMapForAssets);
    }
    onNoticeRef.current?.(ack.message);
    return ack;
  }, [available, origin, refreshMapAssets, targetMapForAssets, transport]);

  const saveNoGoZone = useCallback(async (input: {
    label?: string;
    cornerA?: { x: number; y: number; z?: number | null };
    cornerB?: { x: number; y: number; z?: number | null };
    points?: readonly { x: number; y: number; z?: number | null }[];
    expectedContentEpoch?: number | null;
  }) => {
    if (!available || !origin || !targetMapForAssets) {
      return { ok: false, message: '请先选定地图' } as LingtuNavActionAck;
    }
    const epochKey = `${origin}|${targetMapForAssets}`;
    const localEpoch = mapEpochByKeyRef.current.get(epochKey) ?? 0;
    const propEpoch = typeof activeMapContentEpoch === 'number' && Number.isFinite(activeMapContentEpoch) && activeMapContentEpoch > 0
      ? Math.round(activeMapContentEpoch)
      : 0;
    const resolvedEpoch = typeof input.expectedContentEpoch === 'number' && Number.isFinite(input.expectedContentEpoch) && input.expectedContentEpoch >= 0
      ? Math.round(input.expectedContentEpoch)
      : Math.max(propEpoch, localEpoch);
    setBusy(true);
    try {
      const ack = await saveLingtuNoGoZone(
        origin,
        targetMapForAssets,
        {
          ...input,
          expectedContentEpoch: resolvedEpoch,
        },
        transport,
      );
      if (mountedRef.current) {
        if (typeof ack.contentEpoch === 'number' && ack.contentEpoch > 0) {
          mapEpochByKeyRef.current.set(epochKey, ack.contentEpoch);
        }
        if (ack.ok) {
          void refreshMapAssets(targetMapForAssets);
          void onMapEpochMutatedRef.current?.();
        } else if (ack.message === '地图已更新，请重试') {
          void onMapEpochMutatedRef.current?.();
        }
        onNoticeRef.current?.(ack.message);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [activeMapContentEpoch, available, origin, refreshMapAssets, targetMapForAssets, transport]);

  const removeNoGoZone = useCallback(async (regionId: string, expectedContentEpoch?: number | null) => {
    if (!available || !origin || !targetMapForAssets) {
      return { ok: false, message: '请先选定地图' } as LingtuNavActionAck;
    }
    const epochKey = `${origin}|${targetMapForAssets}`;
    const localEpoch = mapEpochByKeyRef.current.get(epochKey) ?? 0;
    const propEpoch = typeof activeMapContentEpoch === 'number' && Number.isFinite(activeMapContentEpoch) && activeMapContentEpoch > 0
      ? Math.round(activeMapContentEpoch)
      : 0;
    const resolvedEpoch = typeof expectedContentEpoch === 'number' && Number.isFinite(expectedContentEpoch) && expectedContentEpoch >= 0
      ? Math.round(expectedContentEpoch)
      : Math.max(propEpoch, localEpoch);
    setBusy(true);
    try {
      const ack = await deleteLingtuNoGoZone(
        origin,
        targetMapForAssets,
        regionId,
        resolvedEpoch,
        transport,
      );
      if (mountedRef.current) {
        if (typeof ack.contentEpoch === 'number' && ack.contentEpoch > 0) {
          mapEpochByKeyRef.current.set(epochKey, ack.contentEpoch);
        }
        if (ack.ok) {
          void refreshMapAssets(targetMapForAssets);
          void onMapEpochMutatedRef.current?.();
        } else if (ack.message === '地图已更新，请重试') {
          void onMapEpochMutatedRef.current?.();
        }
        onNoticeRef.current?.(ack.message);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [activeMapContentEpoch, available, origin, refreshMapAssets, targetMapForAssets, transport]);

  const removePoi = useCallback(async (poi: LingtuPoi) => {
    if (!available || !origin || !targetMapForAssets) {
      return { ok: false, message: '请先选定地图' } as LingtuNavActionAck;
    }
    const ack = await deleteLingtuPoi(origin, targetMapForAssets, poi, transport);
    if (ack.ok) {
      void refreshMapAssets(targetMapForAssets);
    }
    onNoticeRef.current?.(ack.message);
    return ack;
  }, [available, origin, refreshMapAssets, targetMapForAssets, transport]);

  const pauseTask = useCallback(async () => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await pauseLingtuTask(origin, navStatus?.taskId ?? '', 'operator pause', transport);
      if (mountedRef.current) {
        onNoticeRef.current?.(ack.message);
        const s = await readLingtuNavigationStatus(origin, transport);
        if (s && mountedRef.current) setNavStatus(s);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, navStatus?.taskId, origin, transport]);

  const resumeTask = useCallback(async () => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await resumeLingtuTask(origin, navStatus?.taskId, 'operator resume', DEFAULT_NAV_CLIENT_ID, transport);
      if (mountedRef.current) {
        onNoticeRef.current?.(ack.message);
        const s = await readLingtuNavigationStatus(origin, transport);
        if (s && mountedRef.current) setNavStatus(s);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, navStatus?.taskId, origin, transport]);

  const cancelTask = useCallback(async (reason = 'operator cancel') => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await cancelLingtuTask(origin, navStatus?.taskId, reason, DEFAULT_NAV_CLIENT_ID, transport);
      await releaseLingtuLease(origin, DEFAULT_NAV_CLIENT_ID, transport);
      if (mountedRef.current) {
        setActivePath({ points: [], localPoints: [], goal: null });
        if (ack.ok) onNoticeRef.current?.(ack.message);
        const s = await readLingtuNavigationStatus(origin, transport);
        if (s && mountedRef.current) setNavStatus(s);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, navStatus?.taskId, origin, transport]);

  const setSpeedPreset = useCallback(async (preset: LingtuNavSpeedPreset) => {
    setSpeedPresetState(preset);
    if (!available || !origin) return;
    const activeTaskId = (waypointMission?.active ? waypointMission.taskId : null)
      || ((
        navStatus?.taskState === 'PLANNING'
        || navStatus?.taskState === 'EXECUTING'
        || navStatus?.taskState === 'PAUSED'
        || navStatus?.taskState === 'RECOVERING'
      ) ? navStatus.taskId : null);
    if (!activeTaskId) return;
    const ack = await setLingtuTaskSpeedLimit(origin, activeTaskId, NAV_SPEED_PRESETS[preset].mps, transport);
    if (mountedRef.current) onNoticeRef.current?.(ack.message);
  }, [available, navStatus?.taskId, navStatus?.taskState, origin, transport, waypointMission?.active, waypointMission?.taskId]);

  const runGlobalRelocalize = useCallback(async () => {
    if (!available || !origin) return { ok: false, message: '导航服务未就绪' } as LingtuNavActionAck;
    setRelocalizing(true);
    try {
      const ack = await triggerLingtuGlobalRelocalize(origin, transport, targetMapForAssets ?? activeMapName);
      if (mountedRef.current) onNoticeRef.current?.(ack.message);
      return ack;
    } finally {
      if (mountedRef.current) setRelocalizing(false);
    }
  }, [activeMapName, available, origin, targetMapForAssets, transport]);

  const submitManualInitialPose = useCallback(async (pose: { x: number; y: number; z?: number; yaw: number }) => {
    if (!available || !origin) return { ok: false, message: '导航服务未就绪' } as LingtuNavActionAck;
    setRelocalizing(true);
    try {
      const ack = await sendLingtuInitialPose(origin, pose, transport, targetMapForAssets ?? activeMapName);
      if (mountedRef.current) onNoticeRef.current?.(ack.message);
      return ack;
    } finally {
      if (mountedRef.current) setRelocalizing(false);
    }
  }, [activeMapName, available, origin, targetMapForAssets, transport]);

  const saveInspectionRoute = useCallback(async (input: {
    id?: string;
    revision?: number;
    name: string;
    points: readonly LingtuWaypointDraftPoint[];
    loopMode?: LingtuWaypointLoopMode;
    loopCount?: number;
    defaultSpeedMps?: number | null;
    failurePolicy?: LingtuWaypointFailurePolicy;
    maxRetries?: number;
    mapContentEpoch?: number | null;
  }): Promise<LingtuInspectionRouteAck> => {
    const mapId = (targetMapForAssets ?? '').trim();
    if (!available || !origin || !mapId) {
      const msg = '请先选定地图';
      onNoticeRef.current?.(msg);
      return { ok: false, message: msg };
    }
    setBusy(true);
    try {
      const ack = await saveLingtuInspectionRoute(
        origin,
        {
          id: input.id,
          revision: input.revision,
          name: input.name,
          mapId,
          mapContentEpoch: input.mapContentEpoch ?? activeMapContentEpoch ?? 0,
          loopMode: input.loopMode,
          loopCount: input.loopCount ?? 1,
          defaultSpeedMps: input.defaultSpeedMps ?? NAV_SPEED_PRESETS[speedPreset].mps,
          failurePolicy: input.failurePolicy,
          maxRetries: input.maxRetries,
          points: input.points,
        },
        transport,
      );
      if (mountedRef.current) {
        onNoticeRef.current?.(ack.message);
        if (ack.ok) void refreshMapAssets(mapId);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [activeMapContentEpoch, available, origin, refreshMapAssets, speedPreset, targetMapForAssets, transport]);

  const clearMultiPlanPreview = useCallback(() => {
    multiPlanSeqRef.current += 1;
    multiPlanAbortRef.current?.abort();
    multiPlanAbortRef.current = null;
    setMultiPlanPreview(null);
    setMultiPlanLoading(false);
  }, []);

  const previewMultiPlan = useCallback(async (
    points: readonly LingtuWaypointDraftPoint[],
    options?: { closedLoop?: boolean; optimizeOrder?: boolean },
  ) => {
    if (!available || !origin || points.length === 0 || !multiPlanApiSupportedRef.current) {
      clearMultiPlanPreview();
      return null;
    }
    const seq = ++multiPlanSeqRef.current;
    multiPlanAbortRef.current?.abort();
    const ac = new AbortController();
    multiPlanAbortRef.current = ac;
    setMultiPlanLoading(true);
    const res = await previewLingtuMultiPlan(
      origin,
      {
        waypoints: points,
        closedLoop: options?.closedLoop,
        optimizeOrder: options?.optimizeOrder,
      },
      transport,
      { signal: ac.signal },
    );
    if (!mountedRef.current || multiPlanSeqRef.current !== seq || ac.signal.aborted) return null;
    setMultiPlanLoading(false);
    if (!res.supported) {
      multiPlanApiSupportedRef.current = false;
      setMultiPlanPreview(null);
      return null;
    }
    setMultiPlanPreview(res);
    return res;
  }, [available, clearMultiPlanPreview, origin, transport]);

  const optimizeRouteOrder = useCallback(<T extends { x: number; y: number; z?: number | null }>(
    points: readonly T[],
    closedLoop = false,
  ): T[] => (
    optimizeWaypointOrder(points, robotPose, closedLoop)
  ), [robotPose]);

  const startWaypointMission = useCallback(async (input: {
    waypoints: readonly LingtuWaypointDraftPoint[];
    loopMode?: LingtuWaypointLoopMode;
    loopCount?: number;
    failurePolicy?: LingtuWaypointFailurePolicy;
    maxRetries?: number;
    defaultSpeedMps?: number | null;
    optimizeOrder?: boolean;
  }): Promise<LingtuWaypointMissionAck> => {
    if (!available || !origin) return { ok: false, supported: true, message: '导航服务未就绪' };
    if (estopActive) {
      const msg = '急停已锁定，请先解除急停';
      setNavError(msg);
      onNoticeRef.current?.(msg);
      return { ok: false, supported: true, message: msg };
    }
    setBusy(true);
    setNavError(null);
    try {
      const ack = await startLingtuWaypointMission(
        origin,
        {
          ...input,
          defaultSpeedMps: input.defaultSpeedMps ?? NAV_SPEED_PRESETS[speedPreset].mps,
        },
        transport,
      );
      if (!mountedRef.current) return ack;
      if (!ack.supported) {
        waypointApiSupportedRef.current = false;
      }
      if (ack.ok) {
        clearMultiPlanPreview();
        clearPreview();
        if (ack.mission) setWaypointMission(ack.mission);
        const [status, path] = await Promise.all([
          readLingtuNavigationStatus(origin, transport),
          readLingtuActivePath(origin, transport),
        ]);
        if (mountedRef.current) {
          if (status) setNavStatus(status);
          if (path) setActivePath(path);
        }
        onNoticeRef.current?.(ack.message);
      } else if (ack.supported) {
        setNavError(ack.message);
        onNoticeRef.current?.(ack.message);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, clearMultiPlanPreview, clearPreview, estopActive, origin, speedPreset, transport]);

  const appendWaypoint = useCallback(async (
    point: { x: number; y: number; z?: number | null; yaw?: number | null },
  ): Promise<LingtuWaypointMissionAck> => {
    if (!available || !origin) return { ok: false, supported: true, message: '导航服务未就绪' };
    if (estopActive) {
      const msg = '急停已锁定，请先解除急停';
      onNoticeRef.current?.(msg);
      return { ok: false, supported: true, message: msg };
    }
    setBusy(true);
    try {
      const ack = await appendLingtuWaypoints(
        origin,
        [{
          x: point.x,
          y: point.y,
          ...(typeof point.z === 'number' && Number.isFinite(point.z) ? { z: point.z } : {}),
          yaw: point.yaw ?? null,
          passThrough: false,
        }],
        { passThrough: false },
        transport,
      );
      if (mountedRef.current) {
        if (ack.mission) setWaypointMission(ack.mission);
        onNoticeRef.current?.(ack.message);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, estopActive, origin, transport]);

  const skipWaypoint = useCallback(async () => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await skipLingtuWaypoint(origin, 'operator_skip', transport);
      if (mountedRef.current) {
        if (ack.mission) setWaypointMission(ack.mission);
        onNoticeRef.current?.(ack.message);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, origin, transport]);

  const jumpToWaypoint = useCallback(async (index: number) => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await jumpLingtuWaypoint(origin, index, 'operator_jump', transport);
      if (mountedRef.current) {
        if (ack.mission) setWaypointMission(ack.mission);
        onNoticeRef.current?.(ack.message);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, origin, transport]);

  const pauseWaypointMission = useCallback(async () => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await pauseLingtuWaypointMission(origin, 'operator_pause', transport);
      if (mountedRef.current) {
        if (ack.mission) setWaypointMission(ack.mission);
        onNoticeRef.current?.(ack.message);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, origin, transport]);

  const resumeWaypointMission = useCallback(async () => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await resumeLingtuWaypointMission(origin, 'operator_resume', transport);
      if (mountedRef.current) {
        if (ack.mission) setWaypointMission(ack.mission);
        onNoticeRef.current?.(ack.message);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, origin, transport]);

  const cancelWaypointMission = useCallback(async (reason = 'operator_cancel') => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await cancelLingtuWaypointMission(origin, reason, transport);
      await releaseLingtuLease(origin, DEFAULT_NAV_CLIENT_ID, transport);
      if (mountedRef.current) {
        setWaypointMission(ack.mission && ack.mission.active ? ack.mission : null);
        setActivePath({ points: [], localPoints: [], goal: null });
        if (ack.ok) onNoticeRef.current?.(ack.message);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, origin, transport]);

  const startInspectionRoute = useCallback(async (
    route: LingtuInspectionRoute,
    overrides?: { loopMode?: LingtuWaypointLoopMode; failurePolicy?: LingtuWaypointFailurePolicy },
  ): Promise<LingtuNavActionAck> => {
    if (!available || !origin) return { ok: false, message: '导航服务未就绪' };
    if (estopActive) {
      const msg = '急停已锁定，请先解除急停';
      onNoticeRef.current?.(msg);
      return { ok: false, message: msg };
    }
    // Prefer native continuous waypoint engine when supported; transparently fall back to legacy inspection task on 404/405/501.
    if (waypointApiSupportedRef.current && route.points.length > 0) {
      const loopMode: LingtuWaypointLoopMode = overrides?.loopMode
        ?? route.loopMode
        ?? (route.loopCount === 0 || route.loopCount > 1 ? 'loop' : 'once');
      const failurePolicy: LingtuWaypointFailurePolicy = overrides?.failurePolicy
        ?? (route.failurePolicy === 'skip' || route.failurePolicy === 'retry' ? route.failurePolicy : 'stop');
      const wpAck = await startWaypointMission({
        waypoints: route.points.map((pt, idx) => ({
          id: pt.id,
          label: pt.label ?? String(idx + 1),
          x: pt.x,
          y: pt.y,
          z: pt.z,
          yaw: pt.yaw,
          tolerance: pt.tolerance,
          dwell: pt.dwell,
          passThrough: pt.passThrough,
          maxSpeedMps: pt.maxSpeedMps ?? null,
          enabled: pt.enabled,
        })),
        loopMode,
        loopCount: route.loopCount,
        defaultSpeedMps: route.defaultSpeedMps ?? null,
        failurePolicy,
        maxRetries: route.maxRetries,
      });
      if (wpAck.ok || wpAck.supported) {
        return { ok: wpAck.ok, message: wpAck.message, taskId: wpAck.taskId };
      }
    }
    const mapId = route.mapId.trim() || (targetMapForAssets ?? '').trim();
    setBusy(true);
    try {
      const ack = await startLingtuInspectionTask(
        origin,
        { routeId: route.id, mapId, revision: route.revision },
        transport,
      );
      if (mountedRef.current) {
        onNoticeRef.current?.(ack.message);
        if (ack.ok) {
          const st = await readLingtuInspectionStatus(origin, transport);
          if (st && mountedRef.current) setInspectionStatus(st);
        }
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, estopActive, origin, startWaypointMission, targetMapForAssets, transport]);

  const saveAndStartInspectionRoute = useCallback(async (input: {
    id?: string;
    revision?: number;
    name: string;
    points: readonly LingtuWaypointDraftPoint[];
    loopMode?: LingtuWaypointLoopMode;
    loopCount?: number;
    defaultSpeedMps?: number | null;
    failurePolicy?: LingtuWaypointFailurePolicy;
    mapContentEpoch?: number | null;
  }): Promise<LingtuNavActionAck> => {
    const saved = await saveInspectionRoute(input);
    if (!saved.ok || !saved.route) {
      return { ok: false, message: saved.message };
    }
    return startInspectionRoute(saved.route, {
      loopMode: input.loopMode,
      failurePolicy: input.failurePolicy,
    });
  }, [saveInspectionRoute, startInspectionRoute]);

  const deleteMap = useCallback(async (mapName: string): Promise<LingtuServiceActionAck> => {
    if (!available || !origin) return { ok: false, supported: true, message: '服务未就绪' };
    setBusy(true);
    try {
      const ack = await deleteLingtuSavedMap(origin, mapName, {}, transport);
      if (mountedRef.current) {
        onNoticeRef.current?.(ack.message);
        if (ack.ok) void onMapEpochMutatedRef.current?.();
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, origin, transport]);

  const renameMap = useCallback(async (oldName: string, newName: string): Promise<LingtuServiceActionAck> => {
    if (!available || !origin) return { ok: false, supported: true, message: '服务未就绪' };
    setBusy(true);
    try {
      const ack = await renameLingtuSavedMap(origin, oldName, newName, {}, transport);
      if (mountedRef.current) {
        onNoticeRef.current?.(ack.message);
        if (ack.ok) void onMapEpochMutatedRef.current?.();
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, origin, transport]);

  const saveBlackbox = useCallback(async (note = 'operator_mark'): Promise<LingtuBlackboxSaveAck> => {
    if (!available || !origin) return { ok: false, supported: true, message: '服务未就绪' };
    setBusy(true);
    try {
      const ack = await saveLingtuBlackbox(origin, { note }, transport);
      if (mountedRef.current) {
        if (!ack.supported) setBlackboxSupported(false);
        onNoticeRef.current?.(ack.message);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, origin, transport]);

  const startFollow = useCallback(async (options?: {
    target?: string;
    targetId?: string;
    requireConfirmation?: boolean;
  }): Promise<LingtuFollowActionAck> => {
    if (!available || !origin) return { ok: false, supported: true, message: '服务未就绪' };
    if (estopActive) {
      const msg = '请先解除急停';
      onNoticeRef.current?.(msg);
      return { ok: false, supported: true, message: msg };
    }
    setBusy(true);
    try {
      const ack = await startLingtuFollow(origin, options, transport);
      if (mountedRef.current) {
        if (!ack.supported) {
          followApiSupportedRef.current = false;
        }
        if (ack.status) {
          setFollowStatus(ack.status);
        } else if (ack.supported) {
          const refreshed = await readLingtuFollowStatus(origin, transport);
          if (mountedRef.current) setFollowStatus(refreshed);
        }
        onNoticeRef.current?.(ack.message);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, estopActive, origin, transport]);

  const stopFollow = useCallback(async (reason = 'operator_stop_follow'): Promise<LingtuFollowActionAck> => {
    if (!available || !origin) return { ok: false, supported: true, message: '服务未就绪' };
    setBusy(true);
    try {
      const ack = await stopLingtuFollow(
        origin,
        {
          followTaskId: followStatus?.followTaskId ?? null,
          productSessionId: followStatus?.productSessionId ?? null,
          reason,
        },
        transport,
      );
      if (mountedRef.current) {
        if (!ack.supported) {
          followApiSupportedRef.current = false;
        } else {
          const refreshed = await readLingtuFollowStatus(origin, transport);
          if (mountedRef.current) setFollowStatus(refreshed);
        }
        onNoticeRef.current?.(ack.message);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, followStatus?.followTaskId, followStatus?.productSessionId, origin, transport]);

  const startExploration = useCallback(async (): Promise<LingtuNavActionAck> => {
    if (!available || !origin) return { ok: false, message: '导航服务未就绪' };
    if (estopActive) {
      const msg = '急停已锁定，请先解除急停';
      onNoticeRef.current?.(msg);
      return { ok: false, message: msg };
    }
    setBusy(true);
    try {
      const ack = await startLingtuExploration(origin, { mapId: targetMapForAssets }, transport);
      if (mountedRef.current) {
        onNoticeRef.current?.(ack.message);
        const st = await readLingtuExplorationStatus(origin, transport);
        if (st && mountedRef.current) setExplorationStatus(st);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, estopActive, origin, targetMapForAssets, transport]);

  const stopExploration = useCallback(async (reason = 'operator_stop_exploration'): Promise<LingtuNavActionAck> => {
    if (!available || !origin) return { ok: false, message: '导航服务未就绪' };
    setBusy(true);
    try {
      const ack = await stopLingtuExploration(origin, reason, transport);
      if (mountedRef.current) {
        setDirectedExploreTarget(null);
        onNoticeRef.current?.(ack.message);
        const st = await readLingtuExplorationStatus(origin, transport);
        if (st && mountedRef.current) setExplorationStatus(st);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, origin, transport]);

  const steerExploration = useCallback(async (
    target: { x: number; y: number; z?: number | null; ttlS?: number },
  ): Promise<LingtuNavActionAck> => {
    if (!available || !origin) return { ok: false, message: '导航服务未就绪' };
    if (estopActive) {
      const msg = '急停已锁定，请先解除急停';
      onNoticeRef.current?.(msg);
      return { ok: false, message: msg };
    }
    setBusy(true);
    try {
      const explicitZ = typeof target.z === 'number' && Number.isFinite(target.z) ? target.z : null;
      const ttlS = typeof target.ttlS === 'number' && Number.isFinite(target.ttlS) ? target.ttlS : 30;
      const ack = await sendLingtuDirectedExploration(
        origin,
        { x: target.x, y: target.y, ...(explicitZ !== null ? { z: explicitZ } : {}), ttlS },
        transport,
      );
      if (mountedRef.current) {
        if (ack.ok) setDirectedExploreTarget({ x: target.x, y: target.y, ...(explicitZ !== null ? { z: explicitZ } : {}), ttlS });
        onNoticeRef.current?.(ack.message);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, estopActive, origin, transport]);

  const clearDirectedExploration = useCallback(async (): Promise<LingtuNavActionAck> => {
    if (!available || !origin) return { ok: false, message: '导航服务未就绪' };
    setBusy(true);
    try {
      const ack = await clearLingtuDirectedExploration(origin, 'operator_clear_directed', transport);
      if (mountedRef.current) {
        if (ack.ok) setDirectedExploreTarget(null);
        onNoticeRef.current?.(ack.message);
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, origin, transport]);

  const removeInspectionRoute = useCallback(async (routeId: string) => {
    if (!available || !origin) return { ok: false, message: '导航服务未就绪' } as LingtuNavActionAck;
    const ack = await deleteLingtuInspectionRoute(origin, routeId, targetMapForAssets, transport);
    if (mountedRef.current) {
      onNoticeRef.current?.(ack.message);
      if (ack.ok && targetMapForAssets) void refreshMapAssets(targetMapForAssets);
    }
    return ack;
  }, [available, origin, refreshMapAssets, targetMapForAssets, transport]);

  const pauseInspection = useCallback(async () => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await pauseLingtuInspectionTask(origin, inspectionStatus?.taskId, 'operator_pause', transport);
      if (mountedRef.current) {
        onNoticeRef.current?.(ack.message);
        const st = await readLingtuInspectionStatus(origin, transport);
        if (st && mountedRef.current) setInspectionStatus(st);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, inspectionStatus?.taskId, origin, transport]);

  const resumeInspection = useCallback(async () => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await resumeLingtuInspectionTask(origin, inspectionStatus?.taskId, 'operator_resume', transport);
      if (mountedRef.current) {
        onNoticeRef.current?.(ack.message);
        const st = await readLingtuInspectionStatus(origin, transport);
        if (st && mountedRef.current) setInspectionStatus(st);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, inspectionStatus?.taskId, origin, transport]);

  const cancelInspection = useCallback(async (reason = 'operator_cancel') => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await cancelLingtuInspectionTask(origin, inspectionStatus?.taskId, reason, transport);
      await releaseLingtuLease(origin, DEFAULT_NAV_CLIENT_ID, transport);
      if (mountedRef.current) {
        onNoticeRef.current?.(ack.message);
        const st = await readLingtuInspectionStatus(origin, transport);
        if (st && mountedRef.current) setInspectionStatus(st);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [available, inspectionStatus?.taskId, origin, transport]);

  const emergencyStopNav = useCallback(async (reason = 'operator estop') => {
    if (!origin) return;
    await Promise.all([
      stopLingtuMotionAndNav(origin, navStatus?.taskId, reason, DEFAULT_NAV_CLIENT_ID, transport),
      waypointMission?.active
        ? cancelLingtuWaypointMission(origin, reason, transport)
        : Promise.resolve(null),
      inspectionStatus?.taskId
        ? cancelLingtuInspectionTask(origin, inspectionStatus.taskId, reason, transport)
        : Promise.resolve(null),
      explorationStatus?.exploring
        ? stopLingtuExploration(origin, reason, transport)
        : Promise.resolve(null),
      followStatus?.active
        ? stopLingtuFollow(origin, {
          followTaskId: followStatus.followTaskId,
          productSessionId: followStatus.productSessionId,
          reason,
        }, transport)
        : Promise.resolve(null),
    ]);
    if (mountedRef.current) {
      setActivePath({ points: [], localPoints: [], goal: null });
      setWaypointMission(prev => (prev?.active ? null : prev));
      setDirectedExploreTarget(null);
      setFollowStatus(prev => (prev?.active ? { ...prev, active: false, state: 'idle', mode: 'idle', label: '跟随待机', tone: 'idle' } : prev));
    }
  }, [explorationStatus?.exploring, followStatus?.active, followStatus?.followTaskId, followStatus?.productSessionId, inspectionStatus?.taskId, navStatus?.taskId, origin, transport, waypointMission?.active]);

  const avoidanceCue: LingtuAvoidanceCue | null = useMemo(
    () => formatAvoidanceCue(
      avoidSnapshot,
      mode === 'teleop_avoid' || mode === 'nav' || mode === 'explore',
    ),
    [avoidSnapshot, mode],
  );

  const liveScanPoints = avoidSnapshot?.liveScanPoints ?? EMPTY_SCAN_POINTS;
  const glassWalls = avoidSnapshot?.glassWalls ?? EMPTY_GLASS_WALLS;
  const followSupported = Boolean(
    followStatus?.supported && (followStatus.available || followStatus.detectorReady || followStatus.active),
  );
  const followActive = Boolean(followStatus?.active);

  const taskActive = navStatus?.taskState === 'PLANNING'
    || navStatus?.taskState === 'EXECUTING'
    || navStatus?.taskState === 'PAUSED'
    || navStatus?.taskState === 'RECOVERING';
  const inspectionActive = Boolean(inspectionStatus?.active);
  const waypointMissionActive = Boolean(waypointMission?.active);
  const exploring = Boolean(explorationStatus?.exploring);
  const hasActiveTask = taskActive || waypointMissionActive || inspectionActive || exploring || followActive;

  // Renew control lease every 60s while any autonomous task is active (prevents 180s TTL expiry).
  useEffect(() => {
    if (!available || !appActive || !origin || !hasActiveTask) return;
    let cancelled = false;
    const timer = setInterval(() => {
      if (cancelled) return;
      void renewLingtuLease(origin, DEFAULT_NAV_CLIENT_ID, 180, transport);
    }, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [appActive, available, hasActiveTask, origin, transport]);

  return useMemo(() => ({
    navStatus,
    taskActive,
    activePath,
    avoidSnapshot,
    avoidanceCue,
    localizationDiag,
    liveScanPoints,
    glassWalls,
    followStatus,
    followSupported,
    followActive,
    blackboxSupported,
    sseConnected,
    speedPreset,
    previewTarget,
    previewResult,
    previewLoading,
    multiPlanPreview,
    multiPlanLoading,
    noGoZones,
    pois,
    poisLoading,
    inspectionRoutes,
    inspectionStatus,
    inspectionActive,
    inspectionSchedules,
    inspectionReports,
    inspectionEvidenceCount,
    waypointMission,
    waypointMissionActive,
    explorationStatus,
    exploring,
    directedExploreTarget,
    busy,
    relocalizing,
    navError,
    refreshMapAssets,
    clearPreview,
    pickNavigationPoint,
    confirmGoToPreview,
    goToPoi,
    saveCurrentAsPoi,
    savePointAsPoi,
    removePoi,
    saveNoGoZone,
    removeNoGoZone,
    deleteMap,
    renameMap,
    saveBlackbox,
    startFollow,
    stopFollow,
    pauseTask,
    resumeTask,
    cancelTask,
    setSpeedPreset,
    previewMultiPlan,
    clearMultiPlanPreview,
    optimizeRouteOrder,
    startWaypointMission,
    appendWaypoint,
    skipWaypoint,
    jumpToWaypoint,
    pauseWaypointMission,
    resumeWaypointMission,
    cancelWaypointMission,
    saveInspectionRoute,
    saveAndStartInspectionRoute,
    startInspectionRoute,
    removeInspectionRoute,
    pauseInspection,
    resumeInspection,
    cancelInspection,
    startExploration,
    stopExploration,
    steerExploration,
    clearDirectedExploration,
    runGlobalRelocalize,
    submitManualInitialPose,
    emergencyStopNav,
  }), [
    activePath,
    appendWaypoint,
    avoidSnapshot,
    avoidanceCue,
    blackboxSupported,
    busy,
    cancelInspection,
    cancelTask,
    cancelWaypointMission,
    clearDirectedExploration,
    clearMultiPlanPreview,
    clearPreview,
    confirmGoToPreview,
    deleteMap,
    directedExploreTarget,
    emergencyStopNav,
    explorationStatus,
    exploring,
    followActive,
    followStatus,
    followSupported,
    glassWalls,
    goToPoi,
    inspectionActive,
    inspectionEvidenceCount,
    inspectionReports,
    inspectionRoutes,
    inspectionSchedules,
    inspectionStatus,
    jumpToWaypoint,
    liveScanPoints,
    localizationDiag,
    multiPlanLoading,
    multiPlanPreview,
    navError,
    navStatus,
    noGoZones,
    optimizeRouteOrder,
    pauseInspection,
    pauseTask,
    pauseWaypointMission,
    pickNavigationPoint,
    pois,
    poisLoading,
    previewLoading,
    previewMultiPlan,
    previewResult,
    previewTarget,
    refreshMapAssets,
    relocalizing,
    removeInspectionRoute,
    removeNoGoZone,
    removePoi,
    renameMap,
    resumeInspection,
    resumeTask,
    resumeWaypointMission,
    runGlobalRelocalize,
    saveAndStartInspectionRoute,
    saveBlackbox,
    saveCurrentAsPoi,
    saveInspectionRoute,
    saveNoGoZone,
    savePointAsPoi,
    setSpeedPreset,
    skipWaypoint,
    speedPreset,
    sseConnected,
    startExploration,
    startFollow,
    startInspectionRoute,
    startWaypointMission,
    steerExploration,
    stopExploration,
    stopFollow,
    submitManualInitialPose,
    taskActive,
    waypointMission,
    waypointMissionActive,
  ]);
}

export type LingtuNavigationController = ReturnType<typeof useLingtuNavigation>;
