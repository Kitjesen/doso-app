import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { requireOptionalNativeModule } from 'expo-modules-core';

import { isPrivateLanOrLoopbackHost } from '../../services/directFirmwareOtaCore';
import {
  createFetchTransport,
  formatLingtuModeLabel,
  isAutonomousLingtuMode,
  LINGTU_MODE_LABELS,
  readLingtuControlState,
  readLingtuMapNames,
  resetLingtuEstop,
  resolveLingtuOrigin,
  stopLingtuMode,
  switchLingtuMode,
  triggerLingtuEstop,
  type LingtuControlTransport,
  type LingtuModeSnapshot,
  type LingtuRuntimeMode,
} from '../../services/lingtuControl';

type NativeLanRequestModule = {
  lanRequest?: (
    method: 'GET' | 'POST',
    url: string,
    jsonBody: string | null,
    timeoutMs: number | null,
  ) => Promise<{ status: number; body: string }>;
};

const nativeCache = requireOptionalNativeModule<NativeLanRequestModule>('DosoFirmwareCache');

const POLL_INTERVAL_MS = 2_500;

function createPlatformTransport(): LingtuControlTransport {
  const fetchTransport = createFetchTransport();
  if (!nativeCache?.lanRequest) return fetchTransport;
  const lanRequest = nativeCache.lanRequest.bind(nativeCache);
  return (method, url, jsonBody, timeoutMs) => {
    try {
      const host = new URL(url).hostname;
      if (isPrivateLanOrLoopbackHost(host)) {
        return lanRequest(method, url, jsonBody, timeoutMs);
      }
    } catch {
      // Fall through to standard fetch.
    }
    return fetchTransport(method, url, jsonBody, timeoutMs);
  };
}

export type UseLingtuControlOptions = Readonly<{
  appActive: boolean;
  connected: boolean;
  endpoint?: string | null;
  host?: string | null;
  onNotice?: (message: string) => void;
}>;

export type LingtuControlController = Readonly<{
  available: boolean;
  origin: string | null;
  state: LingtuModeSnapshot | null;
  modeLabel: string;
  modeTone: 'normal' | 'active' | 'estop';
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  busy: boolean;
  maps: readonly string[];
  mapsLoading: boolean;
  pickingMap: boolean;
  setPickingMap: (picking: boolean) => void;
  refreshMaps: () => Promise<readonly string[]>;
  switchMode: (mode: LingtuRuntimeMode, mapName?: string | null) => Promise<void>;
  toggleAvoid: () => Promise<void>;
  stopMode: () => Promise<void>;
  onEstop: () => void;
  resetEstop: () => Promise<void>;
  onManualTakeover: () => void;
}>;

export function useLingtuControl(options: UseLingtuControlOptions): LingtuControlController {
  const { appActive, connected, endpoint, host, onNotice } = options;
  const origin = useMemo(
    () => resolveLingtuOrigin({ endpoint, host }),
    [endpoint, host],
  );
  const transport = useMemo(() => createPlatformTransport(), []);

  const [state, setState] = useState<LingtuModeSnapshot | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [maps, setMaps] = useState<readonly string[]>([]);
  const [mapsLoading, setMapsLoading] = useState(false);
  const [pickingMap, setPickingMap] = useState(false);

  const mountedRef = useRef(true);
  const stateRef = useRef<LingtuModeSnapshot | null>(null);
  const originRef = useRef<string | null>(origin);
  const busyRef = useRef(false);
  const takeoverInFlightRef = useRef(false);
  const onNoticeRef = useRef(onNotice);

  stateRef.current = state;
  originRef.current = origin;
  onNoticeRef.current = onNotice;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshState = useCallback(async () => {
    const currentOrigin = originRef.current;
    if (!currentOrigin) return;
    const next = await readLingtuControlState(currentOrigin, transport);
    if (!mountedRef.current || originRef.current !== currentOrigin) return;
    setState(next);
    if (!next) {
      setPanelOpen(false);
      setPickingMap(false);
    }
  }, [transport]);

  useEffect(() => {
    if (!origin || !connected) {
      setState(null);
      setPanelOpen(false);
      setPickingMap(false);
      setMaps([]);
      return;
    }
    if (!appActive) return;

    void refreshState();
    const timer = setInterval(() => {
      void refreshState();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [appActive, connected, origin, refreshState]);

  const refreshMaps = useCallback(async (): Promise<readonly string[]> => {
    const currentOrigin = originRef.current;
    if (!currentOrigin) return [];
    setMapsLoading(true);
    try {
      const next = await readLingtuMapNames(currentOrigin, transport);
      if (mountedRef.current && originRef.current === currentOrigin) {
        setMaps(next);
      }
      return next;
    } finally {
      if (mountedRef.current) setMapsLoading(false);
    }
  }, [transport]);

  const switchMode = useCallback(async (mode: LingtuRuntimeMode, mapName?: string | null) => {
    const currentOrigin = originRef.current;
    if (!currentOrigin || busyRef.current) return;

    const targetMap = mapName ?? (mode === 'nav' ? stateRef.current?.activeMap : null);
    if (mode === 'nav' && !targetMap) {
      setPickingMap(true);
      const list = await refreshMaps();
      if (mountedRef.current && list.length === 0) {
        onNoticeRef.current?.('暂无地图');
      }
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await switchLingtuMode(
        currentOrigin,
        mode,
        { mapName: targetMap ?? undefined },
        transport,
      );
      if (!mountedRef.current || originRef.current !== currentOrigin) return;
      if (res.ok) {
        if (res.state) setState(res.state);
        setPickingMap(false);
        onNoticeRef.current?.(`已切至${LINGTU_MODE_LABELS[mode]}`);
        void refreshState();
      } else {
        onNoticeRef.current?.(res.message);
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [refreshMaps, refreshState, transport]);

  const toggleAvoid = useCallback(async () => {
    const next: LingtuRuntimeMode = stateRef.current?.mode === 'teleop_avoid'
      ? 'teleop'
      : 'teleop_avoid';
    await switchMode(next);
  }, [switchMode]);

  const stopMode = useCallback(async () => {
    const currentOrigin = originRef.current;
    if (!currentOrigin || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await stopLingtuMode(currentOrigin, 'operator_stop', transport);
      if (!mountedRef.current || originRef.current !== currentOrigin) return;
      if (res.ok) {
        if (res.state) setState(res.state);
        setPickingMap(false);
        onNoticeRef.current?.('已停止');
        void refreshState();
      } else {
        onNoticeRef.current?.(res.message);
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [refreshState, transport]);

  const onEstop = useCallback(() => {
    const currentOrigin = originRef.current;
    if (!currentOrigin) return;
    setState(prev => (prev ? { ...prev, estopActive: true } : prev));
    // Fire both in parallel; never block or throw into Brainstem E-Stop.
    void Promise.all([
      triggerLingtuEstop(currentOrigin, transport),
      stopLingtuMode(currentOrigin, 'operator_estop', transport),
    ]).catch(() => undefined);
  }, [transport]);

  const resetEstop = useCallback(async () => {
    const currentOrigin = originRef.current;
    if (!currentOrigin || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await resetLingtuEstop(currentOrigin, transport);
      if (!mountedRef.current || originRef.current !== currentOrigin) return;
      if (res.ok) {
        onNoticeRef.current?.('已解除急停');
        await refreshState();
      } else {
        onNoticeRef.current?.(res.message);
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [refreshState, transport]);

  const onManualTakeover = useCallback(() => {
    const currentOrigin = originRef.current;
    const currentState = stateRef.current;
    if (!currentOrigin || !currentState || !isAutonomousLingtuMode(currentState.mode)) return;
    if (takeoverInFlightRef.current) return;
    takeoverInFlightRef.current = true;
    void stopLingtuMode(currentOrigin, 'operator_takeover', transport)
      .then(res => {
        if (!mountedRef.current || originRef.current !== currentOrigin) return;
        if (res.ok) {
          if (res.state) setState(res.state);
          onNoticeRef.current?.('已接管操控');
        }
      })
      .finally(() => {
        takeoverInFlightRef.current = false;
      });
  }, [transport]);

  const modeLabel = formatLingtuModeLabel(state?.mode, state?.estopActive);
  const modeTone: 'normal' | 'active' | 'estop' = state?.estopActive
    ? 'estop'
    : state && (state.mode === 'nav' || state.mode === 'explore' || state.mode === 'map')
      ? 'active'
      : 'normal';

  return {
    available: state !== null,
    origin,
    state,
    modeLabel,
    modeTone,
    panelOpen,
    setPanelOpen,
    busy,
    maps,
    mapsLoading,
    pickingMap,
    setPickingMap,
    refreshMaps,
    switchMode,
    toggleAvoid,
    stopMode,
    onEstop,
    resetEstop,
    onManualTakeover,
  };
}
