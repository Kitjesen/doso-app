import type { BrainstemGrpcProfile } from '../services/brainstemGrpc';
import type { ConnectedRobotSummary, RobotDiscoveryConnectMeta } from './WifiDiscoveryPanel';
import { useControlRobotVideo } from '../features/control/useControlRobotVideo';
import { type ControlMediaCaptureAdapter } from '../features/video/controlMediaModel';
import { useControlMediaCapture } from '../features/video/useControlMediaCapture';
import { beginRobotRecovery, presentRobotRecovery, type RobotRecoveryCommand, type RobotRecoveryOperatorAction, type RobotRecoveryStatus } from '../features/control/robotRecovery';
import { useKeepScreenAwake } from '../features/control/useKeepScreenAwake';
import { controlLandscapeHud, deriveHudAlertBanner } from '../components/controlLandscapeHud';
import { GestureDeckPanel } from '../components/ControlHudPanels';
import { StatusBentoCard } from '../components/StatusBentoCard';
import { ControlVoiceChatPanel } from '../components/ControlVoiceChatPanel';
import { LingtuMapPickerModal, type LingtuMapSafetySummary } from '../components/LingtuMapPickerModal';
import { PointCloudMapView } from '../components/PointCloudMapView';
import { LingtuModePanel } from '../components/LingtuModePanel';
import type { LingtuMapPointCloud } from '../services/lingtuControl';
import {
  resolveControlPaletteMode,
  toggleControlVisualTheme,
  type ControlVisualTheme,
} from '../features/control/controlTheme';
import { MediaGalleryModal } from '../components/MediaGalleryModal';
import { isMediaGalleryAvailable, type MediaGalleryItem } from '../services/controlMediaGallery';
import { useRobotHardwareStatus } from '../features/control/useRobotHardwareStatus';
import { BatteryAlertMonitor, playBatteryPureTone } from '../features/control/batteryAlertCue';
import { useLingtuControl, type LingtuEstopOutcome } from '../features/control/useLingtuControl';
import { useLingtuNavigation } from '../features/control/useLingtuNavigation';
import { useRobotVoiceChat } from '../features/control/useRobotVoiceChat';
import { clampBodyHeightM, clampSpeedLimitPercent, collectHudFaults, DEFAULT_THUNDER_GESTURES, projectHudGestures, scaleControlVector, type HudBodyHeightState, type HudCameraPosition, type HudForwardDirection, type HudGestureCategoryId, type HudGestureInput, type HudHeadlightMode, type HudJointModuleKind, type HudLeftCategory, type HudLegId } from '../components/controlHudModel';
import { computeObservedDeviceJointMask, extractComponentIndices, FaultDismissTracker, hasFatalRobotFault, JointFaultLatch, parseEncodableJointIndex } from '../features/control/robotFaultDictionary';
import type { LiveBrainstemMotorTelemetryState } from '../features/control/useBrainstemTelemetry';
import { matchRobotHotspot } from '../features/robot-lifecycle/robotHotspotRules';
import { deriveRobotControlCapabilities, type DerivedControlCapabilities } from '../features/control/robotControlReadiness';
import { triggerControlHaptic } from '../utils/haptics';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { DosoWordmark, PostureGlyph, normalizeSettingsCategory, renderControlSettings, controlHudColors, controlSettingsColors, type ControlSettingsCategory, type ControlSettingsSnapshot, type ControlSettingsSubview } from '../components/ControlReferenceUi';
import { formatAppUpdateStatus, type AndroidApkReleaseInfo } from '../features/app-update/androidApkUpdater';
import { checkAndPromptAppUpdate, formatAppUpdateCheckError, formatAppUpdateDownloadError, getInstalledAppVersionLabel, openApkDownload } from '../features/app-update/promptAppUpdate';
import {
  applyForwardDirection,
  applyJoystickSensitivity,
  applyVideoStreamPreferences,
  clampSensitivityPercent,
  clampVolumePercent,
  createDefaultControlPreferences,
  estimateClientStorageGb,
  loadControlPreferences,
  patchControlPreferences,
  playControlFeedbackCue,
  startLocalMicrophoneCapture,
  type ControlAccentTone,
  type ControlUserPreferences,
  type LocalMicrophoneSession,
  type StandbySceneId,
  type VideoQualityPreset,
} from '../features/control/controlPreferences';
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, type ImageSourcePropType, type LayoutChangeEvent, LayoutAnimation, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

function animateHudFold() {
  // Global LayoutAnimation.configureNext animates unrelated overlays/modals on Android Fabric
  // (causing Settings & Firmware cards to jump during telemetry ticks); keep dock fold instantaneous.
}
import { SafeAreaView } from 'react-native-safe-area-context';

import { ControlJoystickPair, type JoystickVector } from '../components/ControlJoystick';
import { publishStandbyDriveInput, resetStandbyDriveInput } from '../components/standby3d/standbyDriveBus';
import { ControlVideoSurface, type ControlVideoPresentation } from '../components/ControlVideoSurface';
import { DepthSnapshotView } from '../components/DepthSnapshotView';
import { ControlPanelMotion } from '../components/ControlPanelMotion';
import { ControlGlassTarget, useControlGlass } from '../components/ControlGlass';
import { ControlSetupPage, controlSetupAppearance } from '../components/ControlSetupSurface';
import { JoystickLayoutSettings } from '../components/JoystickLayoutSettings';
import { createDefaultJoystickLayoutPreferences, loadJoystickLayoutPreferences, resetJoystickLayout, resolveJoystickLayout, saveJoystickLayoutPreferences, updateJoystickPlacement, type JoystickPlacement, type JoystickSide } from '../features/control/joystickLayoutPreferences';
import { G20InputPanel } from '../components/G20InputPanel';
import { FirmwareHeaderSteps, FirmwareUpdateScreen, type FirmwareWizardStep } from './FirmwareUpdateScreen';
import type { SafePrepStep } from '../services/directFirmwareOta';
import { G20IntentGate, isG20ButtonMappingReachable, isG20ButtonMappingValid } from '../features/control/g20InputModel';
import type { G20InputController } from '../features/control/useG20Input';
import { Text } from '../components/AppText';
import { getProductAppearance } from '../appearance';
import type { RobotDiagnosticsDeviceClass, RobotDiagnosticsGateway } from '../features/robot-lifecycle/robotDiagnosticsGateway';
import { controlTerrainMotionBlock, controlTerrainSwitchBlock, CONTROL_STANCE_OPTIONS, CONTROL_TERRAIN_MODE_OPTIONS, controlOperationLabels, controlOperationStatusLabels, getActiveStance, getAvailableStances, getControlOperationReadiness, getControlPolicyOptions, getControlTerrainModeOptions, getControlTerrainPolicies, getPolicyStance, resolveStanceSwitchTarget, transitionControlOperationState, type ControlActionReadiness, type ControlInputSource, type ControlJointState, type ControlOperation, type ControlOperationCallbacks, type ControlOperationState, type ControlRuntimeState, type ControlStanceId, type ControlTerrainModeId } from '../features/control/controlOperations';
import { getBrainstemIntegrationReadiness, type BrainstemIntegrationReadiness } from '../services/brainstemIntegrationReadiness';
import { playNativeFeedbackTone, setControlNavigationHidden, speakNativeVoiceText } from '../services/brainstemGrpc';
import { useAppTheme } from '../theme';
import { typography } from '../typography';
import { getControlLayoutMetrics } from './controlLayout';

export type DevelopmentControlInput = Readonly<{
  ready: boolean;
  touchReady?: boolean;
  onTouchBegin?: () => void;
  onTouchEnd?: () => void;
  onDrive: (value: JoystickVector) => void;
  onTurn: (value: JoystickVector) => void;
  onSticks?: (drive: JoystickVector, turn: JoystickVector, sampledAtMonotonicMs?: number) => void;
  onInterrupt: () => void;
}>;

// Capability and connection props describe state; they never grant joystick authority.
type Props = {
  allowInteractionPreview?: boolean;
  showPlanning?: boolean;
  prepareWorkspaceLeaveRef?: RefObject<(() => () => void) | null>;
  dismissWorkspaceOverlayRef?: RefObject<(() => boolean) | null>;
  developmentInput?: DevelopmentControlInput;
  productionInput?: DevelopmentControlInput;
  controlSession?: Readonly<{
    label: string;
    canAcquire: boolean;
    leaseActive: boolean;
    busy: boolean;
    onAcquire: () => void;
    onRelease: () => void;
    error?: string | null;
  }>;
  batteryPercent?: number | null;
  manualControlBlockedReason?: string;
  canUseManualControl: boolean;
  canUseRouteMode: boolean;
  canUseTaskMode: boolean;
  brainstemIntegration?: BrainstemIntegrationReadiness;
  inputSource?: ControlInputSource;
  physicalInputAvailable?: boolean;
  g20Controller?: G20InputController;
  autoSelectPhysical?: boolean;
  connected: boolean;
  directConnection?: Readonly<{ endpointLabel: string; fresh: boolean; summary: string }>;
  diagnosticsDeviceClass: RobotDiagnosticsDeviceClass;
  diagnosticsGateway: RobotDiagnosticsGateway;
  onBack: () => void;
  onOpenConnectionDiagnostics?: () => void;
  onOpenConnection?: () => void;
  onOpenMap?: () => void;
  onOpenTasks?: () => void;
  onOpenRoutes?: () => void;
  onOpenJointStatus?: () => void;
  onStatusCardOpenChange?: (open: boolean) => void;
  openSettingsSignal?: number;
  onOpenWorkspaceSettings?: () => void;
  onOpenFirmwareUpdate?: () => void;
  firmwareUpdateHost?: string | null;
  firmwareConnectionEpoch?: number | null;
  onEnterFirmwareSafeState?: (
    onStep?: (step: SafePrepStep) => void,
    expectedHost?: string | null,
    expectedDeviceId?: string | null,
    expectedConnectionEpoch?: number | null,
  ) => Promise<void>;
  firmwareUpdateBadge?: string | null;
  mapContent?: ReactNode;
  video?: ControlVideoPresentation;
  videoSurface?: ReactNode;
  videoPipSurface?: ReactNode;
  videoStream?: unknown;
  videoRotation?: number;
  rearVideo?: ControlVideoPresentation;
  rearVideoSurface?: ReactNode;
  rearVideoMainSurface?: ReactNode;
  rearVideoStream?: unknown;
  rearVideoRotation?: number;
  mediaCaptureAdapter?: ControlMediaCaptureAdapter;
  onRearCameraActiveChange?: (active: boolean) => void;
  defaultDualCameraEnabled?: boolean;
  /** Private LAN host already used for Brainstem. The probe port is derived from it. */
  videoProbeHost?: string | null;
  voiceEndpoint?: string | null;
  voiceViewerToken?: string;
  allowLocalVoiceHttp?: boolean;
  lingtuEndpoint?: string | null;
  /** Connected landscape docks start expanded unless this is explicitly false. */
  landscapeDocksExpanded?: boolean;
  /** Optional G20 / web-preview system-bar insets. Combined with useSafeAreaInsets. */
  previewSafeInsets?: Readonly<{ top: number; right: number; bottom: number; left: number }>;
  previewSafeAreaGuides?: boolean;
  recovery?: Readonly<{
    status: RobotRecoveryStatus | null;
    profile?: BrainstemGrpcProfile | null;
    onCommand: (command: RobotRecoveryCommand) => Promise<RobotRecoveryStatus>;
  }> | null;
  /** Cloud safety lock. False shows 设备已解锁. Null or true does not claim the device is unlocked. */
  safetyLock?: boolean | null;
  settingsSnapshot?: ControlSettingsSnapshot;
  canRecall?: boolean;
  recallBlockedReason?: string;
  onRecall?: () => void | Promise<void>;
  runtimeState?: ControlRuntimeState;
  operationReadiness?: Partial<Record<ControlOperation, ControlActionReadiness>>;
  operationCallbacks?: ControlOperationCallbacks;
  onListGestures?: () => Promise<readonly Readonly<{ name: string; description: string; durationMs: number }>[]>;
  operationStates?: Partial<Record<ControlOperation, ControlOperationState>>;
  operationTargetKey?: string;
  /** Stable hardware identity (deviceId / hotspot SSID) for scoping fault dismissals across shared IPs. */
  faultDeviceKey?: string;
  /** Shared per-joint fatal/non-clearable fault latch owned by App connection session. */
  jointFaultLatch?: JointFaultLatch;
  /** Synchronous live motor-telemetry state getter for pre-commit dispatch boundaries. */
  getLiveMotorTelemetryState?: () => LiveBrainstemMotorTelemetryState;
  onInputSourceChange?: (source: ControlInputSource) => void;
  onDelegatedAvoidChange?: (active: boolean) => void;
  onNotifications?: () => void;
  routeModeBlockedReason?: string;
  robotImage?: ImageSourcePropType;
  robotName: string;
  robotType: string;
  taskModeBlockedReason?: string;
  stageDimensions?: Readonly<{ width: number; height: number }>;
  webStageMode?: 'g20-16-9' | 'fill';
  onToggleWebStageMode?: () => void;
  speedMode?: 'normal' | 'high' | 'unsupported' | null;
  speedLimit?: Readonly<{
    mode: 'normal' | 'high';
    scale: number;
    serverScaleSupported: boolean;
    normalVxMax: number;
    highVxMax: number;
    effectiveVxMax: number;
    effectiveVyMax: number;
    effectiveYawMax: number;
  }> | null;
  onChangeSpeedMode?: (mode: 'normal' | 'high', speedScale?: number) => Promise<void>;
  onChangeSpeedLimitScale?: (scale: number) => Promise<void>;
  bodyHeight?: HudBodyHeightState | null;
  onSetBodyHeightMode?: (enabled: boolean) => Promise<void>;
  onSetBodyHeight?: (heightM: number) => Promise<void>;
  onRefreshBodyHeight?: () => Promise<void>;
  onReconnect?: () => void;
  reconnecting?: boolean;
  hasDedicatedRearCamera?: boolean;
  workspaceSettings?: Readonly<{
    themePreference: 'light' | 'dark' | null;
    onChangeTheme: (next: 'light' | 'dark' | null) => void;
    alertsEnabled: boolean;
    onToggleAlerts: () => void;
    onLowLatencyChange?: (enabled: boolean) => void;
    connection?: Readonly<{
      host: string;
      port: number;
      connected: boolean;
      connectedRobot?: ConnectedRobotSummary | null;
      readonlyConnected: boolean;
      lastSyncLabel?: string;
      firmwareVersion?: string;
      onConnectControl: (
        host: string,
        port: number,
        meta?: RobotDiscoveryConnectMeta,
      ) => Promise<boolean>;
      onProbeReadOnly?: (host: string, port: number) => Promise<boolean>;
      onDisconnect: () => Promise<void>;
      onHotspotSsidRenamed?: (nextSsid: string, host?: string | null) => void;
      onOpenAdvanced?: () => void;
      onOpenBle?: () => void;
    }>;
  }>;
};

// Offline preview callers keep a no-op. Only the explicitly selected development
// simulation entry injects local input; production never invokes those callbacks.
const ignoreLocalInput = (_value: JoystickVector) => { };
type OperationConfirmation = Readonly<{ action: ControlOperation; policyId?: string; generation: number; allowInSettings?: boolean }>;

type RecoveryProp = NonNullable<Props['recovery']> | null | undefined;

function parseMotorObservedAtMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function useRecoveryOperator(
  recovery: RecoveryProp,
  runtimeState: ControlRuntimeState | undefined,
  blockedReason: string | null,
  onNotice?: (message: string) => void,
  fatalBlocked = false,
  isLiveFatal?: () => boolean,
) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [starting, setStarting] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startSeqRef = useRef(0);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;
  const fatalBlockedRef = useRef(fatalBlocked);
  fatalBlockedRef.current = fatalBlocked;
  const isLiveFatalRef = useRef(isLiveFatal);
  isLiveFatalRef.current = isLiveFatal;
  const clearError = useCallback(() => { setError(null); }, []);
  const dismiss = useCallback(() => {
    if (confirmTimerRef.current) {
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirming(false);
  }, []);
  useEffect(() => () => {
    if (confirmTimerRef.current) {
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
  }, []);
  useEffect(() => {
    if (runtimeState?.controlLink !== 'connected') {
      startSeqRef.current += 1;
      dismiss();
      setError(null);
      setStarting(false);
      setPending(false);
      setCancelPending(false);
    }
  }, [dismiss, runtimeState?.controlLink]);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => { setError(null); }, 5_000);
    return () => { clearTimeout(timer); };
  }, [error]);
  const view = presentRobotRecovery({ status: recovery?.status ?? null, profile: recovery?.profile, runtimeState });
  const effectiveBlockedReason = fatalBlocked ? '存在致命故障' : blockedReason;
  const beginEnabled = Boolean(recovery) && view.actions.begin.enabled && !effectiveBlockedReason && !pending && !cancelPending;
  useEffect(() => {
    if (!beginEnabled || fatalBlocked || view.sessionActive) {
      dismiss();
    }
  }, [beginEnabled, dismiss, fatalBlocked, view.sessionActive]);
  const displayReason = !recovery ? null
    : fatalBlocked ? '存在致命故障'
      : view.sessionActive ? view.reason
        : effectiveBlockedReason && view.actions.begin.enabled ? effectiveBlockedReason
          : view.reason;
  const startRecovery = () => {
    if (!recovery || pending || cancelPending || !view.actions.begin.enabled || effectiveBlockedReason || fatalBlockedRef.current || isLiveFatalRef.current?.()) return;
    dismiss();
    triggerControlHaptic('confirm');
    const seq = ++startSeqRef.current;
    setStarting(true);
    setPending(true);
    setError(null);
    onNoticeRef.current?.('正在恢复');
    void beginRobotRecovery(command => {
      if (startSeqRef.current !== seq) {
        return Promise.reject(new Error('已取消摔倒恢复'));
      }
      if (fatalBlockedRef.current || isLiveFatalRef.current?.()) {
        return Promise.reject(new Error('存在致命故障'));
      }
      return recovery.onCommand(command);
    }).catch(caught => {
      if (startSeqRef.current === seq) {
        const msg = caught instanceof Error && caught.message ? caught.message : '恢复失败';
        setError(msg);
        onNoticeRef.current?.(msg);
      }
    }).finally(() => {
      if (startSeqRef.current === seq) {
        setStarting(false);
        setPending(false);
      }
    });
  };
  const requestBegin = () => {
    if (!beginEnabled || fatalBlockedRef.current || isLiveFatalRef.current?.()) return;
    if (confirming) {
      startRecovery();
      return;
    }
    triggerControlHaptic('confirm');
    setConfirming(true);
    onNoticeRef.current?.('再点确认恢复');
    if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
    confirmTimerRef.current = setTimeout(() => {
      confirmTimerRef.current = null;
      setConfirming(false);
    }, 3_000);
  };
  const followUp = useCallback((action: Extract<RobotRecoveryOperatorAction, 'cancel' | 'exit'>) => {
    // Stable stand uses RobotRecovery.Exit (operator-confirmed, never auto-dispatched on stable-stand).
    if (!recovery || cancelPending) return;
    if (action === 'cancel') {
      if (!starting && !view.actions.cancel.enabled) return;
      dismiss();
      triggerControlHaptic('confirm');
      startSeqRef.current += 1;
      setStarting(false);
      setPending(false);
      setCancelPending(true);
      setError(null);
      void Promise.resolve(recovery.onCommand('cancel')).then(() => {
        onNoticeRef.current?.('已取消');
      }).catch(caught => {
        const msg = caught instanceof Error && caught.message ? caught.message : '取消失败';
        setError(msg);
        onNoticeRef.current?.(msg);
      }).finally(() => { setCancelPending(false); });
      return;
    }
    if (pending || fatalBlockedRef.current || isLiveFatalRef.current?.() || !view.actions[action].enabled) return;
    dismiss();
    triggerControlHaptic('confirm');
    setPending(true);
    setError(null);
    void Promise.resolve(recovery.onCommand(action)).then(() => {
      onNoticeRef.current?.('已站稳');
    }).catch(caught => {
      const msg = caught instanceof Error && caught.message ? caught.message : '退出失败';
      setError(msg);
      onNoticeRef.current?.(msg);
    }).finally(() => { setPending(false); });
  }, [recovery, cancelPending, starting, pending, view.actions, dismiss]);
  return {
    view,
    fatalBlocked,
    confirming,
    pending,
    starting,
    cancelPending,
    error,
    clearError,
    beginEnabled,
    displayReason,
    requestBegin,
    dismiss,
    confirm: startRecovery,
    followUp,
  };
}

function computeLiveTargetedJointSignature(
  joints: readonly ControlJointState[] | undefined,
  jointIds: readonly number[] | undefined,
): string | null {
  if (!jointIds || jointIds.length === 0) return null;
  const deviceJoints = joints?.filter(j => j.source === 'device') ?? [];
  if (deviceJoints.length === 0) return null;
  const byIdx = new Map<number, ControlJointState>();
  for (const j of deviceJoints) {
    const idx = parseEncodableJointIndex(j.id);
    if (idx !== null) byIdx.set(idx, j);
  }
  const uniqueSorted = [...new Set(jointIds)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (const id of uniqueSorted) {
    const j = byIdx.get(id);
    if (!j || j.online !== true) return null;
    const codes = Array.isArray(j.errors)
      ? [...new Set(j.errors.filter(c => Number.isInteger(c) && c > 0))].sort((a, b) => a - b)
      : [];
    if (codes.length === 0) return null;
    const overtemp = typeof j.temperatureC === 'number' && Number.isFinite(j.temperatureC) && j.temperatureC >= 75;
    parts.push(`${id}:${codes.join(',')}${overtemp ? ':ot' : ''}`);
  }
  return parts.join('|');
}

export function ControlScreen({
  allowInteractionPreview = false, showPlanning = true, prepareWorkspaceLeaveRef, dismissWorkspaceOverlayRef,
  developmentInput, productionInput, controlSession, onBack,
  batteryPercent, connected, directConnection, robotName, robotType, canUseManualControl,
  canUseRouteMode, canUseTaskMode, manualControlBlockedReason: rawManualControlBlockedReason,
  routeModeBlockedReason, taskModeBlockedReason, mapContent, video, videoSurface, videoPipSurface, videoStream, videoRotation, rearVideo, rearVideoSurface, rearVideoMainSurface, rearVideoStream, rearVideoRotation, mediaCaptureAdapter, onRearCameraActiveChange, defaultDualCameraEnabled = false, settingsSnapshot, safetyLock, videoProbeHost, landscapeDocksExpanded, previewSafeInsets, previewSafeAreaGuides, recovery,
  onOpenMap, onOpenTasks, onOpenRoutes, onOpenJointStatus, onStatusCardOpenChange, openSettingsSignal, onOpenWorkspaceSettings, onOpenFirmwareUpdate, firmwareUpdateHost, firmwareConnectionEpoch, onEnterFirmwareSafeState, firmwareUpdateBadge, onOpenConnection, onOpenConnectionDiagnostics,
  canRecall, recallBlockedReason, onRecall,
  runtimeState: rawRuntimeState, operationReadiness: rawOperationReadiness, operationCallbacks, onListGestures, operationStates, operationTargetKey, faultDeviceKey, jointFaultLatch, getLiveMotorTelemetryState, brainstemIntegration,
  inputSource, physicalInputAvailable = false, g20Controller, autoSelectPhysical = false, onInputSourceChange, onDelegatedAvoidChange, onNotifications,
  stageDimensions, webStageMode, onToggleWebStageMode, speedMode = null, speedLimit = null, onChangeSpeedMode, onChangeSpeedLimitScale,
  bodyHeight = null, onSetBodyHeightMode, onSetBodyHeight, onRefreshBodyHeight,
  onReconnect, reconnecting = false, hasDedicatedRearCamera, workspaceSettings,
  voiceEndpoint, voiceViewerToken, allowLocalVoiceHttp, lingtuEndpoint,
}: Props) {
  const { colors, isDark } = useAppTheme();
  const appearance = getProductAppearance(isDark);
  const { height: windowHeight, width: windowWidth, fontScale } = useWindowDimensions();
  const height = stageDimensions?.height ?? windowHeight;
  const width = stageDimensions?.width ?? windowWidth;
  const [navigationBottomInset, setNavigationBottomInset] = useState(0);
  const isLandscape = width > height;
  const showLandscapeJoystickVisuals = !isLandscape || g20Controller?.state.available !== true;
  const glass = useControlGlass(isDark, isLandscape);
  const [viewport, setViewport] = useState({ height: 0, width: 0 });
  const [viewportMeasured, setViewportMeasured] = useState(false);
  const viewportRef = useRef(viewport);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [leaving, setLeaving] = useState(false);
  useKeepScreenAwake(appActive && !leaving);
  const controlLinkConnected = connected && (!directConnection || rawRuntimeState?.controlLink === 'connected');
  const useProbeFallback = video == null || video.phase === 'unconfigured';
  const robotVideo = useControlRobotVideo({
    host: videoProbeHost ?? null,
    enabled: appActive && !leaving && useProbeFallback && controlLinkConnected,
  });
  const videoPresentation = useProbeFallback ? robotVideo.presentation ?? video : video;
  const videoFrame = useProbeFallback ? robotVideo.surface ?? videoSurface : videoSurface;
  const [docksExpanded, setDocksExpanded] = useState(landscapeDocksExpanded === true);
  const [leftCategory, setLeftCategory] = useState<HudLeftCategory>('policy');
  const leftCategoryRef = useRef<HudLeftCategory>(leftCategory);
  leftCategoryRef.current = leftCategory;
  const [speedLimitPercent, setSpeedLimitPercent] = useState(100);
  const speedLimitRef = useRef(100);
  speedLimitRef.current = speedLimitPercent;
  const speedLimitSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speedLimitSyncInFlightRef = useRef(false);
  const speedLimitIntentEpochRef = useRef(0);
  const pendingSpeedLimitIntentRef = useRef<{ scale: number; epoch: number; targetKey: string } | null>(null);
  const speedLimitRetryCountRef = useRef(0);
  const didSyncSpeedLimitOnConnectRef = useRef(false);
  const initialSpeedSyncTargetPctRef = useRef<number | null>(null);
  const onChangeSpeedLimitScaleRef = useRef(onChangeSpeedLimitScale);
  onChangeSpeedLimitScaleRef.current = onChangeSpeedLimitScale;
  const speedModeRef = useRef(speedMode);
  speedModeRef.current = speedMode;
  const controlLinkConnectedRef = useRef(controlLinkConnected);
  controlLinkConnectedRef.current = controlLinkConnected;
  const speedLimitTargetKey = `${controlLinkConnected ? '1' : '0'}|${operationTargetKey ?? ''}|${firmwareUpdateHost ?? ''}`;
  const speedLimitTargetKeyRef = useRef(speedLimitTargetKey);
  if (speedLimitTargetKeyRef.current !== speedLimitTargetKey) {
    // Synchronously invalidate any queued/retrying speed-limit intent on disconnect or robot switch
    // so an older robot's retry timer can never push its speed limit onto a newly connected robot.
    speedLimitTargetKeyRef.current = speedLimitTargetKey;
    speedLimitIntentEpochRef.current += 1;
    pendingSpeedLimitIntentRef.current = null;
    speedLimitRetryCountRef.current = 0;
    didSyncSpeedLimitOnConnectRef.current = false;
    initialSpeedSyncTargetPctRef.current = null;
    if (speedLimitSyncTimerRef.current) {
      clearTimeout(speedLimitSyncTimerRef.current);
      speedLimitSyncTimerRef.current = null;
    }
  }
  const [controlPrefsLoaded, setControlPrefsLoaded] = useState(false);
  const flushSpeedLimitScaleSync = useCallback((targetScale: number, intentEpoch: number, targetKey: string) => {
    const isIntentCurrent = (ep: number, tk: string) => (
      mountedRef.current
      && controlLinkConnectedRef.current
      && speedLimitIntentEpochRef.current === ep
      && speedLimitTargetKeyRef.current === tk
      && speedModeRef.current !== 'unsupported'
    );
    const syncFn = onChangeSpeedLimitScaleRef.current;
    if (!syncFn || !isIntentCurrent(intentEpoch, targetKey)) return;
    pendingSpeedLimitIntentRef.current = { scale: targetScale, epoch: intentEpoch, targetKey };
    if (speedLimitSyncInFlightRef.current) return;
    speedLimitSyncInFlightRef.current = true;
    const drain = async () => {
      let retryIntent: { scale: number; epoch: number; targetKey: string } | null = null;
      try {
        while (mountedRef.current && pendingSpeedLimitIntentRef.current !== null) {
          const next = pendingSpeedLimitIntentRef.current;
          pendingSpeedLimitIntentRef.current = null;
          if (!isIntentCurrent(next.epoch, next.targetKey)) break;
          const fn = onChangeSpeedLimitScaleRef.current;
          if (!fn) break;
          try {
            await fn(next.scale);
            if (!isIntentCurrent(next.epoch, next.targetKey)) break;
            speedLimitRetryCountRef.current = 0;
            if (initialSpeedSyncTargetPctRef.current !== null
              && Math.abs(next.scale * 100 - initialSpeedSyncTargetPctRef.current) < 1) {
              initialSpeedSyncTargetPctRef.current = null;
            }
          } catch (caught) {
            if (!isIntentCurrent(next.epoch, next.targetKey)) break;
            const code = caught && typeof caught === 'object' && 'code' in caught ? String((caught as { code: unknown }).code) : '';
            if (
              (code === 'busy' || code === 'precondition')
              && speedLimitRetryCountRef.current < 8
              && pendingSpeedLimitIntentRef.current === null
              && speedLimitSyncTimerRef.current === null
            ) {
              speedLimitRetryCountRef.current += 1;
              retryIntent = next;
              break;
            }
            speedLimitRetryCountRef.current = 0;
          }
        }
      } finally {
        speedLimitSyncInFlightRef.current = false;
        const newerPending = pendingSpeedLimitIntentRef.current;
        if (newerPending && isIntentCurrent(newerPending.epoch, newerPending.targetKey)) {
          flushSpeedLimitScaleSync(newerPending.scale, newerPending.epoch, newerPending.targetKey);
        } else if (
          retryIntent !== null
          && isIntentCurrent(retryIntent.epoch, retryIntent.targetKey)
          && pendingSpeedLimitIntentRef.current === null
          && speedLimitSyncTimerRef.current === null
        ) {
          const toRetry = retryIntent;
          speedLimitSyncTimerRef.current = setTimeout(() => {
            speedLimitSyncTimerRef.current = null;
            if (isIntentCurrent(toRetry.epoch, toRetry.targetKey)) {
              flushSpeedLimitScaleSync(toRetry.scale, toRetry.epoch, toRetry.targetKey);
            }
          }, 250);
        }
      }
    };
    void drain();
  }, []);
  const scheduleSpeedLimitScaleSync = useCallback((percent: number) => {
    initialSpeedSyncTargetPctRef.current = null;
    if (!controlLinkConnected || !onChangeSpeedLimitScaleRef.current || speedModeRef.current === 'unsupported') return;
    const targetScale = clampSpeedLimitPercent(percent) / 100;
    const intentEpoch = ++speedLimitIntentEpochRef.current;
    const targetKey = speedLimitTargetKeyRef.current;
    pendingSpeedLimitIntentRef.current = null;
    speedLimitRetryCountRef.current = 0;
    if (speedLimitSyncTimerRef.current) clearTimeout(speedLimitSyncTimerRef.current);
    speedLimitSyncTimerRef.current = setTimeout(() => {
      speedLimitSyncTimerRef.current = null;
      flushSpeedLimitScaleSync(targetScale, intentEpoch, targetKey);
    }, 80);
  }, [controlLinkConnected, flushSpeedLimitScaleSync]);
  useEffect(() => () => {
    speedLimitIntentEpochRef.current += 1;
    pendingSpeedLimitIntentRef.current = null;
    if (speedLimitSyncTimerRef.current) {
      clearTimeout(speedLimitSyncTimerRef.current);
      speedLimitSyncTimerRef.current = null;
    }
  }, []);
  useEffect(() => {
    if (!controlLinkConnected) {
      didSyncSpeedLimitOnConnectRef.current = false;
      initialSpeedSyncTargetPctRef.current = null;
      pendingSpeedLimitIntentRef.current = null;
      speedLimitRetryCountRef.current = 0;
      if (speedLimitSyncTimerRef.current) {
        clearTimeout(speedLimitSyncTimerRef.current);
        speedLimitSyncTimerRef.current = null;
      }
      return;
    }
    if (!controlPrefsLoaded || !speedLimit?.serverScaleSupported) return;
    const robotPct = clampSpeedLimitPercent(Math.round(speedLimit.scale * 100));
    const localPct = speedLimitRef.current;
    if (!didSyncSpeedLimitOnConnectRef.current) {
      didSyncSpeedLimitOnConnectRef.current = true;
      if (localPct < robotPct) {
        initialSpeedSyncTargetPctRef.current = localPct;
        const initEpoch = ++speedLimitIntentEpochRef.current;
        flushSpeedLimitScaleSync(localPct / 100, initEpoch, speedLimitTargetKeyRef.current);
      } else if (robotPct < localPct) {
        setSpeedLimitPercent(robotPct);
        updateControlPrefs({ speedLimitPercent: robotPct });
      }
      return;
    }
    if (initialSpeedSyncTargetPctRef.current !== null) {
      if (robotPct <= initialSpeedSyncTargetPctRef.current) {
        initialSpeedSyncTargetPctRef.current = null;
      } else if (!speedLimitSyncInFlightRef.current && speedLimitSyncTimerRef.current === null) {
        const initEpoch = ++speedLimitIntentEpochRef.current;
        flushSpeedLimitScaleSync(initialSpeedSyncTargetPctRef.current / 100, initEpoch, speedLimitTargetKeyRef.current);
        return;
      } else {
        return;
      }
    }
    if (!speedLimitSyncInFlightRef.current && speedLimitSyncTimerRef.current === null && robotPct !== localPct) {
      setSpeedLimitPercent(robotPct);
      updateControlPrefs({ speedLimitPercent: robotPct });
    }
  }, [controlLinkConnected, speedLimitTargetKey, controlPrefsLoaded, speedLimit?.serverScaleSupported, speedLimit?.scale, flushSpeedLimitScaleSync]);
  const [sensitivityPercent, setSensitivityPercent] = useState(100);
  const sensitivityRef = useRef(100);
  sensitivityRef.current = sensitivityPercent;
  const [mirroredSticks, setMirroredSticks] = useState(false);
  const [showVirtualDiscControls, setShowVirtualDiscControls] = useState(true);
  const showVirtualDiscControlsRef = useRef(true);
  showVirtualDiscControlsRef.current = showVirtualDiscControls;
  const [lowLatencyMode, setLowLatencyMode] = useState(true);
  const [videoQuality, setVideoQuality] = useState<VideoQualityPreset>('高清');
  const [standbyScene, setStandbyScene] = useState<StandbySceneId>(() => createDefaultControlPreferences().standbyScene);
  const [accentTone, setAccentTone] = useState<ControlAccentTone>('graphite');
  const [visualTheme, setVisualTheme] = useState<ControlVisualTheme>('darkGlass');
  const visualThemeRef = useRef<ControlVisualTheme>('darkGlass');
  visualThemeRef.current = visualTheme;
  const [miniMapCloudState, setMiniMapCloudState] = useState<Readonly<{ key: string; cloud: LingtuMapPointCloud }> | null>(null);
  const [hotspotScanPulse, setHotspotScanPulse] = useState(0);
  const settingsHotspotReleaseRef = useRef<() => void>(() => {});
  const settingsHotspotRescanTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [connectionTipsOpen, setConnectionTipsOpen] = useState(false);
  const [appUpdateBusy, setAppUpdateBusy] = useState(false);
  const [appDownloadBusy, setAppDownloadBusy] = useState(false);
  const [appUpdateStatusLabel, setAppUpdateStatusLabel] = useState<string | null>(null);
  const [availableAppUpdate, setAvailableAppUpdate] = useState<AndroidApkReleaseInfo | null>(null);
  const [firmwareWizardStep, setFirmwareWizardStep] = useState<FirmwareWizardStep>('firmware');
  const [firmwareStepOneReady, setFirmwareStepOneReady] = useState(false);
  const [firmwareUpdateBusy, setFirmwareUpdateBusy] = useState(false);
  const [autoRecord, setAutoRecord] = useState(false);
  const [soundVolumePercent, setSoundVolumePercent] = useState(80);
  const [voiceBroadcastEnabled, setVoiceBroadcastEnabled] = useState(true);
  const [microphoneActive, setMicrophoneActive] = useState(false);
  const [microphoneError, setMicrophoneError] = useState<string | null>(null);
  const micSessionRef = useRef<LocalMicrophoneSession | null>(null);
  const micSeqRef = useRef(0);
  const [storageEstimate, setStorageEstimate] = useState<Readonly<{ usedGb: number; totalGb: number }> | null>(null);
  const controlPrefsRef = useRef<ControlUserPreferences>(createDefaultControlPreferences());
  const controlPrefsLoadedRef = useRef(false);
  const [speedLimitExpanded, setSpeedLimitExpanded] = useState(false);
  const [hudStanceExpanded, setHudStanceExpanded] = useState(false);
  const [hudModesExpanded, setHudModesExpanded] = useState(false);
  const [primaryDockExpanded, setPrimaryDockExpanded] = useState(landscapeDocksExpanded !== false);
  const [cameraDockExpanded, setCameraDockExpanded] = useState(landscapeDocksExpanded !== false);
  const prevLandscapeDocksPropRef = useRef(landscapeDocksExpanded);
  useEffect(() => {
    if (landscapeDocksExpanded === true && prevLandscapeDocksPropRef.current === false) {
      setPrimaryDockExpanded(true);
    }
    prevLandscapeDocksPropRef.current = landscapeDocksExpanded;
  }, [landscapeDocksExpanded]);
  const [confirmingHighSpeed, setConfirmingHighSpeed] = useState(false);
  const [speedModePending, setSpeedModePending] = useState(false);
  const [jointParamsOpen, setJointParamsOpen] = useState(false);
  const [selectedLegId, setSelectedLegId] = useState<HudLegId>('front-left');
  const [jointTempOpen, setJointTempOpen] = useState(false);
  const [tempModuleKind, setTempModuleKind] = useState<HudJointModuleKind>('motor');
  const [faultPanelOpen, setFaultPanelOpen] = useState(false);
  const [faultDismissRevision, setFaultDismissRevision] = useState(0);
  const [clearFaultConfirming, setClearFaultConfirming] = useState(false);
  const clearFaultConfirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearFaultConfirmSnapshotRef = useRef<Readonly<{
    signature: string;
    jointIds: readonly number[] | undefined;
    liveJointSignature: string | null;
  }> | null>(null);
  const resetClearFaultConfirm = useCallback(() => {
    if (clearFaultConfirmTimerRef.current) {
      clearTimeout(clearFaultConfirmTimerRef.current);
      clearFaultConfirmTimerRef.current = null;
    }
    clearFaultConfirmSnapshotRef.current = null;
    setClearFaultConfirming(false);
  }, []);
  const [statusCardOpen, setStatusCardOpen] = useState(false);
  const [mediaGalleryOpen, setMediaGalleryOpen] = useState(false);
  const [mediaGalleryThumbUri, setMediaGalleryThumbUri] = useState<string | null>(null);
  const handleCloseMediaGallery = useCallback(() => {
    setMediaGalleryOpen(false);
  }, []);
  const handleMediaGalleryItemsChanged = useCallback((items: readonly MediaGalleryItem[]) => {
    setMediaGalleryThumbUri(items[0]?.thumbnailUri ?? items[0]?.uri ?? null);
  }, []);
  const mediaGallerySupported = isMediaGalleryAvailable();
  const [hardwareRefreshSignal, setHardwareRefreshSignal] = useState(0);
  const statusCardOpenRef = useRef(false);
  statusCardOpenRef.current = statusCardOpen;
  const robotHardware = useRobotHardwareStatus(
    firmwareUpdateHost ?? videoProbeHost,
    statusCardOpen && appActive && !leaving && controlLinkConnected,
    hardwareRefreshSignal,
  );
  const voiceChatOpenRef = useRef(false);
  const voiceChatEstopRef = useRef<(() => void) | null>(null);
  const lingtuPanelOpenRef = useRef(false);
  const lingtuAvailableRef = useRef(false);
  const lingtuHasTargetRef = useRef(false);
  const lingtuAutonomousRef = useRef(false);
  const lastAutonomousOriginRef = useRef<string | null>(null);
  const lingtuTakeoverPendingRef = useRef(false);
  const touchTakeoverAllowedRef = useRef(false);
  const [lingtuStopRevision, setLingtuStopRevision] = useState(0);
  const lingtuEstopRef = useRef<(() => Promise<LingtuEstopOutcome> | void) | null>(null);
  const lingtuTakeoverRef = useRef<(() => Promise<boolean> | void) | null>(null);
  const lingtuSetPickingMapRef = useRef<((open: boolean) => void) | null>(null);
  const stopStartedHeldLeaseRef = useRef(false);
  const lingtuStopPendingRef = useRef(false);
  const lingtuStopFailedRef = useRef(false);
  const stopAttemptSeqRef = useRef(0);
  const [bodyHeightPanelOpen, setBodyHeightPanelOpen] = useState(false);
  const [bodyHeightDraftM, setBodyHeightDraftM] = useState<number | null>(null);
  const [bodyHeightBusy, setBodyHeightBusy] = useState(false);
  const [bodyHeightError, setBodyHeightError] = useState<string | null>(null);
  const bodyHeightBusyRef = useRef(false);
  const [headlightMode, setHeadlightMode] = useState<HudHeadlightMode>('off');
  const [dualCameraEnabled, setDualCameraEnabled] = useState(defaultDualCameraEnabled === true);
  const [depthModeActive, setDepthModeActive] = useState(false);
  const depthAutoEnabledDualRef = useRef(false);
  const [primaryCamera, setPrimaryCamera] = useState<HudCameraPosition>('front');
  const wantsRearCamera = dualCameraEnabled || primaryCamera === 'rear';
  useEffect(() => {
    onRearCameraActiveChange?.(wantsRearCamera);
  }, [onRearCameraActiveChange, wantsRearCamera]);
  const effectiveRearVideo = rearVideo;
  const effectiveRearSurface = rearVideoSurface;
  const effectiveFrontStream = useProbeFallback ? robotVideo.stream ?? videoStream : videoStream;
  const effectiveFrontRotation = useProbeFallback ? robotVideo.rotation ?? videoRotation : videoRotation;
  const effectiveRearStream = rearVideoStream;
  const effectiveRearRotation = rearVideoRotation;
  const [forwardDirection, setForwardDirection] = useState<HudForwardDirection>('front');
  const forwardDirectionRef = useRef<HudForwardDirection>('front');
  forwardDirectionRef.current = forwardDirection;
  const [selectedBasicAction, setSelectedBasicAction] = useState('walk');
  const [robotGestures, setRobotGestures] = useState<readonly HudGestureInput[]>([]);
  const [gestureListUnimplemented, setGestureListUnimplemented] = useState(false);
  const [gestureCategory, setGestureCategory] = useState<HudGestureCategoryId>('all');
  const [selectedGestureName, setSelectedGestureName] = useState<string | null>(null);
  const [gestureGifPreview, setGestureGifPreview] = useState(true);
  const hasGestureCatalogSupport = typeof onListGestures === 'function';
  const gestureLinkReady = rawRuntimeState?.controlLink === 'connected' && hasGestureCatalogSupport;
  const gestureFetchSeqRef = useRef(0);
  const gestureFetchInFlightRef = useRef(false);
  const refreshGestureCatalog = useCallback(() => {
    if (!gestureLinkReady || !onListGestures || gestureFetchInFlightRef.current) return;
    const seq = ++gestureFetchSeqRef.current;
    gestureFetchInFlightRef.current = true;
    onListGestures().then(list => {
      if (mountedRef.current && seq === gestureFetchSeqRef.current) {
        gestureFetchInFlightRef.current = false;
        setGestureListUnimplemented(false);
        setRobotGestures(list
          .filter(item => item?.name && item.name !== 'stand_up' && item.name !== 'wake_stand')
          .map(item => ({
            name: item.name,
            label: item.description || item.name,
            durationMs: item.durationMs,
          })));
      }
    }).catch(caught => {
      if (mountedRef.current && seq === gestureFetchSeqRef.current) {
        gestureFetchInFlightRef.current = false;
        setRobotGestures([]);
        const unimpl = Boolean(caught && typeof caught === 'object' && (
          ('code' in caught && (caught as { code?: unknown }).code === 'unimplemented')
          || ('message' in caught && /unimplemented/i.test(String((caught as { message?: unknown }).message)))
        ));
        setGestureListUnimplemented(unimpl);
      }
    });
  }, [gestureLinkReady, onListGestures]);
  useEffect(() => {
    gestureFetchSeqRef.current++;
    gestureFetchInFlightRef.current = false;
    if (!gestureLinkReady || !onListGestures) {
      setRobotGestures([]);
      setGestureListUnimplemented(false);
      return;
    }
    refreshGestureCatalog();
    return () => {
      gestureFetchSeqRef.current++;
      gestureFetchInFlightRef.current = false;
    };
  }, [gestureLinkReady, onListGestures, operationTargetKey, refreshGestureCatalog]);
  const syncedGestureNames = useMemo(() => new Set(robotGestures.map(item => item.name)), [robotGestures]);
  const displayedGestures = useMemo<readonly HudGestureInput[]>(() => {
    if (!hasGestureCatalogSupport) return [];
    const byName = new Map(robotGestures.map(item => [item.name, item]));
    const defaults = DEFAULT_THUNDER_GESTURES
      .filter(item => item.name !== 'stand_up' && item.name !== 'wake_stand')
      .map(item => byName.get(item.name) ?? item);
    const defaultSet = new Set(defaults.map(item => item.name));
    const extras = robotGestures.filter(item => !defaultSet.has(item.name));
    return [...defaults, ...extras];
  }, [hasGestureCatalogSupport, robotGestures]);
  const gestureCatalogSynced = robotGestures.length > 0 && !gestureListUnimplemented;
  const [hudNotice, setHudNotice] = useState<string | null>(null);
  const hudNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeDogEarconId, setActiveDogEarconId] = useState<string | null>(null);
  const dogEarconTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHudNotice = useCallback(() => {
    if (hudNoticeTimer.current) {
      clearTimeout(hudNoticeTimer.current);
      hudNoticeTimer.current = null;
    }
    setHudNotice(null);
  }, []);
  const showHudNotice = useCallback((message: string) => {
    if (hudNoticeTimer.current) clearTimeout(hudNoticeTimer.current);
    setHudNotice(message);
    hudNoticeTimer.current = setTimeout(() => {
      hudNoticeTimer.current = null;
      if (mountedRef.current) setHudNotice(null);
    }, 3000);
  }, []);
  const lingtuConnected = (connected && (!directConnection || rawRuntimeState?.controlLink === 'connected'))
    || Boolean(workspaceSettings?.connection?.readonlyConnected)
    || Boolean(directConnection?.fresh);
  const lingtuHost = workspaceSettings?.connection?.host ?? videoProbeHost ?? firmwareUpdateHost ?? null;
  const lingtuControl = useLingtuControl({
    appActive: appActive && !leaving,
    connected: lingtuConnected,
    endpoint: lingtuEndpoint,
    host: lingtuHost,
    onNotice: showHudNotice,
  });
  const lingtuNavRobotPose = useMemo(() => {
    const loc = lingtuControl.localization;
    if (!loc || !loc.hasOdometry || loc.poseFresh === false || loc.x == null || loc.y == null) return null;
    return { x: loc.x, y: loc.y, z: loc.z, yaw: loc.yaw };
  }, [lingtuControl.localization]);
  const lingtuActiveMapContentEpoch = useMemo(() => {
    const active = lingtuControl.state?.activeMap;
    if (!active) return null;
    const hit = lingtuControl.mapCatalog?.find(entry => entry.name === active);
    return hit?.contentEpoch ?? null;
  }, [lingtuControl.mapCatalog, lingtuControl.state?.activeMap]);
  const lingtuNav = useLingtuNavigation({
    available: lingtuControl.available,
    appActive: appActive && !leaving,
    origin: lingtuControl.origin,
    mode: lingtuControl.state?.mode ?? null,
    activeMapName: lingtuControl.state?.activeMap ?? null,
    activeMapContentEpoch: lingtuActiveMapContentEpoch,
    selectedMapName: null,
    mapOpen: lingtuControl.pickingMap,
    estopActive: Boolean(lingtuControl.estopActive),
    robotPose: lingtuNavRobotPose,
    onMapEpochMutated: lingtuControl.refreshMaps,
    onNotice: showHudNotice,
  });
  lingtuPanelOpenRef.current = lingtuControl.panelOpen;
  lingtuAvailableRef.current = lingtuControl.available;
  lingtuHasTargetRef.current = Boolean(lingtuControl.origin);
  const lingtuModeExplicitlyAutonomous = lingtuControl.state?.mode === 'nav' || lingtuControl.state?.mode === 'explore';
  if (!lingtuControl.origin) {
    lastAutonomousOriginRef.current = null;
  } else if (lingtuModeExplicitlyAutonomous) {
    lastAutonomousOriginRef.current = lingtuControl.origin;
  } else if (lingtuControl.state && !lingtuControl.state.switching) {
    lastAutonomousOriginRef.current = null;
  }
  const lingtuAutonomousSticky = Boolean(
    lingtuModeExplicitlyAutonomous
    || (lingtuControl.origin && lastAutonomousOriginRef.current === lingtuControl.origin && !lingtuControl.state),
  );
  lingtuAutonomousRef.current = lingtuAutonomousSticky;
  lingtuSetPickingMapRef.current = lingtuControl.setPickingMap;
  lingtuEstopRef.current = () => {
    void lingtuNav.emergencyStopNav('operator_estop');
    return lingtuControl.onEstop();
  };
  lingtuTakeoverRef.current = () => {
    const cancels: Promise<unknown>[] = [];
    if (lingtuNav.waypointMissionActive) {
      cancels.push(Promise.resolve(lingtuNav.cancelWaypointMission('operator_joystick_takeover')).catch(() => undefined));
    }
    if (lingtuNav.taskActive) {
      cancels.push(Promise.resolve(lingtuNav.cancelTask('operator_joystick_takeover')).catch(() => undefined));
    }
    if (lingtuNav.inspectionActive) {
      cancels.push(Promise.resolve(lingtuNav.cancelInspection('operator_joystick_takeover')).catch(() => undefined));
    }
    if (lingtuNav.exploring) {
      cancels.push(Promise.resolve(lingtuNav.stopExploration('operator_joystick_takeover')).catch(() => undefined));
    }
    if (cancels.length > 0) {
      return Promise.allSettled(cancels).then(async () => {
        const res = await lingtuControl.onManualTakeover();
        return res !== false;
      });
    }
    return lingtuControl.onManualTakeover();
  };
  const lingtuControlState = lingtuControl.controlState ?? lingtuControl.state?.controlState ?? null;
  const lingtuAvoidOwnsRobot = lingtuControlState?.owner === 'yunzhuo_avoid';
  useEffect(() => {
    onDelegatedAvoidChange?.(lingtuAvoidOwnsRobot);
    return () => { onDelegatedAvoidChange?.(false); };
  }, [lingtuAvoidOwnsRobot, onDelegatedAvoidChange]);
  const delegatedRemoteOverride = Boolean(rawRuntimeState?.controlOwner === 'remote' && lingtuAvoidOwnsRobot);
  const runtimeState = useMemo(() => (
    delegatedRemoteOverride && rawRuntimeState
      ? { ...rawRuntimeState, controlOwner: 'robot-remote-avoid' as const }
      : rawRuntimeState
  ), [delegatedRemoteOverride, rawRuntimeState]);
  const manualControlBlockedReason = delegatedRemoteOverride && rawManualControlBlockedReason
    ? '遥控避障中'
    : rawManualControlBlockedReason;
  const operationReadiness = useMemo(() => {
    if (!delegatedRemoteOverride || !rawOperationReadiness) return rawOperationReadiness;
    const next: Partial<Record<ControlOperation, ControlActionReadiness>> = {};
    let changed = false;
    for (const [key, item] of Object.entries(rawOperationReadiness)) {
      if (item && !item.ready && (key === 'stand' || key === 'switchPolicy') && rawRuntimeState?.motorState === 'enabled') {
        next[key as ControlOperation] = { ...item, blockedReason: '遥控避障中' };
        changed = true;
      } else if (item) {
        next[key as ControlOperation] = item;
      }
    }
    return changed ? next : rawOperationReadiness;
  }, [delegatedRemoteOverride, rawOperationReadiness, rawRuntimeState?.motorState]);
  const activeCaptureStream = primaryCamera === 'front' ? effectiveFrontStream : effectiveRearStream;
  const activeCaptureRotation = primaryCamera === 'front' ? effectiveFrontRotation : effectiveRearRotation;
  const activeCaptureReceiving = primaryCamera === 'front'
    ? videoPresentation?.phase === 'receiving'
    : effectiveRearVideo?.phase === 'receiving';
  const mediaCapture = useControlMediaCapture({
    camera: primaryCamera,
    stream: activeCaptureStream,
    rotation: activeCaptureRotation,
    receiving: activeCaptureReceiving,
    active: appActive && !leaving,
    targetKey: operationTargetKey,
    adapter: mediaCaptureAdapter,
    onNotice: showHudNotice,
  });
  useEffect(() => {
    setSpeedLimitExpanded(false);
    setFaultPanelOpen(false);
    setStatusCardOpen(false);
    setBodyHeightPanelOpen(false);
    setBodyHeightDraftM(null);
    setBodyHeightError(null);
    if (!appActive) clearHudNotice();
  }, [operationTargetKey, connected, appActive, isLandscape, clearHudNotice]);
  useEffect(() => {
    onStatusCardOpenChange?.(statusCardOpen);
  }, [onStatusCardOpenChange, statusCardOpen]);
  useEffect(() => () => {
    onStatusCardOpenChange?.(false);
  }, [onStatusCardOpenChange]);
  const prevBodyHeightActiveRef = useRef(Boolean(bodyHeight?.active));
  useEffect(() => {
    const active = Boolean(bodyHeight?.active);
    const prev = prevBodyHeightActiveRef.current;
    prevBodyHeightActiveRef.current = active;
    if (!prev && active && connected) {
      setBodyHeightPanelOpen(true);
    } else if (prev && !active) {
      setBodyHeightPanelOpen(false);
    }
  }, [bodyHeight?.active, connected]);
  useEffect(() => {
    if (!bodyHeightPanelOpen || !bodyHeight?.active || !bodyHeight?.supported) {
      setBodyHeightDraftM(null);
    }
  }, [bodyHeightPanelOpen, bodyHeight?.active, bodyHeight?.supported]);
  const [joystickSettingsOpen, setJoystickSettingsOpen] = useState(false);
  const [layoutEditorGeneration, setLayoutEditorGeneration] = useState(0);
  const layoutEditorGenerationRef = useRef(0);
  const layoutEditingRef = useRef(false);
  const [joystickPreferences, setJoystickPreferences] = useState(createDefaultJoystickLayoutPreferences);
  const joystickPreferencesRef = useRef(joystickPreferences);
  const layoutRevision = useRef(0);
  const layoutPreviewDirty = useRef(false);
  const saveRevision = useRef(0);
  const [layoutStorageError, setLayoutStorageError] = useState<string | null>(null);
  const [stickArea, setStickArea] = useState({ width: 0, height: 0 });
  const [layoutCanvas, setLayoutCanvas] = useState({ width: 0, height: 0 });
  const [inputSettingsOpen, setInputSettingsOpen] = useState(false);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const settingsMenuRef = useRef(false);
  const [settingsCategory, setSettingsCategory] = useState<ControlSettingsCategory>('操控');
  const [settingsSubview, setSettingsSubview] = useState<ControlSettingsSubview>('tabs');
  const returnToSettingsRef = useRef(false);
  const [hostDraft, setHostDraft] = useState(workspaceSettings?.connection?.host ?? '');
  const [portDraft, setPortDraft] = useState(String(workspaceSettings?.connection?.port ?? 13145));
  const [inlineConnBusy, setInlineConnBusy] = useState(false);
  const [inlineConnMsg, setInlineConnMsg] = useState<string | null>(null);
  const [showTelemetry, setShowTelemetry] = useState(true);
  const [postureMenuOpen, setPostureMenuOpen] = useState(false);
  const g20StopGate = useRef(new G20IntentGate());
  const g20Gate = useRef(new G20IntentGate());
  const g20MotionGate = useRef(new G20IntentGate());
  const physicalStickActiveRef = useRef(false);
  const [driveActive, setDriveActive] = useState(false);
  const [turnActive, setTurnActive] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const touchGeneration = useRef(0);
  const touchAllowed = useRef(false);
  const restorePhysicalOnResumeRef = useRef(false);
  const g20ActiveBeforeSuspendRef = useRef(Boolean(g20Controller?.state.reading));
  const g20ExplicitlyStoppedRef = useRef(false);
  const prevG20ReadingRef = useRef(Boolean(g20Controller?.state.reading));
  const prevAppActiveForG20Ref = useRef(appActive);
  const touchSnapshot = useRef<readonly unknown[] | null>(null);
  const [operationInFlight, setOperationInFlight] = useState<ControlOperation | 'recall' | null>(null);
  const [operationMessage, setOperationMessage] = useState<string | null>(null);
  const [hudFeedbackDismissed, setHudFeedbackDismissed] = useState(false);
  const hudFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastOperationRef = useRef<ControlOperation | 'recall' | null>(null);
  const standStartedFromWalkingRef = useRef(false);
  const [localOperationStates, setLocalOperationStates] = useState<Partial<Record<ControlOperation, ControlOperationState>>>({});
  // Portrait retains the full capability and diagnostic surface; landscape is
  // intentionally reduced to the controller essentials below.
  const [actionsExpanded, setActionsExpanded] = useState(true);
  const [secondaryActionsExpanded, setSecondaryActionsExpanded] = useState(!isLandscape);
  const [actionReasonsExpanded, setActionReasonsExpanded] = useState(false);
  const [statusDetailsExpanded, setStatusDetailsExpanded] = useState(false);
  const [auxiliaryExpanded, setAuxiliaryExpanded] = useState(!isLandscape);
  const [integrationExpanded, setIntegrationExpanded] = useState(false);
  const [localInputSource, setLocalInputSource] = useState<ControlInputSource>(inputSource ?? runtimeState?.inputSource ?? 'touch');
  const revokeOperationIntentRef = useRef<(() => void) | null>(null);
  const [confirmation, setConfirmation] = useState<OperationConfirmation | null>(null);
  const confirmationRef = useRef<OperationConfirmation | null>(null);
  const operationGeneration = useRef(0);
  const stopRepeatBaseGenRef = useRef<number | null>(null);
  const stopRepeatHeadGenRef = useRef<number | null>(null);
  const [policySelection, setPolicySelection] = useState<number | null>(null);
  const policySelectionRef = useRef<number | null>(null);
  const submittedPolicyRef = useRef<string | null>(null);
  const inFlightRef = useRef<object | null>(null);
  const inFlightActionRef = useRef<ControlOperation | 'recall' | null>(null);
  const getLiveMotorTelemetryStateRef = useRef(getLiveMotorTelemetryState);
  getLiveMotorTelemetryStateRef.current = getLiveMotorTelemetryState;
  const pendingResultsRef = useRef(new Map<ControlOperation | 'recall', { cancel: () => void; expire: () => void }>());
  const cancelPendingResults = useCallback(() => {
    for (const pending of [...pendingResultsRef.current.values()]) pending.cancel();
  }, []);
  const retireOperationResults = useCallback(() => {
    clearFaultTargetJointIdsRef.current = undefined;
    clearFaultTargetMetaRef.current = null;
    for (const pending of [...pendingResultsRef.current.values()]) pending.expire();
  }, []);
  const mountedRef = useRef(true);
  const wifiHandoverGenRef = useRef(0);
  const prevHandoverTargetRef = useRef<{
    host: string | null;
    robotHost: string | null;
    robotId: string | null;
  }>({
    host: workspaceSettings?.connection?.host ?? null,
    robotHost: workspaceSettings?.connection?.connectedRobot?.host ?? null,
    robotId: workspaceSettings?.connection?.connectedRobot?.id ?? null,
  });
  useEffect(() => {
    const nextHost = workspaceSettings?.connection?.host ?? null;
    const nextRobotHost = workspaceSettings?.connection?.connectedRobot?.host ?? null;
    const nextRobotId = workspaceSettings?.connection?.connectedRobot?.id ?? null;
    const prev = prevHandoverTargetRef.current;
    // Releasing the hotspot during Wi-Fi handover naturally drops connectedRobot to null.
    // Preserve last non-null identity across transient drops and invalidate only when the
    // target switches to a different non-null host or robot.
    const hostSwitched = Boolean(nextHost && prev.host && nextHost !== prev.host);
    const robotHostSwitched = Boolean(nextRobotHost && prev.robotHost && nextRobotHost !== prev.robotHost);
    const robotIdSwitched = Boolean(nextRobotId && prev.robotId && nextRobotId !== prev.robotId);
    prevHandoverTargetRef.current = {
      host: nextHost ?? prev.host,
      robotHost: nextRobotHost ?? prev.robotHost,
      robotId: nextRobotId ?? prev.robotId,
    };
    if (hostSwitched || robotHostSwitched || robotIdSwitched) {
      wifiHandoverGenRef.current += 1;
    }
  }, [
    workspaceSettings?.connection?.host,
    workspaceSettings?.connection?.connectedRobot?.host,
    workspaceSettings?.connection?.connectedRobot?.id,
  ]);
  const orientationRef = useRef(isLandscape);
  const developmentInputRef = useRef(developmentInput);
  developmentInputRef.current = developmentInput;
  const productionInputRef = useRef(productionInput);
  productionInputRef.current = productionInput;
  const interruptInput = useCallback(() => {
    productionInputRef.current?.onInterrupt();
    if (__DEV__ && developmentInputRef.current) developmentInputRef.current.onInterrupt();
  }, []);
  const recallRef = useRef({ canRecall, onRecall, appActive, leaving });
  recallRef.current = { canRecall, onRecall, appActive, leaving };
  const operationContextRef = useRef({ operationReadiness, operationCallbacks, runtimeState, appActive, leaving });
  operationContextRef.current = { operationReadiness, operationCallbacks, runtimeState, appActive, leaving };
  const policyOptions = getControlPolicyOptions(runtimeState).map(option => ({
    ...option,
    label: CONTROL_TERRAIN_MODE_OPTIONS.find(mode => mode.id === (option.terrainModeId ?? option.id))?.label ?? option.label
  }));
  const availableStances = getAvailableStances(runtimeState, bodyHeight);
  const activeStance = getActiveStance(runtimeState, bodyHeight);
  const activeStancePolicyOptions = policyOptions.filter(option => getPolicyStance(option) === activeStance);
  const customPolicyCatalog = activeStancePolicyOptions.some(option => !CONTROL_TERRAIN_MODE_OPTIONS.some(mode => mode.id === (option.terrainModeId ?? option.id)));
  const activeStanceTerrainPolicies = getControlTerrainPolicies(runtimeState, activeStance);
  const terrainPolicies = customPolicyCatalog
    ? activeStancePolicyOptions.map(option => ({ ...option, profileId: option.id, selected: runtimeState?.currentPolicy?.id === option.id }))
    : activeStanceTerrainPolicies;
  const selectedInputSource = inputSource ?? localInputSource;
  const selectedSourceRef = useRef(selectedInputSource);
  selectedSourceRef.current = selectedInputSource;
  const resultContextRef = useRef({ target: operationTargetKey, source: selectedInputSource });
  const physicalAvailable = physicalInputAvailable || !!(g20Controller?.state.reading
    && g20Controller.state.sample?.configurationReady === true
    && g20Controller.state.calibrated && !g20Controller.state.calibrating);
  const stopButtonSetting = g20Controller?.state.buttons.stop
    ? g20Controller.state.sample?.channelSettings?.find(item => item.channelIndex === g20Controller.state.buttons.stop?.channel)
    : undefined;
  const stopButtonReachable = g20Controller?.state.sample?.channelSettings
    ? isG20ButtonMappingReachable(g20Controller.state.buttons.stop, stopButtonSetting)
    : isG20ButtonMappingValid(g20Controller?.state.buttons.stop);
  const physicalAutoEligible = physicalAvailable && (g20Controller
    ? (typeof g20Controller.state.autoControllable === 'boolean'
      ? g20Controller.state.autoControllable
      : stopButtonReachable)
    : true);
  const userSelectedTouchRef = useRef(false);
  const setInputSource = useCallback((next: ControlInputSource, options?: { preservePhysicalRestore?: boolean }) => {
    if (next === 'physical' && !physicalAvailable) return;
    if (next === 'physical') {
      userSelectedTouchRef.current = false;
      restorePhysicalOnResumeRef.current = physicalAutoEligible;
    } else if (!options?.preservePhysicalRestore) {
      userSelectedTouchRef.current = true;
      restorePhysicalOnResumeRef.current = false;
    }
    if (next === selectedSourceRef.current) return;
    selectedSourceRef.current = next;
    touchGeneration.current++;
    g20Gate.current.reset();
    g20MotionGate.current.reset();
    physicalStickActiveRef.current = false;
    interruptInput();
    setDriveActive(false); setTurnActive(false); setResetKey(current => current + 1);
    setLocalInputSource(next);
    onInputSourceChange?.(next);
    retireOperationResults();
    revokeOperationIntentRef.current?.();
  }, [onInputSourceChange, physicalAvailable, physicalAutoEligible, interruptInput, retireOperationResults]);
  const integration = brainstemIntegration ?? getBrainstemIntegrationReadiness({
    nativeModuleAvailable: false,
    endpointConfigured: Boolean(directConnection?.endpointLabel && directConnection.endpointLabel !== '未连接'),
    readOnlyObservationFresh: directConnection?.fresh === true,
    deviceIdentity: 'unbound',
    clientIdentitySelected: false,
    remoteListenerConfirmed: false,
    remoteMtlsVerified: false,
    controlLeaseActive: false,
    productionExecutorConnected: false,
    ackContractReady: false,
    deadmanStopReady: false,
  });
  const permissionSnapshotRef = useRef<readonly unknown[] | null>(null);
  const permissionSnapshot = [
    operationTargetKey, selectedInputSource,
    ...Object.keys(controlOperationLabels).flatMap(key => {
      const action = key as ControlOperation;
      return [operationReadiness?.[action]?.ready === true, operationCallbacks?.[action]];
    }),
    canRecall === true, onRecall, runtimeState?.controlLink, runtimeState?.controlAuthority,
    runtimeState?.posture, runtimeState?.motorState, runtimeState?.currentPolicy?.id,
    runtimeState?.policyCatalogStatus, JSON.stringify(policyOptions),
  ];
  const previousPermission = permissionSnapshotRef.current;
  if (previousPermission && permissionSnapshot.some((value, index) => !Object.is(value, previousPermission[index]))) {
    // Revocation is synchronous: an old confirmation/press cannot be resurrected
    // by a later grant, callback replacement or changed device policy catalogue.
    operationGeneration.current++;
    stopRepeatBaseGenRef.current = null;
    stopRepeatHeadGenRef.current = null;
    confirmationRef.current = null;
    policySelectionRef.current = null;
  }
  permissionSnapshotRef.current = permissionSnapshot;
  const renderGeneration = operationGeneration.current;
  const visibleConfirmation = confirmation?.generation === renderGeneration ? confirmation : null;
  const selectingPolicy = policySelection === renderGeneration;
  const anyJoystickActive = driveActive || turnActive;
  // SafeAreaView already measures the usable area after system-bar visibility changes.
  // When the system navigation bar is hidden in immersive landscape mode, keep only a minimal gesture clearance instead of reserving the full 48dp hidden bar.
  const hiddenNavClearance = navigationBottomInset > 0 ? Math.min(4, navigationBottomInset) : 0;
  const landscapeSafeInsets = {
    top: previewSafeInsets?.top ?? 0,
    right: previewSafeInsets?.right ?? 0,
    bottom: Math.max(hiddenNavClearance, previewSafeInsets?.bottom ?? 0),
    left: previewSafeInsets?.left ?? 0,
  };
  const immersiveCanvasHeight = stageDimensions?.height ?? (viewportMeasured ? viewport.height : height);
  const effectiveViewportWidth = stageDimensions?.width ?? (viewportMeasured ? viewport.width : width);
  const layout = useMemo(() => getControlLayoutMetrics({
    containerWidth: effectiveViewportWidth,
    containerHeight: immersiveCanvasHeight,
    isLandscape,
    fontScale,
  }), [effectiveViewportWidth, immersiveCanvasHeight, isLandscape, fontScale]);
  // Small and notched landscape phones (<632dp after safe-area insets) still render the responsive landscape HUD
  // while extra-large system fontScale (>1.35) preserves the scrollable accessibility layout.
  const landscapeImmersiveStage = layout.useColumns || (
    isLandscape
    && effectiveViewportWidth >= 480
    && Number.isFinite(fontScale)
    && fontScale <= 1.35
  );
  const hideNavigation = landscapeImmersiveStage && appActive && !leaving
    && !inputSettingsOpen && !joystickSettingsOpen;
  useEffect(() => {
    let current = true;
    void setControlNavigationHidden(hideNavigation).then(inset => {
      if (current) setNavigationBottomInset(hideNavigation ? inset : 0);
    });
    return () => { current = false; void setControlNavigationHidden(false); };
  }, [hideNavigation]);

  const resetControls = useCallback(() => {
    touchGeneration.current++;
    physicalStickActiveRef.current = false;
    setDriveActive(false);
    setTurnActive(false);
    setResetKey(current => current + 1);
  }, []);
  const closeSettingsMenu = useCallback(() => {
    if (!settingsMenuRef.current) return;
    settingsMenuRef.current = false;
    setSettingsMenuOpen(false);
    setSettingsSubview('tabs');
  }, []);
  const cancelPendingOperations = useCallback(() => {
    setPostureMenuOpen(false);
    setConfirmingHighSpeed(false);
    operationGeneration.current++;
    stopRepeatBaseGenRef.current = null;
    stopRepeatHeadGenRef.current = null;
    confirmationRef.current = null;
    policySelectionRef.current = null;
    setConfirmation(null);
    setPolicySelection(null);
    setOperationMessage(null);
  }, []);
  const revokeOperationIntent = useCallback(() => {
    closeSettingsMenu();
    setStatusCardOpen(false);
    cancelPendingOperations();
  }, [cancelPendingOperations, closeSettingsMenu]);
  revokeOperationIntentRef.current = revokeOperationIntent;
  const setLocalOperationState = useCallback((action: ControlOperation, status: ControlOperationState['status'], detail?: string) => {
    setLocalOperationStates(current => ({
      ...current,
      [action]: transitionControlOperationState(current[action] ?? { status: 'idle' }, status, detail).state,
    }));
  }, []);
  useEffect(() => {
    const previous = resultContextRef.current;
    if (previous.target !== operationTargetKey || previous.source !== selectedInputSource
      || runtimeState?.controlLink !== 'connected') retireOperationResults();
    resultContextRef.current = { target: operationTargetKey, source: selectedInputSource };
  }, [operationTargetKey, selectedInputSource, runtimeState?.controlLink, retireOperationResults]);
  useEffect(() => {
    if (operationInFlight) return;
    if (runtimeState?.controlLink !== 'connected') { retireOperationResults(); return; }
    const policyMatched = Boolean(
      submittedPolicyRef.current && (
        runtimeState.currentPolicy?.id === submittedPolicyRef.current
        || (bodyHeight?.modeId === submittedPolicyRef.current && bodyHeight.active)
      ),
    );
    const brainstemMovingOrTransitioning = runtimeState.fsmState === 'walking' || runtimeState.fsmState === 'transitioning';
    const brainstemStopConfirmed = !brainstemMovingOrTransitioning && (
      runtimeState.motorState === 'disabled'
      || runtimeState.fsmState === 'damping'
      || runtimeState.fsmState === 'grounded'
      || (
        (runtimeState.controlOwner === 'none' || (stopStartedHeldLeaseRef.current && runtimeState.controlOwner === undefined))
        && (!stopStartedHeldLeaseRef.current || runtimeState.controlAuthority === 'not-held')
      )
    );
    const observed: Partial<Record<ControlOperation, boolean>> = {
      stop: brainstemStopConfirmed
        && !lingtuStopPendingRef.current
        && !lingtuStopFailedRef.current
        && !lingtuControl.estopUnconfirmed,
      stand: runtimeState.posture === 'standing' || (!standStartedFromWalkingRef.current && runtimeState.fsmState === 'walking'),
      sit: runtimeState.posture === 'sitting',
      enableMotor: runtimeState.motorState === 'enabled', disableMotor: runtimeState.motorState === 'disabled',
      clearMotorFault: (() => {
        const meta = clearFaultTargetMetaRef.current;
        if (meta) {
          if (!meta.dispatched || !meta.rpcSettled) return false;
          if (meta.targetBaseKey !== faultBaseKey) return false;
          const sameDevice = meta.deviceKey === effectiveFaultDeviceKey
            || (meta.deviceKeyWasAlias && !faultIdentityIsAliasOrEmpty);
          if (!sameDevice) return false;
        }
        const targeted = meta?.jointIds ?? clearFaultTargetJointIdsRef.current;
        if (targeted && targeted.length > 0) {
          // Consume ONLY the producer-accepted, monotonically accepted motor telemetry sample and
          // verify no subsequent invalid/danger live motor event superseded it.
          const accepted = acceptedMotorSampleRef.current;
          if (!meta || !accepted || accepted.version <= meta.submittedMotorVersion) return false;
          if (runtimeState.motorTelemetryFresh === false || runtimeState.motorTelemetryAccepted === false) return false;
          const liveLatchNow = activeJointFaultLatchRef.current.snapshot();
          if (liveLatchNow.hasReceivedDeviceMotorTelemetry && !liveLatchNow.hasCurrentOnlineDeviceMotorTelemetry) {
            return false;
          }
          const isTargetedJointHealthy = (joint: ControlJointState | undefined, jointId: number): boolean => {
            if (!joint || joint.online !== true) return false;
            if (joint.fault !== 'clear') return false;
            if (!Array.isArray(joint.errors) || joint.errors.length > 0) return false;
            if (typeof joint.temperatureC === 'number' && Number.isFinite(joint.temperatureC) && joint.temperatureC >= 75) {
              return false;
            }
            const idStr = String(jointId);
            if (liveLatchNow.fatalJointIds.includes(idStr) || liveLatchNow.nonClearableJointIds.includes(idStr)) {
              return false;
            }
            return true;
          };
          const liveMotor = getLiveMotorTelemetryStateRef.current?.();
          if (liveMotor && liveMotor.eventSeq > 0) {
            if (liveMotor.motorFresh === false || liveMotor.motorAccepted === false) return false;
            if (liveMotor.commitSeq > (accepted.commitSeq ?? 0)) {
              const liveDeviceJoints = liveMotor.joints?.filter(j => j.source === 'device') ?? [];
              if (liveDeviceJoints.length === 0) return false;
              const liveByIdx = new Map<number, ControlJointState>();
              for (const j of liveDeviceJoints) {
                const idx = parseEncodableJointIndex(j.id);
                if (idx !== null) liveByIdx.set(idx, j);
              }
              const liveStillHealthy = targeted.every(jointId => isTargetedJointHealthy(liveByIdx.get(jointId), jointId));
              if (!liveStillHealthy) return false;
            }
          }
          if (meta.dispatchedStartSeq !== null) {
            if (accepted.startSeq === null || accepted.startSeq <= meta.dispatchedStartSeq) return false;
          }
          if (meta.dispatchedCommitSeq !== null) {
            if (accepted.commitSeq === null || accepted.commitSeq <= meta.dispatchedCommitSeq) return false;
          }
          if (meta.dispatchedObservedAtMs !== null && Number.isFinite(meta.dispatchedObservedAtMs)) {
            if (accepted.observedAtMs === null) return false;
            if (meta.dispatchedStartSeq === null && meta.dispatchedCommitSeq === null) {
              if (accepted.observedAtMs <= meta.dispatchedObservedAtMs) return false;
            } else if (accepted.observedAtMs < meta.dispatchedObservedAtMs) {
              return false;
            }
          }
          const deviceJoints = accepted.joints.filter(j => j.source === 'device');
          if (deviceJoints.length === 0) return false;
          const byIndex = new Map<number, ControlJointState>();
          for (const joint of deviceJoints) {
            const idx = parseEncodableJointIndex(joint.id);
            if (idx !== null) byIndex.set(idx, joint);
          }
          return targeted.every(jointId => isTargetedJointHealthy(byIndex.get(jointId), jointId));
        }
        if (meta && motorTelemetryVersionRef.current < meta.submittedMotorVersion) return false;
        return runtimeState.faultStatus === 'clear';
      })(),
      switchPolicy: Boolean(policyMatched
        && (runtimeState.posture === 'standing' || runtimeState.posture === 'sitting' || runtimeState.fsmState === 'walking')),
    };
    const completed = (Object.keys(observed) as ControlOperation[]).filter(action => observed[action]
      && ['accepted', 'executing'].includes(localOperationStates[action]?.status ?? ''));
    if (!completed.length) return;
    for (const action of completed) pendingResultsRef.current.get(action)?.cancel();
    setLocalOperationStates(current => {
      const next = { ...current };
      for (const action of completed) {
        let state = next[action]!;
        if (state.status === 'accepted') state = transitionControlOperationState(state, 'executing').state;
        next[action] = transitionControlOperationState(state, 'completed', action === 'stop' ? '已停止操控。' : '设备状态已确认。').state;
      }
      return next;
    });
    if (lastOperationRef.current && completed.includes(lastOperationRef.current as ControlOperation)) {
      setOperationMessage(null);
    }
  }, [localOperationStates, operationInFlight, runtimeState, bodyHeight?.modeId, bodyHeight?.active, lingtuControl.estopUnconfirmed, lingtuStopRevision, retireOperationResults]);
  useEffect(() => {
    if (inputSource) setLocalInputSource(inputSource);
  }, [inputSource]);
  useEffect(() => {
    setSecondaryActionsExpanded(!isLandscape);
    setActionReasonsExpanded(false);
    setStatusDetailsExpanded(false);
    setAuxiliaryExpanded(!isLandscape);
    if (isLandscape) setIntegrationExpanded(false);
  }, [isLandscape]);

  useEffect(() => {
    if (orientationRef.current === isLandscape) return;
    orientationRef.current = isLandscape;
    revokeOperationIntent();
    interruptInput();
    resetControls();
  }, [isLandscape, resetControls, revokeOperationIntent]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setAppActive(state === 'active');
      recallRef.current.appActive = state === 'active';
      operationContextRef.current.appActive = state === 'active';
      if (state !== 'active') {
        micSeqRef.current += 1;
        micSessionRef.current?.stop();
        micSessionRef.current = null;
        setMicrophoneActive(false);
        revokeOperationIntent();
        interruptInput();
        resetControls();
      }
    });
    return () => subscription.remove();
  }, [resetControls, revokeOperationIntent]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      micSeqRef.current += 1;
      micSessionRef.current?.stop();
      micSessionRef.current = null;
      if (hudNoticeTimer.current) {
        clearTimeout(hudNoticeTimer.current);
        hudNoticeTimer.current = null;
      }
      if (settingsHotspotRescanTimerRef.current) {
        clearTimeout(settingsHotspotRescanTimerRef.current);
        settingsHotspotRescanTimerRef.current = null;
      }
      if (hudFeedbackTimerRef.current) {
        clearTimeout(hudFeedbackTimerRef.current);
        hudFeedbackTimerRef.current = null;
      }
      if (dogEarconTimerRef.current) {
        clearTimeout(dogEarconTimerRef.current);
        dogEarconTimerRef.current = null;
      }
      cancelPendingResults();
      operationGeneration.current++;
      stopRepeatBaseGenRef.current = null;
      stopRepeatHeadGenRef.current = null;
      confirmationRef.current = null;
      policySelectionRef.current = null;
      interruptInput();
    };
  }, [cancelPendingResults, interruptInput]);

  useEffect(() => {
    if (!((productionInput?.touchReady ?? productionInput?.ready) || developmentInput?.ready)) resetControls();
  }, [productionInput?.touchReady, productionInput?.ready, developmentInput?.ready, resetControls]);

  useEffect(() => {
    if (!allowInteractionPreview) resetControls();
  }, [allowInteractionPreview, resetControls]);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const { height, width } = event.nativeEvent.layout;
    const next = {
      height: Number.isFinite(height) ? Math.max(0, height) : 0,
      width: Number.isFinite(width) ? Math.max(0, width) : 0,
    };
    setViewportMeasured(true);
    if (viewportRef.current.height === next.height && viewportRef.current.width === next.width) return;
    // Even without rotation, Android system bars or multi-window can move the
    // touch baseline. Cancel the current local session before changing geometry.
    // Height-only changes (e.g. Android soft keyboard) preserve open overlays.
    if (viewportRef.current.width > 0 && viewportRef.current.height > 0) {
      const widthChanged = Math.abs(viewportRef.current.width - next.width) > 2;
      const overlayOpen = settingsMenuRef.current
        || statusCardOpenRef.current
        || voiceChatOpenRef.current
        || leftCategoryRef.current === 'action';
      if (widthChanged || !overlayOpen) revokeOperationIntent();
      else cancelPendingOperations();
      interruptInput();
      resetControls();
    }
    viewportRef.current = next;
    setViewport(next);
  }, [cancelPendingOperations, interruptInput, resetControls, revokeOperationIntent]);

  const prepareWorkspaceLeave = useCallback(() => {
    recallRef.current.leaving = true;
    operationContextRef.current.leaving = true;
    setLeaving(true);
    revokeOperationIntent();
    interruptInput();
    resetControls();
    return () => {
      if (!mountedRef.current) return;
      recallRef.current.leaving = false;
      operationContextRef.current.leaving = false;
      setLeaving(false);
    };
  }, [resetControls, revokeOperationIntent]);
  useEffect(() => {
    if (!prepareWorkspaceLeaveRef) return;
    prepareWorkspaceLeaveRef.current = prepareWorkspaceLeave;
    return () => { prepareWorkspaceLeaveRef.current = null; };
  }, [prepareWorkspaceLeave, prepareWorkspaceLeaveRef]);
  const handleBack = useCallback(() => {
    if (!prepareWorkspaceLeaveRef) prepareWorkspaceLeave();
    onBack();
  }, [onBack, prepareWorkspaceLeave, prepareWorkspaceLeaveRef]);

  const fullScreenOverlayBlockingMotion = lingtuControl.pickingMap || mediaGalleryOpen;
  const g20PickingMapTakeoverEligible = Boolean(
    lingtuControl.pickingMap
    && !mediaGalleryOpen
    && lingtuAutonomousSticky
    && !lingtuControl.state?.estopActive,
  );
  useEffect(() => {
    if (!fullScreenOverlayBlockingMotion) return;
    if (!g20PickingMapTakeoverEligible) {
      g20MotionGate.current.reset();
    }
    physicalStickActiveRef.current = false;
    interruptInput();
    resetControls();
  }, [fullScreenOverlayBlockingMotion, g20PickingMapTakeoverEligible, interruptInput, resetControls]);
  const previewControlsEnabled = __DEV__ && allowInteractionPreview && appActive && !leaving;
  const offlinePreview = !connected && runtimeState?.controlLink !== 'connected' && !(__DEV__ && developmentInput?.ready && !productionInput);
  const faultBaseKey = operationTargetKey || 'default';
  const faultIdentity = faultDeviceKey?.trim() || '';
  const faultIdentityIsAliasOrEmpty = !faultIdentity || matchRobotHotspot(faultIdentity) !== null;
  const effectiveFaultDeviceKey = faultIdentity || faultBaseKey;
  const faultBaseKeyRef = useRef(faultBaseKey);
  faultBaseKeyRef.current = faultBaseKey;
  const effectiveFaultDeviceKeyRef = useRef(effectiveFaultDeviceKey);
  effectiveFaultDeviceKeyRef.current = effectiveFaultDeviceKey;
  const faultIdentityIsAliasOrEmptyRef = useRef(faultIdentityIsAliasOrEmpty);
  faultIdentityIsAliasOrEmptyRef.current = faultIdentityIsAliasOrEmpty;
  const hasDeviceJointTelemetry = Boolean(runtimeState?.joints?.some(j => j.source === 'device'));
  const observedDeviceJointMask = useMemo(
    () => computeObservedDeviceJointMask(runtimeState?.joints),
    [runtimeState?.joints],
  );
  const motorTelemetryVersionRef = useRef(0);
  const prevMotorBaseKeyRef = useRef(faultBaseKey);
  const maxObservedMotorSeqRef = useRef(0);
  const maxObservedMotorStartSeqRef = useRef(0);
  const maxObservedMotorAtMsRef = useRef(Number.NEGATIVE_INFINITY);
  const prevDeviceJointsRef = useRef<readonly ControlJointState[] | undefined>(undefined);
  const prevMotorObservedKeyRef = useRef<string | null>(null);
  const acceptedMotorSampleRef = useRef<{
    version: number;
    startSeq: number | null;
    commitSeq: number | null;
    observedAtMs: number | null;
    joints: readonly ControlJointState[];
  } | null>(null);
  if (prevMotorBaseKeyRef.current !== faultBaseKey) {
    prevMotorBaseKeyRef.current = faultBaseKey;
    maxObservedMotorSeqRef.current = 0;
    maxObservedMotorStartSeqRef.current = 0;
    maxObservedMotorAtMsRef.current = Number.NEGATIVE_INFINITY;
    prevMotorObservedKeyRef.current = null;
    prevDeviceJointsRef.current = undefined;
    acceptedMotorSampleRef.current = null;
  }
  const renderMotorSeq = typeof runtimeState?.motorTelemetrySeq === 'number' && Number.isFinite(runtimeState.motorTelemetrySeq)
    ? runtimeState.motorTelemetrySeq
    : null;
  const renderMotorStartSeq = typeof runtimeState?.motorTelemetryStartSeq === 'number' && Number.isFinite(runtimeState.motorTelemetryStartSeq)
    ? runtimeState.motorTelemetryStartSeq
    : null;
  const renderMotorEventSeq = typeof runtimeState?.motorTelemetryEventSeq === 'number' && Number.isFinite(runtimeState.motorTelemetryEventSeq)
    ? runtimeState.motorTelemetryEventSeq
    : renderMotorSeq;
  const renderMotorObservedAt = runtimeState?.motorTelemetryObservedAt
    ?? runtimeState?.joints?.find(j => j.source === 'device' && j.updatedAt)?.updatedAt
    ?? null;
  const renderMotorObservedAtMs = parseMotorObservedAtMs(renderMotorObservedAt);
  const controlJointFaultLatchRef = useRef(new JointFaultLatch());
  const activeJointFaultLatch = jointFaultLatch ?? controlJointFaultLatchRef.current;
  const activeJointFaultLatchRef = useRef(activeJointFaultLatch);
  activeJointFaultLatchRef.current = activeJointFaultLatch;
  if (!jointFaultLatch) {
    // Bind session lifetime to the real control connection (`connected`), NOT 1500ms telemetry
    // staleness (`runtimeState.controlLink`), so transient status expiry never clears a latched
    // fatal joint fault on the same open session.
    activeJointFaultLatch.syncSession(
      Boolean(connected),
      {
        baseKey: faultBaseKey,
        deviceIdentity: faultIdentity,
        isAliasOrEmpty: faultIdentityIsAliasOrEmpty,
      },
    );
  }
  const renderLiveMotorState = getLiveMotorTelemetryStateRef.current?.();
  // Sync render high-water timestamp with producer/latch high-water marks so samples skipped by
  // React batching cannot let a subsequent time-regressed healthy sample look monotonic.
  if (
    typeof renderLiveMotorState?.maxAcceptedObservedAtMs === 'number'
    && Number.isFinite(renderLiveMotorState.maxAcceptedObservedAtMs)
    && renderLiveMotorState.maxAcceptedObservedAtMs > maxObservedMotorAtMsRef.current
  ) {
    maxObservedMotorAtMsRef.current = renderLiveMotorState.maxAcceptedObservedAtMs;
  }
  if (
    Number.isFinite(activeJointFaultLatch.maxObservedTimestampMs)
    && activeJointFaultLatch.maxObservedTimestampMs > maxObservedMotorAtMsRef.current
  ) {
    maxObservedMotorAtMsRef.current = activeJointFaultLatch.maxObservedTimestampMs;
  }
  const liveMotorUntrusted = Boolean(
    renderLiveMotorState
    && renderLiveMotorState.eventSeq > 0
    && (renderLiveMotorState.motorFresh === false || renderLiveMotorState.motorAccepted === false)
    && (renderMotorSeq === null || renderLiveMotorState.commitSeq >= renderMotorSeq),
  );
  const renderMotorTrustOk = runtimeState?.motorTelemetryFresh !== false
    && runtimeState?.motorTelemetryAccepted !== false
    && !liveMotorUntrusted;
  if (hasDeviceJointTelemetry && renderMotorTrustOk) {
    if (renderMotorSeq !== null) {
      const startNonRegressed = renderMotorStartSeq !== null
        ? renderMotorStartSeq >= maxObservedMotorStartSeqRef.current
        : maxObservedMotorStartSeqRef.current === 0;
      const timeNonRegressed = renderMotorObservedAtMs !== null
        ? renderMotorObservedAtMs >= maxObservedMotorAtMsRef.current
        : !Number.isFinite(maxObservedMotorAtMsRef.current);
      if (renderMotorSeq > maxObservedMotorSeqRef.current && startNonRegressed && timeNonRegressed) {
        maxObservedMotorSeqRef.current = renderMotorSeq;
        if (renderMotorStartSeq !== null) maxObservedMotorStartSeqRef.current = renderMotorStartSeq;
        if (renderMotorObservedAtMs !== null) maxObservedMotorAtMsRef.current = renderMotorObservedAtMs;
        prevMotorObservedKeyRef.current = `seq:${renderMotorSeq}`;
        prevDeviceJointsRef.current = runtimeState?.joints;
        motorTelemetryVersionRef.current += 1;
        acceptedMotorSampleRef.current = {
          version: motorTelemetryVersionRef.current,
          startSeq: renderMotorStartSeq,
          commitSeq: renderMotorSeq,
          observedAtMs: renderMotorObservedAtMs,
          joints: runtimeState!.joints!,
        };
      }
    } else if (renderMotorObservedAtMs !== null) {
      if (renderMotorObservedAtMs > maxObservedMotorAtMsRef.current) {
        maxObservedMotorAtMsRef.current = renderMotorObservedAtMs;
        prevMotorObservedKeyRef.current = `obs:${renderMotorObservedAt}`;
        prevDeviceJointsRef.current = runtimeState?.joints;
        motorTelemetryVersionRef.current += 1;
        acceptedMotorSampleRef.current = {
          version: motorTelemetryVersionRef.current,
          startSeq: renderMotorStartSeq,
          commitSeq: null,
          observedAtMs: renderMotorObservedAtMs,
          joints: runtimeState!.joints!,
        };
      }
    } else if (renderMotorObservedAt !== null) {
      if (renderMotorObservedAt !== prevMotorObservedKeyRef.current) {
        prevMotorObservedKeyRef.current = renderMotorObservedAt;
        prevDeviceJointsRef.current = runtimeState?.joints;
        motorTelemetryVersionRef.current += 1;
        acceptedMotorSampleRef.current = {
          version: motorTelemetryVersionRef.current,
          startSeq: renderMotorStartSeq,
          commitSeq: null,
          observedAtMs: null,
          joints: runtimeState!.joints!,
        };
      }
    } else if (runtimeState?.joints !== prevDeviceJointsRef.current) {
      prevMotorObservedKeyRef.current = null;
      prevDeviceJointsRef.current = runtimeState?.joints;
      motorTelemetryVersionRef.current += 1;
      acceptedMotorSampleRef.current = {
        version: motorTelemetryVersionRef.current,
        startSeq: renderMotorStartSeq,
        commitSeq: null,
        observedAtMs: null,
        joints: runtimeState!.joints!,
      };
    }
  } else if (!hasDeviceJointTelemetry) {
    acceptedMotorSampleRef.current = null;
    if (runtimeState?.joints !== prevDeviceJointsRef.current) {
      prevDeviceJointsRef.current = runtimeState?.joints;
    }
  }
  const renderLatchOptions = {
    observedAtMs: renderMotorObservedAtMs,
    allowHealthyClear: renderMotorTrustOk,
    allowCurrentOnline: renderMotorTrustOk,
  };
  const effectiveControlLatchSeq = renderMotorEventSeq !== null
    ? renderMotorEventSeq
    : (!renderMotorTrustOk && renderLiveMotorState && renderLiveMotorState.eventSeq > 0
      ? renderLiveMotorState.eventSeq
      : null);
  const jointFaultLatchState = jointFaultLatch
    ? (effectiveControlLatchSeq !== null
      ? activeJointFaultLatch.observe(runtimeState?.joints, effectiveControlLatchSeq, renderLatchOptions)
      : activeJointFaultLatch.observe(runtimeState?.joints, undefined, renderLatchOptions))
    : activeJointFaultLatch.observe(runtimeState?.joints, undefined, renderLatchOptions);
  const rawFatalDecodedJointFault = useMemo(
    () => hasFatalRobotFault(collectHudFaults({ runtimeState, sessionError: null, recoveryError: null })),
    [runtimeState],
  );
  const hasFatalDecodedJointFault = rawFatalDecodedJointFault || jointFaultLatchState.hasFatal;
  const hasLatchedNonClearableJointFault = jointFaultLatchState.hasNonClearable;
  const hasFatalDecodedJointFaultRef = useRef(hasFatalDecodedJointFault);
  hasFatalDecodedJointFaultRef.current = hasFatalDecodedJointFault;
  const hasLatchedNonClearableJointFaultRef = useRef(hasLatchedNonClearableJointFault);
  hasLatchedNonClearableJointFaultRef.current = hasLatchedNonClearableJointFault;
  const prevFatalFaultRef = useRef(false);
  useEffect(() => {
    const wasFatal = prevFatalFaultRef.current;
    prevFatalFaultRef.current = hasFatalDecodedJointFault;
    if (!wasFatal && hasFatalDecodedJointFault) {
      setConfirmingHighSpeed(false);
      g20MotionGate.current.reset();
      physicalStickActiveRef.current = false;
      interruptInput();
      resetControls();
    }
  }, [hasFatalDecodedJointFault, interruptInput, resetControls]);
  const controlsEnabled = !offlinePreview && !fullScreenOverlayBlockingMotion && !settingsMenuOpen && !statusCardOpen && !postureMenuOpen && !joystickSettingsOpen && !inputSettingsOpen && !operationInFlight && !visibleConfirmation && !selectingPolicy && (productionInput
    ? connected && runtimeState?.controlLink !== 'disconnected' && !hasFatalDecodedJointFault && (productionInput.touchReady ?? (canUseManualControl && productionInput.ready)) && appActive && !leaving
    : developmentInput
      ? __DEV__ && developmentInput.ready && appActive && !leaving
      : previewControlsEnabled);
  const previewAvailable = offlinePreview && !fullScreenOverlayBlockingMotion && appActive && !leaving && !settingsMenuOpen && !statusCardOpen && !joystickSettingsOpen
    && !inputSettingsOpen && !postureMenuOpen && !operationInFlight && !visibleConfirmation && !selectingPolicy;
  const canRequestAutonomousTakeover = Boolean(
    connected
    && runtimeState?.controlLink === 'connected'
    && !hasFatalDecodedJointFault
    && appActive
    && !leaving
    && !fullScreenOverlayBlockingMotion
    && !settingsMenuOpen && !statusCardOpen && !postureMenuOpen
    && !joystickSettingsOpen && !inputSettingsOpen
    && !operationInFlight && !visibleConfirmation && !selectingPolicy
    && lingtuAutonomousSticky
    && !lingtuControl.state?.estopActive
    && runtimeState?.controlOwner !== 'robot-remote'
    && runtimeState?.controlOwner !== 'robot-remote-avoid'
    && !lingtuAvoidOwnsRobot,
  );
  const canRequestPhysicalAutonomousTakeover = Boolean(
    connected
    && runtimeState?.controlLink === 'connected'
    && !hasFatalDecodedJointFault
    && appActive
    && !leaving
    && !mediaGalleryOpen
    && !settingsMenuOpen && !statusCardOpen && !postureMenuOpen
    && !joystickSettingsOpen && !inputSettingsOpen
    && !operationInFlight && !visibleConfirmation && !selectingPolicy
    && lingtuAutonomousSticky
    && !lingtuControl.state?.estopActive
    && runtimeState?.controlOwner !== 'robot-remote'
    && runtimeState?.controlOwner !== 'robot-remote-avoid'
    && !lingtuAvoidOwnsRobot,
  );
  const joystickDisabled = !showVirtualDiscControls || (offlinePreview
    ? !previewAvailable
    : (!controlsEnabled && !canRequestAutonomousTakeover) || selectedInputSource !== 'touch');
  const nextTouchSnapshot = [selectedInputSource, showVirtualDiscControls, controlsEnabled, canRequestAutonomousTakeover, fullScreenOverlayBlockingMotion, offlinePreview, appActive, leaving, inputSettingsOpen, joystickSettingsOpen,
    mirroredSticks, forwardDirection, isLandscape, width, height, fontScale, viewport.width, viewport.height, renderGeneration,
    productionInput?.onDrive, productionInput?.onTurn, productionInput?.onInterrupt,
    developmentInput?.onDrive, developmentInput?.onTurn, developmentInput?.onInterrupt];
  if (touchSnapshot.current && nextTouchSnapshot.some((value, index) => !Object.is(value, touchSnapshot.current![index]))) touchGeneration.current++;
  touchSnapshot.current = nextTouchSnapshot;
  touchAllowed.current = controlsEnabled && selectedInputSource === 'touch' && showVirtualDiscControls;
  touchTakeoverAllowedRef.current = canRequestAutonomousTakeover && selectedInputSource === 'touch' && showVirtualDiscControls;
  const renderedTouchGeneration = touchGeneration.current;
  const offlineStandbyDriveRef = useRef({ driveX: 0, driveY: 0, turnX: 0 });
  const previewAvailableRef = useRef(false);
  previewAvailableRef.current = previewAvailable;
  const flushOfflineStandbyDrive = useCallback(() => {
    const cur = offlineStandbyDriveRef.current;
    publishStandbyDriveInput(cur.driveX, cur.driveY, cur.turnX);
  }, []);
  const clearOfflineStandbyDrive = useCallback(() => {
    offlineStandbyDriveRef.current = { driveX: 0, driveY: 0, turnX: 0 };
    resetStandbyDriveInput();
  }, []);
  const previewTouchActive = (side: 'drive' | 'turn', active: boolean) => {
    if (!mountedRef.current || renderedTouchGeneration !== touchGeneration.current) return;
    (side === 'drive' ? setDriveActive : setTurnActive)(active);
    if (!active) {
      if (side === 'drive') {
        offlineStandbyDriveRef.current.driveX = 0;
        offlineStandbyDriveRef.current.driveY = 0;
      } else {
        offlineStandbyDriveRef.current.turnX = 0;
      }
      flushOfflineStandbyDrive();
    }
  };
  const handleOfflinePreviewDrive = useCallback((value: JoystickVector) => {
    if (!mountedRef.current || renderedTouchGeneration !== touchGeneration.current || !previewAvailableRef.current) return;
    const adjusted = scaleControlVector(
      applyForwardDirection(applyJoystickSensitivity(value, sensitivityRef.current), forwardDirectionRef.current),
      speedLimitRef.current,
    );
    offlineStandbyDriveRef.current.driveX = adjusted.x;
    offlineStandbyDriveRef.current.driveY = adjusted.y;
    flushOfflineStandbyDrive();
  }, [flushOfflineStandbyDrive, renderedTouchGeneration]);
  const handleOfflinePreviewTurn = useCallback((value: JoystickVector) => {
    if (!mountedRef.current || renderedTouchGeneration !== touchGeneration.current || !previewAvailableRef.current) return;
    const adjusted = scaleControlVector(
      applyJoystickSensitivity(value, sensitivityRef.current),
      speedLimitRef.current,
    );
    offlineStandbyDriveRef.current.turnX = adjusted.x;
    flushOfflineStandbyDrive();
  }, [flushOfflineStandbyDrive, renderedTouchGeneration]);
  const cancelPreview = () => {
    clearOfflineStandbyDrive();
    if (mountedRef.current && renderedTouchGeneration === touchGeneration.current) resetControls();
  };
  useEffect(() => {
    if (!previewAvailable) clearOfflineStandbyDrive();
  }, [clearOfflineStandbyDrive, previewAvailable]);
  useEffect(() => () => {
    clearOfflineStandbyDrive();
  }, [clearOfflineStandbyDrive]);
  const heldTouchSides = useRef({ drive: false, turn: false });
  const touchActive = (side: 'drive' | 'turn', active: boolean) => {
    if (active && (!mountedRef.current || renderedTouchGeneration !== touchGeneration.current
      || (!touchAllowed.current && !touchTakeoverAllowedRef.current) || selectedSourceRef.current !== 'touch')) return;
    const held = heldTouchSides.current;
    const previouslyHeld = held.drive || held.turn;
    if (active && !touchAllowed.current && !touchTakeoverAllowedRef.current) return;
    held[side] = active;
    (side === 'drive' ? setDriveActive : setTurnActive)(active);
    if (active && touchAllowed.current && !lingtuAutonomousRef.current && !previouslyHeld) {
      productionInputRef.current?.onTouchBegin?.();
    }
    if (!active && previouslyHeld && !held.drive && !held.turn) {
      const input = productionInputRef.current;
      (input?.onTouchEnd ?? input?.onInterrupt)?.();
    }
  };
  const handleDrive = useCallback((value: JoystickVector) => {
    if (!mountedRef.current || renderedTouchGeneration !== touchGeneration.current
      || (!touchAllowed.current && !touchTakeoverAllowedRef.current)
      || selectedSourceRef.current !== 'touch' || layoutEditingRef.current) return;
    if (lingtuAutonomousRef.current || lingtuTakeoverPendingRef.current) {
      if (lingtuAutonomousRef.current && !lingtuTakeoverPendingRef.current && Math.hypot(value.x, value.y) > 0.15) {
        heldTouchSides.current = { drive: false, turn: false };
        resetControls();
        lingtuTakeoverPendingRef.current = true;
        const takeoverRes = lingtuTakeoverRef.current?.();
        if (takeoverRes && typeof (takeoverRes as Promise<unknown>).then === 'function') {
          void (takeoverRes as Promise<boolean>).finally(() => {
            lingtuTakeoverPendingRef.current = false;
          });
        } else {
          lingtuTakeoverPendingRef.current = false;
        }
      }
      return;
    }
    if (!touchAllowed.current) return;
    if (inFlightRef.current || confirmationRef.current || policySelectionRef.current !== null || !operationContextRef.current.appActive || operationContextRef.current.leaving) return;
    value = applyForwardDirection(applyJoystickSensitivity(value, sensitivityRef.current), forwardDirectionRef.current);
    value = scaleControlVector(value, speedLimitRef.current);
    if (productionInput && (productionInput.touchReady ?? (productionInput.ready && canUseManualControl)) && appActive && !leaving) { productionInput.onDrive(value); return; }
    if (__DEV__ && developmentInput?.ready && appActive && !leaving) developmentInput.onDrive(value);
  }, [productionInput, canUseManualControl, developmentInput, appActive, leaving, renderedTouchGeneration, resetControls]);
  const handleTurn = useCallback((value: JoystickVector) => {
    if (!mountedRef.current || renderedTouchGeneration !== touchGeneration.current
      || (!touchAllowed.current && !touchTakeoverAllowedRef.current)
      || selectedSourceRef.current !== 'touch' || layoutEditingRef.current) return;
    if (lingtuAutonomousRef.current || lingtuTakeoverPendingRef.current) {
      if (lingtuAutonomousRef.current && !lingtuTakeoverPendingRef.current && Math.hypot(value.x, value.y) > 0.15) {
        heldTouchSides.current = { drive: false, turn: false };
        resetControls();
        lingtuTakeoverPendingRef.current = true;
        const takeoverRes = lingtuTakeoverRef.current?.();
        if (takeoverRes && typeof (takeoverRes as Promise<unknown>).then === 'function') {
          void (takeoverRes as Promise<boolean>).finally(() => {
            lingtuTakeoverPendingRef.current = false;
          });
        } else {
          lingtuTakeoverPendingRef.current = false;
        }
      }
      return;
    }
    if (!touchAllowed.current) return;
    if (inFlightRef.current || confirmationRef.current || policySelectionRef.current !== null || !operationContextRef.current.appActive || operationContextRef.current.leaving) return;
    value = applyJoystickSensitivity(value, sensitivityRef.current);
    value = scaleControlVector(value, speedLimitRef.current);
    if (productionInput && (productionInput.touchReady ?? (productionInput.ready && canUseManualControl)) && appActive && !leaving) { productionInput.onTurn(value); return; }
    if (__DEV__ && developmentInput?.ready && appActive && !leaving) developmentInput.onTurn(value);
  }, [productionInput, canUseManualControl, developmentInput, appActive, leaving, renderedTouchGeneration, resetControls]);
  const handleCancel = useCallback(() => {
    g20Gate.current.reset();
    g20MotionGate.current.reset();
    revokeOperationIntent();
    interruptInput();
    resetControls();
  }, [resetControls, revokeOperationIntent]);
  const handleRootTouchCancel = useCallback(() => {
    // On Android, ScrollView intercepts vertical scroll gestures by dispatching
    // ACTION_CANCEL up to ancestor views. Keep open overlays mounted while still
    // interrupting any active stick/motion input for safety.
    if (
      settingsMenuRef.current
      || statusCardOpenRef.current
      || voiceChatOpenRef.current
      || lingtuPanelOpenRef.current
      || leftCategoryRef.current === 'action'
    ) {
      interruptInput();
      resetControls();
      return;
    }
    handleCancel();
  }, [handleCancel, interruptInput, resetControls]);

  const controlPrefsRevisionRef = useRef(0);
  if (typeof workspaceSettings?.alertsEnabled === 'boolean' && controlPrefsRef.current.alertsEnabled !== workspaceSettings.alertsEnabled) {
    controlPrefsRef.current = { ...controlPrefsRef.current, alertsEnabled: workspaceSettings.alertsEnabled };
  }
  const updateControlPrefs = useCallback((patch: Partial<ControlUserPreferences>) => {
    controlPrefsRevisionRef.current++;
    const next: ControlUserPreferences = { ...controlPrefsRef.current, ...patch, version: 1 };
    controlPrefsRef.current = next;
    void patchControlPreferences(patch).catch(() => undefined);
  }, []);

  const handleToggleVisualTheme = useCallback(() => {
    const next = toggleControlVisualTheme(visualThemeRef.current);
    visualThemeRef.current = next;
    triggerControlHaptic('confirm');
    setVisualTheme(next);
    updateControlPrefs({ visualTheme: next });
  }, [updateControlPrefs]);

  const prevVirtualDiscControlsRef = useRef(true);
  const autoHiddenDiscsForPhysicalRef = useRef(false);
  const prevInputSourceForDiscsRef = useRef<ControlInputSource>(selectedInputSource);
  const cancelTouchForHiddenDiscs = useCallback(() => {
    const hadTouch = heldTouchSides.current.drive || heldTouchSides.current.turn;
    heldTouchSides.current = { drive: false, turn: false };
    resetControls();
    if (selectedSourceRef.current === 'touch' || hadTouch) {
      interruptInput();
    }
  }, [interruptInput, resetControls]);
  const toggleVirtualDiscControls = useCallback(() => {
    autoHiddenDiscsForPhysicalRef.current = false;
    const next = !showVirtualDiscControlsRef.current;
    showVirtualDiscControlsRef.current = next;
    prevVirtualDiscControlsRef.current = next;
    if (!next) cancelTouchForHiddenDiscs();
    setShowVirtualDiscControls(next);
    updateControlPrefs({ showVirtualDiscControls: next });
  }, [cancelTouchForHiddenDiscs, updateControlPrefs]);
  useEffect(() => {
    const prev = prevVirtualDiscControlsRef.current;
    prevVirtualDiscControlsRef.current = showVirtualDiscControls;
    if (prev && !showVirtualDiscControls) {
      cancelTouchForHiddenDiscs();
    }
  }, [showVirtualDiscControls, cancelTouchForHiddenDiscs]);
  useEffect(() => {
    const prevSource = prevInputSourceForDiscsRef.current;
    prevInputSourceForDiscsRef.current = selectedInputSource;
    if (prevSource === 'touch' && selectedInputSource === 'physical') {
      if (isLandscape && showVirtualDiscControlsRef.current) {
        autoHiddenDiscsForPhysicalRef.current = true;
        showVirtualDiscControlsRef.current = false;
        prevVirtualDiscControlsRef.current = false;
        cancelTouchForHiddenDiscs();
        setShowVirtualDiscControls(false);
      } else {
        autoHiddenDiscsForPhysicalRef.current = false;
      }
    } else if (prevSource === 'physical' && selectedInputSource === 'touch') {
      if (autoHiddenDiscsForPhysicalRef.current) {
        autoHiddenDiscsForPhysicalRef.current = false;
        showVirtualDiscControlsRef.current = true;
        prevVirtualDiscControlsRef.current = true;
        setShowVirtualDiscControls(true);
      }
    }
  }, [isLandscape, selectedInputSource, cancelTouchForHiddenDiscs]);

  useEffect(() => {
    let active = true;
    const revision = controlPrefsRevisionRef.current;
    void loadControlPreferences().then(saved => {
      if (!active) return;
      setControlPrefsLoaded(true);
      if (controlPrefsLoadedRef.current || revision !== controlPrefsRevisionRef.current) return;
      controlPrefsLoadedRef.current = true;
      controlPrefsRef.current = saved;
      setSensitivityPercent(saved.sensitivityPercent);
      setMirroredSticks(saved.mirroredSticks);
      setShowVirtualDiscControls(saved.showVirtualDiscControls);
      setLowLatencyMode(saved.lowLatencyMode);
      speedLimitRef.current = saved.speedLimitPercent;
      setSpeedLimitPercent(saved.speedLimitPercent);
      setShowTelemetry(saved.showOverlay);
      setVideoQuality(saved.videoQuality);
      setStandbyScene(saved.standbyScene);
      setAccentTone(saved.accentTone);
      visualThemeRef.current = saved.visualTheme;
      setVisualTheme(saved.visualTheme);
      setAutoRecord(saved.autoRecord);
      setSoundVolumePercent(saved.soundVolumePercent);
      setVoiceBroadcastEnabled(saved.voiceBroadcastEnabled);
      setForwardDirection(saved.forwardDirection);
      if (saved.docksExpanded !== null && landscapeDocksExpanded !== false) setDocksExpanded(saved.docksExpanded);
      if (saved.dualCameraEnabled !== null) setDualCameraEnabled(saved.dualCameraEnabled);
    }, () => {
      if (active) setControlPrefsLoaded(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (workspaceSettings?.connection?.host) setHostDraft(workspaceSettings.connection.host);
    if (typeof workspaceSettings?.connection?.port === 'number') setPortDraft(String(workspaceSettings.connection.port));
  }, [workspaceSettings?.connection?.host, workspaceSettings?.connection?.port]);

  useEffect(() => {
    applyVideoStreamPreferences(activeCaptureStream, videoQuality, lowLatencyMode);
  }, [activeCaptureStream, videoQuality, lowLatencyMode]);

  useEffect(() => {
    workspaceSettings?.onLowLatencyChange?.(lowLatencyMode);
  }, [lowLatencyMode, workspaceSettings?.onLowLatencyChange]);

  const autoRecordTriggeredRef = useRef(false);
  useEffect(() => {
    autoRecordTriggeredRef.current = false;
  }, [operationTargetKey]);
  useEffect(() => {
    if (!autoRecord || !activeCaptureReceiving || !activeCaptureStream || !appActive || leaving) {
      autoRecordTriggeredRef.current = false;
      return;
    }
    if (!mediaCapture.recordingActive && !autoRecordTriggeredRef.current) {
      autoRecordTriggeredRef.current = true;
      void mediaCapture.toggleRecording();
    }
  }, [autoRecord, activeCaptureReceiving, activeCaptureStream, appActive, leaving, mediaCapture]);

  useEffect(() => {
    if (!settingsMenuOpen || normalizeSettingsCategory(settingsCategory) !== '图传与音频') return;
    let active = true;
    void estimateClientStorageGb().then(est => {
      if (active && est) setStorageEstimate(est);
    });
    return () => { active = false; };
  }, [settingsMenuOpen, settingsCategory, mediaCapture.lastSavedLabel]);

  useEffect(() => {
    let active = true;
    const revision = layoutRevision.current;
    void loadJoystickLayoutPreferences().then(saved => {
      if (!active || revision !== layoutRevision.current) return;
      if (JSON.stringify(saved) !== JSON.stringify(joystickPreferencesRef.current)) {
        handleCancel();
        joystickPreferencesRef.current = saved;
        setJoystickPreferences(saved);
      }
    }).catch(() => {
      if (active && revision === layoutRevision.current) setLayoutStorageError('无法读取已保存布局');
    });
    return () => { active = false; };
  }, [handleCancel]);

  const persistJoystickLayout = (next: typeof joystickPreferences) => {
    layoutPreviewDirty.current = false;
    const revision = ++saveRevision.current;
    void saveJoystickLayoutPreferences(next).then(() => {
      if (mountedRef.current && revision === saveRevision.current) setLayoutStorageError(null);
    }).catch(() => {
      if (mountedRef.current && revision === saveRevision.current) setLayoutStorageError('摇杆布局暂未保存');
    });
  };
  const orientation = isLandscape ? 'landscape' : 'portrait';
  const previewJoystickLayout = (side: JoystickSide, patch: Partial<JoystickPlacement>) => {
    if (!layoutEditingRef.current || !mountedRef.current || layoutEditorGeneration !== layoutEditorGenerationRef.current) return;
    layoutRevision.current++;
    const next = updateJoystickPlacement(joystickPreferencesRef.current, orientation, side, patch);
    joystickPreferencesRef.current = next;
    layoutPreviewDirty.current = true;
    setJoystickPreferences(next);
  };
  const changeJoystickLayout = (side: JoystickSide, patch: Partial<JoystickPlacement>) => {
    if (!layoutEditingRef.current || !mountedRef.current || layoutEditorGeneration !== layoutEditorGenerationRef.current) return;
    handleCancel();
    previewJoystickLayout(side, patch);
    persistJoystickLayout(joystickPreferencesRef.current);
  };
  const restoreJoystickLayout = () => {
    if (!layoutEditingRef.current || !mountedRef.current || layoutEditorGeneration !== layoutEditorGenerationRef.current) return;
    handleCancel();
    // Retire held sliders synchronously; queued events cannot undo this reset.
    setLayoutEditorGeneration(++layoutEditorGenerationRef.current);
    layoutRevision.current++;
    const next = resetJoystickLayout(joystickPreferencesRef.current, orientation);
    joystickPreferencesRef.current = next;
    setJoystickPreferences(next);
    persistJoystickLayout(next);
  };
  const cameraHudActiveRef = useRef(false);
  const openJoystickSettings = () => {
    const fromHudSettings = cameraHudActiveRef.current && settingsMenuRef.current;
    returnToSettingsRef.current = fromHudSettings;
    layoutEditingRef.current = true;
    setLayoutEditorGeneration(++layoutEditorGenerationRef.current);
    physicalContext.current.allowed = false;
    handleCancel();
    setJoystickSettingsOpen(true);
    if (cameraHudActiveRef.current) {
      settingsMenuRef.current = true;
      setSettingsSubview('layout');
      setSettingsMenuOpen(true);
    }
  };
  const closeJoystickSettings = () => {
    const reopenHudSettings = cameraHudActiveRef.current && returnToSettingsRef.current;
    returnToSettingsRef.current = false;
    handleCancel();
    layoutEditingRef.current = false;
    if (layoutPreviewDirty.current) persistJoystickLayout(joystickPreferencesRef.current);
    setJoystickSettingsOpen(false);
    setSettingsSubview('tabs');
    if (reopenHudSettings) {
      settingsMenuRef.current = true;
      setSettingsMenuOpen(true);
    }
  };
  const handleStickArea = (event: LayoutChangeEvent) => {
    if (settingsMenuRef.current) return;
    const { width, height } = event.nativeEvent.layout;
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    const next = { width: Math.max(0, Math.floor(width)), height: Math.max(0, Math.floor(height)) };
    if (next.width === stickArea.width && next.height === stickArea.height) return;
    if (stickArea.width > 0 && stickArea.height > 0) handleCancel();
    setStickArea(next);
  };

  const openView = (callback?: () => void) => {
    if (!callback) return;
    handleCancel();
    callback();
  };
  const startOperation = useCallback((action: ControlOperation | 'recall', callback: () => void | Promise<void>) => {
    if (layoutEditingRef.current && action !== 'stop') return;
    if (inFlightRef.current || !mountedRef.current) return;
    // Cancel any superseded pending operations so a newer action (e.g. sit/disable/stop) never
    // lets an older pending action fire a stale 10s '结果未确认' timeout.
    for (const [pendingActionKey, pendingEntry] of Array.from(pendingResultsRef.current.entries())) {
      if (pendingActionKey === action || action !== 'playGesture') {
        pendingEntry.cancel();
      }
    }
    if (hudFeedbackTimerRef.current) {
      clearTimeout(hudFeedbackTimerRef.current);
      hudFeedbackTimerRef.current = null;
    }
    const request = {};
    const prevGeneration = operationGeneration.current;
    const requestGeneration = ++operationGeneration.current;
    if (action === 'stop') {
      if (stopRepeatHeadGenRef.current === prevGeneration && stopRepeatBaseGenRef.current !== null) {
        stopRepeatHeadGenRef.current = requestGeneration;
      } else {
        stopRepeatBaseGenRef.current = prevGeneration;
        stopRepeatHeadGenRef.current = requestGeneration;
      }
    } else {
      stopRepeatBaseGenRef.current = null;
      stopRepeatHeadGenRef.current = null;
    }
    inFlightRef.current = request;
    inFlightActionRef.current = action;
    lastOperationRef.current = action;
    if (action === 'stand') {
      standStartedFromWalkingRef.current = operationContextRef.current.runtimeState?.fsmState === 'walking';
    }
    if (action === 'stop') {
      stopStartedHeldLeaseRef.current = operationContextRef.current.runtimeState?.controlAuthority === 'held';
    }
    setHudFeedbackDismissed(false);
    setOperationInFlight(action);
    setOperationMessage(null);
    resetControls();
    if (action !== 'recall') setLocalOperationState(action, 'submitted', '正在提交');
    // The deadline bounds confirmation only; it cannot cancel device execution.
    const pending = {
      cancel: () => { clearTimeout(timer); pendingResultsRef.current.delete(action); },
      expire: () => {
        if (pendingResultsRef.current.get(action) !== pending) return;
        pending.cancel();
        if (!mountedRef.current) return;
        if (inFlightRef.current === request) {
          inFlightRef.current = null;
          inFlightActionRef.current = null;
          setOperationInFlight(null);
        }
        if (action === 'clearMotorFault') {
          clearFaultTargetMetaRef.current = null;
        }
        setHudFeedbackDismissed(false);
        if (action !== 'recall') setLocalOperationState(action, 'timeout', '结果未确认');
        if (lastOperationRef.current === action) setOperationMessage('结果未确认');
      },
    };
    const timer = setTimeout(pending.expire, 10_000);
    pendingResultsRef.current.set(action, pending);
    const settle = (ok: boolean, error?: unknown) => {
      if (inFlightRef.current !== request || pendingResultsRef.current.get(action) !== pending) return;
      inFlightRef.current = null;
      inFlightActionRef.current = null;
      if (!mountedRef.current) return;
      setOperationInFlight(null);
      const completesOnAck = action === 'playGesture' || action === 'setZero';
      if (!ok || action === 'recall' || completesOnAck) pending.cancel();
      const rejection = !ok && error && typeof error === 'object' && 'code' in error
        ? error.code === 'precondition' ? '机器人当前状态不允许此操作。'
          : error.code === 'unimplemented' ? '机器人服务未开放此操作。' : null
        : null;
      if (ok && completesOnAck) {
        setLocalOperationStates(current => {
          let state = current[action] ?? { status: 'submitted' as const };
          if (state.status === 'submitted') state = transitionControlOperationState(state, 'accepted').state;
          if (state.status === 'accepted') state = transitionControlOperationState(state, 'executing').state;
          state = transitionControlOperationState(state, 'completed', action === 'setZero' ? '标零已完成' : '动作已执行').state;
          return { ...current, [action]: state };
        });
        if (operationGeneration.current === requestGeneration) setOperationMessage(null);
        if (action === 'setZero') showHudNotice('电机标零已完成');
        return;
      }
      if (action !== 'recall') {
        setLocalOperationState(action, ok ? 'accepted' : 'failed', ok ? '已接受，等待确认' : rejection ?? '操作未确认');
      }
      if (!ok) setHudFeedbackDismissed(false);
      if (operationGeneration.current === requestGeneration) setOperationMessage(ok ? '请求已接受，状态待确认' : rejection ?? '操作未确认');
    };
    try {
      // The production action owns zero/release and dispatch as one serialized
      // native transaction. An independent interrupt here would race that action.
      if (__DEV__) developmentInputRef.current?.onInterrupt();
      if (requestGeneration !== operationGeneration.current || !operationContextRef.current.appActive || operationContextRef.current.leaving) { settle(false); return; }
      Promise.resolve(callback()).then(() => settle(true), error => settle(false, error));
    } catch (error) {
      settle(false, error);
    }
  }, [resetControls, setLocalOperationState]);
  const derivedRobotCapabilitiesRef = useRef<DerivedControlCapabilities | null>(null);
  const clearFaultEligibleForSelfRef = useRef<boolean>(false);
  const aggregatedHudFaultsRef = useRef<readonly import('../components/controlHudModel').HudFaultItem[]>([]);
  const clearableFaultJointIdsRef = useRef<readonly number[] | undefined>(undefined);
  const clearFaultTargetSignatureRef = useRef<string>('');
  const clearFaultTargetJointIdsRef = useRef<readonly number[] | undefined>(undefined);
  const clearDispatchTokenSeqRef = useRef(0);
  const clearFaultTargetMetaRef = useRef<Readonly<{
    tokenId: number;
    jointIds: readonly number[] | undefined;
    submittedMotorVersion: number;
    dispatchedStartSeq: number | null;
    dispatchedCommitSeq: number | null;
    dispatchedObservedAtMs: number | null;
    dispatched: boolean;
    rpcSettled: boolean;
    targetBaseKey: string;
    deviceKey: string;
    deviceKeyWasAlias: boolean;
  }> | null>(null);
  const runOperation = useCallback((action: ControlOperation, expectedGeneration: number, policyId?: string, confirmedIntent?: OperationConfirmation, options?: { skipConfirm?: boolean; allowInSettings?: boolean; clearFaultJointIds?: readonly number[]; clearFaultSignature?: string; clearFaultLiveJointSignature?: string | null }): boolean => {
    const validStopRepeat = action === 'stop'
      && stopRepeatBaseGenRef.current !== null
      && stopRepeatHeadGenRef.current === operationGeneration.current
      && expectedGeneration >= stopRepeatBaseGenRef.current
      && expectedGeneration <= stopRepeatHeadGenRef.current;
    if (!mountedRef.current || (expectedGeneration !== operationGeneration.current && !validStopRepeat)) return false;
    if (settingsMenuRef.current && !options?.allowInSettings) {
      if (action !== 'stop') return false;
      closeSettingsMenu();
    }
    if (action !== 'stop' && (confirmedIntent ? confirmationRef.current !== confirmedIntent : confirmationRef.current !== null)) return false;
    const current = operationContextRef.current;
    const derivedCaps = derivedRobotCapabilitiesRef.current;
    const liveLatchSnap = activeJointFaultLatchRef.current.snapshot();
    const fatalFaultActive = Boolean(derivedCaps?.hasFatalFault || liveLatchSnap.hasFatal);
    if (
      fatalFaultActive
      && (action === 'enableMotor' || action === 'stand' || action === 'sit' || action === 'switchPolicy' || action === 'playGesture')
    ) {
      return false;
    }
    if (action === 'switchPolicy' && controlTerrainMotionBlock(current.runtimeState) !== null) {
      return false;
    }
    if (
      action === 'clearMotorFault'
      && derivedCaps
      && !derivedCaps.clearFaultAllowed
    ) {
      return false;
    }
    const readiness = getControlOperationReadiness({
      action, readiness: current.operationReadiness, callbacks: current.operationCallbacks,
      runtimeState: current.runtimeState, foreground: current.appActive, leaving: current.leaving,
      inFlight: action === 'stop' ? false : inFlightRef.current !== null, policyId,
    });
    if (!readiness.ready) return false;
    // Emergency stop preempts a pending confirmation or in-flight posture change.
    // The native interrupt is allowed while another RPC is busy.
    if (action === 'stop' && !confirmedIntent) {
      confirmationRef.current = null;
      policySelectionRef.current = null;
      setConfirmation(null);
      setPolicySelection(null);
      for (const pending of [...pendingResultsRef.current.values()]) pending.cancel();
      if (inFlightRef.current !== null) {
        inFlightRef.current = null;
        inFlightActionRef.current = null;
        setOperationInFlight(null);
      }
    }
    if (!confirmedIntent && (action === 'enableMotor' || action === 'disableMotor' || action === 'switchPolicy')) {
      if (__DEV__) developmentInputRef.current?.onInterrupt();
      resetControls();
      const latest = operationContextRef.current;
      const recheck = getControlOperationReadiness({
        action, readiness: latest.operationReadiness, callbacks: latest.operationCallbacks,
        runtimeState: latest.runtimeState, foreground: latest.appActive, leaving: latest.leaving, inFlight: inFlightRef.current !== null, policyId
      });
      if (expectedGeneration !== operationGeneration.current || !recheck.ready) return false;
    }
    if (policySelectionRef.current !== null && (action !== 'switchPolicy' || policyId === undefined)) return false;
    if (action === 'switchPolicy' && !confirmedIntent) {
      if (policyId === undefined) {
        policySelectionRef.current = expectedGeneration;
        setPolicySelection(expectedGeneration);
        return true;
      }
      if (policySelectionRef.current !== null && policySelectionRef.current !== expectedGeneration) return false;
      policySelectionRef.current = null;
      setPolicySelection(null);
    }
    const needsConfirmation = action === 'enableMotor' || action === 'setZero'
      || (action === 'disableMotor' && !options?.skipConfirm)
      || (action === 'switchPolicy' && !options?.skipConfirm);
    if (needsConfirmation) {
      if (!confirmedIntent) {
        const intent: OperationConfirmation = {
          action,
          policyId,
          generation: expectedGeneration,
          ...(options?.allowInSettings ? { allowInSettings: true } : {}),
        };
        confirmationRef.current = intent;
        setConfirmation(intent);
        return true;
      }
      confirmationRef.current = null;
      setConfirmation(null);
    }
    const expectedCallback = current.operationCallbacks?.[action];
    if (action === 'switchPolicy') submittedPolicyRef.current = policyId ?? null;
    if (action === 'stop') {
      triggerControlHaptic('estop');
      voiceChatEstopRef.current?.();
      const seq = ++stopAttemptSeqRef.current;
      const lingtuRes = lingtuEstopRef.current?.();
      const lingtuDispatched = Boolean(
        (lingtuAvailableRef.current || lingtuHasTargetRef.current)
        && lingtuRes
        && typeof (lingtuRes as Promise<unknown>).then === 'function',
      );
      lingtuStopPendingRef.current = lingtuDispatched;
      lingtuStopFailedRef.current = false;
      if (lingtuDispatched) {
        void (lingtuRes as Promise<LingtuEstopOutcome>)
          .then(outcome => {
            if (!mountedRef.current || stopAttemptSeqRef.current !== seq) return;
            lingtuStopPendingRef.current = false;
            if (outcome === 'unconfirmed') {
              lingtuStopFailedRef.current = true;
              pendingResultsRef.current.get('stop')?.cancel();
              setLocalOperationState('stop', 'failed', '停止未确认');
              setOperationMessage('停止未确认');
              showHudNotice('停止未确认');
            }
            setLingtuStopRevision(v => v + 1);
          })
          .catch(() => {
            if (!mountedRef.current || stopAttemptSeqRef.current !== seq) return;
            lingtuStopPendingRef.current = false;
            lingtuStopFailedRef.current = true;
            pendingResultsRef.current.get('stop')?.cancel();
            setLocalOperationState('stop', 'failed', '停止未确认');
            setOperationMessage('停止未确认');
            showHudNotice('停止未确认');
            setLingtuStopRevision(v => v + 1);
          });
      }
    } else if (
      action === 'stand'
      || action === 'sit'
      || action === 'enableMotor'
      || action === 'disableMotor'
      || action === 'playGesture'
      || (action === 'switchPolicy' && options?.skipConfirm)
    ) {
      triggerControlHaptic('confirm');
    }
    const capturedClearJointIds = action === 'clearMotorFault'
      ? (options && 'clearFaultJointIds' in options ? options.clearFaultJointIds : clearableFaultJointIdsRef.current)
      : undefined;
    const expectedClearSignature = action === 'clearMotorFault'
      ? (options?.clearFaultSignature ?? clearFaultTargetSignatureRef.current)
      : '';
    const expectedLiveJointSignature = action === 'clearMotorFault'
      ? (options && 'clearFaultLiveJointSignature' in options
        ? (options.clearFaultLiveJointSignature ?? null)
        : computeLiveTargetedJointSignature(current.runtimeState?.joints, capturedClearJointIds))
      : null;
    const clearTokenId = action === 'clearMotorFault' ? ++clearDispatchTokenSeqRef.current : 0;
    const clearDispatchToken = action === 'clearMotorFault' ? {
      tokenId: clearTokenId,
      jointIds: capturedClearJointIds,
      submittedMotorVersion: Number.POSITIVE_INFINITY,
      dispatchedStartSeq: null as number | null,
      dispatchedCommitSeq: null as number | null,
      dispatchedObservedAtMs: null as number | null,
      dispatched: false,
      rpcSettled: false,
      targetBaseKey: faultBaseKeyRef.current,
      deviceKey: effectiveFaultDeviceKeyRef.current,
      deviceKeyWasAlias: faultIdentityIsAliasOrEmptyRef.current,
    } : null;
    if (action === 'clearMotorFault' && clearDispatchToken) {
      if (capturedClearJointIds === undefined && (clearableFaultJointIdsRef.current !== undefined
        || hasFatalDecodedJointFaultRef.current || hasLatchedNonClearableJointFaultRef.current
        || liveLatchSnap.hasFatal || liveLatchSnap.hasNonClearable)) {
        return false;
      }
      if (capturedClearJointIds !== undefined) {
        if (expectedLiveJointSignature === null) return false;
        const blockedIds = new Set([...liveLatchSnap.fatalJointIds, ...liveLatchSnap.nonClearableJointIds]);
        if (capturedClearJointIds.some(id => blockedIds.has(String(id)))) {
          return false;
        }
        const liveMotorNow = getLiveMotorTelemetryStateRef.current?.();
        if (liveMotorNow && liveMotorNow.eventSeq > 0) {
          const currentLiveSig = computeLiveTargetedJointSignature(liveMotorNow.joints, capturedClearJointIds);
          if (currentLiveSig !== expectedLiveJointSignature) return false;
        }
      }
      clearFaultTargetJointIdsRef.current = capturedClearJointIds;
      clearFaultTargetMetaRef.current = clearDispatchToken;
    }
    startOperation(action, () => {
      const latest = operationContextRef.current;
      const recheck = getControlOperationReadiness({
        action, readiness: latest.operationReadiness, callbacks: latest.operationCallbacks,
        runtimeState: latest.runtimeState, foreground: latest.appActive, leaving: latest.leaving, inFlight: false, policyId
      });
      if (!recheck.ready || latest.operationCallbacks?.[action] !== expectedCallback) throw Error('Operation authorization changed');
      if (action === 'clearMotorFault') {
        const authorizeBeforeDispatch = (): boolean => {
          const live = operationContextRef.current;
          if (!mountedRef.current || !live.appActive || live.leaving) return false;
          // Refuse dispatch once this operation has timed out, been retired, or been superseded.
          if (inFlightActionRef.current !== 'clearMotorFault') return false;
          if (!pendingResultsRef.current.has('clearMotorFault')) return false;
          if (!clearDispatchToken || clearFaultTargetMetaRef.current?.tokenId !== clearTokenId) return false;
          if (derivedRobotCapabilitiesRef.current && !clearFaultEligibleForSelfRef.current) return false;
          const liveSnap = activeJointFaultLatchRef.current.snapshot();
          const liveMotor = getLiveMotorTelemetryStateRef.current?.();
          if (capturedClearJointIds === undefined) {
            if (clearableFaultJointIdsRef.current !== undefined) return false;
            if (hasFatalDecodedJointFaultRef.current || hasLatchedNonClearableJointFaultRef.current
              || liveSnap.hasFatal || liveSnap.hasNonClearable) {
              return false;
            }
            if (liveMotor?.joints && liveMotor.joints.length > 0) {
              const liveFaults = collectHudFaults({
                runtimeState: live.runtimeState ? { ...live.runtimeState, joints: liveMotor.joints } : { joints: liveMotor.joints },
                sessionError: null,
                recoveryError: null,
              });
              if (hasFatalRobotFault(liveFaults)) return false;
              const hasAnySpecificOrNonClearable = liveFaults.some(item =>
                (item.componentMask ?? 0) > 0 || (!item.clearable && (item.level === 'fatal' || item.level === 'critical')),
              );
              if (hasAnySpecificOrNonClearable) return false;
              const hasUnencodableFault = liveMotor.joints.some(j =>
                j.source === 'device'
                && parseEncodableJointIndex(j.id) === null
                && (j.online === false || j.fault === 'active' || (j.errors?.some(c => Number.isInteger(c) && c > 0) ?? false)),
              );
              if (hasUnencodableFault) return false;
            }
          } else {
            const blockedIds = new Set([...liveSnap.fatalJointIds, ...liveSnap.nonClearableJointIds]);
            if (capturedClearJointIds.some(id => blockedIds.has(String(id)))) return false;
            const liveJoints = clearableFaultJointIdsRef.current;
            if (!liveJoints || !capturedClearJointIds.every(id => liveJoints.includes(id))) return false;
            if (liveMotor && liveMotor.eventSeq > 0) {
              if (liveMotor.motorFresh === false || liveMotor.motorAccepted === false) return false;
              if (liveSnap.hasReceivedDeviceMotorTelemetry && !liveSnap.hasCurrentOnlineDeviceMotorTelemetry) return false;
              const liveObsMs = typeof liveMotor.motorObservedAtMs === 'number' && Number.isFinite(liveMotor.motorObservedAtMs)
                ? liveMotor.motorObservedAtMs
                : parseMotorObservedAtMs(liveMotor.motorObservedAt);
              const floorObsMs = Math.max(
                maxObservedMotorAtMsRef.current,
                typeof liveMotor.maxAcceptedObservedAtMs === 'number' && Number.isFinite(liveMotor.maxAcceptedObservedAtMs)
                  ? liveMotor.maxAcceptedObservedAtMs
                  : Number.NEGATIVE_INFINITY,
                activeJointFaultLatchRef.current.maxObservedTimestampMs,
              );
              if (Number.isFinite(floorObsMs) && (liveObsMs === null || liveObsMs < floorObsMs)) {
                return false;
              }
              const liveDeviceJoints = liveMotor.joints?.filter(j => j.source === 'device') ?? [];
              if (liveDeviceJoints.length === 0) return false;
              const liveByIndex = new Map<number, ControlJointState>();
              for (const joint of liveDeviceJoints) {
                const idx = parseEncodableJointIndex(joint.id);
                if (idx !== null) liveByIndex.set(idx, joint);
              }
              if (!capturedClearJointIds.every(id => liveByIndex.get(id)?.online === true)) return false;
              const liveFaults = collectHudFaults({
                runtimeState: live.runtimeState ? { ...live.runtimeState, joints: liveMotor.joints } : { joints: liveMotor.joints },
                sessionError: null,
                recoveryError: null,
              });
              let liveClearableMask = 0;
              let liveNonClearableMask = 0;
              for (const item of liveFaults) {
                const mask = item.componentMask ?? 0;
                if (mask === 0) continue;
                if (item.clearable) {
                  liveClearableMask |= mask;
                } else {
                  liveNonClearableMask |= mask;
                }
              }
              const liveSafeJointIds = extractComponentIndices(liveClearableMask & ~liveNonClearableMask);
              if (!capturedClearJointIds.every(id => liveSafeJointIds.includes(id))) return false;
            }
            if (expectedLiveJointSignature === null) return false;
            const liveSigJoints = liveMotor && liveMotor.eventSeq > 0 ? liveMotor.joints : live.runtimeState?.joints;
            const currentLiveJointSig = computeLiveTargetedJointSignature(liveSigJoints, capturedClearJointIds);
            if (currentLiveJointSig !== expectedLiveJointSignature) return false;
          }
          if (expectedClearSignature && clearFaultTargetSignatureRef.current !== expectedClearSignature) {
            return false;
          }
          if (clearDispatchToken) {
            const sameTarget = faultBaseKeyRef.current === clearDispatchToken.targetBaseKey;
            const sameDev = effectiveFaultDeviceKeyRef.current === clearDispatchToken.deviceKey
              || (clearDispatchToken.deviceKeyWasAlias && !faultIdentityIsAliasOrEmptyRef.current);
            if (!sameTarget || !sameDev) return false;
          }
          return true;
        };
        if (!authorizeBeforeDispatch()) throw Error('Operation authorization changed');
        const snapshotClearWatermarks = (prev: NonNullable<typeof clearFaultTargetMetaRef.current>, rpcSettled: boolean) => {
          const liveMotor = getLiveMotorTelemetryStateRef.current?.();
          const liveRuntime = operationContextRef.current.runtimeState;
          const liveRuntimeStartSeq = typeof liveRuntime?.motorTelemetryStartSeq === 'number' && Number.isFinite(liveRuntime.motorTelemetryStartSeq)
            ? liveRuntime.motorTelemetryStartSeq
            : null;
          const liveRuntimeCommitSeq = typeof liveRuntime?.motorTelemetrySeq === 'number' && Number.isFinite(liveRuntime.motorTelemetrySeq)
            ? liveRuntime.motorTelemetrySeq
            : null;
          const liveRuntimeObsMs = parseMotorObservedAtMs(
            liveRuntime?.motorTelemetryObservedAt
            ?? liveRuntime?.joints?.find(j => j.source === 'device' && j.updatedAt)?.updatedAt
            ?? null,
          );
          const liveStateObsMs = parseMotorObservedAtMs(liveMotor?.motorObservedAt ?? null);
          const nextStartSeq = liveMotor
            ? Math.max(prev.dispatchedStartSeq ?? 0, liveMotor.startSeq, liveRuntimeStartSeq ?? 0, maxObservedMotorStartSeqRef.current)
            : (liveRuntimeStartSeq !== null
              ? Math.max(prev.dispatchedStartSeq ?? 0, liveRuntimeStartSeq, maxObservedMotorStartSeqRef.current)
              : prev.dispatchedStartSeq);
          const nextCommitSeq = liveMotor
            ? Math.max(prev.dispatchedCommitSeq ?? 0, liveMotor.commitSeq, liveRuntimeCommitSeq ?? 0, maxObservedMotorSeqRef.current)
            : (liveRuntimeCommitSeq !== null
              ? Math.max(prev.dispatchedCommitSeq ?? 0, liveRuntimeCommitSeq, maxObservedMotorSeqRef.current)
              : prev.dispatchedCommitSeq);
          const candidateObsMs = Math.max(
            prev.dispatchedObservedAtMs ?? Number.NEGATIVE_INFINITY,
            liveStateObsMs ?? Number.NEGATIVE_INFINITY,
            liveRuntimeObsMs ?? Number.NEGATIVE_INFINITY,
            maxObservedMotorAtMsRef.current,
          );
          return {
            ...prev,
            dispatched: true,
            rpcSettled,
            submittedMotorVersion: motorTelemetryVersionRef.current,
            dispatchedStartSeq: nextStartSeq,
            dispatchedCommitSeq: nextCommitSeq,
            dispatchedObservedAtMs: Number.isFinite(candidateObsMs) ? candidateObsMs : null,
            deviceKey: effectiveFaultDeviceKeyRef.current,
            deviceKeyWasAlias: faultIdentityIsAliasOrEmptyRef.current,
          };
        };
        const stampDispatched = () => {
          const cur = clearFaultTargetMetaRef.current;
          if (cur && cur.tokenId === clearTokenId) {
            clearFaultTargetMetaRef.current = snapshotClearWatermarks(cur, false);
          }
        };
        const stampSettled = () => {
          const cur = clearFaultTargetMetaRef.current;
          if (cur && cur.tokenId === clearTokenId) {
            clearFaultTargetMetaRef.current = snapshotClearWatermarks(cur, true);
          }
        };
        const result = latest.operationCallbacks?.clearMotorFault?.(capturedClearJointIds, {
          authorizeBeforeDispatch,
          onBeforeDispatch: stampDispatched,
        });
        return Promise.resolve(result).then(() => {
          stampSettled();
        });
      }
      return action === 'switchPolicy' ? latest.operationCallbacks?.switchPolicy?.(policyId!)
        : action === 'playGesture' ? latest.operationCallbacks?.playGesture?.(policyId!)
          : latest.operationCallbacks?.[action]?.();
    });
    return true;
  }, [closeSettingsMenu, revokeOperationIntent, startOperation, resetControls]);
  const physicalContext = useRef({ observingStop: false, observing: false, allowed: false, pickingMapTakeoverAllowed: false, motion: false, offlinePreview: false, controlOwner: runtimeState?.controlOwner, generation: renderGeneration, runOperation, productionInput });
  const lastPhysicalBlockedNoticeAtRef = useRef(0);
  const physicalBlockedReasonRef = useRef<string | null>(null);
  const physicalPolicyContextRef = useRef<Readonly<{
    candidates: readonly Readonly<{ id: string; label: string; selected?: boolean; disabled?: boolean; hint?: string }>[];
    blockedReason: string | null;
    bodyHeightActive: boolean;
  }>>({ candidates: [], blockedReason: null, bodyHeightActive: false });
  const notifyPhysicalBlocked = useCallback((reason: string | null) => {
    if (!reason) return;
    const now = Date.now();
    if (now - lastPhysicalBlockedNoticeAtRef.current < 1600) return;
    lastPhysicalBlockedNoticeAtRef.current = now;
    showHudNotice(reason);
  }, [showHudNotice]);
  physicalBlockedReasonRef.current = runtimeState?.controlLink !== 'connected'
    ? '未连接'
    : runtimeState?.controlOwner === 'robot-remote'
      ? '遥控器控权中'
      : runtimeState?.controlOwner === 'robot-remote-avoid'
        ? '遥控避障中'
        : runtimeState?.controlOwner === 'remote'
          ? '其他设备控权中'
          : runtimeState?.fsmState === 'damping'
            ? '软停中，请先解除'
            : runtimeState?.motorState === 'disabled'
              ? '请先使能'
              : runtimeState?.posture === 'sitting'
                ? '请先站立'
                : (rawManualControlBlockedReason ?? null);
  useEffect(() => {
    g20Controller?.setLiveUiSync?.(inputSettingsOpen);
  }, [g20Controller, inputSettingsOpen]);
  useEffect(() => {
    if (autoSelectPhysical && physicalAutoEligible && selectedInputSource === 'touch'
      && !userSelectedTouchRef.current && appActive && !leaving) {
      setInputSource('physical');
    }
  }, [autoSelectPhysical, physicalAutoEligible, selectedInputSource, appActive, leaving, setInputSource]);
  const observingPhysicalStop = physicalAvailable && appActive && !leaving;
  const observingPhysical = selectedInputSource === 'physical' && physicalAvailable && !inputSettingsOpen && !joystickSettingsOpen && appActive && !leaving;
  physicalContext.current = {
    observingStop: observingPhysicalStop,
    observing: observingPhysical,
    allowed: observingPhysical && !fullScreenOverlayBlockingMotion && !settingsMenuOpen && !statusCardOpen && !postureMenuOpen && !operationInFlight && !visibleConfirmation && !selectingPolicy && !confirmingHighSpeed,
    pickingMapTakeoverAllowed: observingPhysical && lingtuControl.pickingMap && canRequestPhysicalAutonomousTakeover && !confirmingHighSpeed,
    motion: controlsEnabled,
    offlinePreview: previewAvailable,
    controlOwner: runtimeState?.controlOwner,
    generation: renderGeneration, runOperation, productionInput
  };
  g20StopGate.current.setEnabled(observingPhysicalStop, g20Controller?.captureFence);
  g20Gate.current.setEnabled(observingPhysical, g20Controller?.captureFence);
  g20MotionGate.current.setEnabled(
    (physicalContext.current.allowed && (controlsEnabled || canRequestAutonomousTakeover))
    || physicalContext.current.pickingMapTakeoverAllowed,
    g20Controller?.captureFence,
  );
  useEffect(() => {
    if (!g20Controller) return;
    return g20Controller.subscribe(({ sample, frame, supersededStop }) => {
      const context = physicalContext.current;
      if (!sample || !frame) {
        physicalStickActiveRef.current = false;
        // Keep the STOP gate enabled across transient ambiguous non-stop button frames (`sample`
        // present, `frame` null) so a subsequent STOP press or release in the same batch is never lost.
        g20StopGate.current.reset(Boolean(sample && context.observingStop));
        g20Gate.current.reset(Boolean(sample && context.observing));
        g20MotionGate.current.reset();
        if (selectedSourceRef.current === 'physical') interruptInput();
        return;
      }
      if (!mountedRef.current || !operationContextRef.current.appActive || operationContextRef.current.leaving) return;
      const hasCheckFreshness = typeof g20Controller.checkFreshness === 'function';
      const freshness = hasCheckFreshness
        ? g20Controller.checkFreshness(sample.generation, sample.sequence)
        : (g20Controller.isFresh(sample.generation, sample.sequence) ? 'fresh' : 'stale');
      const fresh = freshness === 'fresh';
      // Calibrated fresh or superseded G20 physical STOP press/release edges stay active across
      // touch mode, layout editor, map picker, or media gallery, while motion strictly requires fresh.
      const stopEligibleFresh = freshness === 'fresh'
        || freshness === 'superseded'
        || (!hasCheckFreshness && supersededStop === true);
      const stopOnlyFrame = {
        vector: { leftX: 0, leftY: 0, rightX: 0, rightY: 0 },
        pressed: frame.pressed.includes('stop') ? (['stop'] as import('../features/control/g20InputModel').G20ButtonAction[]) : ([] as import('../features/control/g20InputModel').G20ButtonAction[]),
        neutral: false,
      };
      const stopIntent = g20StopGate.current.accept(sample, stopOnlyFrame, stopEligibleFresh);
      if (stopEligibleFresh && context.observingStop && stopIntent.action === 'stop') {
        physicalStickActiveRef.current = false;
        triggerControlHaptic('estop');
        voiceChatEstopRef.current?.();
        const lingtuRes = lingtuEstopRef.current?.();
        if ((lingtuAvailableRef.current || lingtuHasTargetRef.current) && lingtuRes && typeof (lingtuRes as Promise<unknown>).then === 'function') {
          void (lingtuRes as Promise<LingtuEstopOutcome>)
            .then(outcome => {
              if (mountedRef.current && outcome === 'unconfirmed') {
                showHudNotice('停止未确认');
              }
            })
            .catch(() => {
              if (mountedRef.current) showHudNotice('停止未确认');
            });
        }
        g20Gate.current.reset(context.observing);
        g20MotionGate.current.reset();
        revokeOperationIntent();
        resetControls();
        const latestOp = operationContextRef.current;
        if (latestOp.operationCallbacks?.stop) {
          void Promise.resolve(latestOp.operationCallbacks.stop()).catch(() => {
            if (mountedRef.current) showHudNotice('停止未确认');
          });
        }
        interruptInput();
        return;
      }
      if (supersededStop || freshness === 'superseded') return;
      if (layoutEditingRef.current || !context.observing || selectedSourceRef.current !== 'physical') return;
      const intent = g20Gate.current.accept(sample, frame, fresh);
      const motion = g20MotionGate.current.accept(sample, frame, fresh);
      if (!fresh) { physicalStickActiveRef.current = false; interruptInput(); return; }
      if (frame.pressed.includes('stop')) return;
      if (intent.action === 'toggleJointParams') {
        if (!settingsMenuRef.current) {
          if (statusCardOpenRef.current) {
            setStatusCardOpen(false);
          } else if (context.allowed) {
            setLeftCategory('policy');
            setSpeedLimitExpanded(false);
            setBodyHeightPanelOpen(false);
            setFaultPanelOpen(false);
            voiceChat.setOpen(false);
            setStatusCardOpen(true);
          }
        }
        return;
      }
      if (!context.allowed && !context.pickingMapTakeoverAllowed) return;
      if (!context.allowed && context.pickingMapTakeoverAllowed) {
        const physicalRemoteOwns = context.controlOwner === 'robot-remote' || context.controlOwner === 'robot-remote-avoid';
        const stickDeadzone = 0.12;
        const stickDeflected = Math.abs(frame.vector.leftX) > stickDeadzone
          || Math.abs(frame.vector.leftY) > stickDeadzone
          || Math.abs(frame.vector.rightX) > stickDeadzone;
        if (
          !physicalRemoteOwns
          && stickDeflected
          && lingtuAutonomousRef.current
          && !lingtuTakeoverPendingRef.current
          && motion.send
          && intent.send
        ) {
          physicalStickActiveRef.current = false;
          lingtuTakeoverPendingRef.current = true;
          g20MotionGate.current.reset(false);
          showHudNotice('已人工接管');
          const takeoverRes = lingtuTakeoverRef.current?.();
          const completeTakeover = (accepted?: boolean) => {
            lingtuTakeoverPendingRef.current = false;
            if (mountedRef.current && accepted !== false) {
              lingtuSetPickingMapRef.current?.(false);
            }
          };
          if (takeoverRes && typeof (takeoverRes as Promise<unknown>).then === 'function') {
            void (takeoverRes as Promise<boolean>).then(
              accepted => completeTakeover(accepted),
              () => { lingtuTakeoverPendingRef.current = false; },
            );
          } else {
            completeTakeover(typeof takeoverRes === 'boolean' ? takeoverRes : true);
          }
        }
        return;
      }
      if (intent.action === 'switchPolicy') {
        const policyCtx = physicalPolicyContextRef.current;
        if (policyCtx.bodyHeightActive) {
          notifyPhysicalBlocked('请先退出升降模式');
          return;
        }
        if (policyCtx.blockedReason) {
          notifyPhysicalBlocked(policyCtx.blockedReason);
          return;
        }
        const candidates = policyCtx.candidates.filter(item => !item.disabled);
        if (candidates.length > 1) {
          const curIdx = candidates.findIndex(item => item.selected);
          const nextPolicy = candidates[(curIdx + 1 + candidates.length) % candidates.length];
          if (nextPolicy) {
            const accepted = context.runOperation('switchPolicy', context.generation, nextPolicy.id, undefined, { skipConfirm: true });
            if (accepted) {
              showHudNotice(`切换${nextPolicy.label.replace(/模式$/, '')}`);
            } else {
              notifyPhysicalBlocked(nextPolicy.hint ?? '当前不可切换');
            }
            return;
          }
        }
        const accepted = context.runOperation('switchPolicy', context.generation);
        if (!accepted) {
          notifyPhysicalBlocked(policyCtx.candidates[0]?.hint ?? '当前不可切换');
        }
        return;
      }
      if (intent.action && intent.action !== 'stop') { context.runOperation(intent.action, context.generation); return; }
      const prod = context.productionInput;
      const fatalFaultActive = derivedRobotCapabilitiesRef.current?.hasFatalFault === true;
      const canSendSticks = Boolean(prod?.onSticks && (prod.ready || prod.touchReady) && !fatalFaultActive);
      const physicalRemoteOwnsRobot = context.controlOwner === 'robot-remote' || context.controlOwner === 'robot-remote-avoid';
      const lingtuAutonomyActive = lingtuAutonomousRef.current;
      const remoteOwnsRobot = physicalRemoteOwnsRobot || (context.controlOwner === 'remote' && !lingtuAutonomyActive);
      const rawStickPushed = frame.vector.leftX !== 0 || frame.vector.leftY !== 0 || frame.vector.rightX !== 0;
      if (remoteOwnsRobot) {
        physicalStickActiveRef.current = false;
        if (rawStickPushed) notifyPhysicalBlocked(physicalBlockedReasonRef.current);
      } else if (lingtuAutonomyActive || lingtuTakeoverPendingRef.current) {
        physicalStickActiveRef.current = false;
        const limit = speedLimitRef.current;
        const sens = sensitivityRef.current;
        const rawDrive = applyForwardDirection(applyJoystickSensitivity({ x: frame.vector.leftX, y: frame.vector.leftY }, sens), forwardDirectionRef.current);
        const rawTurn = applyJoystickSensitivity({ x: frame.vector.rightX, y: frame.vector.rightY }, sens);
        const scaledDrive = scaleControlVector(rawDrive, limit);
        const scaledTurn = scaleControlVector(rawTurn, limit);
        const sticksMoving = scaledDrive.x !== 0 || scaledDrive.y !== 0 || scaledTurn.x !== 0;
        if (sticksMoving && lingtuAutonomyActive && !lingtuTakeoverPendingRef.current && motion.send && intent.send) {
          lingtuTakeoverPendingRef.current = true;
          g20MotionGate.current.reset(context.allowed && context.motion);
          const takeoverRes = lingtuTakeoverRef.current?.();
          if (takeoverRes && typeof (takeoverRes as Promise<unknown>).then === 'function') {
            void (takeoverRes as Promise<boolean>).finally(() => {
              lingtuTakeoverPendingRef.current = false;
            });
          } else {
            lingtuTakeoverPendingRef.current = false;
          }
        }
      } else if (motion.send && intent.send && context.motion && canSendSticks && prod?.onSticks) {
        const limit = speedLimitRef.current;
        const sens = sensitivityRef.current;
        const rawDrive = applyForwardDirection(applyJoystickSensitivity({ x: frame.vector.leftX, y: frame.vector.leftY }, sens), forwardDirectionRef.current);
        const rawTurn = applyJoystickSensitivity({ x: frame.vector.rightX, y: frame.vector.rightY }, sens);
        const scaledDrive = scaleControlVector(rawDrive, limit);
        const scaledTurn = scaleControlVector(rawTurn, limit);
        const sticksMoving = scaledDrive.x !== 0 || scaledDrive.y !== 0 || scaledTurn.x !== 0;
        if (!sticksMoving) {
          if (physicalStickActiveRef.current && prod.onTouchEnd) {
            physicalStickActiveRef.current = false;
            prod.onTouchEnd();
          } else if (prod.ready && !prod.onTouchEnd) {
            prod.onSticks(scaledDrive, scaledTurn, sample.requestStartedAtMonotonicMs);
          }
        } else {
          physicalStickActiveRef.current = true;
          if (!prod.ready) prod.onTouchBegin?.();
          prod.onSticks(scaledDrive, scaledTurn, sample.requestStartedAtMonotonicMs);
        }
      } else if (context.offlinePreview && fresh && !context.motion) {
        const limit = speedLimitRef.current;
        const sens = sensitivityRef.current;
        const rawDrive = scaleControlVector(
          applyForwardDirection(applyJoystickSensitivity({ x: frame.vector.leftX, y: frame.vector.leftY }, sens), forwardDirectionRef.current),
          limit,
        );
        const rawTurn = scaleControlVector(
          applyJoystickSensitivity({ x: frame.vector.rightX, y: frame.vector.rightY }, sens),
          limit,
        );
        offlineStandbyDriveRef.current = { driveX: rawDrive.x, driveY: rawDrive.y, turnX: rawTurn.x };
        publishStandbyDriveInput(rawDrive.x, rawDrive.y, rawTurn.x);
      } else if (rawStickPushed && fresh) {
        notifyPhysicalBlocked(physicalBlockedReasonRef.current);
      }
    });
  }, [g20Controller?.subscribe, interruptInput, revokeOperationIntent, resetControls]);
  useEffect(() => {
    const prevActive = prevAppActiveForG20Ref.current;
    prevAppActiveForG20Ref.current = appActive;
    const isReading = Boolean(g20Controller?.state.reading);
    const prevReading = prevG20ReadingRef.current;
    prevG20ReadingRef.current = isReading;
    const appStateForeground = !AppState?.currentState || AppState.currentState === 'active';
    const g20BackgroundPaused = Boolean(g20Controller?.state.backgroundPaused);
    if (appActive) {
      if (!prevReading && isReading) {
        g20ExplicitlyStoppedRef.current = false;
        g20ActiveBeforeSuspendRef.current = true;
      } else if (isReading && !g20ExplicitlyStoppedRef.current) {
        g20ActiveBeforeSuspendRef.current = true;
      } else if (prevActive && !isReading && g20Controller?.state.status === 'stopped' && appStateForeground && !g20BackgroundPaused) {
        g20ActiveBeforeSuspendRef.current = false;
      }
    }
    if (g20Controller?.state.calibrating) {
      restorePhysicalOnResumeRef.current = false;
    }
    if (selectedInputSource === 'physical' && appActive && !g20ExplicitlyStoppedRef.current && !g20BackgroundPaused) {
      restorePhysicalOnResumeRef.current = physicalAutoEligible;
    }
    if (selectedInputSource === 'physical' && !physicalAvailable) {
      setInputSource('touch', {
        preservePhysicalRestore: (!appActive || g20BackgroundPaused || (restorePhysicalOnResumeRef.current && !g20Controller?.state.calibrating)) && !g20ExplicitlyStoppedRef.current,
      });
    }
    if (!prevActive && appActive && !leaving && g20Controller?.state.available
      && !g20Controller.state.reading && g20Controller.state.status === 'stopped'
      && !g20ExplicitlyStoppedRef.current
      && (g20ActiveBeforeSuspendRef.current || restorePhysicalOnResumeRef.current)) {
      g20Controller.start();
    }
    if (appActive && restorePhysicalOnResumeRef.current && !g20ExplicitlyStoppedRef.current && physicalAutoEligible && selectedInputSource !== 'physical') {
      setInputSource('physical');
    }
  }, [appActive, leaving, selectedInputSource, physicalAvailable, physicalAutoEligible, setInputSource, g20Controller]);
  const handleStartG20 = useCallback((cancelControl = false) => {
    g20ExplicitlyStoppedRef.current = false;
    if (cancelControl) handleCancel();
    g20Controller?.start();
  }, [g20Controller, handleCancel]);
  const handleStopG20 = useCallback((cancelControl = false) => {
    g20ExplicitlyStoppedRef.current = true;
    g20ActiveBeforeSuspendRef.current = false;
    restorePhysicalOnResumeRef.current = false;
    if (cancelControl) handleCancel();
    if (selectedSourceRef.current === 'physical') {
      setInputSource('touch');
    }
    g20Controller?.stop();
  }, [g20Controller, handleCancel, setInputSource]);
  const openInputSettings = () => {
    const fromHudSettings = cameraHudActiveRef.current && settingsMenuRef.current;
    returnToSettingsRef.current = fromHudSettings;
    handleCancel();
    setInputSettingsOpen(true);
    if (
      g20Controller?.state.available
      && !g20Controller.state.reading
      && g20Controller.state.status === 'stopped'
      && !g20ExplicitlyStoppedRef.current
    ) {
      g20Controller.start();
    }
    if (cameraHudActiveRef.current) {
      settingsMenuRef.current = true;
      setSettingsSubview('input');
      setSettingsMenuOpen(true);
    }
  };
  const closeInputSettings = () => {
    const reopenHudSettings = cameraHudActiveRef.current && returnToSettingsRef.current;
    returnToSettingsRef.current = false;
    handleCancel();
    setInputSettingsOpen(false);
    setSettingsSubview('tabs');
    if (reopenHudSettings) {
      settingsMenuRef.current = true;
      setSettingsMenuOpen(true);
    }
  };
  const dismissHudSettingsForAction = () => {
    returnToSettingsRef.current = false;
    if (layoutEditingRef.current) {
      layoutEditingRef.current = false;
      if (layoutPreviewDirty.current) persistJoystickLayout(joystickPreferencesRef.current);
    }
    setJoystickSettingsOpen(false);
    setInputSettingsOpen(false);
    setSettingsSubview('tabs');
    closeSettingsMenu();
  };
  const closeAllHudSettings = () => {
    dismissHudSettingsForAction();
    handleCancel();
  };
  const leaveFirmwareSubview = (onLeave: () => void) => {
    if (firmwareUpdateBusy && settingsSubview === 'firmware') {
      if (Platform.OS === 'web') {
        const confirmFn = typeof globalThis !== 'undefined'
          ? (globalThis as { confirm?: (message?: string) => boolean }).confirm
          : undefined;
        if (typeof confirmFn !== 'function' || confirmFn('升级进行中，确认离开？')) {
          onLeave();
        }
        return;
      }
      if (typeof Alert?.alert === 'function') {
        Alert.alert(
          '升级进行中',
          '确认离开当前页面？',
          [
            { text: '继续等待', style: 'cancel' },
            { text: '确定离开', style: 'destructive', onPress: onLeave },
          ],
        );
        return;
      }
    }
    onLeave();
  };
  const recallEnabled = canRecall === true && typeof onRecall === 'function' && appActive && !leaving && !operationInFlight && !visibleConfirmation && !selectingPolicy;
  const handleRecall = useCallback(() => {
    const current = recallRef.current;
    if (current.canRecall !== true || typeof current.onRecall !== 'function' || !current.appActive || current.leaving) return;
    if (inFlightRef.current || confirmationRef.current || policySelectionRef.current !== null || renderGeneration !== operationGeneration.current) return;
    startOperation('recall', current.onRecall);
  }, [startOperation, renderGeneration]);
  const resolvedBatteryPercent = typeof batteryPercent === 'number' && Number.isFinite(batteryPercent) && batteryPercent >= 0 && batteryPercent <= 100
    ? batteryPercent
    : typeof runtimeState?.battery?.percent === 'number' && Number.isFinite(runtimeState.battery.percent) && runtimeState.battery.percent >= 0 && runtimeState.battery.percent <= 100
      ? runtimeState.battery.percent : null;
  const batteryLabel = resolvedBatteryPercent === null ? '电量未知' : `${Math.round(resolvedBatteryPercent)}%`;
  const manualStatus = offlinePreview ? '本地试用' : productionInput ? (controlsEnabled ? '触屏控制已就绪' : '触屏控制未就绪') : __DEV__ && developmentInput
    ? (controlsEnabled ? '本地模拟就绪' : '本地模拟未就绪')
    : previewControlsEnabled ? '本地操作演示' : '手动控制未开放';
  const manualReason = offlinePreview ? '仅本地演示' : controlsEnabled
    ? '松手即停'
    : manualControlBlockedReason || (canUseManualControl ? '控制未就绪' : '未连接设备');
  const browseEntries = [
    { id: 'map', label: '地图', icon: 'map-outline' as const, callback: onOpenMap },
    { id: 'tasks', label: '任务', icon: 'checkbox-outline' as const, callback: onOpenTasks },
    { id: 'routes', label: '路线', icon: 'navigate-outline' as const, callback: onOpenRoutes },
  ];
  const operationGroups: ReadonlyArray<{ title: string; actions: readonly ControlOperation[] }> = [
    { title: '快捷动作', actions: ['stand', 'sit', 'stop'] },
    { title: '动力', actions: ['enableMotor', 'disableMotor'] },
    { title: '控制策略模型', actions: ['switchPolicy'] },
  ];
  const visibleOperationGroups = layout.useColumns && !secondaryActionsExpanded
    ? operationGroups.slice(0, 1)
    : operationGroups;
  const manualPanelWidth = layout.useColumns && (!showPlanning || !auxiliaryExpanded)
    ? layout.mainPanelWidth
    : layout.manualPanelWidth;
  const operationStateFor = (action: ControlOperation, readiness: ControlActionReadiness): ControlOperationState =>
    operationStates?.[action] ?? localOperationStates[action] ?? (readiness.ready
      ? { status: 'idle' as const }
      : { status: 'blocked' as const, detail: readiness.blockedReason });
  const lastAction = lastOperationRef.current;
  const feedbackState = lastAction && lastAction !== 'recall'
    ? operationStates?.[lastAction] ?? localOperationStates[lastAction]
    : Object.values(operationStates ?? {}).find(state => state?.status === 'failed' || state?.status === 'timeout');
  const feedbackFailed = feedbackState?.status === 'failed' || feedbackState?.status === 'timeout';
  const feedbackPending = feedbackState?.status === 'submitted' || feedbackState?.status === 'accepted' || feedbackState?.status === 'executing';
  const feedbackErrorKey = feedbackFailed
    ? `${lastAction ?? ''}:${feedbackState?.status ?? ''}:${feedbackState?.updatedAt ?? ''}:${operationMessage ?? ''}`
    : null;
  useEffect(() => {
    if (hudFeedbackTimerRef.current) {
      clearTimeout(hudFeedbackTimerRef.current);
      hudFeedbackTimerRef.current = null;
    }
    if (!landscapeImmersiveStage || !feedbackErrorKey || operationInFlight) {
      if (!feedbackErrorKey) setHudFeedbackDismissed(false);
      return;
    }
    setHudFeedbackDismissed(false);
    hudFeedbackTimerRef.current = setTimeout(() => {
      hudFeedbackTimerRef.current = null;
      if (mountedRef.current) setHudFeedbackDismissed(true);
    }, 3500);
    return () => {
      if (hudFeedbackTimerRef.current) {
        clearTimeout(hudFeedbackTimerRef.current);
        hudFeedbackTimerRef.current = null;
      }
    };
  }, [landscapeImmersiveStage, feedbackErrorKey, operationInFlight]);
  useEffect(() => {
    if (anyJoystickActive && feedbackFailed && !hudFeedbackDismissed) {
      setHudFeedbackDismissed(true);
    }
  }, [anyJoystickActive, feedbackFailed, hudFeedbackDismissed]);
  const visibleFailedFeedback = feedbackFailed && !(landscapeImmersiveStage && hudFeedbackDismissed);
  const faultFeedback = runtimeState?.faultStatus === 'active' ? runtimeState.faultSummary || '设备故障，请检查设备状态' : null;
  const touchBlockedFeedback = selectedInputSource === 'touch' && productionInput?.touchReady === false
    && !operationInFlight && !inputSettingsOpen && !joystickSettingsOpen ? manualControlBlockedReason : null;
  const operationFeedback = controlSession?.error || faultFeedback || touchBlockedFeedback || (operationInFlight
    ? `正在${operationInFlight === 'recall' ? '召回' : controlOperationLabels[operationInFlight]}`
    : visibleFailedFeedback ? operationMessage || feedbackState?.detail || '结果未确认'
      : feedbackPending ? operationMessage || '等待确认' : null);
  const operationFeedbackIsError = Boolean(controlSession?.error || faultFeedback || visibleFailedFeedback);
  const observedMotorState = runtimeState?.controlLink === 'connected' ? runtimeState.motorState ?? 'unknown' : 'unknown';
  const motorTarget: 'enableMotor' | 'disableMotor' | null = observedMotorState === 'enabled'
    ? 'disableMotor' : observedMotorState === 'disabled' ? 'enableMotor' : null;
  const speed = runtimeState?.speed;
  const formatSpeed = (value: number | null | undefined, unit: string) =>
    typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(2)} ${unit}` : '未知';
  const signalKnown = runtimeState?.signal?.source === 'device' || runtimeState?.signal?.source === 'controller';
  const immersiveSignalLabel = signalKnown && typeof runtimeState?.signal?.qualityPercent === 'number' && Number.isFinite(runtimeState.signal.qualityPercent)
    && runtimeState.signal.qualityPercent >= 0 && runtimeState.signal.qualityPercent <= 100
    ? `${Math.round(runtimeState.signal.qualityPercent)}%`
    : signalKnown && typeof runtimeState?.signal?.rssiDbm === 'number' && Number.isFinite(runtimeState.signal.rssiDbm)
      ? `${Math.round(runtimeState.signal.rssiDbm)} dBm` : '—';
  const immersiveBatteryKnown = resolvedBatteryPercent !== null;
  const immersiveBatteryMetricLabel = '电量';
  const immersiveBatteryLabel = immersiveBatteryKnown ? `${Math.round(resolvedBatteryPercent)}%` : '—';
  const speedSourceLabel = speed?.source === 'device' ? '设备状态' : speed?.source === 'command' ? '最近指令' : '未同步';
  const terrainMode = runtimeState?.terrainMode;
  const terrainModeOptions = getControlTerrainModeOptions(runtimeState);
  const terrainModeCurrent = terrainMode?.current;
  const terrainModeLabel = runtimeState?.recoveryMode?.selected ? '摔倒恢复' : CONTROL_TERRAIN_MODE_OPTIONS.find(option => option.id === terrainModeCurrent)?.label ?? '未同步';
  const terrainModeCatalogReady = terrainMode?.catalogStatus === 'synced';
  const terrainModeBlockedReason = terrainModeCatalogReady
    ? '当前不可切换模式'
    : '暂无可用模式';
  const deviceIdentityLabel = runtimeState?.deviceIdentity === 'verified'
    ? '已验证' : runtimeState?.deviceIdentity === 'bound-unverified'
      ? '待验证' : runtimeState?.deviceIdentity === 'unbound' ? '未绑定' : '未知';
  const faultLabel = runtimeState?.faultStatus === 'clear' ? '无故障' : runtimeState?.faultStatus === 'active' ? '有故障' : '未同步';
  const controlOwnerLabel = ({ 'none': '就绪', 'this-device': '本机操控', 'remote': '远程操控中', 'robot-remote': '遥控器使用中', 'robot-remote-avoid': '遥控避障中', 'unknown': '状态未知' } as const)[runtimeState?.controlOwner ?? 'unknown'];
  const postureLabel = runtimeState?.posture === 'standing' ? '当前站立' : runtimeState?.posture === 'sitting' ? '当前坐下' : null;
  const motorLabel = runtimeState?.motorState === 'enabled' ? '电机已使能' : runtimeState?.motorState === 'disabled' ? '电机已失能' : null;
  const statusItems = [
    { id: 'identity', label: '设备身份', value: deviceIdentityLabel },
    { id: 'connection', label: '连接状态', value: directConnection ? directConnection.fresh ? '已连接' : '需重新检查' : connected ? '已连接' : '未连接' },
    { id: 'posture', label: '当前姿态', value: postureLabel ?? '未同步' },
    { id: 'fault', label: '故障状态', value: faultLabel },
  ];
  const statusSummary = [
    runtimeState?.controlLink === 'connected' ? '控制链路已接通' : runtimeState?.controlLink === 'disconnected' ? '控制链路未接通' : '控制链路未核验',
    controlOwnerLabel,
    postureLabel ?? '姿态未知',
    motorLabel ?? '电机状态未知',
    runtimeState?.currentPolicy?.label ? `运行策略：${runtimeState.currentPolicy.label}` : '运行策略未同步',
  ];
  const renderWorkspacePane = (id: string, paneWidth: number, children: ReactNode) => layout.useColumns ? (
    <ScrollView key={id === 'operations' ? visibleConfirmation ? 'confirm' : selectingPolicy ? 'policy' : 'actions' : id}
      nestedScrollEnabled scrollEnabled={!anyJoystickActive} showsVerticalScrollIndicator={false}
      style={[styles.workspacePane, { width: paneWidth, height: layout.workspaceHeight }]} testID={`control-workspace-${id}`}>
      {children}
    </ScrollView>
  ) : children;

  const immersiveConnectionReady = connected && (!directConnection || runtimeState?.controlLink === 'connected');
  const immersiveConnectionLabel = immersiveConnectionReady ? '已连接' : reconnecting ? '连接中…' : '未连接';
  // Media is a separate observation, never a grant of control authority.
  const hudSurface = glass.surface;
  const hudHeaderSurface = settingsMenuOpen ? controlSettingsColors.glass : glass.surface;
  const hudHeaderInk = settingsMenuOpen ? controlSettingsColors.ink : glass.ink;
  const hudHeaderMuted = settingsMenuOpen ? controlSettingsColors.muted : glass.muted;
  const hudBorder = glass.border;
  const maxImmersiveStick = (effectiveViewportWidth || width) <= 1200
    ? 240
    : Math.max(148, Math.round(immersiveCanvasHeight * 0.175));
  const immersiveJoystickSize = effectiveViewportWidth > 0 && immersiveCanvasHeight > 0
    ? Math.min(maxImmersiveStick, Math.floor(Math.min(effectiveViewportWidth * 0.18, immersiveCanvasHeight * 0.30) / 1.42))
    : 0;
  // Keep both input discs inside the measured area, clear of HUD and actions.
  const immersiveJoystickGap = Math.max(20, effectiveViewportWidth - immersiveJoystickSize * 2 - 48);
  const baseActionDockInset = 64 + 16;
  // Floating feedback must not resize the input surface and cancel its own action.
  const stickBottomInset = Math.max(48, immersiveCanvasHeight * .12);
  const feedbackWidth = Math.min(320, effectiveViewportWidth * 0.34);
  const immersiveRobotName = /^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(robotName.trim())
    ? 'DOSO 机器狗'
    : robotName.replace(/^THUNDER[\s-]+(\d+)$/i, 'THUNDER-$1');
  const compactHeaderActions = (effectiveViewportWidth || width) < 960;
  const hudHeaderHeight = Math.max(44, Math.min(76, immersiveCanvasHeight * .14));
  const mediaStatusTop = Math.max(70, immersiveCanvasHeight * .327);
  const mediaStatusColor = controlHudColors.muted;
  const immersiveTopInset = Math.max(70, immersiveCanvasHeight * .22);
  const hudStickTop = immersiveCanvasHeight > 0 && immersiveCanvasHeight < 420
    ? Math.max(88, Math.round(immersiveCanvasHeight * 0.30))
    : Math.max(120, Math.round(immersiveCanvasHeight * 0.42));
  const hudStickBottom = Math.max(52, Math.round(immersiveCanvasHeight * 0.12));
  const effectiveSafeWidth = Math.max(320, (effectiveViewportWidth || width) - landscapeSafeInsets.left - landscapeSafeInsets.right);
  const effectiveSafeHeight = Math.max(240, (immersiveCanvasHeight || height) - landscapeSafeInsets.top - landscapeSafeInsets.bottom);
  const intentDialogWidth = Math.min(356, Math.max(260, effectiveSafeWidth - 32));
  const hudUseColumns = landscapeImmersiveStage && Boolean(videoProbeHost || videoPresentation && videoPresentation.phase !== 'unconfigured' || recovery || landscapeDocksExpanded !== undefined);
  const configuredWidth = landscapeImmersiveStage ? stickArea.width || Math.max(0, effectiveViewportWidth * .91) : Math.max(0, layout.manualPanelWidth - 24);
  const configuredHeight = landscapeImmersiveStage
    ? stickArea.height || Math.max(0, hudUseColumns ? immersiveCanvasHeight - hudStickTop - hudStickBottom : immersiveCanvasHeight - immersiveTopInset - stickBottomInset)
    : Math.min(240, Math.max(layout.joystickSize, immersiveCanvasHeight - 340));
  const configuredBaseSize = landscapeImmersiveStage ? immersiveJoystickSize : layout.joystickSize;
  // The label follows a 10 dp gap and a 24 dp line that scales with text size.
  const joystickLabelReserve = landscapeImmersiveStage ? 0 : Math.ceil(10 + 24 * (Number.isFinite(fontScale) ? Math.max(1, fontScale) : 1));
  const configuredJoystickLayout = resolveJoystickLayout(joystickPreferences[orientation], { width: configuredWidth, height: Math.max(0, configuredHeight - joystickLabelReserve), baseSize: configuredBaseSize });
  const layoutCanvasDiscs = resolveJoystickLayout(joystickPreferences[orientation], { ...layoutCanvas, baseSize: Math.min(144, layoutCanvas.width * 0.22) });
  const renderControlLease = (unframed = false) => controlSession && selectedInputSource === 'physical' ? <Pressable
    accessibilityRole="button"
    accessibilityLabel={controlSession.leaseActive ? '暂停操控' : '开始操控'}
    accessibilityState={{ disabled: controlSession.busy || (!controlSession.leaseActive && !controlSession.canAcquire) }}
    disabled={joystickSettingsOpen || controlSession.busy || (!controlSession.leaseActive && !controlSession.canAcquire)}
    onPress={() => { if (!layoutEditingRef.current) (controlSession.leaseActive ? controlSession.onRelease : controlSession.onAcquire)(); }}
    testID="control-lease"
    style={({ pressed }) => [unframed ? styles.immersiveToolbarControl : styles.immersiveConnectionPill,
    unframed && compactHeaderActions && styles.immersiveToolbarControlCompact,
    {
      backgroundColor: unframed ? controlSession.leaseActive ? appearance.action : hudHeaderSurface : controlSession.leaseActive ? appearance.action : appearance.surface,
      borderColor: unframed ? hudBorder : 'transparent'
    }, pressed && styles.pressed]}
  ><Ionicons name={controlSession.leaseActive ? 'lock-open-outline' : 'key-outline'} size={unframed ? 24 : 18} color={unframed && !controlSession.leaseActive ? hudHeaderInk : appearance.blueInk} />
    <Text style={[unframed ? styles.immersiveToolbarText : styles.caption, unframed && compactHeaderActions && styles.immersiveToolbarTextCompact, { color: unframed ? controlSession.leaseActive ? appearance.blueInk : hudHeaderInk : appearance.ink }]}>{controlSession.leaseActive ? '暂停操控' : '开始操控'}</Text>
  </Pressable> : null;
  const modeReadiness = getControlOperationReadiness({
    action: 'switchPolicy', readiness: operationReadiness,
    callbacks: operationCallbacks, runtimeState, foreground: appActive, leaving, inFlight: operationInFlight !== null
  });
  const recoveryLabel = runtimeState?.recoveryMode?.selected ? '当前模式'
    : runtimeState?.recoveryMode?.status === 'available' ? '已配置'
      : runtimeState?.recoveryMode?.status === 'unavailable' ? '未就绪' : '未同步';
  const renderImmersiveIntent = () => selectingPolicy ? <>
    <Pressable testID="control-mode-dismiss" accessibilityRole="button" accessibilityLabel="关闭模式菜单"
      onPress={revokeOperationIntent} style={styles.modeMenuDismiss} />
    <ControlPanelMotion testID="control-mode-menu" style={[styles.modeMenu, {
      top: 24 + hudHeaderHeight,
      width: Math.min(348, Math.max(0, effectiveViewportWidth - 32)), backgroundColor: hudSurface, borderColor: hudBorder
    }]}>
      {glass.backdrop()}
      <ScrollView horizontal={!customPolicyCatalog} style={customPolicyCatalog ? { maxHeight: Math.max(160, (immersiveCanvasHeight || height) - 180), maxWidth: 340 } : undefined}
        contentContainerStyle={{ flexDirection: customPolicyCatalog ? 'column' : 'row' }}>
        {terrainPolicies.map(option => <Pressable
          key={option.id} testID={`control-mode-${option.id}`} accessibilityRole="button"
          accessibilityHint={!modeReadiness.ready ? modeReadiness.blockedReason : !option.profileId ? '机器人未提供此模式' : undefined}
          disabled={!modeReadiness.ready || !option.profileId || option.selected}
          accessibilityState={{ disabled: !modeReadiness.ready || !option.profileId || option.selected, selected: option.selected }}
          onPress={() => { if (option.profileId) runOperation('switchPolicy', renderGeneration, option.profileId); }}
          style={[styles.modeMenuOption, { backgroundColor: option.selected ? appearance.action : 'transparent' }]}>
          <Text style={[styles.label, { color: option.selected ? appearance.actionInk : option.profileId ? hudHeaderInk : hudHeaderMuted }]}>{option.label.replace(/模式$/, '')}</Text>
        </Pressable>)}
      </ScrollView>
    </ControlPanelMotion>
  </> : confirmingHighSpeed ? <View pointerEvents="box-none" style={styles.immersiveIntentOverlay} testID="control-high-speed-confirm-overlay">
    <Pressable accessibilityRole="button" accessibilityLabel="关闭高速确认" onPress={() => setConfirmingHighSpeed(false)} style={styles.immersiveIntentBackdrop} />
    <View
      style={[styles.immersiveIntent, { width: intentDialogWidth, maxHeight: Math.max(160, effectiveSafeHeight - 56) }]}
      testID="control-high-speed-confirm-dialog"
    >
      <Text style={styles.immersiveIntentTitle}>切换高速档位</Text>
      <Text style={styles.immersiveIntentSubtitle}>{`最高速度 ${(speedLimit && speedLimit.highVxMax > 0 ? speedLimit.highVxMax : 2.5).toFixed(1)} m/s，请确认场地开阔且急停可用。`}</Text>
      <View style={styles.immersiveIntentActions}>
        <Pressable accessibilityRole="button" onPress={() => setConfirmingHighSpeed(false)} style={({ pressed }) => [styles.immersiveIntentBtn, styles.immersiveIntentCancelBtn, pressed && styles.pressed]}>
          <Text style={styles.immersiveIntentCancelText}>取消</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="确认切换高速档位"
          disabled={speedModePending || hasFatalDecodedJointFault}
          testID="control-high-speed-confirm"
          style={({ pressed }) => [styles.immersiveIntentBtn, styles.immersiveIntentConfirmBtn, pressed && styles.pressed]}
          onPress={() => {
            if (!onChangeSpeedMode || speedModePending || hasFatalDecodedJointFault) return;
            setConfirmingHighSpeed(false);
            setSpeedModePending(true);
            if (speedLimitSyncTimerRef.current) {
              clearTimeout(speedLimitSyncTimerRef.current);
              speedLimitSyncTimerRef.current = null;
            }
            speedLimitIntentEpochRef.current += 1;
            pendingSpeedLimitIntentRef.current = null;
            speedLimitRetryCountRef.current = 0;
            const atomicScale = speedLimit?.serverScaleSupported ? speedLimitRef.current / 100 : undefined;
            void onChangeSpeedMode('high', atomicScale)
              .then(() => { showHudNotice('已切高速档'); })
              .catch(caught => { showHudNotice(caught instanceof Error && caught.message ? caught.message : '切换失败'); })
              .finally(() => { if (mountedRef.current) setSpeedModePending(false); });
          }}
        >
          <Text style={styles.immersiveIntentConfirmText}>确认切换</Text>
        </Pressable>
      </View>
    </View>
  </View> : !visibleConfirmation ? null : <View pointerEvents="box-none" style={styles.immersiveIntentOverlay} testID="control-immersive-confirm-overlay">
    <Pressable accessibilityRole="button" accessibilityLabel="关闭确认弹窗" onPress={revokeOperationIntent} style={styles.immersiveIntentBackdrop} />
    <View
      style={[styles.immersiveIntent, { width: intentDialogWidth, maxHeight: Math.max(160, effectiveSafeHeight - 56) }]}>
      <Text style={styles.immersiveIntentTitle}>确认{controlOperationLabels[visibleConfirmation.action]}{visibleConfirmation.policyId ? `：${policyOptions.find(option => option.id === visibleConfirmation.policyId)?.label ?? ''}` : ''}</Text>
      <Text style={styles.immersiveIntentSubtitle}>{visibleConfirmation.action === 'disableMotor' ? '失能后设备可能失去支撑，请确认已固定。' : visibleConfirmation.action === 'setZero' ? '当前姿态将保存为零点。' : '请确认机器狗周围安全，急停可用。'}</Text>
      <View style={styles.immersiveIntentActions}>
        <Pressable accessibilityRole="button" onPress={revokeOperationIntent} style={({ pressed }) => [styles.immersiveIntentBtn, styles.immersiveIntentCancelBtn, pressed && styles.pressed]}>
          <Text style={styles.immersiveIntentCancelText}>取消</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="确认操作" testID="control-immersive-confirm" style={({ pressed }) => [styles.immersiveIntentBtn, styles.immersiveIntentConfirmBtn, pressed && styles.pressed]}
          onPress={() => runOperation(visibleConfirmation.action, visibleConfirmation.generation, visibleConfirmation.policyId, visibleConfirmation, visibleConfirmation.allowInSettings ? { allowInSettings: true } : undefined)}>
          <Text style={styles.immersiveIntentConfirmText}>确认操作</Text>
        </Pressable>
      </View>
    </View>
  </View>;
  const renderMinimalAction = (action: ControlOperation, label = controlOperationLabels[action]) => {
    const readiness = action !== 'stop' && (visibleConfirmation || selectingPolicy || settingsMenuOpen || postureMenuOpen)
      ? { ready: false, blockedReason: '请先确认或取消当前操作。' }
      : getControlOperationReadiness({ action, readiness: operationReadiness, callbacks: operationCallbacks, runtimeState, foreground: appActive, leaving, inFlight: action === 'stop' ? false : operationInFlight !== null });
    const state = operationStateFor(action, readiness);
    const statusBusy = ['submitted', 'accepted', 'executing'].includes(state.status);
    const isStop = action === 'stop';
    const disabled = isStop ? !readiness.ready : (!readiness.ready || statusBusy);
    const detail = state.detail ?? readiness.blockedReason;
    const icon = action === 'stand' ? 'arrow-up-outline' : action === 'sit' ? 'arrow-down-outline' : action === 'stop' ? 'stop-circle-outline' : action === 'enableMotor' ? 'flash-outline' : action === 'disableMotor' ? 'flash-off-outline' : 'options-outline';
    const iconColor = isStop ? '#FFFFFF' : readiness.ready && !statusBusy ? hudHeaderInk : hudHeaderMuted;
    const selected = runtimeState?.controlLink === 'connected' && ((action === 'stand' && runtimeState.posture === 'standing') || (action === 'sit' && runtimeState.posture === 'sitting'));
    const stopSize = Math.max(32, Math.min(64, width * .045));
    const postureStyle = { width: Math.max(54, viewport.width * .095), minHeight: Math.max(44, immersiveCanvasHeight * .11) };
    return <View key={action} style={styles.immersiveActionItem}>
      <Pressable accessibilityLabel={label} accessibilityRole="button" accessibilityHint={detail} accessibilityState={{ disabled, busy: statusBusy, selected }} accessibilityValue={{ text: controlOperationStatusLabels[state.status] }} disabled={disabled} onPress={() => { if (isStop) setPostureMenuOpen(false); runOperation(action, renderGeneration); }} testID={`control-action-${action}`} style={({ pressed }) => [isStop ? styles.referenceStopTarget : styles.referencePostureButton, !isStop && postureStyle, !isStop && selected && styles.referencePostureSelected, pressed && styles.pressed]}>
        <View pointerEvents="none" testID={`control-action-circle-${action}`} style={isStop ? { backgroundColor: controlHudColors.red, width: stopSize, height: stopSize, borderRadius: stopSize / 2, alignItems: 'center', justifyContent: 'center' } : undefined}>
          {action === 'stand' || action === 'sit' ? <PostureGlyph posture={action} size={Math.max(20, Math.min(34, viewport.width * .026))} color={selected ? hudHeaderInk : iconColor} /> : <Ionicons color={iconColor} name={isStop ? 'stop' : icon} size={isStop ? stopSize * .44 : 23} />}
        </View>
        {!isStop ? <Text style={[styles.referencePostureLabel, { fontSize: Math.max(12, Math.min(22, viewport.width * .018)), lineHeight: Math.max(16, Math.min(28, viewport.width * .023)) }]}>{label}</Text> : null}
      </Pressable>
    </View>;
  };

  const renderMotorToggle = () => {
    const readiness = motorTarget ? getControlOperationReadiness({
      action: motorTarget, readiness: operationReadiness,
      callbacks: operationCallbacks, runtimeState, foreground: appActive, leaving, inFlight: operationInFlight !== null
    })
      : { ready: false, blockedReason: '电机状态未知' };
    const statusBusy = (['enableMotor', 'disableMotor'] as const).some(action => {
      const status = operationStateFor(action, { ready: true }).status;
      return ['submitted', 'accepted', 'executing'].includes(status)
        && observedMotorState !== (action === 'enableMotor' ? 'enabled' : 'disabled');
    });
    const disabled = !motorTarget || !readiness.ready || statusBusy || Boolean(visibleConfirmation || selectingPolicy || settingsMenuOpen);
    const enabled = observedMotorState === 'enabled';
    const known = observedMotorState !== 'unknown';
    const stateLabel = enabled ? '已使能' : known ? '已失能' : '状态未知';
    const foreground = enabled ? appearance.actionInk : known ? hudHeaderInk : hudHeaderMuted;
    // The target belongs to this render/confirmation. ACKs never flip this state.
    return <View style={styles.immersiveActionItem}>
      <Pressable testID="control-motor-toggle" accessibilityRole="switch" aria-checked={known ? enabled : undefined} accessibilityLabel={motorTarget ? controlOperationLabels[motorTarget] : '电机状态未知'}
        accessibilityState={{ checked: known ? enabled : undefined, disabled, busy: statusBusy || operationInFlight === 'enableMotor' || operationInFlight === 'disableMotor' }}
        accessibilityValue={{ text: statusBusy ? '待确认' : stateLabel }} accessibilityHint={readiness.blockedReason}
        disabled={disabled} onPress={() => { if (motorTarget) runOperation(motorTarget, renderGeneration); }}
        style={({ pressed }) => [styles.immersiveActionButton, { opacity: known ? 1 : 0.65 }, pressed && styles.pressed]}>
        <View pointerEvents="none" testID="control-motor-toggle-circle" style={[styles.immersiveActionCircle, { backgroundColor: enabled ? appearance.action : 'transparent' }]}>
          <Ionicons name="power" size={26} color={foreground} />
        </View>
      </Pressable>
    </View>;
  };

  const renderImmersiveTelemetry = () => <View style={styles.referenceTelemetry} testID="control-telemetry">
    <View testID="control-telemetry-signal" accessible accessibilityLabel={(runtimeState?.signal?.source === 'controller' ? 'Wi-Fi ' : '信号 ') + immersiveSignalLabel} style={styles.referenceSignal}>
      <Ionicons name="wifi" size={Math.max(22, Math.min(36, viewport.width * .025))} color={signalKnown ? hudHeaderInk : hudHeaderMuted} />
      {!signalKnown ? <Text style={[styles.referenceUnknown, { color: hudHeaderMuted }]}>—</Text> : null}
      {signalKnown ? <Text style={[styles.referenceSignalText, { color: hudHeaderInk }]}>{immersiveSignalLabel}</Text> : null}
    </View>
    <View style={styles.referenceBattery} testID="control-telemetry-battery" accessible accessibilityLabel={immersiveBatteryMetricLabel + ' ' + immersiveBatteryLabel}>
      <Ionicons name={immersiveBatteryKnown ? 'battery-full-outline' : 'battery-dead-outline'} size={Math.max(24, Math.min(40, effectiveViewportWidth * .027))} color={immersiveBatteryKnown ? controlHudColors.green : hudHeaderMuted} />
      <Text style={[styles.referenceBatteryText, { color: hudHeaderInk, fontSize: Math.max(14, Math.min(28, effectiveViewportWidth * .018)) }]}>{immersiveBatteryLabel}</Text>
    </View>
  </View>;

  const renderImmersiveAuthority = () => {
    const owner = runtimeState?.controlOwner;
    if (owner !== 'robot-remote' && owner !== 'robot-remote-avoid' && owner !== 'remote') return null;
    const chipLabel = owner === 'robot-remote'
      ? '遥控器使用中'
      : owner === 'robot-remote-avoid'
        ? '遥控避障中'
        : '其他设备操控中';
    return <View style={styles.referenceAuthority} testID="control-authority">
      <View style={styles.referenceAuthorityChip}>
        {glass.backdrop()}
        <Ionicons name={owner === 'remote' ? 'laptop-outline' : 'radio-outline'} size={16} color={hudHeaderMuted} />
        <Text style={[styles.referenceAuthorityText, { color: hudHeaderMuted }]}>{chipLabel}</Text>
      </View>
    </View>;
  };

  const renderControlHeader = (onClose = handleBack) => <View testID="control-top-bar" style={[styles.referenceTopBar, { top: Math.max(18, height * .02), height: Math.max(40, Math.min(60, height * .08)) }]}>
    <Pressable testID="control-back" accessibilityRole="button" accessibilityLabel="返回" onPress={onClose} style={styles.referenceBrand}>
      <DosoWordmark width={Math.max(64, Math.min(144, width * (settingsMenuOpen ? .085 : .11)))} color={hudHeaderInk} />
    </Pressable>
    <Pressable testID="control-open-connection" accessibilityRole="button" accessibilityLabel={'设备连接' + immersiveConnectionLabel + '，' + controlOwnerLabel}
      disabled={joystickSettingsOpen || inputSettingsOpen || !(onOpenConnection || onOpenConnectionDiagnostics)} onPress={() => openView(onOpenConnection || onOpenConnectionDiagnostics)}
      style={[styles.referenceIdentity, { minHeight: Math.max(28, Math.min(53, width * .04)), paddingHorizontal: Math.max(15, width * .018) }, settingsMenuOpen && { backgroundColor: controlSettingsColors.glass, borderColor: controlSettingsColors.line }]}>
      {glass.backdrop()}
      <Text numberOfLines={1} testID="control-device-title-text" style={[styles.referenceName, { color: hudHeaderInk, fontSize: Math.max(12, Math.min(27, width * .018)) }]}>{immersiveRobotName}</Text>
      <View style={[styles.immersiveConnectionDot, { width: Math.max(5, width * .007), height: Math.max(5, width * .007), backgroundColor: immersiveConnectionReady ? controlHudColors.green : hudHeaderMuted }]} />
      <Text numberOfLines={1} testID="control-owner" accessibilityLabel={controlOwnerLabel} style={[styles.referenceStatus, { fontSize: Math.max(11, Math.min(25, width * .016)), color: immersiveConnectionReady ? settingsMenuOpen ? controlSettingsColors.green : '#34D399' : hudHeaderMuted }]}>{immersiveConnectionReady ? '已连接' : immersiveConnectionLabel}</Text>
      <Ionicons name="chevron-forward" size={Math.max(14, Math.min(24, width * .015))} color={hudHeaderMuted} />
    </Pressable>
    <View style={styles.referenceRightStatus} testID="control-header-actions">
      {showTelemetry ? renderImmersiveTelemetry() : null}
      <View testID="control-stop-dock">{renderMinimalAction('stop', '软件急停')}</View>
    </View>
  </View>;

  const cameraHud = landscapeImmersiveStage && Boolean(videoProbeHost || videoPresentation && videoPresentation.phase !== 'unconfigured' || recovery || landscapeDocksExpanded !== undefined);
  cameraHudActiveRef.current = cameraHud;
  const recoveryOperator = useRecoveryOperator(
    recovery,
    runtimeState,
    visibleConfirmation || selectingPolicy ? '请先确认或取消当前操作。' : null,
    showHudNotice,
    hasFatalDecodedJointFault,
    () => hasFatalDecodedJointFaultRef.current || activeJointFaultLatchRef.current.snapshot().hasFatal,
  );
  const hudAlertsEnabled = workspaceSettings?.alertsEnabled !== false;
  const faultDismissTrackerRef = useRef(new FaultDismissTracker());
  const prevFaultDismissIdentityRef = useRef<{ baseKey: string; deviceKey: string; wasAliasOrEmpty: boolean }>({
    baseKey: '',
    deviceKey: '',
    wasAliasOrEmpty: true,
  });
  if (
    prevFaultDismissIdentityRef.current.baseKey === faultBaseKey
    && prevFaultDismissIdentityRef.current.deviceKey
    && prevFaultDismissIdentityRef.current.deviceKey !== effectiveFaultDeviceKey
    && prevFaultDismissIdentityRef.current.wasAliasOrEmpty
  ) {
    faultDismissTrackerRef.current.migrateDeviceKey(
      prevFaultDismissIdentityRef.current.deviceKey,
      effectiveFaultDeviceKey,
    );
  }
  prevFaultDismissIdentityRef.current = {
    baseKey: faultBaseKey,
    deviceKey: effectiveFaultDeviceKey,
    wasAliasOrEmpty: faultIdentityIsAliasOrEmpty,
  };
  const aggregatedHudFaults = useMemo(
    () => collectHudFaults({ runtimeState, sessionError: null, recoveryError: recoveryOperator.error }),
    [runtimeState, recoveryOperator.error],
  );
  const derivedRobotCapabilities = useMemo(() => {
    const baseCaps = deriveRobotControlCapabilities({
      connected: connected || runtimeState?.controlLink === 'connected',
      runtimeState: runtimeState
        ? { ...runtimeState, controlLink: runtimeState.controlLink ?? (connected ? 'connected' : 'disconnected') }
        : runtimeState,
      faults: aggregatedHudFaults,
      moving: driveActive || turnActive,
      busy: operationInFlight !== null,
    });
    let clearableMask = 0;
    let nonClearableMask = 0;
    let hasCriticalOrFatalNonClearable = false;
    let hasGenericClearable = false;
    for (const item of aggregatedHudFaults) {
      const mask = item.componentMask ?? 0;
      if (item.clearable) {
        if (mask > 0) clearableMask |= mask;
        else hasGenericClearable = true;
      } else {
        if (mask > 0) nonClearableMask |= mask;
        if (item.level === 'fatal' || item.level === 'critical') {
          hasCriticalOrFatalNonClearable = true;
        }
      }
    }
    const safeClearMask = clearableMask & ~nonClearableMask;
    const clearableJointIds = safeClearMask > 0
      ? extractComponentIndices(safeClearMask)
      : undefined;
    // Never degrade a blocked per-joint clear, a critical/fatal non-clearable fault, an unencodable
    // joint fault (any severity), or a latched non-clearable/fatal joint fault into Clear-All.
    const hasActiveUnencodableJointFault = Boolean(runtimeState?.joints?.some(j =>
      j.source === 'device'
      && parseEncodableJointIndex(j.id) === null
      && (j.online === false || j.fault === 'active' || (j.errors?.some(c => Number.isInteger(c) && c > 0) ?? false)),
    ));
    const hasActiveHardwareJointFault = Boolean(runtimeState?.joints?.some(j =>
      j.source === 'device'
      && (j.fault === 'active' || (j.errors?.some(c => Number.isInteger(c) && c > 0) ?? false)),
    ));
    const fatalActive = baseCaps.hasFatalFault || hasFatalDecodedJointFault;
    const allowGenericClearAll = clearableMask === 0
      && hasGenericClearable
      && !hasCriticalOrFatalNonClearable
      && !fatalActive
      && !hasLatchedNonClearableJointFault
      && !hasActiveUnencodableJointFault
      && !hasActiveHardwareJointFault;
    const clearableStillExists = safeClearMask > 0 || allowGenericClearAll;
    const baseCapsForSelfClear = operationInFlight === 'clearMotorFault'
      ? deriveRobotControlCapabilities({
        connected: connected || runtimeState?.controlLink === 'connected',
        runtimeState: runtimeState
          ? { ...runtimeState, controlLink: runtimeState.controlLink ?? (connected ? 'connected' : 'disconnected') }
          : runtimeState,
        faults: aggregatedHudFaults,
        moving: driveActive || turnActive,
        busy: false,
      })
      : baseCaps;
    const clearFaultEligibleForSelf = baseCapsForSelfClear.clearFaultAllowed && clearableStillExists;
    return {
      caps: {
        ...baseCaps,
        hasFatalFault: fatalActive,
        controlAllowed: baseCaps.controlAllowed && !fatalActive,
        controlBlockedReason: baseCaps.controlBlockedReason ?? (fatalActive ? '存在致命故障' : null),
        modeSwitchAllowed: baseCaps.modeSwitchAllowed && !fatalActive,
        modeSwitchBlockedReason: baseCaps.modeSwitchBlockedReason ?? (fatalActive ? '存在致命故障' : null),
        clearFaultAllowed: baseCaps.clearFaultAllowed && clearableStillExists,
      },
      clearFaultEligibleForSelf,
      clearableJointIds,
    };
  }, [connected, runtimeState, aggregatedHudFaults, driveActive, turnActive, operationInFlight, hasFatalDecodedJointFault, hasLatchedNonClearableJointFault]);
  const clearFaultTargetSignature = useMemo(() => {
    const jointsKey = derivedRobotCapabilities.clearableJointIds
      ? derivedRobotCapabilities.clearableJointIds.join(',')
      : (derivedRobotCapabilities.clearFaultEligibleForSelf ? 'ALL' : 'NONE');
    const faultsKey = aggregatedHudFaults
      .map(item => `${item.id}:${item.componentMask ?? 0}:${item.level}:${item.clearable ? 1 : 0}`)
      .join('|');
    return `${faultBaseKey}::${effectiveFaultDeviceKey}::${jointsKey}::${faultsKey}`;
  }, [faultBaseKey, effectiveFaultDeviceKey, derivedRobotCapabilities, aggregatedHudFaults]);
  aggregatedHudFaultsRef.current = aggregatedHudFaults;
  derivedRobotCapabilitiesRef.current = derivedRobotCapabilities.caps;
  clearFaultEligibleForSelfRef.current = derivedRobotCapabilities.clearFaultEligibleForSelf;
  clearableFaultJointIdsRef.current = derivedRobotCapabilities.clearableJointIds;
  clearFaultTargetSignatureRef.current = clearFaultTargetSignature;
  if (derivedRobotCapabilities.caps.hasFatalFault) {
    physicalBlockedReasonRef.current = '存在致命故障';
  }
  const voiceChatHost = workspaceSettings?.connection?.host ?? videoProbeHost ?? null;
  const voiceChatConnected = immersiveConnectionReady
    || Boolean(workspaceSettings?.connection?.readonlyConnected)
    || Boolean(directConnection?.fresh);
  const openInlineConnection = workspaceSettings?.connection
    ? () => {
      setStatusCardOpen(false);
      setFaultPanelOpen(false);
      setSpeedLimitExpanded(false);
      setBodyHeightPanelOpen(false);
      closeAllHudSettings();
      settingsMenuRef.current = true;
      setSettingsSubview('tabs');
      setSettingsCategory('连接与设备');
      setHotspotScanPulse(count => count + 1);
      setSettingsMenuOpen(true);
    }
    : (onOpenConnection || onOpenConnectionDiagnostics ? () => openView(onOpenConnection || onOpenConnectionDiagnostics) : undefined);
  const voiceChat = useRobotVoiceChat({
    appActive: appActive && !leaving,
    connected: voiceChatConnected,
    endpoint: voiceEndpoint,
    host: voiceChatHost,
    deviceSessionKey: `${faultBaseKey}|${effectiveFaultDeviceKey}`,
    viewerToken: voiceViewerToken,
    allowLocalHttp: allowLocalVoiceHttp ?? true,
    volumePercent: soundVolumePercent,
    voiceReplyEnabled: voiceBroadcastEnabled,
    onToggleVoiceReply: () => setVoiceBroadcastEnabled(prev => {
      const next = !prev;
      updateControlPrefs({ voiceBroadcastEnabled: next });
      return next;
    }),
    onOpenConnection: openInlineConnection,
  });
  voiceChatOpenRef.current = voiceChat.open;
  voiceChatEstopRef.current = voiceChat.onEstopVoice;
  useEffect(() => {
    if (!dismissWorkspaceOverlayRef) return;
    dismissWorkspaceOverlayRef.current = () => {
      if (confirmingHighSpeed) setConfirmingHighSpeed(false);
      else if (visibleConfirmation) cancelPendingOperations();
      else if (mediaGalleryOpen) setMediaGalleryOpen(false);
      else if (lingtuControl.pickingMap) lingtuControl.setPickingMap(false);
      else if (statusCardOpen) setStatusCardOpen(false);
      else if (lingtuControl.panelOpen) lingtuControl.setPanelOpen(false);
      else if (voiceChat.open) voiceChat.setOpen(false);
      else if (bodyHeightPanelOpen) setBodyHeightPanelOpen(false);
      else if (faultPanelOpen) setFaultPanelOpen(false);
      else if (jointParamsOpen) setJointParamsOpen(false);
      else if (jointTempOpen) setJointTempOpen(false);
      else if (speedLimitExpanded) setSpeedLimitExpanded(false);
      else if (leftCategory !== 'policy') setLeftCategory('policy');
      else if (joystickSettingsOpen) closeJoystickSettings();
      else if (inputSettingsOpen) closeInputSettings();
      else if (settingsMenuRef.current && settingsSubview !== 'tabs') leaveFirmwareSubview(() => {
        setFirmwareWizardStep('firmware');
        setSettingsSubview('tabs');
      });
      else if (recoveryOperator.confirming) recoveryOperator.dismiss();
      else if (settingsMenuRef.current || postureMenuOpen || selectingPolicy) handleCancel();
      else return false;
      return true;
    };
    return () => { dismissWorkspaceOverlayRef.current = null; };
  });
  const terrainSwitchBlock = controlTerrainSwitchBlock(runtimeState);
  const customMotionBlock = controlTerrainMotionBlock(runtimeState);
  const syncedCatalog = runtimeState?.policyCatalogStatus === 'synced';
  const showBodyHeightCapsule = !syncedCatalog || bodyHeight == null || Boolean(bodyHeight.available || bodyHeight.active);
  const hudPolicies = !syncedCatalog
    ? []
    : customPolicyCatalog
      ? activeStancePolicyOptions.map(option => {
        const disabled = !modeReadiness.ready || customMotionBlock !== null;
        return {
          id: option.id,
          label: option.label.replace(/模式$/, ''),
          disabled,
          selected: !bodyHeight?.active && runtimeState?.currentPolicy?.id === option.id,
          hint: disabled ? (!modeReadiness.ready ? modeReadiness.blockedReason : customMotionBlock ?? undefined) : undefined,
        };
      })
      : activeStanceTerrainPolicies
        .filter(option => {
          const available = terrainModeOptions.some(candidate => candidate.id === option.id);
          return Boolean(option.profileId) && available && terrainModeCatalogReady;
        })
        .map(option => {
          const blocked = terrainSwitchBlock !== null || !modeReadiness.ready;
          const shortLabel = option.id === 'flat' ? '平地' : option.label.replace(/模式$/, '');
          return {
            id: option.id,
            label: shortLabel,
            disabled: blocked,
            selected: !bodyHeight?.active && terrainModeCurrent === option.id,
            hint: blocked ? terrainSwitchBlock ?? modeReadiness.blockedReason ?? terrainModeBlockedReason : undefined,
          };
        });
  physicalPolicyContextRef.current = {
    bodyHeightActive: Boolean(bodyHeight?.active),
    blockedReason: customPolicyCatalog
      ? (customMotionBlock ?? (!modeReadiness.ready ? (modeReadiness.blockedReason ?? '当前不可切换') : null))
      : (terrainSwitchBlock ?? (!modeReadiness.ready ? (modeReadiness.blockedReason ?? terrainModeBlockedReason) : null)),
    candidates: customPolicyCatalog
      ? activeStancePolicyOptions.map(option => ({
        id: option.id,
        label: option.label,
        selected: !bodyHeight?.active && runtimeState?.currentPolicy?.id === option.id,
        disabled: !modeReadiness.ready || customMotionBlock !== null,
        hint: !modeReadiness.ready ? modeReadiness.blockedReason : customMotionBlock ?? undefined,
      }))
      : activeStanceTerrainPolicies
        .filter(option => {
          const available = terrainModeOptions.some(candidate => candidate.id === option.id);
          return Boolean(option.profileId) && available && terrainModeCatalogReady;
        })
        .map(option => {
          const blocked = terrainSwitchBlock !== null || !modeReadiness.ready;
          return {
            id: option.profileId!,
            label: option.label,
            selected: !bodyHeight?.active && terrainModeCurrent === option.id,
            disabled: blocked,
            hint: blocked ? (terrainSwitchBlock ?? modeReadiness.blockedReason ?? terrainModeBlockedReason) : undefined,
          };
        }),
  };
  const handleSelectHudPolicy = (id: string) => {
    setBodyHeightPanelOpen(false);
    if (customPolicyCatalog) {
      if (customMotionBlock || !modeReadiness.ready || (!bodyHeight?.active && runtimeState?.currentPolicy?.id === id)) return;
      runOperation('switchPolicy', renderGeneration, id, undefined, { skipConfirm: true });
      return;
    }
    if ((!bodyHeight?.active && id === terrainModeCurrent) || terrainSwitchBlock) return;
    const profileId = activeStanceTerrainPolicies.find(mode => mode.id === id)?.profileId;
    if (profileId) runOperation('switchPolicy', renderGeneration, profileId, undefined, { skipConfirm: true });
  };
  const handleSelectStance = (nextStance: ControlStanceId) => {
    if (nextStance === activeStance || terrainSwitchBlock || !modeReadiness.ready) return;
    setBodyHeightPanelOpen(false);
    const targetProfileId = resolveStanceSwitchTarget(runtimeState, nextStance, terrainModeCurrent);
    if (targetProfileId) {
      runOperation('switchPolicy', renderGeneration, targetProfileId, undefined, { skipConfirm: true });
      animateHudFold();
      setHudStanceExpanded(false);
      setHudModesExpanded(true);
    }
  };
  const hudMotorReadiness = motorTarget
    ? getControlOperationReadiness({
      action: motorTarget,
      readiness: operationReadiness,
      callbacks: operationCallbacks,
      runtimeState,
      foreground: appActive,
      leaving,
      inFlight: operationInFlight !== null,
    })
    : { ready: false, blockedReason: '电机状态未知' };
  const hudMotorBusy = (['enableMotor', 'disableMotor'] as const).some(action => {
    const status = operationStateFor(action, { ready: true }).status;
    return ['submitted', 'accepted', 'executing'].includes(status)
      && observedMotorState !== (action === 'enableMotor' ? 'enabled' : 'disabled');
  });
  const hudMotorDisabled = !motorTarget || !hudMotorReadiness.ready || hudMotorBusy || Boolean(visibleConfirmation || selectingPolicy || settingsMenuOpen);
  const maintenanceReadiness = (action: 'setZero' | 'clearMotorFault' | 'playGesture') => {
    if (visibleConfirmation || selectingPolicy) {
      return { ready: false, blockedReason: '请先确认或取消当前操作。' };
    }
    if (action === 'clearMotorFault' && !derivedRobotCapabilities.caps.clearFaultAllowed) {
      return { ready: false, blockedReason: aggregatedHudFaults.length > 0 ? '存在不可清除故障' : '当前无故障' };
    }
    if (action === 'playGesture' && derivedRobotCapabilities.caps.hasFatalFault) {
      return { ready: false, blockedReason: '存在致命故障' };
    }
    return getControlOperationReadiness({ action, readiness: operationReadiness, callbacks: operationCallbacks, runtimeState, foreground: appActive, leaving, inFlight: operationInFlight !== null });
  };
  const gestureReadiness = maintenanceReadiness('playGesture');
  const projectedGestureSelection = useMemo(
    () => projectHudGestures(displayedGestures, gestureCategory, selectedGestureName),
    [displayedGestures, gestureCategory, selectedGestureName],
  );
  const resolvedSelectedGestureName = projectedGestureSelection.selectedItem?.name ?? null;
  const selectedGestureSynced = Boolean(
    gestureLinkReady
    && gestureCatalogSynced
    && resolvedSelectedGestureName
    && syncedGestureNames.has(resolvedSelectedGestureName),
  );
  const effectiveGestureReady = Boolean(
    gestureLinkReady
    && runtimeState?.controlLink === 'connected'
    && runtimeState.posture === 'standing'
    && runtimeState.motorState === 'enabled'
    && selectedGestureSynced
    && gestureReadiness.ready,
  );
  const effectiveGestureHint = runtimeState?.controlLink !== 'connected'
    ? '未连接'
    : !gestureCatalogSynced
      ? '动作服务未启用'
      : resolvedSelectedGestureName && !syncedGestureNames.has(resolvedSelectedGestureName)
        ? '未收录该动作'
        : gestureReadiness.blockedReason;
  const handleLeftCategoryChange = (next: HudLeftCategory) => {
    setLeftCategory(next);
    if (next !== 'policy') {
      setStatusCardOpen(false);
      setSpeedLimitExpanded(false);
      setJointParamsOpen(false);
      setJointTempOpen(false);
      setFaultPanelOpen(false);
      setBodyHeightPanelOpen(false);
      voiceChat.setOpen(false);
      lingtuControl.setPanelOpen(false);
    }
    if (next === 'action' && gestureLinkReady && robotGestures.length === 0 && !gestureListUnimplemented) {
      refreshGestureCatalog();
    }
  };
  const bodyHeightRemoteBlocked = runtimeState?.controlOwner === 'robot-remote' || runtimeState?.controlOwner === 'robot-remote-avoid' || runtimeState?.controlOwner === 'remote';
  const bodyHeightLeased = Boolean(anyJoystickActive);
  const bodyHeightMoving = customMotionBlock !== null;
  const bodyHeightStanding = runtimeState?.posture === 'standing' || runtimeState?.fsmState === 'walking';
  const bodyHeightFatalBlocked = derivedRobotCapabilities.caps.hasFatalFault || runtimeState?.faultStatus === 'active';
  const canAutoEnterBodyHeight = Boolean(
    immersiveConnectionReady
    && bodyHeight?.available
    && !bodyHeight?.active
    && !bodyHeightFatalBlocked
    && !bodyHeightRemoteBlocked
    && !bodyHeightLeased
    && !bodyHeightMoving
    && onSetBodyHeightMode,
  );
  const handleSetBodyHeightMode = (enabled: boolean) => {
    if (!onSetBodyHeightMode || bodyHeightBusyRef.current || !appActive || leaving) return;
    if (derivedRobotCapabilitiesRef.current?.hasFatalFault || operationContextRef.current.runtimeState?.faultStatus === 'active') {
      showHudNotice(derivedRobotCapabilitiesRef.current?.hasFatalFault ? '存在致命故障' : '存在本体故障');
      return;
    }
    triggerControlHaptic('confirm');
    // Production action serializes zero/release + profile switch natively; an independent interrupt here would race it.
    if (__DEV__) developmentInputRef.current?.onInterrupt();
    resetControls();
    bodyHeightBusyRef.current = true;
    setBodyHeightBusy(true);
    setBodyHeightError(null);
    setBodyHeightDraftM(null);
    void onSetBodyHeightMode(enabled)
      .then(() => {
        if (!mountedRef.current) return;
        showHudNotice(enabled ? '已进入升降模式' : '已退出升降模式');
      })
      .catch(caught => {
        if (!mountedRef.current) return;
        const msg = caught instanceof Error && caught.message ? caught.message : '模式切换失败';
        setBodyHeightError(msg);
        showHudNotice(msg);
      })
      .finally(() => {
        bodyHeightBusyRef.current = false;
        if (mountedRef.current) setBodyHeightBusy(false);
      });
  };
  const canAutoExitBodyHeight = Boolean(
    immersiveConnectionReady
    && bodyHeight?.active
    && !bodyHeightFatalBlocked
    && !bodyHeightRemoteBlocked
    && !bodyHeightLeased
    && !bodyHeightMoving
    && onSetBodyHeightMode,
  );
  const toggleBodyHeightPanel = () => {
    const next = !bodyHeightPanelOpen;
    if (next) {
      setStatusCardOpen(false);
      setLeftCategory('policy');
      setSpeedLimitExpanded(false);
      setJointParamsOpen(false);
      setJointTempOpen(false);
      setFaultPanelOpen(false);
      voiceChat.setOpen(false);
      lingtuControl.setPanelOpen(false);
      setBodyHeightError(null);
      setBodyHeightPanelOpen(true);
      if (canAutoEnterBodyHeight) {
        handleSetBodyHeightMode(true);
      } else if (immersiveConnectionReady) {
        if (derivedRobotCapabilities.caps.hasFatalFault) showHudNotice('存在致命故障');
        else if (runtimeState?.faultStatus === 'active') showHudNotice('存在本体故障');
        else if (runtimeState?.controlOwner === 'robot-remote-avoid') showHudNotice('遥控避障中');
        else if (runtimeState?.controlOwner === 'robot-remote') showHudNotice('遥控器使用中');
        else if (runtimeState?.controlOwner === 'remote') showHudNotice('其他设备操控中');
        else if (!bodyHeight?.active && !bodyHeight?.available) showHudNotice('升降模式未就绪');
        void onRefreshBodyHeight?.().catch(() => undefined);
      }
    } else {
      setBodyHeightPanelOpen(false);
      setBodyHeightDraftM(null);
      setBodyHeightError(null);
      if (canAutoExitBodyHeight) {
        handleSetBodyHeightMode(false);
      }
    }
  };
  const handleCommitBodyHeight = (heightM: number) => {
    if (!onSetBodyHeight || bodyHeightBusyRef.current || !appActive || leaving) return;
    if (derivedRobotCapabilitiesRef.current?.hasFatalFault || operationContextRef.current.runtimeState?.faultStatus === 'active') {
      showHudNotice(derivedRobotCapabilitiesRef.current?.hasFatalFault ? '存在致命故障' : '存在本体故障');
      return;
    }
    triggerControlHaptic('step');
    if (__DEV__) developmentInputRef.current?.onInterrupt();
    resetControls();
    const clamped = clampBodyHeightM(heightM, bodyHeight);
    setBodyHeightDraftM(clamped);
    setBodyHeightError(null);
    bodyHeightBusyRef.current = true;
    setBodyHeightBusy(true);
    void onSetBodyHeight(clamped)
      .then(() => {
        if (mountedRef.current) setBodyHeightDraftM(null);
      })
      .catch(caught => {
        if (!mountedRef.current) return;
        setBodyHeightDraftM(null);
        const msg = caught instanceof Error && caught.message ? caught.message : '高度调节失败';
        setBodyHeightError(msg);
        showHudNotice(msg);
      })
      .finally(() => {
        bodyHeightBusyRef.current = false;
        if (mountedRef.current) setBodyHeightBusy(false);
      });
  };
  const zeroReadiness = maintenanceReadiness('setZero');
  const clearFaultReadiness = maintenanceReadiness('clearMotorFault');
  useEffect(() => () => {
    if (clearFaultConfirmTimerRef.current) {
      clearTimeout(clearFaultConfirmTimerRef.current);
      clearFaultConfirmTimerRef.current = null;
    }
  }, []);
  const handleFaultPanelClear = () => {
    if (!clearFaultReadiness.ready) return;
    if (!clearFaultConfirming) {
      const candidateJointIds = derivedRobotCapabilities.clearableJointIds
        ? [...derivedRobotCapabilities.clearableJointIds]
        : undefined;
      const frozenLiveJointSignature = candidateJointIds !== undefined
        ? computeLiveTargetedJointSignature(runtimeState?.joints, candidateJointIds)
        : null;
      if (candidateJointIds !== undefined) {
        if (frozenLiveJointSignature === null) return;
        const liveMotor = getLiveMotorTelemetryStateRef.current?.();
        if (liveMotor && liveMotor.eventSeq > 0) {
          const currentLiveSig = computeLiveTargetedJointSignature(liveMotor.joints, candidateJointIds);
          if (currentLiveSig !== frozenLiveJointSignature) return;
        }
      }
      if (clearFaultConfirmTimerRef.current) clearTimeout(clearFaultConfirmTimerRef.current);
      clearFaultConfirmSnapshotRef.current = {
        signature: clearFaultTargetSignature,
        jointIds: candidateJointIds,
        liveJointSignature: frozenLiveJointSignature,
      };
      setClearFaultConfirming(true);
      clearFaultConfirmTimerRef.current = setTimeout(() => {
        clearFaultConfirmTimerRef.current = null;
        clearFaultConfirmSnapshotRef.current = null;
        if (mountedRef.current) setClearFaultConfirming(false);
      }, 3500);
      return;
    }
    const frozen = clearFaultConfirmSnapshotRef.current;
    if (!frozen || frozen.signature !== clearFaultTargetSignature) {
      resetClearFaultConfirm();
      return;
    }
    if (frozen.jointIds !== undefined) {
      if (frozen.liveJointSignature === null) {
        resetClearFaultConfirm();
        return;
      }
      const renderedSig = computeLiveTargetedJointSignature(runtimeState?.joints, frozen.jointIds);
      if (renderedSig !== frozen.liveJointSignature) {
        resetClearFaultConfirm();
        return;
      }
      const liveMotor = getLiveMotorTelemetryStateRef.current?.();
      if (liveMotor && liveMotor.eventSeq > 0) {
        const currentLiveSig = computeLiveTargetedJointSignature(liveMotor.joints, frozen.jointIds);
        if (currentLiveSig !== frozen.liveJointSignature) {
          resetClearFaultConfirm();
          return;
        }
      }
    }
    resetClearFaultConfirm();
    runOperation('clearMotorFault', renderGeneration, undefined, undefined, {
      allowInSettings: settingsMenuRef.current,
      clearFaultJointIds: frozen.jointIds,
      clearFaultSignature: frozen.signature,
      clearFaultLiveJointSignature: frozen.liveJointSignature,
    });
  };
  const sitReadiness = visibleConfirmation || selectingPolicy
    ? { ready: false, blockedReason: '请先确认或取消当前操作。' }
    : getControlOperationReadiness({ action: 'sit', readiness: operationReadiness, callbacks: operationCallbacks, runtimeState, foreground: appActive, leaving, inFlight: operationInFlight !== null });
  const disableMotorReadiness = visibleConfirmation || selectingPolicy
    ? { ready: false, blockedReason: '请先确认或取消当前操作。' }
    : getControlOperationReadiness({ action: 'disableMotor', readiness: operationReadiness, callbacks: operationCallbacks, runtimeState, foreground: appActive, leaving, inFlight: operationInFlight !== null });
  const runFromSettings = (
    action: 'setZero' | 'clearMotorFault' | 'playGesture' | 'switchPolicy' | 'sit' | 'disableMotor',
    argument?: string,
    options?: { keepSettingsOpen?: boolean; skipConfirm?: boolean },
  ) => {
    if (!options?.keepSettingsOpen) closeSettingsMenu();
    runOperation(action, renderGeneration, argument, undefined, {
      allowInSettings: options?.keepSettingsOpen,
      skipConfirm: options?.skipConfirm,
    });
  };
  const landscapePostures = (['stand', 'sit', ...(recovery ? ['recover' as const] : [])] as const).map(id => {
    const label = id === 'stand' ? '站立' : id === 'sit' ? '坐下' : '摔倒恢复';
    const action = id === 'stand' ? 'stand' as const : id === 'sit' ? 'sit' as const : null;
    if (id === 'recover') {
      const followUp = !hasFatalDecodedJointFault && recoveryOperator.view.actions.exit.enabled
        ? 'exit' as const
        : (recoveryOperator.view.actions.cancel.enabled || recoveryOperator.starting)
          ? 'cancel' as const
          : null;
      if (followUp) return {
        id,
        label: recoveryOperator.view.actions[followUp].label,
        disabled: followUp === 'cancel' ? recoveryOperator.cancelPending : recoveryOperator.pending,
        selected: false,
        hint: recoveryOperator.view.phaseLabel,
        onPress: () => recoveryOperator.followUp(followUp),
      };
      return {
        id,
        label: recoveryOperator.confirming ? '确认恢复' : recoveryOperator.view.actions.begin.label,
        disabled: !recoveryOperator.beginEnabled,
        selected: false,
        hint: recoveryOperator.confirming
          ? '再点确认开始恢复'
          : (recoveryOperator.displayReason ?? recoveryOperator.view.actions.begin.reason ?? undefined),
        onPress: recoveryOperator.requestBegin,
      };
    }
    if (!action) {
      return { id, label, disabled: true, selected: false, hint: '未就绪', onPress: () => { } };
    }
    const readiness = visibleConfirmation || selectingPolicy
      ? { ready: false, blockedReason: '请先确认或取消当前操作。' }
      : getControlOperationReadiness({ action, readiness: operationReadiness, callbacks: operationCallbacks, runtimeState, foreground: appActive, leaving, inFlight: operationInFlight !== null });
    const state = operationStateFor(action, readiness);
    const statusBusy = ['submitted', 'accepted', 'executing'].includes(state.status);
    return {
      id, label,
      disabled: !readiness.ready || statusBusy,
      selected: id === 'stand' ? runtimeState?.posture === 'standing' : runtimeState?.posture === 'sitting',
      hint: state.detail ?? readiness.blockedReason,
      onPress: () => runOperation(action, renderGeneration),
    };
  });
  const stopReadiness = getControlOperationReadiness({ action: 'stop', readiness: operationReadiness, callbacks: operationCallbacks, runtimeState, foreground: appActive, leaving, inFlight: false });
  const stopState = operationStateFor('stop', stopReadiness);
  const voiceStopActive = Boolean(
    voiceChat.activeMove?.active
    || voiceChat.listening
    || voiceChat.phase === 'speaking'
    || voiceChat.busy
    || (voiceChat.isXiaosuanMode && voiceChat.capabilitiesSupported && voiceChat.capabilities.modules.voice_walk),
  );
  // Keep E-Stop live whenever robot control is connected or voice/LingTu motion is active,
  // and never lock out repeat E-Stop taps even while a previous stop RPC is still pending or unconfirmed.
  const lingtuStopActive = Boolean(
    lingtuControl.origin
    || lingtuControl.available
    || lingtuControl.state !== null
    || lingtuAutonomousSticky
    || lingtuControl.estopUnconfirmed,
  );
  const hudStopDisabled = !stopReadiness.ready && !voiceStopActive && !lingtuStopActive;
  const handleEmergencyStop = () => {
    dismissHudSettingsForAction();
    recoveryOperator.dismiss();
    recoveryOperator.clearError();
    setStatusCardOpen(false);
    voiceChat.setOpen(false);
    lingtuControl.setPanelOpen(false);
    setFaultPanelOpen(false);
    setSpeedLimitExpanded(false);
    setBodyHeightPanelOpen(false);
    setConfirmingHighSpeed(false);
    setLeftCategory('policy');
    if (stopReadiness.ready) {
      runOperation('stop', renderGeneration);
    } else {
      triggerControlHaptic('estop');
      voiceChatEstopRef.current?.();
      const lingtuRes = lingtuEstopRef.current?.();
      resetControls();
      interruptInput();
      if (lingtuStopActive) {
        if (lingtuRes && typeof (lingtuRes as Promise<unknown>).then === 'function') {
          void (lingtuRes as Promise<LingtuEstopOutcome>)
            .then(outcome => {
              if (!mountedRef.current) return;
              showHudNotice(outcome === 'confirmed' ? '已急停' : '停止未确认');
            })
            .catch(() => {
              if (mountedRef.current) showHudNotice('停止未确认');
            });
        } else {
          showHudNotice('停止未确认');
        }
      } else if (voiceStopActive) {
        showHudNotice('已停止语音');
      }
    }
  };
  const toggleDualCamera = () => {
    const next = !dualCameraEnabled;
    depthAutoEnabledDualRef.current = false;
    setDualCameraEnabled(next);
    if (!next && depthModeActive) setDepthModeActive(false);
    updateControlPrefs({ dualCameraEnabled: next });
  };
  const swapCamera = () => setPrimaryCamera(prev => prev === 'front' ? 'rear' : 'front');
  const toggleHeadlight = () => {
    const next: HudHeadlightMode = headlightMode === 'off' ? 'front' : headlightMode === 'front' ? 'both' : 'off';
    setHeadlightMode(next);
    showHudNotice(next === 'off' ? '补光灯已关闭' : next === 'front' ? '前补光灯已开启' : '前后补光灯已开启');
  };
  const toggleForwardDirection = () => {
    handleCancel();
    const next: HudForwardDirection = forwardDirection === 'front' ? 'rear' : 'front';
    setForwardDirection(next);
    updateControlPrefs({ forwardDirection: next });
    const label = next === 'rear' ? '已切换为后向操控' : '已恢复前向操控';
    showHudNotice(label);
    playControlFeedbackCue(label, soundVolumePercent, voiceBroadcastEnabled, {
      speak: speakNativeVoiceText,
      tone: playNativeFeedbackTone,
    });
  };
  const toggleMicrophone = () => {
    if (micSessionRef.current) {
      micSeqRef.current += 1;
      micSessionRef.current.stop();
      micSessionRef.current = null;
      setMicrophoneActive(false);
      setMicrophoneError(null);
      return;
    }
    const seq = ++micSeqRef.current;
    setMicrophoneError(null);
    void startLocalMicrophoneCapture()
      .then(session => {
        if (!mountedRef.current || !operationContextRef.current.appActive || seq !== micSeqRef.current) {
          session.stop();
          return;
        }
        micSessionRef.current?.stop();
        micSessionRef.current = session;
        setMicrophoneActive(true);
      })
      .catch(caught => {
        if (mountedRef.current && seq === micSeqRef.current) {
          setMicrophoneActive(false);
          setMicrophoneError(caught instanceof Error && caught.message ? caught.message : '麦克风不可用');
        }
      });
  };
  const renderLayoutEditor = (embedded: boolean) => (
    <View style={[styles.layoutEditor, isLandscape && styles.layoutEditorWide]}>
      <View style={[styles.layoutCanvasStage, !isLandscape && styles.layoutCanvasStagePortrait]}>
        {isLandscape ? (
          <View style={styles.layoutStageMeta}>
            <Text style={styles.layoutStageCaption}>横屏 16:9</Text>
          </View>
        ) : null}
        <View
          style={[
            styles.layoutCanvas,
            isLandscape ? styles.layoutCanvasLandscape : styles.layoutCanvasPortrait,
          ]}
          testID="joystick-layout-canvas"
          onLayout={event => {
            const { width: cw, height: ch } = event.nativeEvent.layout;
            if (Number.isFinite(cw) && Number.isFinite(ch)) setLayoutCanvas({ width: Math.max(0, cw), height: Math.max(0, ch) });
          }}
        >
          <View pointerEvents="none" style={styles.layoutSafeZoneGuide} />
          <View pointerEvents="none" style={styles.layoutCrosshairH} />
          <View pointerEvents="none" style={styles.layoutCrosshairV} />
          {(['left', 'right'] as const).map(side => {
            const disc = layoutCanvasDiscs[side];
            const stickName = (mirroredSticks ? side === 'right' : side === 'left') ? '移动' : '转向';
            return (
              <View
                key={side}
                pointerEvents="none"
                testID={`joystick-layout-disc-${side}`}
                style={[
                  styles.layoutDisc,
                  {
                    left: disc.left,
                    top: disc.top,
                    width: disc.size,
                    height: disc.size,
                    borderRadius: disc.size / 2,
                    borderColor: 'rgba(255, 255, 255, 0.28)',
                    backgroundColor: 'rgba(255, 255, 255, 0.05)',
                  },
                ]}
              >
                <View
                  pointerEvents="none"
                  style={[
                    styles.layoutDiscInner,
                    {
                      width: disc.size * 0.56,
                      height: disc.size * 0.56,
                      borderRadius: disc.size * 0.28,
                    },
                  ]}
                />
                <Text style={[styles.layoutDiscLabel, { color: controlSetupAppearance.ink }]}>{stickName}</Text>
              </View>
            );
          })}
        </View>
      </View>
      <View style={styles.layoutSettingsColumn}>
        {controlSession?.error ? <Text accessibilityLiveRegion="assertive" style={[styles.caption, { color: colors.dangerText }]}>{controlSession.error}</Text> : null}
        <JoystickLayoutSettings
          embedded={embedded}
          key={`${orientation}-${layoutEditorGeneration}`}
          orientation={orientation}
          layout={joystickPreferences[orientation]}
          onPreview={previewJoystickLayout}
          onChange={changeJoystickLayout}
          onReset={restoreJoystickLayout}
          onClose={closeJoystickSettings}
          storageError={layoutStorageError}
        />
        {layoutStorageError ? <Pressable accessibilityRole="button" onPress={() => persistJoystickLayout(joystickPreferencesRef.current)} style={styles.layoutRetry} testID="joystick-layout-retry"><Text style={[styles.caption, { color: controlSetupAppearance.blueInk }]}>重试保存</Text></Pressable> : null}
      </View>
    </View>
  );
  const driveStickSpec = { axis: 'xy' as const, label: '速度', onActiveChange: offlinePreview ? (active: boolean) => previewTouchActive('drive', active) : (active: boolean) => touchActive('drive', active), onChange: offlinePreview ? handleOfflinePreviewDrive : productionInput || developmentInput ? handleDrive : ignoreLocalInput, onSample: !offlinePreview && productionInput ? handleDrive : undefined, testID: 'control-drive-stick' };
  const turnStickSpec = { axis: 'x' as const, label: '转向', onActiveChange: offlinePreview ? (active: boolean) => previewTouchActive('turn', active) : (active: boolean) => touchActive('turn', active), onChange: offlinePreview ? handleOfflinePreviewTurn : productionInput || developmentInput ? handleTurn : ignoreLocalInput, onSample: !offlinePreview && productionInput ? handleTurn : undefined, testID: 'control-turn-stick' };
  const workspaceConnectionConnectRef = useRef(workspaceSettings?.connection?.onConnectControl);
  workspaceConnectionConnectRef.current = workspaceSettings?.connection?.onConnectControl;
  const handleQuickConnectFirmwareRobot = useCallback(async (
    nextHost: string,
    nextPort = 13145,
    meta?: { id?: string; idVerified?: boolean; name?: string; model?: string; channel?: 'wifi' | 'hotspot'; hotspotSsid?: string | null; firmwareVersion?: string | null },
  ) => {
    const cleanHost = nextHost.trim();
    if (!cleanHost) return false;
    setHostDraft(cleanHost);
    setPortDraft(String(nextPort));
    const connectFn = workspaceConnectionConnectRef.current;
    if (!connectFn) return false;
    return await connectFn(cleanHost, nextPort, meta);
  }, []);
  const handleFirmwareBack = useCallback(() => {
    setFirmwareWizardStep('firmware');
    setSettingsSubview('tabs');
  }, []);
  const hudSettingsVisible = settingsMenuOpen || joystickSettingsOpen || Boolean(inputSettingsOpen && g20Controller);
  const activeHudSubview: ControlSettingsSubview = joystickSettingsOpen ? 'layout' : inputSettingsOpen && g20Controller ? 'input' : settingsSubview;
  const lastOpenSettingsSignalRef = useRef(0);
  useEffect(() => {
    const next = openSettingsSignal ?? 0;
    if (next <= 0 || next === lastOpenSettingsSignalRef.current) return;
    lastOpenSettingsSignalRef.current = next;
    setStatusCardOpen(false);
    setFaultPanelOpen(false);
    setSpeedLimitExpanded(false);
    setBodyHeightPanelOpen(false);
    setJointTempOpen(false);
    setJointParamsOpen(false);
    setLeftCategory('policy');
    voiceChat.setOpen(false);
    handleCancel();
    settingsMenuRef.current = true;
    setSettingsSubview('tabs');
    setSettingsCategory('操控');
    setSettingsMenuOpen(true);
  }, [openSettingsSignal, handleCancel]);

  const undismissedHudFaults = useMemo(() => {
    void faultDismissRevision;
    return aggregatedHudFaults.filter(
      item => !faultDismissTrackerRef.current.isDismissed(item, effectiveFaultDeviceKey),
    );
  }, [aggregatedHudFaults, effectiveFaultDeviceKey, faultDismissRevision]);

  const activeHudAlert = useMemo(() => (hudAlertsEnabled ? deriveHudAlertBanner({
    faults: undismissedHudFaults,
    joints: runtimeState?.joints,
    voltageV: runtimeState?.battery?.voltageV ?? null,
    batteryPercent: resolvedBatteryPercent,
    respectFaultOvertemp: true,
  }) : null), [hudAlertsEnabled, undismissedHudFaults, runtimeState?.joints, runtimeState?.battery?.voltageV, resolvedBatteryPercent]);
  useEffect(() => {
    const confirmedSig = clearFaultConfirmSnapshotRef.current?.signature ?? null;
    if (
      (!faultPanelOpen && !activeHudAlert?.canClearFault && !settingsMenuOpen)
      || !clearFaultReadiness.ready
      || !immersiveConnectionReady
      || (confirmedSig !== null && confirmedSig !== clearFaultTargetSignature)
    ) {
      resetClearFaultConfirm();
    }
  }, [
    faultPanelOpen,
    activeHudAlert?.canClearFault,
    settingsMenuOpen,
    clearFaultReadiness.ready,
    immersiveConnectionReady,
    clearFaultTargetSignature,
    resetClearFaultConfirm,
  ]);
  const prevHudAlertKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const tracker = faultDismissTrackerRef.current;
    const telemetryValid = runtimeState?.controlLink === 'connected';
    const jointTelemetryValid = telemetryValid && hasDeviceJointTelemetry;
    const evicted = tracker.sync(aggregatedHudFaults, {
      telemetryValid,
      jointTelemetryValid,
      observedJointMask: observedDeviceJointMask,
      deviceKey: effectiveFaultDeviceKey,
    });
    if (evicted) {
      setFaultDismissRevision(n => n + 1);
    }
    const nextHapticKey = activeHudAlert?.key ?? null;
    if (hudAlertsEnabled && nextHapticKey && nextHapticKey !== prevHudAlertKeyRef.current) {
      triggerControlHaptic('alert');
    }
    prevHudAlertKeyRef.current = nextHapticKey;
  }, [activeHudAlert?.key, aggregatedHudFaults, effectiveFaultDeviceKey, hasDeviceJointTelemetry, hudAlertsEnabled, observedDeviceJointMask, runtimeState?.controlLink]);

  const batteryAlertMonitorRef = useRef<BatteryAlertMonitor | null>(null);
  const batteryVoltageV = runtimeState?.battery?.voltageV ?? null;
  const batteryMotorsActive = runtimeState?.motorState === 'enabled';
  useEffect(() => {
    if (!immersiveConnectionReady) {
      batteryAlertMonitorRef.current?.reset();
      return;
    }
    if (typeof batteryVoltageV !== 'number' || !Number.isFinite(batteryVoltageV) || batteryVoltageV <= 0) {
      return;
    }
    if (!batteryAlertMonitorRef.current) {
      batteryAlertMonitorRef.current = new BatteryAlertMonitor();
    }
    const obs = batteryAlertMonitorRef.current.observe(batteryVoltageV, batteryMotorsActive);
    if (!obs.shouldCue || obs.tier === 'normal') return;
    if (hudAlertsEnabled) {
      playBatteryPureTone(obs.tier, soundVolumePercent, playNativeFeedbackTone);
    }
    showHudNotice(
      obs.tier === 'critical'
        ? `电量极低 ${batteryVoltageV.toFixed(1)}V`
        : `电量偏低 ${batteryVoltageV.toFixed(1)}V`,
    );
  }, [
    immersiveConnectionReady,
    batteryVoltageV,
    batteryMotorsActive,
    hudAlertsEnabled,
    soundVolumePercent,
    showHudNotice,
  ]);

  const toggleStatusCard = () => {
    setStatusCardOpen(prev => {
      const next = !prev;
      if (next) {
        closeAllHudSettings();
        setLeftCategory('policy');
        setSpeedLimitExpanded(false);
        setJointTempOpen(false);
        setJointParamsOpen(false);
        setFaultPanelOpen(false);
        setBodyHeightPanelOpen(false);
        voiceChat.setOpen(false);
        lingtuControl.setPanelOpen(false);
        lingtuControl.setPickingMap(false);
      }
      return next;
    });
  };
  const [sessionErrorDismissed, setSessionErrorDismissed] = useState<string | null>(null);
  const rawSessionError = controlSession?.error ?? null;
  const isCriticalSessionError = Boolean(rawSessionError && /停止请求未确认/.test(rawSessionError));
  useEffect(() => {
    setSessionErrorDismissed(null);
    if (!rawSessionError || isCriticalSessionError) return undefined;
    const timer = setTimeout(() => {
      if (mountedRef.current) setSessionErrorDismissed(rawSessionError);
    }, 3000);
    return () => clearTimeout(timer);
  }, [rawSessionError, isCriticalSessionError]);
  const passiveFeedbackSuppressed = Boolean(
    settingsMenuOpen || statusCardOpen || lingtuControl.panelOpen || lingtuControl.pickingMap || voiceChat.open
    || bodyHeightPanelOpen || speedLimitExpanded || faultPanelOpen || joystickSettingsOpen || inputSettingsOpen,
  );
  const visibleSessionError = rawSessionError
    && (isCriticalSessionError || (!reconnecting && sessionErrorDismissed !== rawSessionError))
    ? rawSessionError
    : null;
  const activeOperationFeedback = passiveFeedbackSuppressed
    ? null
    : (visibleSessionError || (operationInFlight
      ? `正在${operationInFlight === 'recall' ? '召回' : controlOperationLabels[operationInFlight]}`
      : visibleFailedFeedback ? operationMessage || feedbackState?.detail || '结果未确认'
        : feedbackPending ? operationMessage || '等待确认' : null));
  const hadLiveVideoRef = useRef(false);
  if (videoPresentation?.phase === 'receiving') {
    hadLiveVideoRef.current = true;
  } else if (!connected) {
    hadLiveVideoRef.current = false;
  }
  const lingtuMapSafetySummary = useMemo<LingtuMapSafetySummary>(() => {
    let maxMotorTempC: number | null = null;
    for (const joint of runtimeState?.joints ?? []) {
      if (joint.source !== 'device' || joint.online === false) continue;
      if (typeof joint.temperatureC === 'number' && Number.isFinite(joint.temperatureC)) {
        maxMotorTempC = maxMotorTempC === null ? joint.temperatureC : Math.max(maxMotorTempC, joint.temperatureC);
      }
    }
    const postureLabel = runtimeState?.fsmState === 'damping'
      ? '软停'
      : runtimeState?.fsmState === 'walking'
        ? '行走'
        : runtimeState?.posture === 'standing'
          ? '站立'
          : runtimeState?.posture === 'sitting'
            ? '坐下'
            : null;
    const dampingActive = runtimeState?.fsmState === 'damping';
    return {
      batteryPercent: resolvedBatteryPercent,
      voltageV: runtimeState?.battery?.voltageV ?? null,
      maxMotorTempC,
      faultCount: aggregatedHudFaults.length,
      hasFatalFault: hasFatalDecodedJointFault,
      postureLabel,
      dampingActive,
      onExitDamping: dampingActive && disableMotorReadiness.ready
        ? () => runOperation('disableMotor', renderGeneration)
        : undefined,
      onOpenFaults: aggregatedHudFaults.length > 0
        ? () => {
          lingtuControl.setPickingMap(false);
          setFaultPanelOpen(true);
        }
        : undefined,
    };
  }, [
    aggregatedHudFaults.length,
    disableMotorReadiness.ready,
    hasFatalDecodedJointFault,
    lingtuControl,
    renderGeneration,
    resolvedBatteryPercent,
    runOperation,
    runtimeState?.battery?.voltageV,
    runtimeState?.fsmState,
    runtimeState?.joints,
    runtimeState?.posture,
  ]);
  const lingtuMapPickerActive = Boolean(
    (lingtuControl.available || lingtuControl.reconnecting)
    && lingtuControl.pickingMap,
  );
  const lingtuActiveMapName = lingtuControl.state?.activeMap ?? null;
  const lingtuRuntimeMode = lingtuControl.state?.mode ?? null;
  const lingtuMiniMapVisible = Boolean(
    lingtuControl.available
    && !lingtuMapPickerActive
    && (Boolean(lingtuActiveMapName) || lingtuRuntimeMode === 'nav' || lingtuRuntimeMode === 'explore'),
  );
  const lingtuMiniMapCloudKey = lingtuMiniMapVisible && lingtuActiveMapName
    ? `${lingtuControl.origin ?? ''}|${lingtuActiveMapName}|${lingtuActiveMapContentEpoch ?? ''}`
    : null;
  useEffect(() => {
    if (!lingtuMiniMapCloudKey || !lingtuActiveMapName || !appActive || leaving) return;
    if (miniMapCloudState?.key === lingtuMiniMapCloudKey) return;
    const loader = lingtuControl.loadMapPointCloud;
    if (typeof loader !== 'function') return;
    let cancelled = false;
    void loader(lingtuActiveMapName, lingtuActiveMapContentEpoch).then(cloud => {
      if (cancelled || !mountedRef.current || !cloud) return;
      setMiniMapCloudState({ key: lingtuMiniMapCloudKey, cloud });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [
    appActive,
    leaving,
    lingtuActiveMapContentEpoch,
    lingtuActiveMapName,
    lingtuControl.loadMapPointCloud,
    lingtuMiniMapCloudKey,
    miniMapCloudState?.key,
  ]);
  const lingtuMiniMapCloud = lingtuMiniMapCloudKey && miniMapCloudState?.key === lingtuMiniMapCloudKey
    ? miniMapCloudState.cloud
    : null;
  const lingtuMiniMapStatus = useMemo<string | null>(() => {
    if (!lingtuMiniMapVisible) return null;
    if (lingtuNav.waypointMissionActive) {
      const done = lingtuNav.waypointMission?.completedWaypoints ?? 0;
      const total = lingtuNav.waypointMission?.waypointCount ?? 0;
      return total > 0 ? `多点 ${done}/${total}` : '多点巡航';
    }
    if (lingtuNav.taskActive) {
      const rem = lingtuNav.navStatus?.remainingDistanceM;
      return typeof rem === 'number' && Number.isFinite(rem) ? `剩 ${rem.toFixed(1)}m` : '导航中';
    }
    if (lingtuNav.exploring) return '探索中';
    if (lingtuControl.localization?.label) return lingtuControl.localization.label;
    if (lingtuActiveMapName) return lingtuActiveMapName;
    return lingtuRuntimeMode === 'explore' ? '自主探索' : '地图就绪';
  }, [
    lingtuActiveMapName,
    lingtuControl.localization?.label,
    lingtuMiniMapVisible,
    lingtuNav.exploring,
    lingtuNav.navStatus?.remainingDistanceM,
    lingtuNav.taskActive,
    lingtuNav.waypointMission?.completedWaypoints,
    lingtuNav.waypointMission?.waypointCount,
    lingtuNav.waypointMissionActive,
    lingtuRuntimeMode,
  ]);
  const lingtuMiniMapSummary = lingtuActiveMapName ?? (lingtuRuntimeMode === 'explore' ? '实时建图' : '3D 地图');
  const handleExpandLingtuMap = useCallback(() => {
    setStatusCardOpen(false);
    setMediaGalleryOpen(false);
    setLeftCategory('policy');
    setJointTempOpen(false);
    setJointParamsOpen(false);
    setFaultPanelOpen(false);
    setSpeedLimitExpanded(false);
    setBodyHeightPanelOpen(false);
    voiceChat.setOpen(false);
    lingtuControl.setPanelOpen(false);
    lingtuControl.setPickingMap(true);
  }, [lingtuControl, voiceChat]);
  const handleSwapMapToFpv = useCallback(() => {
    lingtuControl.setPickingMap(false);
  }, [lingtuControl]);
  const lingtuMapModalThemeProps = useMemo(() => ({
    visualTheme,
    onToggleVisualTheme: handleToggleVisualTheme,
    onSwapToFpv: handleSwapMapToFpv,
  }) as Record<string, unknown>, [handleSwapMapToFpv, handleToggleVisualTheme, visualTheme]);
  const renderCameraHud = () => <View style={[styles.immersiveSurface, { backgroundColor: 'transparent', height: immersiveCanvasHeight }]} testID="control-immersive-surface">
    {controlLandscapeHud({
      robotName: immersiveRobotName,
      connectionLabel: immersiveConnectionLabel,
      connectionState: immersiveConnectionReady ? 'connected' : reconnecting ? 'connecting' : 'disconnected',
      reconnecting,
      onBack: handleBack,
      onOpenConnection: workspaceSettings?.connection
        ? () => {
          setStatusCardOpen(false);
          lingtuControl.setPanelOpen(false);
          lingtuControl.setPickingMap(false);
          setFaultPanelOpen(false);
          setSpeedLimitExpanded(false);
          setBodyHeightPanelOpen(false);
          closeAllHudSettings();
          settingsMenuRef.current = true;
          setSettingsSubview('tabs');
          setSettingsCategory('连接与设备');
          setHotspotScanPulse(count => count + 1);
          setSettingsMenuOpen(true);
        }
        : (onOpenConnection || onOpenConnectionDiagnostics ? () => openView(onOpenConnection || onOpenConnectionDiagnostics) : undefined),
      onOpenJointStatus: onOpenJointStatus ? () => openView(onOpenJointStatus) : undefined,
      statusCardOpen,
      onToggleStatusCard: toggleStatusCard,
      inputSource: selectedInputSource,
      clearFaultReady: clearFaultReadiness.ready,
      clearFaultConfirming,
      onFaultPanelClear: clearFaultReadiness.ready ? handleFaultPanelClear : undefined,
      onClearFault: clearFaultReadiness.ready ? handleFaultPanelClear : undefined,
      alertFaults: undismissedHudFaults,
      statusCardOverlay: statusCardOpen ? (
        <StatusBentoCard
          floating
          connectionLabel={immersiveConnectionLabel}
          deviceName={immersiveRobotName}
          joints={runtimeState?.joints}
          hardware={robotHardware}
          videoPhase={videoPresentation?.phase ?? null}
          hasDedicatedRearCamera={hasDedicatedRearCamera}
          depthActive={depthModeActive}
          voicePhase={voiceChat.phase}
          showImu
          imu={runtimeState?.imu ?? null}
          body={{
            posture: runtimeState?.posture,
            motorState: runtimeState?.motorState,
            controlAuthority: runtimeState?.controlAuthority,
            faultStatus: runtimeState?.faultStatus,
            controlOwner: runtimeState?.controlOwner,
            voltageV: runtimeState?.battery?.voltageV ?? null,
            leaseActive: controlSession?.leaseActive ?? (runtimeState?.controlAuthority === 'held' ? true : null),
          }}
          onRefresh={() => {
            setHardwareRefreshSignal(n => n + 1);
            onReconnect?.();
          }}
          onClose={() => setStatusCardOpen(false)}
          maxWidth={Math.min(720, Math.max(280, effectiveSafeWidth - 16))}
          maxHeight={Math.max(220, effectiveSafeHeight - 114)}
        />
      ) : null,
      onOpenWorkspaceSettings: undefined,
      showLocalControl: runtimeState?.controlAuthority === 'held',
      showUnlocked: safetyLock === false,
      runtimeState,
      sessionError: null,
      recoveryError: recoveryOperator.error,
      policies: hudPolicies,
      onSelectPolicy: handleSelectHudPolicy,
      activeStance,
      availableStances,
      onSelectStance: handleSelectStance,
      stanceDisabled: Boolean(terrainSwitchBlock || !modeReadiness.ready),
      showBodyHeightCapsule,
      hudStanceExpanded,
      onToggleHudStanceExpanded: () => {
        animateHudFold();
        setHudStanceExpanded(prev => {
          const next = !prev;
          if (next) setHudModesExpanded(false);
          return next;
        });
      },
      hudModesExpanded,
      onToggleHudModesExpanded: () => {
        animateHudFold();
        setHudModesExpanded(prev => {
          const next = !prev;
          if (next) setHudStanceExpanded(false);
          return next;
        });
      },
      motorEnabled: observedMotorState === 'enabled' ? true : observedMotorState === 'disabled' ? false : null,
      motorBusy: hudMotorBusy,
      motorDisabled: hudMotorDisabled,
      motorHint: hudMotorReadiness.blockedReason,
      onToggleMotor: () => { if (motorTarget && !hudMotorDisabled) runOperation(motorTarget, renderGeneration); },
      postures: landscapePostures,
      leftCategory,
      onLeftCategoryChange: handleLeftCategoryChange,
      selectedBasicAction,
      gestures: displayedGestures,
      gestureCategory,
      onGestureCategoryChange: setGestureCategory,
      selectedGestureName: resolvedSelectedGestureName,
      onSelectGesture: setSelectedGestureName,
      gestureGifPreview,
      onToggleGestureGifPreview: () => setGestureGifPreview(prev => !prev),
      gestureDisabled: !effectiveGestureReady,
      gestureHint: effectiveGestureHint,
      onPlayGesture: name => {
        if (effectiveGestureReady && syncedGestureNames.has(name)) {
          runOperation('playGesture', renderGeneration, name);
        }
      },
      onSelectBasicAction: (id, supported) => {
        if (supported) setSelectedBasicAction(id);
      },
      speedLimitPercent,
      speedLimitExpanded,
      onToggleSpeedLimitExpanded: () => setSpeedLimitExpanded(value => {
        const next = !value;
        if (next) {
          setStatusCardOpen(false);
          setMediaGalleryOpen(false);
          lingtuControl.setPanelOpen(false);
          setLeftCategory('policy');
          setBodyHeightPanelOpen(false);
          setHudStanceExpanded(false);
        }
        return next;
      }),
      onChangeSpeedLimit: next => {
        const clamped = clampSpeedLimitPercent(next);
        if (clamped !== speedLimitRef.current) triggerControlHaptic('step');
        setSpeedLimitPercent(clamped);
        updateControlPrefs({ speedLimitPercent: clamped });
        scheduleSpeedLimitScaleSync(clamped);
      },
      speedMode,
      speedLimit,
      onSelectSpeedMode: onChangeSpeedMode ? mode => {
        if (speedModePending || !appActive || leaving) return;
        if (mode === 'high') {
          if (hasFatalDecodedJointFault) {
            showHudNotice('存在致命故障');
            return;
          }
          handleCancel();
          setSpeedLimitExpanded(false);
          setConfirmingHighSpeed(true);
          return;
        }
        setSpeedModePending(true);
        if (speedLimitSyncTimerRef.current) {
          clearTimeout(speedLimitSyncTimerRef.current);
          speedLimitSyncTimerRef.current = null;
        }
        speedLimitIntentEpochRef.current += 1;
        pendingSpeedLimitIntentRef.current = null;
        speedLimitRetryCountRef.current = 0;
        const atomicScale = speedLimit?.serverScaleSupported ? speedLimitRef.current / 100 : undefined;
        void onChangeSpeedMode('normal', atomicScale)
          .then(() => { showHudNotice('已切标准档'); })
          .catch(caught => { showHudNotice(caught instanceof Error && caught.message ? caught.message : '切换失败'); })
          .finally(() => { if (mountedRef.current) setSpeedModePending(false); });
      } : undefined,
      onReconnect,
      hasDedicatedRearCamera,
      showTelemetry,
      dampingActive: runtimeState?.fsmState === 'damping',
      onExitDamping: runtimeState?.fsmState === 'damping' && disableMotorReadiness.ready
        ? () => runOperation('disableMotor', renderGeneration)
        : undefined,
      batteryPercent: resolvedBatteryPercent,
      voltageV: runtimeState?.battery?.voltageV ?? null,
      remainingRangeKm: runtimeState?.remainingRangeKm ?? null,
      onStop: handleEmergencyStop,
      stopDisabled: hudStopDisabled,
      stopHint: stopState.detail ?? stopReadiness.blockedReason,
      docksExpanded,
      onToggleDocks: () => {
        setStatusCardOpen(false);
        setSpeedLimitExpanded(false);
        setDocksExpanded(value => {
          const next = !value;
          updateControlPrefs({ docksExpanded: next });
          return next;
        });
      },
      primaryDockExpanded,
      onTogglePrimaryDock: () => {
        animateHudFold();
        setPrimaryDockExpanded(prev => !prev);
      },
      cameraDockExpanded,
      onToggleCameraDock: () => {
        animateHudFold();
        setCameraDockExpanded(prev => !prev);
      },
      onOpenSettings: () => {
        if (hudSettingsVisible) {
          closeAllHudSettings();
          return;
        }
        setStatusCardOpen(false);
        setMediaGalleryOpen(false);
        lingtuControl.setPanelOpen(false);
        voiceChat.setOpen(false);
        setFaultPanelOpen(false);
        setSpeedLimitExpanded(false);
        setBodyHeightPanelOpen(false);
        handleCancel();
        settingsMenuRef.current = true;
        setSettingsSubview('tabs');
        setSettingsCategory('操控');
        setSettingsMenuOpen(true);
      },
      settingsOpen: hudSettingsVisible,
      onCloseSettings: () => leaveFirmwareSubview(closeAllHudSettings),
      settingsLabel: '设置',
      settingsMenu: hudSettingsVisible ? renderControlSettings({
        width: effectiveSafeWidth,
        height: effectiveSafeHeight,
        category: settingsCategory,
        onCategory: next => {
          leaveFirmwareSubview(() => {
            setSettingsSubview('tabs');
            setSettingsCategory(next);
            if (normalizeSettingsCategory(next) === '机器狗维护' && gestureLinkReady && robotGestures.length === 0 && !gestureListUnimplemented) {
              refreshGestureCatalog();
            }
          });
        },
        subview: activeHudSubview,
        subviewTitle: activeHudSubview === 'layout' ? '摇杆布局' : activeHudSubview === 'input' ? '手柄校准' : activeHudSubview === 'privacy' ? '数据与隐私' : activeHudSubview === 'zeroing' ? '电机标零教程' : activeHudSubview === 'firmware' ? '固件更新' : '设置',
        subviewHeaderAccessory: activeHudSubview === 'firmware'
          ? <FirmwareHeaderSteps
            disabled={firmwareUpdateBusy}
            onSelectStep={setFirmwareWizardStep}
            step={firmwareWizardStep}
            stepOneDone={firmwareStepOneReady}
          />
          : null,
        onBackSubview: activeHudSubview === 'layout' ? closeJoystickSettings : activeHudSubview === 'input' ? closeInputSettings : () => leaveFirmwareSubview(() => { setFirmwareWizardStep('firmware'); setSettingsSubview('tabs'); }),
        onOpenPrivacySubview: () => setSettingsSubview('privacy'),
        subviewContent: activeHudSubview === 'layout'
          ? renderLayoutEditor(true)
          : activeHudSubview === 'input' && g20Controller
            ? <G20InputPanel
              embedded
              state={g20Controller.state}
              source={selectedInputSource}
              onStart={() => { handleStartG20(false); }}
              onStop={() => { handleStopG20(false); }}
              onBeginCalibration={() => { restorePhysicalOnResumeRef.current = false; g20Controller.beginCalibration(); }}
              onApplyDefaultPreset={() => { g20Controller.applyDefaultPreset?.(); }}
              onLearnAxis={axis => { g20Controller.learnAxis(axis); }}
              onLearnButton={action => { g20Controller.learnButton(action); }}
              onFinishCalibration={() => { g20Controller.finishCalibration(); }}
              onClearCalibration={() => { restorePhysicalOnResumeRef.current = false; g20Controller.clearCalibration(); }}
              onSourceChange={setInputSource}
              onClose={closeInputSettings}
            />
            : activeHudSubview === 'firmware'
              ? <FirmwareUpdateScreen
                embedded
                deviceName={robotName}
                robotHost={firmwareUpdateHost ?? null}
                connectionEpoch={firmwareConnectionEpoch ?? null}
                wizardStep={firmwareWizardStep}
                onWizardStepChange={setFirmwareWizardStep}
                onStepOneReadyChange={setFirmwareStepOneReady}
                onBusyChange={setFirmwareUpdateBusy}
                onEnterSafeState={onEnterFirmwareSafeState}
                onQuickConnectRobot={handleQuickConnectFirmwareRobot}
                onBack={handleFirmwareBack}
              />
              : null,
        snapshot: {
          ...settingsSnapshot,
          storageUsedGb: settingsSnapshot?.storageUsedGb ?? storageEstimate?.usedGb,
          storageTotalGb: settingsSnapshot?.storageTotalGb ?? storageEstimate?.totalGb,
        },
        overlay: showTelemetry,
        onOverlay: () => setShowTelemetry(value => {
          const next = !value;
          updateControlPrefs({ showOverlay: next });
          return next;
        }),
        onClose: () => leaveFirmwareSubview(closeAllHudSettings),
        onLayout: openJoystickSettings,
        onInput: g20Controller ? openInputSettings : undefined,
        onConnection: onOpenConnection || onOpenConnectionDiagnostics ? () => openView(onOpenConnection || onOpenConnectionDiagnostics) : undefined,
        onDiagnostics: () => {
          closeAllHudSettings();
          setStatusCardOpen(true);
        },
        onPostures: () => { closeAllHudSettings(); setPrimaryDockExpanded(true); },
        onActions: hasGestureCatalogSupport ? () => { closeAllHudSettings(); handleLeftCategoryChange('action'); } : undefined,
        onPolicy: () => { closeAllHudSettings(); setLeftCategory('policy'); setHudModesExpanded(true); },
        ownerLabel: controlOwnerLabel,
        lease: controlSession ? renderControlLease(true) : null,
        robotName,
        connected: immersiveConnectionReady,
        endpointLabel: directConnection?.endpointLabel,
        runtimeState,
        inputSource: selectedInputSource,
        videoLabel: allowInteractionPreview ? '静态画面' : ({ unconfigured: '未连接', connecting: '连接中', receiving: '实时图传', stalled: '画面中断', error: '连接失败' } as const)[videoPresentation?.phase ?? 'unconfigured'],
        inHudOverlay: true,
        themePreference: workspaceSettings?.themePreference,
        onChangeTheme: workspaceSettings?.onChangeTheme,
        alertsEnabled: workspaceSettings?.alertsEnabled,
        onToggleAlerts: workspaceSettings?.onToggleAlerts,
        docksExpanded,
        onToggleDocks: () => setDocksExpanded(value => {
          const next = !value;
          updateControlPrefs({ docksExpanded: next });
          return next;
        }),
        sensitivityPercent,
        onChangeSensitivity: next => {
          const v = clampSensitivityPercent(next);
          setSensitivityPercent(v);
          updateControlPrefs({ sensitivityPercent: v });
        },
        mirroredSticks,
        onToggleMirroredSticks: () => {
          resetControls();
          interruptInput();
          setMirroredSticks(prev => {
            const next = !prev;
            updateControlPrefs({ mirroredSticks: next });
            return next;
          });
        },
        showVirtualDiscControls,
        onToggleVirtualDiscControls: toggleVirtualDiscControls,
        lowLatencyMode,
        onToggleLowLatency: () => setLowLatencyMode(prev => {
          const next = !prev;
          updateControlPrefs({ lowLatencyMode: next });
          return next;
        }),
        forwardDirection,
        onToggleForwardDirection: () => {
          resetControls();
          interruptInput();
          setForwardDirection(prev => {
            const next = prev === 'front' ? 'rear' : 'front';
            updateControlPrefs({ forwardDirection: next });
            return next;
          });
        },
        speedLimitPercent,
        onChangeSpeedLimit: next => {
          const clamped = clampSpeedLimitPercent(next);
          if (clamped !== speedLimitRef.current) triggerControlHaptic('step');
          setSpeedLimitPercent(clamped);
          updateControlPrefs({ speedLimitPercent: clamped });
          scheduleSpeedLimitScaleSync(clamped);
        },
        speedMode,
        speedLimit,
        onSelectSpeedMode: onChangeSpeedMode ? mode => {
          closeAllHudSettings();
          if (speedModePending || !appActive || leaving) return;
          if (mode === 'high') {
            if (hasFatalDecodedJointFault) {
              showHudNotice('存在致命故障');
              return;
            }
            handleCancel();
            setConfirmingHighSpeed(true);
            return;
          }
          setSpeedModePending(true);
          if (speedLimitSyncTimerRef.current) {
            clearTimeout(speedLimitSyncTimerRef.current);
            speedLimitSyncTimerRef.current = null;
          }
          speedLimitIntentEpochRef.current += 1;
          pendingSpeedLimitIntentRef.current = null;
          speedLimitRetryCountRef.current = 0;
          const atomicScale = speedLimit?.serverScaleSupported ? speedLimitRef.current / 100 : undefined;
          void onChangeSpeedMode('normal', atomicScale)
            .then(() => { showHudNotice('已切标准档'); })
            .catch(caught => { showHudNotice(caught instanceof Error && caught.message ? caught.message : '切换失败'); })
            .finally(() => { if (mountedRef.current) setSpeedModePending(false); });
        } : undefined,
        physicalInputReady: physicalAvailable,
        physicalInputStatusLabel: g20Controller
          ? (g20Controller.state.available
            ? (g20Controller.state.reading ? '需先校准通道' : '点击校准手柄')
            : '当前设备无手柄')
          : '未检测到手柄',
        onSelectInputSource: setInputSource,
        primaryCamera: hasDedicatedRearCamera === false ? undefined : primaryCamera,
        onSwapCamera: hasDedicatedRearCamera === false ? undefined : swapCamera,
        dualCameraEnabled: hasDedicatedRearCamera === false ? false : dualCameraEnabled,
        onToggleDualCamera: hasDedicatedRearCamera === false ? undefined : toggleDualCamera,
        headlightMode,
        onToggleHeadlight: undefined,
        videoQuality,
        onChangeVideoQuality: next => {
          setVideoQuality(next);
          updateControlPrefs({ videoQuality: next });
        },
        standbyScene,
        onSelectStandbyScene: next => {
          setStandbyScene(next);
          updateControlPrefs({ standbyScene: next });
        },
        accentTone,
        onChangeAccentTone: next => {
          setAccentTone(next);
          updateControlPrefs({ accentTone: next });
        },
        hotspotScanPulse,
        appVersionLabel: getInstalledAppVersionLabel(),
        appUpdateBusy,
        appDownloadBusy,
        appUpdateStatusLabel,
        appUpdateActionLabel: availableAppUpdate ? formatAppUpdateStatus(availableAppUpdate).actionLabel : null,
        onDownloadAppUpdate: availableAppUpdate ? () => {
          if (appDownloadBusy) return;
          setAppDownloadBusy(true);
          void openApkDownload(availableAppUpdate, {
            onStatus: label => {
              if (mountedRef.current) setAppUpdateStatusLabel(label);
            },
          }).catch((err) => {
            if (mountedRef.current) setAppUpdateStatusLabel(formatAppUpdateDownloadError(err));
          }).finally(() => {
            if (mountedRef.current) setAppDownloadBusy(false);
          });
        } : undefined,
        onCheckAppUpdate: () => {
          if (appUpdateBusy || appDownloadBusy) return;
          setAppUpdateBusy(true);
          setAppUpdateStatusLabel(null);
          void checkAndPromptAppUpdate({
            onStatus: label => {
              if (mountedRef.current) setAppUpdateStatusLabel(label);
            },
            onAvailable: info => {
              if (mountedRef.current) setAvailableAppUpdate(info);
            },
            onDownloadError: (reason) => {
              if (mountedRef.current) setAppUpdateStatusLabel(reason || '下载失败');
            },
            onDownloadStateChange: downloading => {
              if (mountedRef.current) setAppDownloadBusy(downloading);
            },
          })
            .catch((err) => {
              if (mountedRef.current) setAppUpdateStatusLabel(formatAppUpdateCheckError(err));
            })
            .finally(() => {
              if (mountedRef.current) setAppUpdateBusy(false);
            });
        },
        onOpenFirmwareUpdate: onOpenFirmwareUpdate ? () => { setFirmwareWizardStep('firmware'); setSettingsSubview('firmware'); } : undefined,
        firmwareUpdateBadge,
        connectionTipsOpen,
        onToggleConnectionTips: () => setConnectionTipsOpen(prev => !prev),
        autoRecord,
        onToggleAutoRecord: () => setAutoRecord(prev => {
          const next = !prev;
          updateControlPrefs({ autoRecord: next });
          return next;
        }),
        recordingActive: mediaCapture.recordingActive,
        recordingDurationLabel: mediaCapture.recordingDurationLabel,
        mediaStatusLabel: mediaCapture.mediaStatusLabel,
        mediaStorageLabel: mediaCapture.storageTargetLabel,
        mediaLastSavedLabel: mediaCapture.lastSavedLabel,
        onToggleRecord: () => { void mediaCapture.toggleRecording(); },
        onCapturePhoto: () => { void mediaCapture.capturePhoto(); },
        soundVolumePercent,
        onChangeSoundVolume: next => {
          const v = clampVolumePercent(next);
          setSoundVolumePercent(v);
          updateControlPrefs({ soundVolumePercent: v });
        },
        dogVolumePercent: voiceChat.isXiaosuanMode ? (voiceChat.dogVolume ?? soundVolumePercent) : undefined,
        onChangeDogVolume: voiceChat.isXiaosuanMode ? voiceChat.onSetDogVolume : undefined,
        dogQuietMode: voiceChat.isXiaosuanMode ? voiceChat.quietMode : undefined,
        onToggleDogQuietMode: voiceChat.isXiaosuanMode ? voiceChat.onToggleQuietMode : undefined,
        dogSoundConfig: voiceChat.isXiaosuanMode ? (voiceChat.soundConfig ?? null) : null,
        dogSoundConfigBusy: voiceChat.isXiaosuanMode ? Boolean(voiceChat.soundConfigBusy) : false,
        onUpdateDogSoundConfig: voiceChat.isXiaosuanMode && voiceChat.soundConfig && voiceChat.onUpdateSoundConfig
          ? (patch) => {
            void voiceChat.onUpdateSoundConfig(patch).then(ok => {
              if (mountedRef.current) showHudNotice(ok ? '提示音已更新' : '设置失败');
            });
          }
          : undefined,
        onPreviewDogEarcon: voiceChat.isXiaosuanMode && voiceChat.soundConfig && voiceChat.onPreviewEarcon
          ? (earconId) => {
            triggerControlHaptic('confirm');
            if (dogEarconTimerRef.current) clearTimeout(dogEarconTimerRef.current);
            setActiveDogEarconId(earconId);
            dogEarconTimerRef.current = setTimeout(() => {
              dogEarconTimerRef.current = null;
              if (mountedRef.current) setActiveDogEarconId(null);
            }, 900);
            void voiceChat.onPreviewEarcon(earconId).then(ok => {
              if (mountedRef.current) showHudNotice(ok ? '已试听' : '试听失败');
            });
          }
          : undefined,
        activeDogEarconId,
        voiceBroadcastEnabled,
        onToggleVoiceBroadcast: () => setVoiceBroadcastEnabled(prev => {
          const next = !prev;
          updateControlPrefs({ voiceBroadcastEnabled: next });
          return next;
        }),
        onTestAudioCue: () => {
          triggerControlHaptic('confirm');
          if (soundVolumePercent <= 0) {
            showHudNotice('当前提示音已静音');
            return;
          }
          playControlFeedbackCue('操控提示音已就绪', soundVolumePercent, voiceBroadcastEnabled, {
            speak: speakNativeVoiceText,
            tone: playNativeFeedbackTone,
          });
          showHudNotice(voiceBroadcastEnabled ? '已播放测试语音' : '已播放测试提示音');
        },
        microphoneActive,
        microphoneError,
        onToggleMicrophone: toggleMicrophone,
        voiceChatStatusLabel: voiceChat.statusLabel,
        onOpenVoiceChat: () => {
          closeAllHudSettings();
          setLeftCategory('policy');
          setJointParamsOpen(false);
          setJointTempOpen(false);
          setFaultPanelOpen(false);
          setSpeedLimitExpanded(false);
          setBodyHeightPanelOpen(false);
          voiceChat.setOpen(true);
        },
        robotWifiHost: immersiveConnectionReady ? (firmwareUpdateHost ?? videoProbeHost ?? null) : null,
        hotspotReleaseRef: settingsHotspotReleaseRef,
        onHotspotPasswordChanged: (info) => {
          showHudNotice(info.usingDefaultPassword ? '已恢复默认密码' : '热点密码已更新');
          const activeHost = firmwareUpdateHost ?? videoProbeHost ?? null;
          if (activeHost === '192.168.50.1' && info.reloadScheduled) {
            if (settingsHotspotRescanTimerRef.current) clearTimeout(settingsHotspotRescanTimerRef.current);
            settingsHotspotRescanTimerRef.current = setTimeout(() => {
              settingsHotspotRescanTimerRef.current = null;
              if (!mountedRef.current) return;
              settingsHotspotReleaseRef.current();
              setHotspotScanPulse(count => count + 1);
            }, 1200);
          }
        },
        onHotspotRenamed: (info) => {
          showHudNotice(`热点已改为 ${info.ssid}`);
          const activeHost = firmwareUpdateHost ?? videoProbeHost ?? null;
          workspaceSettings?.connection?.onHotspotSsidRenamed?.(info.ssid, activeHost);
          if (activeHost === '192.168.50.1' && info.reloadScheduled) {
            if (settingsHotspotRescanTimerRef.current) clearTimeout(settingsHotspotRescanTimerRef.current);
            settingsHotspotRescanTimerRef.current = setTimeout(() => {
              settingsHotspotRescanTimerRef.current = null;
              if (!mountedRef.current) return;
              settingsHotspotReleaseRef.current();
              setHotspotScanPulse(count => count + 1);
            }, 1200);
          }
        },
        onRobotSingleNicSwitched: (info) => {
          showHudNotice(`已切换 ${info.ssid}`);
          settingsHotspotReleaseRef.current();
          setHotspotScanPulse(count => count + 1);
        },
        onRobotWifiNotice: showHudNotice,
        onSwitchRobotWifiIp: workspaceSettings?.connection
          ? async (nextIp: string) => {
            const cleanIp = nextIp.trim();
            if (!cleanIp) return false;
            const handoverGen = ++wifiHandoverGenRef.current;
            const prev = workspaceSettings.connection!.connectedRobot;
            await Promise.resolve(settingsHotspotReleaseRef.current());
            await new Promise(resolve => setTimeout(resolve, 600));
            if (!mountedRef.current || wifiHandoverGenRef.current !== handoverGen) return false;
            setHostDraft(cleanIp);
            setPortDraft('13145');
            const ok = await workspaceSettings.connection!.onConnectControl(cleanIp, 13145, {
              ...(prev?.id ? { id: prev.id } : {}),
              ...(prev?.name ? { name: prev.name } : {}),
              ...(prev?.model ? { model: prev.model } : {}),
              channel: 'wifi',
              ...(prev?.hotspotSsid ? { hotspotSsid: prev.hotspotSsid } : {}),
              ...(prev?.firmwareVersion ? { firmwareVersion: prev.firmwareVersion } : {}),
            });
            if (!mountedRef.current || wifiHandoverGenRef.current !== handoverGen) return ok;
            if (ok) {
              closeAllHudSettings();
              showHudNotice(`已连 ${cleanIp}`);
            } else {
              showHudNotice('切网连接失败');
            }
            return ok;
          }
          : undefined,
        inlineConnection: workspaceSettings?.connection ? {
          hostDraft,
          portDraft,
          onChangeHost: value => { setInlineConnMsg(null); setHostDraft(value); },
          onChangePort: value => { setInlineConnMsg(null); setPortDraft(value); },
          connected: immersiveConnectionReady,
          connectedRobot: workspaceSettings.connection.connectedRobot,
          readonlyConnected: false,
          busy: inlineConnBusy,
          statusMessage: inlineConnMsg,
          lastSyncLabel: workspaceSettings.connection.lastSyncLabel,
          firmwareVersion: workspaceSettings.connection.firmwareVersion,
          onConnectControl: () => {
            const parsedPort = Number(portDraft.trim());
            const cleanHost = hostDraft.trim();
            if (!cleanHost || !Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
              setInlineConnMsg('地址无效');
              return;
            }
            wifiHandoverGenRef.current += 1;
            setInlineConnBusy(true);
            setInlineConnMsg(null);
            void workspaceSettings.connection!.onConnectControl(cleanHost, parsedPort)
              .then(ok => {
                if (!mountedRef.current) return;
                if (ok) {
                  closeAllHudSettings();
                  showHudNotice('已连接');
                } else {
                  setInlineConnMsg('连接失败');
                }
              })
              .catch(() => {
                if (mountedRef.current) setInlineConnMsg('连接失败');
              })
              .finally(() => { if (mountedRef.current) setInlineConnBusy(false); });
          },
          onQuickConnect: async (nextHost, nextPort, meta) => {
            const cleanHost = nextHost.trim();
            if (!cleanHost || !Number.isInteger(nextPort) || nextPort < 1 || nextPort > 65535) {
              setInlineConnMsg('地址无效');
              return false;
            }
            wifiHandoverGenRef.current += 1;
            setHostDraft(cleanHost);
            setPortDraft(String(nextPort));
            setInlineConnBusy(true);
            setInlineConnMsg(null);
            try {
              const ok = await workspaceSettings.connection!.onConnectControl(cleanHost, nextPort, meta);
              if (!mountedRef.current) return false;
              if (ok) {
                closeAllHudSettings();
                showHudNotice('已连接');
              } else {
                setInlineConnMsg('连接失败');
              }
              return ok;
            } catch {
              if (mountedRef.current) setInlineConnMsg('连接失败');
              return false;
            } finally {
              if (mountedRef.current) setInlineConnBusy(false);
            }
          },
          onDisconnect: async () => {
            wifiHandoverGenRef.current += 1;
            setInlineConnBusy(true);
            setInlineConnMsg(null);
            try {
              await workspaceSettings.connection!.onDisconnect();
              if (mountedRef.current) setInlineConnMsg('已断开');
            } finally {
              if (mountedRef.current) setInlineConnBusy(false);
            }
          },
        } : undefined,
        onStopNow: handleEmergencyStop,
        stopDisabled: hudStopDisabled,
        webStageMode,
        onToggleWebStageMode,
        policies: hudPolicies,
        onSelectPolicy: id => { dismissHudSettingsForAction(); handleSelectHudPolicy(id); },
        gestures: displayedGestures,
        gestureCategory,
        onGestureCategoryChange: setGestureCategory,
        selectedGestureName: resolvedSelectedGestureName,
        onSelectGesture: setSelectedGestureName,
        gestureGifPreview,
        onToggleGestureGifPreview: () => setGestureGifPreview(prev => !prev),
        gestureReady: effectiveGestureReady,
        gestureHint: effectiveGestureHint,
        onPlayGesture: name => {
          if (effectiveGestureReady && syncedGestureNames.has(name)) {
            runFromSettings('playGesture', name);
          }
        },
        zeroReady: zeroReadiness.ready,
        zeroHint: zeroReadiness.blockedReason,
        onSetZero: () => runFromSettings('setZero'),
        onOpenZeroingGuide: () => {
          setSettingsCategory('机器狗维护');
          setSettingsSubview('zeroing');
        },
        sitReadyForZeroing: sitReadiness.ready,
        onSitForZeroing: sitReadiness.ready ? () => runFromSettings('sit', undefined, { keepSettingsOpen: true }) : undefined,
        disableMotorReadyForZeroing: disableMotorReadiness.ready
          && runtimeState?.controlLink === 'connected'
          && (runtimeState.fsmState === 'grounded' || runtimeState.posture === 'sitting'),
        onDisableMotorForZeroing: (disableMotorReadiness.ready
          && runtimeState?.controlLink === 'connected'
          && (runtimeState.fsmState === 'grounded' || runtimeState.posture === 'sitting'))
          ? () => runFromSettings('disableMotor', undefined, { keepSettingsOpen: true })
          : undefined,
        controlLeaseActiveForZeroing: Boolean(controlSession?.leaseActive || runtimeState?.controlAuthority === 'held'),
        onReleaseControlForZeroing: controlSession?.leaseActive ? () => controlSession.onRelease() : undefined,
        clearFaultReady: clearFaultReadiness.ready,
        clearFaultConfirming,
        onClearMotorFault: handleFaultPanelClear,
        bodyHeightActive: Boolean(bodyHeight?.active),
        onOpenHudBodyHeight: () => {
          closeAllHudSettings();
          setLeftCategory('policy');
          setStatusCardOpen(false);
          setSpeedLimitExpanded(false);
          setJointParamsOpen(false);
          setJointTempOpen(false);
          setFaultPanelOpen(false);
          voiceChat.setOpen(false);
          setBodyHeightError(null);
          setBodyHeightPanelOpen(true);
          if (canAutoEnterBodyHeight) {
            handleSetBodyHeightMode(true);
          } else if (immersiveConnectionReady) {
            void onRefreshBodyHeight?.().catch(() => undefined);
          }
        },
      }) : null,
      headlightMode,
      onToggleHeadlight: toggleHeadlight,
      dualCameraEnabled,
      onToggleDualCamera: toggleDualCamera,
      primaryCamera,
      onSwapCamera: swapCamera,
      recordingActive: mediaCapture.recordingActive,
      recordingDurationLabel: mediaCapture.recordingDurationLabel,
      onToggleRecord: () => { void mediaCapture.toggleRecording(); },
      onCapturePhoto: () => { void mediaCapture.capturePhoto(); },
      mediaGalleryOpen,
      mediaGalleryThumbUri: mediaCapture.lastSavedUri ?? mediaGalleryThumbUri,
      onToggleMediaGallery: mediaGallerySupported ? () => {
        const next = !mediaGalleryOpen;
        if (next) {
          setStatusCardOpen(false);
          lingtuControl.setPanelOpen(false);
          lingtuControl.setPickingMap(false);
          voiceChat.setOpen(false);
          setLeftCategory('policy');
          setJointTempOpen(false);
          setJointParamsOpen(false);
          setFaultPanelOpen(false);
          setSpeedLimitExpanded(false);
          setBodyHeightPanelOpen(false);
        }
        setMediaGalleryOpen(next);
      } : undefined,
      mediaGalleryOverlay: mediaGalleryOpen ? (
        <MediaGalleryModal
          accentTone={accentTone}
          maxHeight={Math.max(220, Math.min(460, effectiveSafeHeight - 108))}
          maxWidth={Math.max(320, Math.min(760, effectiveSafeWidth - 36))}
          onClose={handleCloseMediaGallery}
          onItemsChanged={handleMediaGalleryItemsChanged}
          onNotice={showHudNotice}
          refreshToken={mediaCapture.mediaRevision}
        />
      ) : null,
      depthActive: depthModeActive,
      onToggleDepth: () => {
        const next = !depthModeActive;
        setDepthModeActive(next);
        if (next) {
          if (!dualCameraEnabled) {
            depthAutoEnabledDualRef.current = true;
            setDualCameraEnabled(true);
          }
        } else if (depthAutoEnabledDualRef.current) {
          depthAutoEnabledDualRef.current = false;
          setDualCameraEnabled(false);
        }
      },
      depthPreview: depthModeActive ? (
        <DepthSnapshotView
          host={videoProbeHost ?? (typeof __DEV__ !== 'undefined' && __DEV__ && typeof window !== 'undefined' && (window.location?.hostname === 'localhost' || window.location?.hostname === '127.0.0.1') ? '127.0.0.1' : null)}
          active={appActive && !leaving}
          fillContainer
        />
      ) : null,
      forwardDirection,
      onReverseDirection: toggleForwardDirection,
      jointTempOpen,
      onToggleJointTemp: () => {
        const next = !jointTempOpen;
        if (next) {
          setStatusCardOpen(false);
          setLeftCategory('policy');
          setBodyHeightPanelOpen(false);
          voiceChat.setOpen(false);
        }
        setJointTempOpen(next);
      },
      tempModuleKind,
      onTempModuleKindChange: setTempModuleKind,
      jointParamsOpen,
      onToggleJointParams: () => {
        const next = !jointParamsOpen;
        if (next) {
          setStatusCardOpen(false);
          setLeftCategory('policy');
          setBodyHeightPanelOpen(false);
          voiceChat.setOpen(false);
        }
        setJointParamsOpen(next);
      },
      selectedLegId,
      onSelectLegId: setSelectedLegId,
      faultPanelOpen,
      onToggleFaultPanel: () => {
        const next = !faultPanelOpen;
        if (next) {
          setStatusCardOpen(false);
          setLeftCategory('policy');
          setBodyHeightPanelOpen(false);
          voiceChat.setOpen(false);
        } else {
          faultDismissTrackerRef.current.dismissAll(aggregatedHudFaults, effectiveFaultDeviceKey);
          setFaultDismissRevision(n => n + 1);
        }
        setFaultPanelOpen(next);
      },
      voiceChatOpen: voiceChat.open,
      voiceChatStatusLabel: voiceChat.statusLabel,
      voiceChatActive: voiceChat.listening || voiceChat.busy || voiceChat.phase === 'speaking' || voiceChat.phase === 'awaiting' || Boolean(voiceChat.activeMove?.active),
      voiceChatLiveState: voiceChat.liveState,
      voiceChatEmotionLabel: voiceChat.emotionLabel,
      voiceChatQuietMode: voiceChat.quietMode,
      voiceChatPendingReminders: voiceChat.pendingRemindersCount,
      voiceChatConnected: voiceChat.phase !== 'disconnected' && voiceChat.phase !== 'unavailable',
      voiceChatWalkUnlocked: voiceChat.isXiaosuanMode && voiceChat.capabilitiesSupported && voiceChat.capabilities.modules.voice_walk,
      voiceChatActiveMove: voiceChat.activeMove,
      onToggleVoiceChat: () => {
        const next = !voiceChat.open;
        if (next) {
          setStatusCardOpen(false);
          lingtuControl.setPanelOpen(false);
          lingtuControl.setPickingMap(false);
          setLeftCategory('policy');
          setJointTempOpen(false);
          setJointParamsOpen(false);
          setFaultPanelOpen(false);
          setSpeedLimitExpanded(false);
          setBodyHeightPanelOpen(false);
        }
        voiceChat.setOpen(next);
      },
      onLockVoiceWalk: () => voiceChat.setCapabilityEnabled('voice_walk', false),
      onStartHoldVoice: voiceChat.onStartHoldVoice,
      onFinishHoldVoice: voiceChat.onFinishHoldVoice,
      onStopVoice: voiceChat.onCancelTurn,
      onBrakeMove: voiceChat.onBrakeMove,
      voiceChatPanel: voiceChat.open ? ControlVoiceChatPanel({
        controller: voiceChat,
        maxHeight: Math.max(144, effectiveSafeHeight - 140),
        onClose: () => voiceChat.setOpen(false),
        surfaceTone: 'dark',
        variant: 'wing',
      }) : null,
      lingtuModeLabel: (lingtuControl.available || lingtuControl.estopActive || lingtuControl.estopUnconfirmed) ? lingtuControl.modeLabel : undefined,
      lingtuModeTone: (lingtuControl.available || lingtuControl.estopActive || lingtuControl.estopUnconfirmed) ? lingtuControl.modeTone : undefined,
      lingtuPanelOpen: lingtuControl.available && lingtuControl.panelOpen,
      lingtuAvoidAvailable: Boolean(
        lingtuControl.available
        && lingtuControl.state
        && !lingtuControl.estopActive
        && lingtuControl.state.estopStateKnown !== false
        && !lingtuControl.estopUnconfirmed
        && (lingtuControl.state.mode === 'teleop' || lingtuControl.state.mode === 'teleop_avoid'),
      ),
      lingtuAvoidActive: lingtuControl.state?.mode === 'teleop_avoid',
      lingtuBusy: lingtuControl.busy || Boolean(lingtuControl.state?.switching),
      onToggleLingtuAvoid: lingtuControl.available ? () => { void lingtuControl.toggleAvoid(); } : undefined,
      lingtuControlBadge: lingtuControl.available
        ? (lingtuControl.controlBadge
          ?? (runtimeState?.controlOwner === 'this-device' ? { label: '手机手控', tone: 'ok' as const } : null))
        : null,
      lingtuControlCue: lingtuControl.available ? lingtuControl.controlCue : null,
      lingtuAvoidanceCue: lingtuControl.available ? lingtuNav.avoidanceCue : null,
      lingtuNavTaskBar: lingtuControl.available && lingtuNav.waypointMissionActive && lingtuNav.waypointMission ? (
        <View style={styles.lingtuNavHudPill} testID="lingtu-hud-nav-task-pill">
          <Pressable
            accessibilityRole="button"
            onPress={() => lingtuControl.setPickingMap(true)}
            style={styles.lingtuNavHudMain}
            testID="lingtu-hud-nav-open-map"
          >
            <View
              style={[
                styles.lingtuNavHudDot,
                lingtuNav.waypointMission.paused && styles.lingtuNavHudDotPaused,
              ]}
            />
            <Text numberOfLines={1} style={styles.lingtuNavHudText}>
              {lingtuNav.waypointMission.paused
                ? '多点已暂停'
                : lingtuNav.waypointMission.returningHome
                  ? (lingtuNav.waypointMission.remainingDistanceM > 0.1
                    ? `返航中 · 剩 ${lingtuNav.waypointMission.remainingDistanceM.toFixed(1)} m`
                    : '返航中')
                  : lingtuNav.waypointMission.dwellRemainingS > 0.1
                    ? `多点 ${lingtuNav.waypointMission.currentIndex + 1}/${lingtuNav.waypointMission.waypointCount} · 停 ${lingtuNav.waypointMission.dwellRemainingS.toFixed(0)}s`
                    : lingtuNav.waypointMission.waypointCount > 0
                      ? `多点 ${lingtuNav.waypointMission.currentIndex + 1}/${lingtuNav.waypointMission.waypointCount}${lingtuNav.waypointMission.remainingDistanceM > 0.1 ? ` · 剩 ${lingtuNav.waypointMission.remainingDistanceM.toFixed(1)} m` : ''}`
                      : '多点导航中'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => { void lingtuNav.skipWaypoint(); }}
            style={({ pressed }) => [styles.lingtuNavHudBtn, pressed && styles.pressed]}
            testID="lingtu-hud-nav-skip"
          >
            <Text style={styles.lingtuNavHudBtnText}>跳过</Text>
          </Pressable>
          {lingtuNav.waypointMission.paused ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => { void lingtuNav.resumeWaypointMission(); }}
              style={({ pressed }) => [styles.lingtuNavHudBtn, pressed && styles.pressed]}
              testID="lingtu-hud-nav-resume"
            >
              <Text style={styles.lingtuNavHudBtnText}>继续</Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => { void lingtuNav.pauseWaypointMission(); }}
              style={({ pressed }) => [styles.lingtuNavHudBtn, pressed && styles.pressed]}
              testID="lingtu-hud-nav-pause"
            >
              <Text style={styles.lingtuNavHudBtnText}>暂停</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={() => { void lingtuNav.cancelWaypointMission('operator_hud_cancel'); }}
            style={({ pressed }) => [styles.lingtuNavHudCancelBtn, pressed && styles.pressed]}
            testID="lingtu-hud-nav-cancel"
          >
            <Text style={styles.lingtuNavHudCancelText}>取消</Text>
          </Pressable>
        </View>
      ) : lingtuControl.available && lingtuNav.inspectionActive ? (
        <View style={styles.lingtuNavHudPill} testID="lingtu-hud-nav-task-pill">
          <Pressable
            accessibilityRole="button"
            onPress={() => lingtuControl.setPickingMap(true)}
            style={styles.lingtuNavHudMain}
            testID="lingtu-hud-nav-open-map"
          >
            <View
              style={[
                styles.lingtuNavHudDot,
                lingtuNav.inspectionStatus?.paused && styles.lingtuNavHudDotPaused,
              ]}
            />
            <Text numberOfLines={1} style={styles.lingtuNavHudText}>
              {lingtuNav.inspectionStatus?.paused
                ? '多点已暂停'
                : lingtuNav.inspectionStatus && lingtuNav.inspectionStatus.pointCount > 0
                  ? `多点导航 · ${lingtuNav.inspectionStatus.pointIndex + 1}/${lingtuNav.inspectionStatus.pointCount}`
                  : '多点导航中'}
            </Text>
          </Pressable>
          {lingtuNav.inspectionStatus?.paused ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => { void lingtuNav.resumeInspection(); }}
              style={({ pressed }) => [styles.lingtuNavHudBtn, pressed && styles.pressed]}
              testID="lingtu-hud-nav-resume"
            >
              <Text style={styles.lingtuNavHudBtnText}>继续</Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => { void lingtuNav.pauseInspection(); }}
              style={({ pressed }) => [styles.lingtuNavHudBtn, pressed && styles.pressed]}
              testID="lingtu-hud-nav-pause"
            >
              <Text style={styles.lingtuNavHudBtnText}>暂停</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={() => { void lingtuNav.cancelInspection('operator_hud_cancel'); }}
            style={({ pressed }) => [styles.lingtuNavHudCancelBtn, pressed && styles.pressed]}
            testID="lingtu-hud-nav-cancel"
          >
            <Text style={styles.lingtuNavHudCancelText}>取消</Text>
          </Pressable>
        </View>
      ) : lingtuControl.available && lingtuNav.taskActive ? (
        <View style={styles.lingtuNavHudPill} testID="lingtu-hud-nav-task-pill">
          <Pressable
            accessibilityRole="button"
            onPress={() => lingtuControl.setPickingMap(true)}
            style={styles.lingtuNavHudMain}
            testID="lingtu-hud-nav-open-map"
          >
            <View
              style={[
                styles.lingtuNavHudDot,
                lingtuNav.navStatus?.taskState === 'PAUSED' && styles.lingtuNavHudDotPaused,
              ]}
            />
            <Text numberOfLines={1} style={styles.lingtuNavHudText}>
              {lingtuNav.navStatus?.taskState === 'PAUSED'
                ? '导航已暂停'
                : lingtuNav.navStatus?.taskState === 'PLANNING'
                  ? '路径规划中'
                  : lingtuNav.navStatus?.taskState === 'RECOVERING'
                    ? '绕障恢复中'
                    : lingtuNav.navStatus?.remainingDistanceM != null
                      ? `导航中 · 剩 ${lingtuNav.navStatus.remainingDistanceM.toFixed(1)} m`
                      : '自主导航中'}
            </Text>
          </Pressable>
          {lingtuNav.navStatus?.taskState === 'PAUSED' ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => { void lingtuNav.resumeTask(); }}
              style={({ pressed }) => [styles.lingtuNavHudBtn, pressed && styles.pressed]}
              testID="lingtu-hud-nav-resume"
            >
              <Text style={styles.lingtuNavHudBtnText}>继续</Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => { void lingtuNav.pauseTask(); }}
              style={({ pressed }) => [styles.lingtuNavHudBtn, pressed && styles.pressed]}
              testID="lingtu-hud-nav-pause"
            >
              <Text style={styles.lingtuNavHudBtnText}>暂停</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={() => { void lingtuNav.cancelTask('operator_hud_cancel'); }}
            style={({ pressed }) => [styles.lingtuNavHudCancelBtn, pressed && styles.pressed]}
            testID="lingtu-hud-nav-cancel"
          >
            <Text style={styles.lingtuNavHudCancelText}>取消</Text>
          </Pressable>
        </View>
      ) : lingtuControl.available && lingtuNav.exploring ? (
        <View style={styles.lingtuNavHudPill} testID="lingtu-hud-nav-task-pill">
          <Pressable
            accessibilityRole="button"
            onPress={() => lingtuControl.setPickingMap(true)}
            style={styles.lingtuNavHudMain}
            testID="lingtu-hud-nav-open-map"
          >
            <View style={styles.lingtuNavHudDot} />
            <Text numberOfLines={1} style={styles.lingtuNavHudText}>
              {lingtuNav.explorationStatus?.frontierCount != null
                ? `探索中 · 前沿 ${lingtuNav.explorationStatus.frontierCount}`
                : '自主探索中'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => { void lingtuNav.stopExploration('operator_hud_stop'); }}
            style={({ pressed }) => [styles.lingtuNavHudCancelBtn, pressed && styles.pressed]}
            testID="lingtu-hud-explore-stop"
          >
            <Text style={styles.lingtuNavHudCancelText}>停止</Text>
          </Pressable>
        </View>
      ) : null,
      lingtuLocalizationLabel: lingtuControl.localization?.label ?? null,
      lingtuLocalizationTone: lingtuControl.localization?.tone ?? 'idle',
      onToggleLingtuPanel: lingtuControl.available ? () => {
        const next = !lingtuControl.panelOpen;
        if (next) {
          setStatusCardOpen(false);
          setMediaGalleryOpen(false);
          setLeftCategory('policy');
          setJointTempOpen(false);
          setJointParamsOpen(false);
          setFaultPanelOpen(false);
          setSpeedLimitExpanded(false);
          setBodyHeightPanelOpen(false);
          voiceChat.setOpen(false);
        }
        lingtuControl.setPanelOpen(next);
      } : undefined,
      lingtuPanel: (lingtuControl.available || lingtuControl.estopActive || lingtuControl.estopUnconfirmed) ? (
        <LingtuModePanel
          accentTone={accentTone}
          controller={lingtuControl}
          defaultExpanded={false}
          maxHeight={Math.max(180, effectiveSafeHeight - 110)}
          onClose={() => lingtuControl.setPanelOpen(false)}
        />
      ) : null,
      lingtuMapPickerOpen: lingtuMapPickerActive,
      onCloseLingtuMapPicker: handleSwapMapToFpv,
      lingtuMiniMapVisible,
      lingtuMiniMapTitle: '3D 地图',
      lingtuMiniMapStatus,
      lingtuMiniMapSummary,
      lingtuMiniMapPreview: lingtuMiniMapCloud ? (
        <PointCloudMapView
          cameraPreset="top"
          followRobot
          goalMarker={lingtuNav.activePath.goal ?? null}
          paletteMode={resolveControlPaletteMode(visualTheme)}
          plannedPath={lingtuNav.activePath.points.length >= 2 ? {
            points: lingtuNav.activePath.points,
            localPoints: lingtuNav.activePath.localPoints,
            mode: 'active',
          } : null}
          pointCloud={lingtuMiniMapCloud}
          robotPose={lingtuNavRobotPose}
          viewportMode="mini"
        />
      ) : null,
      onExpandLingtuMap: handleExpandLingtuMap,
      visualTheme,
      onToggleVisualTheme: handleToggleVisualTheme,
      lingtuMapPickerOverlay: lingtuMapPickerActive ? (
        <LingtuMapPickerModal
          accentTone={accentTone}
          controller={lingtuControl}
          navController={lingtuNav}
          safetySummary={lingtuMapSafetySummary}
          fullScreen
          maxHeight={effectiveSafeHeight}
          maxWidth={effectiveSafeWidth}
          onClose={handleSwapMapToFpv}
          safeInsets={landscapeSafeInsets}
          {...lingtuMapModalThemeProps}
        />
      ) : null,
      showVirtualDiscControls,
      onToggleVirtualDiscControls: toggleVirtualDiscControls,
      bodyHeightPanelOpen,
      onToggleBodyHeightPanel: toggleBodyHeightPanel,
      bodyHeight,
      bodyHeightDraftM,
      bodyHeightBusy,
      bodyHeightError,
      bodyHeightMoving,
      bodyHeightLeased,
      bodyHeightStanding,
      onSetBodyHeightMode: onSetBodyHeightMode ? handleSetBodyHeightMode : undefined,
      onPreviewBodyHeight: setBodyHeightDraftM,
      onCommitBodyHeight: onSetBodyHeight ? handleCommitBodyHeight : undefined,
      joints: runtimeState?.joints,
      hudNotice,
      joystick: showVirtualDiscControls && configuredJoystickLayout.usable && !joystickSettingsOpen && !inputSettingsOpen ? <ControlJoystickPair
        key={offlinePreview ? 'offline-preview' : 'control'}
        disabled={joystickDisabled}
        onBlockedPress={selectedInputSource === 'touch' && !offlinePreview && manualControlBlockedReason && !operationInFlight && !passiveFeedbackSuppressed && manualControlBlockedReason !== activeOperationFeedback
          ? () => showHudNotice(manualControlBlockedReason)
          : undefined}
        floating
        reserveCenterForBackdrop={!(videoPresentation?.phase === 'receiving' || effectiveRearVideo?.phase === 'receiving')}
        showVisuals={selectedInputSource === 'touch'}
        variant="glass"
        onCancel={offlinePreview ? cancelPreview : handleCancel}
        gap={immersiveJoystickGap}
        left={mirroredSticks ? turnStickSpec : driveStickSpec}
        resetKey={resetKey}
        right={mirroredSticks ? driveStickSpec : turnStickSpec}
        showLabels={false}
        size={immersiveJoystickSize}
        layout={configuredJoystickLayout}
        touchAreaHeight={configuredHeight}
        touchAreaWidth={configuredWidth}
      /> : null,
      stickFrameStyle: { top: hudStickTop, bottom: hudStickBottom, left: 16, right: 16 },
      joystickSize: configuredJoystickLayout.usable ? configuredJoystickLayout.left.size : immersiveJoystickSize,
      stageWidth: effectiveViewportWidth || width,
      stageHeight: immersiveCanvasHeight || height,
      safeInsets: landscapeSafeInsets,
      previewSafeAreaGuides,
      standbyScene,
      standbyPrefsReady: controlPrefsLoaded,
      standbyPaused: !appActive || leaving,
      standbyDeferMountMs: hadLiveVideoRef.current ? 2500 : 0,
      accentTone,
      alertsEnabled: hudAlertsEnabled,
      onStickFrameLayout: handleStickArea,
      video: !mediaGalleryOpen && (videoPresentation || videoFrame) ? (
        <ControlVideoSurface
          presentation={videoPresentation}
          surface={primaryCamera === 'front' ? videoFrame : (useProbeFallback ? videoFrame : (videoPipSurface ?? videoFrame))}
          active={appActive && !leaving}
          onInterrupted={handleCancel}
          backgroundColor="transparent"
          statusColor="#CFCFCF"
        />
      ) : null,
      videoReceiving: videoPresentation?.phase === 'receiving',
      rearVideo: !mediaGalleryOpen && (effectiveRearVideo || effectiveRearSurface || rearVideoMainSurface) ? (
        <ControlVideoSurface
          presentation={effectiveRearVideo}
          surface={primaryCamera === 'rear' ? (rearVideoMainSurface ?? effectiveRearSurface) : effectiveRearSurface}
          active={appActive && !leaving}
          onInterrupted={() => { }}
          backgroundColor="transparent"
          statusColor="#CFCFCF"
        />
      ) : null,
      rearVideoReceiving: effectiveRearVideo?.phase === 'receiving',
      feedback: activeOperationFeedback,
      confirmation: renderImmersiveIntent(),
    })}
  </View>;

  const renderImmersiveSurface = () => <View style={[styles.immersiveSurface, { backgroundColor: glass.canvas, height: immersiveCanvasHeight }]} testID="control-immersive-surface">
    <ControlGlassTarget ref={glass.target} pointerEvents="none" style={styles.immersiveMedia} testID="control-media-stage">
      <View style={[styles.immersiveVideoPane, { backgroundColor: glass.canvas }]} testID="control-video-pane">
        <ControlVideoSurface presentation={video} surface={videoSurface} active={(allowInteractionPreview || appActive) && !leaving} onInterrupted={handleCancel} statusTop={mediaStatusTop} statusColor={mediaStatusColor} />
      </View>
    </ControlGlassTarget>
    <LinearGradient pointerEvents="none" colors={['rgba(12,12,12,0.38)', 'transparent', 'rgba(12,12,12,0.52)']} locations={[0, .4, 1]} style={StyleSheet.absoluteFill} />
    {settingsMenuOpen ? <View pointerEvents="none" testID="control-settings-background" style={[StyleSheet.absoluteFill, { backgroundColor: controlSettingsColors.canvas }]} /> : null}
    {renderControlHeader()}
    {postureMenuOpen ? <>
      <Pressable testID="control-posture-dismiss" accessibilityRole="button" accessibilityLabel="关闭姿态菜单" onPress={handleCancel} style={styles.modeMenuDismiss} />
      <ControlPanelMotion testID="control-posture-menu" style={[styles.modeMenu, { top: 24 + hudHeaderHeight, backgroundColor: hudSurface, borderColor: hudBorder }]}>
        {glass.backdrop()}
        {(['stand', 'sit'] as const).map(action => {
          const readiness = getControlOperationReadiness({
            action, readiness: operationReadiness, callbacks: operationCallbacks,
            runtimeState, foreground: appActive, leaving, inFlight: operationInFlight !== null
          });
          const selected = runtimeState?.controlLink === 'connected' && runtimeState.posture === (action === 'stand' ? 'standing' : 'sitting');
          const disabled = !readiness.ready || selected;
          return <Pressable key={action} testID={`control-posture-${action}`} accessibilityRole="button"
            accessibilityLabel={controlOperationLabels[action]} accessibilityHint={readiness.blockedReason}
            accessibilityState={{ disabled, selected }} disabled={disabled}
            onPress={() => { setPostureMenuOpen(false); runOperation(action, renderGeneration); }}
            style={[styles.modeMenuOption, { backgroundColor: selected ? appearance.action : 'transparent' }]}>
            <Text style={[styles.label, { color: selected ? appearance.actionInk : disabled ? hudHeaderMuted : hudHeaderInk }]}>{controlOperationLabels[action]}</Text>
          </Pressable>;
        })}
        {renderMotorToggle()}
      </ControlPanelMotion>
    </> : null}
    {settingsMenuOpen ? renderControlSettings({
      width: effectiveSafeWidth, height: effectiveSafeHeight, category: settingsCategory,
      onCategory: next => {
        leaveFirmwareSubview(() => {
          setSettingsSubview('tabs');
          setSettingsCategory(next);
          if (normalizeSettingsCategory(next) === '机器狗维护' && gestureLinkReady && robotGestures.length === 0 && !gestureListUnimplemented) {
            refreshGestureCatalog();
          }
        });
      },
      subview: settingsSubview,
      subviewTitle: settingsSubview === 'firmware' ? '固件更新' : settingsSubview === 'privacy' ? '数据与隐私' : settingsSubview === 'zeroing' ? '电机标零教程' : '设置',
      subviewHeaderAccessory: settingsSubview === 'firmware'
        ? <FirmwareHeaderSteps
          disabled={firmwareUpdateBusy}
          onSelectStep={setFirmwareWizardStep}
          step={firmwareWizardStep}
          stepOneDone={firmwareStepOneReady}
        />
        : null,
      onBackSubview: () => leaveFirmwareSubview(() => { setFirmwareWizardStep('firmware'); setSettingsSubview('tabs'); }),
      subviewContent: settingsSubview === 'firmware'
        ? <FirmwareUpdateScreen
          embedded
          deviceName={robotName}
          robotHost={firmwareUpdateHost ?? null}
          connectionEpoch={firmwareConnectionEpoch ?? null}
          wizardStep={firmwareWizardStep}
          onWizardStepChange={setFirmwareWizardStep}
          onStepOneReadyChange={setFirmwareStepOneReady}
          onBusyChange={setFirmwareUpdateBusy}
          onEnterSafeState={onEnterFirmwareSafeState}
          onQuickConnectRobot={handleQuickConnectFirmwareRobot}
          onBack={handleFirmwareBack}
        />
        : null,
      snapshot: settingsSnapshot, overlay: showTelemetry,
      standbyScene,
      onSelectStandbyScene: next => {
        setStandbyScene(next);
        updateControlPrefs({ standbyScene: next });
      },
      accentTone,
      onChangeAccentTone: next => {
        setAccentTone(next);
        updateControlPrefs({ accentTone: next });
      },
      showVirtualDiscControls,
      onToggleVirtualDiscControls: toggleVirtualDiscControls,
      onOverlay: () => setShowTelemetry(value => !value), onClose: () => leaveFirmwareSubview(handleCancel),
      onLayout: openJoystickSettings, onInput: g20Controller ? openInputSettings : undefined,
      onConnection: onOpenConnection || onOpenConnectionDiagnostics ? () => openView(onOpenConnection || onOpenConnectionDiagnostics) : undefined,
      onDiagnostics: onOpenJointStatus || onOpenConnectionDiagnostics ? () => openView(onOpenJointStatus || onOpenConnectionDiagnostics) : undefined,
      onOpenFirmwareUpdate: onOpenFirmwareUpdate ? () => { setFirmwareWizardStep('firmware'); setSettingsSubview('firmware'); } : undefined,
      firmwareUpdateBadge,
      onPostures: () => { handleCancel(); if (observingPhysical) g20Gate.current.setEnabled(true, g20Controller?.captureFence); setPostureMenuOpen(true); },
      onPolicy: () => { handleCancel(); policySelectionRef.current = operationGeneration.current; setPolicySelection(operationGeneration.current); },
      ownerLabel: controlOwnerLabel,
      lease: controlSession ? renderControlLease(true) : null,
      robotName, connected: immersiveConnectionReady, endpointLabel: directConnection?.endpointLabel,
      runtimeState, inputSource: selectedInputSource,
      videoLabel: allowInteractionPreview ? '静态设计画面' : ({ unconfigured: '未配置', connecting: '连接中', receiving: '接收中', stalled: '已中断', error: '连接失败' } as const)[video?.phase ?? 'unconfigured'],
      recordingActive: mediaCapture.recordingActive,
      recordingDurationLabel: mediaCapture.recordingDurationLabel,
      mediaStatusLabel: mediaCapture.mediaStatusLabel,
      mediaStorageLabel: mediaCapture.storageTargetLabel,
      mediaLastSavedLabel: mediaCapture.lastSavedLabel,
      onToggleRecord: () => { void mediaCapture.toggleRecording(); },
      onCapturePhoto: () => { void mediaCapture.capturePhoto(); },
      gestures: displayedGestures,
      gestureCategory,
      onGestureCategoryChange: setGestureCategory,
      selectedGestureName,
      onSelectGesture: setSelectedGestureName,
      gestureGifPreview,
      onToggleGestureGifPreview: () => setGestureGifPreview(prev => !prev),
      gestureReady: effectiveGestureReady,
      gestureHint: effectiveGestureHint,
      onPlayGesture: name => {
        if (effectiveGestureReady && syncedGestureNames.has(name)) {
          runFromSettings('playGesture', name);
        }
      },
      dogVolumePercent: voiceChat.isXiaosuanMode ? (voiceChat.dogVolume ?? soundVolumePercent) : undefined,
      onChangeDogVolume: voiceChat.isXiaosuanMode ? voiceChat.onSetDogVolume : undefined,
      dogQuietMode: voiceChat.isXiaosuanMode ? voiceChat.quietMode : undefined,
      onToggleDogQuietMode: voiceChat.isXiaosuanMode ? voiceChat.onToggleQuietMode : undefined,
      dogSoundConfig: voiceChat.isXiaosuanMode ? (voiceChat.soundConfig ?? null) : null,
      dogSoundConfigBusy: voiceChat.isXiaosuanMode ? Boolean(voiceChat.soundConfigBusy) : false,
      onUpdateDogSoundConfig: voiceChat.isXiaosuanMode && voiceChat.soundConfig && voiceChat.onUpdateSoundConfig
        ? (patch) => {
          void voiceChat.onUpdateSoundConfig(patch).then(ok => {
            if (mountedRef.current) showHudNotice(ok ? '提示音已更新' : '设置失败');
          });
        }
        : undefined,
      onPreviewDogEarcon: voiceChat.isXiaosuanMode && voiceChat.soundConfig && voiceChat.onPreviewEarcon
        ? (earconId) => {
          triggerControlHaptic('confirm');
          if (dogEarconTimerRef.current) clearTimeout(dogEarconTimerRef.current);
          setActiveDogEarconId(earconId);
          dogEarconTimerRef.current = setTimeout(() => {
            dogEarconTimerRef.current = null;
            if (mountedRef.current) setActiveDogEarconId(null);
          }, 900);
          void voiceChat.onPreviewEarcon(earconId).then(ok => {
            if (mountedRef.current) showHudNotice(ok ? '已试听' : '试听失败');
          });
        }
        : undefined,
      activeDogEarconId,
    }) : null}
    {renderImmersiveAuthority()}
    {showTelemetry && !settingsMenuOpen ? <View pointerEvents="none" testID="control-telemetry-center" style={styles.referenceCenterTelemetry}>{renderImmersiveTelemetry()}</View> : null}
    <View onLayout={handleStickArea} pointerEvents={settingsMenuOpen || !showVirtualDiscControls ? 'none' : 'auto'} style={[styles.immersiveSticks, { top: immersiveTopInset, bottom: stickBottomInset, opacity: settingsMenuOpen || !showVirtualDiscControls ? 0 : 1, transform: [{ translateY: immersiveCanvasHeight * .022 }] }]} testID="control-immersive-sticks">
      {showVirtualDiscControls && configuredJoystickLayout.usable ? <ControlJoystickPair
        key={offlinePreview ? 'offline-preview' : 'control'}
        disabled={joystickDisabled}
        floating
        showVisuals={showLandscapeJoystickVisuals}
        variant="glass"
        backdrop={glass.backdrop()}
        onCancel={offlinePreview ? cancelPreview : handleCancel}
        gap={immersiveJoystickGap}
        left={{ axis: 'xy', label: '移动', onActiveChange: offlinePreview ? active => previewTouchActive('drive', active) : active => touchActive('drive', active), onChange: offlinePreview ? handleOfflinePreviewDrive : productionInput || developmentInput ? handleDrive : ignoreLocalInput, onSample: !offlinePreview && productionInput ? handleDrive : undefined, testID: 'control-drive-stick' }}
        resetKey={resetKey}
        right={{ axis: 'x', label: '转向', onActiveChange: offlinePreview ? active => previewTouchActive('turn', active) : active => touchActive('turn', active), onChange: offlinePreview ? handleOfflinePreviewTurn : productionInput || developmentInput ? handleTurn : ignoreLocalInput, onSample: !offlinePreview && productionInput ? handleTurn : undefined, testID: 'control-turn-stick' }}
        showLabels={false}
        size={immersiveJoystickSize}
        layout={configuredJoystickLayout}
        touchAreaHeight={configuredHeight}
        touchAreaWidth={configuredWidth}
      /> : null}
    </View>
    {!settingsMenuOpen ? <>
      <View style={styles.referenceActionDock} testID="control-action-dock">
        {glass.backdrop()}
        {renderMinimalAction('stand')}
        {renderMinimalAction('sit')}
      </View>
      {showPlanning ? <Pressable testID="control-open-map" accessibilityRole="button" accessibilityLabel="地图" disabled={!onOpenMap} onPress={() => openView(onOpenMap)} style={[styles.referenceMap, styles.referenceCornerAction]}><Ionicons name="map-outline" size={24} color={hudHeaderInk} /><Text style={[styles.referenceCornerLabel, { color: hudHeaderInk }]}>地图</Text></Pressable> : null}
      <Pressable testID="control-open-more" accessibilityLabel="更多设置" accessibilityRole="button" accessibilityState={{ expanded: settingsMenuOpen }} onPress={() => {
        physicalContext.current.allowed = false; handleCancel(); if (observingPhysical) g20Gate.current.setEnabled(true, g20Controller?.captureFence);
        settingsMenuRef.current = true; setSettingsCategory('操控'); setSettingsMenuOpen(true);
      }} style={[styles.referenceSettings, styles.referenceCornerAction]}><Ionicons name="settings-outline" size={25} color={hudHeaderInk} /><Text style={[styles.referenceCornerLabel, { color: hudHeaderInk }]}>设置</Text></Pressable>
    </> : null}
    {operationFeedback ? <View pointerEvents="none" style={[styles.immersiveFeedback, { width: feedbackWidth, transform: [{ translateX: -feedbackWidth / 2 }], bottom: baseActionDockInset + 8, backgroundColor: hudSurface, borderColor: hudBorder }]} testID="control-operation-feedback">
      <Text accessibilityLiveRegion={operationFeedbackIsError ? 'assertive' : 'polite'} style={[styles.immersiveToolbarText, { color: operationFeedbackIsError ? colors.dangerText : appearance.secondary, textAlign: 'center' }]}>{operationFeedback}</Text>
    </View> : null}
    {renderImmersiveIntent()}
  </View>;

  if (joystickSettingsOpen && !cameraHud) return <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safe, { backgroundColor: controlSetupAppearance.canvas }]}>
    <ControlSetupPage title="摇杆布局" onBack={closeJoystickSettings} header={isLandscape ? renderControlHeader(closeJoystickSettings) : undefined} media={{ presentation: video, surface: videoSurface, active: appActive && !leaving, onInterrupted: handleCancel }}>
      {renderLayoutEditor(false)}
    </ControlSetupPage>
  </SafeAreaView>;
  if (inputSettingsOpen && g20Controller && !cameraHud) return <G20InputPanel
    header={isLandscape ? renderControlHeader(closeInputSettings) : undefined} media={{ presentation: video, surface: videoSurface, active: appActive && !leaving, onInterrupted: handleCancel }}
    state={g20Controller.state} source={selectedInputSource}
    onStart={() => { handleStartG20(true); }}
    onStop={() => { handleStopG20(true); }}
    onBeginCalibration={() => { restorePhysicalOnResumeRef.current = false; handleCancel(); g20Controller.beginCalibration(); }}
    onApplyDefaultPreset={() => { handleCancel(); g20Controller.applyDefaultPreset?.(); }}
    onLearnAxis={axis => { handleCancel(); g20Controller.learnAxis(axis); }}
    onLearnButton={action => { handleCancel(); g20Controller.learnButton(action); }}
    onFinishCalibration={() => { handleCancel(); g20Controller.finishCalibration(); }}
    onClearCalibration={() => { restorePhysicalOnResumeRef.current = false; handleCancel(); g20Controller.clearCalibration(); }}
    onSourceChange={setInputSource} onClose={closeInputSettings}
  />;
  return (
    <SafeAreaView edges={landscapeImmersiveStage && cameraHud ? [] : (__DEV__ && developmentInput ? ['left', 'right'] : ['top', 'left', 'right', 'bottom'])} style={[styles.safe, { backgroundColor: landscapeImmersiveStage ? 'transparent' : appearance.canvas }]}>
      <View onLayout={handleLayout} onTouchCancel={handleRootTouchCancel} style={styles.viewport} testID="control-surface">
        {landscapeImmersiveStage ? cameraHud && !postureMenuOpen ? renderCameraHud() : renderImmersiveSurface() : <ScrollView
          contentContainerStyle={[styles.content, { paddingHorizontal: layout.horizontalPadding }]}
          contentInsetAdjustmentBehavior="automatic"
          scrollEnabled={!anyJoystickActive}
          showsVerticalScrollIndicator={false}
          style={styles.scroll}
        >
          <View style={styles.header}>
            <Pressable
              accessibilityLabel="返回" accessibilityRole="button" onPress={handleBack}
              style={({ pressed }) => [styles.back, pressed && styles.pressed]} testID="control-back"
            ><Ionicons color={colors.inkSoft} name="arrow-back" size={22} /></Pressable>
            <View style={styles.identity}>
              <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>{robotName}</Text>
              <Text style={[styles.caption, { color: colors.muted }]}>{robotType}</Text>
            </View>
            <Pressable
              accessibilityLabel={voiceChat.open ? '收起语音对话' : '打开语音对话'}
              accessibilityRole="button"
              accessibilityState={{ expanded: voiceChat.open, selected: voiceChat.open }}
              onPress={() => voiceChat.toggleOpen()}
              style={styles.back}
              testID="control-portrait-voice-toggle"
            >
              <Ionicons
                color={voiceChat.open ? appearance.blueInk : colors.ink}
                name={voiceChat.open ? 'chatbubble-ellipses' : 'chatbubble-ellipses-outline'}
                size={22}
              />
              {voiceChat.phase !== 'disconnected' && voiceChat.phase !== 'unavailable' ? (
                <View
                  style={[
                    styles.portraitVoiceDot,
                    {
                      backgroundColor:
                        voiceChat.phase === 'listening'
                          ? '#34D399'
                          : voiceChat.phase === 'speaking'
                            ? '#34D399'
                            : voiceChat.phase === 'thinking'
                              ? '#F59E0B'
                              : voiceChat.quietMode
                                ? '#F59E0B'
                                : '#34D399',
                    },
                  ]}
                  testID="control-portrait-voice-dot"
                />
              ) : null}
            </Pressable>
            <Pressable accessibilityLabel="摇杆布局设置" accessibilityRole="button" onPress={openJoystickSettings} style={styles.back} testID="control-open-joystick-layout"><Ionicons color={colors.ink} name="resize-outline" size={22} /></Pressable>
            {g20Controller ? <Pressable accessibilityLabel="遥控器输入设置" accessibilityRole="button" onPress={openInputSettings} style={styles.back} testID="control-open-input">
              <Ionicons color={colors.ink} name="game-controller-outline" size={22} />
            </Pressable> : null}
            <Pressable
              accessibilityLabel="设备连接" accessibilityRole="button"
              accessibilityState={{ disabled: !(onOpenConnection || onOpenConnectionDiagnostics) }}
              disabled={!(onOpenConnection || onOpenConnectionDiagnostics)}
              onPress={() => openView(onOpenConnection || onOpenConnectionDiagnostics)}
              style={({ pressed }) => [styles.connection, pressed && styles.pressed]} testID="control-open-connection"
            >
              <Text style={[styles.label, { color: connected && !directConnection ? colors.successText : colors.muted }]}>{connected ? '已连接' : reconnecting ? '连接中…' : '未连接'}</Text>
              <Text style={[styles.caption, { color: colors.muted }]}>{batteryLabel}</Text>
              <Text style={[styles.caption, { color: appearance.blueInk }]}>连接机器狗</Text>
            </Pressable>
          </View>

          {voiceChat.open ? (
            <View style={{ marginBottom: 12 }}>
              {ControlVoiceChatPanel({
                controller: voiceChat,
                maxHeight: Math.max(176, Math.min(240, Math.round(height * 0.3))),
                onClose: () => voiceChat.setOpen(false),
                surfaceTone: isDark ? 'dark' : 'light',
                variant: 'card',
              })}
            </View>
          ) : null}
          {directConnection ? <View style={styles.statusSummary} testID="control-direct-connection">
            <Text style={[styles.label, { color: colors.ink }]}>{directConnection.endpointLabel}</Text>
            <Text accessibilityLiveRegion="polite" style={[styles.caption, { color: colors.muted }]}>{directConnection.summary}</Text>
          </View> : null}
          <View style={styles.statusSummary} testID="control-runtime-summary">
            <Text style={[styles.caption, { color: colors.muted }]}>{controlOwnerLabel}</Text>
            {postureLabel ? <Text style={[styles.caption, { color: colors.muted }]}>{postureLabel}</Text> : null}
            {motorLabel ? <Text style={[styles.caption, { color: colors.muted }]}>{motorLabel}</Text> : null}
            <Pressable accessibilityRole="button" accessibilityLabel={statusDetailsExpanded ? '收起状态详情' : '展开状态详情'} onPress={() => setStatusDetailsExpanded(value => !value)} style={styles.statusDetailsButton} testID="control-status-details">
              <Text style={[styles.caption, { color: appearance.blueInk }]}>{statusDetailsExpanded ? '收起' : '状态详情'}</Text>
              <Ionicons color={appearance.blueInk} name={statusDetailsExpanded ? 'chevron-up' : 'chevron-down'} size={16} />
            </Pressable>
          </View>
          {statusDetailsExpanded ? <View style={styles.statusSummary}>
            {statusSummary.map(status => <Text key={status} style={[styles.caption, { color: colors.muted }]}>{status}</Text>)}
          </View> : null}
          {statusDetailsExpanded ? <View style={styles.statusGrid} testID="control-status-grid">
            {statusItems.map(item => <View key={item.id} style={[styles.statusCell, { backgroundColor: appearance.surface }]}>
              <Text style={[styles.statusCellLabel, { color: colors.muted }]}>{item.label}</Text>
              <Text style={[styles.statusCellValue, { color: colors.ink }]}>{item.value}</Text>
            </View>)}
          </View> : null}
          {(videoPresentation && videoPresentation.phase !== 'unconfigured') || videoFrame ? (
            <View style={styles.portraitVideoStage} testID="control-portrait-video">
              <ControlVideoSurface
                presentation={videoPresentation}
                surface={videoFrame}
                active={appActive && !leaving}
                onInterrupted={handleCancel}
                backgroundColor="#121212"
                statusColor="#CFCFCF"
              />
            </View>
          ) : null}
          <View style={[styles.integrationCard, layout.useColumns && styles.integrationCardCompact, { backgroundColor: appearance.surface }]} testID="control-brainstem-readiness">
            <View style={styles.integrationHeading}>
              <View style={styles.integrationHeadingCopy}>
                <Text accessibilityRole="header" style={[styles.label, { color: colors.ink }]}>控制连接</Text>
                <Text style={[styles.caption, { color: colors.muted }]}>{integration.controlReady ? '已就绪' : '尚未就绪'}</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={integrationExpanded ? '收起连接详情' : '展开连接详情'} onPress={() => setIntegrationExpanded(value => !value)} style={styles.integrationDetailsButton} testID="control-brainstem-details">
                <Text style={[styles.caption, { color: appearance.blueInk }]}>{integrationExpanded ? '收起' : '详情'}</Text>
                <Ionicons color={integration.controlReady ? colors.successText : colors.muted} name={integration.controlReady ? 'checkmark-circle-outline' : integrationExpanded ? 'chevron-up' : 'lock-closed-outline'} size={18} />
              </Pressable>
            </View>
            {integrationExpanded ? <Text style={[styles.caption, { color: colors.muted }]}>{integration.controlBlockedReason}</Text> : null}
            {integrationExpanded ? <View style={styles.integrationPills}>
              {integration.gates.map(gate => {
                const color = gate.state === 'ready' ? colors.successText : gate.state === 'pending' ? '#A06E18' : colors.muted;
                return <View key={gate.id} style={[styles.integrationPill, { backgroundColor: colors.background }]}>
                  <View style={[styles.integrationDot, { backgroundColor: color }]} />
                  <Text style={[styles.caption, { color }]}>{gate.label}</Text>
                </View>;
              })}
            </View> : null}
          </View>
          <View style={[styles.workspace, layout.useColumns && styles.columns, { gap: layout.sectionGap }]} testID="control-workspace">
            {renderWorkspacePane('operations', layout.operationsPanelWidth, <>
              <View style={[styles.operationHeader, { width: layout.operationGroupWidth, backgroundColor: appearance.surface }]} testID="control-action-header">
                <View style={styles.operationHeaderCopy}>
                  <Text accessibilityRole="header" style={[styles.label, { color: colors.ink }]}>动作区</Text>
                </View>
                <View style={styles.operationHeaderActions}>
                  <Pressable accessibilityRole="button" accessibilityLabel={actionReasonsExpanded ? '隐藏动作不可用原因' : '查看动作不可用原因'} onPress={() => setActionReasonsExpanded(value => !value)} style={styles.collapseButton} testID="control-action-reasons">
                    <Text style={[styles.caption, { color: appearance.blueInk }]}>{actionReasonsExpanded ? '隐藏详情' : '详情'}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={actionsExpanded ? '收起动作区' : '展开动作区'} onPress={() => setActionsExpanded(value => !value)} style={styles.collapseButton} testID="control-action-collapse">
                    <Text style={[styles.caption, { color: appearance.blueInk }]}>{actionsExpanded ? '收起' : '展开'}</Text>
                    <Ionicons color={appearance.blueInk} name={actionsExpanded ? 'chevron-up' : 'chevron-down'} size={18} />
                  </Pressable>
                </View>
              </View>
              {controlSession ? renderControlLease() : null}
              {controlSession?.error ? <Text accessibilityLiveRegion="polite" style={[styles.caption, { color: colors.dangerText }]}>{controlSession.error}</Text> : null}
              {!visibleConfirmation && !selectingPolicy && actionsExpanded ? <>
                <View style={[styles.operationGroups, { gap: layout.sectionGap }]} testID="control-operation-groups">
                  {visibleOperationGroups.map(group => <View key={group.title} style={[styles.operationGroup, layout.useColumns && styles.operationGroupCompact, { width: layout.operationGroupWidth, backgroundColor: appearance.surface }]}>
                    <Text accessibilityRole="header" style={[styles.label, { color: colors.ink }]}>{group.title}</Text>
                    <View style={[styles.operationRows, layout.useColumns && styles.operationActionsRow]}>
                      {group.actions.map(action => {
                        const readiness = action !== 'stop' && (visibleConfirmation || selectingPolicy)
                          ? { ready: false, blockedReason: '请先确认或取消当前操作。' }
                          : getControlOperationReadiness({ action, readiness: operationReadiness, callbacks: operationCallbacks, runtimeState, foreground: appActive, leaving, inFlight: action === 'stop' ? false : operationInFlight !== null });
                        const state = operationStateFor(action, readiness);
                        const statusBusy = ['submitted', 'accepted', 'executing'].includes(state.status);
                        const disabled = action === 'stop' ? !readiness.ready : (!readiness.ready || statusBusy);
                        const detail = state.detail ?? readiness.blockedReason;
                        return <View key={action} style={[styles.operationRow, layout.useColumns && styles.operationCell]}>
                          <Pressable accessibilityLabel={controlOperationLabels[action]} accessibilityRole="button"
                            accessibilityHint={detail} accessibilityState={{ disabled, busy: statusBusy }} disabled={disabled}
                            onPress={() => runOperation(action, renderGeneration)} testID={`control-action-${action}`}
                            style={({ pressed }) => [styles.operationButton, layout.useColumns && styles.operationButtonCompact, { backgroundColor: readiness.ready && !statusBusy ? appearance.action : colors.background }, pressed && styles.pressed]}>
                            <Text style={[styles.label, { color: readiness.ready && !statusBusy ? appearance.actionInk : colors.muted }]}>{controlOperationLabels[action]}</Text>
                          </Pressable>
                          {actionReasonsExpanded || (state.status !== 'idle' && state.status !== 'blocked') ? <Text style={[styles.actionStatus, { color: state.status === 'failed' || state.status === 'timeout' ? colors.dangerText : colors.muted }]} testID={`control-action-status-${action}`}>{controlOperationStatusLabels[state.status]}{detail ? `，${detail}` : ''}</Text> : null}
                        </View>;
                      })}
                    </View>
                  </View>)}
                  {!layout.useColumns && displayedGestures.length > 0 ? (
                    <View style={[styles.operationGroup, { width: layout.operationGroupWidth, backgroundColor: appearance.surface }]} testID="control-portrait-gesture-group">
                      <Text accessibilityRole="header" style={[styles.label, { color: colors.ink }]}>{`预设动作 ${displayedGestures.length}`}</Text>
                      {GestureDeckPanel({
                        gestures: displayedGestures,
                        category: gestureCategory,
                        onSelectCategory: setGestureCategory,
                        selectedGestureName: resolvedSelectedGestureName,
                        onSelectGesture: setSelectedGestureName,
                        showGifPreview: gestureGifPreview,
                        onToggleGifPreview: () => setGestureGifPreview(prev => !prev),
                        gestureDisabled: !effectiveGestureReady,
                        gestureHint: effectiveGestureHint,
                        onPlayGesture: name => {
                          if (effectiveGestureReady && syncedGestureNames.has(name)) {
                            runOperation('playGesture', renderGeneration, name);
                          }
                        },
                        variant: 'settings',
                        surfaceTone: isDark ? 'dark' : 'light',
                      })}
                    </View>
                  ) : null}
                </View>
                {layout.useColumns ? <Pressable accessibilityRole="button" accessibilityLabel={secondaryActionsExpanded ? '收起附加动作' : '展开附加动作'} onPress={() => setSecondaryActionsExpanded(value => !value)} style={[styles.secondaryActionsToggle, { backgroundColor: appearance.surface }]} testID="control-secondary-actions-toggle">
                  <Text style={[styles.caption, { color: appearance.blueInk }]}>{secondaryActionsExpanded ? '收起附加动作' : '更多动作'}</Text>
                  <Ionicons color={appearance.blueInk} name={secondaryActionsExpanded ? 'chevron-up' : 'chevron-down'} size={16} />
                </Pressable> : null}
              </> : null}
              {selectingPolicy ? <View style={[styles.confirmation, { backgroundColor: appearance.surface }]} testID="control-policy-selection">
                <Text accessibilityRole="header" style={[styles.label, { color: colors.ink }]}>选择控制策略模型</Text>
                {policyOptions.map(option => <Pressable key={option.id} accessibilityLabel={`选择运行策略 ${option.label}`} accessibilityRole="button"
                  accessibilityState={{ selected: option.id === runtimeState?.currentPolicy?.id }}
                  onPress={() => runOperation('switchPolicy', renderGeneration, option.id)} testID={`control-policy-option-${option.id}`}
                  style={[styles.operationButton, { backgroundColor: colors.background }]}>
                  <Text style={[styles.label, { color: colors.ink }]}>{option.label}{option.id === runtimeState?.currentPolicy?.id ? ' · 当前' : ''}</Text>
                </Pressable>)}
                <Pressable accessibilityLabel="取消策略选择" accessibilityRole="button" onPress={handleCancel} testID="control-cancel-policy"
                  style={[styles.operationButton, { backgroundColor: colors.background }]}><Text style={[styles.label, { color: colors.ink }]}>取消</Text></Pressable>
              </View> : null}
              {visibleConfirmation ? <View accessibilityLiveRegion="polite" style={[styles.confirmation, { backgroundColor: appearance.surface }]} testID="control-confirmation">
                <Text accessibilityRole="header" style={[styles.label, { color: colors.ink }]}>确认{controlOperationLabels[visibleConfirmation.action]}</Text>
                {visibleConfirmation.action === 'switchPolicy' ? <Text style={[styles.label, { color: colors.ink }]}>{`确认切换至 ${policyOptions.find(option => option.id === visibleConfirmation.policyId)?.label ?? '策略已不可用'}`}</Text> : null}
                <Text style={[styles.caption, { color: colors.muted }]}>{visibleConfirmation.action === 'disableMotor'
                  ? '失能后机器人可能失去支撑，请先确认机器人稳定。'
                  : visibleConfirmation.action === 'enableMotor' ? '使能后机器人可能产生动力，请确认周围环境安全。' : '切换策略会改变运动行为，请确认设备状态。'}</Text>
                <View style={styles.confirmationActions}>
                  <Pressable accessibilityLabel="取消操作" accessibilityRole="button" onPress={handleCancel} testID="control-cancel-action"
                    style={[styles.operationButton, styles.confirmationButton, { backgroundColor: colors.background }]}>
                    <Text style={[styles.label, { color: colors.ink }]}>取消</Text>
                  </Pressable>
                  <Pressable accessibilityLabel={`确认${controlOperationLabels[visibleConfirmation.action]}`} accessibilityRole="button"
                    onPress={() => runOperation(visibleConfirmation.action, visibleConfirmation.generation, visibleConfirmation.policyId, visibleConfirmation)} testID="control-confirm-action"
                    style={[styles.operationButton, styles.confirmationButton, { backgroundColor: appearance.action }]}>
                    <Text style={[styles.label, { color: appearance.actionInk }]}>确认{controlOperationLabels[visibleConfirmation.action]}</Text>
                  </Pressable>
                </View>
              </View> : null}
              {operationInFlight ? <Text accessibilityLiveRegion="polite" style={[styles.caption, { color: colors.muted }]} testID="control-operation-pending">正在处理{operationInFlight === 'recall' ? '召回' : controlOperationLabels[operationInFlight]}请求…</Text> : null}
              {operationMessage ? <Text accessibilityLiveRegion="polite" style={[styles.caption, { color: colors.muted }]} testID="control-operation-message">{operationMessage}</Text> : null}
            </>)}

            <View style={[styles.panels, layout.useColumns && styles.columns, { gap: layout.sectionGap, width: layout.mainPanelWidth }]} testID="control-panels">
              {showPlanning && (!layout.useColumns || auxiliaryExpanded) ? renderWorkspacePane('map', layout.mapPanelWidth,
                <View style={[styles.mapPanel, { backgroundColor: appearance.surface, width: layout.mapPanelWidth }]}>
                  <View style={styles.panelHeading}>
                    <Text accessibilityRole="header" style={[styles.label, { color: colors.ink }]}>设备地图</Text>
                    <View style={styles.panelHeadingActions}>
                      <Ionicons color={appearance.blueInk} name="map-outline" size={20} />
                      {layout.useColumns ? <Pressable accessibilityRole="button" accessibilityLabel="收起地图任务路线" onPress={() => setAuxiliaryExpanded(false)} style={styles.panelCollapse} testID="control-secondary-navigation-collapse">
                        <Text style={[styles.caption, { color: appearance.blueInk }]}>收起</Text>
                        <Ionicons color={appearance.blueInk} name="chevron-up" size={16} />
                      </Pressable> : null}
                    </View>
                  </View>
                  <View style={styles.mapContent} testID="control-map-content">
                    {mapContent ?? <View style={styles.mapUnavailable} testID="control-map-unavailable">
                      <Ionicons color={colors.muted} name="map-outline" size={28} />
                      <Text style={[styles.label, { color: colors.ink }]}>地图未接入</Text>
                    </View>}
                  </View>
                  <View style={styles.entries}>
                    {browseEntries.map(entry => <Pressable
                      accessibilityLabel={`打开${entry.label}`} accessibilityRole="button"
                      accessibilityState={{ disabled: !entry.callback }} disabled={!entry.callback}
                      key={entry.id} onPress={() => openView(entry.callback)}
                      style={({ pressed }) => [styles.entry, { backgroundColor: entry.callback ? appearance.action : colors.background }, pressed && styles.pressed]}
                      testID={`control-open-${entry.id}`}
                    >
                      <Ionicons color={entry.callback ? appearance.actionInk : colors.muted} name={entry.icon} size={18} />
                      <Text style={[styles.label, { color: entry.callback ? appearance.actionInk : colors.muted }]}>{entry.label}</Text>
                    </Pressable>)}
                  </View>
                  <Text style={[styles.caption, { color: colors.muted }]} testID="control-task-status">{canUseTaskMode ? '任务执行可用' : taskModeBlockedReason || '任务执行尚未就绪'}</Text>
                  <Text style={[styles.caption, { color: colors.muted }]} testID="control-route-status">{canUseRouteMode ? '路线执行可用' : routeModeBlockedReason || '路线执行尚未就绪'}</Text>
                </View>) : null}

              {renderWorkspacePane('manual', manualPanelWidth,
                <View style={[styles.manualPanel, layout.useColumns && styles.manualPanelCompact, { width: manualPanelWidth }]}>
                  {showPlanning && layout.useColumns && !auxiliaryExpanded ? <View style={[styles.secondaryNavigation, { backgroundColor: appearance.surface }]} testID="control-secondary-navigation">
                    <View style={styles.secondaryNavigationCopy}>
                      <Text style={[styles.caption, { color: colors.ink }]}>更多</Text>
                      <Text style={[styles.caption, { color: colors.muted }]}>地图、任务和路线</Text>
                    </View>
                    <View style={styles.secondaryNavigationEntries}>
                      {browseEntries.map(entry => <Pressable
                        accessibilityLabel={`打开${entry.label}`} accessibilityRole="button"
                        accessibilityState={{ disabled: !entry.callback }} disabled={!entry.callback}
                        key={entry.id} onPress={() => openView(entry.callback)}
                        style={({ pressed }) => [styles.secondaryNavigationEntry, { backgroundColor: entry.callback ? appearance.action : colors.background }, pressed && styles.pressed]}
                        testID={`control-open-${entry.id}`}
                      >
                        <Ionicons color={entry.callback ? appearance.actionInk : colors.muted} name={entry.icon} size={14} />
                        <Text style={[styles.caption, { color: entry.callback ? appearance.actionInk : colors.muted }]}>{entry.label}</Text>
                      </Pressable>)}
                    </View>
                    <Pressable accessibilityRole="button" accessibilityLabel="展开地图任务路线" onPress={() => setAuxiliaryExpanded(true)} style={styles.secondaryNavigationExpand} testID="control-secondary-navigation-expand">
                      <Ionicons color={appearance.blueInk} name="chevron-down" size={16} />
                    </Pressable>
                  </View> : null}
                  <View style={styles.panelHeading}>
                    <Text style={[styles.caption, { color: colors.muted }]} testID="control-manual-status">{manualStatus}</Text>
                  </View>
                  <Text accessibilityLiveRegion="polite" style={[styles.caption, styles.manualReason, layout.useColumns && styles.manualReasonCompact, { color: colors.muted }]} testID="control-manual-reason">{layout.useColumns ? (controlsEnabled ? '松手即停' : '控制未就绪') : manualReason}</Text>
                  <View style={[styles.terrainModeCard, { backgroundColor: colors.background }]} testID="control-terrain-mode">
                    <View style={styles.speedHeading}>
                      <Text style={[styles.label, { color: colors.ink }]}>运动模式</Text>
                      {availableStances.length > 1 ? (
                        <View style={styles.portraitStanceRow}>
                          {CONTROL_STANCE_OPTIONS.filter(s => availableStances.includes(s.id)).map(s => {
                            const selected = s.id === activeStance;
                            const disabled = selected || !modeReadiness.ready || Boolean(terrainSwitchBlock);
                            return <Pressable key={s.id} accessibilityRole="button" accessibilityLabel={`形态${s.label}`} accessibilityState={{ disabled, selected }} disabled={disabled} onPress={() => handleSelectStance(s.id)} style={[styles.portraitStanceBtn, { backgroundColor: selected ? appearance.action : colors.surfaceStrong, borderColor: selected ? appearance.blueInk : appearance.border, opacity: !selected && disabled ? 0.55 : 1 }]} testID={`control-portrait-stance-${s.id}`}>
                              <Text style={[styles.caption, { color: selected ? appearance.actionInk : colors.ink }]}>{s.label}</Text>
                            </Pressable>;
                          })}
                        </View>
                      ) : <Text style={[styles.caption, { color: colors.muted }]}>{terrainModeLabel}</Text>}
                    </View>
                    <View style={styles.terrainModeOptions}>
                      {(syncedCatalog
                        ? activeStanceTerrainPolicies.filter(option => Boolean(option.profileId) && terrainModeOptions.some(candidate => candidate.id === option.id))
                        : CONTROL_TERRAIN_MODE_OPTIONS
                      ).map(option => {
                        const available = terrainModeOptions.some(candidate => candidate.id === option.id);
                        const selected = terrainModeCurrent === option.id;
                        const profileId = activeStanceTerrainPolicies.find(mode => mode.id === option.id)?.profileId;
                        const unavailable = !available || !terrainModeCatalogReady || !profileId || !modeReadiness.ready;
                        return <Pressable key={option.id} accessibilityRole="button" accessibilityLabel={`运动模式${option.label}`} accessibilityHint={unavailable ? modeReadiness.blockedReason ?? terrainModeBlockedReason : undefined} accessibilityState={{ disabled: unavailable || selected, selected }} disabled={unavailable || selected} onPress={() => { if (profileId) runOperation('switchPolicy', renderGeneration, profileId); }} style={[styles.terrainModeOption, { backgroundColor: selected ? appearance.action : colors.surfaceStrong, borderColor: selected ? appearance.blueInk : appearance.border, opacity: unavailable ? 0.55 : 1 }]} testID={`control-terrain-mode-${option.id}`}>
                          <Text style={[styles.caption, { color: selected ? appearance.actionInk : colors.ink }]}>{option.label}</Text>
                        </Pressable>;
                      })}
                      {(() => {
                        const portraitFollowUp = !hasFatalDecodedJointFault && recoveryOperator.view.actions.exit.enabled
                          ? 'exit' as const
                          : (recoveryOperator.view.actions.cancel.enabled || recoveryOperator.starting)
                            ? 'cancel' as const
                            : null;
                        const label = portraitFollowUp
                          ? recoveryOperator.view.actions[portraitFollowUp].label
                          : recoveryOperator.confirming
                            ? '确认恢复'
                            : '摔倒恢复';
                        const disabled = portraitFollowUp
                          ? (portraitFollowUp === 'cancel' ? recoveryOperator.cancelPending : (recoveryOperator.pending || recoveryOperator.fatalBlocked))
                          : !recoveryOperator.beginEnabled;
                        const active = Boolean(portraitFollowUp) || recoveryOperator.confirming || runtimeState?.recoveryMode?.selected === true;
                        const hint = portraitFollowUp
                          ? recoveryOperator.view.phaseLabel
                          : recoveryOperator.confirming
                            ? '再点确认开始恢复'
                            : (recoveryOperator.displayReason ?? recoveryOperator.view.actions.begin.reason ?? recoveryLabel);
                        return <Pressable
                          testID="control-terrain-mode-recovery"
                          accessibilityRole="button"
                          accessibilityLabel={label}
                          accessibilityHint={hint}
                          disabled={disabled}
                          onPress={() => {
                            if (portraitFollowUp) recoveryOperator.followUp(portraitFollowUp);
                            else recoveryOperator.requestBegin();
                          }}
                          accessibilityState={{ disabled, selected: active }}
                          style={[
                            styles.terrainModeOption,
                            {
                              backgroundColor: active ? appearance.action : colors.surfaceStrong,
                              borderColor: active ? appearance.blueInk : appearance.border,
                              opacity: disabled ? 0.55 : 1,
                            },
                          ]}
                        >
                          <Text style={[styles.caption, { color: active ? appearance.actionInk : colors.ink }]}>{label}</Text>
                        </Pressable>;
                      })()}
                    </View>
                    <Text style={[styles.caption, { color: colors.muted }]} testID="control-terrain-mode-reason">{terrainModeBlockedReason}</Text>
                  </View>
                  <View style={layout.useColumns ? styles.manualTopRow : undefined}>
                    <View style={[styles.speedCard, layout.useColumns && styles.speedCardCompact, { backgroundColor: colors.background }]} testID="control-speed-zone">
                      <View style={styles.speedHeading}>
                        <Text style={[styles.label, { color: colors.ink }]}>速度状态</Text>
                        <Text style={[styles.caption, { color: colors.muted }]}>{speedSourceLabel}</Text>
                      </View>
                      <View style={styles.speedGrid}>
                        <View style={styles.speedMetric} testID="control-speed-linear"><Text style={[styles.caption, { color: colors.muted }]}>线速度</Text><Text style={[styles.speedValue, { color: colors.ink }]}>{formatSpeed(speed?.linearMps, 'm/s')}</Text></View>
                        <View style={styles.speedMetric} testID="control-speed-lateral"><Text style={[styles.caption, { color: colors.muted }]}>横移速度</Text><Text style={[styles.speedValue, { color: colors.ink }]}>{formatSpeed(speed?.lateralMps, 'm/s')}</Text></View>
                        <View style={styles.speedMetric} testID="control-speed-yaw"><Text style={[styles.caption, { color: colors.muted }]}>旋转速度</Text><Text style={[styles.speedValue, { color: colors.ink }]}>{formatSpeed(speed?.yawRps, 'rad/s')}</Text></View>
                      </View>
                    </View>
                    <View style={[styles.inputSourceCard, layout.useColumns && styles.inputSourceCardCompact, { backgroundColor: colors.background }]} testID="control-input-source">
                      <View style={styles.speedHeading}>
                        <Text style={[styles.label, { color: colors.ink }]}>输入来源</Text>
                        <Text style={[styles.caption, { color: colors.muted }]}>{selectedInputSource === 'touch' ? '触屏摇杆' : '实体摇杆'}</Text>
                      </View>
                      <View style={styles.inputSourceOptions}>
                        {(['touch', 'physical'] as const).map(source => {
                          const selected = selectedInputSource === source;
                          const unavailable = source === 'physical' && !physicalAvailable;
                          return <Pressable key={source} accessibilityRole="button" accessibilityLabel={source === 'touch' ? '使用触屏摇杆' : '使用实体摇杆'} accessibilityState={{ selected, disabled: unavailable }} disabled={unavailable} onPress={() => setInputSource(source)} style={[styles.inputSourceOption, { backgroundColor: selected ? appearance.action : colors.surfaceStrong, opacity: unavailable ? 0.55 : 1 }]} testID={`control-input-source-${source}`}>
                            <Ionicons color={selected ? appearance.actionInk : colors.muted} name={source === 'touch' ? 'hand-left-outline' : 'game-controller-outline'} size={16} />
                            <Text style={[styles.caption, { color: selected ? appearance.actionInk : colors.ink }]}>{source === 'touch' ? '触屏摇杆' : '实体摇杆'}</Text>
                          </Pressable>;
                        })}
                      </View>
                      {selectedInputSource === 'physical' && !physicalAvailable ? <Text style={[styles.caption, { color: colors.muted }]} testID="control-physical-input-reason">请先校验遥控器输入</Text> : null}
                      {selectedInputSource === 'touch' && !controlsEnabled && !layout.useColumns ? <Text style={[styles.caption, { color: colors.muted }]} testID="control-touch-input-reason">控制未开放</Text> : null}
                    </View>
                  </View>
                  <View style={styles.sticks}>
                    {showVirtualDiscControls ? (layout.joystickSize >= 48 ? <ControlJoystickPair
                      key={offlinePreview ? 'offline-preview' : 'control'}
                      disabled={joystickDisabled}
                      onCancel={offlinePreview ? cancelPreview : handleCancel}
                      gap={layout.joystickGap}
                      left={{ axis: 'xy', label: '移动', onActiveChange: offlinePreview ? active => previewTouchActive('drive', active) : active => touchActive('drive', active), onChange: offlinePreview ? ignoreLocalInput : productionInput || developmentInput ? handleDrive : ignoreLocalInput, onSample: !offlinePreview && productionInput ? handleDrive : undefined, testID: 'control-drive-stick' }}
                      resetKey={resetKey}
                      right={{ axis: 'x', label: '转向', onActiveChange: offlinePreview ? active => previewTouchActive('turn', active) : active => touchActive('turn', active), onChange: offlinePreview ? ignoreLocalInput : productionInput || developmentInput ? handleTurn : ignoreLocalInput, onSample: !offlinePreview && productionInput ? handleTurn : undefined, testID: 'control-turn-stick' }}
                      showLabels={true}
                      size={layout.joystickSize}
                      layout={configuredJoystickLayout}
                      touchAreaWidth={configuredWidth}
                      touchAreaHeight={configuredHeight}
                      showVisuals
                    /> : <Text style={[styles.caption, { color: colors.muted }]}>窗口过小</Text>) : null}
                  </View>
                  <Pressable
                    accessibilityLabel="召回机器人" accessibilityRole="button"
                    accessibilityHint={!recallEnabled ? recallBlockedReason || '召回未就绪' : undefined}
                    accessibilityState={{ disabled: !recallEnabled }} disabled={!recallEnabled}
                    onPress={handleRecall}
                    style={({ pressed }) => [styles.recall, { backgroundColor: recallEnabled ? appearance.action : appearance.surface }, pressed && recallEnabled && styles.pressed]}
                    testID="control-recall"
                  >
                    <Ionicons color={recallEnabled ? appearance.actionInk : colors.muted} name="return-down-back-outline" size={18} />
                    <Text style={[styles.label, { color: recallEnabled ? appearance.actionInk : colors.muted }]}>召回</Text>
                  </Pressable>
                  {!recallEnabled ? <Text accessibilityLiveRegion="polite" style={[styles.caption, { color: colors.muted }]} testID="control-recall-reason">{recallBlockedReason || '召回未就绪'}</Text> : null}
                </View>)}
            </View>
          </View>
        </ScrollView>}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  viewport: { flex: 1 },
  layoutEditor: { flex: 1, gap: 12, alignItems: 'center' },
  layoutEditorWide: { flexDirection: 'row', alignItems: 'stretch' },
  layoutCanvasStage: { flex: 1.05, width: '100%', minWidth: 0, alignItems: 'center', justifyContent: 'center', gap: 6 },
  layoutCanvasStagePortrait: { flex: 0, width: '100%' },
  layoutStageMeta: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2 },
  layoutStageCaption: { color: '#7A7A7A', fontSize: 11, lineHeight: 15, fontWeight: '500', fontVariant: ['tabular-nums'] },
  layoutCanvas: { width: '100%', position: 'relative', overflow: 'hidden', backgroundColor: '#181818', borderColor: 'rgba(255, 255, 255, 0.10)', borderWidth: 1, borderRadius: 14 },
  layoutCanvasLandscape: { aspectRatio: 16 / 9, maxHeight: '100%' },
  layoutCanvasPortrait: { height: 170 },
  layoutSafeZoneGuide: { position: 'absolute', top: 10, right: 12, bottom: 10, left: 12, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.05)' },
  layoutCrosshairH: { position: 'absolute', left: 12, right: 12, top: '50%', height: 1, backgroundColor: 'rgba(255, 255, 255, 0.06)' },
  layoutCrosshairV: { position: 'absolute', top: 10, bottom: 10, left: '50%', width: 1, backgroundColor: 'rgba(255, 255, 255, 0.06)' },
  layoutDisc: { position: 'absolute', alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  layoutDiscInner: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.14)' },
  layoutDiscLabel: { fontSize: 11, lineHeight: 14, fontWeight: '600' },
  layoutSettingsColumn: { flex: 1, width: '100%', maxWidth: 360, minHeight: 0 },
  layoutRetry: { alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  immersiveIntentOverlay: { ...StyleSheet.absoluteFill, alignItems: 'center', elevation: 20, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 24, zIndex: 20 },
  immersiveIntentBackdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(10, 10, 10, 0.52)' },
  immersiveIntent: { width: 356, maxWidth: '100%', padding: 18, gap: 10, borderRadius: 18, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.14)', backgroundColor: 'rgba(22, 22, 22, 0.96)', elevation: 21, zIndex: 21 },
  immersiveIntentTitle: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: '#F2F2F2' },
  immersiveIntentSubtitle: { fontSize: 13, lineHeight: 19, fontWeight: '400', color: '#9A9A9A' },
  immersiveIntentActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  immersiveIntentBtn: { flex: 1, minHeight: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  immersiveIntentCancelBtn: { backgroundColor: 'rgba(255, 255, 255, 0.08)', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.14)' },
  immersiveIntentConfirmBtn: { backgroundColor: '#EAEAEA' },
  immersiveIntentCancelText: { fontSize: 14, lineHeight: 19, fontWeight: '500', color: '#E0E0E0' },
  immersiveIntentConfirmText: { fontSize: 14, lineHeight: 19, fontWeight: '600', color: '#141414' },
  modeMenuDismiss: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, elevation: 19, zIndex: 19 },
  modeMenu: { position: 'absolute', right: 16, flexDirection: 'row', padding: 4, gap: 4, borderRadius: 20, borderWidth: 0.5, overflow: 'hidden', elevation: 20, zIndex: 20 },
  modeMenuOption: { minWidth: 88, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 16 },
  scroll: { flex: 1 },
  content: { flexGrow: 1, paddingTop: 4, paddingBottom: 16 },
  header: { alignItems: 'center', flexDirection: 'row', gap: 8, marginBottom: 12, minHeight: 56 },
  back: { alignItems: 'center', justifyContent: 'center', height: 48, width: 48, borderRadius: 24, position: 'relative' },
  portraitVoiceDot: { position: 'absolute', top: 10, right: 10, width: 7, height: 7, borderRadius: 3.5 },
  identity: { flex: 1, minWidth: 0 },
  title: { ...typography.pageTitle },
  label: { ...typography.secondary, fontWeight: '500' },
  caption: { ...typography.secondary },
  connection: { alignItems: 'flex-end', justifyContent: 'center', minHeight: 48, paddingHorizontal: 8 },
  statusSummary: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4, marginBottom: 12 },
  statusDetailsButton: { alignItems: 'center', flexDirection: 'row', gap: 2, minHeight: 30, paddingHorizontal: 4 },
  statusGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  statusCell: { borderRadius: 14, flexBasis: 108, flexGrow: 1, gap: 2, minHeight: 48, paddingHorizontal: 9, paddingVertical: 7 },
  statusCellLabel: { ...typography.secondary },
  statusCellValue: { ...typography.sectionTitle },
  workspace: { alignItems: 'stretch' },
  workspacePane: { flexGrow: 0, flexShrink: 0 },
  operationGroups: { gap: 12, marginBottom: 12 },
  operationHeader: { alignItems: 'center', borderRadius: 20, flexDirection: 'row', gap: 8, justifyContent: 'space-between', marginBottom: 8, paddingHorizontal: 12, paddingVertical: 10 },
  operationHeaderCopy: { flex: 1, minWidth: 0, gap: 2 },
  operationHeaderActions: { alignItems: 'center', flexDirection: 'row', gap: 4 },
  collapseButton: { alignItems: 'center', flexDirection: 'row', gap: 3, minHeight: 40, paddingHorizontal: 6 },
  operationGroup: { borderRadius: 24, padding: 12, gap: 8, minWidth: 0 },
  operationGroupCompact: { borderRadius: 16, padding: 8, gap: 5 },
  operationRow: { gap: 4 },
  operationRows: { gap: 8 },
  operationActionsRow: { flexDirection: 'row', alignItems: 'flex-start' },
  operationCell: { flex: 1, minWidth: 0 },
  operationButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 8 },
  operationButtonCompact: { minHeight: 40, borderRadius: 12, paddingHorizontal: 6, paddingVertical: 6 },
  actionStatus: { ...typography.caption, lineHeight: 16 },
  actionStatusCompact: { lineHeight: 14 },
  secondaryActionsToggle: { alignItems: 'center', borderRadius: 14, flexDirection: 'row', justifyContent: 'space-between', minHeight: 36, marginBottom: 6, paddingHorizontal: 10 },
  confirmation: { borderRadius: 24, padding: 16, gap: 10, marginBottom: 12 },
  confirmationActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  confirmationButton: { flexGrow: 1, flexBasis: 140 },
  panels: { alignItems: 'stretch' },
  columns: { flexDirection: 'row', alignItems: 'flex-start' },
  mapPanel: { borderRadius: 24, padding: 12, gap: 4, minWidth: 0 },
  panelHeading: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 },
  panelHeadingActions: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  panelCollapse: { alignItems: 'center', flexDirection: 'row', gap: 2, minHeight: 32, paddingHorizontal: 4 },
  mapContent: { minHeight: 112, overflow: 'hidden', borderRadius: 16, marginVertical: 4 },
  mapUnavailable: { alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 112 },
  entries: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 4 },
  entry: { alignItems: 'center', justifyContent: 'center', flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 4, minHeight: 48, minWidth: 48, borderRadius: 16, paddingHorizontal: 6, paddingVertical: 6 },
  manualPanel: { minWidth: 0, paddingHorizontal: 12, gap: 6 },
  manualPanelCompact: { paddingHorizontal: 0, gap: 5 },
  manualReason: { minHeight: 36 },
  manualReasonCompact: { minHeight: 0 },
  manualTopRow: { flexDirection: 'row', gap: 6 },
  speedCard: { borderRadius: 18, gap: 7, padding: 10 },
  speedCardCompact: { flex: 1, borderRadius: 14, gap: 4, padding: 8 },
  speedHeading: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  speedGrid: { flexDirection: 'row', gap: 6 },
  speedMetric: { flex: 1, minWidth: 0, gap: 2 },
  speedValue: { fontSize: 14, fontWeight: '700', lineHeight: 19 },
  inputSourceCard: { borderRadius: 18, gap: 7, padding: 10 },
  inputSourceCardCompact: { flex: 1, borderRadius: 14, gap: 4, padding: 8 },
  inputSourceOptions: { flexDirection: 'row', gap: 6 },
  inputSourceOption: { alignItems: 'center', borderRadius: 14, flex: 1, flexDirection: 'row', gap: 5, justifyContent: 'center', minHeight: 40, paddingHorizontal: 7 },
  terrainModeCard: { borderRadius: 18, gap: 7, padding: 10 },
  portraitStanceRow: { flexDirection: 'row', gap: 6 },
  portraitStanceBtn: { alignItems: 'center', borderRadius: 9, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center', minHeight: 26, paddingHorizontal: 10 },
  terrainModeOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  terrainModeOption: { alignItems: 'center', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, flexBasis: '31%', flexGrow: 1, justifyContent: 'center', minHeight: 40, paddingHorizontal: 6 },
  sticks: { alignItems: 'center', justifyContent: 'center', paddingVertical: 4 },
  recall: { alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6, minHeight: 48, borderRadius: 18, padding: 8 },
  portraitVideoStage: { aspectRatio: 16 / 9, borderRadius: 18, overflow: 'hidden', backgroundColor: '#121212', marginBottom: 12, width: '100%' },
  integrationCard: { borderRadius: 24, padding: 12, gap: 8, marginBottom: 12 },
  integrationCardCompact: { borderRadius: 18, gap: 5, marginBottom: 8, paddingVertical: 8 },
  integrationHeading: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  integrationHeadingCopy: { flex: 1, minWidth: 0, gap: 3 },
  integrationDetailsButton: { alignItems: 'center', flexDirection: 'row', gap: 3, minHeight: 36, paddingHorizontal: 4 },
  integrationPills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  integrationPill: { alignItems: 'center', flexDirection: 'row', gap: 5, borderRadius: 12, minHeight: 28, paddingHorizontal: 7, paddingVertical: 4 },
  integrationDot: { borderRadius: 4, height: 7, width: 7 },
  secondaryNavigation: { borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4, paddingHorizontal: 9, paddingVertical: 7 },
  secondaryNavigationCopy: { minWidth: 74 },
  secondaryNavigationEntries: { flex: 1, flexDirection: 'row', gap: 5 },
  secondaryNavigationEntry: { alignItems: 'center', borderRadius: 10, flex: 1, flexDirection: 'row', gap: 3, justifyContent: 'center', minHeight: 32, paddingHorizontal: 5 },
  secondaryNavigationExpand: { alignItems: 'center', justifyContent: 'center', minHeight: 32, paddingHorizontal: 3 },
  immersiveSurface: { marginHorizontal: 0, marginVertical: 0, minHeight: 0, overflow: 'hidden', position: 'relative' },
  immersiveMedia: { bottom: 0, flexDirection: 'row', left: 0, position: 'absolute', right: 0, top: 0 },
  immersiveVideoPane: { flex: 1, position: 'relative' },
  immersiveToolbarControl: { alignItems: 'center', borderRadius: 24, flexDirection: 'row', gap: 6, minHeight: 48, minWidth: 48, paddingHorizontal: 12 },
  immersiveToolbarControlCompact: { paddingHorizontal: 6 },
  immersiveToolbarText: { fontSize: 14, fontWeight: '500', lineHeight: 20 },
  immersiveToolbarTextCompact: { fontSize: 14, lineHeight: 22 },
  immersiveConnectionPill: { alignItems: 'center', borderRadius: 999, flexDirection: 'row', gap: 6, minHeight: 34, paddingHorizontal: 11 },
  immersiveConnectionDot: { borderRadius: 4, height: 8, width: 8 },
  immersiveSticks: { alignItems: 'center', elevation: 2, left: '4.5%', position: 'absolute', right: '4.5%', zIndex: 2 },
  immersiveActionItem: { alignItems: 'center', minWidth: 56 },
  immersiveActionButton: { alignItems: 'center', justifyContent: 'center', minHeight: 56, minWidth: 56 },
  immersiveActionCircle: { alignItems: 'center', borderRadius: 28, height: 56, justifyContent: 'center', width: 56 },
  immersiveFeedback: { alignItems: 'center', borderRadius: 14, borderWidth: 0.5, elevation: 5, justifyContent: 'center', left: '50%', minHeight: 36, paddingHorizontal: 14, paddingVertical: 6, position: 'absolute', zIndex: 5 },
  pressed: { opacity: 0.55 },
  referenceAuthority: { position: 'absolute', top: '16.5%', left: '50%', transform: [{ translateX: -120 }], flexDirection: 'row', alignItems: 'center', gap: 10, elevation: 10, zIndex: 10 },
  referenceAuthorityChip: { alignItems: 'center', flexDirection: 'row', gap: 7, minHeight: 36, borderRadius: 20, paddingHorizontal: 14, backgroundColor: 'rgba(20,20,20,0.68)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', overflow: 'hidden', position: 'relative' },
  referenceAuthorityChipActive: { backgroundColor: 'rgba(46,46,46,0.88)', borderColor: 'rgba(255,255,255,0.30)' },
  referenceAuthorityText: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  referenceTopBar: { position: 'absolute', left: '4%', right: '2.5%', top: '1.8%', elevation: 10, zIndex: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  referenceBrand: { position: 'absolute', left: 0, minHeight: 44, justifyContent: 'center' },
  referenceIdentity: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 99, backgroundColor: 'rgba(22,22,22,0.72)', borderWidth: .5, borderColor: 'rgba(255,255,255,0.18)', maxWidth: '45%', overflow: 'hidden', position: 'relative' },
  referenceName: { color: '#F2F2F2', fontWeight: '500', flexShrink: 1 },
  referenceStatus: { fontWeight: '400' },
  referenceRightStatus: { position: 'absolute', right: 0, alignItems: 'center', flexDirection: 'row', gap: 16 },
  referenceTelemetry: { flexDirection: 'row', alignItems: 'center', gap: 20 },
  referenceSignal: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  referenceSignalText: { fontSize: 14, lineHeight: 20, fontWeight: '500', fontVariant: ['tabular-nums'] },
  referenceUnknown: { position: 'absolute', right: -7, top: 14, fontSize: 10, color: '#F2F2F2' },
  referenceBattery: { flexDirection: 'row', gap: 5, alignItems: 'center' },
  referenceBatteryText: { color: '#F2F2F2', fontWeight: '500', fontVariant: ['tabular-nums'] },
  referenceStopTarget: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  referenceCenterTelemetry: { position: 'absolute', left: '50%', top: '28%', transform: [{ translateX: -112 }], elevation: 4, zIndex: 4 },
  referenceActionDock: { position: 'absolute', left: '23%', right: '23%', bottom: '4.4%', minHeight: 68, borderRadius: 34, paddingHorizontal: 8, paddingVertical: 6, backgroundColor: 'rgba(22,22,22,0.78)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 4, overflow: 'hidden', elevation: 4, zIndex: 4 },
  referencePostureButton: { width: 70, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 1, borderRadius: 10, borderWidth: 1, borderColor: 'transparent' },
  referencePostureSelected: { backgroundColor: 'rgba(54,54,54,0.88)', borderColor: 'rgba(255,255,255,0.34)' },
  referencePostureLabel: { color: '#F2F2F2', fontSize: 12, lineHeight: 16, fontWeight: '500' },
  referenceCornerAction: { minWidth: 74, height: 44, paddingHorizontal: 14, borderRadius: 22, flexDirection: 'row', gap: 7, backgroundColor: 'rgba(22,22,22,0.74)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', overflow: 'hidden' },
  referenceCornerLabel: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  referenceMap: { position: 'absolute', left: '4.5%', bottom: '4.5%', justifyContent: 'center', alignItems: 'center', elevation: 4, zIndex: 4 },
  referenceSettings: { position: 'absolute', right: '4.5%', bottom: '4.5%', justifyContent: 'center', alignItems: 'center', elevation: 4, zIndex: 4 },
  lingtuNavHudPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(18, 22, 28, 0.88)',
    borderColor: 'rgba(52, 211, 153, 0.36)',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  lingtuNavHudMain: { alignItems: 'center', flexDirection: 'row', gap: 6, paddingRight: 4 },
  lingtuNavHudDot: { backgroundColor: '#34D399', borderRadius: 4, height: 7, width: 7 },
  lingtuNavHudDotPaused: { backgroundColor: '#F59E0B' },
  lingtuNavHudText: { color: '#F2F2F2', fontSize: 11.5, fontWeight: '600' },
  lingtuNavHudBtn: {
    backgroundColor: 'rgba(52, 211, 153, 0.22)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  lingtuNavHudBtnText: { color: '#34D399', fontSize: 11, fontWeight: '700' },
  lingtuNavHudCancelBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.22)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  lingtuNavHudCancelText: { color: '#FCA5A5', fontSize: 11, fontWeight: '700' },
});
