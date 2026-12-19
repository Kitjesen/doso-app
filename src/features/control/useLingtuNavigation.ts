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
  cancelLingtuInspectionTask,
  cancelLingtuTask,
  DEFAULT_NAV_CLIENT_ID,
  deleteLingtuInspectionRoute,
  deleteLingtuPoi,
  dispatchLingtuGoal,
  formatAvoidanceCue,
  NAV_SPEED_PRESETS,
  pauseLingtuInspectionTask,
  pauseLingtuTask,
  previewLingtuGoal,
  readLingtuActivePath,
  readLingtuAvoidanceSnapshot,
  readLingtuInspectionRoutes,
  readLingtuInspectionStatus,
  readLingtuNavigationStatus,
  readLingtuNoGoZones,
  readLingtuPois,
  releaseLingtuLease,
  resumeLingtuInspectionTask,
  resumeLingtuTask,
  saveLingtuInspectionRoute,
  saveLingtuPoi,
  sendLingtuInitialPose,
  setLingtuTaskSpeedLimit,
  startLingtuInspectionTask,
  stopLingtuMotionAndNav,
  triggerLingtuGlobalRelocalize,
  type LingtuActivePath,
  type LingtuAvoidanceCue,
  type LingtuAvoidanceSnapshot,
  type LingtuGoalPreview,
  type LingtuInspectionRoute,
  type LingtuInspectionRouteAck,
  type LingtuInspectionStatus,
  type LingtuNavActionAck,
  type LingtuNavGoal,
  type LingtuNavPoint,
  type LingtuNavSpeedPreset,
  type LingtuNavStatus,
  type LingtuNoGoZone,
  type LingtuPoi,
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
          'x-client-id': DEFAULT_NAV_CLIENT_ID,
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
        if (nativeCache.lanRequest && method !== 'PUT') {
          return nativeCache.lanRequest(method, url, jsonBody, timeoutMs);
        }
      }
    } catch {
      // Fall through to standard fetch.
    }
    return fetchTransport(method, url, jsonBody, timeoutMs, options);
  };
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
  onNotice?: (message: string) => void;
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
  onNotice,
}: UseLingtuNavigationOptions) {
  const transport = useMemo(
    () => injectedTransport ?? createNavPlatformTransport(),
    [injectedTransport],
  );
  const mountedRef = useRef(true);
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;

  const [navStatus, setNavStatus] = useState<LingtuNavStatus | null>(null);
  const [activePath, setActivePath] = useState<LingtuActivePath>({ points: [], localPoints: [], goal: null });
  const [avoidSnapshot, setAvoidSnapshot] = useState<LingtuAvoidanceSnapshot | null>(null);

  const [speedPreset, setSpeedPresetState] = useState<LingtuNavSpeedPreset>('normal');
  const [previewTarget, setPreviewTarget] = useState<LingtuNavGoal | null>(null);
  const [previewResult, setPreviewResult] = useState<LingtuGoalPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [noGoZones, setNoGoZones] = useState<readonly LingtuNoGoZone[]>([]);
  const [pois, setPois] = useState<readonly LingtuPoi[]>([]);
  const [poisLoading, setPoisLoading] = useState(false);
  const [inspectionRoutes, setInspectionRoutes] = useState<readonly LingtuInspectionRoute[]>([]);
  const [inspectionStatus, setInspectionStatus] = useState<LingtuInspectionStatus | null>(null);

  const [busy, setBusy] = useState(false);
  const [relocalizing, setRelocalizing] = useState(false);
  const [navError, setNavError] = useState<string | null>(null);

  const previewSeqRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const sessionKeyRef = useRef('');
  const dismissedTaskIdsRef = useRef<Set<string>>(new Set());

  const applyInspectionStatus = useCallback((st: LingtuInspectionStatus | null) => {
    if (!st) return;
    if (st.taskId && dismissedTaskIdsRef.current.has(st.taskId)) {
      setInspectionStatus({ ...st, state: 'cancelled', active: false, paused: false });
      return;
    }
    setInspectionStatus(st);
  }, []);

  const targetMapForAssets = (selectedMapName ?? activeMapName ?? '').trim() || null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewAbortRef.current?.abort();
    };
  }, []);

  // Reset state cleanly when robot origin changes or gateway goes offline.
  useEffect(() => {
    const nextKey = available && origin ? origin : '';
    if (sessionKeyRef.current !== nextKey) {
      sessionKeyRef.current = nextKey;
      previewAbortRef.current?.abort();
      setNavStatus(null);
      setActivePath({ points: [], localPoints: [], goal: null });
      setAvoidSnapshot(null);
      setPreviewTarget(null);
      setPreviewResult(null);
      setPreviewLoading(false);
      setNoGoZones([]);
      setPois([]);
      setInspectionRoutes([]);
      setInspectionStatus(null);
      dismissedTaskIdsRef.current.clear();
      setNavError(null);
    }
  }, [available, origin]);

  // Poll navigation status + planned path + inspection task status when in nav mode or map is open.
  useEffect(() => {
    if (!available || !appActive || !origin) return;
    if (mode !== 'nav' && !mapOpen) return;

    let cancelled = false;
    const poll = async () => {
      const [status, path, inspStatus] = await Promise.all([
        readLingtuNavigationStatus(origin, transport),
        readLingtuActivePath(origin, transport),
        readLingtuInspectionStatus(origin, transport),
      ]);
      if (cancelled || !mountedRef.current) return;
      if (status) setNavStatus(status);
      if (path) setActivePath(path);
      if (inspStatus) applyInspectionStatus(inspStatus);
    };
    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 1_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [appActive, applyInspectionStatus, available, mapOpen, mode, origin, transport]);

  // Poll teleop_avoid / local avoidance snapshot when avoid or nav is active.
  useEffect(() => {
    if (!available || !appActive || !origin) {
      setAvoidSnapshot(null);
      return;
    }
    if (mode !== 'teleop_avoid' && mode !== 'nav') {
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
      return;
    }
    setPoisLoading(true);
    try {
      const [zones, loadedPois, loadedRoutes] = await Promise.all([
        readLingtuNoGoZones(origin, name, transport),
        readLingtuPois(origin, name, transport),
        readLingtuInspectionRoutes(origin, name, transport),
      ]);
      if (!mountedRef.current) return;
      setNoGoZones(zones);
      setPois(loadedPois);
      setInspectionRoutes(loadedRoutes);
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

  const pickNavigationPoint = useCallback(async (pt: { x: number; y: number; z?: number; yaw?: number | null }) => {
    if (!available || !origin) return;
    const seq = ++previewSeqRef.current;
    previewAbortRef.current?.abort();
    const ac = new AbortController();
    previewAbortRef.current = ac;

    const target: LingtuNavGoal = {
      x: pt.x,
      y: pt.y,
      z: typeof pt.z === 'number' && Number.isFinite(pt.z) ? pt.z : 0,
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

  const dispatchGoalTarget = useCallback(async (goal: { x: number; y: number; z?: number; yaw?: number | null }) => {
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
        z: robotPose.z ?? 0,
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
    if (!available || !origin || !navStatus?.taskId) return;
    if (navStatus.taskState !== 'EXECUTING' && navStatus.taskState !== 'PAUSED') return;
    const ack = await setLingtuTaskSpeedLimit(origin, navStatus.taskId, NAV_SPEED_PRESETS[preset].mps, transport);
    if (mountedRef.current) onNoticeRef.current?.(ack.message);
  }, [available, navStatus?.taskId, navStatus?.taskState, origin, transport]);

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
    name: string;
    points: readonly { x: number; y: number; z?: number | null; yaw?: number | null }[];
    loopCount?: number;
    mapContentEpoch?: number | null;
  }): Promise<LingtuInspectionRouteAck> => {
    const mapId = (targetMapForAssets ?? '').trim();
    if (!available || !origin || !mapId) {
      return { ok: false, message: '请先选定地图' };
    }
    setBusy(true);
    try {
      const ack = await saveLingtuInspectionRoute(
        origin,
        {
          name: input.name,
          mapId,
          mapContentEpoch: input.mapContentEpoch ?? activeMapContentEpoch ?? 0,
          loopCount: input.loopCount ?? 1,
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
  }, [activeMapContentEpoch, available, origin, refreshMapAssets, targetMapForAssets, transport]);

  const startInspectionRoute = useCallback(async (route: LingtuInspectionRoute): Promise<LingtuNavActionAck> => {
    if (!available || !origin) return { ok: false, message: '导航服务未就绪' };
    if (estopActive) {
      const msg = '急停已锁定，请先解除急停';
      onNoticeRef.current?.(msg);
      return { ok: false, message: msg };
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
          if (ack.taskId) dismissedTaskIdsRef.current.delete(ack.taskId);
          const st = await readLingtuInspectionStatus(origin, transport);
          if (st && mountedRef.current) applyInspectionStatus(st);
        }
      }
      return ack;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [applyInspectionStatus, available, estopActive, origin, targetMapForAssets, transport]);

  const saveAndStartInspectionRoute = useCallback(async (input: {
    name: string;
    points: readonly { x: number; y: number; z?: number | null; yaw?: number | null }[];
    loopCount?: number;
    mapContentEpoch?: number | null;
  }): Promise<LingtuNavActionAck> => {
    const saved = await saveInspectionRoute(input);
    if (!saved.ok || !saved.route) {
      return { ok: false, message: saved.message };
    }
    return startInspectionRoute(saved.route);
  }, [saveInspectionRoute, startInspectionRoute]);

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
        if (st && mountedRef.current) applyInspectionStatus(st);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [applyInspectionStatus, available, inspectionStatus?.taskId, origin, transport]);

  const resumeInspection = useCallback(async () => {
    if (!available || !origin) return;
    setBusy(true);
    try {
      const ack = await resumeLingtuInspectionTask(origin, inspectionStatus?.taskId, 'operator_resume', transport);
      if (mountedRef.current) {
        onNoticeRef.current?.(ack.message);
        const st = await readLingtuInspectionStatus(origin, transport);
        if (st && mountedRef.current) applyInspectionStatus(st);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [applyInspectionStatus, available, inspectionStatus?.taskId, origin, transport]);

  const cancelInspection = useCallback(async (reason = 'operator_cancel') => {
    if (!available || !origin) return;
    const targetTaskId = inspectionStatus?.taskId ?? null;
    setBusy(true);
    try {
      const ack = await cancelLingtuInspectionTask(origin, targetTaskId, reason, transport);
      await releaseLingtuLease(origin, DEFAULT_NAV_CLIENT_ID, transport);
      if (mountedRef.current) {
        if (ack.ok) {
          if (targetTaskId) dismissedTaskIdsRef.current.add(targetTaskId);
          setInspectionStatus(prev => (prev ? { ...prev, state: 'cancelled', active: false, paused: false } : null));
        }
        onNoticeRef.current?.(ack.message);
        const st = await readLingtuInspectionStatus(origin, transport);
        if (st && mountedRef.current) applyInspectionStatus(st);
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [applyInspectionStatus, available, inspectionStatus?.taskId, origin, transport]);

  const emergencyStopNav = useCallback(async (reason = 'operator estop') => {
    if (!origin) return;
    await Promise.all([
      stopLingtuMotionAndNav(origin, navStatus?.taskId, reason, DEFAULT_NAV_CLIENT_ID, transport),
      inspectionStatus?.taskId
        ? cancelLingtuInspectionTask(origin, inspectionStatus.taskId, reason, transport)
        : Promise.resolve(null),
    ]);
    if (mountedRef.current) {
      setActivePath({ points: [], localPoints: [], goal: null });
    }
  }, [inspectionStatus?.taskId, navStatus?.taskId, origin, transport]);

  const avoidanceCue: LingtuAvoidanceCue | null = useMemo(
    () => formatAvoidanceCue(avoidSnapshot, mode === 'teleop_avoid'),
    [avoidSnapshot, mode],
  );

  const taskActive = navStatus?.taskState === 'EXECUTING' || navStatus?.taskState === 'PAUSED';
  const inspectionActive = Boolean(inspectionStatus?.active);

  return useMemo(() => ({
    navStatus,
    taskActive,
    activePath,
    avoidSnapshot,
    avoidanceCue,
    speedPreset,
    previewTarget,
    previewResult,
    previewLoading,
    noGoZones,
    pois,
    poisLoading,
    inspectionRoutes,
    inspectionStatus,
    inspectionActive,
    busy,
    relocalizing,
    navError,
    refreshMapAssets,
    clearPreview,
    pickNavigationPoint,
    confirmGoToPreview,
    goToPoi,
    saveCurrentAsPoi,
    removePoi,
    pauseTask,
    resumeTask,
    cancelTask,
    setSpeedPreset,
    saveInspectionRoute,
    saveAndStartInspectionRoute,
    startInspectionRoute,
    removeInspectionRoute,
    pauseInspection,
    resumeInspection,
    cancelInspection,
    runGlobalRelocalize,
    submitManualInitialPose,
    emergencyStopNav,
  }), [
    activePath,
    avoidSnapshot,
    avoidanceCue,
    busy,
    cancelInspection,
    cancelTask,
    clearPreview,
    confirmGoToPreview,
    emergencyStopNav,
    goToPoi,
    inspectionActive,
    inspectionRoutes,
    inspectionStatus,
    navError,
    navStatus,
    noGoZones,
    pauseInspection,
    pauseTask,
    pickNavigationPoint,
    pois,
    poisLoading,
    previewLoading,
    previewResult,
    previewTarget,
    refreshMapAssets,
    relocalizing,
    removeInspectionRoute,
    removePoi,
    resumeInspection,
    resumeTask,
    runGlobalRelocalize,
    saveAndStartInspectionRoute,
    saveCurrentAsPoi,
    saveInspectionRoute,
    setSpeedPreset,
    speedPreset,
    startInspectionRoute,
    submitManualInitialPose,
    taskActive,
  ]);
}

export type LingtuNavigationController = ReturnType<typeof useLingtuNavigation>;
