import type { ReactNode } from 'react';
import { Image, Platform, Pressable, ScrollView, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { GestureDeckPanel } from './ControlHudPanels';
import {
  FsdDetentSlider,
  FsdRadarPulse,
  FsdSheetMotion,
  FsdSwitch,
  FsdTabReveal,
} from './FsdMotionPrimitives';
import { STANDBY_SCENES, normalizeStandbyScene } from './standbyScenes';
import type { HudForwardDirection, HudGestureCategoryId, HudGestureInput } from './controlHudModel';
import { Text } from './AppText';
import type { ControlInputSource, ControlRuntimeState } from '../features/control/controlOperations';
import type { ControlAccentTone, StandbySceneId, VideoQualityPreset } from '../features/control/controlPreferences';
import type { XiaosuanSoundConfigPatch, XiaosuanSoundConfigSnapshot } from '../services/lingtuVoiceChat';
import {
  WifiDiscoveryPanel,
  type ConnectedRobotSummary,
  type RobotDiscoveryConnectMeta,
} from '../screens/WifiDiscoveryPanel';
import { RobotWifiProvisionCard } from './RobotWifiProvisionCard';

const DOG_SOUND_PRESETS = [
  {
    id: 'quiet',
    label: '安静',
    config: { safetyAlerts: true, voiceCues: false, motionNavMode: 'off' as const, obstacleChimes: false, thinkingCues: false },
  },
  {
    id: 'standard',
    label: '标准',
    config: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off' as const, obstacleChimes: false, thinkingCues: false },
  },
  {
    id: 'full',
    label: '完整',
    config: { safetyAlerts: true, voiceCues: true, motionNavMode: 'voice' as const, obstacleChimes: true, thinkingCues: true },
  },
] as const;

const DOG_EARCON_PREVIEWS = [
  { id: 'wake_soft', label: '唤醒' },
  { id: 'ack_ding', label: '确认' },
  { id: 'goal_reached', label: '到达' },
  { id: 'obstacle_warn', label: '避障' },
  { id: 'battery_low', label: '低电' },
  { id: 'estop_alarm', label: '急停' },
] as const;

function resolveDogSoundPresetId(
  cfg: XiaosuanSoundConfigSnapshot | null | undefined,
): 'quiet' | 'standard' | 'full' | 'custom' {
  if (!cfg) return 'standard';
  for (const preset of DOG_SOUND_PRESETS) {
    const c = preset.config;
    if (
      cfg.safetyAlerts === c.safetyAlerts
      && cfg.voiceCues === c.voiceCues
      && cfg.motionNavMode === c.motionNavMode
      && cfg.obstacleChimes === c.obstacleChimes
      && cfg.thinkingCues === c.thinkingCues
    ) {
      return preset.id;
    }
  }
  return 'custom';
}

export const controlHudColors = {
  ink: '#F2F2F2',
  muted: 'rgba(242, 242, 242, 0.72)',
  line: 'rgba(255, 255, 255, 0.09)',
  glass: 'rgba(24, 24, 24, 0.94)',
  blue: '#3E6AE1',
  green: '#34D399',
  red: '#EF4444',
};

export const controlSettingsColors = {
  ...controlHudColors,
  ink: '#F2F2F2',
  muted: '#9A9A9A',
  line: 'rgba(255, 255, 255, 0.08)',
  lineSoft: 'rgba(255, 255, 255, 0.06)',
  glass: 'rgba(24, 24, 24, 0.96)',
  sidebar: '#161616',
  surface: '#222222',
  surfaceElevated: '#2A2A2A',
  track: '#181818',
  pill: '#323232',
  graphiteAccent: '#EAEAEA',
  graphiteAccentInk: '#141414',
  blue: '#3E6AE1',
  blueBorder: 'rgba(147, 197, 253, 0.52)',
  blueSoft: 'rgba(62, 106, 225, 0.20)',
  green: '#34D399',
  canvas: 'rgba(12, 12, 12, 0.56)',
};

export type ControlSettingsSnapshot = Readonly<{
  sensitivity?: number;
  speedLimit?: number;
  mirrored?: boolean;
  lowLatency?: boolean;
  quality?: VideoQualityPreset;
  recording?: boolean;
  volume?: number;
  microphone?: boolean;
  wifiName?: string;
  firmware?: string;
  storageUsedGb?: number;
  storageTotalGb?: number;
  appVersion?: string;
}>;

export type ControlSettingsTab = '操控' | '图传与音频' | '连接与设备' | '机器狗维护' | '关于与隐私';
export type ControlSettingsCategory =
  | ControlSettingsTab
  | '通用'
  | '视频'
  | '音频'
  | '网络'
  | '机器人'
  | '安全'
  | '关于';
export type ControlSettingsSubview = 'tabs' | 'layout' | 'input' | 'privacy' | 'zeroing' | 'firmware';

export function normalizeSettingsCategory(category: ControlSettingsCategory): ControlSettingsTab {
  switch (category) {
    case '操控':
    case '通用':
      return '操控';
    case '图传与音频':
    case '视频':
    case '音频':
      return '图传与音频';
    case '连接与设备':
    case '网络':
      return '连接与设备';
    case '机器狗维护':
    case '机器人':
    case '安全':
      return '机器狗维护';
    case '关于与隐私':
    case '关于':
      return '关于与隐私';
    default:
      return '操控';
  }
}

export type InlineConnectionSettingsProps = Readonly<{
  hostDraft: string;
  portDraft: string;
  onChangeHost: (value: string) => void;
  onChangePort: (value: string) => void;
  connected: boolean;
  connectedRobot?: ConnectedRobotSummary | null;
  readonlyConnected?: boolean;
  busy?: boolean;
  statusMessage?: string | null;
  lastSyncLabel?: string;
  firmwareVersion?: string;
  onConnectControl: () => void;
  onQuickConnect?: (
    host: string,
    port: number,
    meta?: RobotDiscoveryConnectMeta,
  ) => Promise<boolean | void> | boolean | void;
  onProbeReadOnly?: () => void;
  onDisconnect: () => Promise<void> | void;
  onOpenAdvanced?: () => void;
  onOpenBle?: () => void;
}>;

const MAINT_MATRIX_LEGS = [
  { id: 'front-left', label: '左前腿', shortLabel: '左前', joints: [['3', '髋关节'], ['4', '大腿'], ['5', '小腿'], ['13', '足轮']] },
  { id: 'front-right', label: '右前腿', shortLabel: '右前', joints: [['0', '髋关节'], ['1', '大腿'], ['2', '小腿'], ['12', '足轮']] },
  { id: 'rear-left', label: '左后腿', shortLabel: '左后', joints: [['9', '髋关节'], ['10', '大腿'], ['11', '小腿'], ['15', '足轮']] },
  { id: 'rear-right', label: '右后腿', shortLabel: '右后', joints: [['6', '髋关节'], ['7', '大腿'], ['8', '小腿'], ['14', '足轮']] },
] as const;

const MAINT_MATRIX_COLS = ['髋', '大腿', '小腿', '足轮'] as const;

const ZERO_SIT_LINE_ASSET = require('../../assets/robot/thunder-v4-zero-sit-line.png') as number;

export function DosoWordmark({ width = 92, color = controlHudColors.ink }: { width?: number; color?: string }) {
  return (
    <View accessible accessibilityLabel="DOSO" style={{ width, height: width / 4.4, overflow: 'hidden' }}>
      <Image
        source={require('../../assets/brand/doso-auth-lockup.png')}
        tintColor={color}
        resizeMode="stretch"
        style={{
          position: 'absolute',
          width: width * 1.534,
          height: (width / 4.4) * 2.95,
          left: -width * 0.49,
          top: -(width / 4.4) * 1.02,
        }}
      />
    </View>
  );
}

export function PostureGlyph({ posture, size = 26, color = controlHudColors.ink }: { posture: 'stand' | 'sit' | 'prone'; size?: number; color?: string }) {
  const line = (left: number, top: number, width: number, angle = 0) => (
    <View
      style={{
        position: 'absolute',
        left: left * size,
        top: top * size,
        width: width * size,
        height: Math.max(1.2, size * 0.055),
        borderRadius: 2,
        backgroundColor: color,
        transform: [{ rotate: `${angle}deg` }],
      }}
    />
  );
  return (
    <View accessible={false} style={{ width: size, height: size }}>
      {line(0.16, posture === 'prone' ? 0.64 : 0.36, 0.57)}
      {line(0.67, posture === 'prone' ? 0.53 : 0.24, 0.19, -35)}
      {line(0.78, posture === 'prone' ? 0.48 : 0.18, 0.12)}
      {line(0.08, posture === 'prone' ? 0.59 : 0.29, 0.16, 40)}
      {posture === 'stand' ? (
        <>
          {line(0.12, 0.52, 0.27, -58)}
          {line(0.19, 0.72, 0.2, 48)}
          {line(0.51, 0.53, 0.27, 60)}
          {line(0.64, 0.74, 0.18, -45)}
        </>
      ) : posture === 'sit' ? (
        <>
          {line(0.15, 0.5, 0.26, 55)}
          {line(0.14, 0.7, 0.3)}
          {line(0.53, 0.55, 0.36, 78)}
          {line(0.57, 0.75, 0.24)}
        </>
      ) : (
        <>
          {line(0.16, 0.75, 0.28)}
          {line(0.56, 0.75, 0.28)}
        </>
      )}
    </View>
  );
}

type SettingsProps = {
  width: number;
  height: number;
  category: ControlSettingsCategory;
  onCategory: (value: ControlSettingsTab) => void;
  snapshot?: ControlSettingsSnapshot;
  overlay: boolean;
  onOverlay: () => void;
  onClose: () => void;
  onLayout: () => void;
  onInput?: () => void;
  onConnection?: () => void;
  onDiagnostics?: () => void;
  onPostures: () => void;
  onActions?: () => void;
  onPolicy: () => void;
  ownerLabel: string;
  lease: ReactNode;
  robotName: string;
  connected: boolean;
  endpointLabel?: string;
  runtimeState?: ControlRuntimeState;
  inputSource: ControlInputSource;
  videoLabel: string;
  inHudOverlay?: boolean;
  subview?: ControlSettingsSubview;
  subviewTitle?: string;
  subviewHeaderAccessory?: ReactNode;
  subviewContent?: ReactNode;
  onBackSubview?: () => void;
  onOpenPrivacySubview?: () => void;
  themePreference?: 'light' | 'dark' | null;
  onChangeTheme?: (next: 'light' | 'dark' | null) => void;
  alertsEnabled?: boolean;
  onToggleAlerts?: () => void;
  docksExpanded?: boolean;
  onToggleDocks?: () => void;
  sensitivityPercent?: number;
  onChangeSensitivity?: (next: number) => void;
  mirroredSticks?: boolean;
  onToggleMirroredSticks?: () => void;
  showVirtualDiscControls?: boolean;
  onToggleVirtualDiscControls?: () => void;
  lowLatencyMode?: boolean;
  onToggleLowLatency?: () => void;
  forwardDirection?: HudForwardDirection;
  onToggleForwardDirection?: () => void;
  speedLimitPercent?: number;
  onChangeSpeedLimit?: (next: number) => void;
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
  physicalInputReady?: boolean;
  physicalInputStatusLabel?: string;
  onSelectInputSource?: (source: ControlInputSource) => void;
  primaryCamera?: 'front' | 'rear';
  onSwapCamera?: () => void;
  dualCameraEnabled?: boolean;
  onToggleDualCamera?: () => void;
  headlightMode?: 'off' | 'front' | 'both';
  onToggleHeadlight?: () => void;
  videoQuality?: VideoQualityPreset;
  onChangeVideoQuality?: (quality: VideoQualityPreset) => void;
  standbyScene?: StandbySceneId;
  onSelectStandbyScene?: (scene: StandbySceneId) => void;
  accentTone?: ControlAccentTone;
  onChangeAccentTone?: (tone: ControlAccentTone) => void;
  autoRecord?: boolean;
  onToggleAutoRecord?: () => void;
  recordingActive?: boolean;
  recordingDurationLabel?: string | null;
  mediaStatusLabel?: string;
  mediaStorageLabel?: string;
  mediaLastSavedLabel?: string | null;
  onToggleRecord?: () => void;
  onCapturePhoto?: () => void;
  soundVolumePercent?: number;
  onChangeSoundVolume?: (next: number) => void;
  dogVolumePercent?: number | null;
  onChangeDogVolume?: (next: number) => void;
  dogQuietMode?: boolean;
  onToggleDogQuietMode?: () => void;
  dogSoundConfig?: XiaosuanSoundConfigSnapshot | null;
  dogSoundConfigBusy?: boolean;
  activeDogEarconId?: string | null;
  onUpdateDogSoundConfig?: (patch: XiaosuanSoundConfigPatch) => void;
  onPreviewDogEarcon?: (earconId: string) => void;
  voiceBroadcastEnabled?: boolean;
  onToggleVoiceBroadcast?: () => void;
  onTestAudioCue?: () => void;
  microphoneActive?: boolean;
  microphoneError?: string | null;
  onToggleMicrophone?: () => void;
  voiceChatStatusLabel?: string;
  onOpenVoiceChat?: () => void;
  inlineConnection?: InlineConnectionSettingsProps;
  robotWifiHost?: string | null;
  onRobotWifiNotice?: (message: string) => void;
  onSwitchRobotWifiIp?: (ip: string) => Promise<boolean>;
  hotspotScanPulse?: number;
  hotspotReleaseRef?: { current: () => void | Promise<void> };
  onHotspotRenamed?: (info: { ssid: string; previousSsid: string | null; reloadScheduled: boolean }) => void;
  onHotspotPasswordChanged?: (info: { ssid: string | null; usingDefaultPassword: boolean; reloadScheduled: boolean }) => void;
  onRobotSingleNicSwitched?: (info: { ssid: string; ipAddress: string | null }) => void;
  onStopNow?: () => void;
  stopDisabled?: boolean;
  onOpenHudJointParams?: () => void;
  onOpenHudJointTemp?: () => void;
  bodyHeightActive?: boolean;
  onOpenHudBodyHeight?: () => void;
  onOpenWorkspaceSettings?: () => void;
  webStageMode?: 'g20-16-9' | 'fill';
  onToggleWebStageMode?: () => void;
  policies?: readonly Readonly<{ id: string; label: string; disabled: boolean; selected: boolean; hint?: string }>[];
  onSelectPolicy?: (id: string) => void;
  gestures?: readonly HudGestureInput[];
  gestureCategory?: HudGestureCategoryId;
  onGestureCategoryChange?: (category: HudGestureCategoryId) => void;
  selectedGestureName?: string | null;
  onSelectGesture?: (name: string) => void;
  gestureGifPreview?: boolean;
  onToggleGestureGifPreview?: () => void;
  gestureReady?: boolean;
  gestureHint?: string;
  onPlayGesture?: (name: string) => void;
  zeroReady?: boolean;
  zeroHint?: string;
  onSetZero?: () => void;
  onOpenZeroingGuide?: () => void;
  sitReadyForZeroing?: boolean;
  onSitForZeroing?: () => void;
  disableMotorReadyForZeroing?: boolean;
  onDisableMotorForZeroing?: () => void;
  controlLeaseActiveForZeroing?: boolean;
  onReleaseControlForZeroing?: () => void;
  clearFaultReady?: boolean;
  clearFaultConfirming?: boolean;
  onClearMotorFault?: () => void;
  appVersionLabel?: string;
  appUpdateBusy?: boolean;
  appDownloadBusy?: boolean;
  appUpdateStatusLabel?: string | null;
  appUpdateActionLabel?: string | null;
  onCheckAppUpdate?: () => void;
  onDownloadAppUpdate?: () => void;
  onOpenFirmwareUpdate?: () => void;
  firmwareUpdateBadge?: string | null;
  connectionTipsOpen?: boolean;
  onToggleConnectionTips?: () => void;
};

const PRIVACY_ITEMS = [
  {
    icon: 'wifi-outline' as const,
    title: '设备直连与最近记录',
    body: '操控与状态数据仅在本机与机器狗间直接传输。本机保存最近连接的设备记录，可随时移除。',
  },
  {
    icon: 'videocam-outline' as const,
    title: '图传画面与媒体存储',
    body: '画面仅在进入操控页时实时读取；抓拍与录屏保存至本机相册或下载目录，不向外部上传。',
  },
  {
    icon: 'shield-checkmark-outline' as const,
    title: '设备发现与本机偏好',
    body: '附近设备搜索仅在打开连接页面时运行；摇杆布局、场景与音量设置仅保存在本机。',
  },
] as const;

const FSD_CATEGORIES: readonly [ControlSettingsTab, keyof typeof Ionicons.glyphMap][] = [
  ['操控', 'game-controller-outline'],
  ['图传与音频', 'videocam-outline'],
  ['连接与设备', 'wifi-outline'],
  ['机器狗维护', 'construct-outline'],
  ['关于与隐私', 'information-circle-outline'],
];

export function renderControlSettings(p: SettingsProps) {
  const activeTab = normalizeSettingsCategory(p.category);
  const compact = p.height < 460 || p.width < 920;
  const narrow = p.width < 720;
  const ultraNarrow = p.width < 580;
  const short = p.height < 410;
  const s = ultraNarrow ? 0.84 : narrow ? 0.88 : compact ? 0.92 : Math.max(0.95, Math.min(1.08, p.width / 1280));
  const sp = (v: number) => Math.round(v * s);
  const c = controlSettingsColors;
  const isBlue = p.accentTone === 'fsdBlue';
  const accent = isBlue
    ? {
        solidBg: c.blue,
        solidInk: '#FFFFFF',
        pillBg: c.blue,
        pillBorder: c.blueBorder,
        pillInk: '#FFFFFF',
        switchTrack: c.blue,
        switchThumb: '#FFFFFF',
        ink: '#93C5FD',
        railBar: c.blue,
      }
    : {
        solidBg: c.graphiteAccent,
        solidInk: c.graphiteAccentInk,
        pillBg: c.pill,
        pillBorder: 'rgba(255, 255, 255, 0.28)',
        pillInk: c.ink,
        switchTrack: c.graphiteAccent,
        switchThumb: c.graphiteAccentInk,
        ink: c.ink,
        railBar: c.graphiteAccent,
      };

  const text = { color: c.ink, fontSize: sp(13.5), lineHeight: sp(18), fontWeight: '500' as const };
  const small = { color: c.muted, fontSize: sp(12), lineHeight: sp(16), fontWeight: '400' as const };
  const rawHudRatio = Math.min(p.width / 960, p.height / 540);
  const hudScale = p.inHudOverlay ? (rawHudRatio < 1 ? Math.max(0.76, 0.28 + rawHudRatio * 0.72) : Math.min(1.18, 1 + (rawHudRatio - 1) * 0.20)) : 1;
  const horizontalMargin = ultraNarrow ? 6 : narrow ? 8 : 12;
  // Sit cleanly below top-right bare HUD so red E-Stop at top-right stays 100% unobstructed.
  const topOffset = p.inHudOverlay ? Math.max(40, Math.round((short ? 46 : 50) * hudScale)) : Math.max(48, p.height * 0.11);
  const bottomOffset = p.inHudOverlay ? (short ? 6 : Math.round(10 * hudScale)) : Math.max(10, p.height * 0.03);
  const maxAvailableWidth = Math.max(280, p.width - horizontalMargin * 2);
  const shellMaxWidth = p.inHudOverlay
    ? Math.min(920, maxAvailableWidth, Math.max(280, Math.round(p.width * (narrow ? 0.96 : 0.88))))
    : Math.min(900, maxAvailableWidth);
  const sidebarWidth = ultraNarrow ? 104 : narrow ? 124 : compact ? 136 : 162;

  const snapshot = p.snapshot ?? {};
  const activeSubview = p.subview ?? 'tabs';
  const observed = p.connected && p.runtimeState?.controlLink === 'connected' ? p.runtimeState : undefined;
  const inputLabel = p.inputSource === 'physical' ? 'G20 实体摇杆' : '屏幕虚拟摇杆';
  const postureLabel = observed?.posture === 'standing' ? '站立' : observed?.posture === 'sitting' ? '坐下' : '未读取';
  const motorLabel = observed?.motorState === 'enabled' ? '已使能' : observed?.motorState === 'disabled' ? '已失能' : '未读取';
  const policyLabel = observed?.currentPolicy?.label ?? '未读取';
  const activeQuality = p.videoQuality ?? snapshot.quality ?? '高清';
  const activeScene = normalizeStandbyScene(p.standbyScene);
  const activeSensitivity = typeof p.sensitivityPercent === 'number' ? p.sensitivityPercent : snapshot.sensitivity;
  const activeVolume = typeof p.soundVolumePercent === 'number' ? p.soundVolumePercent : snapshot.volume;
  const batteryVoltage = observed?.battery?.voltageV;
  const deviceTemps = (observed?.joints ?? [])
    .map(j => j.temperatureC)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const maxTempC = deviceTemps.length > 0 ? Math.round(Math.max(...deviceTemps)) : null;

  const icon = (name: keyof typeof Ionicons.glyphMap, size = 16, tint = c.ink) => (
    <Ionicons name={name} size={Math.max(14, Math.round(size * s))} color={tint} />
  );

  const value = (label: string, highlighted = false) => (
    <Text
      numberOfLines={1}
      style={[
        small,
        {
          color: highlighted ? c.green : c.muted,
          textAlign: 'right',
          flexShrink: 1,
          maxWidth: '58%',
          fontWeight: highlighted ? '600' : '400',
          fontVariant: ['tabular-nums'],
        },
      ]}
    >
      {label}
    </Text>
  );

  const toggle = (id: string, val: boolean | undefined, change?: () => void, labelOverride?: string, compactToggle = false) => (
    <FsdSwitch
      testID={id}
      accessibilityLabel={
        labelOverride ??
        ({
          'control-setting-overlay': '画面叠加信息',
          'control-setting-dual-camera': '双摄画中画',
          'control-setting-virtual-discs': '圆盘控制',
          'control-setting-mirror': '镜像控制',
          'control-setting-recording': '自动录像',
          'control-setting-quiet-mode': '轻声模式',
          'control-setting-dog-voice-cues': '交互提示音',
          'control-setting-dog-safety-alerts': '安全告警音',
          'control-setting-dog-obstacle-chimes': '避障提示音',
          'control-setting-dog-thinking-cues': '思考提示音',
          'control-setting-voice': '语音播报',
          'control-setting-alerts': '状态告警',
        }[id] ?? '设备设置')
      }
      checked={val}
      compact={compactToggle}
      disabled={!change}
      accessibilityState={{ checked: val, disabled: !change }}
      onPress={change}
      activeTrackColor={accent.switchTrack}
      activeThumbColor={accent.switchThumb}
    />
  );

  const row = (label: string, valNode: ReactNode, description?: string, noBorder = false) => (
    <View style={[st.row, noBorder && st.rowNoBorder]}>
      <View style={st.rowLabelCol}>
        <Text numberOfLines={1} style={text}>{label}</Text>
        {description ? <Text numberOfLines={1} style={small}>{description}</Text> : null}
      </View>
      {valNode}
    </View>
  );

  const link = (id: string, label: string, onPress?: () => void, detail?: string) => (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={!onPress}
      accessibilityState={{ disabled: !onPress }}
      onPress={onPress}
      style={({ pressed }) => [st.row, { opacity: !onPress ? 0.5 : pressed ? 0.68 : 1 }]}
    >
      <Text numberOfLines={1} style={[text, { flex: 1 }]}>{label}</Text>
      {detail ? (
        <Text numberOfLines={1} style={[small, { maxWidth: '50%', textAlign: 'right', color: onPress ? accent.ink : c.muted }]}>
          {detail}
        </Text>
      ) : null}
      {onPress ? icon('chevron-forward', 15, c.muted) : null}
    </Pressable>
  );

  const group = (title: string | null, children: ReactNode, testID?: string, trailingLabel?: string | null) => (
    <View style={st.groupSection} testID={testID}>
      {title ? (
        <View style={st.groupHeaderRow}>
          <Text accessibilityRole="header" style={st.groupHeading}>{title}</Text>
          {trailingLabel ? <Text style={st.groupTrailing}>{trailingLabel}</Text> : null}
        </View>
      ) : null}
      <View style={st.well}>{children}</View>
    </View>
  );

  const inlineSeg = <T extends string>(
    options: readonly Readonly<{ value: T; label: string; disabled?: boolean; testID: string; accessibilityLabel?: string }>[],
    current: T,
    onSelect: (next: T) => void,
  ) => (
    <View style={st.segTrack}>
      {options.map(opt => {
        const selected = opt.value === current;
        const disabled = Boolean(opt.disabled);
        return (
          <Pressable
            key={opt.value}
            accessibilityLabel={opt.accessibilityLabel ?? opt.label}
            accessibilityRole="button"
            accessibilityState={{ disabled, selected }}
            disabled={disabled}
            onPress={() => {
              if (!disabled && opt.value !== current) onSelect(opt.value);
            }}
            style={({ pressed }) => [
              st.segBtn,
              selected && { backgroundColor: accent.pillBg, borderColor: accent.pillBorder },
              disabled && st.disabled,
              pressed && !disabled && st.pressed,
            ]}
            testID={opt.testID}
          >
            <Text numberOfLines={1} style={[st.segText, selected && { color: accent.pillInk, fontWeight: '600' }]}>
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  const stepperControl = (opts: {
    id: string;
    title: string;
    value: number;
    min: number;
    max: number;
    step: number;
    suffix?: string;
    presets?: readonly number[];
    presetLabels?: Readonly<Record<number, string>>;
    compact?: boolean;
    inlinePresets?: boolean;
    noBorder?: boolean;
    onChange: (next: number) => void;
  }) => {
    const showInlinePresets = Boolean(opts.inlinePresets && opts.presets && !narrow);
    const renderPresetChips = (inline: boolean) =>
      opts.presets ? (
        <View style={inline ? st.presetInlineRow : st.presetRow}>
          {opts.presets.map(preset => {
            const active = opts.value === preset;
            const labelText = opts.presetLabels?.[preset] ?? `${preset}${opts.suffix ?? '%'}`;
            return (
              <Pressable
                key={preset}
                accessibilityLabel={`${opts.title} ${labelText}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => opts.onChange(preset)}
                style={[
                  inline ? st.presetInlineChip : st.presetChip,
                  opts.compact && !inline && st.presetChipCompact,
                  active && { backgroundColor: accent.pillBg, borderColor: accent.pillBorder },
                ]}
                testID={`${opts.id}-preset-${preset}`}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    st.presetChipText,
                    inline && st.presetInlineChipText,
                    active && { color: accent.pillInk, fontWeight: '600' },
                  ]}
                >
                  {labelText}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null;

    return (
      <View
        style={[
          st.stepperWrap,
          opts.compact && st.stepperWrapCompact,
          opts.noBorder && st.rowNoBorder,
        ]}
        testID={opts.id}
      >
        <View style={st.stepperHeader}>
          <View style={st.stepperTitleGroup}>
            <Text numberOfLines={1} style={opts.compact ? st.soundBlockTitle : text}>{opts.title}</Text>
            {showInlinePresets ? renderPresetChips(true) : null}
          </View>
          <View style={st.stepperActions}>
            <Pressable
              accessibilityLabel={`降低${opts.title}`}
              accessibilityRole="button"
              disabled={opts.value <= opts.min}
              onPress={() => opts.onChange(Math.max(opts.min, opts.value - opts.step))}
              style={({ pressed }) => [
                st.stepBtn,
                opts.compact && st.stepBtnCompact,
                opts.value <= opts.min && st.disabled,
                pressed && st.pressed,
              ]}
              testID={`${opts.id}-dec`}
            >
              <Ionicons color={c.ink} name="remove" size={opts.compact ? 13 : 14} />
            </Pressable>
            <Text style={[st.speedReadout, opts.compact && st.speedReadoutCompact]} testID={`${opts.id}-value`}>{`${opts.value}${opts.suffix ?? '%'}`}</Text>
            <Pressable
              accessibilityLabel={`提高${opts.title}`}
              accessibilityRole="button"
              disabled={opts.value >= opts.max}
              onPress={() => opts.onChange(Math.min(opts.max, opts.value + opts.step))}
              style={({ pressed }) => [
                st.stepBtn,
                opts.compact && st.stepBtnCompact,
                opts.value >= opts.max && st.disabled,
                pressed && st.pressed,
              ]}
              testID={`${opts.id}-inc`}
            >
              <Ionicons color={c.ink} name="add" size={opts.compact ? 13 : 14} />
            </Pressable>
          </View>
        </View>
        <FsdDetentSlider
          accessibilityLabel={opts.title}
          fillColor={accent.switchTrack}
          max={opts.max}
          min={opts.min}
          onChange={opts.onChange}
          step={opts.step}
          value={opts.value}
        />
        {!showInlinePresets ? renderPresetChips(false) : null}
      </View>
    );
  };

  const layoutLink = () => link('control-open-joystick-layout', '摇杆布局', p.onLayout);
  const inputLink = () => link('control-open-input', '手柄校准', p.onInput, inputLabel);
  const connectionLink = () => link('control-settings-connection', '连接机器狗', p.onConnection, p.connected ? '已连接' : '未连接');
  const modeLink = () => link('control-open-policy', '地形模式', p.onPolicy, policyLabel);
  const postureLink = () => link('control-open-gestures', '姿态控制', p.onPostures, postureLabel);
  const overlayRow = () => row('画面叠加信息', toggle('control-setting-overlay', p.overlay, p.onOverlay));

  const normalSpeedMax = p.speedLimit && p.speedLimit.normalVxMax > 0 ? p.speedLimit.normalVxMax : 1.0;
  const highSpeedMax = p.speedLimit && p.speedLimit.highVxMax > 0 ? p.speedLimit.highVxMax : 2.5;
  const fmtSpeed = (v: number) => (v >= 10 ? v.toFixed(0) : v.toFixed(1));
  const activeSpeedBase = p.speedMode === 'high' ? highSpeedMax : normalSpeedMax;
  const hudSpeedVal = typeof p.speedLimitPercent === 'number' ? Math.min(100, Math.max(10, Math.round(p.speedLimitPercent))) : null;
  const hudSpeedReadout = hudSpeedVal !== null
    ? (p.speedLimit?.serverScaleSupported ? `${hudSpeedVal}% · ${fmtSpeed(activeSpeedBase * (hudSpeedVal / 100))} m/s` : `${hudSpeedVal}%`)
    : null;
  const speedLimitControl = hudSpeedVal !== null && p.onChangeSpeedLimit ? (
    <View style={st.stepperWrap} testID="control-setting-speed-limit">
      <View style={st.stepperHeader}>
        <Text numberOfLines={1} style={text}>最大速度限制</Text>
        <View style={st.stepperActions}>
          <Pressable
            accessibilityLabel="降低速度限制"
            accessibilityRole="button"
            disabled={hudSpeedVal <= 10}
            onPress={() => p.onChangeSpeedLimit?.(hudSpeedVal - 10)}
            style={({ pressed }) => [st.stepBtn, hudSpeedVal <= 10 && st.disabled, pressed && st.pressed]}
            testID="control-setting-speed-dec"
          >
            <Ionicons color={c.ink} name="remove" size={14} />
          </Pressable>
          <Text style={st.speedReadout} testID="control-setting-speed-value">{hudSpeedReadout}</Text>
          <Pressable
            accessibilityLabel="提高速度限制"
            accessibilityRole="button"
            disabled={hudSpeedVal >= 100}
            onPress={() => p.onChangeSpeedLimit?.(hudSpeedVal + 10)}
            style={({ pressed }) => [st.stepBtn, hudSpeedVal >= 100 && st.disabled, pressed && st.pressed]}
            testID="control-setting-speed-inc"
          >
            <Ionicons color={c.ink} name="add" size={14} />
          </Pressable>
        </View>
      </View>
      <FsdDetentSlider
        accessibilityLabel="最大速度限制"
        fillColor={accent.switchTrack}
        max={100}
        min={10}
        onChange={next => p.onChangeSpeedLimit?.(next)}
        step={10}
        value={hudSpeedVal}
      />
      <View style={st.presetRow}>
        {([30, 60, 80, 100] as const).map(preset => {
          const active = hudSpeedVal === preset;
          return (
            <Pressable
              key={preset}
              accessibilityLabel={`速度上限 ${preset}%`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => p.onChangeSpeedLimit?.(preset)}
              style={[st.presetChip, active && { backgroundColor: accent.pillBg, borderColor: accent.pillBorder }]}
              testID={`control-setting-speed-preset-${preset}`}
            >
              <Text numberOfLines={1} style={[st.presetChipText, active && { color: accent.pillInk, fontWeight: '600' }]}>
                {`${preset}%`}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  ) : (
    row('最大速度限制', value(snapshot.speedLimit === undefined ? '未读取' : `${snapshot.speedLimit} m/s`))
  );

  let content: ReactNode;
  if (activeSubview === 'privacy') {
    content = (
      <View style={st.paneStack} testID="control-settings-subview-privacy">
        {PRIVACY_ITEMS.map(item => (
          <View key={item.title} style={st.well}>
            <View style={st.privacyHead}>
              {icon(item.icon, 16, accent.ink)}
              <Text style={text}>{item.title}</Text>
            </View>
            <Text style={small}>{item.body}</Text>
          </View>
        ))}
      </View>
    );
  } else if (activeSubview === 'zeroing') {
    const connectedOk = Boolean(observed);
    const groundedOk = observed?.posture === 'sitting';
    const controlFreeOk = Boolean(
      observed
      && !p.controlLeaseActiveForZeroing
      && observed.controlOwner !== 'robot-remote'
      && observed.controlOwner !== 'robot-remote-avoid',
    );
    const motorDisabledOk = observed?.motorState === 'disabled';
    const zeroActionDisabled = !observed || !p.zeroReady || !p.onSetZero;
    const zeroingSteps = [
      { step: '1', title: '平稳放地并坐下', body: '平放水平地面，切至坐下贴地并保持静止' },
      { step: '2', title: '摆正四腿零点姿态', body: '四腿轻靠机械零点限位，周围无人员障碍' },
      { step: '3', title: '确认就绪后执行', body: '下方四项全部就绪后点击开始标零' },
    ] as const;
    const checks = [
      { id: 'conn', label: '机器狗连接', ok: connectedOk, statusText: connectedOk ? '已连接' : '未连接' },
      { id: 'posture', label: '坐下贴地', ok: groundedOk, statusText: groundedOk ? '已就绪' : '需先坐下' },
      { id: 'lease', label: '保持静止', ok: controlFreeOk, statusText: controlFreeOk ? '已静止' : '请先停止' },
      { id: 'motor', label: '电机失能', ok: motorDisabledOk, statusText: motorDisabledOk ? '已失能' : '需先失能' },
    ] as const;
    content = (
      <View style={st.paneStack} testID="control-settings-subview-zeroing">
        {group('操作步骤', (
          <View style={[st.zeroGuideLayout, narrow && st.zeroGuideLayoutStacked]}>
            <View style={[st.zeroDiagramCard, narrow && st.zeroDiagramCardStacked]} testID="control-zeroing-sit-diagram">
              <Image
                accessibilityLabel="机器狗坐下标零姿态示意线图"
                resizeMode="contain"
                source={ZERO_SIT_LINE_ASSET}
                style={st.zeroDiagramImg}
                tintColor="#DCE4EE"
              />
              <Text numberOfLines={1} style={st.zeroDiagramCaption}>标零坐姿 · 四腿折叠贴地</Text>
            </View>
            <View style={st.zeroStepList}>
              {zeroingSteps.map(item => (
                <View key={item.step} style={st.zeroStepRow}>
                  <View style={[st.zeroStepBadge, { backgroundColor: accent.pillBg, borderColor: accent.pillBorder }]}>
                    <Text style={[st.zeroStepNum, { color: accent.pillInk }]}>{item.step}</Text>
                  </View>
                  <View style={st.zeroStepCopy}>
                    <Text style={[text, { fontWeight: '600' }]}>{item.title}</Text>
                    <Text style={small}>{item.body}</Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        ))}

        {group('前置条件', (
          <View style={st.zeroCheckList}>
            <View style={st.zeroCheckGrid}>
              {checks.map(item => (
                <View key={item.id} style={st.zeroCheckTile}>
                  <View style={st.zeroCheckLeft}>
                    <Ionicons
                      color={item.ok ? c.green : '#F59E0B'}
                      name={item.ok ? 'checkmark-circle' : 'alert-circle-outline'}
                      size={14}
                    />
                    <Text numberOfLines={1} style={[small, { color: c.ink, fontWeight: '500', flexShrink: 1 }]}>{item.label}</Text>
                  </View>
                  <View style={st.zeroCheckBottom}>
                    <Text numberOfLines={1} style={[small, { color: item.ok ? c.green : '#F59E0B', fontWeight: '600' }]}>
                      {item.statusText}
                    </Text>
                    {item.id === 'posture' && !item.ok && p.sitReadyForZeroing && p.onSitForZeroing ? (
                      <Pressable
                        accessibilityLabel="执行坐下准备标零"
                        accessibilityRole="button"
                        onPress={p.onSitForZeroing}
                        style={({ pressed }) => [st.zeroMiniBtn, pressed && st.pressed]}
                        testID="control-zeroing-quick-sit"
                      >
                        <Text numberOfLines={1} style={st.zeroMiniBtnText}>坐下</Text>
                      </Pressable>
                    ) : null}
                    {item.id === 'lease' && !item.ok && p.controlLeaseActiveForZeroing && p.onReleaseControlForZeroing ? (
                      <Pressable
                        accessibilityLabel="停止移动"
                        accessibilityRole="button"
                        onPress={p.onReleaseControlForZeroing}
                        style={({ pressed }) => [st.zeroMiniBtn, pressed && st.pressed]}
                        testID="control-zeroing-quick-release"
                      >
                        <Text numberOfLines={1} style={st.zeroMiniBtnText}>停止</Text>
                      </Pressable>
                    ) : null}
                    {item.id === 'motor' && !item.ok && p.disableMotorReadyForZeroing && p.onDisableMotorForZeroing ? (
                      <Pressable
                        accessibilityLabel="失能电机准备标零"
                        accessibilityRole="button"
                        onPress={p.onDisableMotorForZeroing}
                        style={({ pressed }) => [st.zeroMiniBtn, pressed && st.pressed]}
                        testID="control-zeroing-quick-disable-motor"
                      >
                        <Text numberOfLines={1} style={st.zeroMiniBtnText}>失能</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
            <View style={st.zeroActionFooter}>
              <Pressable
                accessibilityLabel="开始电机标零"
                accessibilityRole="button"
                accessibilityState={{ disabled: zeroActionDisabled }}
                disabled={zeroActionDisabled}
                onPress={p.onSetZero}
                style={({ pressed }) => [
                  st.zeroSubmitBtn,
                  zeroActionDisabled ? st.zeroSubmitBtnDisabled : st.zeroSubmitBtnReady,
                  pressed && !zeroActionDisabled && st.pressed,
                ]}
                testID="control-zeroing-guide-submit"
              >
                <Ionicons
                  color={zeroActionDisabled ? 'rgba(255, 255, 255, 0.45)' : '#FFFFFF'}
                  name="locate-outline"
                  size={15}
                />
                <Text
                  numberOfLines={1}
                  style={[st.zeroSubmitText, zeroActionDisabled ? st.zeroSubmitTextDisabled : st.zeroSubmitTextReady]}
                >
                  {observed && p.zeroReady ? '开始电机标零' : (p.zeroHint ?? '请先满足上方条件')}
                </Text>
              </Pressable>
            </View>
          </View>
        ))}
      </View>
    );
  } else if (activeSubview !== 'tabs' && p.subviewContent) {
    content = p.subviewContent;
  } else {
    switch (activeTab) {
      case '操控': {
        const showSpeedMode = Boolean(p.onSelectSpeedMode && (p.speedMode === 'normal' || p.speedMode === 'high'));
        content = (
          <View style={st.paneStack} testID="control-settings-page-操控">
            {group('摇杆设置', <>
              {p.onSelectInputSource
                ? row(
                    '输入源',
                    inlineSeg(
                      [
                        { value: 'touch', label: '触屏摇杆', testID: 'control-setting-source-touch', accessibilityLabel: '使用屏幕虚拟摇杆' },
                        {
                          value: 'physical',
                          label: p.physicalInputReady ? 'G20 手柄' : 'G20 校准',
                          disabled: !p.physicalInputReady && !p.onInput,
                          testID: 'control-setting-source-physical',
                          accessibilityLabel: p.physicalInputReady ? '使用 G20 实体摇杆' : '前往 G20 手柄校准',
                        },
                      ],
                      p.inputSource,
                      next => {
                        if (next === 'physical' && !p.physicalInputReady) {
                          p.onInput?.();
                          return;
                        }
                        p.onSelectInputSource?.(next);
                      },
                    ),
                    !p.physicalInputReady ? (p.physicalInputStatusLabel ?? (p.onInput ? '需先校准通道' : '未检测到手柄')) : '已校准可切换',
                  )
                : null}
              {p.onToggleVirtualDiscControls
                ? row('圆盘控制', toggle('control-setting-virtual-discs', Boolean(p.showVirtualDiscControls), p.onToggleVirtualDiscControls), '速度与转向')
                : null}
              {typeof activeSensitivity === 'number' && p.onChangeSensitivity
                ? stepperControl({
                    id: 'control-setting-sensitivity',
                    title: '摇杆灵敏度',
                    value: activeSensitivity,
                    min: 50,
                    max: 150,
                    step: 10,
                    presets: [70, 100, 130],
                    onChange: p.onChangeSensitivity,
                  })
                : row('摇杆灵敏度', value(typeof activeSensitivity === 'number' ? `${activeSensitivity}%` : '未读取'))}
              {p.onToggleMirroredSticks
                ? row('镜像控制', toggle('control-setting-mirror', p.mirroredSticks ?? snapshot.mirrored, p.onToggleMirroredSticks), '左右摇杆互换')
                : null}
              {p.forwardDirection && p.onToggleForwardDirection
                ? row(
                    '操控正方向',
                    inlineSeg(
                      [
                        { value: 'front', label: '前向', testID: 'control-setting-direction-front', accessibilityLabel: '前向操控' },
                        { value: 'rear', label: '后向', testID: 'control-setting-direction-rear', accessibilityLabel: '后向操控' },
                      ],
                      p.forwardDirection,
                      () => p.onToggleForwardDirection?.(),
                    ),
                  )
                : null}
            </>)}

            {group('速度与响应', <>
              {showSpeedMode
                ? row(
                    '速度档位',
                    inlineSeg(
                      [
                        { value: 'normal', label: `标准 ${fmtSpeed(normalSpeedMax)}`, disabled: !observed, testID: 'control-setting-speed-mode-normal', accessibilityLabel: `标准档位 ${fmtSpeed(normalSpeedMax)} m/s` },
                        { value: 'high', label: `高速 ${fmtSpeed(highSpeedMax)}`, disabled: !observed, testID: 'control-setting-speed-mode-high', accessibilityLabel: `高速档位 ${fmtSpeed(highSpeedMax)} m/s` },
                      ],
                      p.speedMode === 'high' ? 'high' : 'normal',
                      next => p.onSelectSpeedMode?.(next),
                    ),
                  )
                : null}
              {speedLimitControl}
            </>)}

            {group('布局与外观', <>
              {layoutLink()}
              {inputLink()}
              {p.onChangeAccentTone
                ? row(
                    '点缀色',
                    inlineSeg(
                      [
                        { value: 'graphite', label: '石墨白', testID: 'control-setting-accent-graphite' },
                        { value: 'fsdBlue', label: '电光蓝', testID: 'control-setting-accent-blue' },
                      ],
                      p.accentTone ?? 'graphite',
                      next => p.onChangeAccentTone?.(next),
                    ),
                  )
                : null}
              {p.webStageMode && p.onToggleWebStageMode
                ? row(
                    '视口比例',
                    inlineSeg(
                      [
                        { value: 'g20-16-9', label: '16:9 掌机', testID: 'control-setting-viewport-g20' },
                        { value: 'fill', label: '铺满窗口', testID: 'control-setting-viewport-fill' },
                      ],
                      p.webStageMode,
                      () => p.onToggleWebStageMode?.(),
                    ),
                  )
                : null}
              {p.onToggleAlerts ? row('状态告警提示', toggle('control-setting-alerts', Boolean(p.alertsEnabled), p.onToggleAlerts)) : null}
              {postureLink()}
              {p.onActions ? link('control-open-action-deck', '动作库', p.onActions, p.gestures?.length ? `${p.gestures.length} 项` : undefined) : null}
              {modeLink()}
              {p.onOpenZeroingGuide ? link('control-open-zeroing-shortcut', '电机标零与教程', p.onOpenZeroingGuide, p.zeroReady ? '可标零' : '查看步骤') : null}
            </>)}
          </View>
        );
        break;
      }

      case '图传与音频': {
        content = (
          <View style={st.paneStack} testID="control-settings-page-图传与音频">
            {group('待机场景', (
              <View style={st.sceneGrid} testID="control-settings-standby-scene-picker">
                {STANDBY_SCENES.map(scene => {
                  const selected = activeScene === scene.id;
                  return (
                    <Pressable
                      key={scene.id}
                      accessibilityLabel={`待机场景 ${scene.label}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => p.onSelectStandbyScene?.(scene.id)}
                      style={({ pressed }) => [
                        st.sceneCard,
                        selected && { borderColor: accent.solidBg, backgroundColor: '#2C2C2C' },
                        pressed && st.pressed,
                      ]}
                      testID={`control-setting-scene-${scene.id}`}
                    >
                      <View style={st.sceneThumbWrap}>
                        <Image resizeMode="cover" source={scene.source} style={st.sceneThumb} />
                      </View>
                      <View style={st.sceneLabelRow}>
                        <Text numberOfLines={1} style={[st.sceneLabelText, selected && { color: c.ink, fontWeight: '600' }]}>
                          {scene.label}
                        </Text>
                        {selected ? <View style={[st.sceneActiveDot, { backgroundColor: accent.solidBg }]} /> : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ))}

            {group('图传与录制', <>
              {p.primaryCamera && p.onSwapCamera
                ? row(
                    '主视角相机',
                    <Pressable
                      accessibilityLabel={`切换主画面视角，当前${p.primaryCamera === 'front' ? '前视角' : '后视角'}`}
                      accessibilityRole="button"
                      onPress={p.onSwapCamera}
                      style={({ pressed }) => [st.inlineActionBtn, pressed && st.pressed]}
                      testID="control-setting-camera-swap"
                    >
                      <Ionicons color={accent.ink} name="camera-reverse-outline" size={14} />
                      <Text numberOfLines={1} style={st.inlineActionText}>
                        {p.primaryCamera === 'front' ? '前广角' : '后广角'}
                      </Text>
                    </Pressable>,
                  )
                : null}
              {p.onToggleDualCamera ? row('双摄画中画', toggle('control-setting-dual-camera', Boolean(p.dualCameraEnabled), p.onToggleDualCamera)) : null}
              {overlayRow()}
              {p.onToggleAutoRecord
                ? row('自动录像', toggle('control-setting-recording', Boolean(p.autoRecord), p.onToggleAutoRecord), '连通自动录屏')
                : null}
              {row('当前图传', value(p.videoLabel))}
              {row('录制状态', value(p.mediaStatusLabel ?? '就绪', Boolean(p.recordingActive)))}
              {p.mediaStorageLabel ? row('保存位置', value(p.mediaStorageLabel)) : null}
              {p.mediaLastSavedLabel ? row('最近保存', value(p.mediaLastSavedLabel)) : null}
              {p.onCapturePhoto || p.onToggleRecord
                ? row(
                    '采集操作',
                    <View style={st.inlineBtnGroup}>
                      {p.onCapturePhoto ? (
                        <Pressable
                          accessibilityLabel="抓拍当前视角"
                          accessibilityRole="button"
                          onPress={p.onCapturePhoto}
                          style={({ pressed }) => [st.inlineActionBtn, pressed && st.pressed]}
                          testID="control-setting-capture-photo"
                        >
                          <Ionicons color={accent.ink} name="camera-outline" size={14} />
                          <Text numberOfLines={1} style={st.inlineActionText}>抓拍</Text>
                        </Pressable>
                      ) : null}
                      {p.onToggleRecord ? (
                        <Pressable
                          accessibilityLabel={p.recordingActive ? '结束当前录屏' : '开始录制当前视频'}
                          accessibilityRole="button"
                          accessibilityState={{ selected: Boolean(p.recordingActive) }}
                          onPress={p.onToggleRecord}
                          style={({ pressed }) => [
                            st.inlineActionBtn,
                            p.recordingActive && { backgroundColor: accent.solidBg, borderColor: accent.pillBorder },
                            pressed && st.pressed,
                          ]}
                          testID="control-setting-record-toggle"
                        >
                          <Ionicons color={p.recordingActive ? accent.solidInk : accent.ink} name={p.recordingActive ? 'stop-circle-outline' : 'videocam-outline'} size={14} />
                          <Text numberOfLines={1} style={[st.inlineActionText, p.recordingActive && { color: accent.solidInk, fontWeight: '600' }]}>
                            {p.recordingActive ? `停止 ${p.recordingDurationLabel ?? '00:00'}` : '开始录屏'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>,
                  )
                : null}
              {snapshot.storageUsedGb !== undefined && snapshot.storageTotalGb ? (
                <View style={st.storageRow}>
                  <View style={st.stepperHeader}>
                    <Text style={small}>本机存储</Text>
                    <Text style={[small, { fontVariant: ['tabular-nums'] }]}>{`${snapshot.storageUsedGb} / ${snapshot.storageTotalGb} GB`}</Text>
                  </View>
                  <View accessibilityLabel="存储使用比例" style={st.storageTrack}>
                    <View style={{ width: `${Math.max(2, Math.min(100, (snapshot.storageUsedGb / snapshot.storageTotalGb) * 100))}%`, height: '100%', backgroundColor: accent.switchTrack }} />
                  </View>
                </View>
              ) : null}
            </>)}

            {(() => {
              const hasDogVolume = typeof p.dogVolumePercent === 'number' && Boolean(p.onChangeDogVolume);
              const hasDogQuiet = Boolean(p.onToggleDogQuietMode);
              const hasDogSoundCfg = Boolean(p.dogSoundConfig && p.onUpdateDogSoundConfig);
              if (!hasDogVolume && !hasDogQuiet && !hasDogSoundCfg) return null;
              const activePreset = hasDogSoundCfg ? resolveDogSoundPresetId(p.dogSoundConfig) : null;
              const presetLabelMap = { quiet: '安静', standard: '标准', full: '完整', custom: '自定义' } as const;
              const trailingStatus = activePreset
                ? (p.dogQuietMode ? `${presetLabelMap[activePreset]} · 轻声` : presetLabelMap[activePreset])
                : (p.dogQuietMode ? '轻声' : null);
              const obstacleDisabled = !p.dogSoundConfig || p.dogSoundConfig.motionNavMode === 'off' || Boolean(p.dogSoundConfigBusy);
              const thinkingDisabled = !p.dogSoundConfig || !p.dogSoundConfig.voiceCues || Boolean(p.dogSoundConfigBusy);
              return group(
                '机器狗音效',
                <View style={st.dogSoundCardBody}>
                  {hasDogSoundCfg || hasDogQuiet ? (
                    <View style={[st.soundTopRow, narrow && st.soundTopRowStacked]}>
                      {hasDogSoundCfg ? (
                        <View style={st.soundPresetTrack} testID="control-setting-dog-sound-presets">
                          {DOG_SOUND_PRESETS.map(preset => {
                            const selected = activePreset === preset.id;
                            const disabled = Boolean(p.dogSoundConfigBusy);
                            return (
                              <Pressable
                                key={preset.id}
                                accessibilityLabel={`音效方案 ${preset.label}`}
                                accessibilityRole="button"
                                accessibilityState={{ disabled, selected }}
                                disabled={disabled}
                                onPress={() => {
                                  if (!disabled) p.onUpdateDogSoundConfig?.(preset.config);
                                }}
                                style={({ pressed }) => [
                                  st.soundPresetBtn,
                                  selected && { backgroundColor: accent.pillBg, borderColor: accent.pillBorder },
                                  disabled && st.disabled,
                                  pressed && !disabled && st.pressed,
                                ]}
                                testID={`control-setting-dog-preset-${preset.id}`}
                              >
                                <Text numberOfLines={1} style={[st.soundPresetText, selected && { color: accent.pillInk, fontWeight: '600' }]}>
                                  {preset.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      ) : null}
                      {hasDogQuiet ? (
                        <View style={[st.soundQuietTile, !hasDogSoundCfg && st.soundQuietTileFull]}>
                          <Text numberOfLines={1} style={st.soundTileLabel}>轻声模式</Text>
                          {toggle('control-setting-quiet-mode', Boolean(p.dogQuietMode), p.onToggleDogQuietMode, undefined, true)}
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {hasDogVolume
                    ? stepperControl({
                        id: 'control-setting-dog-volume',
                        title: '机器狗音量',
                        value: p.dogVolumePercent!,
                        min: 0,
                        max: 100,
                        step: 10,
                        presets: [0, 25, 65, 90],
                        presetLabels: { 0: '静音', 25: '轻声', 65: '标准', 90: '大声' },
                        compact: true,
                        inlinePresets: true,
                        noBorder: true,
                        onChange: p.onChangeDogVolume!,
                      })
                    : null}

                  {hasDogSoundCfg ? (
                    <>
                      <View style={[st.soundNavRow, narrow && st.soundNavRowStacked]}>
                        <Text numberOfLines={1} style={st.soundTileLabel}>运动与导航音</Text>
                        <View style={[st.soundNavSegTrack, narrow && st.soundNavSegTrackFull]}>
                          {(
                            [
                              { value: 'off', label: '关', testID: 'control-setting-dog-motion-nav-off', accessibilityLabel: '运动与导航音 关' },
                              { value: 'tone', label: '提示音', testID: 'control-setting-dog-motion-nav-tone', accessibilityLabel: '运动与导航音 提示音' },
                              { value: 'voice', label: '语音', testID: 'control-setting-dog-motion-nav-voice', accessibilityLabel: '运动与导航音 语音' },
                            ] as const
                          ).map(opt => {
                            const selected = p.dogSoundConfig!.motionNavMode === opt.value;
                            const disabled = Boolean(p.dogSoundConfigBusy);
                            return (
                              <Pressable
                                key={opt.value}
                                accessibilityLabel={opt.accessibilityLabel}
                                accessibilityRole="button"
                                accessibilityState={{ disabled, selected }}
                                disabled={disabled}
                                onPress={() => {
                                  if (!disabled && !selected) p.onUpdateDogSoundConfig?.({ motionNavMode: opt.value });
                                }}
                                style={({ pressed }) => [
                                  st.soundNavSegBtn,
                                  selected && { backgroundColor: accent.pillBg, borderColor: accent.pillBorder },
                                  disabled && st.disabled,
                                  pressed && !disabled && st.pressed,
                                ]}
                                testID={opt.testID}
                              >
                                <Text numberOfLines={1} style={[st.soundNavSegText, selected && { color: accent.pillInk, fontWeight: '600' }]}>
                                  {opt.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>

                      <View style={st.soundToggleGrid}>
                        <View style={[st.soundToggleTile, ultraNarrow && st.soundToggleTileFull]}>
                          <Text numberOfLines={1} style={st.soundTileLabel}>交互提示音</Text>
                          {toggle(
                            'control-setting-dog-voice-cues',
                            p.dogSoundConfig!.voiceCues,
                            p.dogSoundConfigBusy
                              ? undefined
                              : () => p.onUpdateDogSoundConfig?.({ voiceCues: !p.dogSoundConfig!.voiceCues }),
                            undefined,
                            true,
                          )}
                        </View>
                        <View style={[st.soundToggleTile, ultraNarrow && st.soundToggleTileFull]}>
                          <Text numberOfLines={1} style={st.soundTileLabel}>安全告警音</Text>
                          {toggle(
                            'control-setting-dog-safety-alerts',
                            p.dogSoundConfig!.safetyAlerts,
                            p.dogSoundConfigBusy
                              ? undefined
                              : () => p.onUpdateDogSoundConfig?.({ safetyAlerts: !p.dogSoundConfig!.safetyAlerts }),
                            undefined,
                            true,
                          )}
                        </View>
                        <View
                          style={[
                            st.soundToggleTile,
                            ultraNarrow && st.soundToggleTileFull,
                            obstacleDisabled && st.soundToggleTileMuted,
                          ]}
                        >
                          <Text numberOfLines={1} style={st.soundTileLabel}>避障提示音</Text>
                          {toggle(
                            'control-setting-dog-obstacle-chimes',
                            p.dogSoundConfig!.obstacleChimes,
                            obstacleDisabled
                              ? undefined
                              : () => p.onUpdateDogSoundConfig?.({ obstacleChimes: !p.dogSoundConfig!.obstacleChimes }),
                            undefined,
                            true,
                          )}
                        </View>
                        <View
                          style={[
                            st.soundToggleTile,
                            ultraNarrow && st.soundToggleTileFull,
                            thinkingDisabled && st.soundToggleTileMuted,
                          ]}
                        >
                          <Text numberOfLines={1} style={st.soundTileLabel}>思考提示音</Text>
                          {toggle(
                            'control-setting-dog-thinking-cues',
                            p.dogSoundConfig!.thinkingCues,
                            thinkingDisabled
                              ? undefined
                              : () => p.onUpdateDogSoundConfig?.({ thinkingCues: !p.dogSoundConfig!.thinkingCues }),
                            undefined,
                            true,
                          )}
                        </View>
                      </View>

                      {p.onPreviewDogEarcon ? (
                        <View style={[st.earconSection, !narrow && st.earconSectionInline]}>
                          <Text style={st.earconSectionLabel}>试听</Text>
                          <View style={[st.earconGrid, !narrow && st.earconGridSingleRow]}>
                            {DOG_EARCON_PREVIEWS.map(item => {
                              const active = p.activeDogEarconId === item.id;
                              return (
                                <Pressable
                                  key={item.id}
                                  accessibilityLabel={`试听${item.label}提示音`}
                                  accessibilityRole="button"
                                  accessibilityState={{ selected: active }}
                                  onPress={() => p.onPreviewDogEarcon?.(item.id)}
                                  style={({ pressed }) => [
                                    st.earconBtn,
                                    !narrow && st.earconBtnInline,
                                    active && { backgroundColor: accent.pillBg, borderColor: accent.pillBorder },
                                    pressed && st.pressed,
                                  ]}
                                  testID={`control-setting-dog-earcon-${item.id}`}
                                >
                                  <Ionicons
                                    color={active ? accent.pillInk : accent.ink}
                                    name="volume-medium-outline"
                                    size={12}
                                  />
                                  <Text numberOfLines={1} style={[st.earconBtnText, active && { color: accent.pillInk, fontWeight: '600' }]}>
                                    {item.label}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        </View>
                      ) : null}
                    </>
                  ) : null}
                </View>,
                'control-setting-dog-sound-card',
                trailingStatus,
              );
            })()}

            {group('本机音频与对话', <>
              {typeof activeVolume === 'number' && p.onChangeSoundVolume
                ? stepperControl({
                    id: 'control-setting-volume',
                    title: '提示音音量',
                    value: activeVolume,
                    min: 0,
                    max: 100,
                    step: 10,
                    presets: [0, 50, 80, 100],
                    presetLabels: { 0: '静音', 50: '50%', 80: '80%', 100: '100%' },
                    noBorder: !p.onToggleVoiceBroadcast && !p.onTestAudioCue && !p.onOpenVoiceChat,
                    onChange: p.onChangeSoundVolume,
                  })
                : row(
                    '提示音音量',
                    value(typeof activeVolume === 'number' ? `${activeVolume}%` : '未读取'),
                    undefined,
                    !p.onToggleVoiceBroadcast && !p.onTestAudioCue && !p.onOpenVoiceChat,
                  )}
              {p.onToggleVoiceBroadcast
                ? row(
                    '状态语音播报',
                    toggle('control-setting-voice', Boolean(p.voiceBroadcastEnabled), p.onToggleVoiceBroadcast),
                    undefined,
                    !p.onTestAudioCue && !p.onOpenVoiceChat,
                  )
                : null}
              {p.onTestAudioCue
                ? row(
                    '声音测试',
                    <Pressable
                      accessibilityLabel="播放提示音测试"
                      accessibilityRole="button"
                      onPress={p.onTestAudioCue}
                      style={({ pressed }) => [st.inlineActionBtn, pressed && st.pressed]}
                      testID="control-setting-test-audio"
                    >
                      <Ionicons color={accent.ink} name="musical-notes-outline" size={14} />
                      <Text numberOfLines={1} style={st.inlineActionText}>试听</Text>
                    </Pressable>,
                    undefined,
                    !p.onOpenVoiceChat,
                  )
                : null}
              {p.onOpenVoiceChat
                ? row(
                    '机器狗对话',
                    <Pressable
                      accessibilityLabel="打开机器狗语音对话"
                      accessibilityRole="button"
                      onPress={p.onOpenVoiceChat}
                      style={({ pressed }) => [st.inlineActionBtn, { backgroundColor: accent.solidBg, borderColor: accent.pillBorder }, pressed && st.pressed]}
                      testID="control-setting-open-voice-chat"
                    >
                      <Ionicons color={accent.solidInk} name="chatbubble-ellipses-outline" size={14} />
                      <Text numberOfLines={1} style={[st.inlineActionText, { color: accent.solidInk, fontWeight: '600' }]}>打开对话</Text>
                    </Pressable>,
                    p.voiceChatStatusLabel,
                    true,
                  )
                : null}
            </>)}
          </View>
        );
        break;
      }

      case '连接与设备': {
        const ic = p.inlineConnection;
        const connectedSummary = ic?.connectedRobot
          ?? (p.connected
            ? {
                name: p.robotName && !/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(p.robotName.trim()) && p.robotName !== '机器狗 Wi-Fi'
                  ? p.robotName
                  : 'DOSO 机器狗',
                host: ic?.hostDraft || undefined,
              }
            : null);
        const provisionHost = p.connected
          ? (p.robotWifiHost ?? ic?.connectedRobot?.host ?? ic?.hostDraft ?? null)
          : null;
        content = (
          <View style={st.paneStack} testID="control-settings-page-连接与设备">
            {group(null, (
              <View style={ic ? st.radarSectionEmbedded : st.radarSection} testID="control-settings-hotspot-radar">
                {ic ? (
                  <WifiDiscoveryPanel
                    autoScan
                    connectedRobot={connectedSummary}
                    currentHost={ic.hostDraft}
                    currentPort={ic.portDraft}
                    disabled={Boolean(ic.busy)}
                    embedded
                    onApplyAddress={(host, port) => {
                      ic.onChangeHost(host);
                      ic.onChangePort(String(port));
                    }}
                    onDisconnect={ic.onDisconnect}
                    onQuickConnect={ic.onQuickConnect}
                    releaseRef={p.hotspotReleaseRef}
                    scanTrigger={p.hotspotScanPulse}
                    surfaceTone="dark"
                    testID="control-settings-wifi-discovery"
                    variant="settings"
                  />
                ) : (
                  <>
                    <View style={st.radarHeader}>
                      <FsdRadarPulse active color={isBlue ? c.blue : '#EAEAEA'} size={42}>
                        <Ionicons color={accent.ink} name="wifi" size={18} />
                      </FsdRadarPulse>
                      <View style={st.radarHeaderCopy}>
                        <Text numberOfLines={1} style={text}>附近机器狗</Text>
                        <Text numberOfLines={1} style={small}>
                          {p.connected ? `已连接 ${p.robotName}` : '自动发现附近设备'}
                        </Text>
                      </View>
                    </View>
                    <View style={{ paddingTop: 2 }}>{connectionLink()}</View>
                  </>
                )}
                {ic?.statusMessage ? (
                  <Text
                    numberOfLines={2}
                    style={[small, { color: '#F59E0B', paddingHorizontal: 2 }]}
                    testID="control-settings-inline-conn-status"
                  >
                    {ic.statusMessage}
                  </Text>
                ) : null}
              </View>
            ))}
            {provisionHost ? (
              <RobotWifiProvisionCard
                connected={p.connected}
                host={provisionHost}
                onHotspotPasswordChanged={p.onHotspotPasswordChanged}
                onHotspotRenamed={p.onHotspotRenamed}
                onNotice={p.onRobotWifiNotice}
                onRobotNetworkSwitched={(info) => {
                  if (info.mode === 'single') {
                    if (p.onRobotSingleNicSwitched) {
                      p.onRobotSingleNicSwitched({ ssid: info.ssid, ipAddress: info.ipAddress });
                    } else {
                      p.onRobotWifiNotice?.(`已切换 ${info.ssid}`);
                    }
                  }
                }}
                onSwitchToRobotIp={p.onSwitchRobotWifiIp}
                surfaceTone="dark"
                testID="control-settings-robot-wifi"
              />
            ) : null}
          </View>
        );
        break;
      }

      case '机器狗维护': {
        const joints = observed?.joints ?? [];
        const onlineCount = joints.filter(item => item.online === true).length;
        const livePolicies = observed ? (p.policies ?? []) : [];
        const liveGestures = p.gestures ?? [];
        const chip = (id: string, label: string, onPress: (() => void) | undefined, opts: { active?: boolean; disabled?: boolean; hint?: string; danger?: boolean } = {}) => (
          <Pressable
            key={id}
            testID={id}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={opts.disabled ? opts.hint : undefined}
            accessibilityState={{ disabled: Boolean(opts.disabled || !onPress), selected: Boolean(opts.active) }}
            disabled={Boolean(opts.disabled || !onPress)}
            onPress={onPress}
            style={({ pressed }) => [
              st.actionChip,
              opts.active && { backgroundColor: accent.pillBg, borderColor: accent.pillBorder },
              opts.danger && st.actionChipDanger,
              (opts.disabled || !onPress) && st.disabled,
              pressed && st.pressed,
            ]}
          >
            <Text numberOfLines={1} style={[st.actionChipText, opts.active && { color: accent.pillInk, fontWeight: '600' }]}>
              {label}
            </Text>
          </Pressable>
        );
        const blockedNote = (ready: boolean | undefined, hint?: string) =>
          !ready && observed && hint ? <Text numberOfLines={1} style={[small, { paddingTop: 2 }]}>{hint}</Text> : null;
        const motorHealth = (joint: (typeof joints)[number]) =>
          joint.fault === 'active' || (joint.errors?.length ?? 0) > 0
            ? '故障'
            : joint.online !== true
              ? '离线'
              : joint.statusCode === 2
                ? '运行'
                : joint.statusCode === 1
                  ? '待机'
                  : joint.statusCode === 0
                    ? '复位'
                    : '在线';

        const powerTempValue = [
          typeof batteryVoltage === 'number' && Number.isFinite(batteryVoltage) ? `${batteryVoltage.toFixed(1)}V` : null,
          maxTempC !== null ? `${maxTempC}°C` : null,
        ].filter(Boolean).join(' · ') || '未读取';
        const postureMotorValue = postureLabel === motorLabel ? postureLabel : `${postureLabel} · ${motorLabel}`;
        const faultText = observed?.faultStatus === 'clear'
          ? '正常'
          : observed?.faultStatus === 'active'
            ? (observed.faultSummary ?? '存在故障')
            : '未读取';
        const statusTiles = [
          { id: 'posture', label: '姿态 · 电机', val: postureMotorValue, tone: observed?.motorState === 'enabled' ? 'good' : 'muted' },
          { id: 'policy', label: '当前模式', val: policyLabel, tone: observed ? 'ink' : 'muted' },
          { id: 'power', label: '电池 · 温度', val: powerTempValue, tone: powerTempValue !== '未读取' ? 'ink' : 'muted' },
          { id: 'fault', label: '故障状态', val: faultText, tone: observed?.faultStatus === 'clear' ? 'good' : observed?.faultStatus === 'active' ? 'bad' : 'muted' },
        ] as const;

        content = (
          <View style={st.paneStack} testID="control-settings-page-机器狗维护">
            {group('电机标零', (
              <View style={[st.zeroHeroCompact, narrow && st.zeroHeroCompactStacked]} testID="control-settings-zeroing-card">
                <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                  <Text numberOfLines={1} style={[text, { fontWeight: '600' }]}>关节零点标定</Text>
                  <Text numberOfLines={1} style={small}>
                    {observed && p.zeroReady ? '条件已就绪，可执行标零' : (p.zeroHint ?? '请先坐下并失能电机')}
                  </Text>
                </View>
                <View style={st.zeroHeroInlineActions}>
                  {p.onOpenZeroingGuide ? (
                    <Pressable
                      accessibilityLabel="查看标零教程"
                      accessibilityRole="button"
                      onPress={p.onOpenZeroingGuide}
                      style={({ pressed }) => [st.inlineActionBtn, pressed && st.pressed]}
                      testID="control-settings-zeroing-guide"
                    >
                      <Ionicons color={accent.ink} name="book-outline" size={14} />
                      <Text numberOfLines={1} style={st.inlineActionText}>标零教程</Text>
                    </Pressable>
                  ) : null}
                  {chip('control-settings-set-zero', '立即标零', p.onSetZero, { disabled: !observed || !p.zeroReady, hint: p.zeroHint, danger: true })}
                </View>
              </View>
            ))}

            {group('机器人状态', <>
              <View style={st.statusMetricGrid} testID="control-settings-status-grid">
                {statusTiles.map(tile => (
                  <View key={tile.id} style={[st.statusMetricCell, narrow && st.statusMetricCellNarrow]}>
                    <Text numberOfLines={1} style={st.statusMetricLabel}>{tile.label}</Text>
                    <Text
                      numberOfLines={1}
                      style={[
                        st.statusMetricValue,
                        tile.tone === 'good' && { color: c.green },
                        tile.tone === 'bad' && { color: '#FCA5A5' },
                        tile.tone === 'muted' && { color: c.muted, fontWeight: '500' },
                      ]}
                    >
                      {tile.val}
                    </Text>
                  </View>
                ))}
              </View>
              {p.onOpenFirmwareUpdate || p.onStopNow ? (
                <View style={st.statusQuickBar}>
                  {p.onOpenFirmwareUpdate ? (
                    <Pressable
                      accessibilityLabel="固件更新"
                      accessibilityRole="button"
                      onPress={p.onOpenFirmwareUpdate}
                      style={({ pressed }) => [st.statusFirmwareLink, pressed && st.pressed]}
                      testID={'control-settings-firmware-update'}
                    >
                      <Text numberOfLines={1} style={[text, { fontWeight: '500' }]}>固件更新</Text>
                      <View style={st.statusFirmwareRight}>
                        {(p.firmwareUpdateBadge ?? p.inlineConnection?.firmwareVersion ?? snapshot.firmware) ? (
                          <Text numberOfLines={1} style={small}>
                            {p.firmwareUpdateBadge ?? p.inlineConnection?.firmwareVersion ?? snapshot.firmware}
                          </Text>
                        ) : null}
                        <Ionicons color={c.muted} name="chevron-forward" size={14} />
                      </View>
                    </Pressable>
                  ) : null}
                  {p.onStopNow ? (
                    <Pressable
                      accessibilityLabel="立即执行软急停"
                      accessibilityRole="button"
                      disabled={Boolean(p.stopDisabled)}
                      onPress={p.onStopNow}
                      style={[st.inlineActionBtn, st.stopNowBtn, p.stopDisabled && st.disabled]}
                      testID="control-setting-stop-now"
                    >
                      <Ionicons color="#FFFFFF" name="hand-left-outline" size={14} />
                      <Text numberOfLines={1} style={[st.inlineActionText, { color: '#FFFFFF', fontWeight: '600' }]}>立即急停</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </>)}

            {group(`四腿电机矩阵 ${joints.length ? `${onlineCount}/${joints.length}` : ''}`.trim(), <>
              <View style={st.matrixWrap} testID="control-settings-motor-list">
                <View style={st.matrixColHead}>
                  <View style={st.matrixLegCol} />
                  {MAINT_MATRIX_COLS.map(col => (
                    <Text key={col} numberOfLines={1} style={st.matrixColLabel}>{col}</Text>
                  ))}
                </View>
                <View style={st.matrixRows}>
                  {MAINT_MATRIX_LEGS.map(leg => (
                    <View key={leg.id} style={st.matrixRow}>
                      <View style={st.matrixLegCol}>
                        <Text numberOfLines={1} style={st.matrixLegLabel}>{leg.shortLabel}</Text>
                      </View>
                      {leg.joints.map(([id, fullLabel]) => {
                        const joint = joints.find(item => item.id === id);
                        const health = joint ? motorHealth(joint) : '未同步';
                        const hasFault = Boolean(joint && (joint.fault === 'active' || (joint.errors?.length ?? 0) > 0));
                        const isOffline = Boolean(joint && joint.online === false);
                        const isOnline = Boolean(joint && joint.online === true);
                        const tempNum = isOnline && typeof joint?.temperatureC === 'number' && Number.isFinite(joint.temperatureC)
                          ? Math.round(joint.temperatureC)
                          : null;
                        const dotColor = hasFault
                          ? '#EF4444'
                          : isOffline
                            ? '#666666'
                            : tempNum !== null && tempNum >= 75
                              ? '#EF4444'
                              : tempNum !== null && tempNum >= 65
                                ? '#F59E0B'
                                : isOnline
                                  ? '#34D399'
                                  : 'rgba(255, 255, 255, 0.22)';
                        const cellText = !joint
                          ? '--'
                          : hasFault
                            ? '故障'
                            : isOffline
                              ? '离线'
                              : tempNum !== null
                                ? `${tempNum}°C`
                                : health;
                        return (
                          <Pressable
                            key={id}
                            accessibilityLabel={`${leg.label}${fullLabel} ${health}`}
                            accessibilityRole="button"
                            disabled={!p.onDiagnostics}
                            onPress={p.onDiagnostics}
                            style={({ pressed }) => [
                              st.matrixCell,
                              isOffline && st.matrixCellOffline,
                              hasFault && st.matrixCellBad,
                              pressed && p.onDiagnostics && st.pressed,
                            ]}
                            testID={`control-settings-motor-${id}`}
                          >
                            <View style={[st.matrixDot, { backgroundColor: dotColor }]} />
                            <Text
                              numberOfLines={1}
                              style={[
                                st.matrixCellText,
                                isOnline && !hasFault && { color: c.ink },
                                hasFault && { color: '#FCA5A5', fontWeight: '600' },
                              ]}
                            >
                              {cellText}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ))}
                </View>
              </View>
              {link('control-open-diagnostics', '电机诊断', p.onDiagnostics)}
              {p.onOpenHudJointParams ? link('control-settings-open-joint-params', '关节参数浮窗', p.onOpenHudJointParams) : null}
              {p.onOpenHudJointTemp ? link('control-settings-open-joint-temp', '关节温度浮窗', p.onOpenHudJointTemp) : null}
            </>)}

            {group('故障与运动模式', <>
              <View style={st.chipWrap}>
                {chip(
                  'control-settings-clear-fault',
                  p.clearFaultConfirming ? '确认清除' : '清除故障',
                  p.onClearMotorFault,
                  { disabled: !observed || !p.clearFaultReady, danger: Boolean(p.clearFaultConfirming) },
                )}
              </View>
              <View style={st.chipWrap} testID="control-settings-mode-list">
                {livePolicies.length > 0 ? (
                  <>
                    {livePolicies.map(option =>
                      chip(
                        `control-settings-mode-${option.id}`,
                        option.label,
                        p.onSelectPolicy ? () => p.onSelectPolicy?.(option.id) : undefined,
                        { active: option.selected, disabled: option.disabled || option.selected, hint: option.hint },
                      ),
                    )}
                    {p.onOpenHudBodyHeight
                      ? chip('control-settings-mode-height', '升降', p.onOpenHudBodyHeight, { active: Boolean(p.bodyHeightActive) })
                      : null}
                  </>
                ) : (
                  <Text style={small}>未读取</Text>
                )}
              </View>
              {livePolicies.length > 0
                ? blockedNote(!livePolicies.every(option => option.disabled && !option.selected), livePolicies.find(option => option.hint)?.hint)
                : null}
            </>)}

            {liveGestures.length > 0
              ? group(`动作库 ${liveGestures.length}`, GestureDeckPanel({
                  gestures: liveGestures,
                  category: p.gestureCategory ?? 'all',
                  onSelectCategory: next => p.onGestureCategoryChange?.(next),
                  selectedGestureName: p.selectedGestureName ?? null,
                  onSelectGesture: name => p.onSelectGesture?.(name),
                  showGifPreview: p.gestureGifPreview ?? true,
                  onToggleGifPreview: () => p.onToggleGestureGifPreview?.(),
                  gestureDisabled: !observed || !p.gestureReady,
                  gestureHint: p.gestureHint ?? (!observed ? '未连接' : undefined),
                  onPlayGesture: p.onPlayGesture,
                  variant: 'settings',
                  accentTone: p.accentTone,
                }))
              : null}
          </View>
        );
        break;
      }

      case '关于与隐私': {
        content = (
          <View style={st.paneStack} testID="control-settings-page-关于与隐私">
            {group('应用与版本', <>
              <View style={st.brandHeader}>
                <DosoWordmark width={116} color={c.ink} />
                <Text style={small}>四足机器人操控终端</Text>
              </View>
              {row('应用版本', value(p.appVersionLabel ?? snapshot.appVersion ?? '0.0.1'))}
              {p.onCheckAppUpdate
                ? row(
                    '版本更新',
                    <View style={st.inlineBtnGroup}>
                      <Pressable
                        accessibilityLabel="检查应用更新"
                        accessibilityRole="button"
                        disabled={Boolean(p.appUpdateBusy || p.appDownloadBusy)}
                        onPress={p.onCheckAppUpdate}
                        style={({ pressed }) => [st.inlineActionBtn, (p.appUpdateBusy || p.appDownloadBusy) && st.disabled, pressed && st.pressed]}
                        testID="control-setting-check-update"
                      >
                        <Ionicons color={accent.ink} name="cloud-download-outline" size={14} />
                        <Text numberOfLines={1} style={st.inlineActionText}>
                          {p.appUpdateBusy ? '检查中…' : '检查更新'}
                        </Text>
                      </Pressable>
                      {p.onDownloadAppUpdate && p.appUpdateActionLabel ? (
                        <Pressable
                          accessibilityLabel="下载应用更新"
                          accessibilityRole="button"
                          disabled={Boolean(p.appDownloadBusy)}
                          onPress={p.onDownloadAppUpdate}
                          style={({ pressed }) => [
                            st.inlineActionBtn,
                            { backgroundColor: accent.solidBg, borderColor: accent.pillBorder },
                            p.appDownloadBusy && st.disabled,
                            pressed && st.pressed,
                          ]}
                          testID="control-setting-download-update"
                        >
                          <Ionicons color={accent.solidInk} name="download-outline" size={14} />
                          <Text numberOfLines={1} style={[st.inlineActionText, { color: accent.solidInk, fontWeight: '600' }]}>
                            {p.appDownloadBusy ? '下载中…' : p.appUpdateActionLabel}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>,
                    p.appUpdateStatusLabel ?? undefined,
                  )
                : null}
              {p.onOpenFirmwareUpdate
                ? link(
                    'control-about-firmware-update',
                    '机器人固件',
                    p.onOpenFirmwareUpdate,
                    p.firmwareUpdateBadge ?? p.inlineConnection?.firmwareVersion ?? snapshot.firmware ?? '固件更新',
                  )
                : row('机器人版本', value(p.inlineConnection?.firmwareVersion ?? snapshot.firmware ?? '未读取'))}
              {p.inlineConnection?.lastSyncLabel ? row('最近同步', value(p.inlineConnection.lastSyncLabel)) : null}
            </>)}

            {p.onOpenPrivacySubview ? group('隐私', <>
              {link('control-about-open-privacy', '数据与隐私说明', p.onOpenPrivacySubview)}
            </>) : null}
          </View>
        );
        break;
      }
    }
  }

  const stopTouchBubble = (event: GestureResponderEvent) => {
    event?.stopPropagation?.();
  };

  return (
    <FsdSheetMotion
      onTouchStart={stopTouchBubble}
      onTouchMove={stopTouchBubble}
      onTouchEnd={stopTouchBubble}
      onTouchCancel={stopTouchBubble}
      pointerEvents="box-none"
      testID="control-settings-menu"
      style={[st.root, { left: horizontalMargin, right: horizontalMargin, top: topOffset, bottom: bottomOffset }]}
    >
      <View style={[st.consoleShell, { maxWidth: shellMaxWidth, borderRadius: short ? 16 : 20 }]}>
        {/* Left Charcoal Sidebar Rail */}
        <View style={[st.sidebar, { width: sidebarWidth }, short && st.sidebarShort, ultraNarrow && st.sidebarNarrow]}>
          <View style={st.sidebarBrand}>
            <Text accessibilityRole="header" numberOfLines={1} style={st.sidebarTitle}>设置</Text>
            <View style={st.sidebarStatusRow}>
              <View style={[st.statusDot, p.connected && st.statusDotLive]} />
              <Text numberOfLines={1} style={st.sidebarStatusText}>
                {p.connected ? '已连接' : '未连接'}
              </Text>
            </View>
          </View>

          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            style={st.sidebarScroll}
            contentContainerStyle={st.sidebarNav}
          >
            {FSD_CATEGORIES.map(([label, glyph]) => {
              const selected = activeTab === label && activeSubview === 'tabs';
              return (
                <Pressable
                  key={label}
                  accessibilityRole="tab"
                  accessibilityLabel={label}
                  aria-selected={selected}
                  accessibilityState={{ selected }}
                  onPress={() => p.onCategory(label)}
                  testID={`control-settings-tab-${label}`}
                  style={({ pressed }) => [
                    st.railItem,
                    short && st.railItemShort,
                    narrow && st.railItemNarrow,
                    selected && st.railItemActive,
                    pressed && st.pressed,
                  ]}
                >
                  {selected ? <View style={[st.railIndicator, { backgroundColor: accent.railBar }]} /> : null}
                  <Ionicons name={glyph} size={narrow ? 13 : 15} color={selected ? c.ink : c.muted} />
                  <Text numberOfLines={1} style={[st.railLabel, narrow && st.railLabelNarrow, selected && st.railLabelActive]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Right Content Area */}
        <View style={st.mainPane}>
          <View style={[st.paneHeader, short && st.paneHeaderShort]}>
            <View style={st.paneTitleGroup}>
              {activeSubview !== 'tabs' && p.onBackSubview ? (
                <Pressable
                  accessibilityLabel="返回设置"
                  accessibilityRole="button"
                  onPress={p.onBackSubview}
                  style={({ pressed }) => [st.backSubviewBtn, pressed && st.pressed]}
                  testID="control-settings-subview-back"
                >
                  <Ionicons name="chevron-back" size={15} color={accent.ink} />
                  <Text numberOfLines={1} style={[st.backSubviewText, { color: accent.ink }]}>返回</Text>
                </Pressable>
              ) : null}
              <Text accessibilityRole="header" numberOfLines={1} style={st.paneTitle}>
                {activeSubview !== 'tabs' ? (p.subviewTitle ?? activeTab) : activeTab}
              </Text>
            </View>

            <View style={st.paneHeaderRight}>
              {activeSubview !== 'tabs' && p.subviewHeaderAccessory ? p.subviewHeaderAccessory : null}
              <Pressable
                testID="control-close-settings"
                accessibilityLabel="关闭设置"
                accessibilityRole="button"
                onPress={p.onClose}
                style={({ pressed }) => [st.closeBtn, pressed && st.pressed]}
              >
                <Ionicons name="close" size={17} color={c.ink} />
              </Pressable>
            </View>
          </View>

          {activeSubview === 'layout' || activeSubview === 'input' ? (
            <View style={st.subviewBody} testID="control-settings-subview-body">{content}</View>
          ) : (
            <ScrollView
              key={`${activeSubview}-${activeTab}`}
              testID="control-settings-scroll"
              style={st.bodyScroll}
              contentContainerStyle={st.content}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              overScrollMode="never"
              showsVerticalScrollIndicator={Platform?.OS !== 'web'}
            >
              <FsdTabReveal>{content}</FsdTabReveal>
            </ScrollView>
          )}
        </View>
      </View>
    </FsdSheetMotion>
  );
}

const st = StyleSheet.create({
  root: { position: 'absolute', left: 12, right: 12, alignItems: 'center', elevation: 16, zIndex: 16 },
  consoleShell: {
    flex: 1,
    flexDirection: 'row',
    width: '100%',
    maxWidth: 920,
    backgroundColor: controlSettingsColors.glass,
    borderColor: controlSettingsColors.line,
    borderWidth: 1,
    borderRadius: 20,
    overflow: 'hidden',
  },

  /* Left Sidebar Rail */
  sidebar: {
    backgroundColor: controlSettingsColors.sidebar,
    borderRightColor: controlSettingsColors.lineSoft,
    borderRightWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 14,
    gap: 12,
  },
  sidebarShort: {
    gap: 8,
    paddingVertical: 9,
  },
  sidebarNarrow: {
    paddingHorizontal: 6,
  },
  sidebarBrand: {
    gap: 4,
    paddingHorizontal: 6,
  },
  sidebarTitle: {
    color: controlSettingsColors.ink,
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 22,
  },
  sidebarStatusRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#6B6B6B',
  },
  statusDotLive: {
    backgroundColor: controlSettingsColors.green,
  },
  sidebarStatusText: {
    color: controlSettingsColors.muted,
    fontSize: 11.5,
    lineHeight: 15,
  },
  sidebarScroll: {
    flex: 1,
    minHeight: 0,
  },
  sidebarNav: {
    gap: 4,
  },
  railItem: {
    alignItems: 'center',
    borderRadius: 10,
    flexDirection: 'row',
    gap: 8,
    minHeight: 38,
    paddingHorizontal: 10,
    position: 'relative',
  },
  railItemShort: {
    minHeight: 32,
  },
  railItemNarrow: {
    gap: 5,
    paddingHorizontal: 6,
  },
  railItemActive: {
    backgroundColor: controlSettingsColors.surface,
  },
  railIndicator: {
    borderRadius: 2,
    height: 16,
    left: 2,
    position: 'absolute',
    width: 3,
  },
  railLabel: {
    color: controlSettingsColors.muted,
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 18,
  },
  railLabelNarrow: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  railLabelActive: {
    color: controlSettingsColors.ink,
    fontWeight: '600',
  },

  /* Right Main Pane */
  mainPane: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    overflow: 'hidden',
  },
  paneHeader: {
    alignItems: 'center',
    borderBottomColor: controlSettingsColors.lineSoft,
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 46,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  paneHeaderShort: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  paneTitleGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: 8,
    minWidth: 0,
  },
  paneHeaderRight: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    gap: 10,
  },
  backSubviewBtn: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.surface,
    borderRadius: 8,
    flexDirection: 'row',
    gap: 2,
    height: 28,
    paddingHorizontal: 8,
  },
  backSubviewText: {
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 17,
  },
  paneTitle: {
    color: controlSettingsColors.ink,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 21,
  },
  closeBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: 15,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  subviewBody: {
    flex: 1,
    minHeight: 0,
    padding: 12,
  },
  bodyScroll: {
    flex: 1,
    minHeight: 0,
  },
  content: {
    paddingBottom: 24,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  paneStack: {
    gap: 10,
  },

  /* Grouped Charcoal Wells (compact 37-40px row rhythm) */
  groupSection: {
    gap: 5,
  },
  groupHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 4,
  },
  groupHeading: {
    color: controlSettingsColors.muted,
    fontSize: 11.5,
    fontWeight: '600',
    letterSpacing: 0.4,
    lineHeight: 15,
  },
  groupTrailing: {
    color: 'rgba(242, 242, 242, 0.56)',
    fontSize: 11,
    fontWeight: '500',
    lineHeight: 14,
  },
  well: {
    backgroundColor: controlSettingsColors.surface,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 2,
  },
  row: {
    alignItems: 'center',
    borderBottomColor: controlSettingsColors.lineSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    minHeight: 37,
    paddingVertical: 3.5,
  },
  rowNoBorder: {
    borderBottomWidth: 0,
  },
  rowLabelCol: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },

  /* Recessed Segmented Track & Gliding Pills */
  segTrack: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 9,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 2,
    padding: 2,
  },
  segBtn: {
    alignItems: 'center',
    borderColor: 'transparent',
    borderRadius: 7,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 26,
    paddingHorizontal: 9,
  },
  segText: {
    color: controlSettingsColors.muted,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },

  /* Standby 2x2 Scene Picker */
  sceneGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: 8,
  },
  sceneCard: {
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.line,
    borderRadius: 10,
    borderWidth: 1.5,
    flexBasis: '47%',
    flexGrow: 1,
    overflow: 'hidden',
  },
  sceneThumbWrap: {
    backgroundColor: '#161616',
    height: 78,
    overflow: 'hidden',
    width: '100%',
  },
  sceneThumb: {
    height: '100%',
    width: '100%',
  },
  sceneLabelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  sceneLabelText: {
    color: controlSettingsColors.muted,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },
  sceneActiveDot: {
    borderRadius: 3.5,
    height: 7,
    width: 7,
  },

  /* Sliders & Steppers */
  stepperWrap: {
    borderBottomColor: controlSettingsColors.lineSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 3,
    paddingVertical: 5,
  },
  stepperWrapCompact: {
    gap: 2,
    paddingVertical: 2,
  },
  stepperHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  stepperTitleGroup: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minWidth: 0,
  },
  presetInlineRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  presetInlineChip: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 6,
    borderWidth: 1,
    height: 22,
    justifyContent: 'center',
    minWidth: 38,
    paddingHorizontal: 7,
  },
  presetInlineChipText: {
    fontSize: 11,
    lineHeight: 14,
  },
  stepperActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  stepBtn: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.line,
    borderRadius: 13,
    borderWidth: 1,
    height: 26,
    justifyContent: 'center',
    width: 26,
  },
  stepBtnCompact: {
    borderRadius: 11,
    height: 22,
    width: 22,
  },
  speedReadout: {
    color: controlSettingsColors.ink,
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
    lineHeight: 17,
    minWidth: 42,
    textAlign: 'center',
  },
  speedReadoutCompact: {
    fontSize: 12,
    lineHeight: 16,
    minWidth: 36,
  },
  presetRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  presetChip: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 7,
    borderWidth: 1,
    flex: 1,
    height: 26,
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  presetChipCompact: {
    height: 24,
  },
  presetChipText: {
    color: controlSettingsColors.muted,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    fontWeight: '500',
    lineHeight: 15,
  },
  qualityBlock: {
    borderBottomColor: controlSettingsColors.lineSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 5,
    paddingVertical: 6,
  },
  storageRow: {
    gap: 5,
    paddingVertical: 7,
  },
  storageTrack: {
    backgroundColor: controlSettingsColors.track,
    borderRadius: 3,
    height: 6,
    overflow: 'hidden',
  },

  /* Inline Action Buttons */
  inlineBtnGroup: {
    flexDirection: 'row',
    gap: 6,
  },
  inlineActionBtn: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.line,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    height: 28,
    paddingHorizontal: 10,
  },
  inlineActionText: {
    color: controlSettingsColors.ink,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },
  stopNowBtn: {
    backgroundColor: '#DC2626',
    borderColor: 'rgba(254, 202, 202, 0.55)',
  },

  /* Connection Radar & Hero Device */
  radarSection: {
    gap: 6,
    paddingVertical: 5,
  },
  radarSectionEmbedded: {
    paddingVertical: 1,
  },
  radarHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  radarHeaderCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  heroDeviceRow: {
    alignItems: 'center',
    borderBottomColor: controlSettingsColors.lineSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    minHeight: 42,
    paddingVertical: 4,
  },
  heroDeviceLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minWidth: 0,
  },
  manualConnWrap: {
    gap: 6,
    paddingVertical: 4,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  inputField: {
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.line,
    borderRadius: 8,
    borderWidth: 1,
    color: controlSettingsColors.ink,
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
    height: 38,
    includeFontPadding: false,
    paddingHorizontal: 10,
    paddingVertical: 0,
    textAlignVertical: 'center',
  },

  /* Maintenance Chips & 4-Leg Motor Matrix */
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingVertical: 6,
  },
  actionChip: {
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.line,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 30,
    paddingHorizontal: 12,
  },
  actionChipDanger: {
    borderColor: 'rgba(248, 113, 113, 0.48)',
  },
  actionChipText: {
    color: controlSettingsColors.ink,
    fontSize: 12.5,
    fontWeight: '500',
    lineHeight: 17,
  },
  matrixWrap: {
    gap: 5,
    paddingVertical: 6,
  },
  matrixColHead: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    paddingBottom: 2,
  },
  matrixLegCol: {
    justifyContent: 'center',
    width: 34,
  },
  matrixColLabel: {
    color: 'rgba(255, 255, 255, 0.42)',
    flex: 1,
    fontSize: 10.5,
    fontWeight: '500',
    textAlign: 'center',
  },
  matrixRows: {
    gap: 5,
  },
  matrixRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  matrixLegLabel: {
    color: controlSettingsColors.muted,
    fontSize: 11.5,
    fontWeight: '600',
  },
  matrixCell: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 8,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    height: 30,
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  matrixCellOffline: {
    backgroundColor: '#242424',
  },
  matrixCellBad: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderColor: 'rgba(239, 68, 68, 0.46)',
  },
  matrixDot: {
    borderRadius: 3,
    height: 6,
    width: 6,
  },
  matrixCellText: {
    color: controlSettingsColors.muted,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    fontWeight: '500',
  },

  /* Compact Robot Status Grid & Quick Action Bar */
  statusMetricGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 6,
    paddingBottom: 6,
  },
  statusMetricCell: {
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 9,
    borderWidth: 1,
    flexBasis: '23%',
    flexGrow: 1,
    gap: 3,
    minWidth: 108,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  statusMetricCellNarrow: {
    flexBasis: '47%',
  },
  statusMetricLabel: {
    color: controlSettingsColors.muted,
    fontSize: 10.5,
    fontWeight: '500',
    lineHeight: 14,
  },
  statusMetricValue: {
    color: controlSettingsColors.ink,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
    lineHeight: 17,
  },
  statusQuickBar: {
    alignItems: 'center',
    borderTopColor: controlSettingsColors.lineSoft,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    paddingTop: 8,
    paddingBottom: 2,
  },
  statusFirmwareLink: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 8,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 32,
    paddingHorizontal: 10,
  },
  statusFirmwareRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },

  /* Motor Zeroing Card & Interactive Guide with CAD Blueprint */
  zeroHeroCompact: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 5,
  },
  zeroHeroCompactStacked: {
    alignItems: 'stretch',
    flexDirection: 'column',
  },
  zeroHeroInlineActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    flexShrink: 0,
  },
  zeroGuideLayout: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 6,
  },
  zeroGuideLayoutStacked: {
    alignItems: 'stretch',
    flexDirection: 'column',
  },
  zeroDiagramCard: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 10,
    borderWidth: 1,
    gap: 8,
    justifyContent: 'center',
    overflow: 'hidden',
    paddingHorizontal: 12,
    paddingVertical: 12,
    width: '44%',
  },
  zeroDiagramCardStacked: {
    width: '100%',
  },
  zeroDiagramImg: {
    height: 76,
    maxWidth: 260,
    width: '100%',
  },
  zeroDiagramCaption: {
    color: controlSettingsColors.muted,
    fontSize: 11,
    fontWeight: '500',
    lineHeight: 14,
  },
  zeroStepList: {
    flex: 1,
    gap: 9,
    minWidth: 0,
  },
  zeroStepRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 9,
  },
  zeroStepBadge: {
    alignItems: 'center',
    borderColor: controlSettingsColors.line,
    borderRadius: 11,
    borderWidth: 1,
    height: 22,
    justifyContent: 'center',
    marginTop: 1,
    width: 22,
  },
  zeroStepNum: {
    color: controlSettingsColors.ink,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
  },
  zeroStepCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  zeroCheckList: {
    gap: 4,
    paddingTop: 4,
  },
  zeroCheckGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  zeroCheckTile: {
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 9,
    borderWidth: 1,
    flexBasis: '48%',
    flexGrow: 1,
    gap: 5,
    minWidth: 116,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  zeroCheckBottom: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  zeroMiniBtn: {
    backgroundColor: controlSettingsColors.surfaceElevated,
    borderColor: controlSettingsColors.line,
    borderRadius: 6,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  zeroMiniBtnText: {
    color: controlSettingsColors.ink,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  zeroCheckLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minWidth: 0,
  },
  zeroActionFooter: {
    gap: 6,
    paddingTop: 2,
  },
  zeroSubmitBtn: {
    alignItems: 'center',
    borderColor: controlSettingsColors.line,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    minHeight: 46,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  zeroSubmitBtnReady: {
    backgroundColor: '#2563EB',
    borderColor: '#3B82F6',
  },
  zeroSubmitBtnDisabled: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  zeroSubmitText: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 19,
  },
  zeroSubmitTextReady: {
    color: '#FFFFFF',
  },
  zeroSubmitTextDisabled: {
    color: 'rgba(255, 255, 255, 0.45)',
  },

  /* About & Privacy */
  brandHeader: {
    alignItems: 'center',
    borderBottomColor: controlSettingsColors.lineSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 4,
    paddingVertical: 8,
  },
  privacyHead: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 4,
    paddingTop: 4,
  },
  tipsBox: {
    gap: 5,
    paddingBottom: 8,
    paddingTop: 4,
  },
  /* Dedicated Robot Dog Sound Card */
  dogSoundCardBody: {
    gap: 6,
    paddingVertical: 6,
  },
  soundTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  soundTopRowStacked: {
    alignItems: 'stretch',
    flexDirection: 'column',
  },
  soundPresetTrack: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 9,
    borderWidth: 1,
    flex: 1.55,
    flexDirection: 'row',
    gap: 2,
    height: 30,
    padding: 2,
  },
  soundPresetBtn: {
    alignItems: 'center',
    borderColor: 'transparent',
    borderRadius: 7,
    borderWidth: 1,
    flex: 1,
    height: '100%',
    justifyContent: 'center',
  },
  soundPresetText: {
    color: controlSettingsColors.muted,
    fontSize: 11.5,
    fontWeight: '500',
    lineHeight: 15,
  },
  soundQuietTile: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 9,
    borderWidth: 1,
    flex: 0.85,
    flexDirection: 'row',
    gap: 8,
    height: 30,
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  soundQuietTileFull: {
    flex: 1,
  },
  soundBlockTitle: {
    color: controlSettingsColors.ink,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },
  soundTileLabel: {
    color: controlSettingsColors.ink,
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },
  soundNavRow: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 9,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    minHeight: 34,
    paddingLeft: 10,
    paddingRight: 4,
  },
  soundNavRowStacked: {
    alignItems: 'stretch',
    flexDirection: 'column',
    gap: 6,
    justifyContent: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  soundNavSegTrack: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.surface,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 7,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 2,
    height: 26,
    padding: 2,
    width: 192,
  },
  soundNavSegTrackFull: {
    width: '100%',
  },
  soundNavSegBtn: {
    alignItems: 'center',
    borderColor: 'transparent',
    borderRadius: 5,
    borderWidth: 1,
    flex: 1,
    height: '100%',
    justifyContent: 'center',
  },
  soundNavSegText: {
    color: controlSettingsColors.muted,
    fontSize: 11.5,
    fontWeight: '500',
    lineHeight: 15,
  },
  soundToggleGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  soundToggleTile: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.lineSoft,
    borderRadius: 9,
    borderWidth: 1,
    flexBasis: '48%',
    flexDirection: 'row',
    flexGrow: 1,
    gap: 8,
    height: 32,
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  soundToggleTileFull: {
    flexBasis: '100%',
  },
  soundToggleTileMuted: {
    opacity: 0.45,
  },
  earconSection: {
    gap: 5,
    paddingTop: 1,
  },
  earconSectionInline: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingTop: 1,
  },
  earconSectionLabel: {
    color: controlSettingsColors.muted,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.3,
    lineHeight: 14,
  },
  earconGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  earconGridSingleRow: {
    flex: 1,
    flexWrap: 'nowrap',
  },
  earconBtn: {
    alignItems: 'center',
    backgroundColor: controlSettingsColors.track,
    borderColor: controlSettingsColors.line,
    borderRadius: 8,
    borderWidth: 1,
    flexBasis: '31%',
    flexDirection: 'row',
    flexGrow: 1,
    gap: 4,
    height: 28,
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  earconBtnInline: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
    paddingHorizontal: 4,
  },
  earconBtnText: {
    color: controlSettingsColors.ink,
    fontSize: 11.5,
    fontWeight: '500',
    lineHeight: 15,
  },
  disabled: {
    opacity: 0.42,
  },
  pressed: {
    opacity: 0.72,
  },
});
