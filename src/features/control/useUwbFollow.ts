import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { requireOptionalNativeModule } from 'expo-modules-core';

import { isPrivateLanOrLoopbackHost } from '../../services/directFirmwareOtaCore';
import {
  calibrateUwbFollow,
  createUwbFetchTransport,
  formatUwbFollowLabel,
  readUwbFollowStatus,
  resolveUwbFollowOrigin,
  startUwbFollow,
  stopUwbFollow,
  type UwbFollowMode,
  type UwbFollowSnapshot,
  type UwbFollowTransport,
} from '../../services/uwbFollow';

type NativeLanRequestModule = {
  lanRequest?: (
    method: 'GET' | 'POST',
    url: string,
    jsonBody: string | null,
    timeoutMs: number | null,
  ) => Promise<{ status: number; body: string }>;
};

const nativeCache = requireOptionalNativeModule<NativeLanRequestModule>('DosoFirmwareCache');

const IDLE_POLL_MS = 2_500;
const ACTIVE_POLL_MS = 450;

function createPlatformTransport(): UwbFollowTransport {
  const fetchTransport = createUwbFetchTransport();
  if (!nativeCache?.lanRequest) return fetchTransport;
  const lanRequest = nativeCache.lanRequest.bind(nativeCache);
  return (method, url, jsonBody, timeoutMs) => {
    try {
      const host = new URL(url).hostname;
      if (isPrivateLanOrLoopbackHost(host)) {
        return lanRequest(method, url, jsonBody, timeoutMs);
      }
    } catch {
      // Fall through to fetch transport.
    }
    return fetchTransport(method, url, jsonBody, timeoutMs);
  };
}

export type UseUwbFollowOptions = Readonly<{
  appActive: boolean;
  connected: boolean;
  host?: string | null;
  onNotice?: (message: string) => void;
}>;

export type UwbFollowController = Readonly<{
  available: boolean;
  origin: string | null;
  state: UwbFollowSnapshot | null;
  label: string;
  tone: 'normal' | 'active' | 'warn';
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  busy: boolean;
  selectedMode: UwbFollowMode;
  setSelectedMode: (mode: UwbFollowMode) => void;
  startFollow: (mode?: UwbFollowMode) => Promise<void>;
  stopFollow: () => Promise<void>;
  calibrate: () => Promise<void>;
  onEstop: () => void;
  onManualTakeover: () => void;
}>;

export function useUwbFollow(options: UseUwbFollowOptions): UwbFollowController {
  const { appActive, connected, host, onNotice } = options;
  const origin = useMemo(() => resolveUwbFollowOrigin({ host }), [host]);
  const transport = useMemo(() => createPlatformTransport(), []);

  const [state, setState] = useState<UwbFollowSnapshot | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selectedMode, setSelectedMode] = useState<UwbFollowMode>('full');

  const mountedRef = useRef(true);
  const stateRef = useRef<UwbFollowSnapshot | null>(null);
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
    const next = await readUwbFollowStatus(currentOrigin, transport);
    if (!mountedRef.current || originRef.current !== currentOrigin) return;
    setState(next);
    if (!next) {
      setPanelOpen(false);
    } else if (next.enabled) {
      setSelectedMode(next.mode);
    }
  }, [transport]);

  const fastPoll = Boolean(panelOpen || state?.enabled);

  useEffect(() => {
    if (!origin || !connected) {
      setState(null);
      setPanelOpen(false);
      return;
    }
    if (!appActive) return;

    void refreshState();
    const intervalMs = fastPoll ? ACTIVE_POLL_MS : IDLE_POLL_MS;
    const timer = setInterval(() => {
      void refreshState();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [appActive, connected, fastPoll, origin, refreshState]);

  const startFollow = useCallback(async (modeArg?: UwbFollowMode) => {
    const currentOrigin = originRef.current;
    if (!currentOrigin || busyRef.current) return;
    const targetMode = modeArg ?? selectedMode;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await startUwbFollow(currentOrigin, targetMode, transport);
      if (!mountedRef.current || originRef.current !== currentOrigin) return;
      if (res.ok) {
        if (res.state) setState(res.state);
        setSelectedMode(targetMode);
        onNoticeRef.current?.(targetMode === 'yaw_only' ? '已开启UWB纯转头' : '已开启UWB低速跟随');
        void refreshState();
      } else {
        onNoticeRef.current?.(res.message);
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [refreshState, selectedMode, transport]);

  const stopFollow = useCallback(async () => {
    const currentOrigin = originRef.current;
    if (!currentOrigin || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await stopUwbFollow(currentOrigin, transport);
      if (!mountedRef.current || originRef.current !== currentOrigin) return;
      if (res.ok) {
        if (res.state) setState(res.state);
        onNoticeRef.current?.('已停止UWB跟随');
        void refreshState();
      } else {
        onNoticeRef.current?.(res.message);
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [refreshState, transport]);

  const calibrate = useCallback(async () => {
    const currentOrigin = originRef.current;
    if (!currentOrigin || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await calibrateUwbFollow(currentOrigin, 1.0, transport);
      if (!mountedRef.current || originRef.current !== currentOrigin) return;
      if (res.ok) {
        if (res.state) setState(res.state);
        onNoticeRef.current?.('已完成正前方1米校零');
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
    const currentState = stateRef.current;
    if (!currentOrigin || !currentState?.enabled) return;
    setState(prev => (prev ? { ...prev, enabled: false, state: 'idle' } : prev));
    void stopUwbFollow(currentOrigin, transport).catch(() => undefined);
  }, [transport]);

  const onManualTakeover = useCallback(() => {
    const currentOrigin = originRef.current;
    const currentState = stateRef.current;
    if (!currentOrigin || !currentState?.enabled) return;
    if (takeoverInFlightRef.current) return;
    takeoverInFlightRef.current = true;
    setState(prev => (prev ? { ...prev, enabled: false, state: 'preempted' } : prev));
    void stopUwbFollow(currentOrigin, transport)
      .then(res => {
        if (!mountedRef.current || originRef.current !== currentOrigin) return;
        if (res.ok && res.state) setState(res.state);
        onNoticeRef.current?.('已退出UWB跟随，切回手动');
      })
      .finally(() => {
        takeoverInFlightRef.current = false;
      });
  }, [transport]);

  const label = formatUwbFollowLabel(state);
  const tone: 'normal' | 'active' | 'warn' = state?.enabled
    ? (state.signalFresh ? 'active' : 'warn')
    : state?.state === 'preempted' || Boolean(state?.lastError)
      ? 'warn'
      : 'normal';

  return {
    available: state !== null,
    origin,
    state,
    label,
    tone,
    panelOpen,
    setPanelOpen,
    busy,
    selectedMode,
    setSelectedMode,
    startFollow,
    stopFollow,
    calibrate,
    onEstop,
    onManualTakeover,
  };
}
