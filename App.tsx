import { setStatusBarHidden, setStatusBarStyle, StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, BackHandler, Keyboard, Modal, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { images } from './src/assets';
import { AppToast, ToastNotice } from './src/components/AppToast';
import { RobotMainNav, ROBOT_MAIN_NAV_LANDSCAPE_SPACE, type RobotMainTab } from './src/components/BottomNav';
import { LandscapeGuard } from './src/components/LandscapeGuard';
import { checkAndPromptAppUpdate, resumePendingApkInstall } from './src/features/app-update/promptAppUpdate';
import { useBrainstemControl } from './src/features/control/useBrainstemControl';
import { useBrainstemTelemetry } from './src/features/control/useBrainstemTelemetry';
import { useG20Input } from './src/features/control/useG20Input';
import { useRememberedBrainstemConnection } from './src/features/control/useRememberedBrainstemConnection';
import { useRobotHardwareStatus } from './src/features/control/useRobotHardwareStatus';
import {
  evaluateSsidPollTransition,
  INITIAL_SSID_POLL_STATE,
  pickAutoReacquireTarget,
  type SsidPollState,
} from './src/features/robot-lifecycle/autoReacquireRobot';
import { ROBOT_HOTSPOT_HOST } from './src/features/robot-lifecycle/robotHotspotRules';
import { saveRecentRobot } from './src/features/robot-lifecycle/recentRobotsStore';
import { createRobotDiagnosticsGateway } from './src/features/robot-lifecycle/robotDiagnosticsGateway';
import { useDirectRobotConnection } from './src/features/robot-lifecycle/useDirectRobotConnection';
import { wifiDiscoveryAdapter } from './src/features/robot-lifecycle/wifiDiscoveryAdapter';
import { useControlVideoReceiver } from './src/features/video/useControlVideoReceiver';
import { bindVideoOrigin, directVideoOrigin, videoTargetKey } from './src/features/video/videoBinding';
import { BleDiscoveryScreen } from './src/screens/BleDiscoveryScreen';
import { ControlScreen } from './src/screens/ControlScreen';
import { DataPrivacyScreen } from './src/screens/DataPrivacyScreen';
import { DeviceUnavailableScreen } from './src/screens/DeviceUnavailableScreen';
import { FirmwareUpdateScreen } from './src/screens/FirmwareUpdateScreen';
import { JointStatusScreen } from './src/screens/JointStatusScreen';
import { ProfileHub as ProfileScreen } from './src/screens/ProfileScreen';
import { RobotConnectionScreen } from './src/screens/RobotConnectionScreen';
import { VideoViewerScreen } from './src/screens/VideoViewerScreen';
import type { ConnectedRobotSummary, RobotDiscoveryConnectMeta } from './src/screens/WifiDiscoveryPanel';
import {
  getBrainstemLocalClientIdentity,
  isBrainstemGrpcAvailable,
  isBrainstemLanAvailable,
  isBrainstemLocalIdentityAvailable,
  validateBrainstemEndpoint,
  type BrainstemGrpcEndpoint,
} from './src/services/brainstemGrpc';
import { getBrainstemIntegrationReadiness } from './src/services/brainstemIntegrationReadiness';
import { describeDirectRobotConnection } from './src/services/directRobotConnection';
import {
  compareFirmwareVersions,
  fetchPublicStableFirmware,
  isReleaseNewerThanRobot,
  readRobotLocalOtaStatus,
  runRobotSafePrepSequence,
  type RobotLocalOtaProfile,
  type SafePrepStep,
} from './src/services/directFirmwareOta';
import { validateLingtuOrigin } from './src/services/lingtuReadOnly';
import { AppearanceControlContext, ThemePreferenceContext, useAppTheme } from './src/theme';
import type { AppStage } from './src/types';

const WORKSPACE_OWNER_KEY = 'local-workspace';
const THUNDER_R44_TOP_STUDIO = require('./assets/scene/thunder-r44-top.png');
const FSD_CHARCOAL_BG = '#141414';

const FSM_LABELS = {
  zero: '初始化',
  grounded: '落地',
  standing: '站立',
  walking: '行走',
  transitioning: '姿态切换中',
  damping: '软停中',
} as const;

function lastSeenLabel(value?: string | null) {
  if (!value) return '尚未同步';
  const elapsed = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return '时间待确认';
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} 小时前` : `${Math.floor(hours / 24)} 天前`;
}

const MemoStatusBar = memo(StatusBar);

export default function App() {
  const { colors: appColors, isDark } = useAppTheme();
  const { height: viewportHeight, width: viewportWidth } = useWindowDimensions();
  const isLandscape = viewportWidth > viewportHeight;
  const [webStageMode, setWebStageMode] = useState<'g20-16-9' | 'fill'>('fill');
  const TARGET_STAGE_ASPECT = 16 / 9;
  const useWebTargetStage = Platform.OS === 'web' && webStageMode === 'g20-16-9' && viewportWidth >= 640 && viewportHeight >= 360;
  const webStageWidth = useWebTargetStage ? Math.min(viewportWidth, Math.round(viewportHeight * TARGET_STAGE_ASPECT)) : viewportWidth;
  const webStageHeight = useWebTargetStage ? Math.min(viewportHeight, Math.round(webStageWidth / TARGET_STAGE_ASPECT)) : viewportHeight;
  const webTargetStage = useWebTargetStage ? { width: webStageWidth, height: webStageHeight } : undefined;
  const webHasLetterbox = Boolean(useWebTargetStage && (Math.abs(viewportWidth - webStageWidth) > 8 || Math.abs(viewportHeight - webStageHeight) > 8));
  const effectiveIsLandscape = webTargetStage ? webTargetStage.width > webTargetStage.height : isLandscape;
  const portraitGuardActive = viewportWidth > 0 && viewportHeight > 0 && !effectiveIsLandscape;
  const [androidPortraitSettled, setAndroidPortraitSettled] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android' || !portraitGuardActive) {
      setAndroidPortraitSettled(false);
      return undefined;
    }
    const timer = setTimeout(() => setAndroidPortraitSettled(true), 700);
    return () => clearTimeout(timer);
  }, [portraitGuardActive]);

  const [stage, setStage] = useState<AppStage>('control');
  const [openSettingsSignal, setOpenSettingsSignal] = useState(0);
  const [controlStatusCardOpen, setControlStatusCardOpen] = useState(false);
  const [robotConnectionVisible, setRobotConnectionVisible] = useState(false);
  const [dataPrivacyVisible, setDataPrivacyVisible] = useState(false);
  const [profileDeviceOpen, setProfileDeviceOpen] = useState(false);
  const [productTheme, setProductTheme] = useState<'light' | 'dark' | null>('dark');
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [, setLowLatencyMode] = useState(true);
  const handleLowLatencyChange = useCallback((enabled: boolean) => {
    setLowLatencyMode(enabled);
  }, []);
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const [firmwareUpdateBadge, setFirmwareUpdateBadge] = useState<string | null>(null);
  const [connectedRobotMeta, setConnectedRobotMeta] = useState<ConnectedRobotSummary | null>(null);
  const [robotOtaProfile, setRobotOtaProfile] = useState<RobotLocalOtaProfile | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appUpdateCheckBusy = useRef(false);
  const autoUpdatePromptedCodeRef = useRef<number | null>(null);
  const lastAutoUpdateOkAtRef = useRef(0);

  const workspaceTab: RobotMainTab = stage === 'control' ? 'control' : stage === 'joint-status' ? 'status' : 'settings';
  const isRobotWorkspace = stage === 'control' || stage === 'joint-status' || stage === 'main';

  const prepareControlExit = useRef<(() => () => void) | null>(null);
  const dismissControlOverlay = useRef<(() => boolean) | null>(null);
  const controlExitPending = useRef(false);
  const controlExitRevision = useRef(0);
  const robotDiagnosticsGateway = useMemo(() => createRobotDiagnosticsGateway({ nowMs: () => Date.now() }), []);

  const notify = useCallback((title: string, message: string, tone: ToastNotice['tone'] = 'success', durationMs: number | null = 3200) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice({ title, message, tone });
    noticeTimer.current = durationMs === null ? null : setTimeout(() => setNotice(null), durationMs);
  }, []);

  const handleCheckAppUpdate = useCallback(() => {
    if (appUpdateCheckBusy.current) return;
    appUpdateCheckBusy.current = true;
    void checkAndPromptAppUpdate({
      onStatus: label => {
        if (label.startsWith('下载中') || label === '请允许安装后返回' || label === '正在安装') {
          notify('应用更新', label, 'info', label.startsWith('下载中') ? null : 3200);
        }
      },
      onDownloadError: () => {
        notify('应用更新', '下载失败', 'error');
      },
    })
      .then(info => {
        if (!info?.updateAvailable) {
          notify('应用更新', '已是最新', 'info');
        }
      })
      .catch(() => {
        notify('应用更新', '检查失败', 'error');
      })
      .finally(() => {
        appUpdateCheckBusy.current = false;
      });
  }, [notify]);

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    let cancelled = false;
    let prevAppState = AppState.currentState;
    const runSilentCheck = () => {
      if (cancelled || appUpdateCheckBusy.current) return;
      if (Date.now() - lastAutoUpdateOkAtRef.current < 60_000) return;
      appUpdateCheckBusy.current = true;
      void checkAndPromptAppUpdate({
        shouldPrompt: (info) => Boolean(info.forceUpdate || autoUpdatePromptedCodeRef.current !== info.versionCode),
        onStatus: label => {
          if (!cancelled && (label.startsWith('下载中') || label === '请允许安装后返回' || label === '正在安装')) {
            notify('应用更新', label, 'info', label.startsWith('下载中') ? null : 3200);
          }
        },
        onAvailable: (info) => {
          if (info?.updateAvailable) {
            autoUpdatePromptedCodeRef.current = info.versionCode;
          }
        },
        onDownloadError: () => {
          if (!cancelled) notify('应用更新', '下载失败', 'error');
        },
      })
        .then(() => {
          lastAutoUpdateOkAtRef.current = Date.now();
        })
        .catch(() => undefined)
        .finally(() => {
          appUpdateCheckBusy.current = false;
        });
    };
    const timer = setTimeout(runSilentCheck, 2500);
    const subscription = AppState.addEventListener('change', (nextState) => {
      const resumed = prevAppState !== 'active' && nextState === 'active';
      prevAppState = nextState;
      if (!resumed) return;
      void resumePendingApkInstall({
        onStatus: label => {
          if (!cancelled && (label.startsWith('下载中') || label === '请允许安装后返回' || label === '正在安装')) {
            notify('应用更新', label, 'info', label.startsWith('下载中') ? null : 3200);
          }
        },
        onDownloadError: () => {
          if (!cancelled) notify('应用更新', '下载失败', 'error');
        },
      }).then(res => {
        if (!res) runSilentCheck();
      });
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      subscription.remove();
    };
  }, [notify]);

  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  const openDataPrivacy = useCallback(() => {
    Keyboard.dismiss();
    setDataPrivacyVisible(true);
  }, []);
  const closeDataPrivacy = useCallback(() => {
    setDataPrivacyVisible(false);
  }, []);

  const hideControlStatusBar = stage === 'control' && effectiveIsLandscape && !robotConnectionVisible && !dataPrivacyVisible;
  useEffect(() => {
    setStatusBarStyle(stage === 'main' ? (isDark ? 'light' : 'dark') : 'light', true);
    if (Platform.OS !== 'web') {
      setStatusBarHidden(hideControlStatusBar, 'none');
      void SystemUI.setBackgroundColorAsync(stage === 'main' && !isDark ? appColors.background : FSD_CHARCOAL_BG);
    }
  }, [appColors.background, hideControlStatusBar, isDark, stage]);

  const directConnection = useDirectRobotConnection(WORKSPACE_OWNER_KEY, true);
  const rememberedControl = useRememberedBrainstemConnection(WORKSPACE_OWNER_KEY, true);

  useEffect(() => {
    if (rememberedControl.error) Alert.alert('自动连接设置未保存', rememberedControl.error);
  }, [rememberedControl.error]);

  const [controlSelection, setControlSelection] = useState<{ ownerKey: string; endpoint: BrainstemGrpcEndpoint } | null>(null);
  const controlEndpoint = controlSelection?.ownerKey === WORKSPACE_OWNER_KEY ? controlSelection.endpoint : null;
  const setControlEndpoint = useCallback((endpoint: BrainstemGrpcEndpoint | null) => {
    setControlSelection(endpoint ? { ownerKey: WORKSPACE_OWNER_KEY, endpoint } : null);
  }, []);

  const brainstemControl = useBrainstemControl({
    ownerKey: WORKSPACE_OWNER_KEY,
    ready: robotConnectionVisible || isRobotWorkspace || stage === 'firmware-update',
    autoConnectEndpoint: !robotConnectionVisible ? rememberedControl.connection?.endpoint : null,
    autoConnectPrincipal: rememberedControl.connection?.principal,
    autoReconnectEnabled: !robotConnectionVisible,
  });
  const brainstemControlRef = useRef(brainstemControl);
  brainstemControlRef.current = brainstemControl;

  useEffect(() => {
    if (stage !== 'control') setControlStatusCardOpen(false);
    if (stage === 'joint-status' || robotConnectionVisible) setOpenSettingsSignal(0);
  }, [robotConnectionVisible, stage]);

  useEffect(() => {
    brainstemControl.setImuNotifyEnabled(stage === 'joint-status' || (stage === 'control' && controlStatusCardOpen));
  }, [brainstemControl.setImuNotifyEnabled, controlStatusCardOpen, stage]);

  useEffect(() => {
    if (rememberedControl.connection && !controlEndpoint && !robotConnectionVisible) {
      setControlEndpoint(rememberedControl.connection.endpoint);
    }
  }, [rememberedControl.connection, controlEndpoint, robotConnectionVisible, setControlEndpoint]);

  useEffect(() => {
    if (isRobotWorkspace && !portraitGuardActive) return;
    void brainstemControl.interrupt();
  }, [isRobotWorkspace, portraitGuardActive, brainstemControl.interrupt]);

  const directTelemetry = useBrainstemTelemetry({
    ownerKey: WORKSPACE_OWNER_KEY,
    endpoint: controlEndpoint,
    active: !robotConnectionVisible && (stage === 'main' || stage === 'joint-status' || (stage === 'control' && brainstemControl.state.connected)),
  });
  const [jointHardwareRefreshSignal, setJointHardwareRefreshSignal] = useState(0);
  const jointStatusHardware = useRobotHardwareStatus(
    controlEndpoint?.host ?? null,
    !robotConnectionVisible && stage === 'joint-status',
    jointHardwareRefreshSignal,
  );

  const devLoopbackBootstrapped = useRef(false);
  useEffect(() => {
    if (
      Platform.OS !== 'web'
      || typeof __DEV__ === 'undefined'
      || !__DEV__
      || devLoopbackBootstrapped.current
      || !rememberedControl.loaded
      || rememberedControl.connection
      || controlEndpoint
      || directConnection.snapshot
      || robotConnectionVisible
    ) {
      return;
    }
    const hostname = typeof window !== 'undefined' ? window.location?.hostname : undefined;
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') return;
    devLoopbackBootstrapped.current = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    let disposed = false;
    void (async () => {
      try {
        const res = await fetch('http://127.0.0.1:8121/api/v1/dev-lan/health', {
          method: 'GET',
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal,
        });
        if (!res.ok || controller.signal.aborted || disposed) return;
        const endpoint: BrainstemGrpcEndpoint = { host: '127.0.0.1', port: 13145, transport: 'lan-dev' };
        if (await brainstemControl.connect(endpoint, '') && !disposed) {
          setControlEndpoint(endpoint);
        }
      } catch {
        /* Local dev bridge is optional; remain disconnected when unavailable. */
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    rememberedControl.loaded,
    rememberedControl.connection,
    controlEndpoint,
    directConnection.snapshot,
    robotConnectionVisible,
    brainstemControl.connect,
    setControlEndpoint,
  ]);

  const directEndpoint = controlEndpoint ?? directConnection.snapshot?.endpoint ?? null;
  const statusPresentation = controlEndpoint ? directTelemetry.presentation : directConnection.presentation;
  const statusObservation = statusPresentation?.fresh
    ? (controlEndpoint ? directTelemetry.snapshot : directConnection.snapshot)?.observation
    : undefined;
  const statusRuntime = statusObservation ? statusPresentation?.runtimeState : undefined;
  const liveControlState = controlEndpoint && brainstemControl.runtimeState.controlLink === 'connected'
    ? brainstemControl.runtimeState
    : undefined;

  const currentVideoTarget = videoTargetKey(WORKSPACE_OWNER_KEY, directEndpoint);
  const videoTargetGeneration = useRef({ target: currentVideoTarget, generation: 0 });
  if (videoTargetGeneration.current.target !== currentVideoTarget) {
    videoTargetGeneration.current = { target: currentVideoTarget, generation: videoTargetGeneration.current.generation + 1 };
  }

  const [navigationBinding, setNavigationBinding] = useState<{
    ownerKey: string;
    endpoint: string;
    videoTarget: string | null;
    videoGeneration: number;
    viewerToken?: string;
  } | null>(null);

  const [videoViewing, setVideoViewing] = useState<{
    ownerKey: string;
    origin: string;
    viewerToken?: string;
    depthHost?: string;
  } | null>(null);

  const connectionVideoDraft = useRef<{ ownerKey: string; endpoint: BrainstemGrpcEndpoint } | null>(null);
  if (!robotConnectionVisible || connectionVideoDraft.current?.ownerKey !== WORKSPACE_OWNER_KEY) {
    connectionVideoDraft.current = null;
  }

  const videoRouteActive = robotConnectionVisible;
  useEffect(() => {
    if (videoViewing && (!videoRouteActive || videoViewing.ownerKey !== WORKSPACE_OWNER_KEY)) {
      setVideoViewing(null);
    }
  }, [videoRouteActive, videoViewing]);

  useEffect(() => {
    const origin = directVideoOrigin(directEndpoint);
    if (!origin || !currentVideoTarget) return;
    if (navigationBinding?.ownerKey === WORKSPACE_OWNER_KEY && navigationBinding.videoTarget === currentVideoTarget) return;
    setNavigationBinding({
      ownerKey: WORKSPACE_OWNER_KEY,
      endpoint: origin,
      videoTarget: currentVideoTarget,
      videoGeneration: videoTargetGeneration.current.generation,
    });
  }, [directEndpoint, currentVideoTarget, navigationBinding]);

  const navigationEndpoint = navigationBinding?.ownerKey === WORKSPACE_OWNER_KEY ? navigationBinding.endpoint : null;
  const lanVideoOrigin = directVideoOrigin(directEndpoint);
  const videoConfig = navigationEndpoint && currentVideoTarget && navigationBinding?.videoTarget === currentVideoTarget
    && navigationBinding.videoGeneration === videoTargetGeneration.current.generation
    ? { deviceId: currentVideoTarget, gatewayUrl: navigationBinding.endpoint, viewerToken: navigationBinding.viewerToken, allowLocalHttp: isBrainstemLanAvailable() }
    : lanVideoOrigin && currentVideoTarget && isBrainstemLanAvailable()
      ? { deviceId: currentVideoTarget, gatewayUrl: lanVideoOrigin, viewerToken: undefined, allowLocalHttp: true }
      : null;

  const controlVideo = useControlVideoReceiver(videoConfig, stage === 'control' && !robotConnectionVisible);
  const [rearCameraActive, setRearCameraActive] = useState(false);
  const hasDedicatedRearStream = Boolean(controlVideo.streams?.some(name => name === 'rear' || name === 'cam_rear'));
  const rearVideoConfig = videoConfig && videoConfig.allowLocalHttp === true && !videoConfig.viewerToken
    ? { ...videoConfig, deviceId: `${videoConfig.deviceId}:rear`, cameraId: 'rear' as const }
    : null;
  const controlRearVideo = useControlVideoReceiver(
    rearVideoConfig,
    stage === 'control' && !robotConnectionVisible && rearCameraActive && hasDedicatedRearStream,
  );
  const shareSingleCameraPip = Boolean(videoConfig && rearCameraActive && !hasDedicatedRearStream);
  const g20Controller = useG20Input(stage === 'control' && !robotConnectionVisible);

  const directEndpointLabel = directEndpoint
    ? `${directEndpoint.host.includes(':') ? `[${directEndpoint.host}]` : directEndpoint.host}:${directEndpoint.port}`
    : 'DOSO 机器狗';

  const connectedHotspotSsidRef = useRef<string | null>(null);
  const ssidPollStateRef = useRef<SsidPollState>(INITIAL_SSID_POLL_STATE);
  const ssidReacquireInFlightRef = useRef(false);
  const ssidMigrationEpochRef = useRef(0);
  const appMountedRef = useRef(true);
  const robotConnectionVisibleRef = useRef(robotConnectionVisible);
  robotConnectionVisibleRef.current = robotConnectionVisible;

  useEffect(() => {
    appMountedRef.current = true;
    return () => {
      appMountedRef.current = false;
      ssidMigrationEpochRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (robotConnectionVisible) {
      ssidMigrationEpochRef.current += 1;
    }
  }, [robotConnectionVisible]);

  const resolveEndpointForConnect = useCallback(async (
    nextHost: string,
    nextPort: number,
    robotIdCandidate?: string | null,
  ): Promise<{ endpoint: BrainstemGrpcEndpoint; principal: string } | null> => {
    const wireTransport: 'lan-dev' | 'tls' = isBrainstemLanAvailable() ? 'lan-dev' : 'tls';
    if (wireTransport === 'lan-dev') {
      const checked = validateBrainstemEndpoint(nextHost, String(nextPort), 'lan-dev');
      return {
        endpoint: { ...checked, transport: 'lan-dev' },
        principal: '',
      };
    }
    const cleanRobotId = robotIdCandidate?.trim() ?? '';
    if (cleanRobotId && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(cleanRobotId) && isBrainstemLocalIdentityAvailable()) {
      try {
        const localId = await getBrainstemLocalClientIdentity({
          host: nextHost,
          port: nextPort,
          robotId: cleanRobotId,
        });
        if (localId?.status === 'ready') {
          const checked = validateBrainstemEndpoint(nextHost, String(nextPort), 'tls', localId.identityAlias);
          return {
            endpoint: { ...checked, transport: 'tls', clientIdentityAlias: localId.identityAlias },
            principal: localId.principal,
          };
        }
      } catch {
        // Fall through to remembered non-local alias check below.
      }
    }
    const tlsAlias = controlEndpoint?.clientIdentityAlias ?? rememberedControl.connection?.endpoint.clientIdentityAlias;
    const tlsPrincipal = rememberedControl.connection?.principal ?? '';
    if (!tlsAlias || !tlsPrincipal) {
      return null;
    }
    // Local aliases (`local:...`) require native endpoint approval populated via getBrainstemLocalClientIdentity above.
    if (tlsAlias.startsWith('local:')) {
      return null;
    }
    const checked = validateBrainstemEndpoint(nextHost, String(nextPort), 'tls', tlsAlias);
    return {
      endpoint: { ...checked, transport: 'tls', clientIdentityAlias: tlsAlias },
      principal: tlsPrincipal,
    };
  }, [controlEndpoint?.clientIdentityAlias, rememberedControl.connection?.endpoint.clientIdentityAlias, rememberedControl.connection?.principal]);

  const recordConnectedRobot = useCallback((endpoint: BrainstemGrpcEndpoint, meta?: RobotDiscoveryConnectMeta) => {
    const channel: 'wifi' | 'hotspot' = meta?.channel
      ?? (endpoint.host === ROBOT_HOTSPOT_HOST ? 'hotspot' : 'wifi');
    const cleanName = meta?.name?.trim()
      || (channel === 'hotspot' ? '机器狗热点' : 'DOSO 机器狗');
    connectedHotspotSsidRef.current = meta?.hotspotSsid?.trim() || null;
    const summary: ConnectedRobotSummary = {
      ...(meta?.id ? { id: meta.id } : {}),
      name: cleanName,
      ...(meta?.model ? { model: meta.model } : {}),
      host: endpoint.host,
      port: endpoint.port,
      channel,
    };
    setConnectedRobotMeta(summary);
    void saveRecentRobot({
      id: meta?.id,
      name: cleanName,
      model: meta?.model,
      host: endpoint.host,
      port: endpoint.port,
      channel,
      hotspotSsid: meta?.hotspotSsid ?? undefined,
      firmwareVersion: meta?.firmwareVersion ?? undefined,
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (
      Platform.OS !== 'android'
      || !controlEndpoint
      || brainstemControl.state.connected
      || brainstemControl.state.failureCode === 'stop_unconfirmed'
      || robotConnectionVisible
    ) {
      return undefined;
    }
    let pollStopped = false;
    const checkSsid = async () => {
      if (pollStopped || ssidReacquireInFlightRef.current || AppState.currentState !== 'active') return;
      if (!brainstemControlRef.current.canReconnectAfterFailure) return;
      const ssid = await wifiDiscoveryAdapter.currentSsid().catch(() => null);
      if (pollStopped) return;
      const decision = evaluateSsidPollTransition(ssidPollStateRef.current, {
        ssid,
        currentHost: controlEndpoint.host,
        now: Date.now(),
      });
      ssidPollStateRef.current = decision.nextState;
      if (decision.action !== 'reacquire' || !ssid) return;
      ssidReacquireInFlightRef.current = true;
      const migrationEpoch = ssidMigrationEpochRef.current;
      try {
        const previousRobotId = connectedRobotMeta?.id ?? robotOtaProfile?.deviceId ?? null;
        const previousHotspotSsid = connectedHotspotSsidRef.current;
        let discoveredRobots: Parameters<typeof pickAutoReacquireTarget>[0]['discoveredRobots'];
        if (typeof wifiDiscoveryAdapter.discoverLanRobots === 'function') {
          const hintHosts = Array.from(new Set([ROBOT_HOTSPOT_HOST, controlEndpoint.host]));
          const payload = await wifiDiscoveryAdapter.discoverLanRobots(3000, hintHosts).catch(() => null);
          discoveredRobots = payload?.robots ?? [];
        }
        if (pollStopped || ssidMigrationEpochRef.current !== migrationEpoch || !brainstemControlRef.current.canReconnectAfterFailure) return;
        const target = pickAutoReacquireTarget({
          currentSsid: ssid,
          discoveredRobots,
          previousHost: controlEndpoint.host,
          previousRobotId,
          previousHotspotSsid,
        });
        if (target && target.host !== controlEndpoint.host) {
          const resolved = await resolveEndpointForConnect(target.host, target.port, target.id ?? previousRobotId);
          if (!resolved) return;
          if (pollStopped || ssidMigrationEpochRef.current !== migrationEpoch || !brainstemControlRef.current.canReconnectAfterFailure) return;
          const ok = await brainstemControl.autoConnect(resolved.endpoint, resolved.principal);
          // Commit UI/remembered endpoint atomically using migrationEpoch (NOT pollStopped, which flips
          // when autoConnect itself updates busy/connected state before this promise settles).
          if (ok && appMountedRef.current && ssidMigrationEpochRef.current === migrationEpoch && !robotConnectionVisibleRef.current) {
            rememberedControl.remember(resolved.endpoint, resolved.principal);
            setControlEndpoint(resolved.endpoint);
            recordConnectedRobot(resolved.endpoint, {
              id: target.id,
              name: target.name,
              model: target.model,
              channel: target.channel,
              hotspotSsid: target.hotspotSsid,
              firmwareVersion: target.firmwareVersion,
            });
            controlVideo.reconnect();
            return;
          }
          if (ok && (ssidMigrationEpochRef.current !== migrationEpoch || robotConnectionVisibleRef.current)) {
            void brainstemControl.disconnect();
            return;
          }
        }
        if (!pollStopped && ssidMigrationEpochRef.current === migrationEpoch && decision.reason === 'ssid-changed' && brainstemControlRef.current.canReconnectAfterFailure) {
          brainstemControl.retryNow();
          controlVideo.reconnect();
        }
      } finally {
        ssidReacquireInFlightRef.current = false;
      }
    };
    void checkSsid();
    const timer = setInterval(() => { void checkSsid(); }, 2500);
    return () => {
      pollStopped = true;
      clearInterval(timer);
    };
  }, [
    controlEndpoint,
    brainstemControl.state.connected,
    brainstemControl.state.failureCode,
    brainstemControl.autoConnect,
    brainstemControl.disconnect,
    brainstemControl.retryNow,
    connectedRobotMeta?.id,
    controlVideo.reconnect,
    recordConnectedRobot,
    rememberedControl.remember,
    resolveEndpointForConnect,
    robotOtaProfile?.deviceId,
    robotConnectionVisible,
    setControlEndpoint,
  ]);

  const diagnosticNavigation = useRef({
    ownerKey: WORKSPACE_OWNER_KEY,
    endpoint: directEndpoint,
    stage,
    robotConnectionVisible,
    callbacks: brainstemControl.operationCallbacks,
  });
  if (
    diagnosticNavigation.current.ownerKey !== WORKSPACE_OWNER_KEY
    || diagnosticNavigation.current.endpoint !== directEndpoint
    || diagnosticNavigation.current.stage !== stage
    || diagnosticNavigation.current.robotConnectionVisible !== robotConnectionVisible
    || diagnosticNavigation.current.callbacks !== brainstemControl.operationCallbacks
  ) {
    diagnosticNavigation.current = {
      ownerKey: WORKSPACE_OWNER_KEY,
      endpoint: directEndpoint,
      stage,
      robotConnectionVisible,
      callbacks: brainstemControl.operationCallbacks,
    };
  }
  const diagnosticNavigationOwner = diagnosticNavigation.current;

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') controlExitRevision.current++;
    });
    return () => listener.remove();
  }, []);

  const openRobotPage = useCallback(async (tab: RobotMainTab | null) => {
    if (tab !== 'settings' && tab === workspaceTab) return;
    const destination = tab === null ? null : tab === 'status' ? 'joint-status' : 'control';
    if (stage === 'control') {
      if (controlExitPending.current || diagnosticNavigation.current !== diagnosticNavigationOwner || AppState.currentState !== 'active') return;
      controlExitPending.current = true;
      const revision = controlExitRevision.current;
      const resume = prepareControlExit.current?.();
      try {
        if (brainstemControl.state.failureCode === 'stop_unconfirmed') {
          resume?.();
          return;
        }
        if (brainstemControl.state.connected) {
          await brainstemControl.releaseControl();
        }
        if (diagnosticNavigation.current !== diagnosticNavigationOwner || revision !== controlExitRevision.current || AppState.currentState !== 'active') {
          resume?.();
          return;
        }
        if (!destination) {
          BackHandler.exitApp();
          resume?.();
          return;
        }
        diagnosticNavigation.current = { ...diagnosticNavigationOwner };
        if (destination === 'control') resume?.();
      } catch {
        resume?.();
        return;
      } finally {
        controlExitPending.current = false;
      }
    }
    if (!destination) return;
    setProfileDeviceOpen(false);
    setStage(destination);
    if (tab === 'settings') setOpenSettingsSignal(n => n + 1);
  }, [workspaceTab, stage, diagnosticNavigationOwner, brainstemControl.state.connected, brainstemControl.state.failureCode, brainstemControl.releaseControl]);

  const returnToDeviceSettings = useCallback(() => {
    setProfileDeviceOpen(true);
    setStage('control');
    setOpenSettingsSignal(n => n + 1);
  }, []);

  const handleDisconnectRobot = useCallback(async () => {
    ssidMigrationEpochRef.current += 1;
    try {
      if (brainstemControl.state.connected) {
        await brainstemControl.releaseControl();
      }
      await brainstemControl.disconnect();
      await wifiDiscoveryAdapter.releaseJoinedNetwork().catch(() => undefined);
      rememberedControl.forget();
      directConnection.clear();
      setControlEndpoint(null);
      setConnectedRobotMeta(null);
      setRobotOtaProfile(null);
      setNavigationBinding(null);
      notify('已断开', '已断开机器狗', 'info');
    } catch {
      notify('停止未确认', '请确认设备安全后再断开', 'error');
    }
  }, [brainstemControl, directConnection, notify, rememberedControl, setControlEndpoint]);

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (videoViewing) { setVideoViewing(null); return true; }
      if (robotConnectionVisible) { setRobotConnectionVisible(false); return true; }
      if (stage === 'control') {
        if (!dismissControlOverlay.current?.()) void openRobotPage(null);
        return true;
      }
      if (stage === 'joint-status' || stage === 'main') {
        void openRobotPage('control');
        return true;
      }
      if (stage === 'ble-discovery' || stage === 'provisioning' || stage === 'firmware-update') {
        returnToDeviceSettings();
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [openRobotPage, returnToDeviceSettings, robotConnectionVisible, stage, videoViewing]);

  const brainstemIntegration = getBrainstemIntegrationReadiness({
    nativeModuleAvailable: isBrainstemGrpcAvailable(),
    endpointConfigured: Boolean(controlEndpoint || directConnection.snapshot),
    readOnlyObservationFresh: brainstemControl.state.connected || directConnection.presentation?.fresh === true,
    deviceIdentity: 'unbound',
    clientIdentitySelected: brainstemControl.state.clientIdentitySelected,
    remoteListenerConfirmed: brainstemControl.state.connected,
    remoteMtlsVerified: brainstemControl.state.mutualTlsVerified,
    controlLeaseActive: brainstemControl.state.leaseActive,
    productionExecutorConnected: Boolean(brainstemControl.state.connected),
    ackContractReady: brainstemControl.state.sequence > 0,
    deadmanStopReady: Boolean(brainstemControl.state.connected),
    pairedClientAuthorized: brainstemControl.state.principalVerified,
    transport: controlEndpoint?.transport,
    lanDevConnectionConfirmed: brainstemControl.state.connected && brainstemControl.state.transport === 'grpc-lan',
  });

  const canViewReadOnlyVideo = robotConnectionVisible && !videoViewing;
  const navigationSelection = useRef({ ownerKey: WORKSPACE_OWNER_KEY, viewReady: false });
  navigationSelection.current = { ownerKey: WORKSPACE_OWNER_KEY, viewReady: canViewReadOnlyVideo };
  const navigationVideoGeneration = videoTargetGeneration.current.generation;

  const workspaceConnected = brainstemControl.state.connected || Boolean(statusObservation);
  const activeConnectedRobot: ConnectedRobotSummary | null = brainstemControl.state.connected && directEndpoint
    ? (connectedRobotMeta && connectedRobotMeta.host === directEndpoint.host
      ? {
        ...connectedRobotMeta,
        ...(robotOtaProfile?.deviceId && !connectedRobotMeta.id ? { id: robotOtaProfile.deviceId } : {}),
        ...(robotOtaProfile?.model && !connectedRobotMeta.model ? { model: robotOtaProfile.model } : {}),
      }
      : {
        ...(robotOtaProfile?.deviceId ? { id: robotOtaProfile.deviceId } : {}),
        name: robotOtaProfile?.deviceId?.trim()
          || robotOtaProfile?.model?.trim()
          || (directEndpoint.host === '192.168.50.1' ? '机器狗热点' : 'DOSO 机器狗'),
        ...(robotOtaProfile?.model ? { model: robotOtaProfile.model } : {}),
        host: directEndpoint.host,
        port: directEndpoint.port,
        channel: directEndpoint.host === '192.168.50.1' ? 'hotspot' : 'wifi',
      })
    : null;
  const workspaceDeviceName = activeConnectedRobot?.name
    || connectedRobotMeta?.name
    || robotOtaProfile?.deviceId?.trim()
    || robotOtaProfile?.model?.trim()
    || 'DOSO 机器狗';
  const workspaceDeviceType = brainstemControl.state.connected
    ? '已连接'
    : brainstemControl.reconnecting
      ? '连接中…'
      : statusObservation
        ? '已连接'
        : '未连接';
  const workspaceRobotVersion = robotOtaProfile?.currentVersion
    || brainstemControl.state.profile?.current
    || statusObservation?.profile?.current
    || '待同步';
  const workspaceLastSync = statusObservation?.observedAt ? lastSeenLabel(statusObservation.observedAt) : '尚未同步';

  useEffect(() => {
    const host = directEndpoint?.host?.trim();
    const port = directEndpoint?.port ?? 13145;
    if (!host || !workspaceConnected) {
      setRobotOtaProfile(null);
      return undefined;
    }
    let cancelled = false;
    void readRobotLocalOtaStatus(host)
      .then((status) => {
        if (cancelled) return;
        const profile = status.profile;
        setRobotOtaProfile(profile);
        const channel: 'wifi' | 'hotspot' = host === '192.168.50.1' ? 'hotspot' : 'wifi';
        const resolvedName = profile.deviceId?.trim() || profile.model?.trim() || (channel === 'hotspot' ? '机器狗热点' : 'DOSO 机器狗');
        setConnectedRobotMeta((prev) => {
          const keepExistingName = prev && prev.host === host && prev.name && prev.name !== 'DOSO 机器狗' && prev.name !== '机器狗热点' && prev.name !== '机器狗';
          return {
            id: profile.deviceId?.trim() || prev?.id,
            name: keepExistingName ? prev.name : resolvedName,
            model: profile.model?.trim() || prev?.model,
            host,
            port,
            channel: prev?.host === host && prev.channel ? prev.channel : channel,
          };
        });
        void saveRecentRobot({
          id: profile.deviceId?.trim() || undefined,
          name: resolvedName,
          model: profile.model?.trim() || undefined,
          host,
          port,
          channel,
          firmwareVersion: profile.currentVersion?.trim() || undefined,
        }).catch(() => undefined);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [directEndpoint?.host, directEndpoint?.port, workspaceConnected]);

  useEffect(() => {
    let cancelled = false;
    if (!directEndpoint?.host) {
      setFirmwareUpdateBadge(null);
      return undefined;
    }
    void fetchPublicStableFirmware({
      model: robotOtaProfile?.model ?? 'THUNDER 01',
      hardwareRevision: robotOtaProfile?.hardwareRevision,
    })
      .then((latest) => {
        if (cancelled || !latest) return;
        if (robotOtaProfile) {
          setFirmwareUpdateBadge(
            isReleaseNewerThanRobot(latest.release, robotOtaProfile)
              ? `有新版本 v${latest.release.version}`
              : null,
          );
          return;
        }
        if (latest.release.artifactType === 'release_bundle') {
          setFirmwareUpdateBadge(null);
          return;
        }
        const robotVer = workspaceRobotVersion !== '待同步' ? workspaceRobotVersion : null;
        if (robotVer && (compareFirmwareVersions(latest.release.version, robotVer) ?? 0) > 0) {
          setFirmwareUpdateBadge(`有新版本 v${latest.release.version}`);
        } else {
          setFirmwareUpdateBadge(null);
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [directEndpoint?.host, robotOtaProfile, workspaceRobotVersion]);

  const handleEnterFirmwareSafeState = useCallback(async (onStep?: (step: SafePrepStep) => void) => {
    await runRobotSafePrepSequence({
      readSnapshot: () => {
        const ctrl = brainstemControlRef.current;
        const st = ctrl.state.status;
        return {
          connected: ctrl.state.connected,
          fsmKind: st?.fsmKind ?? null,
          motorOutputEnabled: st?.motorOutputEnabled ?? null,
          owner: st?.owner ?? null,
          criticalMotorFault: st?.criticalMotorFault ?? null,
          activeModeId: ctrl.state.profile?.activeModeId ?? null,
        };
      },
      sit: () => brainstemControlRef.current.operationCallbacks.sit(),
      disableMotor: () => brainstemControlRef.current.operationCallbacks.disableMotor(),
      onStep,
    });
  }, []);

  if (viewportWidth <= 0 || viewportHeight <= 0 || (portraitGuardActive && Platform.OS === 'android' && !androidPortraitSettled)) {
    return (
      <SafeAreaProvider>
        <StatusBar hidden style="light" />
        <View style={[styles.screen, { backgroundColor: FSD_CHARCOAL_BG }]} testID="landscape-settling-curtain" />
      </SafeAreaProvider>
    );
  }

  if (portraitGuardActive) {
    return (
      <SafeAreaProvider>
        <StatusBar style="light" />
        <LandscapeGuard />
      </SafeAreaProvider>
    );
  }

  if (videoViewing && videoRouteActive && videoViewing.ownerKey === WORKSPACE_OWNER_KEY) {
    return (
      <SafeAreaProvider>
        <VideoViewerScreen
          origin={videoViewing.origin}
          viewerToken={videoViewing.viewerToken}
          depthHost={videoViewing.depthHost}
          allowLocalHttp={isBrainstemLanAvailable()}
          onBack={() => setVideoViewing(null)}
        />
      </SafeAreaProvider>
    );
  }

  if (robotConnectionVisible) {
    return (
      <SafeAreaProvider>
        <RobotConnectionScreen
          initialEndpoint={connectionVideoDraft.current?.endpoint ?? controlEndpoint ?? directConnection.snapshot?.endpoint}
          initialPrincipal={rememberedControl.connection?.principal ?? null}
          connectedRobot={activeConnectedRobot}
          onDisconnect={handleDisconnectRobot}
          onBack={() => setRobotConnectionVisible(false)}
          navigationUseLabel="用于控制台视频"
          allowViewerToken={Boolean(canViewReadOnlyVideo || controlEndpoint)}
          onViewVideo={canViewReadOnlyVideo ? (endpoint, viewerToken, candidateEndpoint) => {
            if (!navigationSelection.current.viewReady || AppState.currentState !== 'active') return false;
            let origin: string;
            try { origin = validateLingtuOrigin(endpoint, isBrainstemLanAvailable()); } catch { return false; }
            if (viewerToken && !origin.startsWith('https://')) return false;
            if (candidateEndpoint) {
              if (viewerToken || !isBrainstemLanAvailable() || directVideoOrigin(candidateEndpoint) !== origin) return false;
              connectionVideoDraft.current = { ownerKey: WORKSPACE_OWNER_KEY, endpoint: candidateEndpoint };
            }
            navigationSelection.current.viewReady = false;
            setVideoViewing({ ownerKey: WORKSPACE_OWNER_KEY, origin, viewerToken, depthHost: candidateEndpoint?.host });
            return true;
          } : undefined}
          onUseNavigation={controlEndpoint ? (endpoint, viewerToken) => {
            if (videoTargetGeneration.current.generation !== navigationVideoGeneration || AppState.currentState !== 'active') return false;
            let origin: string;
            try { origin = validateLingtuOrigin(endpoint, isBrainstemLanAvailable()); } catch { return false; }
            if (viewerToken && !origin.startsWith('https://')) return false;
            const videoTarget = bindVideoOrigin(WORKSPACE_OWNER_KEY, controlEndpoint, origin);
            if (!videoTarget) return false;
            setNavigationBinding({
              ownerKey: WORKSPACE_OWNER_KEY,
              endpoint: origin,
              videoTarget,
              videoGeneration: videoTargetGeneration.current.generation,
              viewerToken,
            });
            setStage('control');
            setRobotConnectionVisible(false);
            return true;
          } : undefined}
          onUseConnection={snapshot => {
            if (!directConnection.select(snapshot)) return false;
            setControlEndpoint(snapshot.endpoint);
            setStage('control');
            setRobotConnectionVisible(false);
            return true;
          }}
          onOpenControl={async (endpoint, principal, signal, meta) => {
            if (signal.aborted) return false;
            let committed = false;
            const cancelConnection = () => { if (!committed) void brainstemControl.disconnect(); };
            signal.addEventListener('abort', cancelConnection, { once: true });
            try {
              if (!(await brainstemControl.connect(endpoint, principal)) || signal.aborted) return false;
              committed = true;
              rememberedControl.remember(endpoint, principal);
              setControlEndpoint(endpoint);
              if (typeof recordConnectedRobot === 'function') recordConnectedRobot(endpoint, meta);
              setStage('control');
              setRobotConnectionVisible(false);
              return true;
            } finally {
              signal.removeEventListener('abort', cancelConnection);
            }
          }}
        />
      </SafeAreaProvider>
    );
  }

  return (
    <ThemePreferenceContext.Provider value={stage === 'main' ? productTheme : 'dark'}>
      <SafeAreaProvider>
        <MemoStatusBar hidden={hideControlStatusBar} style={stage === 'main' ? (isDark ? 'light' : 'dark') : 'light'} />

        {stage === 'ble-discovery' ? (
          <BleDiscoveryScreen
            deviceName={workspaceDeviceName}
            onBack={returnToDeviceSettings}
          />
        ) : null}

        {stage === 'provisioning' ? (
          <DeviceUnavailableScreen
            capability="provisioning"
            deviceName={workspaceDeviceName}
            onBack={returnToDeviceSettings}
          />
        ) : null}

        {stage === 'firmware-update' ? (
          <FirmwareUpdateScreen
            deviceName={workspaceDeviceName}
            robotHost={directEndpoint?.host ?? null}
            onEnterSafeState={brainstemControl.state.connected ? handleEnterFirmwareSafeState : undefined}
            onQuickConnectRobot={async (nextHost, nextPort = 13145, meta) => {
              const metaId = (meta as { id?: string } | undefined)?.id;
              const resolved = await resolveEndpointForConnect(nextHost, nextPort, metaId ?? connectedRobotMeta?.id ?? robotOtaProfile?.deviceId);
              if (!resolved) {
                setRobotConnectionVisible(true);
                return false;
              }
              ssidMigrationEpochRef.current += 1;
              const ok = await brainstemControl.connect(resolved.endpoint, resolved.principal);
              if (ok) {
                rememberedControl.remember(resolved.endpoint, resolved.principal);
                setControlEndpoint(resolved.endpoint);
                recordConnectedRobot(resolved.endpoint, meta);
              }
              return ok;
            }}
            onOpenConnection={() => setRobotConnectionVisible(true)}
            onBack={returnToDeviceSettings}
          />
        ) : null}

        {isRobotWorkspace ? (
          <AppearanceControlContext.Provider value={{ preference: productTheme, onChange: setProductTheme }}>
            <View style={[styles.screen, { backgroundColor: FSD_CHARCOAL_BG }, useWebTargetStage && styles.webConsoleBackdrop]}>
              <View
                style={[
                  useWebTargetStage ? { width: webStageWidth, height: webStageHeight } : styles.screen,
                  useWebTargetStage && webHasLetterbox ? styles.webConsoleStageFramed : styles.webConsoleStageFlush,
                ]}
              >
                <View style={[styles.screen, effectiveIsLandscape && stage !== 'control' && styles.safeAreaLandscape]}>
                  {stage === 'joint-status' ? (
                    <JointStatusScreen
                      isWorkspace
                      connectionLabel={liveControlState ? '已连接' : statusObservation ? '已连接' : '未连接'}
                      deviceName={workspaceDeviceName}
                      robotDiagram={images.thunderJointDiagram}
                      studioDiagram={THUNDER_R44_TOP_STUDIO}
                      joints={statusRuntime?.joints}
                      hardware={jointStatusHardware}
                      observedAt={statusObservation?.observedAt}
                      refreshing={directTelemetry.refreshing}
                      error={directTelemetry.error}
                      onRefresh={controlEndpoint ? () => {
                        setJointHardwareRefreshSignal(n => n + 1);
                        void directTelemetry.refresh();
                      } : undefined}
                      showImu
                      imu={liveControlState?.imu ?? null}
                      body={{
                        posture: liveControlState?.posture ?? statusRuntime?.posture,
                        motorState: liveControlState?.motorState ?? statusRuntime?.motorState,
                        controlAuthority: liveControlState?.controlAuthority ?? statusRuntime?.controlAuthority,
                        faultStatus: liveControlState?.faultStatus ?? (statusObservation?.status ? (statusObservation.status.criticalMotorFault ? 'active' : 'clear') : undefined),
                        controlOwner: liveControlState ? brainstemControl.state.status?.owner : statusObservation?.status?.owner,
                        voltageV: statusRuntime?.battery?.voltageV ?? null,
                        leaseActive: liveControlState ? brainstemControl.state.leaseActive : statusObservation?.status?.grpcLeaseActive ?? null,
                      }}
                      onBack={() => { setStage('control'); }}
                    />
                  ) : null}

                {stage === 'control' ? (
                  <ControlScreen
                    landscapeDocksExpanded={false}
                    defaultDualCameraEnabled={false}
                    onRearCameraActiveChange={setRearCameraActive}
                    showPlanning={false}
                    prepareWorkspaceLeaveRef={prepareControlExit}
                    dismissWorkspaceOverlayRef={dismissControlOverlay}
                    g20Controller={g20Controller}
                    video={videoConfig ? controlVideo.presentation : undefined}
                    videoSurface={videoConfig ? controlVideo.surface : undefined}
                    videoStream={videoConfig ? controlVideo.stream : undefined}
                    videoRotation={videoConfig ? controlVideo.rotation : undefined}
                    rearVideo={shareSingleCameraPip
                      ? { ...controlVideo.presentation, id: `${controlVideo.presentation.id}:pip` }
                      : rearVideoConfig && hasDedicatedRearStream ? controlRearVideo.presentation : undefined}
                    rearVideoSurface={shareSingleCameraPip
                      ? controlVideo.pipSurface ?? undefined
                      : rearVideoConfig && hasDedicatedRearStream ? controlRearVideo.surface : undefined}
                    rearVideoStream={shareSingleCameraPip
                      ? controlVideo.stream
                      : rearVideoConfig && hasDedicatedRearStream ? controlRearVideo.stream : undefined}
                    rearVideoRotation={shareSingleCameraPip
                      ? controlVideo.rotation
                      : rearVideoConfig && hasDedicatedRearStream ? controlRearVideo.rotation : undefined}
                    operationTargetKey={JSON.stringify([WORKSPACE_OWNER_KEY, directEndpoint?.host, directEndpoint?.port, directEndpoint?.transport, controlEndpoint?.clientIdentityAlias])}
                    allowInteractionPreview={false}
                    batteryPercent={null}
                    recovery={{
                      status: brainstemControl.recoveryStatus,
                      profile: brainstemControl.state.profile,
                      onCommand: brainstemControl.recoveryCommand,
                    }}
                    canUseManualControl={brainstemControl.canBeginManualControl}
                    productionInput={controlEndpoint ? {
                      ready: brainstemControl.canBeginManualControl,
                      touchReady: brainstemControl.canBeginTouchControl,
                      onTouchBegin: brainstemControl.prepareManualControl,
                      onTouchEnd: brainstemControl.endTouchGesture,
                      onDrive: brainstemControl.drive,
                      onTurn: brainstemControl.turn,
                      onSticks: brainstemControl.sticks,
                      onInterrupt: brainstemControl.interrupt,
                    } : undefined}
                    controlSession={controlEndpoint ? {
                      label: brainstemControl.state.status
                        ? `电机${brainstemControl.state.status.motorOutputEnabled ? '已使能' : '未使能'} · ${FSM_LABELS[brainstemControl.state.status.fsmKind]}`
                        : brainstemControl.state.connected
                          ? '状态待更新'
                          : '未连接',
                      canAcquire: brainstemControl.canAcquire,
                      leaseActive: brainstemControl.state.leaseActive || brainstemControl.manualPrepared,
                      busy: brainstemControl.state.phase === 'operating' || brainstemControl.state.phase === 'connecting',
                      onAcquire: brainstemControl.prepareManualControl,
                      onRelease: () => { void brainstemControl.interrupt(); },
                      error: brainstemControl.state.error,
                    } : undefined}
                    canUseRouteMode={false}
                    canUseTaskMode={false}
                    brainstemIntegration={brainstemIntegration}
                    connected={brainstemControl.state.connected}
                    reconnecting={brainstemControl.reconnecting || brainstemControl.state.phase === 'connecting'}
                    safetyLock={null}
                    diagnosticsDeviceClass="physical"
                    diagnosticsGateway={robotDiagnosticsGateway}
                    onBack={() => openRobotPage('status')}
                    onOpenConnection={() => { void brainstemControl.interrupt(); setRobotConnectionVisible(true); }}
                    onOpenJointStatus={() => openRobotPage('status')}
                    onStatusCardOpenChange={setControlStatusCardOpen}
                    onDelegatedAvoidChange={brainstemControl.setDelegatedAvoid}
                    openSettingsSignal={openSettingsSignal}
                    onOpenWorkspaceSettings={() => openRobotPage('settings')}
                    onOpenFirmwareUpdate={() => setStage('firmware-update')}
                    firmwareUpdateHost={directEndpoint?.host ?? null}
                    onEnterFirmwareSafeState={brainstemControl.state.connected ? handleEnterFirmwareSafeState : undefined}
                    firmwareUpdateBadge={firmwareUpdateBadge}
                    canRecall={false}
                    recallBlockedReason="暂不支持召回"
                    directConnection={controlEndpoint
                      ? directTelemetry.presentation ?? { ...describeDirectRobotConnection(null), endpointLabel: directEndpointLabel }
                      : directConnection.presentation ?? describeDirectRobotConnection(null)}
                    runtimeState={controlEndpoint
                      ? (brainstemControl.state.connected
                        ? { ...brainstemControl.runtimeState, battery: directTelemetry.presentation?.runtimeState.battery, joints: directTelemetry.presentation?.runtimeState.joints, robotLinkLatencyMs: brainstemControl.latencyMs }
                        : describeDirectRobotConnection(null).runtimeState)
                      : (directConnection.presentation?.runtimeState ?? describeDirectRobotConnection(null).runtimeState)}
                    speedMode={brainstemControl.speedMode}
                    onChangeSpeedMode={brainstemControl.setSpeedMode}
                    bodyHeight={brainstemControl.bodyHeight}
                    onSetBodyHeightMode={brainstemControl.onSetBodyHeightMode}
                    onSetBodyHeight={brainstemControl.onSetBodyHeight}
                    onRefreshBodyHeight={brainstemControl.onRefreshBodyHeight}
                    hasDedicatedRearCamera={hasDedicatedRearStream}
                    onReconnect={!brainstemControl.state.connected && controlEndpoint
                      ? () => {
                        void brainstemControl.manualReconnect();
                        controlVideo.reconnect();
                      }
                      : undefined}
                    workspaceSettings={{
                      themePreference: productTheme,
                      onChangeTheme: setProductTheme,
                      alertsEnabled,
                      onToggleAlerts: () => setAlertsEnabled(current => !current),
                      onLowLatencyChange: handleLowLatencyChange,
                      connection: {
                        host: directEndpoint?.host ?? '',
                        port: directEndpoint?.port ?? 13145,
                        connected: brainstemControl.state.connected,
                        readonlyConnected: Boolean(statusObservation),
                        connectedRobot: activeConnectedRobot,
                        lastSyncLabel: workspaceLastSync,
                        firmwareVersion: workspaceRobotVersion,
                        onConnectControl: async (nextHost, nextPort, meta) => {
                          const metaId = (meta as { id?: string } | undefined)?.id;
                          const resolved = await resolveEndpointForConnect(nextHost, nextPort, metaId ?? connectedRobotMeta?.id ?? robotOtaProfile?.deviceId);
                          if (!resolved) {
                            setRobotConnectionVisible(true);
                            return false;
                          }
                          ssidMigrationEpochRef.current += 1;
                          const ok = await brainstemControl.connect(resolved.endpoint, resolved.principal);
                          if (ok) {
                            rememberedControl.remember(resolved.endpoint, resolved.principal);
                            setControlEndpoint(resolved.endpoint);
                            recordConnectedRobot(resolved.endpoint, meta);
                          }
                          return ok;
                        },
                        onDisconnect: handleDisconnectRobot,
                      },
                    }}
                    operationCallbacks={brainstemControl.operationCallbacks}
                    onListGestures={brainstemControl.listGestures}
                    operationReadiness={brainstemControl.operationReadiness}
                    manualControlBlockedReason={brainstemControl.touchBlockedReason ?? undefined}
                    onNotifications={() => notify('状态提醒', '设备异常将在界面实时提示', 'info')}
                    robotName={workspaceDeviceName}
                    robotType={brainstemControl.state.connected ? '已连接' : brainstemControl.reconnecting ? '连接中…' : '未连接'}
                    videoProbeHost={lanVideoOrigin && isBrainstemLanAvailable() ? directEndpoint?.host ?? null : null}
                    voiceEndpoint={navigationBinding?.endpoint ?? (isBrainstemLanAvailable() && lanVideoOrigin ? lanVideoOrigin : null)}
                    voiceViewerToken={navigationBinding?.viewerToken}
                    allowLocalVoiceHttp={isBrainstemLanAvailable()}
                    stageDimensions={webTargetStage}
                    webStageMode={Platform.OS === 'web' ? webStageMode : undefined}
                    onToggleWebStageMode={Platform.OS === 'web' ? () => setWebStageMode(current => current === 'g20-16-9' ? 'fill' : 'g20-16-9') : undefined}
                  />
                ) : null}

                  {stage === 'main' ? (
                    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safeArea, { backgroundColor: isDark ? FSD_CHARCOAL_BG : appColors.background }]}>
                      <AppToast notice={notice} onDismiss={() => setNotice(null)} withinSafeArea />
                      <View style={styles.screen}>
                        <ProfileScreen
                          initialDeviceOpen={profileDeviceOpen}
                          onOpenControl={() => openRobotPage('control')}
                          onOpenRobotConnection={() => setRobotConnectionVisible(true)}
                          onOpenDataPrivacy={openDataPrivacy}
                          alertsEnabled={alertsEnabled}
                          batteryPercent={null}
                          connected={workspaceConnected}
                          canDisconnect={Boolean(controlEndpoint || directEndpoint || workspaceConnected)}
                          deviceName={workspaceDeviceName}
                          deviceType={workspaceDeviceType}
                          firmwareVersion={workspaceRobotVersion}
                          lastSyncLabel={workspaceLastSync}
                          canOpenFirmwareUpdate
                          canOpenProvisioning={false}
                          onConnect={() => setRobotConnectionVisible(true)}
                          onDisconnect={() => { void handleDisconnectRobot(); }}
                          onOpenBleDiscovery={() => setStage('ble-discovery')}
                          onOpenFirmwareUpdate={() => setStage('firmware-update')}
                          onOpenProvisioning={() => setStage('provisioning')}
                          onCheckUpdate={handleCheckAppUpdate}
                          onRetry={() => notify('状态同步', '连接设备后自动同步实时状态', 'info')}
                          onToggleAlerts={() => setAlertsEnabled(current => !current)}
                          runtimeHours={null}
                          safetyLock={null}
                          deviceId={directEndpoint ? directEndpointLabel : '未连接'}
                          robotVersion={workspaceRobotVersion}
                        />
                      </View>
                    </SafeAreaView>
                  ) : null}
                </View>
                {!(stage === 'control' && effectiveIsLandscape) ? <RobotMainNav active={workspaceTab} onChange={openRobotPage} /> : null}
              </View>
            </View>
          </AppearanceControlContext.Provider>
        ) : null}

        <Modal
          animationType="slide"
          onRequestClose={closeDataPrivacy}
          presentationStyle="fullScreen"
          supportedOrientations={['landscape-left', 'landscape-right']}
          visible={dataPrivacyVisible}
        >
          <DataPrivacyScreen onBack={closeDataPrivacy} />
        </Modal>

        {stage !== 'main' ? <AppToast notice={notice} onDismiss={() => setNotice(null)} /> : null}
      </SafeAreaProvider>
    </ThemePreferenceContext.Provider>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  safeAreaLandscape: { paddingRight: ROBOT_MAIN_NAV_LANDSCAPE_SPACE },
  screen: { flex: 1 },
  webConsoleBackdrop: { alignItems: 'center', justifyContent: 'center' },
  webConsoleStageFlush: { overflow: 'hidden', position: 'relative' },
  webConsoleStageFramed: { backgroundColor: FSD_CHARCOAL_BG, borderColor: 'rgba(255, 255, 255, 0.08)', borderRadius: 20, borderWidth: 1, overflow: 'hidden', position: 'relative' },
});
