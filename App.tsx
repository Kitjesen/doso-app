import { setStatusBarHidden, setStatusBarStyle, StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, BackHandler, Keyboard, Modal, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { images } from './src/assets';
import { AppToast, ToastNotice } from './src/components/AppToast';
import { RobotMainNav, ROBOT_MAIN_NAV_LANDSCAPE_SPACE, type RobotMainTab } from './src/components/BottomNav';
import { LandscapeGuard } from './src/components/LandscapeGuard';
import { checkAndPromptAppUpdate, formatAppUpdateCheckError, resumePendingApkInstall } from './src/features/app-update/promptAppUpdate';
import { collectHudFaults } from './src/components/controlHudModel';
import { getControlPolicyOptions, getPolicyStance, type ControlJointState } from './src/features/control/controlOperations';
import {
  hasFatalRobotFault,
  JointFaultLatch,
  type JointFaultLatchObserveOptions,
  type JointFaultLatchSnapshot,
} from './src/features/control/robotFaultDictionary';
import { useBrainstemControl } from './src/features/control/useBrainstemControl';
import { loadControlPreferences, patchControlPreferences } from './src/features/control/controlPreferences';
import { useBrainstemTelemetry, type BrainstemMotorTelemetryEvent } from './src/features/control/useBrainstemTelemetry';
import { useG20Input } from './src/features/control/useG20Input';
import { useRememberedBrainstemConnection } from './src/features/control/useRememberedBrainstemConnection';
import { useRobotHardwareStatus } from './src/features/control/useRobotHardwareStatus';
import {
  evaluateSsidPollTransition,
  INITIAL_SSID_POLL_STATE,
  pickAutoReacquireTarget,
  verifyRememberedHotspotTarget,
  type SsidPollState,
} from './src/features/robot-lifecycle/autoReacquireRobot';
import { matchRobotHotspot, ROBOT_HOTSPOT_HOST } from './src/features/robot-lifecycle/robotHotspotRules';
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
  const robotConnectionVisibleRef = useRef(robotConnectionVisible);
  robotConnectionVisibleRef.current = robotConnectionVisible;
  const [dataPrivacyVisible, setDataPrivacyVisible] = useState(false);
  const [profileDeviceOpen, setProfileDeviceOpen] = useState(false);
  const [productTheme, setProductTheme] = useState<'light' | 'dark' | null>('dark');
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  useEffect(() => {
    let mounted = true;
    void loadControlPreferences()
      .then(saved => {
        if (mounted) setAlertsEnabled(saved.alertsEnabled);
      })
      .catch(() => undefined);
    return () => { mounted = false; };
  }, []);
  const handleToggleAlerts = useCallback(() => {
    setAlertsEnabled(current => {
      const next = !current;
      void patchControlPreferences({ alertsEnabled: next }).catch(() => undefined);
      return next;
    });
  }, []);
  const [, setLowLatencyMode] = useState(true);
  const handleLowLatencyChange = useCallback((enabled: boolean) => {
    setLowLatencyMode(enabled);
  }, []);
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const [firmwareUpdateBadgeState, setFirmwareUpdateBadgeState] = useState<Readonly<{ targetKey: string; text: string }> | null>(null);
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
  const firmwareBackPressRef = useRef<(() => void) | null>(null);
  const controlExitPending = useRef(false);
  const controlExitRevision = useRef(0);
  const lastHudBackPressAtRef = useRef(0);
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
      .catch((err) => {
        notify('应用更新', formatAppUpdateCheckError(err), 'error');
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
        shouldPrompt: (info) => Boolean(info.forceUpdate || info.mandatory || autoUpdatePromptedCodeRef.current !== info.versionCode),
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
        onDownloadError: (reason) => {
          if (!cancelled) notify('应用更新', reason || '下载失败', 'error');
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
    let startupTimer: ReturnType<typeof setTimeout> | null = null;
    const resumePendingOptions = {
      onStatus: (label: string) => {
        if (!cancelled && (label.startsWith('下载中') || label === '请允许安装后返回' || label === '正在安装')) {
          notify('应用更新', label, 'info', label.startsWith('下载中') ? null : 3200);
        }
      },
      onDownloadError: (reason?: string) => {
        if (!cancelled) notify('应用更新', reason || '下载失败', 'error');
      },
    };
    // Also check persisted pending APK installs on cold launch (e.g. OS killed the process in Unknown Sources settings).
    void resumePendingApkInstall(resumePendingOptions)
      .then(res => {
        if (!cancelled && !res) {
          startupTimer = setTimeout(runSilentCheck, 2500);
        }
      })
      .catch(() => {
        if (!cancelled) {
          startupTimer = setTimeout(runSilentCheck, 2500);
        }
      });
    const subscription = AppState.addEventListener('change', (nextState) => {
      const resumed = prevAppState !== 'active' && nextState === 'active';
      prevAppState = nextState;
      if (!resumed) return;
      if (startupTimer) {
        clearTimeout(startupTimer);
        startupTimer = null;
      }
      void resumePendingApkInstall(resumePendingOptions).then(res => {
        if (!cancelled && !res) runSilentCheck();
      });
    });
    return () => {
      cancelled = true;
      if (startupTimer) clearTimeout(startupTimer);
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
  const rememberedControlRef = useRef(rememberedControl);
  rememberedControlRef.current = rememberedControl;

  useEffect(() => {
    if (rememberedControl.error) Alert.alert('自动连接设置未保存', rememberedControl.error);
  }, [rememberedControl.error]);

  const [controlSelection, setControlSelection] = useState<{ ownerKey: string; endpoint: BrainstemGrpcEndpoint } | null>(null);
  const controlEndpoint = controlSelection?.ownerKey === WORKSPACE_OWNER_KEY ? controlSelection.endpoint : null;
  const controlEndpointRef = useRef<BrainstemGrpcEndpoint | null>(null);
  controlEndpointRef.current = controlEndpoint;
  const setControlEndpoint = useCallback((endpoint: BrainstemGrpcEndpoint | null) => {
    setControlSelection(endpoint ? { ownerKey: WORKSPACE_OWNER_KEY, endpoint } : null);
  }, []);

  const [hotspotAutoConnectVerified, setHotspotAutoConnectVerified] = useState(false);
  const hotspotAutoConnectVerifiedRef = useRef(false);
  const [hotspotVerifyPulse, setHotspotVerifyPulse] = useState(0);
  const brainstemConnectedRef = useRef(false);
  const prevBrainstemConnectedRef = useRef(false);

  useEffect(() => {
    const conn = rememberedControl.connection;
    const hasHotspotIdentity = Boolean(conn?.deviceId?.trim());
    if (Platform.OS !== 'android' || !conn || conn.endpoint.host !== ROBOT_HOTSPOT_HOST || !hasHotspotIdentity) {
      hotspotAutoConnectVerifiedRef.current = false;
      setHotspotAutoConnectVerified(false);
      return undefined;
    }
    if (robotConnectionVisible) {
      hotspotAutoConnectVerifiedRef.current = false;
      setHotspotAutoConnectVerified(false);
      return undefined;
    }
    let cancelled = false;
    let verifyGen = 0;
    let activeVerifyGen: number | null = null;
    let lastCheckedSsid: string | null | undefined = undefined;
    let verifiedState = false;
    let lastDiscoveryFallbackAt = 0;
    const setVerified = (next: boolean) => {
      verifiedState = next;
      if (!cancelled) {
        hotspotAutoConnectVerifiedRef.current = next;
        setHotspotAutoConnectVerified(next);
      }
    };
    const isProbeCurrent = (gen: number) => !cancelled && verifyGen === gen && AppState.currentState === 'active';
    const verifyHotspot = async (force = false) => {
      if (cancelled || robotConnectionVisibleRef.current) return;
      if (!force && (activeVerifyGen !== null || brainstemConnectedRef.current)) return;
      if (AppState.currentState !== 'active') return;
      const myGen = ++verifyGen;
      activeVerifyGen = myGen;
      try {
        const joined = typeof wifiDiscoveryAdapter.joinedHotspotSsid === 'function'
          ? await wifiDiscoveryAdapter.joinedHotspotSsid().catch(() => null)
          : null;
        if (!isProbeCurrent(myGen)) return;
        const ssid = joined || await wifiDiscoveryAdapter.currentSsid().catch(() => null);
        if (!isProbeCurrent(myGen)) return;
        const ssidChanged = ssid !== lastCheckedSsid;
        if (ssidChanged) {
          lastDiscoveryFallbackAt = 0;
          if (!force && verifiedState) {
            // Network changed away from previously verified hotspot; invalidate before re-probing.
            setVerified(false);
          }
        }
        lastCheckedSsid = ssid;
        const initial = verifyRememberedHotspotTarget({
          currentSsid: ssid,
          expectedDeviceId: conn.deviceId,
          expectedHotspotSsid: conn.hotspotSsid,
        });
        if (!isProbeCurrent(myGen)) return;
        if (initial === 'verified') {
          setVerified(true);
          return;
        }
        if (initial === 'rejected') {
          setVerified(false);
          return;
        }
        const probedGateway = typeof wifiDiscoveryAdapter.probeRobotHost === 'function'
          ? await wifiDiscoveryAdapter.probeRobotHost(ROBOT_HOTSPOT_HOST, 1200).catch(() => null)
          : null;
        if (!isProbeCurrent(myGen)) return;
        let candidates = probedGateway ? [probedGateway] : [];
        let finalVerdict = verifyRememberedHotspotTarget({
          currentSsid: ssid,
          expectedDeviceId: conn.deviceId,
          expectedHotspotSsid: conn.hotspotSsid,
          discoveredRobots: candidates,
        });
        // Direct HTTP gateway probing omits mDNS hotspotSsid and lacks robotId when OTA is stopped.
        // If no positive identity mismatch was observed, consult bounded discovery for the gateway's
        // advertised identity before rejecting (rate-limited on background polls to avoid NSD storms).
        const expectedId = conn.deviceId?.trim() || null;
        const positiveIdMismatch = Boolean(
          expectedId
          && probedGateway?.robotId?.trim()
          && probedGateway.robotId.trim() !== expectedId,
        );
        const missingIdentityEvidence = !probedGateway || !probedGateway.robotId?.trim();
        const nowMs = Date.now();
        const canRunDiscoveryFallback = typeof wifiDiscoveryAdapter.discoverLanRobots === 'function'
          && (force || nowMs - lastDiscoveryFallbackAt >= 15_000);
        if (
          finalVerdict !== 'verified'
          && !positiveIdMismatch
          && missingIdentityEvidence
          && canRunDiscoveryFallback
        ) {
          lastDiscoveryFallbackAt = nowMs;
          const discovered = await wifiDiscoveryAdapter.discoverLanRobots!(1500, [ROBOT_HOTSPOT_HOST]).catch(() => null);
          if (!isProbeCurrent(myGen)) return;
          const gatewayAds = (discovered?.robots ?? []).filter(r => r.host === ROBOT_HOTSPOT_HOST);
          if (gatewayAds.length > 0) {
            candidates = [...gatewayAds, ...candidates];
            finalVerdict = verifyRememberedHotspotTarget({
              currentSsid: ssid,
              expectedDeviceId: conn.deviceId,
              expectedHotspotSsid: conn.hotspotSsid,
              discoveredRobots: candidates,
            });
          }
        } else if (
          finalVerdict !== 'verified'
          && !positiveIdMismatch
          && missingIdentityEvidence
          && !ssidChanged
          && verifiedState
        ) {
          // Discovery fallback was skipped purely due to rate limiting on the same already-verified network;
          // keep the verified state intact instead of cancelling a slow in-flight auto-connect handshake.
          return;
        }
        if (isProbeCurrent(myGen)) {
          setVerified(finalVerdict === 'verified');
        }
      } catch {
        if (isProbeCurrent(myGen)) setVerified(false);
      } finally {
        if (activeVerifyGen === myGen) activeVerifyGen = null;
      }
    };
    setVerified(false);
    void verifyHotspot(true);
    const appStateSub = AppState.addEventListener('change', nextState => {
      // Advance lifecycle generation on every foreground/background transition so probes
      // started before backgrounding can never publish or block a fresh foreground check.
      verifyGen += 1;
      activeVerifyGen = null;
      setVerified(false);
      if (nextState === 'active') {
        void verifyHotspot(true);
      }
    });
    const pollTimer = setInterval(() => {
      if (!brainstemConnectedRef.current && AppState.currentState === 'active') {
        void verifyHotspot(false);
      }
    }, 3000);
    return () => {
      cancelled = true;
      verifyGen += 1;
      activeVerifyGen = null;
      hotspotAutoConnectVerifiedRef.current = false;
      appStateSub.remove();
      clearInterval(pollTimer);
    };
  }, [rememberedControl.connection, hotspotVerifyPulse, robotConnectionVisible]);

  const canAutoConnectRemembered = !rememberedControl.connection
    || Platform.OS !== 'android'
    || rememberedControl.connection.endpoint.host !== ROBOT_HOTSPOT_HOST
    || hotspotAutoConnectVerified;
  const activeAutoHost = controlEndpoint?.host ?? rememberedControl.connection?.endpoint.host ?? null;
  const canAutoReconnectActive = Platform.OS !== 'android'
    || activeAutoHost !== ROBOT_HOTSPOT_HOST
    || hotspotAutoConnectVerified;

  const brainstemControl = useBrainstemControl({
    ownerKey: WORKSPACE_OWNER_KEY,
    ready: robotConnectionVisible || isRobotWorkspace || stage === 'firmware-update',
    autoConnectEndpoint: !robotConnectionVisible
      ? (canAutoConnectRemembered ? rememberedControl.connection?.endpoint : null)
      : null,
    autoConnectPrincipal: rememberedControl.connection?.principal,
    autoReconnectEnabled: !robotConnectionVisible && canAutoReconnectActive,
    canAutoReconnect: (endpoint) => !robotConnectionVisibleRef.current
      && (Platform.OS !== 'android' || endpoint.host !== ROBOT_HOTSPOT_HOST || hotspotAutoConnectVerifiedRef.current),
  });
  const brainstemControlRef = useRef(brainstemControl);
  brainstemControlRef.current = brainstemControl;
  brainstemConnectedRef.current = brainstemControl.state.connected;

  useEffect(() => {
    const wasConnected = prevBrainstemConnectedRef.current;
    prevBrainstemConnectedRef.current = brainstemControl.state.connected;
    if (
      wasConnected
      && !brainstemControl.state.connected
      && Platform.OS === 'android'
      && rememberedControl.connection?.endpoint.host === ROBOT_HOTSPOT_HOST
    ) {
      hotspotAutoConnectVerifiedRef.current = false;
      setHotspotAutoConnectVerified(false);
      setHotspotVerifyPulse(n => n + 1);
    }
  }, [brainstemControl.state.connected, rememberedControl.connection?.endpoint.host]);

  useEffect(() => {
    if (stage !== 'control') setControlStatusCardOpen(false);
    if (stage === 'joint-status' || robotConnectionVisible) setOpenSettingsSignal(0);
  }, [robotConnectionVisible, stage]);

  useEffect(() => {
    brainstemControl.setImuNotifyEnabled(stage === 'joint-status' || (stage === 'control' && controlStatusCardOpen));
  }, [brainstemControl.setImuNotifyEnabled, controlStatusCardOpen, stage]);

  useEffect(() => {
    if (rememberedControl.connection && canAutoConnectRemembered && !controlEndpoint && !robotConnectionVisible) {
      setControlEndpoint(rememberedControl.connection.endpoint);
    }
  }, [canAutoConnectRemembered, rememberedControl.connection, controlEndpoint, robotConnectionVisible, setControlEndpoint]);

  useEffect(() => {
    if (isRobotWorkspace && !portraitGuardActive) return;
    void brainstemControl.interrupt();
  }, [isRobotWorkspace, portraitGuardActive, brainstemControl.interrupt]);

  // Real robot target epoch: increments only when switching/committing a robot target, never on opening modals.
  const connectionTargetEpochRef = useRef(0);
  const appMotorSafetySyncRef = useRef<((event: BrainstemMotorTelemetryEvent) => void) | null>(null);
  const directTelemetry = useBrainstemTelemetry({
    ownerKey: WORKSPACE_OWNER_KEY,
    endpoint: controlEndpoint,
    sessionKey: `${connectionTargetEpochRef.current}|${brainstemControl.connectionSequence}`,
    active: !robotConnectionVisible && (
      stage === 'main'
      || stage === 'joint-status'
      || ((stage === 'control' || stage === 'firmware-update') && brainstemControl.state.connected)
    ),
    onMotorSnapshot: (event) => {
      appMotorSafetySyncRef.current?.(event);
    },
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

  const controlVideo = useControlVideoReceiver(
    videoConfig,
    stage === 'control' && !robotConnectionVisible,
  );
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
  const g20Controller = useG20Input(stage === 'control' && !robotConnectionVisible, {
    autoStart: true,
    autoApplyStandardPreset: true,
    idleUiQuiet: true,
  });

  const directEndpointLabel = directEndpoint
    ? `${directEndpoint.host.includes(':') ? `[${directEndpoint.host}]` : directEndpoint.host}:${directEndpoint.port}`
    : 'DOSO 机器狗';

  const connectedHotspotSsidRef = useRef<string | null>(null);
  const ssidPollStateRef = useRef<SsidPollState>(INITIAL_SSID_POLL_STATE);
  const ssidReacquireInFlightRef = useRef(false);
  const ssidMigrationEpochRef = useRef(0);
  const appMountedRef = useRef(true);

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

  const handleHotspotSsidRenamed = useCallback((nextSsid: string, host?: string | null) => {
    const cleanSsid = nextSsid.trim();
    if (!cleanSsid) return;
    const targetHost = host?.trim() || controlEndpointRef.current?.host || directEndpoint?.host || null;
    connectedHotspotSsidRef.current = cleanSsid;
    setConnectedRobotMeta(prev => (
      prev && (!targetHost || prev.host === targetHost)
        ? { ...prev, hotspotSsid: cleanSsid }
        : prev
    ));
    const remembered = rememberedControl.connection;
    if (remembered && (!targetHost || remembered.endpoint.host === targetHost)) {
      rememberedControl.remember(remembered.endpoint, remembered.principal, {
        ...(remembered.deviceId ? { deviceId: remembered.deviceId } : {}),
        hotspotSsid: cleanSsid,
      });
    }
  }, [directEndpoint?.host, rememberedControl]);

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
        // Release any active or in-flight control session before local TLS identity lookup so native
        // BrainstemGrpcModule.runIdentity() does not reject with `busy`.
        if (
          brainstemControlRef.current.state.connected
          || brainstemControlRef.current.state.phase === 'connecting'
          || brainstemControlRef.current.reconnecting
        ) {
          await brainstemControlRef.current.disconnect();
        }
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
    connectionTargetEpochRef.current += 1;
    const channel: 'wifi' | 'hotspot' = meta?.channel
      ?? (endpoint.host === ROBOT_HOTSPOT_HOST ? 'hotspot' : 'wifi');
    const rawName = meta?.name?.trim() ?? '';
    const isUuidName = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawName);
    const cleanName = (rawName && !isUuidName ? rawName : '')
      || meta?.model?.trim()
      || (meta?.hotspotSsid ? matchRobotHotspot(meta.hotspotSsid)?.label ?? meta.hotspotSsid.trim() : '')
      || (channel === 'hotspot' ? '机器狗热点' : 'DOSO 机器狗');
    connectedHotspotSsidRef.current = meta?.hotspotSsid?.trim() || null;
    const summary: ConnectedRobotSummary = {
      ...(meta?.id ? { id: meta.id } : {}),
      name: cleanName,
      ...(meta?.model ? { model: meta.model } : {}),
      host: endpoint.host,
      port: endpoint.port,
      channel,
      ...(meta?.hotspotSsid ? { hotspotSsid: meta.hotspotSsid } : {}),
      ...(meta?.firmwareVersion ? { firmwareVersion: meta.firmwareVersion } : {}),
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

  const rememberedHotspotHint = !controlEndpoint
    && rememberedControl.connection?.endpoint.host === ROBOT_HOTSPOT_HOST
    && !hotspotAutoConnectVerified
    ? rememberedControl.connection
    : null;
  const migrationProbeHost = controlEndpoint?.host ?? rememberedHotspotHint?.endpoint.host ?? null;

  useEffect(() => {
    if (
      Platform.OS !== 'android'
      || !migrationProbeHost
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
        currentHost: migrationProbeHost,
        now: Date.now(),
      });
      ssidPollStateRef.current = decision.nextState;
      if (decision.action !== 'reacquire' || !ssid) return;
      ssidReacquireInFlightRef.current = true;
      const migrationEpoch = ssidMigrationEpochRef.current;
      try {
        const rememberedForEndpoint = rememberedControl.connection?.endpoint.host === migrationProbeHost
          ? rememberedControl.connection
          : null;
        const previousRobotId = connectedRobotMeta?.id
          ?? robotOtaProfile?.deviceId
          ?? rememberedForEndpoint?.deviceId
          ?? null;
        const previousHotspotSsid = connectedHotspotSsidRef.current
          ?? rememberedForEndpoint?.hotspotSsid
          ?? null;
        let discoveredRobots: Parameters<typeof pickAutoReacquireTarget>[0]['discoveredRobots'];
        if (typeof wifiDiscoveryAdapter.discoverLanRobots === 'function') {
          const hintHosts = controlEndpoint
            ? Array.from(new Set([ROBOT_HOTSPOT_HOST, controlEndpoint.host]))
            : [];
          const payload = await wifiDiscoveryAdapter.discoverLanRobots(3000, hintHosts).catch(() => null);
          discoveredRobots = payload?.robots ?? [];
        }
        if (pollStopped || ssidMigrationEpochRef.current !== migrationEpoch || !brainstemControlRef.current.canReconnectAfterFailure) return;
        const target = pickAutoReacquireTarget({
          currentSsid: ssid,
          discoveredRobots,
          previousHost: migrationProbeHost,
          previousRobotId,
          previousHotspotSsid,
        });
        if (target && target.host !== migrationProbeHost && (controlEndpoint || target.host !== ROBOT_HOTSPOT_HOST)) {
          const resolved = await resolveEndpointForConnect(target.host, target.port, target.id ?? previousRobotId);
          if (!resolved) return;
          if (pollStopped || ssidMigrationEpochRef.current !== migrationEpoch || !brainstemControlRef.current.canReconnectAfterFailure) return;
          const ok = await brainstemControl.autoConnect(resolved.endpoint, resolved.principal, {
            allowWhileAutoPaused: true,
            verifiedTarget: true,
          });
          // Commit UI/remembered endpoint atomically using migrationEpoch (NOT pollStopped, which flips
          // when autoConnect itself updates busy/connected state before this promise settles).
          if (ok && appMountedRef.current && ssidMigrationEpochRef.current === migrationEpoch && !robotConnectionVisibleRef.current) {
            if (resolved.endpoint.host === ROBOT_HOTSPOT_HOST) {
              hotspotAutoConnectVerifiedRef.current = true;
              setHotspotAutoConnectVerified(true);
            }
            rememberedControl.remember(resolved.endpoint, resolved.principal, {
              ...(target.id ? { deviceId: target.id } : {}),
              ...(target.hotspotSsid ? { hotspotSsid: target.hotspotSsid } : {}),
            });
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
        if (
          !pollStopped
          && ssidMigrationEpochRef.current === migrationEpoch
          && brainstemControlRef.current.canReconnectAfterFailure
          && controlEndpoint
          && target
          && target.host === controlEndpoint.host
          && (controlEndpoint.host !== ROBOT_HOTSPOT_HOST || hotspotAutoConnectVerifiedRef.current)
        ) {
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
    migrationProbeHost,
    brainstemControl.state.connected,
    brainstemControl.state.failureCode,
    brainstemControl.autoConnect,
    brainstemControl.disconnect,
    brainstemControl.retryNow,
    connectedRobotMeta?.id,
    controlVideo.reconnect,
    recordConnectedRobot,
    rememberedControl.connection?.deviceId,
    rememberedControl.connection?.endpoint.host,
    rememberedControl.connection?.hotspotSsid,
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
        if (!dismissControlOverlay.current?.()) {
          const now = Date.now();
          if (now - lastHudBackPressAtRef.current > 2_000) {
            lastHudBackPressAtRef.current = now;
            notify('再按一次退出', '再按一次返回键退出应用', 'info', 2_000);
            return true;
          }
          void openRobotPage(null);
        }
        return true;
      }
      if (stage === 'joint-status' || stage === 'main') {
        void openRobotPage('control');
        return true;
      }
      if (stage === 'firmware-update') {
        if (firmwareBackPressRef.current) {
          firmwareBackPressRef.current();
        } else {
          returnToDeviceSettings();
        }
        return true;
      }
      if (stage === 'ble-discovery' || stage === 'provisioning') {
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
  const sameHostRobotMeta = connectedRobotMeta && directEndpoint && connectedRobotMeta.host === directEndpoint.host
    ? connectedRobotMeta
    : null;
  // Prefer live OTA profile version; fall back to discovery metadata for the same selected robot
  // when OTA service is offline — never fall back to locomotion policy IDs (profile.current).
  const resolvedRobotFirmwareVersion = robotOtaProfile?.currentVersion?.trim()
    || sameHostRobotMeta?.firmwareVersion?.trim()
    || undefined;
  const activeHotspotSsid = sameHostRobotMeta?.hotspotSsid
    ?? connectedHotspotSsidRef.current
    ?? (directEndpoint && rememberedControl.connection?.endpoint.host === directEndpoint.host
      ? rememberedControl.connection.hotspotSsid
      : undefined)
    ?? undefined;
  const activeConnectedRobot: ConnectedRobotSummary | null = brainstemControl.state.connected && directEndpoint
    ? (connectedRobotMeta && connectedRobotMeta.host === directEndpoint.host
      ? {
        ...connectedRobotMeta,
        ...(robotOtaProfile?.deviceId && !connectedRobotMeta.id ? { id: robotOtaProfile.deviceId } : {}),
        ...(robotOtaProfile?.model && !connectedRobotMeta.model ? { model: robotOtaProfile.model } : {}),
        ...(activeHotspotSsid && !connectedRobotMeta.hotspotSsid ? { hotspotSsid: activeHotspotSsid } : {}),
        ...(resolvedRobotFirmwareVersion && !connectedRobotMeta.firmwareVersion ? { firmwareVersion: resolvedRobotFirmwareVersion } : {}),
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
        ...(activeHotspotSsid ? { hotspotSsid: activeHotspotSsid } : {}),
        ...(resolvedRobotFirmwareVersion ? { firmwareVersion: resolvedRobotFirmwareVersion } : {}),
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
  const workspaceRobotVersion = resolvedRobotFirmwareVersion || '待同步';
  const workspaceLastSync = statusObservation?.observedAt ? lastSeenLabel(statusObservation.observedAt) : '尚未同步';

  const connectedRobotMetaRef = useRef(connectedRobotMeta);
  connectedRobotMetaRef.current = connectedRobotMeta;
  const prevOtaProfileTargetKeyRef = useRef<string | null>(null);
  const otaTargetIdentityKey = directEndpoint?.host?.trim()
    ? `${directEndpoint.host.trim()}:${directEndpoint.port ?? 13145}|${connectedRobotMeta?.id ?? ''}|${activeHotspotSsid ?? ''}|${connectionTargetEpochRef.current}`
    : null;
  useEffect(() => {
    const host = directEndpoint?.host?.trim() || null;
    const port = directEndpoint?.port ?? 13145;
    if (prevOtaProfileTargetKeyRef.current !== otaTargetIdentityKey) {
      prevOtaProfileTargetKeyRef.current = otaTargetIdentityKey;
      setRobotOtaProfile(null);
    }
    if (!host || !workspaceConnected) {
      if (host === ROBOT_HOTSPOT_HOST) {
        setRobotOtaProfile(null);
      }
      return undefined;
    }
    let cancelled = false;
    void readRobotLocalOtaStatus(host)
      .then((status) => {
        if (cancelled) return;
        const profile = status.profile;
        const learnedDeviceId = profile.deviceId?.trim() || undefined;
        const currentCtrl = controlEndpointRef.current;
        const remembered = rememberedControlRef.current.connection;
        const sameRememberedTarget = Boolean(
          remembered
          && remembered.endpoint.host === host
          && remembered.endpoint.port === port,
        );
        const rememberedDeviceId = sameRememberedTarget ? (remembered?.deviceId?.trim() || '') : '';
        const rememberedIsHotspotAlias = Boolean(
          rememberedDeviceId
          && (
            (remembered?.hotspotSsid && rememberedDeviceId === remembered.hotspotSsid.trim())
            || matchRobotHotspot(rememberedDeviceId) !== null
          ),
        );
        if (learnedDeviceId && rememberedDeviceId && rememberedDeviceId !== learnedDeviceId && !rememberedIsHotspotAlias) {
          // Shared gateway or reassigned IP responded with a different robot than remembered.
          // Never overwrite the remembered identity; stop auto-connect and wait for user selection.
          setRobotOtaProfile(null);
          hotspotAutoConnectVerifiedRef.current = false;
          setHotspotAutoConnectVerified(false);
          void brainstemControlRef.current.disconnect();
          return;
        }
        const isConnectedControlTarget = Boolean(
          brainstemControlRef.current.state.connected
          && currentCtrl?.host === host
          && currentCtrl.port === port,
        );
        if (host === ROBOT_HOTSPOT_HOST && !isConnectedControlTarget) {
          // Read-only telemetry on the shared 192.168.50.1 gateway must not populate
          // identity metadata or backfill remembered control records for an unverified robot.
          return;
        }
        setRobotOtaProfile(profile);
        const learnedVersion = profile.currentVersion?.trim() || undefined;
        const channel: 'wifi' | 'hotspot' = host === '192.168.50.1' ? 'hotspot' : 'wifi';
        const resolvedName = learnedDeviceId || profile.model?.trim() || (channel === 'hotspot' ? '机器狗热点' : 'DOSO 机器狗');
        // Backfill missing or hotspot-alias deviceId only for an active, verified control session on the same target.
        if (
          learnedDeviceId
          && sameRememberedTarget
          && (!rememberedDeviceId || rememberedIsHotspotAlias)
          && isConnectedControlTarget
        ) {
          const rememberedHotspot = remembered!.hotspotSsid ?? connectedHotspotSsidRef.current ?? undefined;
          rememberedControlRef.current.remember(remembered!.endpoint, remembered!.principal, {
            deviceId: learnedDeviceId,
            ...(rememberedHotspot ? { hotspotSsid: rememberedHotspot } : {}),
          });
        }
        setConnectedRobotMeta((prev) => {
          const sameHost = Boolean(prev && prev.host === host);
          const keepExistingName = sameHost && prev!.name && prev!.name !== 'DOSO 机器狗' && prev!.name !== '机器狗热点' && prev!.name !== '机器狗';
          return {
            id: learnedDeviceId || (sameHost ? prev?.id : undefined),
            name: keepExistingName ? prev!.name : resolvedName,
            model: profile.model?.trim() || (sameHost ? prev?.model : undefined),
            host,
            port,
            channel: sameHost && prev?.channel ? prev.channel : channel,
            ...(sameHost && prev?.hotspotSsid ? { hotspotSsid: prev.hotspotSsid } : {}),
            ...(learnedVersion || (sameHost && prev?.firmwareVersion)
              ? { firmwareVersion: learnedVersion || prev?.firmwareVersion }
              : {}),
          };
        });
        void saveRecentRobot({
          id: learnedDeviceId,
          name: resolvedName,
          model: profile.model?.trim() || undefined,
          host,
          port,
          channel,
          ...(connectedHotspotSsidRef.current ? { hotspotSsid: connectedHotspotSsidRef.current } : {}),
          firmwareVersion: learnedVersion,
        }).catch(() => undefined);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [directEndpoint?.host, directEndpoint?.port, otaTargetIdentityKey, workspaceConnected, brainstemControl.state.connected]);

  // Default to X-stance stairs mode once per robot identity/connection epoch (never bleed across
  // distinct robots sharing the 192.168.50.1 hotspot gateway, never re-trigger on modal open or
  // deviceId backfill on the same open session, and never dispatch before initial motor telemetry
  // confirms zero fatal joint faults).
  const robotOtaProfileRef = useRef(robotOtaProfile);
  robotOtaProfileRef.current = robotOtaProfile;
  const defaultStairsHandledRef = useRef<{ hostPort: string; deviceIdentity: string; epoch: number; connSeq: number } | null>(null);
  const appJointFaultLatchRef = useRef(new JointFaultLatch());
  const appFatalJointFaultRef = useRef(false);
  const appLatchedNonClearableRef = useRef(false);
  const appNonClearableJointIdsRef = useRef<readonly string[]>([]);
  const appFatalJointIdsRef = useRef<readonly string[]>([]);
  const appLiveHostPort = directEndpoint?.host ? `${directEndpoint.host}:${directEndpoint.port}` : '';
  const appLiveDeviceIdentity = robotOtaProfile?.deviceId?.trim()
    || connectedRobotMeta?.id?.trim()
    || activeHotspotSsid?.trim()
    || '';
  const applyAppMotorSafety = (
    joints: readonly ControlJointState[] | undefined,
    sampleSeq?: number,
    options?: JointFaultLatchObserveOptions,
  ): JointFaultLatchSnapshot => {
    const liveHostPort = controlEndpointRef.current?.host
      ? `${controlEndpointRef.current.host}:${controlEndpointRef.current.port}`
      : appLiveHostPort;
    const liveDevId = robotOtaProfileRef.current?.deviceId?.trim()
      || connectedRobotMetaRef.current?.id?.trim()
      || connectedHotspotSsidRef.current?.trim()
      || activeHotspotSsid?.trim()
      || '';
    const liveIsAliasOrEmpty = !liveDevId
      || (!robotOtaProfileRef.current?.deviceId?.trim() && matchRobotHotspot(liveDevId) !== null);
    appJointFaultLatchRef.current.syncSession(
      brainstemControlRef.current.state.connected && Boolean(liveHostPort),
      {
        baseKey: liveHostPort
          ? `${liveHostPort}|${connectionTargetEpochRef.current}|${brainstemControlRef.current.connectionSequence}`
          : '',
        deviceIdentity: liveDevId,
        isAliasOrEmpty: liveIsAliasOrEmpty,
      },
    );
    const snap = appJointFaultLatchRef.current.observe(joints, sampleSeq, options);
    appLatchedNonClearableRef.current = snap.hasNonClearable;
    appNonClearableJointIdsRef.current = snap.nonClearableJointIds;
    appFatalJointIdsRef.current = snap.fatalJointIds;
    appFatalJointFaultRef.current = snap.hasFatal
      || hasFatalRobotFault(collectHudFaults({
        runtimeState: {
          ...brainstemControlRef.current.runtimeState,
          joints,
        },
        sessionError: null,
        recoveryError: null,
      }));
    return snap;
  };
  appMotorSafetySyncRef.current = (event) => {
    applyAppMotorSafety(event.joints, event.motorEventSeq > 0 ? event.motorEventSeq : undefined, {
      observedAtMs: event.motorObservedAtMs,
      allowHealthyClear: event.motorAccepted,
      allowCurrentOnline: event.motorAccepted,
    });
  };
  const liveMotorState = directTelemetry.getLiveMotorTelemetryState();
  const renderMotorEventSeq = directTelemetry.motorEventSeq ?? 0;
  // Inherit authoritative producer trust verdict (motorAccepted / motorObservedAtMs); never re-upgrade
  // a motor event using connection-level presentation.fresh when liveMotorState.eventSeq === renderMotorEventSeq.
  const useLiveMotorState = liveMotorState.eventSeq > 0 && liveMotorState.eventSeq >= renderMotorEventSeq;
  const effectiveSafetyJoints = useLiveMotorState
    ? liveMotorState.joints
    : directTelemetry.presentation?.runtimeState.joints;
  const effectiveSafetySeq = Math.max(liveMotorState.eventSeq, renderMotorEventSeq);
  const effectiveSafetyObservedAtMs = useLiveMotorState
    ? liveMotorState.motorObservedAtMs
    : directTelemetry.motorObservedAtMs;
  const effectiveSafetyAccepted = useLiveMotorState
    ? liveMotorState.motorAccepted
    : directTelemetry.motorAccepted;
  const appJointFaultLatchSnapshot = applyAppMotorSafety(
    effectiveSafetyJoints,
    effectiveSafetySeq > 0 ? effectiveSafetySeq : undefined,
    {
      observedAtMs: effectiveSafetyObservedAtMs,
      allowHealthyClear: effectiveSafetyAccepted,
      allowCurrentOnline: effectiveSafetyAccepted,
    },
  );
  brainstemControl.setExternalFatalMotorFaultGate(() => appFatalJointFaultRef.current);
  brainstemControl.setExternalClearFaultGate((jointIds) => {
    const liveSnap = appJointFaultLatchRef.current.snapshot();
    if (!jointIds || jointIds.length === 0) {
      return !appFatalJointFaultRef.current && !liveSnap.hasFatal && !liveSnap.hasNonClearable && !appLatchedNonClearableRef.current;
    }
    const blocked = new Set([...liveSnap.fatalJointIds, ...liveSnap.nonClearableJointIds]);
    return jointIds.every(id => Number.isInteger(id) && id >= 0 && id <= 15 && !blocked.has(String(id)));
  });
  useEffect(() => {
    if (!directEndpoint?.host) {
      defaultStairsHandledRef.current = null;
      appJointFaultLatchRef.current.reset();
      appFatalJointFaultRef.current = false;
      appLatchedNonClearableRef.current = false;
      appNonClearableJointIdsRef.current = [];
      appFatalJointIdsRef.current = [];
    }
  }, [directEndpoint?.host]);
  useEffect(() => {
    if (!brainstemControl.state.connected || !directEndpoint?.host) {
      return;
    }
    const runtime = brainstemControl.runtimeState;
    const hostPort = `${directEndpoint.host}:${directEndpoint.port}`;
    const deviceIdentity = appLiveDeviceIdentity;
    const epoch = connectionTargetEpochRef.current;
    const connSeq = brainstemControl.connectionSequence;
    const latchSnap = appJointFaultLatchSnapshot;
    const fatalFaultActive = appFatalJointFaultRef.current || latchSnap.hasFatal || runtime.faultStatus === 'active';
    if (runtime.policyCatalogStatus !== 'synced') return;
    // Wait for a CURRENT online device motor-telemetry snapshot on THIS connection before auto-switching
    // stairs policy so an existing fatal joint fault, all-offline snapshot, or previous connection's telemetry
    // never bypasses the gate.
    if (!latchSnap.hasCurrentOnlineDeviceMotorTelemetry) return;
    const prevHandled = defaultStairsHandledRef.current;
    if (prevHandled && prevHandled.hostPort === hostPort && prevHandled.epoch === epoch && prevHandled.connSeq === connSeq) {
      if (prevHandled.deviceIdentity === deviceIdentity) return;
      const prevWasAliasOrEmpty = !prevHandled.deviceIdentity || matchRobotHotspot(prevHandled.deviceIdentity) !== null;
      if (prevWasAliasOrEmpty && deviceIdentity) {
        // Same open session backfilled deviceId after default-stairs handling; migrate identity without re-switching.
        prevHandled.deviceIdentity = deviceIdentity;
        return;
      }
    }
    if (runtime.fsmState !== 'grounded') {
      // Never disturb a robot that is already standing, walking, or transitioning when the app connects.
      if (runtime.fsmState && runtime.fsmState !== 'unknown') {
        defaultStairsHandledRef.current = { hostPort, deviceIdentity, epoch, connSeq };
      }
      return;
    }
    if (
      fatalFaultActive
      || runtime.controlOwner === 'robot-remote'
      || runtime.controlOwner === 'robot-remote-avoid'
      || runtime.recoveryMode?.selected
      || brainstemControl.bodyHeight?.active
      || brainstemControl.operationReadiness.switchPolicy?.ready !== true
    ) {
      return;
    }
    const xStairs = getControlPolicyOptions(runtime).find(
      option => getPolicyStance(option) === 'x' && (option.terrainModeId ?? option.id) === 'stairs',
    );
    defaultStairsHandledRef.current = { hostPort, deviceIdentity, epoch, connSeq };
    if (!xStairs || runtime.currentPolicy?.id === xStairs.id) return;
    void brainstemControlRef.current.action('switch-profile', xStairs.id, undefined, {
      authorizeBeforeDispatch: () => {
        const liveSnap = appJointFaultLatchRef.current.snapshot();
        return connectionTargetEpochRef.current === epoch
          && brainstemControlRef.current.connectionSequence === connSeq
          && liveSnap.hasCurrentOnlineDeviceMotorTelemetry
          && !liveSnap.hasFatal
          && !appFatalJointFaultRef.current
          && brainstemControlRef.current.runtimeState.faultStatus !== 'active';
      },
    }).catch(() => undefined);
  }, [
    brainstemControl.state.connected,
    brainstemControl.connectionSequence,
    brainstemControl.runtimeState,
    brainstemControl.bodyHeight?.active,
    brainstemControl.operationReadiness.switchPolicy?.ready,
    directTelemetry.presentation?.runtimeState.joints,
    directEndpoint?.host,
    directEndpoint?.port,
    appLiveDeviceIdentity,
    appJointFaultLatchSnapshot.hasFatal,
    appJointFaultLatchSnapshot.hasCurrentOnlineDeviceMotorTelemetry,
  ]);

  const robotOtaBadgeTargetKey = [
    directEndpoint?.host ?? '',
    directEndpoint?.port ?? '',
    connectionTargetEpochRef.current,
    robotOtaProfile?.deviceId ?? '',
    connectedRobotMeta?.id ?? '',
    activeHotspotSsid ?? '',
    robotOtaProfile?.model ?? connectedRobotMeta?.model ?? '',
    robotOtaProfile?.hardwareRevision ?? '',
  ].join('|');
  const firmwareUpdateBadge = directEndpoint?.host && firmwareUpdateBadgeState?.targetKey === robotOtaBadgeTargetKey
    ? firmwareUpdateBadgeState.text
    : null;
  const robotOtaBadgeKey = `${robotOtaBadgeTargetKey}|${robotOtaProfile?.currentVersion ?? ''}|${workspaceRobotVersion}`;

  useEffect(() => {
    let cancelled = false;
    const capturedTargetKey = robotOtaBadgeTargetKey;
    if (!directEndpoint?.host) {
      setFirmwareUpdateBadgeState(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      const profileSnapshot = robotOtaProfileRef.current;
      void fetchPublicStableFirmware({
        model: profileSnapshot?.model ?? connectedRobotMetaRef.current?.model ?? 'THUNDER 01',
        hardwareRevision: profileSnapshot?.hardwareRevision,
      })
        .then((latest) => {
          if (cancelled) return;
          if (!latest) {
            setFirmwareUpdateBadgeState(null);
            return;
          }
          const liveProfile = robotOtaProfileRef.current;
          if (liveProfile) {
            setFirmwareUpdateBadgeState(
              isReleaseNewerThanRobot(latest.release, liveProfile)
                ? { targetKey: capturedTargetKey, text: `有新版本 v${latest.release.version}` }
                : null,
            );
            return;
          }
          if (latest.release.artifactType === 'release_bundle') {
            setFirmwareUpdateBadgeState(null);
            return;
          }
          const robotVer = workspaceRobotVersion !== '待同步' ? workspaceRobotVersion : null;
          if (robotVer && (compareFirmwareVersions(latest.release.version, robotVer) ?? 0) > 0) {
            setFirmwareUpdateBadgeState({ targetKey: capturedTargetKey, text: `有新版本 v${latest.release.version}` });
          } else {
            setFirmwareUpdateBadgeState(null);
          }
        })
        .catch(() => {
          if (!cancelled) setFirmwareUpdateBadgeState(null);
        });
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [robotOtaBadgeKey, robotOtaBadgeTargetKey, directEndpoint?.host, workspaceRobotVersion]);

  const handleEnterFirmwareSafeState = useCallback(async (
    onStep?: (step: SafePrepStep) => void,
    expectedHost?: string | null,
    expectedDeviceId?: string | null,
    expectedConnectionEpoch?: number | null,
  ) => {
    const expected = expectedHost?.trim() ?? '';
    const expectedDev = expectedDeviceId?.trim() || null;
    const expectedEpoch = typeof expectedConnectionEpoch === 'number' && Number.isFinite(expectedConnectionEpoch)
      ? expectedConnectionEpoch
      : connectionTargetEpochRef.current;
    const isTargetStillMatched = (): boolean => {
      const connectedHost = controlEndpointRef.current?.host?.trim() ?? '';
      if (!expected || !connectedHost || expected !== connectedHost || !brainstemControlRef.current.state.connected) {
        return false;
      }
      if (connectionTargetEpochRef.current !== expectedEpoch) return false;
      if (expectedDev) {
        // Fail closed when live control target identity is missing or mismatched — never command
        // sit-down/disable on a replacement robot whose OTA profile has not backfilled yet.
        const liveOtaDev = robotOtaProfileRef.current?.deviceId?.trim()
          || connectedRobotMetaRef.current?.id?.trim()
          || null;
        if (!liveOtaDev || liveOtaDev !== expectedDev) return false;
      }
      return true;
    };
    if (!isTargetStillMatched()) {
      throw new Error('target_control_mismatch');
    }
    await runRobotSafePrepSequence({
      readSnapshot: () => {
        const ctrl = brainstemControlRef.current;
        if (!isTargetStillMatched()) {
          return {
            connected: false,
            fsmKind: null,
            motorOutputEnabled: null,
            owner: null,
            criticalMotorFault: null,
            activeModeId: null,
          };
        }
        const st = ctrl.state.status;
        return {
          connected: ctrl.state.connected,
          fsmKind: st?.fsmKind ?? null,
          motorOutputEnabled: st?.motorOutputEnabled ?? null,
          owner: st?.owner ?? null,
          criticalMotorFault: appFatalJointFaultRef.current ? true : (st?.criticalMotorFault ?? null),
          activeModeId: ctrl.state.profile?.activeModeId ?? null,
        };
      },
      sit: () => {
        if (!isTargetStillMatched()) {
          return Promise.reject(new Error('target_control_mismatch'));
        }
        if (appFatalJointFaultRef.current) {
          return Promise.reject(new Error('critical_motor_fault'));
        }
        return brainstemControlRef.current.action('sit-down', undefined, undefined, { blockOnExternalFatal: true });
      },
      disableMotor: () => {
        if (!isTargetStillMatched()) {
          return Promise.reject(new Error('target_control_mismatch'));
        }
        if (appFatalJointFaultRef.current) {
          return Promise.reject(new Error('critical_motor_fault'));
        }
        return brainstemControlRef.current.action('disable', undefined, undefined, { blockOnExternalFatal: true });
      },
      onStep,
    });
  }, []);

  const handleOpenFirmwareConnection = useCallback(() => {
    setRobotConnectionVisible(true);
  }, []);

  const handleStandaloneFirmwareQuickConnect = useCallback(async (
    nextHost: string,
    nextPort = 13145,
    meta?: RobotDiscoveryConnectMeta,
  ) => {
    const cleanNextHost = nextHost.trim();
    const currentMeta = connectedRobotMetaRef.current;
    const sameLanHost = Boolean(
      cleanNextHost
      && cleanNextHost !== ROBOT_HOTSPOT_HOST
      && currentMeta?.host === cleanNextHost,
    );
    const trustedOtaId = meta?.id?.trim()
      && (cleanNextHost !== ROBOT_HOTSPOT_HOST || meta.idVerified !== false)
      ? meta.id.trim()
      : undefined;
    const candidateId = trustedOtaId || (sameLanHost ? currentMeta?.id : undefined);
    const resolved = await resolveEndpointForConnect(cleanNextHost, nextPort, candidateId);
    if (!resolved) {
      setRobotConnectionVisible(true);
      return false;
    }
    ssidMigrationEpochRef.current += 1;
    const ok = await brainstemControlRef.current.connect(resolved.endpoint, resolved.principal);
    if (ok) {
      const latestMeta = connectedRobotMetaRef.current;
      const verifiedDeviceId = trustedOtaId
        || (resolved.endpoint.host !== ROBOT_HOTSPOT_HOST && latestMeta?.host === resolved.endpoint.host
          ? latestMeta.id
          : undefined);
      rememberedControlRef.current.remember(resolved.endpoint, resolved.principal, {
        ...(verifiedDeviceId ? { deviceId: verifiedDeviceId } : {}),
        ...(meta?.hotspotSsid ? { hotspotSsid: meta.hotspotSsid } : {}),
      });
      setControlEndpoint(resolved.endpoint);
      recordConnectedRobot(resolved.endpoint, verifiedDeviceId || !meta
        ? meta
        : { ...meta, id: undefined });
    }
    return ok;
  }, [recordConnectedRobot, resolveEndpointForConnect]);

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
          onPrepareTargetSwitch={() => brainstemControl.disconnect()}
          onHotspotSsidRenamed={handleHotspotSsidRenamed}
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
            if (typeof ssidMigrationEpochRef !== 'undefined') ssidMigrationEpochRef.current += 1;
            setControlEndpoint(snapshot.endpoint);
            setStage('control');
            setRobotConnectionVisible(false);
            return true;
          }}
          onOpenControl={async (endpoint, principal, signal, meta) => {
            if (signal.aborted) return false;
            if (typeof ssidMigrationEpochRef !== 'undefined') ssidMigrationEpochRef.current += 1;
            let committed = false;
            const cancelConnection = () => { if (!committed) void brainstemControl.disconnect(); };
            signal.addEventListener('abort', cancelConnection, { once: true });
            try {
              if (!(await brainstemControl.connect(endpoint, principal)) || signal.aborted) return false;
              committed = true;
              const connectMeta = meta as { id?: string; idVerified?: boolean; hotspotSsid?: string } | undefined;
              // Never persist an unverified cached recent-list ID on the shared hotspot gateway;
              // wait for live gateway/OTA identity evidence so robot A's cache never locks out robot B.
              const verifiedConnectId = connectMeta?.id?.trim()
                && (endpoint.host !== ROBOT_HOTSPOT_HOST || connectMeta.idVerified !== false)
                ? connectMeta.id.trim()
                : undefined;
              const rememberMeta = verifiedConnectId || connectMeta?.hotspotSsid
                ? {
                    ...(verifiedConnectId ? { deviceId: verifiedConnectId } : {}),
                    ...(connectMeta?.hotspotSsid ? { hotspotSsid: connectMeta.hotspotSsid } : {}),
                  }
                : undefined;
              rememberedControl.remember(endpoint, principal, rememberMeta);
              setControlEndpoint(endpoint);
              if (typeof recordConnectedRobot === 'function') {
                recordConnectedRobot(endpoint, verifiedConnectId || !connectMeta
                  ? meta
                  : { ...meta, id: undefined });
              }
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
            connectionEpoch={connectionTargetEpochRef.current}
            backPressRef={firmwareBackPressRef}
            onEnterSafeState={brainstemControl.state.connected ? handleEnterFirmwareSafeState : undefined}
            onQuickConnectRobot={handleStandaloneFirmwareQuickConnect}
            onOpenConnection={handleOpenFirmwareConnection}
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
                    landscapeDocksExpanded={brainstemControl.state.connected}
                    autoSelectPhysical
                    defaultDualCameraEnabled={false}
                    onRearCameraActiveChange={setRearCameraActive}
                    showPlanning={false}
                    prepareWorkspaceLeaveRef={prepareControlExit}
                    dismissWorkspaceOverlayRef={dismissControlOverlay}
                    g20Controller={g20Controller}
                    video={videoConfig ? controlVideo.presentation : undefined}
                    videoSurface={videoConfig ? controlVideo.surface : undefined}
                    videoPipSurface={videoConfig ? (controlVideo.pipSurface ?? undefined) : undefined}
                    videoStream={videoConfig ? controlVideo.stream : undefined}
                    videoRotation={videoConfig ? controlVideo.rotation : undefined}
                    rearVideo={shareSingleCameraPip
                      ? { ...controlVideo.presentation, id: `${controlVideo.presentation.id}:pip` }
                      : rearVideoConfig && hasDedicatedRearStream ? controlRearVideo.presentation : undefined}
                    rearVideoSurface={shareSingleCameraPip
                      ? controlVideo.pipSurface ?? undefined
                      : rearVideoConfig && hasDedicatedRearStream ? (controlRearVideo.pipSurface ?? controlRearVideo.surface) : undefined}
                    rearVideoMainSurface={shareSingleCameraPip
                      ? controlVideo.surface ?? undefined
                      : rearVideoConfig && hasDedicatedRearStream ? controlRearVideo.surface : undefined}
                    rearVideoStream={shareSingleCameraPip
                      ? controlVideo.stream
                      : rearVideoConfig && hasDedicatedRearStream ? controlRearVideo.stream : undefined}
                    rearVideoRotation={shareSingleCameraPip
                      ? controlVideo.rotation
                      : rearVideoConfig && hasDedicatedRearStream ? controlRearVideo.rotation : undefined}
                    operationTargetKey={JSON.stringify([WORKSPACE_OWNER_KEY, directEndpoint?.host, directEndpoint?.port, directEndpoint?.transport, controlEndpoint?.clientIdentityAlias, connectionTargetEpochRef.current, brainstemControl.connectionSequence])}
                    faultDeviceKey={robotOtaProfile?.deviceId?.trim() || connectedRobotMeta?.id?.trim() || activeHotspotSsid?.trim() || undefined}
                    jointFaultLatch={appJointFaultLatchRef.current}
                    getLiveMotorTelemetryState={directTelemetry.getLiveMotorTelemetryState}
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
                    firmwareConnectionEpoch={connectionTargetEpochRef.current}
                    onEnterFirmwareSafeState={brainstemControl.state.connected ? handleEnterFirmwareSafeState : undefined}
                    firmwareUpdateBadge={firmwareUpdateBadge}
                    canRecall={false}
                    recallBlockedReason="暂不支持召回"
                    directConnection={controlEndpoint
                      ? directTelemetry.presentation ?? { ...describeDirectRobotConnection(null), endpointLabel: directEndpointLabel }
                      : directConnection.presentation ?? describeDirectRobotConnection(null)}
                    runtimeState={controlEndpoint
                      ? (brainstemControl.state.connected
                        ? {
                          ...brainstemControl.runtimeState,
                          battery: directTelemetry.presentation?.runtimeState.battery,
                          joints: directTelemetry.presentation?.runtimeState.joints,
                          motorTelemetryObservedAt: directTelemetry.presentation?.runtimeState.motorTelemetryObservedAt,
                          motorTelemetrySeq: directTelemetry.presentation?.runtimeState.motorTelemetrySeq,
                          motorTelemetryStartSeq: directTelemetry.presentation?.runtimeState.motorTelemetryStartSeq,
                          motorTelemetryEventSeq: directTelemetry.presentation?.runtimeState.motorTelemetryEventSeq,
                          motorTelemetryFresh: directTelemetry.presentation?.runtimeState.motorTelemetryFresh,
                          motorTelemetryAccepted: directTelemetry.presentation?.runtimeState.motorTelemetryAccepted,
                          robotLinkLatencyMs: brainstemControl.latencyMs,
                        }
                        : describeDirectRobotConnection(null).runtimeState)
                      : (directConnection.presentation?.runtimeState ?? describeDirectRobotConnection(null).runtimeState)}
                    speedMode={brainstemControl.speedMode}
                    speedLimit={brainstemControl.speedLimit}
                    onChangeSpeedMode={brainstemControl.setSpeedMode}
                    onChangeSpeedLimitScale={brainstemControl.setSpeedLimitScale}
                    bodyHeight={brainstemControl.bodyHeight}
                    onSetBodyHeightMode={brainstemControl.onSetBodyHeightMode}
                    onSetBodyHeight={brainstemControl.onSetBodyHeight}
                    onRefreshBodyHeight={brainstemControl.onRefreshBodyHeight}
                    hasDedicatedRearCamera={hasDedicatedRearStream}
                    onReconnect={!brainstemControl.state.connected && controlEndpoint
                      ? () => {
                        const migrationEpoch = ++ssidMigrationEpochRef.current;
                        const capturedEndpoint = controlEndpoint;
                        const rememberedForCaptured = rememberedControl.connection?.endpoint.host === capturedEndpoint.host
                          ? rememberedControl.connection
                          : null;
                        const sameHostMeta = connectedRobotMeta?.host === capturedEndpoint.host
                          ? connectedRobotMeta
                          : null;
                        const capturedRobotId = rememberedForCaptured?.deviceId
                          ?? sameHostMeta?.id
                          ?? (capturedEndpoint.host === ROBOT_HOTSPOT_HOST ? null : robotOtaProfile?.deviceId)
                          ?? null;
                        const capturedHotspotSsid = sameHostMeta?.hotspotSsid
                          ?? connectedHotspotSsidRef.current
                          ?? rememberedForCaptured?.hotspotSsid
                          ?? null;
                        const isExplicitReconnectStillCurrent = () => (
                          appMountedRef.current
                          && ssidMigrationEpochRef.current === migrationEpoch
                          && !robotConnectionVisibleRef.current
                          && !brainstemControlRef.current.state.connected
                        );
                        const isAutoMigrationAllowed = () => (
                          isExplicitReconnectStillCurrent()
                          && brainstemControlRef.current.canReconnectAfterFailure
                        );
                        const tryMigrateToDiscoveredRobot = async (ssid: string | null) => {
                          if (!isAutoMigrationAllowed()) return;
                          const discovered = typeof wifiDiscoveryAdapter.discoverLanRobots === 'function'
                            ? await wifiDiscoveryAdapter.discoverLanRobots(2500, [ROBOT_HOTSPOT_HOST, capturedEndpoint.host]).catch(() => null)
                            : null;
                          if (!isAutoMigrationAllowed()) return;
                          const target = pickAutoReacquireTarget({
                            currentSsid: ssid ?? '',
                            discoveredRobots: discovered?.robots ?? [],
                            previousHost: capturedEndpoint.host,
                            previousRobotId: capturedRobotId,
                            previousHotspotSsid: capturedHotspotSsid,
                          });
                          if (target && target.host !== capturedEndpoint.host) {
                            const resolved = await resolveEndpointForConnect(
                              target.host,
                              target.port,
                              target.id ?? capturedRobotId,
                            );
                            if (!resolved || !isAutoMigrationAllowed()) return;
                            const migrated = await brainstemControl.autoConnect(resolved.endpoint, resolved.principal, {
                              allowWhileAutoPaused: true,
                              verifiedTarget: true,
                            });
                            if (migrated && appMountedRef.current && ssidMigrationEpochRef.current === migrationEpoch && !robotConnectionVisibleRef.current) {
                              if (resolved.endpoint.host === ROBOT_HOTSPOT_HOST) {
                                hotspotAutoConnectVerifiedRef.current = true;
                                setHotspotAutoConnectVerified(true);
                              }
                              rememberedControl.remember(resolved.endpoint, resolved.principal, {
                                ...(target.id ? { deviceId: target.id } : {}),
                                ...(target.hotspotSsid ? { hotspotSsid: target.hotspotSsid } : {}),
                              });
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
                            if (migrated) {
                              void brainstemControl.disconnect();
                              return;
                            }
                          }
                          if (isAutoMigrationAllowed() && capturedEndpoint.host === ROBOT_HOTSPOT_HOST && ssid && !matchRobotHotspot(ssid)) {
                            notify('未连热点', '请切回机器狗热点', 'info');
                          } else if (isAutoMigrationAllowed() && (discovered?.robots?.length ?? 0) > 0) {
                            notify('重连失败', '请从连接页选择设备', 'info');
                          }
                        };
                        void (async () => {
                          if (Platform.OS === 'android' && capturedEndpoint.host === ROBOT_HOTSPOT_HOST) {
                            const joined = typeof wifiDiscoveryAdapter.joinedHotspotSsid === 'function'
                              ? await wifiDiscoveryAdapter.joinedHotspotSsid().catch(() => null)
                              : null;
                            if (!isExplicitReconnectStillCurrent()) return;
                            const ssid = joined || await wifiDiscoveryAdapter.currentSsid().catch(() => null);
                            if (!isExplicitReconnectStillCurrent()) return;
                            if (ssid && !matchRobotHotspot(ssid)) {
                              if (isAutoMigrationAllowed()) {
                                await tryMigrateToDiscoveredRobot(ssid);
                              } else {
                                notify('未连热点', '请切回机器狗热点', 'info');
                              }
                              return;
                            }
                            // Verify which robot owns the shared 192.168.50.1 gateway BEFORE opening
                            // control or video, so switching to another robot never connects under A's identity.
                            // Keep explicit operator reconnect available even when stop_unconfirmed is latched.
                            const hasCapturedIdentity = Boolean(capturedRobotId?.trim());
                            let hotspotVerified = false;
                            if (hasCapturedIdentity) {
                              let verdict = verifyRememberedHotspotTarget({
                                currentSsid: ssid,
                                expectedDeviceId: capturedRobotId,
                                expectedHotspotSsid: capturedHotspotSsid,
                              });
                              if (verdict === 'needs-probe') {
                                const probedGateway = typeof wifiDiscoveryAdapter.probeRobotHost === 'function'
                                  ? await wifiDiscoveryAdapter.probeRobotHost(ROBOT_HOTSPOT_HOST, 1200).catch(() => null)
                                  : null;
                                if (!isExplicitReconnectStillCurrent()) return;
                                let candidates = probedGateway ? [probedGateway] : [];
                                verdict = verifyRememberedHotspotTarget({
                                  currentSsid: ssid,
                                  expectedDeviceId: capturedRobotId,
                                  expectedHotspotSsid: capturedHotspotSsid,
                                  discoveredRobots: candidates,
                                });
                                const expectedId = capturedRobotId?.trim() || null;
                                const positiveIdMismatch = Boolean(
                                  expectedId
                                  && probedGateway?.robotId?.trim()
                                  && probedGateway.robotId.trim() !== expectedId,
                                );
                                const missingIdentityEvidence = !probedGateway || !probedGateway.robotId?.trim();
                                if (
                                  verdict !== 'verified'
                                  && !positiveIdMismatch
                                  && missingIdentityEvidence
                                  && typeof wifiDiscoveryAdapter.discoverLanRobots === 'function'
                                ) {
                                  const discovered = await wifiDiscoveryAdapter.discoverLanRobots(1500, [ROBOT_HOTSPOT_HOST]).catch(() => null);
                                  if (!isExplicitReconnectStillCurrent()) return;
                                  const gatewayAds = (discovered?.robots ?? []).filter(r => r.host === ROBOT_HOTSPOT_HOST);
                                  if (gatewayAds.length > 0) {
                                    candidates = [...gatewayAds, ...candidates];
                                    verdict = verifyRememberedHotspotTarget({
                                      currentSsid: ssid,
                                      expectedDeviceId: capturedRobotId,
                                      expectedHotspotSsid: capturedHotspotSsid,
                                      discoveredRobots: candidates,
                                    });
                                  }
                                }
                              }
                              hotspotVerified = verdict === 'verified';
                            }
                            if (!isExplicitReconnectStillCurrent()) return;
                            if (!hotspotVerified) {
                              notify('设备未确认', '请从连接页选择设备', 'info');
                              setRobotConnectionVisible(true);
                              return;
                            }
                            hotspotAutoConnectVerifiedRef.current = true;
                            setHotspotAutoConnectVerified(true);
                          }
                          if (!isExplicitReconnectStillCurrent()) return;
                          controlVideo.reconnect();
                          const ok = await brainstemControl.manualReconnect(
                            capturedEndpoint,
                            rememberedForCaptured?.principal ?? rememberedControl.connection?.principal ?? '',
                          );
                          if (ok || Platform.OS !== 'android' || !isAutoMigrationAllowed()) return;
                          const ssid = await wifiDiscoveryAdapter.currentSsid().catch(() => null);
                          if (!isAutoMigrationAllowed()) return;
                          if (
                            (capturedEndpoint.host === ROBOT_HOTSPOT_HOST && ssid && !matchRobotHotspot(ssid))
                            || (capturedEndpoint.host !== ROBOT_HOTSPOT_HOST)
                          ) {
                            await tryMigrateToDiscoveredRobot(ssid);
                          }
                        })();
                      }
                      : undefined}
                    workspaceSettings={{
                      themePreference: productTheme,
                      onChangeTheme: setProductTheme,
                      alertsEnabled,
                      onToggleAlerts: handleToggleAlerts,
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
                          const cleanNextHost = nextHost.trim();
                          const sameLanHost = Boolean(
                            cleanNextHost
                            && cleanNextHost !== ROBOT_HOTSPOT_HOST
                            && connectedRobotMeta?.host === cleanNextHost,
                          );
                          const trustedMetaId = meta?.id?.trim()
                            && (cleanNextHost !== ROBOT_HOTSPOT_HOST || meta.idVerified !== false)
                            ? meta.id.trim()
                            : undefined;
                          const candidateId = trustedMetaId
                            || (sameLanHost ? (connectedRobotMeta?.id ?? robotOtaProfile?.deviceId) : undefined);
                          const resolved = await resolveEndpointForConnect(cleanNextHost, nextPort, candidateId);
                          if (!resolved) {
                            setRobotConnectionVisible(true);
                            return false;
                          }
                          ssidMigrationEpochRef.current += 1;
                          const ok = await brainstemControl.connect(resolved.endpoint, resolved.principal);
                          if (ok) {
                            const effectiveDeviceId = trustedMetaId
                              || (resolved.endpoint.host !== ROBOT_HOTSPOT_HOST && connectedRobotMeta?.host === resolved.endpoint.host
                                ? connectedRobotMeta.id
                                : undefined);
                            rememberedControl.remember(resolved.endpoint, resolved.principal, {
                              ...(effectiveDeviceId ? { deviceId: effectiveDeviceId } : {}),
                              ...(meta?.hotspotSsid ? { hotspotSsid: meta.hotspotSsid } : {}),
                            });
                            setControlEndpoint(resolved.endpoint);
                            recordConnectedRobot(resolved.endpoint, effectiveDeviceId || !meta
                              ? meta
                              : { ...meta, id: undefined });
                          }
                          return ok;
                        },
                        onHotspotSsidRenamed: handleHotspotSsidRenamed,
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
                          onToggleAlerts={handleToggleAlerts}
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
