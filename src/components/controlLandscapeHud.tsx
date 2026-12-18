import { type ComponentType, type ReactNode, memo, useEffect, useMemo, useRef } from 'react';
import { Animated, Image, Platform, Pressable, ScrollView, StyleSheet, View, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Text } from './AppText';
import type {
  ControlJointState,
  ControlRuntimeState,
  ControlStanceId,
} from '../features/control/controlOperations';
import type { ControlAccentTone, StandbySceneId } from '../features/control/controlPreferences';
import { getControlThemeTokens, type ControlVisualTheme } from '../features/control/controlTheme';
import { BodyHeightPanel, FaultListPanel, GestureDeckPanel } from './ControlHudPanels';
import { normalizeStandbyScene } from './standbyScenes';
import { StandbyScene3D, type StandbyDriveInput } from './StandbyScene3D';
import {
  collectHudFaults,
  HUD_BASIC_ACTIONS,
  projectJointTemperatures,
  projectTopSignalBadges,
  type HudBodyHeightState,
  type HudCameraPosition,
  type HudFaultItem,
  type HudForwardDirection,
  type HudGestureCategoryId,
  type HudGestureInput,
  type HudHeadlightMode,
  type HudJointModuleKind,
  type HudLeftCategory,
  type HudLegId,
} from './controlHudModel';

type LinearGradientComponent = ComponentType<{
  colors: readonly [string, string, ...string[]];
  locations?: readonly [number, number, ...number[]];
  pointerEvents?: 'none' | 'auto' | 'box-none' | 'box-only';
  style?: unknown;
}>;

let cachedLinearGradient: LinearGradientComponent | null | undefined;
function getLinearGradient(): LinearGradientComponent | null {
  if (cachedLinearGradient !== undefined) return cachedLinearGradient;
  try {
    const mod = require('expo-linear-gradient') as { LinearGradient?: LinearGradientComponent };
    cachedLinearGradient = mod.LinearGradient ?? null;
  } catch {
    cachedLinearGradient = null;
  }
  return cachedLinearGradient;
}

type BlurViewComponent = ComponentType<{
  blurMethod?: string;
  intensity?: number;
  pointerEvents?: 'none' | 'auto' | 'box-none' | 'box-only';
  style?: unknown;
  tint?: 'light' | 'dark' | 'default';
}>;

let cachedBlurView: BlurViewComponent | null | undefined;
function getBlurView(): BlurViewComponent | null {
  if (cachedBlurView !== undefined) return cachedBlurView;
  if (Platform?.OS === 'web') {
    cachedBlurView = null;
    return null;
  }
  try {
    const mod = require('expo-blur') as { BlurView?: BlurViewComponent };
    cachedBlurView = mod.BlurView ?? null;
  } catch {
    cachedBlurView = null;
  }
  return cachedBlurView;
}

const WEB_GLASS_PILL = Platform?.OS === 'web'
  ? ({
    backdropFilter: 'blur(18px) saturate(150%)',
    WebkitBackdropFilter: 'blur(18px) saturate(150%)',
  } as object)
  : null;

const FSD_BLUE = '#3E6AE1';
const FSD_BLUE_BG = 'rgba(62, 106, 225, 0.28)';
const FSD_BLUE_BORDER = 'rgba(147, 197, 253, 0.56)';
const GRAPHITE_ACTIVE_BG = 'rgba(255, 255, 255, 0.14)';
const GRAPHITE_ACTIVE_BORDER = 'rgba(255, 255, 255, 0.30)';
const DOCK_BG = 'rgba(22, 22, 22, 0.90)';
const DOCK_BORDER = 'rgba(255, 255, 255, 0.08)';
const MODAL_BG = 'rgba(22, 22, 22, 0.95)';
const EMERALD_DOT = '#34D399';
const EMERALD_INK = '#34D399';
const RED_ESTOP = '#EF4444';
const RED_ESTOP_DISABLED = 'rgba(239, 68, 68, 0.62)';
const INK = '#F2F2F2';
const MUTED = '#9A9A9A';
const TEXT_SHADOW = {
  textShadowColor: 'rgba(0, 0, 0, 0.82)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 5,
} as const;
const NO_TEXT_SHADOW = {
  textShadowColor: 'transparent',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 0,
} as const;
const GLOVE_HIT_SLOP = { top: 8, bottom: 8, left: 6, right: 6 } as const;

/** Typical G20 landscape system-bar gutters used by the web preview (status + right nav + gesture). */
export const G20_LANDSCAPE_PREVIEW_INSETS = { top: 28, right: 48, bottom: 24, left: 24 } as const;

export type LandscapeSafeInsets = Readonly<{ top: number; right: number; bottom: number; left: number }>;

export type LandscapePolicyOption = Readonly<{
  id: string;
  label: string;
  disabled: boolean;
  selected: boolean;
  hint?: string;
}>;

export type LandscapePostureOption = Readonly<{
  id: 'stand' | 'sit' | 'recover';
  label: string;
  disabled: boolean;
  selected: boolean;
  hint?: string;
  onPress: () => void;
}>;

export type ControlLandscapeHudProps = Readonly<{
  robotName: string;
  connectionLabel: string;
  connectionState?: 'connected' | 'connecting' | 'readonly' | 'disconnected';
  reconnecting?: boolean;
  onBack: () => void;
  onOpenConnection?: () => void;
  onOpenJointStatus?: () => void;
  statusCardOpen?: boolean;
  onToggleStatusCard?: () => void;
  statusCardOverlay?: ReactNode;
  onOpenWorkspaceSettings?: () => void;
  inputSource?: 'touch' | 'physical';
  onClearFault?: () => void;
  clearFaultReady?: boolean;
  clearFaultConfirming?: boolean;
  onFaultPanelClear?: () => void;
  alertFaults?: readonly HudFaultItem[];
  showLocalControl: boolean;
  showUnlocked: boolean;
  runtimeState?: ControlRuntimeState;
  sessionError?: string | null;
  recoveryError?: string | null;
  policies: readonly LandscapePolicyOption[];
  onSelectPolicy: (id: string) => void;
  activeStance?: ControlStanceId;
  availableStances?: readonly ControlStanceId[];
  onSelectStance?: (stance: ControlStanceId) => void;
  stanceDisabled?: boolean;
  showBodyHeightCapsule?: boolean;
  hudStanceExpanded?: boolean;
  onToggleHudStanceExpanded?: () => void;
  hudModesExpanded?: boolean;
  onToggleHudModesExpanded?: () => void;
  motorEnabled: boolean | null;
  motorBusy?: boolean;
  motorDisabled?: boolean;
  motorHint?: string;
  onToggleMotor: () => void;
  postures: readonly LandscapePostureOption[];
  leftCategory: HudLeftCategory;
  onLeftCategoryChange: (category: HudLeftCategory) => void;
  selectedBasicAction: string;
  onSelectBasicAction: (id: string, supported: boolean, label: string) => void;
  gestures?: readonly HudGestureInput[];
  gestureCategory?: HudGestureCategoryId;
  onGestureCategoryChange?: (category: HudGestureCategoryId) => void;
  selectedGestureName?: string | null;
  onSelectGesture?: (name: string) => void;
  gestureGifPreview?: boolean;
  onToggleGestureGifPreview?: () => void;
  gestureDisabled?: boolean;
  gestureHint?: string;
  onPlayGesture?: (name: string) => void;
  speedLimitPercent: number;
  speedLimitExpanded: boolean;
  onToggleSpeedLimitExpanded: () => void;
  onChangeSpeedLimit: (nextPercent: number) => void;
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
  onSelectSpeedMode?: (mode: 'normal' | 'high') => void;
  onReconnect?: () => void;
  hasDedicatedRearCamera?: boolean;
  showTelemetry?: boolean;
  dampingActive?: boolean;
  onExitDamping?: () => void;
  batteryPercent?: number | null;
  voltageV?: number | null;
  remainingRangeKm?: number | null;
  onStop: () => void;
  stopDisabled: boolean;
  stopHint?: string;
  docksExpanded: boolean;
  onToggleDocks: () => void;
  primaryDockExpanded?: boolean;
  onTogglePrimaryDock?: () => void;
  cameraDockExpanded?: boolean;
  onToggleCameraDock?: () => void;
  onOpenSettings: () => void;
  settingsOpen?: boolean;
  onCloseSettings?: () => void;
  settingsLabel?: string;
  settingsMenu?: ReactNode;
  headlightMode: HudHeadlightMode;
  onToggleHeadlight: () => void;
  dualCameraEnabled: boolean;
  onToggleDualCamera: () => void;
  primaryCamera: HudCameraPosition;
  onSwapCamera: () => void;
  recordingActive: boolean;
  recordingDurationLabel?: string | null;
  onToggleRecord: () => void;
  onCapturePhoto: () => void;
  mediaGalleryOpen?: boolean;
  mediaGalleryThumbUri?: string | null;
  onToggleMediaGallery?: () => void;
  mediaGalleryOverlay?: ReactNode;
  depthActive?: boolean;
  onToggleDepth?: () => void;
  depthPreview?: ReactNode;
  forwardDirection: HudForwardDirection;
  onReverseDirection: () => void;
  onChargePress?: () => void;
  jointTempOpen: boolean;
  onToggleJointTemp: () => void;
  tempModuleKind: HudJointModuleKind;
  onTempModuleKindChange: (kind: HudJointModuleKind) => void;
  jointParamsOpen: boolean;
  onToggleJointParams: () => void;
  selectedLegId: HudLegId;
  onSelectLegId: (legId: HudLegId) => void;
  faultPanelOpen: boolean;
  onToggleFaultPanel: () => void;
  voiceChatOpen?: boolean;
  voiceChatStatusLabel?: string;
  voiceChatActive?: boolean;
  voiceChatLiveState?: 'idle' | 'listening' | 'thinking' | 'speaking';
  voiceChatEmotionLabel?: string | null;
  voiceChatQuietMode?: boolean;
  voiceChatPendingReminders?: number;
  voiceChatConnected?: boolean;
  voiceChatWalkUnlocked?: boolean;
  voiceChatActiveMove?: Readonly<{ active: boolean; progress: number; directionLabel: string }> | null;
  onToggleVoiceChat?: () => void;
  onLockVoiceWalk?: () => void;
  onStartHoldVoice?: () => void;
  onFinishHoldVoice?: (cancelled?: boolean) => void;
  onStopVoice?: () => void;
  onBrakeMove?: () => void;
  voiceChatPanel?: ReactNode;
  lingtuModeLabel?: string;
  lingtuModeTone?: 'normal' | 'active' | 'estop';
  lingtuPanelOpen?: boolean;
  onToggleLingtuPanel?: () => void;
  lingtuPanel?: ReactNode;
  lingtuAvoidAvailable?: boolean;
  lingtuAvoidActive?: boolean;
  lingtuBusy?: boolean;
  onToggleLingtuAvoid?: () => void;
  lingtuControlBadge?: Readonly<{ label: string; tone: 'ok' | 'warn' | 'error' | 'idle' }> | null;
  lingtuControlCue?: Readonly<{ label: string; tone: 'ok' | 'warn' | 'error' | 'idle' }> | null;
  lingtuAvoidanceCue?: Readonly<{ label: string; tone: 'ok' | 'warn' | 'error' | 'muted' | 'idle' }> | null;
  lingtuNavTaskBar?: ReactNode;
  lingtuLocalizationLabel?: string | null;
  lingtuLocalizationTone?: 'ok' | 'warn' | 'error' | 'idle';
  lingtuMapPickerOpen?: boolean;
  onCloseLingtuMapPicker?: () => void;
  lingtuMapPickerOverlay?: ReactNode;
  lingtuMiniMapVisible?: boolean;
  lingtuMiniMapTitle?: string;
  lingtuMiniMapStatus?: string | null;
  lingtuMiniMapSummary?: string | null;
  lingtuMiniMapPreview?: ReactNode;
  onExpandLingtuMap?: () => void;
  visualTheme?: ControlVisualTheme;
  onToggleVisualTheme?: () => void;
  showVirtualDiscControls?: boolean;
  onToggleVirtualDiscControls?: () => void;
  bodyHeightPanelOpen?: boolean;
  onToggleBodyHeightPanel?: () => void;
  bodyHeight?: HudBodyHeightState | null;
  bodyHeightDraftM?: number | null;
  bodyHeightBusy?: boolean;
  bodyHeightError?: string | null;
  bodyHeightMoving?: boolean;
  bodyHeightLeased?: boolean;
  bodyHeightStanding?: boolean;
  onSetBodyHeightMode?: (enabled: boolean) => void;
  onPreviewBodyHeight?: (heightM: number) => void;
  onCommitBodyHeight?: (heightM: number) => void;
  joints?: readonly ControlJointState[];
  hudNotice?: string | null;
  joystick: ReactNode;
  /** Same frame as the official landscape sticks. The map window must not change it. */
  stickFrameStyle?: ViewStyle;
  onStickFrameLayout?: (event: LayoutChangeEvent) => void;
  joystickSize?: number;
  stageWidth?: number;
  stageHeight?: number;
  pointCloud?: ReactNode | null;
  video: ReactNode;
  videoReceiving?: boolean;
  rearVideo?: ReactNode;
  rearVideoReceiving?: boolean;
  feedback?: string | null;
  confirmation?: ReactNode;
  recovery?: ReactNode;
  safeInsets?: LandscapeSafeInsets;
  previewSafeAreaGuides?: boolean;
  standbyScene?: StandbySceneId;
  standbyPrefsReady?: boolean;
  standbyDriveInput?: StandbyDriveInput | null;
  standbyPaused?: boolean;
  standbyDeferMountMs?: number;
  accentTone?: ControlAccentTone;
  alertsEnabled?: boolean;
}>;

function SafeAreaGuides({ insets }: { insets: LandscapeSafeInsets }) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} testID="control-hud-safe-guides">
      {insets.top > 0 ? <View style={[styles.guideBar, styles.guideTop, { height: insets.top }]} /> : null}
      {insets.right > 0 ? <View style={[styles.guideBar, styles.guideRight, { width: insets.right }]} /> : null}
      {insets.bottom > 0 ? <View style={[styles.guideBar, styles.guideBottom, { height: insets.bottom }]} /> : null}
      {insets.left > 0 ? <View style={[styles.guideBar, styles.guideLeft, { width: insets.left }]} /> : null}
    </View>
  );
}

const voiceOrbHoldGesture = {
  timer: null as ReturnType<typeof setTimeout> | null,
  suppressResetTimer: null as ReturnType<typeof setTimeout> | null,
  holding: false,
  cancelled: false,
  suppressNextTap: false,
  startY: null as number | null,
};

function clearVoiceOrbHoldGesture(onFinishHoldVoice?: (cancelled: boolean) => void) {
  if (voiceOrbHoldGesture.timer) {
    clearTimeout(voiceOrbHoldGesture.timer);
    voiceOrbHoldGesture.timer = null;
  }
  if (voiceOrbHoldGesture.suppressResetTimer) {
    clearTimeout(voiceOrbHoldGesture.suppressResetTimer);
    voiceOrbHoldGesture.suppressResetTimer = null;
  }
  const wasHolding = voiceOrbHoldGesture.holding;
  voiceOrbHoldGesture.holding = false;
  voiceOrbHoldGesture.cancelled = false;
  voiceOrbHoldGesture.suppressNextTap = false;
  voiceOrbHoldGesture.startY = null;
  if (wasHolding) {
    onFinishHoldVoice?.(true);
  }
}

function LivingBotOrbFaceImpl({
  mode,
  offline,
  paused = false,
  scale = 1,
  onCancelStuckHold,
}: {
  mode: 'idle' | 'listening' | 'thinking' | 'speaking' | 'moving';
  offline: boolean;
  paused?: boolean;
  scale?: number;
  onCancelStuckHold?: (cancelled: boolean) => void;
}) {
  const breathe = useRef(new Animated.Value(0)).current;
  const blink = useRef(new Animated.Value(1)).current;
  const ripple = useRef(new Animated.Value(0)).current;
  const onCancelHoldRef = useRef(onCancelStuckHold);
  onCancelHoldRef.current = onCancelStuckHold;

  useEffect(() => {
    if (paused) {
      clearVoiceOrbHoldGesture(onCancelHoldRef.current);
    }
    return () => {
      clearVoiceOrbHoldGesture(onCancelHoldRef.current);
    };
  }, [paused]);

  useEffect(() => {
    if (paused || offline || typeof Animated.loop !== 'function' || typeof Animated.sequence !== 'function' || typeof Animated.timing !== 'function') {
      return;
    }
    const breatheAnim = Animated.loop(
      Animated.sequence([
        Animated.timing(breathe, { toValue: -1.4, duration: 2400, useNativeDriver: true }),
        Animated.timing(breathe, { toValue: 0, duration: 2400, useNativeDriver: true }),
      ]),
    );
    breatheAnim.start();
    const blinkAnim = typeof Animated.delay === 'function'
      ? Animated.loop(
          Animated.sequence([
            Animated.delay(3800),
            Animated.timing(blink, { toValue: 0.12, duration: 90, useNativeDriver: true }),
            Animated.timing(blink, { toValue: 1, duration: 110, useNativeDriver: true }),
          ]),
        )
      : null;
    blinkAnim?.start();
    return () => {
      breatheAnim.stop();
      blinkAnim?.stop();
    };
  }, [blink, breathe, offline, paused]);

  useEffect(() => {
    if (paused || (mode !== 'listening' && mode !== 'speaking' && mode !== 'moving') || typeof Animated.loop !== 'function' || typeof Animated.timing !== 'function') {
      ripple.setValue(0);
      return;
    }
    ripple.setValue(0);
    const wave = Animated.loop(
      Animated.timing(ripple, { toValue: 1, duration: 1350, useNativeDriver: true }),
    );
    wave.start();
    return () => wave.stop();
  }, [mode, paused, ripple]);

  const computeRippleScale = () =>
    typeof ripple.interpolate === 'function'
      ? ripple.interpolate({ inputRange: [0, 1], outputRange: [1, 1.56] })
      : 1;
  const computeRippleOpacity = () =>
    typeof ripple.interpolate === 'function'
      ? ripple.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0.42, 0.24, 0] })
      : 0;
  const rippleScale = typeof useMemo === 'function' ? useMemo(computeRippleScale, [ripple]) : computeRippleScale();
  const rippleOpacity = typeof useMemo === 'function' ? useMemo(computeRippleOpacity, [ripple]) : computeRippleOpacity();

  const isListening = mode === 'listening';
  const isSpeaking = mode === 'speaking';
  const isThinking = mode === 'thinking';
  const isMoving = mode === 'moving';
  const ringTint = isMoving
    ? 'rgba(233, 185, 99, 0.56)'
    : isListening || isSpeaking
      ? 'rgba(99, 199, 149, 0.52)'
      : 'transparent';
  const headBg = offline ? 'rgba(232, 233, 238, 0.36)' : '#ECEDF2';
  const eyeColor = '#121318';
  const eyeW = offline ? 5 : isSpeaking ? 5 : 3.2;
  const eyeH = offline ? 2 : isListening ? 6.8 : isSpeaking ? 2.8 : 5.4;

  return (
    <View pointerEvents="none" style={[styles.botOrbVisualWrap, scale !== 1 && { transform: [{ scale }] }]}>
      {isListening || isSpeaking || isMoving ? (
        <Animated.View
          style={[
            styles.botOrbRipple,
            {
              borderColor: ringTint,
              opacity: rippleOpacity,
              transform: [{ scale: rippleScale }],
            },
          ]}
        />
      ) : null}
      <Animated.View
        style={[
          styles.botHeadShape,
          { backgroundColor: headBg, transform: [{ translateY: breathe }] },
        ]}
      >
        <Animated.View style={[styles.botEyesRow, !offline && { transform: [{ scaleY: blink }] }]}>
          <View
            style={{
              width: eyeW,
              height: isThinking ? 3.8 : eyeH,
              borderRadius: 2.2,
              backgroundColor: eyeColor,
            }}
          />
          <View
            style={{
              width: eyeW,
              height: isThinking ? 5.6 : eyeH,
              borderRadius: 2.2,
              backgroundColor: eyeColor,
            }}
          />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const LivingBotOrbFace = typeof memo === 'function' ? memo(LivingBotOrbFaceImpl) : LivingBotOrbFaceImpl;

const POSTURE_RAIL_ITEMS = [
  { id: 'P', label: '停' },
  { id: 'S', label: '坐' },
  { id: 'N', label: '站' },
  { id: 'D', label: '行' },
] as const;

const JOINT_SHORT_LABELS: Readonly<Record<string, string>> = {
  '0': '右前髋', '1': '右前大', '2': '右前小', '12': '右前轮',
  '3': '左前髋', '4': '左前大', '5': '左前小', '13': '左前轮',
  '6': '右后髋', '7': '右后大', '8': '右后小', '14': '右后轮',
  '9': '左后髋', '10': '左后大', '11': '左后小', '15': '左后轮',
};

export type HudAlertBanner = Readonly<{
  key: string;
  kind: 'fault' | 'overheat' | 'low-battery';
  severity: 'critical' | 'warning';
  text: string;
  canClearFault: boolean;
}>;

export function deriveHudAlertBanner({
  faults,
  joints,
  voltageV,
  batteryPercent,
  respectFaultOvertemp = false,
}: {
  faults: readonly HudFaultItem[];
  joints?: readonly ControlJointState[];
  voltageV?: number | null;
  batteryPercent?: number | null;
  respectFaultOvertemp?: boolean;
}): HudAlertBanner | null {
  const nonTempFaults = faults.filter(item => !item.id.startsWith('joint-temp-') && item.id !== 'control-session-error');
  if (nonTempFaults.length > 0) {
    const primary = nonTempFaults[0];
    const hasCritical = nonTempFaults.some(item => item.severity === 'critical');
    const shortText = nonTempFaults.length === 1 && primary.title.length <= 10 ? primary.title : '检测到故障';
    const canClearFault = nonTempFaults.some(item => (
      typeof item.clearable === 'boolean'
        ? item.clearable
        : item.id !== 'recovery-error' && !item.id.startsWith('joint-offline-')
    ));
    const faultSignature = [...nonTempFaults]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(item => `${item.id}:${item.componentMask ?? 0}:${item.level ?? item.severity}`)
      .join('|');
    return {
      key: `fault:${faultSignature}`,
      kind: 'fault',
      severity: hasCritical ? 'critical' : 'warning',
      text: shortText,
      canClearFault,
    };
  }

  const tempFaults = faults.filter(item => item.id.startsWith('joint-temp-'));
  const undismissedTempMask = tempFaults.reduce((mask, item) => mask | (item.componentMask ?? 0), 0);
  const allowAnyOvertemp = !respectFaultOvertemp || tempFaults.some(item => (item.componentMask ?? 0) === 0);
  const canShowOvertemp = !respectFaultOvertemp || tempFaults.length > 0;

  let hottest: { id: string; label: string; tempC: number } | null = null;
  if (canShowOvertemp) {
    for (const joint of joints ?? []) {
      if (joint?.source !== 'device' || joint.online !== true) continue;
      const tempC = joint.temperatureC;
      if (typeof tempC !== 'number' || !Number.isFinite(tempC) || tempC < 65) continue;
      if (!allowAnyOvertemp) {
        const idx = /^\d+$/.test(joint.id.trim()) ? Number.parseInt(joint.id, 10) : -1;
        if (idx < 0 || idx > 15 || (undismissedTempMask & (1 << idx)) === 0) continue;
      }
      if (!hottest || tempC > hottest.tempC) {
        hottest = { id: joint.id, label: JOINT_SHORT_LABELS[joint.id] ?? joint.label, tempC };
      }
    }
  }
  if (hottest) {
    const severity = hottest.tempC >= 75 ? 'critical' : 'warning';
    return {
      key: `overheat:${hottest.id}:${severity}`,
      kind: 'overheat',
      severity,
      text: `${hottest.label} ${Math.round(hottest.tempC)}°C`,
      canClearFault: false,
    };
  }

  const pctLive = typeof batteryPercent === 'number' && Number.isFinite(batteryPercent) && batteryPercent >= 0 && batteryPercent <= 100;
  if (pctLive && batteryPercent <= 20) {
    const severity = batteryPercent <= 10 ? 'critical' : 'warning';
    return {
      key: `low-battery:pct:${severity}`,
      kind: 'low-battery',
      severity,
      text: `电量偏低 ${Math.round(batteryPercent)}%`,
      canClearFault: false,
    };
  }

  const voltLive = typeof voltageV === 'number' && Number.isFinite(voltageV) && voltageV > 0;
  if (voltLive && voltageV < 44.5) {
    const severity = voltageV < 43.0 ? 'critical' : 'warning';
    return {
      key: `low-battery:volt:${severity}`,
      kind: 'low-battery',
      severity,
      text: severity === 'critical' ? `电量极低 ${voltageV.toFixed(1)}V` : `电量偏低 ${voltageV.toFixed(1)}V`,
      canClearFault: false,
    };
  }

  return null;
}

function resolveBatterySummary(batteryPercent?: number | null, voltageV?: number | null) {
  if (typeof batteryPercent === 'number' && Number.isFinite(batteryPercent) && batteryPercent >= 0 && batteryPercent <= 100) {
    const pct = Math.round(batteryPercent);
    return {
      text: `${pct}%`,
      fillRatio: pct / 100,
      live: true,
      fillColor: pct <= 20 ? '#EF4444' : pct <= 40 ? '#F59E0B' : '#FFFFFF',
    };
  }
  if (typeof voltageV === 'number' && Number.isFinite(voltageV) && voltageV > 0) {
    const ratio = Math.min(1, Math.max(0.14, (voltageV - 42) / 16.8));
    return {
      text: `${voltageV.toFixed(1)}V`,
      fillRatio: ratio,
      live: true,
      fillColor: voltageV < 43.0 ? '#EF4444' : voltageV < 44.5 ? '#F59E0B' : '#34D399',
    };
  }
  return {
    text: '--',
    fillRatio: 0,
    live: false,
    fillColor: 'rgba(255, 255, 255, 0.25)',
  };
}

export function controlLandscapeHud({
  robotName,
  connectionLabel,
  connectionState,
  reconnecting = false,
  onBack,
  onOpenConnection,
  onOpenJointStatus,
  statusCardOpen = false,
  onToggleStatusCard,
  statusCardOverlay,
  inputSource = 'touch',
  onClearFault,
  clearFaultReady = false,
  clearFaultConfirming = false,
  onFaultPanelClear,
  alertFaults,
  showLocalControl,
  showUnlocked,
  runtimeState,
  sessionError,
  recoveryError,
  policies,
  onSelectPolicy,
  activeStance = 'x',
  availableStances = [],
  onSelectStance,
  stanceDisabled = false,
  showBodyHeightCapsule = true,
  hudStanceExpanded = false,
  onToggleHudStanceExpanded,
  hudModesExpanded = false,
  onToggleHudModesExpanded,
  motorEnabled,
  motorBusy = false,
  motorDisabled = true,
  motorHint,
  onToggleMotor,
  postures,
  leftCategory,
  onLeftCategoryChange,
  selectedBasicAction,
  onSelectBasicAction,
  gestures = [],
  gestureCategory = 'all',
  onGestureCategoryChange,
  selectedGestureName = null,
  onSelectGesture,
  gestureGifPreview = true,
  onToggleGestureGifPreview,
  gestureDisabled = true,
  gestureHint,
  onPlayGesture,
  speedLimitPercent,
  speedLimitExpanded,
  onToggleSpeedLimitExpanded,
  onChangeSpeedLimit,
  speedMode = null,
  speedLimit = null,
  onSelectSpeedMode,
  onReconnect,
  hasDedicatedRearCamera,
  showTelemetry = true,
  dampingActive = false,
  onExitDamping,
  batteryPercent,
  voltageV,
  remainingRangeKm,
  onStop,
  stopDisabled,
  stopHint,
  docksExpanded,
  onToggleDocks,
  primaryDockExpanded = true,
  onTogglePrimaryDock,
  cameraDockExpanded = true,
  onToggleCameraDock,
  onOpenSettings,
  settingsOpen = false,
  onCloseSettings,
  settingsLabel = '设置',
  settingsMenu,
  headlightMode,
  dualCameraEnabled,
  onToggleDualCamera,
  primaryCamera,
  onSwapCamera,
  recordingActive,
  recordingDurationLabel,
  onToggleRecord,
  onCapturePhoto,
  mediaGalleryOpen = false,
  mediaGalleryThumbUri = null,
  onToggleMediaGallery,
  mediaGalleryOverlay,
  depthActive = false,
  onToggleDepth,
  depthPreview,
  forwardDirection,
  onReverseDirection,
  onChargePress,
  jointTempOpen,
  onToggleJointTemp,
  tempModuleKind,
  onTempModuleKindChange,
  jointParamsOpen,
  onToggleJointParams,
  selectedLegId,
  onSelectLegId,
  faultPanelOpen,
  onToggleFaultPanel,
  voiceChatOpen = false,
  voiceChatStatusLabel,
  voiceChatActive = false,
  voiceChatLiveState = 'idle',
  voiceChatQuietMode = false,
  voiceChatPendingReminders = 0,
  voiceChatConnected = false,
  voiceChatWalkUnlocked = false,
  voiceChatActiveMove = null,
  onToggleVoiceChat,
  onLockVoiceWalk,
  onStartHoldVoice,
  onFinishHoldVoice,
  onStopVoice,
  onBrakeMove,
  voiceChatPanel,
  lingtuModeLabel,
  lingtuModeTone = 'normal',
  lingtuPanelOpen = false,
  onToggleLingtuPanel,
  lingtuPanel,
  lingtuAvoidAvailable = false,
  lingtuAvoidActive = false,
  lingtuBusy = false,
  onToggleLingtuAvoid,
  lingtuControlBadge = null,
  lingtuControlCue = null,
  lingtuAvoidanceCue = null,
  lingtuNavTaskBar = null,
  lingtuLocalizationLabel = null,
  lingtuLocalizationTone = 'idle',
  lingtuMapPickerOpen = false,
  onCloseLingtuMapPicker,
  lingtuMapPickerOverlay,
  lingtuMiniMapVisible = false,
  lingtuMiniMapTitle = '3D 地图',
  lingtuMiniMapStatus = null,
  lingtuMiniMapSummary = null,
  lingtuMiniMapPreview = null,
  onExpandLingtuMap,
  visualTheme = 'darkGlass',
  onToggleVisualTheme,
  bodyHeightPanelOpen = false,
  onToggleBodyHeightPanel,
  bodyHeight = null,
  bodyHeightDraftM = null,
  bodyHeightBusy = false,
  bodyHeightError = null,
  bodyHeightMoving = false,
  bodyHeightLeased = false,
  bodyHeightStanding = true,
  onSetBodyHeightMode,
  onPreviewBodyHeight,
  onCommitBodyHeight,
  joints,
  hudNotice,
  joystick,
  stickFrameStyle,
  onStickFrameLayout,
  joystickSize,
  stageWidth,
  stageHeight,
  pointCloud,
  video,
  videoReceiving = false,
  rearVideo,
  rearVideoReceiving = false,
  feedback,
  confirmation,
  recovery,
  safeInsets,
  previewSafeAreaGuides,
  standbyScene = 'gallery',
  standbyPrefsReady = true,
  standbyDriveInput = null,
  standbyPaused = false,
  standbyDeferMountMs = 0,
  accentTone = 'graphite',
  alertsEnabled = true,
}: ControlLandscapeHudProps) {
  const rawConnection = connectionState ?? (connectionLabel === '已连接' ? 'connected' : connectionLabel.includes('连接中') ? 'connecting' : connectionLabel.includes('只读') ? 'readonly' : 'disconnected');
  const connection: 'connected' | 'readonly' | 'disconnected' = rawConnection === 'connected' ? 'connected' : rawConnection === 'readonly' ? 'readonly' : 'disconnected';
  const isConnecting = rawConnection === 'connecting' || (connection === 'disconnected' && reconnecting);
  const hasFrontVideo = video != null && video !== false;
  const hasRearVideo = rearVideo != null && rearVideo !== false;
  const showMainFront = primaryCamera === 'front';
  const activeMainFeed = showMainFront ? (hasFrontVideo ? video : null) : (hasRearVideo ? rearVideo : null);
  const activeMainFeedReceiving = showMainFront ? videoReceiving : rearVideoReceiving;
  const secondaryPipFeed = showMainFront ? (hasRearVideo ? rearVideo : null) : (hasFrontVideo ? video : null);
  const secondaryPipReceiving = showMainFront ? rearVideoReceiving : videoReceiving;
  const insets = {
    top: Math.max(0, safeInsets?.top ?? 0),
    right: Math.max(0, safeInsets?.right ?? 0),
    bottom: Math.max(0, safeInsets?.bottom ?? 0),
    left: Math.max(0, safeInsets?.left ?? 0),
  };
  const rawStageW = stageWidth && stageWidth > 0 ? stageWidth : 960;
  const rawStageH = stageHeight && stageHeight > 0 ? stageHeight : 540;
  const effectiveStageW = Math.max(320, rawStageW - insets.left - insets.right);
  const effectiveStageH = Math.max(240, rawStageH - insets.top - insets.bottom);
  const rawRatio = stageWidth && stageHeight && stageWidth > 0 && stageHeight > 0
    ? Math.min(effectiveStageW / 960, effectiveStageH / 540)
    : 1;
  const hudScale = rawRatio < 1
    ? Math.max(0.74, 0.28 + rawRatio * 0.72)
    : Math.min(1.20, 1 + (rawRatio - 1) * 0.20);
  const sp = (value: number) => Math.round(value * hudScale);
  const fBody = Math.max(10.5, sp(12.5));
  const fBodyLine = Math.max(14, sp(17));
  const fMeta = Math.max(9.5, sp(11));
  const fMetaLine = Math.max(13, sp(15));
  const fMode = Math.max(13, sp(15));
  const fModeLine = Math.max(18, sp(20));
  const compactStage = effectiveStageW < 900 || effectiveStageH < 460;
  const narrowStage = effectiveStageW < 760;
  const ultraNarrowStage = effectiveStageW < 640;
  const shortStage = effectiveStageH < 410;
  const edgeX = ultraNarrowStage ? 6 : narrowStage ? 8 : compactStage ? 10 : sp(16);
  const edgeTop = shortStage ? 6 : compactStage ? 8 : sp(12);
  const edgeBottom = shortStage ? 6 : compactStage ? 8 : sp(12);
  const topBarClearance = edgeTop + sp(36);
  const orbSize = effectiveStageW < 590 ? 34 : ultraNarrowStage ? 36 : narrowStage ? 38 : compactStage ? 40 : sp(46);
  const bottomBarClearance = edgeBottom + Math.max(orbSize, sp(38)) + sp(8);
  const statusOverlayTop = topBarClearance + sp(12);
  const statusOverlayBottom = bottomBarClearance + sp(6);

  const theme = typeof getControlThemeTokens === 'function' ? getControlThemeTokens(visualTheme) : null;
  const isDaylight = visualTheme === 'daylightHighContrast';
  const isBlueAccent = accentTone === 'fsdBlue';
  const dockBgColor = isDaylight ? (theme?.dockBg ?? '#F8FAFC') : DOCK_BG;
  const dockBorderColor = isDaylight ? (theme?.borderColor ?? '#0F172A') : DOCK_BORDER;
  const dockBorderWidth = isDaylight ? (theme?.borderWidth ?? 2) : 1;
  const dockDividerColor = isDaylight ? (theme?.dividerColor ?? 'rgba(15, 23, 42, 0.24)') : 'rgba(255, 255, 255, 0.10)';
  const hudInk = isDaylight ? (theme?.ink ?? '#09090B') : INK;
  const hudInkStrong = isDaylight ? (theme?.inkStrong ?? '#09090B') : '#FFFFFF';
  const hudMuted = isDaylight ? (theme?.inkMuted ?? '#334155') : MUTED;
  const hudEmerald = isDaylight ? (theme?.safe ?? '#047857') : EMERALD_INK;
  const hudDanger = isDaylight ? (theme?.danger ?? '#B91C1C') : RED_ESTOP;
  const hudTextShadow = isDaylight ? NO_TEXT_SHADOW : null;
  const daylightCardStyle = isDaylight
    ? { backgroundColor: dockBgColor, borderColor: dockBorderColor, borderWidth: dockBorderWidth }
    : null;
  const activeItemBg = isDaylight
    ? (isBlueAccent ? 'rgba(29, 78, 216, 0.18)' : 'rgba(15, 23, 42, 0.12)')
    : (isBlueAccent ? FSD_BLUE_BG : GRAPHITE_ACTIVE_BG);
  const activeSolidBg = isDaylight
    ? (isBlueAccent ? (theme?.fsdBlue ?? '#1D4ED8') : (theme?.activeSolidBg ?? '#0F172A'))
    : (isBlueAccent ? FSD_BLUE : '#323232');
  const activeIconTint = isDaylight
    ? (isBlueAccent ? '#1D4ED8' : '#09090B')
    : (isBlueAccent ? '#93C5FD' : '#F2F2F2');
  const activeBadgeBorder = isDaylight
    ? '#0F172A'
    : (isBlueAccent ? FSD_BLUE_BORDER : GRAPHITE_ACTIVE_BORDER);
  const themeToggleLabel = isDaylight ? (theme?.toggleLabel ?? '夜间') : (theme?.toggleLabel ?? '强光');
  const themeToggleA11y = isDaylight ? (theme?.toggleAccessibilityLabel ?? '切换夜间暗黑主题') : (theme?.toggleAccessibilityLabel ?? '切换正午强光主题');

  const pipW = ultraNarrowStage
    ? 112
    : narrowStage
      ? 128
      : compactStage
        ? sp(148)
        : stageWidth && stageWidth > 0
          ? Math.max(168, Math.min(210, Math.round(effectiveStageW * 0.18)))
          : sp(176);
  const pipH = Math.round((pipW * 9) / 16);
  const pipTop = topBarClearance + sp(4);
  const overlayW = Math.min(
    436,
    Math.max(260, Math.min(effectiveStageW - edgeX * 2, Math.round(effectiveStageW * (narrowStage ? 0.62 : 0.44)))),
  );
  const centerStackInset = Math.round((joystickSize || 220) + sp(24));
  const actionModalWidth = Math.min(sp(640), Math.max(280, effectiveStageW - edgeX * 2 - sp(12)));
  const actionModalTop = topBarClearance + sp(4);
  const actionModalBottom = bottomBarClearance;
  const availableActionH = Math.max(148, effectiveStageH - actionModalTop - actionModalBottom);
  const topBarHeight = topBarClearance + sp(4);
  const noticeStackTop = topBarClearance + sp(8);
  // Keep gesture grid cleanly inside the available vertical band across 360dp..720dp+ viewports.
  const gestureMaxListHeight = Math.max(
    108,
    Math.min(effectiveStageH >= 620 ? 234 : effectiveStageH >= 500 ? 194 : 154, availableActionH - sp(92)),
  );
  const voiceWingCompactTelemetry = Boolean(voiceChatOpen && voiceChatPanel) && (shortStage || compactStage);
  const voiceWingTop = voiceWingCompactTelemetry
    ? Math.max(92, edgeTop + sp(112))
    : Math.max(138, edgeTop + sp(150));
  const voiceWingBottom = bottomBarClearance;
  const voiceWingWidth = Math.min(
    340,
    Math.max(220, Math.min(Math.round(effectiveStageW * 0.44), effectiveStageW - edgeX * 2)),
  );
  const dockFont = ultraNarrowStage ? 10.5 : narrowStage ? 11 : fBody;
  const dockLine = ultraNarrowStage ? 14 : narrowStage ? 15 : fBodyLine;
  const dockPadX = ultraNarrowStage ? 4 : narrowStage ? 5 : compactStage ? 6 : sp(10);
  const camPadX = ultraNarrowStage ? 5 : narrowStage ? 4 : compactStage ? 5 : sp(7);
  const showCameraLabels = !ultraNarrowStage;

  const faults = collectHudFaults({ runtimeState, sessionError, recoveryError });
  const alertBanner = deriveHudAlertBanner({
    faults: alertFaults ?? faults,
    joints,
    voltageV,
    batteryPercent,
    respectFaultOvertemp: Boolean(alertFaults),
  });
  const signals = projectTopSignalBadges({ connection, runtimeState });
  const tempSummary = projectJointTemperatures('motor', joints);
  const standOption = postures.find(item => item.id === 'stand');
  const sitOption = postures.find(item => item.id === 'sit');
  const recoverOption = postures.find(item => item.id === 'recover');
  const recoveryModeSelected = runtimeState?.recoveryMode?.selected === true;
  const speedLimitClamped = Math.min(100, Math.max(10, Math.round(speedLimitPercent)));
  const syncedPolicyCatalog = connection === 'connected' && runtimeState?.policyCatalogStatus === 'synced';
  const visiblePolicies = policies.length > 0 || syncedPolicyCatalog
    ? policies
    : [
      { id: 'flat', label: '平地', disabled: true, selected: false, hint: '暂无可用模式' },
      { id: 'stairs', label: '楼梯', disabled: true, selected: false, hint: '暂无可用模式' },
      { id: 'platform', label: '高台', disabled: true, selected: false, hint: '暂无可用模式' },
      { id: 'spin', label: '陀螺', disabled: true, selected: false, hint: '暂无可用模式' },
      { id: 'jump', label: '跳跃', disabled: true, selected: false, hint: '暂无可用模式' },
      { id: 'runjump', label: '助跑跳', disabled: true, selected: false, hint: '暂无可用模式' },
    ];
  const visibleStances: readonly ControlStanceId[] = availableStances.length > 0 || syncedPolicyCatalog
    ? availableStances
    : ['x', 'elbow'];
  const canSwitchStance = Boolean(visibleStances.length > 1 && onSelectStance);
  const showStancePicker = canSwitchStance && !recoveryModeSelected;
  const showHeightChip = Boolean(onToggleBodyHeightPanel && showBodyHeightCapsule);
  type HudRow3ModeItem =
    | Readonly<{ kind: 'policy'; option: LandscapePolicyOption }>
    | Readonly<{ kind: 'height' }>;
  const modeItems: readonly HudRow3ModeItem[] = [
    ...visiblePolicies.map(option => ({ kind: 'policy' as const, option })),
    ...(showHeightChip ? [{ kind: 'height' as const }] : []),
  ];
  const isTwoRowModes = ultraNarrowStage && modeItems.length > 4;
  const modeRows: readonly (readonly HudRow3ModeItem[])[] = isTwoRowModes
    ? [
      modeItems.slice(0, Math.ceil(modeItems.length / 2)),
      modeItems.slice(Math.ceil(modeItems.length / 2)),
    ]
    : (modeItems.length > 0 ? [modeItems] : []);
  const hasVoiceOverlay = Boolean(voiceChatOpen && voiceChatPanel);
  const hasLingtuOverlay = Boolean(lingtuPanelOpen && lingtuPanel);
  const hasLingtuLeftRail = Boolean(lingtuPanel);
  const hasLingtuMapPickerOverlay = Boolean(lingtuMapPickerOpen && lingtuMapPickerOverlay);
  const hasMediaGalleryOverlay = Boolean(mediaGalleryOpen && mediaGalleryOverlay);
  const anyCenterFloatingPanel = (faultPanelOpen && faults.length > 0) || Boolean(recovery);
  const anyFloatingPanel = anyCenterFloatingPanel || bodyHeightPanelOpen;
  const centerModalOpen = Boolean(settingsMenu || statusCardOpen || hasMediaGalleryOverlay || hasLingtuMapPickerOverlay || leftCategory === 'action' || anyFloatingPanel);
  const leftTelemetryVisible = showTelemetry && !settingsMenu && !statusCardOpen && !hasMediaGalleryOverlay && !hasLingtuMapPickerOverlay && leftCategory !== 'action' && !(narrowStage && anyCenterFloatingPanel);
  const pipVisible = dualCameraEnabled && !settingsMenu && !statusCardOpen && !hasMediaGalleryOverlay && !hasLingtuMapPickerOverlay && leftCategory !== 'action' && !(narrowStage && anyCenterFloatingPanel);
  const miniMapVisible = Boolean(
    lingtuMiniMapVisible
    && onExpandLingtuMap
    && !settingsMenu
    && !statusCardOpen
    && !hasMediaGalleryOverlay
    && !hasLingtuMapPickerOverlay
    && leftCategory !== 'action'
    && !(narrowStage && anyCenterFloatingPanel),
  );
  const hideSticksForOverlay = Boolean(
    settingsMenu
    || statusCardOpen
    || hasMediaGalleryOverlay
    || hasLingtuMapPickerOverlay
    || leftCategory === 'action'
    || anyCenterFloatingPanel
    || (bodyHeightPanelOpen && effectiveStageH < 560)
    || hasVoiceOverlay
    || !joystick,
  );
  const miniMapW = ultraNarrowStage ? 124 : narrowStage ? 144 : compactStage ? sp(164) : sp(192);
  const miniMapH = shortStage ? 78 : compactStage ? sp(92) : sp(108);
  const miniMapAvoidsTouchStick = !hideSticksForOverlay && inputSource !== 'physical' && Boolean(joystick);
  const miniMapRight = miniMapAvoidsTouchStick && effectiveStageW >= 680
    ? Math.min(Math.max(edgeX, effectiveStageW - miniMapW - edgeX), edgeX + Math.round((joystickSize || 132) + sp(12)))
    : edgeX;
  const miniMapBottom = bottomBarClearance + sp(6);
  const heightRailW = shortStage ? 132 : 148;
  const lingtuHeightClearance = hasLingtuOverlay ? sp(52) : 0;
  // Center the card-less floating vertical slider cleanly between Row 4 speed sign (~126dp) and bottom dock.
  const heightRailMinTop = edgeTop + (shortStage ? 124 : compactStage ? 138 : sp(148));
  const heightRailTop = Math.min(
    edgeTop + lingtuHeightClearance + (shortStage ? 128 : compactStage ? 142 : sp(152)),
    Math.max(heightRailMinTop, effectiveStageH - bottomBarClearance - (shortStage ? 188 : 254)),
  );
  const heightRailAvailH = Math.max(148, effectiveStageH - bottomBarClearance - heightRailTop - (shortStage ? 12 : 18));
  const heightVerticalStageH = Math.max(
    shortStage ? 148 : 196,
    Math.min(shortStage ? 196 : 264, heightRailAvailH),
  );
  const suppressEmptyVideo = anyFloatingPanel || hasVoiceOverlay || hasMediaGalleryOverlay || hasLingtuMapPickerOverlay || leftCategory !== 'policy' || Boolean(settingsMenu) || statusCardOpen;
  const showAlertBanner = Boolean(alertsEnabled && alertBanner && !centerModalOpen && !confirmation && leftCategory === 'policy');
  const duplicateFaultFeedback = Boolean(
    showAlertBanner
    && alertBanner?.kind === 'fault'
    && feedback
    && (feedback === alertBanner.text || feedback === '设备故障，请检查设备状态' || feedback === '请检查电机故障'),
  );
  const visibleFeedback = duplicateFaultFeedback ? null : feedback;
  const noticeLeftObstacle = hasVoiceOverlay
    ? voiceWingWidth + sp(8)
    : leftTelemetryVisible
      ? Math.min(228, Math.round(effectiveStageW * (ultraNarrowStage ? 0.34 : 0.30)))
      : edgeX;
  const noticeRightObstacle = pipVisible ? edgeX + pipW + sp(8) : edgeX;
  const symmetricNoticeHalf = Math.max(
    0,
    Math.min(effectiveStageW / 2 - noticeLeftObstacle, effectiveStageW / 2 - noticeRightObstacle),
  );
  const noticeLaneLeft = symmetricNoticeHalf >= 110
    ? Math.max(edgeX, Math.round(effectiveStageW / 2 - symmetricNoticeHalf))
    : Math.max(edgeX, noticeLeftObstacle);
  const noticeLaneRight = symmetricNoticeHalf >= 110
    ? Math.max(edgeX, Math.round(effectiveStageW / 2 - symmetricNoticeHalf))
    : Math.max(edgeX, noticeRightObstacle);
  const noticeLaneAvailW = Math.max(160, effectiveStageW - noticeLaneLeft - noticeLaneRight);
  const feedbackMaxW = Math.min(320, Math.max(160, Math.min(noticeLaneAvailW, Math.round(effectiveStageW * 0.42))));
  const alertBannerMaxW = Math.min(268, Math.max(160, noticeLaneAvailW));
  const leftRow1Reserve = leftTelemetryVisible ? (ultraNarrowStage ? 142 : narrowStage ? 156 : 172) : 0;
  const extraModeDrawerH = hudModesExpanded && isTwoRowModes ? sp(28) : 0;
  const extraLingtuRailH = hasLingtuLeftRail ? sp(44) : 0;
  const speedBarTop = Math.min(
    effectiveStageH - bottomBarClearance - sp(40),
    edgeTop + extraModeDrawerH + extraLingtuRailH + (shortStage ? 150 : compactStage ? 158 : sp(170)),
  );

  const activeHeightBadgeText = bodyHeight?.active && bodyHeight.supported
    && typeof bodyHeight.currentHeightM === 'number' && Number.isFinite(bodyHeight.currentHeightM) && bodyHeight.currentHeightM > 0
    ? `${bodyHeight.currentHeightM.toFixed(2)}m`
    : null;
  const remoteControlled = runtimeState?.controlOwner === 'robot-remote';
  const remoteAvoidControlled = runtimeState?.controlOwner === 'robot-remote-avoid';
  const otherDeviceControlled = runtimeState?.controlOwner === 'remote';
  const battery = resolveBatterySummary(batteryPercent, voltageV);
  const inlineTempText = tempSummary.maxTempC !== null ? `${Math.round(tempSummary.maxTempC)}°C` : null;
  const voltageDisplayText = typeof voltageV === 'number' && Number.isFinite(voltageV) && voltageV > 0
    ? `${voltageV.toFixed(1)}V`
    : battery.live
      ? battery.text
      : null;
  const statusMetricText = voltageDisplayText && inlineTempText
    ? `${voltageDisplayText} · ${inlineTempText}`
    : voltageDisplayText ?? inlineTempText ?? '状态';

  const linearMps = typeof runtimeState?.speed?.linearMps === 'number' && Number.isFinite(runtimeState.speed.linearMps) ? runtimeState.speed.linearMps : 0;
  const lateralMps = typeof runtimeState?.speed?.lateralMps === 'number' && Number.isFinite(runtimeState.speed.lateralMps) ? runtimeState.speed.lateralMps : 0;
  const speedMag = Math.hypot(linearMps, lateralMps);
  const heroSpeedText = speedMag.toFixed(1);
  const activePostureSlot: 'P' | 'S' | 'N' | 'D' = connection !== 'connected' || motorEnabled === false
    ? 'P'
    : runtimeState?.posture === 'sitting'
      ? 'S'
      : runtimeState?.fsmState === 'walking' || runtimeState?.posture === 'standing'
        ? (speedMag > 0.04 ? 'D' : 'N')
        : 'P';

  const normalSpeedMax = speedLimit && speedLimit.normalVxMax > 0 ? speedLimit.normalVxMax : 1.0;
  const highSpeedMax = speedLimit && speedLimit.highVxMax > 0 ? speedLimit.highVxMax : 2.5;
  const formatSpeedMps = (v: number) => (v >= 10 ? v.toFixed(0) : v.toFixed(1));
  const activeBaseSpeedMax = speedMode === 'high' ? highSpeedMax : normalSpeedMax;
  const effectiveSpeedMax = activeBaseSpeedMax * (speedLimitClamped / 100);
  const speedSignValue = speedLimit?.serverScaleSupported
    ? formatSpeedMps(effectiveSpeedMax)
    : speedMode === 'high'
      ? (speedLimitClamped < 100 ? `${speedLimitClamped}%` : formatSpeedMps(highSpeedMax))
      : (speedLimitClamped < 100 ? `${speedLimitClamped}%` : formatSpeedMps(normalSpeedMax));
  const activeModeLabel = bodyHeight?.active
    ? `升降${activeHeightBadgeText ? ` ${activeHeightBadgeText}` : ''}`
    : recoveryModeSelected
      ? '恢复'
      : canSwitchStance
        ? (activeStance === 'elbow' ? '全肘' : 'X式')
        : activeStance === 'elbow'
          ? '全肘'
          : '常规';
  const selectedPolicyOption = visiblePolicies.find(opt => opt.selected)
    ?? visiblePolicies.find(opt => opt.id === 'stairs')
    ?? visiblePolicies[0]
    ?? null;
  const stanceTriggerLabel = activeStance === 'elbow' ? '全肘' : 'X式';
  const modeTriggerLabel = bodyHeight?.active
    ? (activeHeightBadgeText ? `升降 ${activeHeightBadgeText}` : '升降')
    : (selectedPolicyOption?.label ?? '模式');
  const collapsedPostureLabel = standOption?.selected
    ? '站立'
    : sitOption?.selected
      ? '坐下'
      : (recoverOption?.selected || recoveryModeSelected)
        ? '恢复'
        : '控制';

  const cycleLeftCategory = () => {
    const order: readonly HudLeftCategory[] = ['policy', 'action'];
    const next = order[(order.indexOf(leftCategory) + 1) % order.length];
    onLeftCategoryChange(next);
  };

  const showHighSpeedOption = Boolean(onSelectSpeedMode && (speedMode === 'normal' || speedMode === 'high'));
  const cleanRobotName = robotName && !/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(robotName.trim()) && robotName !== '机器狗 Wi-Fi'
    ? robotName.trim()
    : 'DOSO 机器狗';
  const wifiHeaderLabel = connection === 'connected'
    ? cleanRobotName
    : isConnecting
      ? '连接中…'
      : '连接机器狗';

  const standby3dInteractive = !activeMainFeedReceiving
    && !settingsMenu
    && !statusCardOpen
    && !hasLingtuOverlay
    && !hasLingtuMapPickerOverlay
    && !confirmation
    && !voiceChatOpen
    && !faultPanelOpen
    && !bodyHeightPanelOpen
    && !speedLimitExpanded
    && leftCategory !== 'action';
  const standby3dPaused = Boolean(standbyPaused || (!standby3dInteractive && !bodyHeightPanelOpen));
  const standbyBodyHeightM = bodyHeightDraftM ?? bodyHeight?.currentHeightM ?? null;

  return (
    <View style={styles.root} testID="control-landscape-hud" pointerEvents="box-none">
      <View pointerEvents="none" style={styles.backdrop} testID="control-video-backdrop" />
      {!activeMainFeedReceiving ? (
        <View
          pointerEvents={standby3dInteractive ? 'auto' : 'none'}
          style={[styles.standbySceneLayer, isDaylight && { backgroundColor: theme?.standbyBg ?? '#EAEEF2' }]}
          testID={`control-hud-standby-scene-${normalizeStandbyScene(standbyScene)}`}
        >
          <StandbyScene3D
            accentTone={accentTone}
            bodyHeightM={standbyBodyHeightM}
            deferMountMs={standbyDeferMountMs}
            driveInput={standbyDriveInput}
            interactive={standby3dInteractive}
            paused={standby3dPaused}
            prefsReady={standbyPrefsReady}
            scene={standbyScene}
          />
        </View>
      ) : null}
      {activeMainFeed ? (
        <View pointerEvents="none" style={[styles.media, !activeMainFeedReceiving && styles.mediaBuffering]} testID="control-media-stage">
          {activeMainFeed}
        </View>
      ) : null}

      {/* Smooth transparent-edge gradients (no hard dark bar seams) */}
      {(() => {
        const EdgeGradient = getLinearGradient();
        if (!EdgeGradient) return null;
        return (
          <>
            <EdgeGradient
              colors={['rgba(0, 0, 0, 0.10)', 'rgba(0, 0, 0, 0.02)', 'rgba(0, 0, 0, 0)']}
              locations={[0, 0.45, 1]}
              pointerEvents="none"
              style={[styles.topScrimGradient, { height: sp(64) }]}
            />
            <EdgeGradient
              colors={['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.10)']}
              locations={[0, 1]}
              pointerEvents="none"
              style={[styles.bottomScrimGradient, { height: sp(56) }]}
            />
          </>
        );
      })()}
      {previewSafeAreaGuides ? <SafeAreaGuides insets={insets} /> : null}

      <View
        pointerEvents="box-none"
        style={[styles.safeChrome, { top: insets.top, right: insets.right, bottom: insets.bottom, left: insets.left }]}
        testID="control-landscape-safe"
      >
        {/* Joystick Touch Layer (rendered FIRST at zIndex 3 / elevation 3 so capture never steals HUD/modal taps) */}
        <View
          onLayout={onStickFrameLayout}
          pointerEvents={hideSticksForOverlay || Boolean(confirmation) ? 'none' : 'box-none'}
          style={[styles.stickFrame, stickFrameStyle, hideSticksForOverlay ? styles.hiddenStickFrame : null]}
          testID="control-immersive-sticks"
        >
          {joystick}
        </View>

        {pointCloud && !settingsMenu && !statusCardOpen ? (
          <View
            pointerEvents="box-none"
            style={[styles.centerStack, { left: centerStackInset, right: centerStackInset, bottom: stickFrameStyle?.bottom ?? 72 }]}
            testID="control-hud-center-stack"
          >
            {pointCloud}
          </View>
        ) : null}

        {/* Optional Upper-Right Dual Camera / Depth PiP Window */}
        {pipVisible ? (
          <Pressable
            accessibilityLabel={`切换${depthActive ? '深度图' : showMainFront ? '后视角' : '前视角'}画面`}
            accessibilityRole="button"
            onPress={onSwapCamera}
            style={({ pressed }) => [
              styles.pipWindow,
              daylightCardStyle,
              { borderRadius: sp(10), height: pipH, right: edgeX, top: pipTop, width: pipW },
              pressed && styles.pressed,
            ]}
            testID="control-hud-pip-window"
          >
            {depthActive && depthPreview ? (
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>{depthPreview}</View>
            ) : (
              <>
                {secondaryPipFeed ? (
                  <View pointerEvents="none" style={[StyleSheet.absoluteFill, !secondaryPipReceiving && styles.mediaBuffering]}>
                    {secondaryPipFeed}
                  </View>
                ) : null}
                {!secondaryPipReceiving ? (
                  <View pointerEvents="none" style={[styles.pipPlaceholder, { gap: sp(4) }]} testID="control-hud-pip-placeholder">
                    <Ionicons color={MUTED} name="videocam-off-outline" size={sp(16)} />
                  </View>
                ) : null}
              </>
            )}
            <View pointerEvents="none" style={[styles.pipHeaderRow, { left: sp(6), top: sp(6) }]}>
              <View style={[styles.pipBadge, { borderRadius: sp(6), paddingHorizontal: sp(6), paddingVertical: sp(2) }]}>
                <Text numberOfLines={1} style={[styles.pipBadgeText, { fontSize: fMeta, lineHeight: fMetaLine }]}>
                  {depthActive ? '深度图 ⇄' : showMainFront ? (hasDedicatedRearCamera === false ? '副视窗 ⇄' : '后广角 ⇄') : '前视角 ⇄'}
                </Text>
              </View>
            </View>
            {!depthActive && !secondaryPipReceiving ? (
              <View pointerEvents="none" style={[styles.pipFooterRow, { bottom: sp(5), right: sp(6) }]}>
                <View style={[styles.pipBadge, { borderRadius: sp(5), paddingHorizontal: sp(5), paddingVertical: sp(1.5) }]}>
                  <Text numberOfLines={1} style={[styles.pipFooterText, { fontSize: Math.max(9, sp(9.5)), lineHeight: sp(12) }]}>
                    {secondaryPipFeed ? '连接中' : '未连接'}
                  </Text>
                </View>
              </View>
            ) : null}
          </Pressable>
        ) : null}

        {/* Bottom-Right Compact 3D Mini-Map Swap Card (FPV <-> 3D Map) */}
        {miniMapVisible ? (
          <Pressable
            accessibilityLabel={`展开${lingtuMiniMapTitle}`}
            accessibilityRole="button"
            hitSlop={GLOVE_HIT_SLOP}
            onPress={onExpandLingtuMap}
            style={({ pressed }) => [
              styles.miniMapCard,
              {
                backgroundColor: isDaylight ? (theme?.miniMapBg ?? '#EAEEF2') : (theme?.miniMapBg ?? 'rgba(14, 14, 14, 0.88)'),
                borderColor: isDaylight ? (theme?.borderColor ?? '#0F172A') : 'rgba(255, 255, 255, 0.18)',
                borderRadius: sp(10),
                borderWidth: dockBorderWidth,
                bottom: miniMapBottom,
                height: miniMapH,
                right: miniMapRight,
                width: miniMapW,
              },
              pressed && styles.pressed,
            ]}
            testID="control-hud-mini-map-card"
          >
            {lingtuMiniMapPreview ? (
              <View pointerEvents="none" style={StyleSheet.absoluteFill} testID="control-hud-mini-map-preview">
                {lingtuMiniMapPreview}
              </View>
            ) : (
              <View pointerEvents="none" style={styles.miniMapFallbackBody} testID="control-hud-mini-map-fallback">
                <Ionicons color={hudEmerald} name="cube-outline" size={sp(20)} />
                {lingtuMiniMapSummary ? (
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.miniMapSummaryText,
                      { color: hudInk, fontSize: Math.max(9.5, sp(10.5)), lineHeight: sp(13) },
                      hudTextShadow,
                    ]}
                  >
                    {lingtuMiniMapSummary}
                  </Text>
                ) : null}
              </View>
            )}
            <View
              pointerEvents="none"
              style={[
                styles.miniMapHeaderRow,
                { left: sp(6), right: sp(6), top: sp(5) },
              ]}
            >
              <View
                style={[
                  styles.miniMapBadge,
                  isDaylight && { backgroundColor: '#F8FAFC', borderColor: '#0F172A', borderWidth: 1.5 },
                  { borderRadius: sp(6), paddingHorizontal: sp(6), paddingVertical: sp(1.5) },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.miniMapBadgeText,
                    { color: isDaylight ? '#09090B' : '#F2F2F2', fontSize: Math.max(9.5, sp(10.5)), lineHeight: sp(13) },
                  ]}
                >
                  {lingtuMiniMapTitle}
                </Text>
              </View>
              <View
                style={[
                  styles.miniMapSwapPill,
                  isDaylight && { backgroundColor: '#0F172A' },
                  { borderRadius: sp(6), paddingHorizontal: sp(5), paddingVertical: sp(1.5) },
                ]}
                testID="control-hud-mini-map-swap-badge"
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.miniMapSwapText,
                    { color: '#FFFFFF', fontSize: Math.max(10, sp(11)), lineHeight: sp(13) },
                  ]}
                >
                  ⇄
                </Text>
              </View>
            </View>
            {lingtuMiniMapStatus ? (
              <View
                pointerEvents="none"
                style={[
                  styles.miniMapFooterRow,
                  { bottom: sp(5), left: sp(6), right: sp(6) },
                ]}
              >
                <View
                  style={[
                    styles.miniMapBadge,
                    isDaylight && { backgroundColor: '#F8FAFC', borderColor: '#0F172A', borderWidth: 1.5 },
                    { borderRadius: sp(5), maxWidth: '100%', paddingHorizontal: sp(6), paddingVertical: sp(1.5) },
                  ]}
                >
                  <View style={[styles.miniMapStatusDot, { backgroundColor: hudEmerald }]} />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.miniMapFooterText,
                      { color: isDaylight ? '#09090B' : '#EAEAEA', fontSize: Math.max(9, sp(10)), lineHeight: sp(12) },
                    ]}
                    testID="control-hud-mini-map-status"
                  >
                    {lingtuMiniMapStatus}
                  </Text>
                </View>
              </View>
            ) : null}
          </Pressable>
        ) : null}

        {/* Bottom 3 Docks (borderRadius: 10, Matte Charcoal) */}
        {!settingsMenu ? (
          <View
            pointerEvents="box-none"
            style={[styles.bottomThreeCardRow, { bottom: edgeBottom, gap: ultraNarrowStage ? 4 : narrowStage ? 5 : sp(8), left: edgeX, right: edgeX }]}
            testID="control-hud-left-controls"
          >
            {/* Left Trigger: Living Bot Orb + Settings Dock (diagonal opposite from Top-Right E-Stop) */}
            <View style={[styles.voiceOrbDock, { gap: narrowStage ? 6 : sp(8) }]} testID="control-hud-utility-card">
              {onToggleVoiceChat ? (() => {
                const moveActive = Boolean(voiceChatActiveMove?.active);
                const voiceBusyState = moveActive || voiceChatLiveState === 'listening' || voiceChatLiveState === 'thinking' || voiceChatLiveState === 'speaking' || voiceChatActive;
                const orbMode: 'idle' | 'listening' | 'thinking' | 'speaking' | 'moving' = moveActive
                  ? 'moving'
                  : voiceChatLiveState === 'listening'
                    ? 'listening'
                    : voiceChatLiveState === 'speaking'
                      ? 'speaking'
                      : voiceChatLiveState === 'thinking' || voiceChatActive
                        ? 'thinking'
                        : 'idle';
                const voiceDotColor = moveActive
                  ? '#E9B963'
                  : voiceChatLiveState === 'listening' || voiceChatLiveState === 'speaking'
                    ? '#63C795'
                    : voiceChatLiveState === 'thinking' || voiceChatQuietMode
                      ? '#E9B963'
                      : voiceChatConnected
                        ? '#63C795'
                        : '#7A7D85';
                const orbFaceScale = orbSize < 42 ? Number((orbSize / 44).toFixed(2)) : 1;
                return (
                  <Pressable
                    accessibilityLabel={
                      moveActive
                        ? '点击刹停'
                        : voiceChatOpen
                          ? '收起语音对话'
                          : voiceChatStatusLabel
                            ? `小算 ${voiceChatStatusLabel}`
                            : '打开语音对话'
                    }
                    accessibilityRole="button"
                    accessibilityState={{ expanded: voiceChatOpen, selected: voiceChatOpen || voiceBusyState }}
                    onPress={() => {
                      if (voiceOrbHoldGesture.suppressNextTap) {
                        voiceOrbHoldGesture.suppressNextTap = false;
                        return;
                      }
                      if (moveActive && onBrakeMove) {
                        onBrakeMove();
                        return;
                      }
                      if (voiceChatLiveState === 'speaking' && onStopVoice) {
                        onStopVoice();
                        return;
                      }
                      onToggleVoiceChat();
                    }}
                    onPressIn={event => {
                      if (voiceOrbHoldGesture.timer) {
                        clearTimeout(voiceOrbHoldGesture.timer);
                        voiceOrbHoldGesture.timer = null;
                      }
                      if (voiceOrbHoldGesture.suppressResetTimer) {
                        clearTimeout(voiceOrbHoldGesture.suppressResetTimer);
                        voiceOrbHoldGesture.suppressResetTimer = null;
                      }
                      voiceOrbHoldGesture.holding = false;
                      voiceOrbHoldGesture.cancelled = false;
                      voiceOrbHoldGesture.suppressNextTap = false;
                      const pageY = event?.nativeEvent?.pageY;
                      voiceOrbHoldGesture.startY = typeof pageY === 'number' && Number.isFinite(pageY) ? pageY : null;
                      if (onStartHoldVoice) {
                        voiceOrbHoldGesture.timer = setTimeout(() => {
                          voiceOrbHoldGesture.timer = null;
                          voiceOrbHoldGesture.holding = true;
                          voiceOrbHoldGesture.suppressNextTap = true;
                          onStartHoldVoice();
                        }, 260);
                      }
                    }}
      onPressOut={event => {
        if (voiceOrbHoldGesture.timer) {
          clearTimeout(voiceOrbHoldGesture.timer);
          voiceOrbHoldGesture.timer = null;
        }
        if (voiceOrbHoldGesture.holding) {
          const endY = event?.nativeEvent?.pageY;
          const slidUp =
            voiceOrbHoldGesture.startY !== null
            && typeof endY === 'number'
            && Number.isFinite(endY)
            && (voiceOrbHoldGesture.startY - endY) > 44;
          const wasCancelled = voiceOrbHoldGesture.cancelled || slidUp;
          voiceOrbHoldGesture.holding = false;
          voiceOrbHoldGesture.cancelled = false;
          voiceOrbHoldGesture.startY = null;
          if (voiceOrbHoldGesture.suppressResetTimer) clearTimeout(voiceOrbHoldGesture.suppressResetTimer);
          voiceOrbHoldGesture.suppressResetTimer = setTimeout(() => {
            voiceOrbHoldGesture.suppressResetTimer = null;
            voiceOrbHoldGesture.suppressNextTap = false;
          }, 120);
          onFinishHoldVoice?.(wasCancelled);
        } else {
          voiceOrbHoldGesture.startY = null;
          voiceOrbHoldGesture.suppressNextTap = false;
        }
      }}
                    pressRetentionOffset={{ top: 120, left: 60, right: 60, bottom: 40 }}
                    style={({ pressed }) => [
                      styles.botOrbBtn,
                      { width: orbSize, height: orbSize, borderRadius: orbSize / 2 },
                      voiceChatOpen && styles.botOrbBtnOpen,
                      moveActive && styles.botOrbBtnMoving,
                      voiceChatLiveState === 'listening' && styles.botOrbBtnListening,
                      pressed && styles.botOrbBtnPressed,
                    ]}
                    testID="control-hud-voice-toggle"
                  >
                    <LivingBotOrbFace
                      mode={orbMode}
                      offline={!voiceChatConnected && !voiceBusyState}
                      onCancelStuckHold={onFinishHoldVoice}
                      paused={Boolean(standbyPaused)}
                      scale={orbFaceScale}
                    />
                    <View
                      style={[
                        styles.botPresenceDot,
                        { backgroundColor: voiceDotColor },
                      ]}
                      testID="control-hud-voice-presence-dot"
                    />
                    {voiceChatPendingReminders > 0 ? (
                      <View style={styles.botReminderBadge} testID="control-hud-voice-reminder-badge">
                        <Text style={styles.voiceReminderBadgeText}>{String(voiceChatPendingReminders)}</Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })() : null}

              {voiceChatWalkUnlocked && onLockVoiceWalk ? (
                <Pressable
                  accessibilityLabel="立即锁定语音走动"
                  accessibilityRole="button"
                  onPress={onLockVoiceWalk}
                  style={({ pressed }) => [styles.walkUnlockBadge, pressed && styles.pressed]}
                  testID="control-hud-voice-walk-lock"
                >
                  <Ionicons color="#E9B963" name="lock-open-outline" size={12} />
                  <Text numberOfLines={1} style={styles.walkUnlockBadgeText}>走动中</Text>
                </Pressable>
              ) : null}

              {/* Settings Dock Pill — placed bottom-left (diagonal opposite from Top-Right E-Stop to eliminate mis-taps) */}
              {(() => {
                const showSettingsLabel = !narrowStage && !(voiceChatWalkUnlocked && compactStage);
                const btnHeight = shortStage ? 34 : sp(38);
                return (
                  <Pressable
                    accessibilityLabel={settingsLabel}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: settingsOpen }}
                    hitSlop={GLOVE_HIT_SLOP}
                    onPress={onOpenSettings}
                    style={({ pressed }) => [
                      styles.dockCard,
                      daylightCardStyle,
                      styles.settingsDockBtn,
                      {
                        gap: sp(5),
                        minHeight: btnHeight,
                        minWidth: btnHeight,
                        paddingHorizontal: showSettingsLabel ? sp(11) : 0,
                        paddingVertical: shortStage ? 2 : sp(3),
                      },
                      settingsOpen && { backgroundColor: activeItemBg, borderColor: activeBadgeBorder },
                      pressed && styles.pressed,
                    ]}
                    testID="control-hud-settings"
                  >
                    <Ionicons color={settingsOpen ? activeIconTint : hudInk} name="settings-outline" size={narrowStage ? 15 : sp(15)} />
                    {showSettingsLabel ? (
                      <Text numberOfLines={1} style={[styles.cardItemText, { color: hudInk, fontSize: dockFont, lineHeight: dockLine }, settingsOpen && { color: activeIconTint, fontWeight: '600' }]}>
                        设置
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })()}
            </View>

            {/* Center Dock: Collapsible (使能 | 站立 坐下 摔倒恢复 | 动作 ▾ | ‹) */}
            <View
              style={[
                styles.dockCard,
                daylightCardStyle,
                styles.dockCardShrinkable,
                {
                  gap: primaryDockExpanded ? (ultraNarrowStage ? 2 : narrowStage ? 3 : compactStage ? 4 : sp(6)) : sp(4),
                  minHeight: shortStage ? 34 : sp(38),
                  paddingHorizontal: primaryDockExpanded ? (ultraNarrowStage ? 4 : narrowStage ? 5 : compactStage ? 7 : sp(9)) : sp(8),
                  paddingVertical: shortStage ? 2 : sp(3),
                },
              ]}
              testID="control-hud-primary-card"
            >
              {primaryDockExpanded ? (
                <>
                  <Pressable
                    accessibilityHint={motorHint}
                    accessibilityLabel={motorEnabled ? '失能电机' : '使能电机'}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: motorEnabled === true, disabled: motorDisabled || motorBusy, busy: motorBusy }}
                    disabled={motorDisabled || motorBusy}
                    hitSlop={GLOVE_HIT_SLOP}
                    onPress={onToggleMotor}
                    style={({ pressed }) => [
                      styles.dockMotorBtn,
                      { gap: narrowStage ? 3 : sp(5), minHeight: shortStage ? 26 : sp(30), paddingHorizontal: narrowStage ? 3 : sp(4) },
                      (motorDisabled || motorBusy) && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                    testID="control-hud-motor-power"
                  >
                    <View style={[styles.motorDot, { borderRadius: sp(4), height: sp(7), width: sp(7) }, motorEnabled ? { backgroundColor: hudEmerald } : styles.motorDotOff]} />
                    <Text numberOfLines={1} style={[styles.dockMotorText, { color: hudInk, fontSize: dockFont, lineHeight: dockLine }, motorEnabled && { color: hudEmerald }]}>
                      {motorEnabled ? '失能' : '使能'}
                    </Text>
                  </Pressable>

                  <View style={[styles.dockDivider, { backgroundColor: dockDividerColor, height: sp(15) }]} />

                  <View style={[styles.dockPostureGroup, { gap: narrowStage ? 1 : sp(2) }]} testID="control-hud-quick-posture">
                    <Pressable
                      accessibilityHint={standOption?.hint}
                      accessibilityLabel="起立"
                      accessibilityRole="button"
                      accessibilityState={{ disabled: standOption?.disabled ?? true, selected: standOption?.selected ?? false }}
                      disabled={standOption?.disabled ?? true}
                      hitSlop={GLOVE_HIT_SLOP}
                      onPress={() => standOption?.onPress()}
                      style={({ pressed }) => [
                        styles.cardItemBtn,
                        { minHeight: shortStage ? 26 : sp(30), paddingHorizontal: dockPadX },
                        standOption?.selected && (isDaylight ? { backgroundColor: activeItemBg } : styles.dockItemBtnActive),
                        (standOption?.disabled ?? true) && styles.disabled,
                        pressed && styles.pressed,
                      ]}
                      testID="control-hud-quick-stand"
                    >
                      <Text numberOfLines={1} style={[styles.cardItemText, { color: hudInk, fontSize: dockFont, lineHeight: dockLine }, standOption?.selected && { color: hudInkStrong, fontWeight: '700' }]}>站立</Text>
                    </Pressable>

                    <Pressable
                      accessibilityHint={sitOption?.hint}
                      accessibilityLabel="坐下"
                      accessibilityRole="button"
                      accessibilityState={{ disabled: sitOption?.disabled ?? true, selected: sitOption?.selected ?? false }}
                      disabled={sitOption?.disabled ?? true}
                      hitSlop={GLOVE_HIT_SLOP}
                      onPress={() => sitOption?.onPress()}
                      style={({ pressed }) => [
                        styles.cardItemBtn,
                        { minHeight: shortStage ? 26 : sp(30), paddingHorizontal: dockPadX },
                        sitOption?.selected && (isDaylight ? { backgroundColor: activeItemBg } : styles.dockItemBtnActive),
                        (sitOption?.disabled ?? true) && styles.disabled,
                        pressed && styles.pressed,
                      ]}
                      testID="control-hud-quick-sit"
                    >
                      <Text numberOfLines={1} style={[styles.cardItemText, { color: hudInk, fontSize: dockFont, lineHeight: dockLine }, sitOption?.selected && { color: hudInkStrong, fontWeight: '700' }]}>坐下</Text>
                    </Pressable>

                    {recoverOption ? (
                      <Pressable
                        accessibilityHint={recoverOption.hint}
                        accessibilityLabel={recoverOption.label}
                        accessibilityRole="button"
                        accessibilityState={{ disabled: recoverOption.disabled || recoverOption.selected, selected: recoverOption.selected }}
                        disabled={recoverOption.disabled || recoverOption.selected}
                        hitSlop={GLOVE_HIT_SLOP}
                        onPress={() => {
                          if (!recoverOption.disabled && !recoverOption.selected) recoverOption.onPress();
                        }}
                        style={({ pressed }) => [
                          styles.cardItemBtn,
                          { minHeight: shortStage ? 26 : sp(30), paddingHorizontal: dockPadX },
                          (recoverOption.selected || recoveryModeSelected) && { backgroundColor: activeItemBg },
                          recoverOption.label === '确认恢复' && styles.cardItemBtnDanger,
                          recoverOption.disabled && !recoverOption.selected && styles.disabled,
                          pressed && styles.pressed,
                        ]}
                        testID={(recoverOption.selected ? 'control-hud-posture-selected-' : 'control-hud-posture-') + 'recover'}
                      >
                        <Text numberOfLines={1} style={[styles.cardItemText, { color: hudInk, fontSize: dockFont, lineHeight: dockLine }, (recoverOption.selected || recoveryModeSelected || recoverOption.label === '确认恢复') && { color: recoverOption.label === '确认恢复' ? '#FFFFFF' : hudInkStrong, fontWeight: '700' }]}>
                          {recoverOption.label}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>

                  <View style={[styles.dockDivider, { backgroundColor: dockDividerColor, height: sp(15) }]} />

                  <View style={[styles.dockCategories, { gap: narrowStage ? 1 : sp(2) }]} testID="control-hud-left-category-tabs">
                    <Pressable
                      accessibilityLabel="动作"
                      accessibilityRole="tab"
                      accessibilityState={{ selected: leftCategory === 'action' }}
                      hitSlop={GLOVE_HIT_SLOP}
                      onPress={() => onLeftCategoryChange(leftCategory === 'action' ? 'policy' : 'action')}
                      style={({ pressed }) => [
                        styles.cardItemBtn,
                        { minHeight: shortStage ? 26 : sp(30), paddingHorizontal: dockPadX },
                        leftCategory === 'action' && { backgroundColor: activeSolidBg },
                        pressed && styles.pressed,
                      ]}
                      testID="control-hud-category-action"
                    >
                      <Text numberOfLines={1} style={[styles.cardItemText, { color: hudInk, fontSize: dockFont, lineHeight: dockLine }, leftCategory === 'action' && { color: '#FFFFFF', fontWeight: '700' }]}>
                        动作 ▾
                      </Text>
                    </Pressable>
                  </View>

                  {onTogglePrimaryDock ? (
                    <>
                      <View style={[styles.dockDivider, { backgroundColor: dockDividerColor, height: sp(15) }]} />
                      <Pressable
                        accessibilityLabel="收起控制栏"
                        accessibilityRole="button"
                        accessibilityState={{ expanded: true }}
                        onPress={onTogglePrimaryDock}
                        style={({ pressed }) => [
                          styles.dockFoldBtn,
                          { height: shortStage ? 26 : sp(28), width: shortStage ? 22 : sp(24) },
                          pressed && styles.pressed,
                        ]}
                        testID="control-hud-primary-dock-toggle"
                      >
                        <Ionicons color="#B8B8B8" name="chevron-back" size={narrowStage ? 13 : sp(14)} />
                      </Pressable>
                    </>
                  ) : null}
                </>
              ) : (
                <Pressable
                  accessibilityLabel="展开控制栏"
                  accessibilityRole="button"
                  accessibilityState={{ expanded: false }}
                  onPress={onTogglePrimaryDock}
                  style={({ pressed }) => [
                    styles.dockMotorBtn,
                    { gap: sp(5), minHeight: shortStage ? 26 : sp(30), paddingHorizontal: sp(3) },
                    pressed && styles.pressed,
                  ]}
                  testID="control-hud-primary-dock-toggle"
                >
                  <View style={[styles.motorDot, { borderRadius: sp(4), height: sp(7), width: sp(7) }, motorEnabled ? styles.motorDotArmed : styles.motorDotOff]} />
                  <Text numberOfLines={1} style={[styles.cardItemText, { fontSize: dockFont, lineHeight: dockLine }, motorEnabled && styles.dockMotorTextArmed]}>
                    {collapsedPostureLabel}
                  </Text>
                  <Ionicons color="#B8B8B8" name="chevron-forward" size={narrowStage ? 13 : sp(14)} />
                </Pressable>
              )}
            </View>

            {/* Right Dock: Collapsible (抓拍 | 录屏 | 深度 | 双摄 | 切镜 | ›) */}
            <View
              style={[
                styles.dockCard,
                daylightCardStyle,
                styles.dockCardShrinkable,
                {
                  gap: cameraDockExpanded ? (narrowStage ? 1 : sp(2)) : sp(2),
                  minHeight: shortStage ? 34 : sp(38),
                  paddingHorizontal: cameraDockExpanded ? (narrowStage ? 3 : sp(5)) : sp(6),
                  paddingVertical: shortStage ? 2 : sp(3),
                },
              ]}
              testID="control-hud-camera-rail"
            >
              {cameraDockExpanded ? (
                <>
                  <Pressable
                    accessibilityLabel="拍照保存画面"
                    accessibilityRole="button"
                    hitSlop={GLOVE_HIT_SLOP}
                    onPress={onCapturePhoto}
                    style={({ pressed }) => [styles.cardItemBtn, { gap: sp(3), minHeight: shortStage ? 26 : sp(30), paddingHorizontal: camPadX }, pressed && styles.pressed]}
                    testID="control-hud-photo-capture"
                  >
                    <Ionicons color={hudInk} name="camera-outline" size={narrowStage ? 13 : sp(14)} />
                    {showCameraLabels ? <Text numberOfLines={1} style={[styles.cardItemText, { color: hudInk, fontSize: dockFont, lineHeight: dockLine }]}>抓拍</Text> : null}
                  </Pressable>

                  <Pressable
                    accessibilityLabel={recordingActive ? '结束录屏' : '开始录屏'}
                    accessibilityRole="button"
                    accessibilityState={{ selected: recordingActive }}
                    hitSlop={GLOVE_HIT_SLOP}
                    onPress={onToggleRecord}
                    style={({ pressed }) => [
                      styles.cardItemBtn,
                      { gap: sp(3), minHeight: shortStage ? 26 : sp(30), paddingHorizontal: camPadX },
                      recordingActive && styles.cardItemBtnDanger,
                      pressed && styles.pressed,
                    ]}
                    testID="control-hud-record-toggle"
                  >
                    <Ionicons color={recordingActive ? (isDaylight ? '#FFFFFF' : '#FCA5A5') : hudInk} name={recordingActive ? 'stop-circle-outline' : 'videocam-outline'} size={narrowStage ? 13 : sp(14)} />
                    {showCameraLabels ? <Text numberOfLines={1} style={[styles.cardItemText, { color: hudInk, fontSize: dockFont, lineHeight: dockLine }, recordingActive && styles.cardItemTextActive]}>录屏</Text> : null}
                  </Pressable>

                  {onToggleMediaGallery ? (
                    <Pressable
                      accessibilityLabel={mediaGalleryOpen ? '关闭相册' : '打开相册'}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: mediaGalleryOpen, selected: mediaGalleryOpen }}
                      hitSlop={GLOVE_HIT_SLOP}
                      onPress={onToggleMediaGallery}
                      style={({ pressed }) => [
                        styles.cardItemBtn,
                        { gap: sp(3), minHeight: shortStage ? 26 : sp(30), paddingHorizontal: camPadX },
                        mediaGalleryOpen && { backgroundColor: activeItemBg },
                        pressed && styles.pressed,
                      ]}
                      testID="control-hud-media-gallery"
                    >
                      {mediaGalleryThumbUri ? (
                        <Image
                          resizeMode="cover"
                          source={{ uri: mediaGalleryThumbUri }}
                          style={{ borderRadius: 3, height: narrowStage ? 14 : sp(15), width: narrowStage ? 14 : sp(15) }}
                        />
                      ) : (
                        <Ionicons color={mediaGalleryOpen ? activeIconTint : hudInk} name="images-outline" size={narrowStage ? 13 : sp(14)} />
                      )}
                      {showCameraLabels ? (
                        <Text numberOfLines={1} style={[styles.cardItemText, { color: hudInk, fontSize: dockFont, lineHeight: dockLine }, mediaGalleryOpen && { color: hudInkStrong, fontWeight: '700' }]}>相册</Text>
                      ) : null}
                    </Pressable>
                  ) : null}

                  <Pressable
                    accessibilityLabel={depthActive ? '关闭深度图叠层' : '开启深度图预览'}
                    accessibilityRole="button"
                    accessibilityState={{ selected: depthActive }}
                    hitSlop={GLOVE_HIT_SLOP}
                    onPress={onToggleDepth}
                    style={({ pressed }) => [
                      styles.cardItemBtn,
                      { gap: sp(3), minHeight: shortStage ? 26 : sp(30), paddingHorizontal: camPadX },
                      depthActive && { backgroundColor: activeItemBg },
                      pressed && styles.pressed,
                    ]}
                    testID="control-hud-depth-toggle"
                  >
                    <Ionicons color={depthActive ? activeIconTint : hudInk} name="radio-button-on-outline" size={narrowStage ? 13 : sp(14)} />
                    {showCameraLabels ? <Text numberOfLines={1} style={[styles.cardItemText, { color: hudInk, fontSize: dockFont, lineHeight: dockLine }, depthActive && { color: hudInkStrong, fontWeight: '700' }]}>深度</Text> : null}
                  </Pressable>

                  {hasDedicatedRearCamera !== false ? (
                    <>
                      <Pressable
                        accessibilityLabel={dualCameraEnabled ? '关闭双广角，切为单广角' : '开启双广角'}
                        accessibilityRole="button"
                        accessibilityState={{ selected: dualCameraEnabled }}
                        hitSlop={GLOVE_HIT_SLOP}
                        onPress={onToggleDualCamera}
                        style={({ pressed }) => [
                          styles.cardItemBtn,
                          { gap: sp(3), minHeight: shortStage ? 26 : sp(30), paddingHorizontal: camPadX },
                          dualCameraEnabled && { backgroundColor: activeItemBg },
                          pressed && styles.pressed,
                        ]}
                        testID="control-hud-camera-count-toggle"
                      >
                        <Ionicons color={dualCameraEnabled ? activeIconTint : hudInk} name={dualCameraEnabled ? 'albums-outline' : 'square-outline'} size={narrowStage ? 13 : sp(14)} />
                        {showCameraLabels ? <Text numberOfLines={1} style={[styles.cardItemText, { color: hudInk, fontSize: dockFont, lineHeight: dockLine }, dualCameraEnabled && { color: hudInkStrong, fontWeight: '700' }]}>双摄</Text> : null}
                      </Pressable>

                      <Pressable
                        accessibilityLabel={`切换相机视角，当前${showMainFront ? '前视角' : '后视角'}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected: !showMainFront }}
                        hitSlop={GLOVE_HIT_SLOP}
                        onPress={onSwapCamera}
                        style={({ pressed }) => [
                          styles.cardIconOnlyBtn,
                          { height: shortStage ? 26 : sp(28), width: shortStage ? 26 : sp(28) },
                          !showMainFront && { backgroundColor: activeItemBg },
                          pressed && styles.pressed,
                        ]}
                        testID="control-hud-camera-swap"
                      >
                        <Ionicons color={!showMainFront ? activeIconTint : (isDaylight ? hudInk : '#D4D4D4')} name="camera-reverse-outline" size={narrowStage ? 13 : sp(14)} />
                      </Pressable>
                    </>
                  ) : null}

                  {onToggleCameraDock ? (
                    <Pressable
                      accessibilityLabel="收起相机栏"
                      accessibilityRole="button"
                      accessibilityState={{ expanded: true }}
                      onPress={onToggleCameraDock}
                      style={({ pressed }) => [
                        styles.dockFoldBtn,
                        { height: shortStage ? 26 : sp(28), width: shortStage ? 22 : sp(24) },
                        pressed && styles.pressed,
                      ]}
                      testID="control-hud-camera-dock-toggle"
                    >
                      <Ionicons color="#B8B8B8" name="chevron-forward" size={narrowStage ? 13 : sp(14)} />
                    </Pressable>
                  ) : null}
                </>
              ) : (
                <Pressable
                  accessibilityLabel="展开相机栏"
                  accessibilityRole="button"
                  accessibilityState={{ expanded: false }}
                  onPress={onToggleCameraDock}
                  style={({ pressed }) => [
                    styles.cardItemBtn,
                    { gap: sp(4), minHeight: shortStage ? 26 : sp(30), paddingHorizontal: sp(5) },
                    recordingActive && styles.cardItemBtnDanger,
                    pressed && styles.pressed,
                  ]}
                  testID="control-hud-camera-dock-toggle"
                >
                  <Ionicons color="#B8B8B8" name="chevron-back" size={narrowStage ? 13 : sp(14)} />
                  {recordingActive ? <View style={styles.recordingDot} /> : null}
                  <Ionicons color={recordingActive ? '#FCA5A5' : INK} name="camera-outline" size={narrowStage ? 13 : sp(14)} />
                  {recordingActive && recordingDurationLabel ? (
                    <Text numberOfLines={1} style={[styles.cardItemText, { fontSize: dockFont, lineHeight: dockLine }, styles.cardItemTextActive]}>
                      {recordingDurationLabel}
                    </Text>
                  ) : null}
                </Pressable>
              )}
            </View>
          </View>
        ) : null}

        {/* Top-Left Vertical Spatial Telemetry Column (Own HUD layer at zIndex 7 / elevation 7 so modals & voice wing NEVER sit underneath it) */}
        {leftTelemetryVisible ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.leftTelemetryCol,
              isDaylight && [
                daylightCardStyle,
                { borderRadius: sp(10), paddingHorizontal: sp(8), paddingVertical: sp(6) },
              ],
              { left: edgeX, top: edgeTop, gap: voiceWingCompactTelemetry ? sp(2) : sp(4), maxWidth: Math.round(effectiveStageW * 0.56) },
            ]}
            testID="control-hud-left-telemetry"
          >
            {/* Row 1: Posture Gear Rail (停 坐 站 行) + Inline Compact Battery Bar */}
            <View style={[styles.gearBatteryRow, { gap: sp(10) }]}>
              <View style={[styles.gearRail, { gap: sp(7) }]} testID="control-hud-posture-rail">
                {POSTURE_RAIL_ITEMS.map(item => {
                  const active = item.id === activePostureSlot;
                  return (
                    <Text
                      key={item.id}
                      style={[
                        styles.gearChar,
                        isDaylight && { color: hudMuted, ...NO_TEXT_SHADOW },
                        { fontSize: sp(13), lineHeight: sp(17) },
                        active && (isDaylight ? { color: hudInkStrong, fontWeight: '800' } : styles.gearCharActive),
                      ]}
                    >
                      {item.label}
                    </Text>
                  );
                })}
              </View>

              <View style={[styles.batteryInline, { gap: sp(5) }]} testID="control-hud-battery-bar">
                <View style={styles.batteryShellWrap}>
                  <View style={[styles.batteryShell, isDaylight && { borderColor: '#0F172A' }, { height: sp(11), width: sp(22) }]}>
                    <View
                      style={[
                        styles.batteryFill,
                        {
                          width: `${Math.round(battery.fillRatio * 100)}%`,
                          backgroundColor: isDaylight && battery.fillColor === '#FFFFFF' ? '#047857' : battery.fillColor,
                        },
                      ]}
                    />
                  </View>
                  <View style={[styles.batteryCap, isDaylight && { backgroundColor: '#0F172A' }, { height: sp(5) }]} />
                </View>
                <Text numberOfLines={1} style={[styles.batteryInlineText, isDaylight && { color: hudInk, ...NO_TEXT_SHADOW }, { fontSize: fMeta, lineHeight: fMetaLine }, !battery.live && (isDaylight ? { color: hudMuted } : styles.batteryMutedText)]}>
                  {battery.text}
                </Text>
              </View>
            </View>

            {/* Row 2: Hero Speed */}
            <View style={[styles.heroSpeedRow, { gap: sp(8) }]}>
              <View pointerEvents="none" style={styles.heroSpeedBlock} testID="control-hud-hero-speed">
                <Text
                  style={[
                    styles.heroSpeedNum,
                    isDaylight && { color: hudInkStrong, fontWeight: '600', ...NO_TEXT_SHADOW },
                    {
                      fontSize: voiceWingCompactTelemetry ? 22 : shortStage ? 28 : compactStage ? 32 : sp(38),
                      lineHeight: voiceWingCompactTelemetry ? 25 : shortStage ? 31 : compactStage ? 36 : sp(42),
                    },
                  ]}
                >
                  {heroSpeedText}
                </Text>
                <Text style={[styles.heroSpeedUnit, isDaylight && { color: hudMuted, ...NO_TEXT_SHADOW }, { fontSize: Math.max(10, sp(11.5)), lineHeight: sp(15) }]}>m/s</Text>
              </View>
            </View>

            {/* Row 3: Unified Inline Horizontal Accordion Pill ([ X式 ▸ | 平地 ▸ ]) */}
            <View style={[styles.modeTerrainRow, { alignItems: 'flex-start', flexDirection: 'row' }]}>
              <View style={[styles.hudAccordionPill, { gap: sp(4) }]}>
                {showStancePicker ? (
                  hudStanceExpanded ? (
                    <View style={[styles.stanceInlineRow, { gap: sp(3) }]} testID="control-hud-mode-header">
                      <View style={[styles.stanceInlineRow, { gap: sp(3) }]} testID="control-hud-stance-menu">
                        {visibleStances.map(stanceId => {
                          const selected = activeStance === stanceId;
                          const stanceLabel = stanceId === 'elbow' ? '全肘' : 'X式';
                          const disabled = stanceDisabled && !selected;
                          return (
                            <Pressable
                              key={stanceId}
                              accessibilityLabel={`切换形态${stanceLabel}`}
                              accessibilityRole="button"
                              accessibilityState={{ disabled, selected }}
                              disabled={disabled}
                              hitSlop={4}
                              onPress={() => {
                                if (selected) {
                                  onToggleHudStanceExpanded?.();
                                } else if (!stanceDisabled) {
                                  onSelectStance?.(stanceId);
                                }
                              }}
                              style={({ pressed }) => [
                                styles.terrainGhostBtn,
                                { paddingHorizontal: narrowStage ? 6 : sp(8), paddingVertical: sp(3) },
                                selected && (isDaylight ? { backgroundColor: activeItemBg } : styles.terrainGhostBtnSelected),
                                stanceDisabled && !selected && styles.disabled,
                                pressed && styles.pressed,
                              ]}
                              testID={`control-hud-stance-${stanceId}`}
                            >
                              <Text
                                numberOfLines={1}
                                style={[
                                  styles.terrainGhostText,
                                  isDaylight && { color: hudMuted, ...NO_TEXT_SHADOW },
                                  { fontSize: fMode, lineHeight: fModeLine },
                                  selected && (isDaylight ? { color: hudInkStrong, fontWeight: '700' } : styles.terrainGhostTextSelected),
                                ]}
                              >
                                {stanceLabel}
                              </Text>
                            </Pressable>
                          );
                        })}
                        <Pressable
                          accessibilityLabel="收起形态选择"
                          accessibilityRole="button"
                          hitSlop={GLOVE_HIT_SLOP}
                          onPress={onToggleHudStanceExpanded}
                          style={({ pressed }) => [
                            styles.terrainGhostBtn,
                            { paddingHorizontal: sp(5), paddingVertical: sp(3) },
                            pressed && styles.pressed,
                          ]}
                          testID="control-hud-stance-collapse"
                        >
                          <Text style={[styles.modeToggleText, isDaylight && { color: hudInk, ...NO_TEXT_SHADOW }, { fontSize: fMode, lineHeight: fModeLine }]}>‹</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : (
                    <Pressable
                      accessibilityLabel={`切换形态，当前 ${stanceTriggerLabel}`}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: false }}
                      hitSlop={GLOVE_HIT_SLOP}
                      onPress={onToggleHudStanceExpanded}
                      style={({ pressed }) => [
                        styles.terrainGhostBtn,
                        { paddingHorizontal: narrowStage ? 6 : sp(8), paddingVertical: sp(3) },
                        pressed && styles.pressed,
                      ]}
                      testID="control-hud-mode-header"
                    >
                      <Text numberOfLines={1} style={[styles.fsdModeText, isDaylight && { color: hudInkStrong, ...NO_TEXT_SHADOW }, { fontSize: fMode, lineHeight: fModeLine }]}>
                        {`${stanceTriggerLabel} ▸`}
                      </Text>
                    </Pressable>
                  )
                ) : (
                  <Pressable
                    accessibilityLabel={recoveryModeSelected ? '恢复模式' : `当前模式 ${activeModeLabel}`}
                    accessibilityRole="button"
                    hitSlop={GLOVE_HIT_SLOP}
                    onPress={() => {
                      if (bodyHeight?.active && onToggleBodyHeightPanel) {
                        onToggleBodyHeightPanel();
                      } else if (onToggleHudModesExpanded) {
                        onToggleHudModesExpanded();
                      } else {
                        cycleLeftCategory();
                      }
                    }}
                    style={({ pressed }) => [
                      styles.terrainGhostBtn,
                      { paddingHorizontal: narrowStage ? 6 : sp(8), paddingVertical: sp(3) },
                      pressed && styles.pressed,
                    ]}
                    testID="control-hud-mode-header"
                  >
                    <Text numberOfLines={1} style={[styles.fsdModeText, isDaylight && { color: hudInkStrong, ...NO_TEXT_SHADOW }, { fontSize: fMode, lineHeight: fModeLine }]}>
                      {activeModeLabel}
                    </Text>
                  </Pressable>
                )}

                {modeItems.length > 0 ? (
                  <>
                    <View style={[styles.modeGroupDivider, isDaylight && { backgroundColor: dockDividerColor }, { height: sp(14), marginHorizontal: sp(2) }]} />
                    {hudModesExpanded && modeRows.length > 0 ? (
                      <View style={[styles.stanceInlineRow, { gap: sp(3) }]}>
                        <View style={[styles.terrainRowsCol, { gap: sp(3) }]}>
                          {modeRows.map((row, rowIdx) => (
                            <View
                              key={rowIdx}
                              style={[styles.terrainInlineRow, { gap: sp(3) }]}
                              testID={`control-hud-terrain-row-${rowIdx}`}
                            >
                              {row.map(item => item.kind === 'policy' ? (
                                <Pressable
                                  key={item.option.id}
                                  accessibilityHint={item.option.hint}
                                  accessibilityLabel={`运动模式${item.option.label}`}
                                  accessibilityRole="button"
                                  accessibilityState={{ disabled: item.option.disabled || item.option.selected, selected: item.option.selected }}
                                  disabled={item.option.disabled || item.option.selected}
                                  hitSlop={GLOVE_HIT_SLOP}
                                  onPress={() => {
                                    if (!item.option.disabled && !item.option.selected) onSelectPolicy(item.option.id);
                                  }}
                                  style={({ pressed }) => [
                                    styles.terrainGhostBtn,
                                    { paddingHorizontal: narrowStage ? 6 : sp(8), paddingVertical: sp(3) },
                                    item.option.selected && (isDaylight ? { backgroundColor: activeItemBg } : styles.terrainGhostBtnSelected),
                                    item.option.disabled && !item.option.selected && styles.disabled,
                                    pressed && styles.pressed,
                                  ]}
                                  testID={`control-hud-terrain-capsule-${item.option.id}`}
                                >
                                  <Text
                                    numberOfLines={1}
                                    style={[
                                      styles.terrainGhostText,
                                      isDaylight && { color: hudMuted, ...NO_TEXT_SHADOW },
                                      { fontSize: fMode, lineHeight: fModeLine },
                                      item.option.selected && (isDaylight ? { color: hudInkStrong, fontWeight: '700' } : styles.terrainGhostTextSelected),
                                    ]}
                                  >
                                    {item.option.label}
                                  </Text>
                                </Pressable>
                              ) : (
                                <Pressable
                                  key="height"
                                  accessibilityLabel={bodyHeight?.active ? '运动模式升降，已开启' : '运动模式升降'}
                                  accessibilityRole="button"
                                  accessibilityState={{ expanded: bodyHeightPanelOpen, selected: Boolean(bodyHeight?.active) || bodyHeightPanelOpen }}
                                  hitSlop={GLOVE_HIT_SLOP}
                                  onPress={onToggleBodyHeightPanel}
                                  style={({ pressed }) => [
                                    styles.terrainGhostBtn,
                                    { paddingHorizontal: narrowStage ? 6 : sp(8), paddingVertical: sp(3) },
                                    (Boolean(bodyHeight?.active) || bodyHeightPanelOpen) && (isDaylight ? { backgroundColor: activeItemBg } : styles.terrainGhostBtnSelected),
                                    pressed && styles.pressed,
                                  ]}
                                  testID="control-hud-terrain-capsule-height"
                                >
                                  <Text
                                    numberOfLines={1}
                                    style={[
                                      styles.terrainGhostText,
                                      isDaylight && { color: hudMuted, ...NO_TEXT_SHADOW },
                                      { fontSize: fMode, lineHeight: fModeLine },
                                      (Boolean(bodyHeight?.active) || bodyHeightPanelOpen) && (isDaylight ? { color: hudInkStrong, fontWeight: '700' } : styles.terrainGhostTextSelected),
                                    ]}
                                  >
                                    升降
                                  </Text>
                                </Pressable>
                              ))}
                            </View>
                          ))}
                        </View>
                        <Pressable
                          accessibilityLabel="收起运动模式"
                          accessibilityRole="button"
                          accessibilityState={{ expanded: true }}
                          hitSlop={GLOVE_HIT_SLOP}
                          onPress={onToggleHudModesExpanded}
                          style={({ pressed }) => [
                            styles.terrainGhostBtn,
                            { paddingHorizontal: sp(5), paddingVertical: sp(3) },
                            pressed && styles.pressed,
                          ]}
                          testID="control-hud-mode-drawer-toggle"
                        >
                          <Text style={[styles.modeToggleText, isDaylight && { color: hudInk, ...NO_TEXT_SHADOW }, { fontSize: fMode, lineHeight: fModeLine }]}>‹</Text>
                        </Pressable>
                      </View>
                    ) : (
                      <Pressable
                        accessibilityLabel="展开运动模式"
                        accessibilityRole="button"
                        accessibilityState={{ expanded: false }}
                        hitSlop={GLOVE_HIT_SLOP}
                        onPress={onToggleHudModesExpanded}
                        style={({ pressed }) => [
                          styles.terrainGhostBtn,
                          { paddingHorizontal: narrowStage ? 6 : sp(8), paddingVertical: sp(3) },
                          pressed && styles.pressed,
                        ]}
                        testID="control-hud-mode-drawer-toggle"
                      >
                        <Text numberOfLines={1} style={[styles.fsdModeText, isDaylight && { color: hudInkStrong, ...NO_TEXT_SHADOW }, { fontSize: fMode, lineHeight: fModeLine }]}>
                          {`${modeTriggerLabel} ▸`}
                        </Text>
                      </Pressable>
                    )}
                  </>
                ) : null}
              </View>
            </View>

            {!voiceWingCompactTelemetry && (lingtuControlBadge || lingtuControlCue || lingtuAvoidanceCue) ? (
              <View style={[styles.microStatusRow, { gap: sp(6), marginTop: sp(4) }]} testID="control-hud-lingtu-state">
                {lingtuControlBadge ? (
                  <View
                    style={[
                      styles.microTag,
                      lingtuControlBadge.tone === 'error' && styles.microTagDanger,
                      lingtuControlBadge.tone === 'warn' && styles.microTagWarn,
                    ]}
                    testID="control-hud-lingtu-owner"
                  >
                    <View
                      style={[
                        styles.microDot,
                        lingtuControlBadge.tone === 'error'
                          ? styles.microDotError
                          : lingtuControlBadge.tone === 'warn'
                            ? styles.microDotWarn
                            : lingtuControlBadge.tone === 'ok'
                              ? styles.microDotArmed
                              : styles.microDotOff,
                      ]}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.microTagText,
                        { fontSize: Math.max(9.5, sp(10.5)), lineHeight: sp(13) },
                        lingtuControlBadge.tone === 'error' && { color: '#FCA5A5' },
                        lingtuControlBadge.tone === 'warn' && { color: '#FDE68A' },
                      ]}
                    >
                      {lingtuControlBadge.label}
                    </Text>
                  </View>
                ) : null}
                {lingtuControlCue ? (
                  <View style={[styles.microTag, styles.microTagWarn]} testID="control-hud-lingtu-cue">
                    <Text numberOfLines={1} style={[styles.microTagText, { color: '#FDE68A', fontSize: Math.max(9.5, sp(10.5)), lineHeight: sp(13) }]}>
                      {lingtuControlCue.label}
                    </Text>
                  </View>
                ) : null}
                {lingtuAvoidanceCue ? (
                  <View
                    style={[
                      styles.microTag,
                      lingtuAvoidanceCue.tone === 'error' && styles.microTagDanger,
                      lingtuAvoidanceCue.tone === 'warn' && styles.microTagWarn,
                    ]}
                    testID="control-hud-lingtu-avoidance"
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.microTagText,
                        { fontSize: Math.max(9.5, sp(10.5)), lineHeight: sp(13) },
                        lingtuAvoidanceCue.tone === 'ok' && { color: EMERALD_INK },
                        lingtuAvoidanceCue.tone === 'error' && { color: '#FCA5A5' },
                        lingtuAvoidanceCue.tone === 'warn' && { color: '#FDE68A' },
                      ]}
                    >
                      {lingtuAvoidanceCue.label}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}

            {!voiceWingCompactTelemetry && hasLingtuLeftRail && !hasVoiceOverlay && !anyFloatingPanel && !confirmation ? (
              <View pointerEvents="box-none" style={{ marginTop: sp(6) }} testID="control-lingtu-overlay">
                {lingtuPanel}
              </View>
            ) : null}

            {/* Row 5: Speed Limit Sign Below Lingtu Strip */}
            {!voiceWingCompactTelemetry ? (
              <View style={[styles.speedSignRow, { gap: sp(7), marginTop: sp(4) }]}>
                <Pressable
                  accessibilityLabel={`调节速度限制，当前 ${speedMode === 'high' ? '高速 ' : ''}${speedLimitClamped}%`}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: speedLimitExpanded }}
                  hitSlop={GLOVE_HIT_SLOP}
                  onPress={onToggleSpeedLimitExpanded}
                  style={({ pressed }) => [
                    styles.speedSignOuter,
                    { minWidth: sp(36), paddingHorizontal: sp(4.5), paddingVertical: sp(2) },
                    speedMode === 'high' && styles.speedSignHigh,
                    speedLimitExpanded && { borderColor: isBlueAccent ? FSD_BLUE : '#F2F2F2' },
                    pressed && styles.pressed,
                  ]}
                  testID="control-hud-speed-limit-toggle"
                >
                  <Text numberOfLines={1} style={[styles.speedSignTop, { fontSize: Math.max(8, sp(8.5)), lineHeight: sp(10) }]}>
                    {speedMode === 'high' ? '高速' : '限速'}
                  </Text>
                  <Text numberOfLines={1} style={[styles.speedSignNum, { fontSize: sp(13), lineHeight: sp(15) }]}>
                    {speedSignValue}
                  </Text>
                </Pressable>

                {inputSource === 'physical' ? (
                  <View style={styles.microTag} testID="control-hud-physical-mode">
                    <Ionicons color={INK} name="game-controller-outline" size={sp(10)} />
                    <Text numberOfLines={1} style={[styles.microTagText, { fontSize: Math.max(9.5, sp(10.5)), lineHeight: sp(13) }]}>实体摇杆</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Floating Speed Limit Adjuster Popover (zIndex 9 / elevation 9, bounded strictly below Row 4 speed sign) */}
        {speedLimitExpanded && !settingsMenu && !statusCardOpen && !hasVoiceOverlay && !hasLingtuOverlay && !anyFloatingPanel && leftCategory === 'policy' ? (
          <View
            style={[
              styles.speedBarFloating,
              daylightCardStyle,
              {
                gap: sp(8),
                height: sp(36),
                left: edgeX,
                maxWidth: effectiveStageW - edgeX * 2,
                paddingHorizontal: sp(12),
                top: speedBarTop,
              },
            ]}
            testID="control-hud-speed-limit-bar"
          >
            {showHighSpeedOption ? (
              <View style={[styles.speedModeSegment, { borderRadius: sp(8), gap: sp(2), padding: 2 }]} testID="control-hud-speed-mode-group">
                <Pressable
                  accessibilityLabel={`标准速度档位 ${formatSpeedMps(normalSpeedMax)} m/s`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: connection !== 'connected', selected: speedMode !== 'high' }}
                  disabled={connection !== 'connected'}
                  onPress={() => { if (speedMode === 'high') onSelectSpeedMode?.('normal'); }}
                  style={({ pressed }) => [
                    styles.speedModeChip,
                    { borderRadius: sp(6), paddingHorizontal: sp(8), paddingVertical: sp(3) },
                    speedMode !== 'high' && styles.speedModeChipActive,
                    connection !== 'connected' && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                  testID="control-hud-speed-mode-normal"
                >
                  <Text numberOfLines={1} style={[styles.speedModeChipText, { fontSize: fMeta, lineHeight: fMetaLine }, speedMode !== 'high' && styles.speedModeChipTextActive]}>{`标准 ${formatSpeedMps(normalSpeedMax)}`}</Text>
                </Pressable>
                <Pressable
                  accessibilityHint={`最高 ${formatSpeedMps(highSpeedMax)} m/s`}
                  accessibilityLabel={`高速速度档位 ${formatSpeedMps(highSpeedMax)} m/s`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: connection !== 'connected', selected: speedMode === 'high' }}
                  disabled={connection !== 'connected'}
                  onPress={() => { if (speedMode !== 'high') onSelectSpeedMode?.('high'); }}
                  style={({ pressed }) => [
                    styles.speedModeChip,
                    { borderRadius: sp(6), paddingHorizontal: sp(8), paddingVertical: sp(3) },
                    speedMode === 'high' && styles.speedModeChipHighActive,
                    connection !== 'connected' && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                  testID="control-hud-speed-mode-high"
                >
                  <Text numberOfLines={1} style={[styles.speedModeChipText, { fontSize: fMeta, lineHeight: fMetaLine }, speedMode === 'high' && styles.speedModeChipTextHigh]}>{`高速 ${formatSpeedMps(highSpeedMax)}`}</Text>
                </Pressable>
              </View>
            ) : null}
            <Text numberOfLines={1} style={[styles.speedBarLabel, { color: hudInk, fontSize: fMeta, lineHeight: fMetaLine }]}>限速</Text>
            <Pressable
              accessibilityLabel="降低速度限制"
              accessibilityRole="button"
              disabled={speedLimitClamped <= 10}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              onPress={() => onChangeSpeedLimit(speedLimitClamped - 10)}
              style={({ pressed }) => [styles.speedStepBtn, isDaylight && { backgroundColor: 'rgba(15, 23, 42, 0.12)' }, { borderRadius: sp(13), height: sp(26), width: sp(26) }, speedLimitClamped <= 10 && styles.disabled, pressed && styles.pressed]}
              testID="control-hud-speed-limit-dec"
            >
              <Ionicons color={hudInk} name="remove" size={sp(14)} />
            </Pressable>
            <View style={[styles.speedTrack, isDaylight && { backgroundColor: 'rgba(15, 23, 42, 0.16)' }, { borderRadius: sp(3), height: sp(5), width: narrowStage ? sp(58) : sp(78) }]}>
              <View style={[styles.speedFill, { backgroundColor: isBlueAccent ? (isDaylight ? '#1D4ED8' : FSD_BLUE) : (isDaylight ? '#0F172A' : '#EAEAEA'), width: `${speedLimitClamped}%` }]} />
            </View>
            <Pressable
              accessibilityLabel="提高速度限制"
              accessibilityRole="button"
              disabled={speedLimitClamped >= 100}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              onPress={() => onChangeSpeedLimit(speedLimitClamped + 10)}
              style={({ pressed }) => [styles.speedStepBtn, isDaylight && { backgroundColor: 'rgba(15, 23, 42, 0.12)' }, { borderRadius: sp(13), height: sp(26), width: sp(26) }, speedLimitClamped >= 100 && styles.disabled, pressed && styles.pressed]}
              testID="control-hud-speed-limit-inc"
            >
              <Ionicons color={hudInk} name="add" size={sp(14)} />
            </Pressable>
            <Text numberOfLines={1} style={[styles.speedBarValue, { color: hudInk, fontSize: fBody, lineHeight: fBodyLine, minWidth: sp(34) }]} testID="control-hud-speed-limit-value">{`${speedLimitClamped}%`}</Text>
          </View>
        ) : null}

        {/* Left-Edge Vertical Body Height Rail (tucked strictly below Row 4 speed sign, clear of center stage & tall-screen left stick) */}
        {bodyHeightPanelOpen && onToggleBodyHeightPanel && !settingsMenu && !statusCardOpen ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.heightRailOverlay,
              {
                bottom: bottomBarClearance,
                left: edgeX,
                top: heightRailTop,
                width: heightRailW,
              },
            ]}
            testID="control-hud-overlay-stack"
          >
            {BodyHeightPanel({
              bodyHeight,
              draftHeightM: bodyHeightDraftM,
              connected: connection === 'connected',
              standing: bodyHeightStanding,
              faulted: runtimeState?.faultStatus === 'active',
              leased: bodyHeightLeased,
              remoteControlled,
              remoteAvoidControlled,
              otherDeviceControlled,
              moving: bodyHeightMoving,
              busy: bodyHeightBusy,
              error: bodyHeightError,
              compact: shortStage,
              verticalStageHeight: heightVerticalStageH,
              onToggleMode: onSetBodyHeightMode,
              onPreviewHeight: onPreviewBodyHeight,
              onCommitHeight: onCommitBodyHeight,
              onClose: onToggleBodyHeightPanel,
              accentTone,
            })}
          </View>
        ) : null}

        {/* Floating Joint Params / Joint Temp / Faults / Recovery */}
        {anyCenterFloatingPanel && !settingsMenu && !statusCardOpen ? (
          <View pointerEvents="box-none" style={[styles.floatingPanelsOverlay, { bottom: bottomBarClearance, top: topBarClearance + sp(4), transform: [{ translateX: -Math.round(overlayW / 2) }], width: overlayW }]} testID="control-hud-overlay-stack">
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.floatingPanelsContent}
              style={styles.floatingPanelsScroll}
            >
              {recovery}
              {faultPanelOpen && faults.length > 0 ? FaultListPanel({
                faults,
                onClose: onToggleFaultPanel,
                onOpenJointStatus,
                onStop,
                stopDisabled,
                onClearFault: onFaultPanelClear ?? onClearFault,
                clearFaultDisabled: !clearFaultReady,
                clearFaultConfirming,
              }) : null}
            </ScrollView>
          </View>
        ) : null}

        {/* Flush-Left Airy Liquid-Glass Voice Wing (Stationary Background, Strictly Below Top Telemetry & Above Bottom Dock) */}
        {hasVoiceOverlay && !settingsMenu && !statusCardOpen && !hasMediaGalleryOverlay && !hasLingtuMapPickerOverlay ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.voiceLeftWingOverlay,
              {
                bottom: voiceWingBottom,
                top: voiceWingTop,
                width: voiceWingWidth,
              },
            ]}
            testID="control-hud-voice-wing"
          >
            {voiceChatPanel}
          </View>
        ) : null}

        {!settingsMenu && !statusCardOpen && leftCategory === 'action' ? (
          <>
            <Pressable
              accessibilityLabel="关闭动作库"
              accessibilityRole="button"
              onPress={event => {
                if (!event || event.target === event.currentTarget) onLeftCategoryChange('policy');
              }}
              style={styles.actionModalBackdrop}
              testID="control-hud-action-backdrop"
            />
            <View
              pointerEvents="box-none"
              style={[styles.actionModalCenter, { bottom: actionModalBottom, top: actionModalTop }]}
            >
              <View
                style={[
                  styles.actionStudioCard,
                  { width: gestures.length > 0 ? actionModalWidth : Math.min(sp(280), effectiveStageW - edgeX * 2), paddingHorizontal: narrowStage ? 10 : sp(14), paddingVertical: shortStage ? 9 : sp(12) },
                ]}
                testID="control-hud-action-dock"
              >
                {gestures.length > 0 ? GestureDeckPanel({
                  gestures,
                  category: gestureCategory,
                  onSelectCategory: next => onGestureCategoryChange?.(next),
                  selectedGestureName,
                  onSelectGesture: name => onSelectGesture?.(name),
                  showGifPreview: gestureGifPreview,
                  onToggleGifPreview: () => onToggleGestureGifPreview?.(),
                  gestureDisabled,
                  gestureHint,
                  onPlayGesture,
                  onClose: () => onLeftCategoryChange('policy'),
                  variant: 'hud',
                  accentTone,
                  deckWidth: actionModalWidth - (narrowStage ? 20 : sp(28)),
                  maxListHeight: gestureMaxListHeight,
                }) : (
                  <View style={[styles.drawerWrap, { gap: sp(6) }]}>
                    {HUD_BASIC_ACTIONS.filter(item => item.supported).map(item => {
                      const selected = selectedBasicAction === item.id;
                      return (
                        <Pressable
                          key={item.id}
                          accessibilityLabel={item.label}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          onPress={() => onSelectBasicAction(item.id, item.supported, item.label)}
                          style={({ pressed }) => [
                            styles.drawerPillBtn,
                            { gap: sp(5), minHeight: sp(32), paddingHorizontal: sp(13), paddingVertical: sp(4) },
                            selected && { backgroundColor: activeSolidBg, borderColor: activeBadgeBorder },
                            pressed && styles.pressed,
                          ]}
                          testID={`control-hud-basic-action-${item.id}`}
                        >
                          <Text numberOfLines={1} style={[styles.drawerPillText, { fontSize: fBody, lineHeight: fBodyLine }, selected && styles.drawerPillTextActive]}>
                            {item.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>
            </View>
          </>
        ) : null}

        {/* Centered Floating Ultra-Compact Status Bento B Card (E-Stop at zIndex 24 remains 100% live & unobstructed!) */}
        {statusCardOpen && statusCardOverlay && !settingsMenu ? (
          <>
            <Pressable
              accessibilityLabel="关闭设备状态背景"
              accessibilityRole="button"
              onPress={event => {
                if (!event || event.target === event.currentTarget) onToggleStatusCard?.();
              }}
              style={styles.statusBackdrop}
              testID="control-status-backdrop"
            />
            <View
              pointerEvents="box-none"
              style={[styles.statusCardOverlay, { bottom: statusOverlayBottom, top: statusOverlayTop }]}
              testID="control-status-overlay"
            >
              {statusCardOverlay}
            </View>
          </>
        ) : null}

        {hasMediaGalleryOverlay && !settingsMenu && !statusCardOpen ? (
          <>
            <Pressable
              accessibilityLabel="关闭相册背景"
              accessibilityRole="button"
              onPress={event => {
                if (!event || event.target === event.currentTarget) onToggleMediaGallery?.();
              }}
              style={styles.statusBackdrop}
              testID="control-media-gallery-backdrop"
            />
            <View
              pointerEvents="box-none"
              style={[styles.statusCardOverlay, { bottom: statusOverlayBottom, top: statusOverlayTop }]}
              testID="control-media-gallery-overlay"
            >
              {mediaGalleryOverlay}
            </View>
          </>
        ) : null}

        {hasLingtuMapPickerOverlay && !settingsMenu && !statusCardOpen && !hasMediaGalleryOverlay ? (
          <View
            style={[
              styles.mapPickerFullScreenOverlay,
              isDaylight && { backgroundColor: theme?.canvasBg ?? '#EAEEF2' },
              {
                top: -insets.top,
                right: -insets.right,
                bottom: -insets.bottom,
                left: -insets.left,
              },
            ]}
            testID="control-lingtu-map-picker-overlay"
          >
            {lingtuMapPickerOverlay}
          </View>
        ) : null}

        {settingsMenu ? (
          <View pointerEvents="box-none" style={styles.settingsLayer}>
            <Pressable
              accessibilityLabel="关闭操控设置背景"
              accessibilityRole="button"
              onPress={event => {
                if (!event || event.target === event.currentTarget) onCloseSettings?.();
              }}
              style={styles.settingsBackdrop}
              testID="control-settings-background"
            />
            {settingsMenu}
          </View>
        ) : null}
        {/* Unified Non-Overlapping Notification Corridor:
            - Driving HUD: single flex column strictly below topBarClearance & horizontally clear of left telemetry / voice wing / right PiP.
            - Modal / Floating Panel Open: active transient toasts anchor cleanly at bottom-center without obscuring modal headers or jumping panels. */}
        {!centerModalOpen ? (
          (lingtuNavTaskBar || showAlertBanner || (visibleFeedback && !confirmation) || (hudNotice && !confirmation) || !activeMainFeedReceiving) ? (
            <View
              pointerEvents="box-none"
              style={[
                styles.toastLane,
                {
                  gap: sp(5),
                  left: noticeLaneLeft,
                  right: noticeLaneRight,
                  top: noticeStackTop,
                },
              ]}
              testID="control-hud-notice-stack"
            >
              {lingtuNavTaskBar ? (
                <View pointerEvents="box-none" testID="control-hud-lingtu-nav-task-bar">
                  {lingtuNavTaskBar}
                </View>
              ) : null}
              {showAlertBanner && alertBanner ? (
                <View
                  style={[
                    styles.alertBannerPill,
                    alertBanner.severity === 'critical' ? styles.alertBannerCritical : styles.alertBannerWarning,
                    { borderRadius: sp(10), gap: sp(6), maxWidth: alertBannerMaxW, paddingHorizontal: sp(10), paddingVertical: sp(4) },
                  ]}
                  testID="control-hud-alert-banner"
                >
                  <Pressable
                    accessibilityLabel={`${alertBanner.text}，查看设备状态`}
                    accessibilityRole="button"
                    onPress={onToggleStatusCard ?? onOpenJointStatus}
                    style={({ pressed }) => [styles.alertBannerMain, { gap: sp(5) }, pressed && styles.pressed]}
                    testID="control-hud-alert-open-status"
                  >
                    <View
                      style={[
                        styles.alertBannerDot,
                        { backgroundColor: alertBanner.severity === 'critical' ? RED_ESTOP : '#F59E0B' },
                      ]}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.alertBannerText,
                        {
                          color: alertBanner.severity === 'critical' ? '#FCA5A5' : '#F59E0B',
                          fontSize: fMeta,
                          lineHeight: fMetaLine,
                        },
                      ]}
                    >
                      {alertBanner.text}
                    </Text>
                  </Pressable>
                  {alertBanner.canClearFault && clearFaultReady && onClearFault ? (
                    <Pressable
                      accessibilityLabel={clearFaultConfirming ? '确认清除故障' : '清除故障'}
                      accessibilityRole="button"
                      onPress={onClearFault}
                      style={({ pressed }) => [
                        styles.alertClearBtn,
                        { borderRadius: sp(6), paddingHorizontal: sp(7), paddingVertical: sp(1.5) },
                        pressed && styles.pressed,
                      ]}
                      testID="control-hud-alert-clear"
                    >
                      <Text numberOfLines={1} style={[styles.alertClearText, { fontSize: Math.max(10, sp(10.5)), lineHeight: sp(14) }]}>
                        {clearFaultConfirming ? '确认清除' : '清除'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
              {visibleFeedback && !confirmation ? (
                <View pointerEvents="none" style={[styles.feedback, daylightCardStyle, { borderRadius: sp(10), maxWidth: feedbackMaxW, paddingHorizontal: sp(14), paddingVertical: sp(6) }]} testID="control-operation-feedback">
                  <Text numberOfLines={2} style={[styles.feedbackText, { color: hudInk, fontSize: fBody, lineHeight: fBodyLine }]}>{visibleFeedback}</Text>
                </View>
              ) : null}
              {hudNotice && !confirmation ? (
                <View pointerEvents="none" style={[styles.feedback, daylightCardStyle, { borderRadius: sp(10), maxWidth: feedbackMaxW, paddingHorizontal: sp(14), paddingVertical: sp(6) }]} testID="control-hud-notice">
                  <Text numberOfLines={2} style={[styles.feedbackText, { color: hudInk, fontSize: fBody, lineHeight: fBodyLine }]}>{hudNotice}</Text>
                </View>
              ) : null}
              {!activeMainFeedReceiving ? (
                <View
                  pointerEvents="none"
                  style={[
                    styles.emptyVideoInline,
                    styles.emptyVideoHidden,
                  ]}
                  testID={showMainFront ? 'control-hud-video-empty' : 'control-hud-rear-video-empty'}
                  accessibilityLiveRegion="polite"
                >
                  <View style={[styles.emptyChip, { borderRadius: sp(8), paddingHorizontal: sp(10), paddingVertical: sp(3.5) }]}>
                    <Text numberOfLines={1} style={[styles.emptyTitle, { fontSize: fMeta, lineHeight: fMetaLine }]}>
                      {showMainFront
                        ? activeMainFeed
                          ? '连接画面中'
                          : (connection === 'disconnected' ? '未连接' : '等待画面')
                        : activeMainFeed
                          ? '连接画面中'
                          : '无后视画面'}
                    </Text>
                  </View>
                </View>
              ) : null}
            </View>
          ) : null
        ) : (
          <>
            {!activeMainFeedReceiving ? (
              <View
                pointerEvents="none"
                style={styles.emptyVideoHidden}
                testID={showMainFront ? 'control-hud-video-empty' : 'control-hud-rear-video-empty'}
                accessibilityLiveRegion="polite"
              >
                <View style={styles.emptyChip}>
                  <Text numberOfLines={1} style={styles.emptyTitle}>
                    {showMainFront
                      ? activeMainFeed
                        ? '连接画面中'
                        : (connection === 'disconnected' ? '未连接' : '等待画面')
                      : activeMainFeed
                        ? '连接画面中'
                        : '无后视画面'}
                  </Text>
                </View>
              </View>
            ) : null}
            {(visibleFeedback || hudNotice) && !confirmation ? (
              <View
                pointerEvents="none"
                style={[
                  hasLingtuMapPickerOverlay ? styles.toastLane : styles.toastLaneBottom,
                  hasLingtuMapPickerOverlay
                    ? {
                      top: topBarClearance + sp(6),
                      gap: sp(5),
                      left: edgeX,
                      right: edgeX,
                    }
                    : {
                      bottom: settingsMenu ? (shortStage ? 10 : sp(16)) : bottomBarClearance + sp(6),
                      gap: sp(5),
                      left: edgeX,
                      right: edgeX,
                    },
                ]}
                testID="control-hud-notice-stack"
              >
                {visibleFeedback ? (
                  <View pointerEvents="none" style={[styles.feedback, { borderRadius: sp(10), maxWidth: Math.min(340, effectiveStageW - edgeX * 2), paddingHorizontal: sp(14), paddingVertical: sp(6) }]} testID="control-operation-feedback">
                    <Text numberOfLines={2} style={[styles.feedbackText, { fontSize: fBody, lineHeight: fBodyLine }]}>{visibleFeedback}</Text>
                  </View>
                ) : null}
                {hudNotice ? (
                  <View pointerEvents="none" style={[styles.feedback, { borderRadius: sp(10), maxWidth: Math.min(340, effectiveStageW - edgeX * 2), paddingHorizontal: sp(14), paddingVertical: sp(6) }]} testID="control-hud-notice">
                    <Text numberOfLines={2} style={[styles.feedbackText, { fontSize: fBody, lineHeight: fBodyLine }]}>{hudNotice}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </>
        )}
        {confirmation}
        {/* Top-Right Bare Floating HUD Band (rendered LAST at zIndex 24 / elevation 24, height-bounded to top strip so E-Stop is ALWAYS unobstructed & tappable) */}
        <View pointerEvents="box-none" style={[styles.topStatusBarLayer, { height: topBarHeight }]} testID="control-hud-status-bar">
          <View
            pointerEvents="box-none"
            style={[
              styles.topRightCluster,
              {
                gap: ultraNarrowStage ? 4 : narrowStage ? 6 : compactStage ? 7 : sp(11),
                maxWidth: Math.max(200, effectiveStageW - edgeX * 2 - leftRow1Reserve),
                right: edgeX,
                top: edgeTop,
              },
            ]}
            testID="control-telemetry"
          >
            {!hasLingtuMapPickerOverlay ? (
              <>
            <Pressable
              accessibilityLabel={connection === 'connected' ? `${cleanRobotName} 已连接` : isConnecting ? '正在连接机器狗' : '连接机器狗'}
              accessibilityRole="button"
              accessibilityState={{ disabled: !onOpenConnection }}
              disabled={!onOpenConnection}
              hitSlop={GLOVE_HIT_SLOP}
              onPress={onOpenConnection}
              style={({ pressed }) => [
                styles.bareTopItem,
                isDaylight && [
                  styles.daylightTopPill,
                  { borderRadius: sp(10), paddingHorizontal: sp(8), paddingVertical: sp(3) },
                ],
                !isDaylight && connection !== 'connected' && [
                  styles.connectCtaPill,
                  { borderRadius: sp(10), paddingHorizontal: sp(2), paddingVertical: sp(2) },
                ],
                { gap: sp(4) },
                pressed && styles.pressed,
              ]}
              testID="control-open-connection"
            >
              <View
                style={[
                  styles.connectionDot,
                  { borderRadius: sp(4), height: sp(7), width: sp(7) },
                  connection === 'connected' ? { backgroundColor: hudEmerald } : isConnecting ? styles.readonlyDot : null,
                ]}
                testID="control-hud-connection-dot"
              />
              <Ionicons color={connection === 'connected' ? hudEmerald : hudInk} name="wifi-outline" size={sp(13)} />
              <Text numberOfLines={1} style={[styles.bareTextStrong, isDaylight && { color: hudInkStrong, ...NO_TEXT_SHADOW }, { fontSize: fBody, lineHeight: fBodyLine, maxWidth: effectiveStageW < 590 ? 74 : ultraNarrowStage ? 84 : narrowStage ? 92 : compactStage ? 104 : 132 }]}>
                {wifiHeaderLabel}
              </Text>
              {connection === 'connected' && !ultraNarrowStage && !(narrowStage && (recordingActive || faults.length > 0)) ? (
                <Text numberOfLines={1} style={[styles.bareTextMuted, isDaylight && { color: hudMuted, ...NO_TEXT_SHADOW }, { fontSize: fMeta, lineHeight: fMetaLine }]}>
                  已连接
                </Text>
              ) : null}
            </Pressable>

            {connection === 'disconnected' && !isConnecting && onReconnect ? (
              <Pressable
                accessibilityLabel="立即重连"
                accessibilityRole="button"
                onPress={onReconnect}
                style={({ pressed }) => [styles.bareTopItem, { gap: sp(3) }, pressed && styles.pressed]}
                testID="control-hud-reconnect"
              >
                <Ionicons color={activeIconTint} name="refresh-outline" size={sp(13)} />
                <Text numberOfLines={1} style={[styles.bareTextStrong, { color: activeIconTint, fontSize: fMeta, lineHeight: fMetaLine }]}>重连</Text>
              </Pressable>
            ) : null}

            {connection === 'connected' && (remoteControlled || remoteAvoidControlled || otherDeviceControlled) ? (
              <View
                accessible
                accessibilityLabel={remoteControlled ? '遥控器控权中' : remoteAvoidControlled ? '遥控避障中' : '其他设备控权中'}
                style={[styles.ownerAlertPill, { borderRadius: sp(10), paddingHorizontal: sp(7), paddingVertical: sp(2) }]}
                testID="control-hud-owner-badge"
              >
                <Ionicons color="#FBBF24" name="radio-outline" size={sp(12)} />
                <Text numberOfLines={1} style={[styles.ownerAlertText, { fontSize: fMeta, lineHeight: fMetaLine }]}>
                  {remoteControlled ? '遥控器控权中' : remoteAvoidControlled ? '遥控避障中' : '其他设备控权中'}
                </Text>
              </View>
            ) : null}

            {connection === 'connected' && dampingActive && onExitDamping ? (
              <Pressable
                accessibilityLabel="解除软停"
                accessibilityRole="button"
                hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                onPress={onExitDamping}
                style={({ pressed }) => [
                  styles.dampingRecoverPill,
                  { borderRadius: sp(12), minHeight: sp(28), paddingHorizontal: sp(9), paddingVertical: sp(3) },
                  pressed && styles.pressed,
                ]}
                testID="control-hud-exit-damping"
              >
                <Ionicons color="#FFFFFF" name="refresh-circle-outline" size={sp(13)} />
                <Text numberOfLines={1} style={[styles.dampingRecoverText, { fontSize: fMeta, lineHeight: fMetaLine }]}>
                  解除软停
                </Text>
              </Pressable>
            ) : null}

            {faults.length > 0 ? (
              <Pressable
                accessibilityLabel={`异常列表，共 ${faults.length} 项`}
                accessibilityRole="button"
                accessibilityState={{ expanded: faultPanelOpen }}
                onPress={onToggleFaultPanel}
                style={({ pressed }) => [styles.bareTopItem, { gap: sp(3) }, pressed && styles.pressed]}
                testID="control-hud-fault-badge"
              >
                <Ionicons color={RED_ESTOP} name="alert-circle" size={sp(14)} />
                <Text numberOfLines={1} style={[styles.bareFaultText, { fontSize: fMeta, lineHeight: fMetaLine }]}>
                  {faults.length > 1 ? `${faults.length}` : '!'}
                </Text>
              </Pressable>
            ) : null}

            {signals.cellularVisible && !narrowStage ? (
              <View accessible accessibilityLabel={`移动数据 ${signals.cellularText}`} style={[styles.telemetryItem, { gap: sp(3) }]} testID="control-hud-cellular">
                <Ionicons color={INK} name="cellular" size={sp(13)} />
                <Text numberOfLines={1} style={[styles.bareText, { fontSize: fMeta, lineHeight: fMetaLine }]}>{signals.cellularText}</Text>
              </View>
            ) : null}

            {signals.robotVisible && !ultraNarrowStage && !(narrowStage && (settingsMenu || statusCardOpen)) ? (
              <View accessible accessibilityLabel={`机器人信号 ${signals.robotText}`} style={[styles.telemetryItem, { gap: sp(3) }]} testID="control-hud-robot-signal">
                <Ionicons color={INK} name="hardware-chip-outline" size={sp(13)} />
                <Text numberOfLines={1} style={[styles.bareText, { fontSize: fMeta, lineHeight: fMetaLine }]}>{signals.robotText}</Text>
              </View>
            ) : null}

            {signals.wifiVisible && !narrowStage ? (
              <View accessible accessibilityLabel={`WiFi ${signals.wifiText}`} style={[styles.telemetryItem, { gap: sp(3) }]} testID="control-hud-wifi-signal">
                <Ionicons color={EMERALD_INK} name="wifi" size={sp(13)} />
                <Text numberOfLines={1} style={[styles.bareText, { fontSize: fMeta, lineHeight: fMetaLine }]}>
                  {compactStage ? signals.wifiCompactText : signals.wifiText}
                </Text>
              </View>
            ) : null}

            {recordingActive ? (
              <View accessible accessibilityLabel={`正在录制视频 ${recordingDurationLabel ?? ''}`} style={[styles.bareTopItem, { gap: sp(4) }]} testID="control-hud-recording-badge">
                <View style={[styles.recordingDot, { borderRadius: sp(3), height: sp(6), width: sp(6) }]} />
                <Text numberOfLines={1} style={[styles.bareFaultText, { fontSize: fMeta, lineHeight: fMetaLine }]}>{recordingDurationLabel ? `REC ${recordingDurationLabel}` : 'REC'}</Text>
              </View>
            ) : null}

            {/* Bare Floating Status Trigger (状态 · 55.4V · 36°C ▾) — toggles floating Status Bento Card */}
            <Pressable
              accessibilityLabel={`设备状态 ${statusMetricText}`}
              accessibilityRole="button"
              accessibilityState={{ expanded: statusCardOpen }}
              hitSlop={GLOVE_HIT_SLOP}
              onPress={onToggleStatusCard ?? onOpenJointStatus ?? onBack}
              style={({ pressed }) => [
                styles.statusEntryPill,
                isDaylight && styles.daylightTopPill,
                {
                  borderRadius: sp(10),
                  gap: sp(4),
                  minHeight: sp(28),
                  paddingHorizontal: isDaylight ? sp(8) : (ultraNarrowStage ? sp(3) : sp(4)),
                  paddingVertical: sp(3),
                },
                statusCardOpen && { backgroundColor: activeItemBg },
                pressed && styles.pressed,
              ]}
              testID="control-hud-open-status"
            >
              <View
                style={[
                  styles.statusEntryDot,
                  {
                    backgroundColor: faults.length > 0
                      ? hudDanger
                      : connection === 'connected'
                        ? hudEmerald
                        : connection === 'readonly'
                          ? '#F59E0B'
                          : '#7A7D85',
                  },
                ]}
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.statusEntryLabel,
                  isDaylight && { color: hudInkStrong, ...NO_TEXT_SHADOW },
                  { fontSize: fMeta, lineHeight: fMetaLine },
                  statusCardOpen && { color: activeIconTint },
                ]}
              >
                状态
              </Text>
              {statusMetricText !== '状态' ? (
                <Text numberOfLines={1} style={[styles.bareText, isDaylight && { color: hudInk, ...NO_TEXT_SHADOW }, { fontSize: fMeta, lineHeight: fMetaLine }, statusCardOpen && { color: activeIconTint, fontWeight: '600' }]}>
                  {ultraNarrowStage && voltageDisplayText ? voltageDisplayText : statusMetricText}
                </Text>
              ) : null}
              <Ionicons color={statusCardOpen ? activeIconTint : hudMuted} name={statusCardOpen ? 'chevron-up' : 'chevron-down'} size={sp(12)} />
            </Pressable>

            {onToggleVisualTheme ? (
              <Pressable
                accessibilityLabel={themeToggleA11y}
                accessibilityRole="button"
                accessibilityState={{ selected: isDaylight }}
                hitSlop={GLOVE_HIT_SLOP}
                onPress={onToggleVisualTheme}
                style={({ pressed }) => [
                  styles.themeTogglePill,
                  isDaylight ? styles.themeTogglePillDaylight : styles.themeTogglePillDark,
                  {
                    borderRadius: sp(12),
                    gap: sp(4),
                    minHeight: Math.max(30, sp(30)),
                    minWidth: Math.max(44, sp(44)),
                    paddingHorizontal: sp(9),
                    paddingVertical: sp(3),
                  },
                  pressed && styles.pressed,
                ]}
                testID="control-hud-theme-toggle"
              >
                <Ionicons
                  color={isDaylight ? '#09090B' : '#F2F2F2'}
                  name={isDaylight ? 'moon-outline' : 'sunny-outline'}
                  size={sp(13)}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.themeToggleText,
                    { color: isDaylight ? '#09090B' : '#F2F2F2', fontSize: fMeta, lineHeight: fMetaLine },
                    hudTextShadow,
                  ]}
                >
                  {themeToggleLabel}
                </Text>
              </Pressable>
            ) : null}
              </>
            ) : null}

            {/* Isolated High-Contrast Unobstructed Red E-Stop Safety Pill (NEVER occluded, separated from Status/Settings!) */}
            <Pressable
              accessibilityHint={stopHint}
              accessibilityLabel="软件急停"
              accessibilityRole="button"
              accessibilityState={{ disabled: stopDisabled }}
              disabled={stopDisabled}
              hitSlop={{ top: 8, bottom: 10, left: 8, right: 10 }}
              onPress={onStop}
              style={({ pressed }) => [
                styles.bareEstopBtn,
                isDaylight && {
                  backgroundColor: theme?.estopBg ?? '#B91C1C',
                  borderColor: theme?.estopBorder ?? '#FFFFFF',
                  borderWidth: theme?.estopBorderWidth ?? 2,
                },
                {
                  borderRadius: sp(16),
                  gap: sp(5),
                  marginLeft: ultraNarrowStage ? 6 : narrowStage ? 8 : sp(14),
                  minHeight: sp(32),
                  paddingHorizontal: ultraNarrowStage ? sp(10) : sp(13),
                  paddingVertical: sp(4),
                },
                stopDisabled && styles.bareEstopDisabled,
                pressed && !stopDisabled && styles.pressed,
              ]}
              testID="control-hud-stop"
            >
              <View style={[styles.stopRing, { borderColor: stopDisabled ? 'rgba(255,255,255,0.55)' : '#FFFFFF', borderRadius: sp(7), height: sp(14), width: sp(14) }]}>
                <View style={[styles.stopCore, { backgroundColor: stopDisabled ? 'rgba(255,255,255,0.55)' : '#FFFFFF' }]} />
              </View>
              <Text numberOfLines={1} style={[styles.bareEstopText, { color: stopDisabled ? 'rgba(255,255,255,0.68)' : '#FFFFFF', fontSize: Math.max(12, sp(13.5)), lineHeight: sp(18) }]}>
                急停
              </Text>
            </Pressable>
          </View>
        </View>

      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: 'transparent', flex: 1, overflow: 'hidden' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'transparent' },
  standbySceneLayer: { ...StyleSheet.absoluteFill, backgroundColor: '#121212', overflow: 'hidden' },
  media: { ...StyleSheet.absoluteFill },
  mediaBuffering: { opacity: 0 },
  topScrimGradient: { left: 0, position: 'absolute', right: 0, top: 0, zIndex: 1 },
  bottomScrimGradient: { bottom: 0, left: 0, position: 'absolute', right: 0, zIndex: 1 },
  safeChrome: { position: 'absolute', zIndex: 2 },
  guideBar: { backgroundColor: 'rgba(0, 0, 0, 0.58)', position: 'absolute', zIndex: 25 },
  guideTop: { left: 0, right: 0, top: 0, borderBottomWidth: 1, borderBottomColor: DOCK_BORDER },
  guideRight: { bottom: 0, right: 0, top: 0, borderLeftWidth: 1, borderLeftColor: DOCK_BORDER },
  guideBottom: { bottom: 0, left: 0, right: 0, borderTopWidth: 1, borderTopColor: DOCK_BORDER },
  guideLeft: { bottom: 0, left: 0, top: 0, borderRightWidth: 1, borderRightColor: DOCK_BORDER },

  /* Top-Right E-Stop Bar Band (height-bounded at zIndex 24 / elevation 24 so E-Stop is NEVER occluded while lower modals stay clear) */
  topStatusBarLayer: { elevation: 24, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 24 },

  /* Top-Left Vertical Spatial Telemetry Column (own layer below modals/voice wing so it NEVER paints on top of dialogs!) */
  leftTelemetryCol: { alignItems: 'flex-start', elevation: 7, left: 16, position: 'absolute', top: 12, zIndex: 7 },
  gearBatteryRow: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  gearRail: { alignItems: 'center', flexDirection: 'row', gap: 7 },
  gearChar: { color: 'rgba(255, 255, 255, 0.50)', fontWeight: '500', ...TEXT_SHADOW },
  gearCharActive: { color: '#FFFFFF', fontWeight: '700' },
  batteryInline: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  batteryShellWrap: { alignItems: 'center', flexDirection: 'row' },
  batteryShell: {
    borderColor: 'rgba(255, 255, 255, 0.58)',
    borderRadius: 3,
    borderWidth: 1,
    height: 11,
    justifyContent: 'center',
    overflow: 'hidden',
    padding: 1.5,
    width: 22,
  },
  batteryFill: { borderRadius: 1, height: '100%' },
  batteryCap: { backgroundColor: 'rgba(255, 255, 255, 0.58)', borderBottomRightRadius: 1.5, borderTopRightRadius: 1.5, height: 5, marginLeft: 1, width: 2 },
  batteryInlineText: { color: '#F2F2F2', fontVariant: ['tabular-nums'], fontWeight: '600', ...TEXT_SHADOW },
  batteryMutedText: { color: 'rgba(255, 255, 255, 0.58)' },

  heroSpeedRow: { alignItems: 'center', flexDirection: 'row' },
  heroSpeedBlock: { alignItems: 'baseline', flexDirection: 'row', gap: 4, marginTop: 1 },
  heroSpeedNum: { color: '#FFFFFF', fontVariant: ['tabular-nums'], fontWeight: '300', letterSpacing: -1, ...TEXT_SHADOW },
  heroSpeedUnit: { color: 'rgba(255, 255, 255, 0.66)', fontWeight: '600', letterSpacing: 0.5, ...TEXT_SHADOW },

  modeTerrainRow: { alignItems: 'flex-start', flexDirection: 'row', marginTop: 2 },
  hudAccordionPill: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'nowrap',
  },
  modeHeaderRow: { alignItems: 'center', flexDirection: 'row' },
  modeToggleText: { color: 'rgba(255, 255, 255, 0.78)', fontWeight: '600', ...TEXT_SHADOW },
  stanceInlineRow: { alignItems: 'center', flexDirection: 'row' },
  modeGroupDivider: { backgroundColor: 'rgba(255, 255, 255, 0.22)', width: 1 },
  fsdModeBadge: {
    alignItems: 'center',
    borderRadius: 6,
    justifyContent: 'center',
  },
  fsdModeText: { color: '#F2F2F2', fontWeight: '600', ...TEXT_SHADOW },
  terrainRowsCol: { alignItems: 'flex-start', flexShrink: 1 },
  terrainInlineRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'nowrap', gap: 2 },
  terrainGhostBtn: { alignItems: 'center', borderRadius: 7, justifyContent: 'center' },
  terrainGhostBtnSelected: { backgroundColor: 'rgba(255, 255, 255, 0.18)' },
  terrainGhostText: { color: 'rgba(255, 255, 255, 0.64)', fontWeight: '500', ...TEXT_SHADOW },
  terrainGhostTextSelected: { color: '#FFFFFF', fontWeight: '700' },

  speedSignRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  speedSignOuter: {
    alignItems: 'center',
    backgroundColor: '#F2F2F2',
    borderColor: '#181818',
    borderRadius: 6,
    borderWidth: 1.5,
    justifyContent: 'center',
    minWidth: 42,
    paddingHorizontal: 5,
    paddingVertical: 3,
  },
  speedSignHigh: { backgroundColor: '#FEF3C7', borderColor: '#B45309' },
  speedSignTop: { color: '#404040', fontWeight: '700', letterSpacing: 0.4 },
  speedSignNum: { color: '#0D0D0D', fontVariant: ['tabular-nums'], fontWeight: '800' },

  microStatusCol: { alignItems: 'flex-start', gap: 2 },
  microStatusRow: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  microDot: { borderRadius: 3.5, height: 7, width: 7 },
  microDotArmed: { backgroundColor: EMERALD_DOT },
  microDotWarn: { backgroundColor: '#F59E0B' },
  microDotError: { backgroundColor: RED_ESTOP },
  microDotOff: { backgroundColor: 'rgba(255, 255, 255, 0.36)' },
  microStatusText: { color: 'rgba(255, 255, 255, 0.86)', fontWeight: '500', ...TEXT_SHADOW },
  microTag: {
    alignItems: 'center',
    backgroundColor: 'rgba(22, 22, 22, 0.60)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 5,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  microTagWarn: {
    backgroundColor: 'rgba(180, 83, 9, 0.34)',
    borderColor: 'rgba(245, 158, 11, 0.45)',
  },
  microTagDanger: {
    backgroundColor: 'rgba(185, 28, 28, 0.34)',
    borderColor: 'rgba(239, 68, 68, 0.50)',
  },
  microTagText: { color: '#EAEAEA', fontWeight: '500' },

  /* Top-Right Bare Floating HUD (Zero dark/red pill boxes) */
  topRightCluster: { alignItems: 'center', elevation: 24, flexDirection: 'row', gap: 12, position: 'absolute', right: 16, top: 12, zIndex: 24 },
  bareTopItem: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  statusEntryPill: {
    alignItems: 'center',
    backgroundColor: 'transparent',
    borderRadius: 10,
    flexDirection: 'row',
    flexShrink: 0,
    gap: 4,
    justifyContent: 'center',
  },
  glassModePill: {
    alignItems: 'center',
    backgroundColor: 'rgba(15, 17, 20, 0.56)',
    borderRadius: 14,
    flexDirection: 'row',
    flexShrink: 0,
    gap: 4,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  glassModePillEstop: {
    backgroundColor: 'rgba(217, 45, 32, 0.38)',
  },
  statusEntryDot: { borderRadius: 3, height: 6, width: 6 },
  statusEntryLabel: { color: '#FFFFFF', fontWeight: '600', ...TEXT_SHADOW },
  bareText: { color: '#F2F2F2', fontVariant: ['tabular-nums'], fontWeight: '500', ...TEXT_SHADOW },
  bareTextStrong: { color: '#FFFFFF', fontWeight: '600', ...TEXT_SHADOW },
  bareTextMuted: { color: 'rgba(242, 242, 242, 0.72)', fontWeight: '500', ...TEXT_SHADOW },
  bareFaultText: { color: '#FCA5A5', fontVariant: ['tabular-nums'], fontWeight: '700', ...TEXT_SHADOW },
  connectionDot: { backgroundColor: '#6B6B6B', borderRadius: 4, height: 7, width: 7 },
  connectCtaPill: {
    backgroundColor: 'transparent',
  },
  connectedDot: { backgroundColor: EMERALD_DOT },
  readonlyDot: { backgroundColor: '#F59E0B' },
  telemetryItem: { alignItems: 'center', flexDirection: 'row', flexShrink: 0, gap: 3 },
  recordingDot: { backgroundColor: RED_ESTOP, borderRadius: 3, height: 6, width: 6 },
  ownerAlertPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.20)',
    borderColor: 'rgba(251, 191, 36, 0.45)',
    borderWidth: 1,
    flexDirection: 'row',
    flexShrink: 0,
    gap: 4,
  },
  ownerAlertText: { color: '#FDE68A', fontWeight: '600' },
  dampingRecoverPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.90)',
    flexDirection: 'row',
    flexShrink: 0,
    gap: 4,
    justifyContent: 'center',
  },
  dampingRecoverText: { color: '#FFFFFF', fontWeight: '700' },
  bareEstopBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(220, 38, 38, 0.92)',
    borderColor: 'rgba(254, 202, 202, 0.35)',
    borderWidth: 1,
    flexDirection: 'row',
    flexShrink: 0,
    gap: 5,
    justifyContent: 'center',
    minHeight: 32,
  },
  bareEstopDisabled: {
    backgroundColor: 'rgba(127, 29, 29, 0.52)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    opacity: 0.72,
  },
  stopRing: {
    alignItems: 'center',
    borderRadius: 7,
    borderWidth: 1.8,
    height: 14,
    justifyContent: 'center',
    width: 14,
  },
  stopCore: { borderRadius: 2, height: 5, width: 5 },
  bareEstopText: { fontSize: 13.5, fontWeight: '800', letterSpacing: 0.4, lineHeight: 18, ...TEXT_SHADOW },

  /* Speed Limit Floating Adjuster */
  speedBarFloating: {
    alignItems: 'center',
    backgroundColor: DOCK_BG,
    borderColor: DOCK_BORDER,
    borderRadius: 10,
    borderWidth: 1,
    elevation: 9,
    flexDirection: 'row',
    gap: 8,
    height: 36,
    paddingHorizontal: 12,
    position: 'absolute',
    zIndex: 9,
  },
  speedBarLabel: { color: INK, fontSize: 11, fontWeight: '600' },
  speedModeSegment: { alignItems: 'center', backgroundColor: '#181818', flexDirection: 'row' },
  speedModeChip: { alignItems: 'center', justifyContent: 'center' },
  speedModeChipActive: { backgroundColor: '#EAEAEA' },
  speedModeChipHighActive: { backgroundColor: '#F59E0B' },
  speedModeChipText: { color: '#9A9A9A', fontVariant: ['tabular-nums'], fontWeight: '600' },
  speedModeChipTextActive: { color: '#141414', fontWeight: '700' },
  speedModeChipTextHigh: { color: '#141414', fontWeight: '700' },
  speedStepBtn: { alignItems: 'center', backgroundColor: 'rgba(255, 255, 255, 0.10)', borderRadius: 11, height: 22, justifyContent: 'center', width: 22 },
  speedTrack: { backgroundColor: '#181818', borderRadius: 3, height: 5, overflow: 'hidden', width: 78 },
  speedFill: { borderRadius: 3, height: '100%' },
  speedBarValue: { color: '#F2F2F2', fontSize: 12, fontVariant: ['tabular-nums'], fontWeight: '600', minWidth: 36, textAlign: 'right' },

  /* Non-blocking Video Status Chip & Proactive Alert Pill */
  emptyVideoInline: { alignItems: 'center' },
  emptyVideoHidden: { height: 0, opacity: 0, overflow: 'hidden' },
  emptyChip: {
    backgroundColor: 'rgba(22, 22, 22, 0.56)',
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
  },
  emptyTitle: { color: 'rgba(242, 242, 242, 0.78)', fontWeight: '500', textAlign: 'center' },
  alertBannerPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(22, 22, 22, 0.92)',
    borderWidth: 1,
    flexDirection: 'row',
    maxWidth: 268,
  },
  alertBannerCritical: { borderColor: 'rgba(239, 68, 68, 0.45)' },
  alertBannerWarning: { borderColor: 'rgba(245, 158, 11, 0.45)' },
  alertBannerMain: { alignItems: 'center', flexDirection: 'row', flexShrink: 1 },
  alertBannerDot: { borderRadius: 3, height: 6, width: 6 },
  alertBannerText: { flexShrink: 1, fontVariant: ['tabular-nums'], fontWeight: '600' },
  alertClearBtn: { backgroundColor: 'rgba(255, 255, 255, 0.12)', borderColor: 'rgba(255, 255, 255, 0.16)', borderWidth: 1 },
  alertClearText: { color: '#F2F2F2', fontWeight: '600' },

  stickFrame: { elevation: 3, left: 16, position: 'absolute', right: 16, zIndex: 3 },
  hiddenStickFrame: { opacity: 0 },
  centerStack: { elevation: 4, position: 'absolute', top: 82, zIndex: 4 },
  dashboardOverlay: { ...StyleSheet.absoluteFill, elevation: 7, zIndex: 7 },
  hiddenBehindPopover: { opacity: 0 },
  statusBackdrop: { backgroundColor: 'rgba(12, 12, 12, 0.44)', bottom: 0, elevation: 12, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 12 },
  transparentBackdrop: { backgroundColor: 'transparent', bottom: 0, elevation: 12, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 12 },
  statusCardOverlay: { alignItems: 'center', elevation: 13, justifyContent: 'center', left: 0, overflow: 'hidden', paddingHorizontal: 12, position: 'absolute', right: 0, zIndex: 13 },
  mapPickerFullScreenOverlay: { ...StyleSheet.absoluteFill, backgroundColor: '#000000', elevation: 14, zIndex: 14 },
  settingsLayer: { ...StyleSheet.absoluteFill, elevation: 15, zIndex: 15 },
  settingsBackdrop: { backgroundColor: 'rgba(12, 12, 12, 0.44)', bottom: 0, elevation: 1, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 1 },

  /* Optional PiP Window */
  pipWindow: {
    backgroundColor: '#161616',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 10,
    borderWidth: 1,
    elevation: 6,
    height: 100,
    overflow: 'hidden',
    position: 'absolute',
    right: 16,
    top: 50,
    width: 176,
    zIndex: 6,
  },
  pipPlaceholder: { alignItems: 'center', flex: 1, gap: 4, justifyContent: 'center' },
  pipHeaderRow: { left: 8, position: 'absolute', top: 8 },
  pipFooterRow: { bottom: 6, position: 'absolute', right: 6 },
  pipBadge: { backgroundColor: 'rgba(18, 18, 18, 0.78)', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  pipBadgeText: { color: '#F2F2F2', fontSize: 10.5, fontWeight: '600' },
  pipFooterText: { color: 'rgba(242, 242, 242, 0.78)', fontSize: 9.5, fontWeight: '500' },

  /* Bottom-Right Compact 3D Mini-Map Swap Card & Daylight Theme Toggle */
  miniMapCard: {
    elevation: 6,
    overflow: 'hidden',
    position: 'absolute',
    zIndex: 6,
  },
  miniMapFallbackBody: {
    alignItems: 'center',
    flex: 1,
    gap: 4,
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingTop: 14,
  },
  miniMapSummaryText: {
    fontWeight: '600',
    textAlign: 'center',
  },
  miniMapHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    position: 'absolute',
  },
  miniMapFooterRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    position: 'absolute',
  },
  miniMapBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(18, 18, 18, 0.78)',
    flexDirection: 'row',
    gap: 4,
  },
  miniMapBadgeText: {
    fontWeight: '700',
  },
  miniMapSwapPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(24, 24, 24, 0.84)',
    justifyContent: 'center',
  },
  miniMapSwapText: {
    fontWeight: '800',
  },
  miniMapStatusDot: {
    borderRadius: 3,
    height: 6,
    width: 6,
  },
  miniMapFooterText: {
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  daylightTopPill: {
    backgroundColor: '#F8FAFC',
    borderColor: '#0F172A',
    borderWidth: 2,
  },
  themeTogglePill: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    justifyContent: 'center',
  },
  themeTogglePillDark: {
    backgroundColor: 'rgba(22, 22, 22, 0.82)',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderWidth: 1,
  },
  themeTogglePillDaylight: {
    backgroundColor: '#F8FAFC',
    borderColor: '#0F172A',
    borderWidth: 2,
  },
  themeToggleText: {
    fontWeight: '700',
  },

  /* Action Studio Modal & Posture Popover */
  actionModalBackdrop: { backgroundColor: 'rgba(12, 12, 12, 0.36)', bottom: 0, elevation: 10, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 10 },
  actionModalCenter: { alignItems: 'center', elevation: 11, justifyContent: 'center', left: 0, position: 'absolute', right: 0, zIndex: 11 },
  actionStudioCard: {
    backgroundColor: MODAL_BG,
    borderColor: DOCK_BORDER,
    borderRadius: 20,
    borderWidth: 1,
    maxHeight: '100%',
    overflow: 'hidden',
  },
  popoverOverlay: { alignItems: 'center', bottom: 62, elevation: 7, left: 0, position: 'absolute', right: 0, zIndex: 7 },
  drawerPopover: {
    backgroundColor: MODAL_BG,
    borderColor: DOCK_BORDER,
    borderRadius: 12,
    borderWidth: 1,
    maxWidth: 420,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  drawerWrap: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'center' },
  drawerPillBtn: {
    alignItems: 'center',
    backgroundColor: '#242424',
    borderColor: DOCK_BORDER,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    minHeight: 32,
    paddingHorizontal: 13,
    paddingVertical: 4,
  },
  drawerPillText: { color: INK, fontSize: 12.5, fontWeight: '600', lineHeight: 17 },
  drawerPillTextActive: { color: '#FFFFFF' },

  /* Bottom 3 Docks (borderRadius: 10, Matte Charcoal) */
  bottomThreeCardRow: {
    alignItems: 'flex-end',
    bottom: 12,
    elevation: 6,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    left: 16,
    position: 'absolute',
    right: 16,
    zIndex: 6,
  },
  dockCard: {
    alignItems: 'center',
    backgroundColor: DOCK_BG,
    borderColor: DOCK_BORDER,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    minHeight: 38,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  dockCardShrinkable: {
    flexShrink: 1,
    minWidth: 0,
  },
  cardItemBtn: {
    alignItems: 'center',
    borderRadius: 8,
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'center',
    minHeight: 30,
    paddingHorizontal: 8,
  },
  cardItemBtnDanger: { backgroundColor: 'rgba(220, 38, 38, 0.42)' },
  dockFoldBtn: { alignItems: 'center', borderRadius: 7, justifyContent: 'center' },
  cardIconOnlyBtn: {
    alignItems: 'center',
    borderRadius: 8,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  cardItemText: { color: '#EAEAEA', fontSize: 12.5, fontWeight: '500', lineHeight: 17 },
  cardItemTextActive: { color: '#FFFFFF', fontWeight: '600' },
  voiceDotHalo: { alignItems: 'center', borderRadius: 6, height: 11, justifyContent: 'center', width: 11 },
  voiceDotCore: { borderRadius: 3.5, height: 6.5, width: 6.5 },
  voiceEmotionBadge: { color: '#EAEAEA', fontWeight: '600' },
  voiceReminderBadge: { alignItems: 'center', backgroundColor: '#343434', borderRadius: 7, height: 14, justifyContent: 'center', minWidth: 14, paddingHorizontal: 3 },
  voiceReminderBadgeText: { color: '#FFFFFF', fontSize: 9.5, fontWeight: '700', lineHeight: 12 },

  /* Flush-Left Voice Wing & Vertical Height Rail */
  voiceLeftWingOverlay: {
    elevation: 10,
    left: 0,
    position: 'absolute',
    zIndex: 10,
  },
  heightRailOverlay: {
    elevation: 10,
    position: 'absolute',
    zIndex: 10,
  },
  voiceOrbDock: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: 8,
  },
  settingsDockBtn: {
    flexShrink: 0,
    justifyContent: 'center',
  },
  botOrbBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(18, 19, 24, 0.72)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    justifyContent: 'center',
    position: 'relative',
  },
  botOrbBtnOpen: {
    backgroundColor: 'rgba(28, 30, 38, 0.86)',
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  botOrbBtnListening: {
    borderColor: 'rgba(99, 199, 149, 0.78)',
  },
  botOrbBtnMoving: {
    borderColor: 'rgba(233, 185, 99, 0.84)',
  },
  botOrbBtnPressed: {
    transform: [{ scale: 0.94 }],
  },
  botOrbVisualWrap: {
    alignItems: 'center',
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  botOrbRipple: {
    borderRadius: 23,
    borderWidth: 1.5,
    height: 44,
    position: 'absolute',
    width: 44,
  },
  botHeadShape: {
    alignItems: 'center',
    borderBottomLeftRadius: 10,
    borderBottomRightRadius: 10,
    borderTopLeftRadius: 13,
    borderTopRightRadius: 13,
    height: 23,
    justifyContent: 'center',
    width: 26,
  },
  botEyesRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5.5,
  },
  botPresenceDot: {
    borderColor: 'rgba(14, 15, 18, 0.92)',
    borderRadius: 4.5,
    borderWidth: 1.5,
    bottom: 1,
    height: 9,
    position: 'absolute',
    right: 1,
    width: 9,
  },
  botReminderBadge: {
    alignItems: 'center',
    backgroundColor: '#E9B963',
    borderRadius: 7,
    height: 14,
    justifyContent: 'center',
    minWidth: 14,
    paddingHorizontal: 3,
    position: 'absolute',
    right: -2,
    top: -2,
  },
  walkUnlockBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(233, 185, 99, 0.20)',
    borderColor: 'rgba(233, 185, 99, 0.45)',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    height: 28,
    paddingHorizontal: 9,
  },
  walkUnlockBadgeText: {
    color: '#FDE68A',
    fontSize: 11.5,
    fontWeight: '700',
  },

  dockMotorBtn: { alignItems: 'center', flexDirection: 'row', gap: 5, minHeight: 30, paddingHorizontal: 4 },
  motorDot: { borderRadius: 4, height: 7, width: 7 },
  motorDotArmed: { backgroundColor: EMERALD_DOT },
  motorDotOff: { backgroundColor: '#6B6B6B' },
  dockMotorText: { color: INK, fontSize: 12.5, fontWeight: '600', lineHeight: 17 },
  dockMotorTextArmed: { color: EMERALD_INK },
  dockDivider: { backgroundColor: 'rgba(255, 255, 255, 0.10)', height: 16, width: 1 },
  dockPostureGroup: { alignItems: 'center', flexDirection: 'row', gap: 2 },
  dockItemBtnActive: { backgroundColor: 'rgba(255, 255, 255, 0.16)' },
  dockCategories: { alignItems: 'center', flexDirection: 'row', gap: 2 },

  /* Floating Overlay Stack & Center-Lane Toasts */
  floatingPanelsOverlay: {
    bottom: 74,
    elevation: 10,
    left: '50%',
    position: 'absolute',
    top: 50,
    transform: [{ translateX: -175 }],
    width: 350,
    zIndex: 10,
  },
  floatingPanelsScroll: { maxHeight: '100%' },
  floatingPanelsContent: { gap: 8, paddingBottom: 8 },
  disabled: { opacity: 0.48 },
  toastLane: { alignItems: 'center', elevation: 18, gap: 5, left: 0, position: 'absolute', right: 0, top: 44, zIndex: 18 },
  toastLaneBottom: { alignItems: 'center', bottom: 56, elevation: 18, gap: 5, left: 0, position: 'absolute', right: 0, zIndex: 18 },
  feedback: { alignItems: 'center', alignSelf: 'center', backgroundColor: DOCK_BG, borderColor: DOCK_BORDER, borderRadius: 10, borderWidth: 1, maxWidth: 320, paddingHorizontal: 14, paddingVertical: 6 },
  feedbackText: { color: INK, fontSize: 12, textAlign: 'center' },
  pressed: { opacity: 0.72 },
});
