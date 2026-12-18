import { useEffect, useMemo, useState, type ComponentType } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';

import { Text, TextInput } from './AppText';
import {
  AUTOWALK_SCHEMA_VERSION,
  appendWaypointAction,
  clampBodyHeightM,
  computeRouteDistanceM,
  createQuickActionStep,
  MAX_BODY_HEIGHT_M,
  MIN_BODY_HEIGHT_M,
  normalizeAngleRad,
  removeScriptedWaypoint,
  removeWaypointAction,
  reorderWaypointAction,
  requiresPostActionRestore,
  updateScriptedWaypoint,
  updateWaypointAction,
  type AutowalkActionType,
  type AutowalkFailurePolicy,
  type AutowalkLoopMode,
  type AutowalkPostureMode,
  type AutowalkRecorderState,
  type AutowalkSnapshotCamera,
  type ConflictResolutionStrategy,
  type EpochConflictReport,
  type ScriptedAutowalkRoute,
  type ScriptedWaypoint,
  type WaypointActionStep,
} from '../features/control/autowalkEngine';
import {
  getControlThemeTokens,
  type ControlThemeTokens,
  type ControlVisualTheme,
} from '../features/control/controlTheme';

type IoniconsComponent = ComponentType<{
  color?: string;
  name: string;
  size?: number;
}>;

let cachedIonicons: IoniconsComponent | null | undefined;
function getIonicons(): IoniconsComponent | null {
  if (cachedIonicons !== undefined) return cachedIonicons;
  try {
    const mod = require('@expo/vector-icons') as { Ionicons?: IoniconsComponent };
    cachedIonicons = mod.Ionicons ?? null;
  } catch {
    cachedIonicons = null;
  }
  return cachedIonicons;
}

const WEB_GLASS_SURFACE: ViewStyle | undefined = Platform?.OS === 'web'
  ? ({
      backdropFilter: 'blur(18px) saturate(145%)',
      WebkitBackdropFilter: 'blur(18px) saturate(145%)',
    } as unknown as ViewStyle)
  : undefined;

const GLOVE_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 } as const;
const COMPACT_HIT_SLOP = { top: 10, bottom: 10, left: 10, right: 10 } as const;
const DWELL_PRESETS_S: readonly number[] = [0, 3, 10, 30];
const ACTION_DWELL_PRESETS_S: readonly number[] = [3, 10, 30];
const TWO_STEP_RESET_MS = 3_000;

export const AUTOWALK_QUICK_ACTION_CHIPS: readonly Readonly<{
  type: Exclude<AutowalkActionType, 'dwell'>;
  label: string;
  icon: string;
  testId: string;
}>[] = [
  { type: 'snapshot', label: '抓拍', icon: 'camera-outline', testId: 'autowalk-quick-snapshot' },
  { type: 'bodyHeight', label: '升降', icon: 'swap-vertical-outline', testId: 'autowalk-quick-bodyHeight' },
  { type: 'voiceSpeak', label: '播报', icon: 'volume-medium-outline', testId: 'autowalk-quick-voiceSpeak' },
  { type: 'posture', label: '姿态', icon: 'body-outline', testId: 'autowalk-quick-posture' },
];

export const AUTOWALK_ADD_ACTION_CHIPS: readonly Readonly<{
  type: AutowalkActionType;
  label: string;
}>[] = [
  { type: 'posture', label: '姿态' },
  { type: 'bodyHeight', label: '升降' },
  { type: 'snapshot', label: '抓拍' },
  { type: 'voiceSpeak', label: '播报' },
  { type: 'dwell', label: '停靠' },
];

export const AUTOWALK_POSTURE_OPTIONS: readonly Readonly<{
  id: AutowalkPostureMode;
  label: string;
}>[] = [
  { id: 'x', label: 'X式' },
  { id: 'elbow', label: '全肘' },
  { id: 'stand', label: '站立' },
  { id: 'sit', label: '坐下' },
];

export const AUTOWALK_CAMERA_OPTIONS: readonly Readonly<{
  id: AutowalkSnapshotCamera;
  label: string;
}>[] = [
  { id: 'front', label: '前摄' },
  { id: 'rear', label: '后摄' },
  { id: 'dual', label: '双摄' },
];

export const AUTOWALK_CONFLICT_ACTIONS: readonly Readonly<{
  strategy: ConflictResolutionStrategy;
  label: string;
}>[] = [
  { strategy: 'overwrite_remote', label: '覆盖同步' },
  { strategy: 'save_as_copy', label: '存为副本' },
  { strategy: 'discard_local', label: '放弃修改' },
];

const LOOP_MODE_LABELS: Readonly<Record<AutowalkLoopMode, string>> = {
  once: '单次',
  loop: '循环',
  ping_pong: '往返',
  return_home: '返航',
};

const LOOP_MODE_CYCLE: readonly AutowalkLoopMode[] = ['once', 'loop', 'ping_pong'];

const FAILURE_POLICY_LABELS: Readonly<Record<AutowalkFailurePolicy, string>> = {
  stop: '遇阻暂停',
  skip: '遇阻跳过',
  retry: '遇阻重试',
};

const FAILURE_POLICY_CYCLE: readonly AutowalkFailurePolicy[] = ['skip', 'stop'];

export function formatRecordDuration(elapsedMs: number): string {
  const safeSec = Math.max(0, Math.floor((Number.isFinite(elapsedMs) ? elapsedMs : 0) / 1000));
  const mins = Math.floor(safeSec / 60);
  const secs = safeSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatYawDegrees(yawRad: number | null): string {
  if (yawRad === null || !Number.isFinite(yawRad)) return '不限';
  const deg = Math.round(((normalizeAngleRad(yawRad) * 180) / Math.PI + 360) % 360);
  return `锁定 ${deg}°`;
}

export function formatActionTitle(type: AutowalkActionType): string {
  switch (type) {
    case 'posture': return '姿态';
    case 'bodyHeight': return '升降';
    case 'snapshot': return '抓拍';
    case 'voiceSpeak': return '播报';
    case 'dwell': return '停靠';
  }
}

export function formatActionSummary(step: WaypointActionStep): string {
  switch (step.type) {
    case 'posture': {
      const opt = AUTOWALK_POSTURE_OPTIONS.find(item => item.id === step.posture);
      return opt ? opt.label : '站立';
    }
    case 'bodyHeight':
      return `${step.heightM.toFixed(2)}m`;
    case 'snapshot': {
      const cam = AUTOWALK_CAMERA_OPTIONS.find(item => item.id === step.camera);
      return cam ? cam.label : '前摄';
    }
    case 'voiceSpeak':
      return step.text.slice(0, 10) || '播报';
    case 'dwell':
      return `${step.durationS}s`;
  }
}

function getSurfaceStyle(tokens: ControlThemeTokens): ViewStyle {
  const isDaylight = tokens.id === 'daylightHighContrast';
  return {
    backgroundColor: tokens.dockBg,
    borderColor: tokens.borderColor,
    borderWidth: tokens.borderWidth,
    ...(isDaylight ? {} : WEB_GLASS_SURFACE),
  };
}

function getCardStyle(tokens: ControlThemeTokens): ViewStyle {
  return {
    backgroundColor: tokens.id === 'daylightHighContrast' ? '#FFFFFF' : 'rgba(255, 255, 255, 0.05)',
    borderColor: tokens.id === 'daylightHighContrast' ? tokens.borderColor : tokens.dividerColor,
    borderWidth: tokens.id === 'daylightHighContrast' ? 1.5 : 1,
  };
}

export type AutowalkRecordBarProps = Readonly<{
  recorder: AutowalkRecorderState;
  visualTheme?: ControlVisualTheme;
  activeQuickAction?: Exclude<AutowalkActionType, 'dwell'> | null;
  onMarkCheckpoint: () => void;
  onQuickAction: (type: Exclude<AutowalkActionType, 'dwell'>) => void;
  onTogglePause: () => void;
  onUndoCheckpoint?: () => void;
  onFinish: () => void;
  onDiscard: () => void;
}>;

/**
 * 示教录径底栏：展示「录径中」实时计数、大热区「记点」按钮与快捷动作胶囊（抓拍/升降/播报/姿态）。
 */
export function AutowalkRecordBar({
  recorder,
  visualTheme = 'darkGlass',
  activeQuickAction = null,
  onMarkCheckpoint,
  onQuickAction,
  onTogglePause,
  onUndoCheckpoint,
  onFinish,
  onDiscard,
}: AutowalkRecordBarProps) {
  const tokens = useMemo(() => getControlThemeTokens(visualTheme), [visualTheme]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const Icon = getIonicons();

  useEffect(() => {
    if (!confirmDiscard) return;
    const timer = setTimeout(() => setConfirmDiscard(false), TWO_STEP_RESET_MS);
    return () => clearTimeout(timer);
  }, [confirmDiscard]);

  const isPaused = recorder.phase === 'paused';
  const isDaylight = tokens.id === 'daylightHighContrast';
  const durationLabel = formatRecordDuration(recorder.elapsedMs);
  const distLabel = `${recorder.totalDistanceM.toFixed(1)}m`;
  const countLabel = `${recorder.checkpointCount}点`;
  const textShadowStyle = tokens.textShadow ? styles.textShadow : undefined;

  return (
    <View
      style={[styles.recordBar, getSurfaceStyle(tokens)]}
      testID="autowalk-record-bar"
    >
      <View style={styles.recordLeftGroup}>
        <View
          style={[
            styles.statusBadge,
            {
              backgroundColor: isPaused
                ? (isDaylight ? '#FEF3C7' : 'rgba(245, 158, 11, 0.18)')
                : (isDaylight ? '#FEE2E2' : 'rgba(239, 68, 68, 0.20)'),
              borderColor: isPaused ? tokens.warn : tokens.danger,
              borderWidth: isDaylight ? 1.5 : 1,
            },
          ]}
          testID="autowalk-record-status"
        >
          <View
            style={[
              styles.statusDot,
              { backgroundColor: isPaused ? tokens.warn : tokens.danger },
            ]}
          />
          <Text
            style={[
              styles.statusText,
              { color: isPaused ? tokens.warn : tokens.danger },
            ]}
          >
            {isPaused ? '已暂停' : '录径中'}
          </Text>
        </View>

        <Text style={[styles.telemetryText, { color: tokens.ink }, textShadowStyle]}>
          {`${durationLabel} · ${distLabel} · ${countLabel}`}
        </Text>

        {recorder.loopClosed ? (
          <View
            style={[
              styles.loopBadge,
              {
                backgroundColor: isDaylight ? '#D1FAE5' : 'rgba(52, 211, 153, 0.18)',
                borderColor: tokens.safe,
              },
            ]}
            testID="autowalk-loop-closed"
          >
            <Text style={[styles.loopBadgeText, { color: tokens.safe }]}>已闭环</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.recordCenterGroup}>
        <Pressable
          accessibilityLabel="记点"
          accessibilityRole="button"
          hitSlop={GLOVE_HIT_SLOP}
          onPress={onMarkCheckpoint}
          style={({ pressed }) => [
            styles.checkpointBtn,
            {
              backgroundColor: tokens.safe,
              borderColor: isDaylight ? '#0F172A' : 'rgba(255, 255, 255, 0.25)',
              borderWidth: isDaylight ? 2 : 1,
            },
            pressed && styles.pressed,
          ]}
          testID="autowalk-mark-checkpoint"
        >
          {Icon ? <Icon color="#FFFFFF" name="pin-outline" size={16} /> : null}
          <Text style={styles.checkpointBtnText}>记点</Text>
        </Pressable>

        <View style={styles.quickCapsuleRow}>
          {AUTOWALK_QUICK_ACTION_CHIPS.map(chip => {
            const active = activeQuickAction === chip.type;
            return (
              <Pressable
                accessibilityLabel={chip.label}
                accessibilityRole="button"
                hitSlop={GLOVE_HIT_SLOP}
                key={chip.type}
                onPress={() => onQuickAction(chip.type)}
                style={({ pressed }) => [
                  styles.quickCapsule,
                  {
                    backgroundColor: active ? tokens.fsdBlueBg : tokens.chipBg,
                    borderColor: active ? tokens.fsdBlueBorder : tokens.chipBorder,
                    borderWidth: tokens.borderWidth,
                  },
                  pressed && styles.pressed,
                ]}
                testID={chip.testId}
              >
                {Icon ? (
                  <Icon
                    color={active ? tokens.fsdBlueInk : tokens.ink}
                    name={chip.icon}
                    size={14}
                  />
                ) : null}
                <Text
                  style={[
                    styles.quickCapsuleText,
                    { color: active ? tokens.fsdBlueInk : tokens.ink },
                  ]}
                >
                  {chip.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.recordRightGroup}>
        <Pressable
          accessibilityLabel={isPaused ? '继续' : '暂停'}
          accessibilityRole="button"
          hitSlop={GLOVE_HIT_SLOP}
          onPress={onTogglePause}
          style={({ pressed }) => [
            styles.secondaryBtn,
            {
              backgroundColor: tokens.chipBg,
              borderColor: tokens.chipBorder,
              borderWidth: tokens.borderWidth,
            },
            pressed && styles.pressed,
          ]}
          testID="autowalk-pause-toggle"
        >
          <Text style={[styles.secondaryBtnText, { color: tokens.ink }]}>
            {isPaused ? '继续' : '暂停'}
          </Text>
        </Pressable>

        {onUndoCheckpoint && recorder.checkpointCount > 0 ? (
          <Pressable
            accessibilityLabel="撤销"
            accessibilityRole="button"
            hitSlop={GLOVE_HIT_SLOP}
            onPress={onUndoCheckpoint}
            style={({ pressed }) => [
              styles.secondaryBtn,
              {
                backgroundColor: tokens.chipBg,
                borderColor: tokens.chipBorder,
                borderWidth: tokens.borderWidth,
              },
              pressed && styles.pressed,
            ]}
            testID="autowalk-undo-checkpoint"
          >
            <Text style={[styles.secondaryBtnText, { color: tokens.ink }]}>撤销</Text>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityLabel={confirmDiscard ? '确认放弃' : '放弃'}
          accessibilityRole="button"
          hitSlop={GLOVE_HIT_SLOP}
          onPress={() => {
            if (!confirmDiscard) {
              setConfirmDiscard(true);
              return;
            }
            setConfirmDiscard(false);
            onDiscard();
          }}
          style={({ pressed }) => [
            styles.secondaryBtn,
            {
              backgroundColor: confirmDiscard
                ? tokens.danger
                : tokens.chipBg,
              borderColor: confirmDiscard ? tokens.danger : tokens.chipBorder,
              borderWidth: tokens.borderWidth,
            },
            pressed && styles.pressed,
          ]}
          testID="autowalk-discard"
        >
          <Text
            style={[
              styles.secondaryBtnText,
              { color: confirmDiscard ? '#FFFFFF' : tokens.inkMuted },
            ]}
          >
            {confirmDiscard ? '确认放弃' : '放弃'}
          </Text>
        </Pressable>

        <Pressable
          accessibilityLabel="完成"
          accessibilityRole="button"
          hitSlop={GLOVE_HIT_SLOP}
          onPress={onFinish}
          style={({ pressed }) => [
            styles.finishBtn,
            {
              backgroundColor: tokens.fsdBlue,
              borderColor: isDaylight ? '#0F172A' : tokens.fsdBlueBorder,
              borderWidth: tokens.borderWidth,
            },
            pressed && styles.pressed,
          ]}
          testID="autowalk-finish"
        >
          <Text style={styles.finishBtnText}>完成</Text>
        </Pressable>
      </View>
    </View>
  );
}

export type AutowalkScriptDrawerProps = Readonly<{
  route: ScriptedAutowalkRoute;
  selectedWaypointId?: string | null;
  recorder?: AutowalkRecorderState | null;
  visualTheme?: ControlVisualTheme;
  offline?: boolean;
  pendingSyncCount?: number;
  conflictReport?: EpochConflictReport | null;
  activeQuickAction?: Exclude<AutowalkActionType, 'dwell'> | null;
  onChangeRoute: (nextRoute: ScriptedAutowalkRoute) => void;
  onSelectWaypoint?: (waypointId: string) => void;
  onMarkCheckpoint?: () => void;
  onQuickAction?: (type: Exclude<AutowalkActionType, 'dwell'>) => void;
  onTogglePause?: () => void;
  onUndoCheckpoint?: () => void;
  onFinishRecording?: () => void;
  onDiscardRecording?: () => void;
  onSave?: (route: ScriptedAutowalkRoute) => void;
  onStartMission?: (route: ScriptedAutowalkRoute) => void;
  onSyncNow?: () => void;
  onResolveConflict?: (strategy: ConflictResolutionStrategy) => void;
  onClose?: () => void;
}>;

/**
 * 右侧航点动作剧本编辑抽屉 + 示教录径底栏组合视图。
 * 遵循 2–6 字零说教原则，支持暗黑玻璃态与正午强光双主题。
 */
export function AutowalkScriptDrawer({
  route,
  selectedWaypointId = null,
  recorder = null,
  visualTheme = 'darkGlass',
  offline = false,
  pendingSyncCount = 0,
  conflictReport = null,
  activeQuickAction = null,
  onChangeRoute,
  onSelectWaypoint,
  onMarkCheckpoint,
  onQuickAction,
  onTogglePause,
  onUndoCheckpoint,
  onFinishRecording,
  onDiscardRecording,
  onSave,
  onStartMission,
  onSyncNow,
  onResolveConflict,
  onClose,
}: AutowalkScriptDrawerProps) {
  const tokens = useMemo(() => getControlThemeTokens(visualTheme), [visualTheme]);
  const [confirmDeleteWp, setConfirmDeleteWp] = useState(false);

  const selectedWaypoint: ScriptedWaypoint | null = useMemo(() => {
    if (route.waypoints.length === 0) return null;
    if (selectedWaypointId) {
      const found = route.waypoints.find(wp => wp.id === selectedWaypointId);
      if (found) return found;
    }
    return route.waypoints[0];
  }, [route.waypoints, selectedWaypointId]);

  const selectedIndex = useMemo(() => {
    if (!selectedWaypoint) return -1;
    return route.waypoints.findIndex(wp => wp.id === selectedWaypoint.id);
  }, [route.waypoints, selectedWaypoint]);

  useEffect(() => {
    setConfirmDeleteWp(false);
  }, [selectedWaypoint?.id]);

  useEffect(() => {
    if (!confirmDeleteWp) return;
    const timer = setTimeout(() => setConfirmDeleteWp(false), TWO_STEP_RESET_MS);
    return () => clearTimeout(timer);
  }, [confirmDeleteWp]);

  const routeDistanceM = useMemo(
    () => computeRouteDistanceM(route.waypoints),
    [route.waypoints],
  );

  const showRecordBar = Boolean(
    recorder && (recorder.phase === 'recording' || recorder.phase === 'paused'),
  );
  const isDaylight = tokens.id === 'daylightHighContrast';
  const cardSurface = getCardStyle(tokens);
  const needsRestore = selectedWaypoint
    ? requiresPostActionRestore(selectedWaypoint.actions)
    : false;

  const handleDwellChange = (dwellS: number) => {
    if (!selectedWaypoint) return;
    onChangeRoute(
      updateScriptedWaypoint(route, selectedWaypoint.id, {
        dwellS,
        passThrough: dwellS === 0,
      }),
    );
  };

  const handleAdjustYaw = (deltaDeg: number) => {
    if (!selectedWaypoint) return;
    const baseRad = selectedWaypoint.yaw ?? 0;
    const nextRad = normalizeAngleRad(baseRad + (deltaDeg * Math.PI) / 180);
    onChangeRoute(updateScriptedWaypoint(route, selectedWaypoint.id, { yaw: nextRad }));
  };

  const handleClearYaw = () => {
    if (!selectedWaypoint) return;
    onChangeRoute(updateScriptedWaypoint(route, selectedWaypoint.id, { yaw: null }));
  };

  const handleAddAction = (type: AutowalkActionType) => {
    if (!selectedWaypoint) return;
    const step = createQuickActionStep(type);
    onChangeRoute(appendWaypointAction(route, selectedWaypoint.id, step));
  };

  const handleCycleLoopMode = () => {
    const idx = LOOP_MODE_CYCLE.indexOf(route.loopMode);
    const nextMode = LOOP_MODE_CYCLE[(idx + 1) % LOOP_MODE_CYCLE.length];
    onChangeRoute({
      ...route,
      schemaVersion: AUTOWALK_SCHEMA_VERSION,
      loopMode: nextMode,
      loopCount: nextMode === 'once' ? 1 : 0,
      updatedAtMs: Date.now(),
    });
  };

  const handleCycleFailurePolicy = () => {
    const idx = FAILURE_POLICY_CYCLE.indexOf(route.failurePolicy);
    const nextPolicy = FAILURE_POLICY_CYCLE[(idx + 1) % FAILURE_POLICY_CYCLE.length];
    onChangeRoute({
      ...route,
      schemaVersion: AUTOWALK_SCHEMA_VERSION,
      failurePolicy: nextPolicy,
      updatedAtMs: Date.now(),
    });
  };

  const renderActionEditor = (step: WaypointActionStep, idx: number, total: number) => {
    if (!selectedWaypoint) return null;

    const moveUp = () => {
      if (idx > 0) {
        onChangeRoute(reorderWaypointAction(route, selectedWaypoint.id, idx, idx - 1));
      }
    };
    const moveDown = () => {
      if (idx < total - 1) {
        onChangeRoute(reorderWaypointAction(route, selectedWaypoint.id, idx, idx + 1));
      }
    };
    const remove = () => {
      onChangeRoute(removeWaypointAction(route, selectedWaypoint.id, step.id));
    };

    return (
      <View
        key={step.id}
        style={[styles.actionCard, cardSurface]}
        testID={`autowalk-action-step-${idx}`}
      >
        <View style={styles.actionCardHeader}>
          <View style={styles.actionTitleRow}>
            <View
              style={[
                styles.stepBadge,
                { backgroundColor: tokens.fsdBlue },
              ]}
            >
              <Text style={styles.stepBadgeText}>{String(idx + 1)}</Text>
            </View>
            <Text style={[styles.actionTitle, { color: tokens.ink }]}>
              {formatActionTitle(step.type)}
            </Text>
            <Text style={[styles.actionSummary, { color: tokens.inkMuted }]}>
              {formatActionSummary(step)}
            </Text>
          </View>

          <View style={styles.actionControlRow}>
            <Pressable
              accessibilityLabel="上移"
              accessibilityRole="button"
              disabled={idx === 0}
              hitSlop={COMPACT_HIT_SLOP}
              onPress={moveUp}
              style={({ pressed }) => [
                styles.iconMiniBtn,
                idx === 0 && styles.dimmed,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.iconMiniText, { color: tokens.inkMuted }]}>↑</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="下移"
              accessibilityRole="button"
              disabled={idx === total - 1}
              hitSlop={COMPACT_HIT_SLOP}
              onPress={moveDown}
              style={({ pressed }) => [
                styles.iconMiniBtn,
                idx === total - 1 && styles.dimmed,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.iconMiniText, { color: tokens.inkMuted }]}>↓</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="移除动作"
              accessibilityRole="button"
              hitSlop={COMPACT_HIT_SLOP}
              onPress={remove}
              style={({ pressed }) => [styles.iconMiniBtn, pressed && styles.pressed]}
              testID={`autowalk-action-remove-${idx}`}
            >
              <Text style={[styles.iconMiniText, { color: tokens.danger }]}>✕</Text>
            </Pressable>
          </View>
        </View>

        {step.type === 'posture' ? (
          <View style={styles.chipRow}>
            {AUTOWALK_POSTURE_OPTIONS.map(opt => {
              const selected = step.posture === opt.id;
              return (
                <Pressable
                  accessibilityLabel={opt.label}
                  accessibilityRole="button"
                  hitSlop={COMPACT_HIT_SLOP}
                  key={opt.id}
                  onPress={() => {
                    onChangeRoute(
                      updateWaypointAction(route, selectedWaypoint.id, step.id, prev =>
                        prev.type === 'posture' ? { ...prev, posture: opt.id } : prev,
                      ),
                    );
                  }}
                  style={[
                    styles.choiceChip,
                    {
                      backgroundColor: selected ? tokens.fsdBlueBg : tokens.chipBg,
                      borderColor: selected ? tokens.fsdBlueBorder : tokens.chipBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.choiceChipText,
                      { color: selected ? tokens.fsdBlueInk : tokens.ink },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {step.type === 'bodyHeight' ? (
          <View style={styles.stepperRow}>
            <Pressable
              accessibilityLabel="降低体高"
              accessibilityRole="button"
              hitSlop={COMPACT_HIT_SLOP}
              onPress={() => {
                onChangeRoute(
                  updateWaypointAction(route, selectedWaypoint.id, step.id, prev =>
                    prev.type === 'bodyHeight'
                      ? { ...prev, heightM: clampBodyHeightM(prev.heightM - 0.02) }
                      : prev,
                  ),
                );
              }}
              style={[
                styles.stepperBtn,
                {
                  backgroundColor: tokens.chipBg,
                  borderColor: tokens.chipBorder,
                },
                step.heightM <= MIN_BODY_HEIGHT_M && styles.dimmed,
              ]}
            >
              <Text style={[styles.stepperBtnText, { color: tokens.ink }]}>−</Text>
            </Pressable>
            <Text style={[styles.stepperValue, { color: tokens.ink }]}>
              {`${step.heightM.toFixed(2)}m`}
            </Text>
            <Pressable
              accessibilityLabel="升高体高"
              accessibilityRole="button"
              hitSlop={COMPACT_HIT_SLOP}
              onPress={() => {
                onChangeRoute(
                  updateWaypointAction(route, selectedWaypoint.id, step.id, prev =>
                    prev.type === 'bodyHeight'
                      ? { ...prev, heightM: clampBodyHeightM(prev.heightM + 0.02) }
                      : prev,
                  ),
                );
              }}
              style={[
                styles.stepperBtn,
                {
                  backgroundColor: tokens.chipBg,
                  borderColor: tokens.chipBorder,
                },
                step.heightM >= MAX_BODY_HEIGHT_M && styles.dimmed,
              ]}
            >
              <Text style={[styles.stepperBtnText, { color: tokens.ink }]}>+</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="自动复位"
              accessibilityRole="button"
              hitSlop={COMPACT_HIT_SLOP}
              onPress={() => {
                onChangeRoute(
                  updateWaypointAction(route, selectedWaypoint.id, step.id, prev =>
                    prev.type === 'bodyHeight'
                      ? { ...prev, restoreAfter: !prev.restoreAfter }
                      : prev,
                  ),
                );
              }}
              style={[
                styles.choiceChip,
                {
                  backgroundColor: step.restoreAfter
                    ? (isDaylight ? '#D1FAE5' : 'rgba(52, 211, 153, 0.18)')
                    : tokens.chipBg,
                  borderColor: step.restoreAfter ? tokens.safe : tokens.chipBorder,
                },
              ]}
            >
              <Text
                style={[
                  styles.choiceChipText,
                  { color: step.restoreAfter ? tokens.safe : tokens.inkMuted },
                ]}
              >
                自动复位
              </Text>
            </Pressable>
          </View>
        ) : null}

        {step.type === 'snapshot' ? (
          <View style={styles.chipRow}>
            {AUTOWALK_CAMERA_OPTIONS.map(cam => {
              const selected = step.camera === cam.id;
              return (
                <Pressable
                  accessibilityLabel={cam.label}
                  accessibilityRole="button"
                  hitSlop={COMPACT_HIT_SLOP}
                  key={cam.id}
                  onPress={() => {
                    onChangeRoute(
                      updateWaypointAction(route, selectedWaypoint.id, step.id, prev =>
                        prev.type === 'snapshot' ? { ...prev, camera: cam.id } : prev,
                      ),
                    );
                  }}
                  style={[
                    styles.choiceChip,
                    {
                      backgroundColor: selected ? tokens.fsdBlueBg : tokens.chipBg,
                      borderColor: selected ? tokens.fsdBlueBorder : tokens.chipBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.choiceChipText,
                      { color: selected ? tokens.fsdBlueInk : tokens.ink },
                    ]}
                  >
                    {cam.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {step.type === 'voiceSpeak' ? (
          <TextInput
            accessibilityLabel="播报内容"
            maxLength={48}
            onChangeText={text => {
              onChangeRoute(
                updateWaypointAction(route, selectedWaypoint.id, step.id, prev =>
                  prev.type === 'voiceSpeak' ? { ...prev, text } : prev,
                ),
              );
            }}
            placeholder="播报内容"
            placeholderTextColor={tokens.inkMuted}
            style={[
              styles.speakInput,
              {
                color: tokens.ink,
                backgroundColor: isDaylight ? '#F1F5F9' : 'rgba(0, 0, 0, 0.32)',
                borderColor: tokens.chipBorder,
              },
            ]}
            value={step.text}
          />
        ) : null}

        {step.type === 'dwell' ? (
          <View style={styles.chipRow}>
            {ACTION_DWELL_PRESETS_S.map(sec => {
              const selected = step.durationS === sec;
              return (
                <Pressable
                  accessibilityLabel={`${sec}s`}
                  accessibilityRole="button"
                  hitSlop={COMPACT_HIT_SLOP}
                  key={sec}
                  onPress={() => {
                    onChangeRoute(
                      updateWaypointAction(route, selectedWaypoint.id, step.id, prev =>
                        prev.type === 'dwell' ? { ...prev, durationS: sec } : prev,
                      ),
                    );
                  }}
                  style={[
                    styles.choiceChip,
                    {
                      backgroundColor: selected ? tokens.fsdBlueBg : tokens.chipBg,
                      borderColor: selected ? tokens.fsdBlueBorder : tokens.chipBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.choiceChipText,
                      { color: selected ? tokens.fsdBlueInk : tokens.ink },
                    ]}
                  >
                    {`${sec}s`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.root} testID="autowalk-script-drawer-root">
      {showRecordBar && recorder && onMarkCheckpoint && onQuickAction && onTogglePause && onFinishRecording && onDiscardRecording ? (
        <AutowalkRecordBar
          activeQuickAction={activeQuickAction}
          onDiscard={onDiscardRecording}
          onFinish={onFinishRecording}
          onMarkCheckpoint={onMarkCheckpoint}
          onQuickAction={onQuickAction}
          onTogglePause={onTogglePause}
          onUndoCheckpoint={onUndoCheckpoint}
          recorder={recorder}
          visualTheme={visualTheme}
        />
      ) : null}

      <View
        style={[styles.drawerPanel, getSurfaceStyle(tokens)]}
        testID="autowalk-script-drawer"
      >
        {conflictReport?.hasConflict ? (
          <View
            style={[
              styles.syncBanner,
              {
                backgroundColor: isDaylight ? '#FEF3C7' : 'rgba(245, 158, 11, 0.16)',
                borderColor: tokens.warn,
              },
            ]}
            testID="autowalk-conflict-banner"
          >
            <View style={styles.syncHeaderRow}>
              <Text style={[styles.syncBannerTitle, { color: tokens.warn }]}>地图已更新</Text>
              {conflictReport.blockedWaypointIds.length > 0 ? (
                <Text style={[styles.syncMetaText, { color: tokens.danger }]}>
                  {`${conflictReport.blockedWaypointIds.length}点受阻`}
                </Text>
              ) : null}
            </View>
            {onResolveConflict ? (
              <View style={styles.chipRow}>
                {AUTOWALK_CONFLICT_ACTIONS.map(item => (
                  <Pressable
                    accessibilityLabel={item.label}
                    accessibilityRole="button"
                    hitSlop={COMPACT_HIT_SLOP}
                    key={item.strategy}
                    onPress={() => onResolveConflict(item.strategy)}
                    style={[
                      styles.choiceChip,
                      {
                        backgroundColor: item.strategy === 'overwrite_remote'
                          ? tokens.fsdBlue
                          : tokens.chipBg,
                        borderColor: item.strategy === 'overwrite_remote'
                          ? tokens.fsdBlueBorder
                          : tokens.chipBorder,
                      },
                    ]}
                    testID={`autowalk-conflict-${item.strategy}`}
                  >
                    <Text
                      style={[
                        styles.choiceChipText,
                        {
                          color: item.strategy === 'overwrite_remote'
                            ? '#FFFFFF'
                            : tokens.ink,
                        },
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        ) : (offline || pendingSyncCount > 0) ? (
          <View
            style={[
              styles.syncBanner,
              {
                backgroundColor: isDaylight ? '#FEF3C7' : 'rgba(245, 158, 11, 0.14)',
                borderColor: tokens.warn,
              },
            ]}
            testID="autowalk-offline-banner"
          >
            <View style={styles.syncHeaderRow}>
              <Text style={[styles.syncBannerTitle, { color: tokens.warn }]}>
                {offline ? '离线编排' : `待同步 ${pendingSyncCount}`}
              </Text>
              {!offline && pendingSyncCount > 0 && onSyncNow ? (
                <Pressable
                  accessibilityLabel="立即同步"
                  accessibilityRole="button"
                  hitSlop={COMPACT_HIT_SLOP}
                  onPress={onSyncNow}
                  style={[
                    styles.syncNowBtn,
                    { backgroundColor: tokens.safe },
                  ]}
                  testID="autowalk-sync-now"
                >
                  <Text style={styles.syncNowText}>立即同步</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        {route.waypoints.length > 0 ? (
          <ScrollView
            contentContainerStyle={styles.waypointRail}
            horizontal
            showsHorizontalScrollIndicator={false}
          >
            {route.waypoints.map((wp, idx) => {
              const selected = selectedWaypoint?.id === wp.id;
              return (
                <Pressable
                  accessibilityLabel={`航点 ${idx + 1}`}
                  accessibilityRole="button"
                  hitSlop={COMPACT_HIT_SLOP}
                  key={wp.id}
                  onPress={() => onSelectWaypoint?.(wp.id)}
                  style={[
                    styles.waypointTab,
                    {
                      backgroundColor: selected ? tokens.fsdBlueBg : tokens.chipBg,
                      borderColor: selected
                        ? tokens.fsdBlueBorder
                        : (wp.isCheckpoint ? tokens.safe : tokens.chipBorder),
                    },
                  ]}
                  testID={`autowalk-wp-tab-${idx}`}
                >
                  <Text
                    style={[
                      styles.waypointTabText,
                      { color: selected ? tokens.fsdBlueInk : tokens.ink },
                    ]}
                  >
                    {`#${idx + 1}`}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {selectedWaypoint ? (
          <ScrollView
            contentContainerStyle={styles.drawerBody}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.panelHeader}>
              <View style={styles.headerTitleWrap}>
                <Text style={[styles.wpIndexTag, { color: tokens.safe }]}>
                  {`#${selectedIndex + 1}`}
                </Text>
                <TextInput
                  accessibilityLabel="航点名称"
                  maxLength={16}
                  onChangeText={label => {
                    onChangeRoute(updateScriptedWaypoint(route, selectedWaypoint.id, { label }));
                  }}
                  style={[styles.wpTitleInput, { color: tokens.inkStrong }]}
                  value={selectedWaypoint.label}
                />
              </View>

              <View style={styles.headerActionGroup}>
                <Pressable
                  accessibilityLabel={confirmDeleteWp ? '确认删除' : '删除'}
                  accessibilityRole="button"
                  hitSlop={COMPACT_HIT_SLOP}
                  onPress={() => {
                    if (!confirmDeleteWp) {
                      setConfirmDeleteWp(true);
                      return;
                    }
                    setConfirmDeleteWp(false);
                    onChangeRoute(removeScriptedWaypoint(route, selectedWaypoint.id));
                  }}
                  style={[
                    styles.headerMiniBtn,
                    {
                      backgroundColor: confirmDeleteWp ? tokens.danger : tokens.chipBg,
                      borderColor: confirmDeleteWp ? tokens.danger : tokens.chipBorder,
                    },
                  ]}
                  testID="autowalk-delete-waypoint"
                >
                  <Text
                    style={[
                      styles.headerMiniBtnText,
                      { color: confirmDeleteWp ? '#FFFFFF' : tokens.danger },
                    ]}
                  >
                    {confirmDeleteWp ? '确认删除' : '删除'}
                  </Text>
                </Pressable>

                {onClose ? (
                  <Pressable
                    accessibilityLabel="收起"
                    accessibilityRole="button"
                    hitSlop={COMPACT_HIT_SLOP}
                    onPress={onClose}
                    style={[
                      styles.headerMiniBtn,
                      {
                        backgroundColor: tokens.chipBg,
                        borderColor: tokens.chipBorder,
                      },
                    ]}
                    testID="autowalk-close-drawer"
                  >
                    <Text style={[styles.headerMiniBtnText, { color: tokens.inkMuted }]}>收起</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            <View style={styles.sectionRow}>
              <Text style={[styles.sectionLabel, { color: tokens.inkMuted }]}>停靠</Text>
              <View style={styles.chipRow}>
                {DWELL_PRESETS_S.map(sec => {
                  const selected = sec === 0
                    ? (selectedWaypoint.passThrough || selectedWaypoint.dwellS === 0)
                    : (!selectedWaypoint.passThrough && selectedWaypoint.dwellS === sec);
                  const label = sec === 0 ? '直过' : `${sec}s`;
                  return (
                    <Pressable
                      accessibilityLabel={label}
                      accessibilityRole="button"
                      hitSlop={COMPACT_HIT_SLOP}
                      key={sec}
                      onPress={() => handleDwellChange(sec)}
                      style={[
                        styles.choiceChip,
                        {
                          backgroundColor: selected ? tokens.fsdBlueBg : tokens.chipBg,
                          borderColor: selected ? tokens.fsdBlueBorder : tokens.chipBorder,
                        },
                      ]}
                      testID={`autowalk-dwell-${sec}`}
                    >
                      <Text
                        style={[
                          styles.choiceChipText,
                          { color: selected ? tokens.fsdBlueInk : tokens.ink },
                        ]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.sectionRow}>
              <Text style={[styles.sectionLabel, { color: tokens.inkMuted }]}>朝向</Text>
              <View style={styles.chipRow}>
                <View
                  style={[
                    styles.choiceChip,
                    {
                      backgroundColor: selectedWaypoint.yaw !== null ? tokens.fsdBlueBg : tokens.chipBg,
                      borderColor: selectedWaypoint.yaw !== null ? tokens.fsdBlueBorder : tokens.chipBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.choiceChipText,
                      { color: selectedWaypoint.yaw !== null ? tokens.fsdBlueInk : tokens.ink },
                    ]}
                  >
                    {formatYawDegrees(selectedWaypoint.yaw)}
                  </Text>
                </View>
                <Pressable
                  accessibilityLabel="左转"
                  accessibilityRole="button"
                  hitSlop={COMPACT_HIT_SLOP}
                  onPress={() => handleAdjustYaw(-15)}
                  style={[styles.choiceChip, { backgroundColor: tokens.chipBg, borderColor: tokens.chipBorder }]}
                >
                  <Text style={[styles.choiceChipText, { color: tokens.ink }]}>−15°</Text>
                </Pressable>
                <Pressable
                  accessibilityLabel="右转"
                  accessibilityRole="button"
                  hitSlop={COMPACT_HIT_SLOP}
                  onPress={() => handleAdjustYaw(15)}
                  style={[styles.choiceChip, { backgroundColor: tokens.chipBg, borderColor: tokens.chipBorder }]}
                >
                  <Text style={[styles.choiceChipText, { color: tokens.ink }]}>+15°</Text>
                </Pressable>
                {selectedWaypoint.yaw !== null ? (
                  <Pressable
                    accessibilityLabel="不限朝向"
                    accessibilityRole="button"
                    hitSlop={COMPACT_HIT_SLOP}
                    onPress={handleClearYaw}
                    style={[styles.choiceChip, { backgroundColor: tokens.chipBg, borderColor: tokens.chipBorder }]}
                  >
                    <Text style={[styles.choiceChipText, { color: tokens.inkMuted }]}>清除</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            <View style={[styles.divider, { backgroundColor: tokens.dividerColor }]} />

            <View style={styles.scriptHeaderRow}>
              <Text style={[styles.scriptSectionTitle, { color: tokens.ink }]}>动作剧本</Text>
              {needsRestore ? (
                <View
                  style={[
                    styles.restoreBadge,
                    {
                      backgroundColor: isDaylight ? '#D1FAE5' : 'rgba(52, 211, 153, 0.16)',
                      borderColor: tokens.safe,
                    },
                  ]}
                  testID="autowalk-restore-tag"
                >
                  <Text style={[styles.restoreBadgeText, { color: tokens.safe }]}>自动复位</Text>
                </View>
              ) : null}
            </View>

            {selectedWaypoint.actions.length === 0 ? (
              <Text style={[styles.emptyScriptText, { color: tokens.inkMuted }]}>无附加动作</Text>
            ) : (
              <View style={styles.actionList}>
                {selectedWaypoint.actions.map((step, idx) =>
                  renderActionEditor(step, idx, selectedWaypoint.actions.length),
                )}
              </View>
            )}

            <View style={styles.addActionBlock}>
              <Text style={[styles.sectionLabel, { color: tokens.inkMuted }]}>添加动作</Text>
              <View style={styles.chipRow}>
                {AUTOWALK_ADD_ACTION_CHIPS.map(chip => (
                  <Pressable
                    accessibilityLabel={`添加${chip.label}`}
                    accessibilityRole="button"
                    hitSlop={COMPACT_HIT_SLOP}
                    key={chip.type}
                    onPress={() => handleAddAction(chip.type)}
                    style={({ pressed }) => [
                      styles.addActionChip,
                      {
                        backgroundColor: tokens.chipBg,
                        borderColor: tokens.chipBorder,
                      },
                      pressed && styles.pressed,
                    ]}
                    testID={`autowalk-add-${chip.type}`}
                  >
                    <Text style={[styles.addActionChipText, { color: tokens.ink }]}>
                      {`+ ${chip.label}`}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </ScrollView>
        ) : (
          <View style={styles.emptyRouteBox}>
            <Text style={[styles.emptyScriptText, { color: tokens.inkMuted }]}>暂无航点</Text>
          </View>
        )}

        <View
          style={[
            styles.drawerFooter,
            { borderTopColor: tokens.dividerColor },
          ]}
        >
          <View style={styles.footerMetaRow}>
            <Text style={[styles.footerMetaText, { color: tokens.inkMuted }]}>
              {`${route.waypoints.length}点 · ${routeDistanceM.toFixed(1)}m`}
            </Text>
            <View style={styles.footerModeRow}>
              <Pressable
                accessibilityLabel={LOOP_MODE_LABELS[route.loopMode]}
                accessibilityRole="button"
                hitSlop={COMPACT_HIT_SLOP}
                onPress={handleCycleLoopMode}
                style={[styles.footerModeChip, { backgroundColor: tokens.chipBg, borderColor: tokens.chipBorder }]}
                testID="autowalk-loop-mode"
              >
                <Text style={[styles.footerModeText, { color: tokens.ink }]}>
                  {LOOP_MODE_LABELS[route.loopMode]}
                </Text>
              </Pressable>
              <Pressable
                accessibilityLabel={FAILURE_POLICY_LABELS[route.failurePolicy]}
                accessibilityRole="button"
                hitSlop={COMPACT_HIT_SLOP}
                onPress={handleCycleFailurePolicy}
                style={[styles.footerModeChip, { backgroundColor: tokens.chipBg, borderColor: tokens.chipBorder }]}
                testID="autowalk-failure-policy"
              >
                <Text style={[styles.footerModeText, { color: tokens.ink }]}>
                  {FAILURE_POLICY_LABELS[route.failurePolicy]}
                </Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.footerBtnRow}>
            {onSave ? (
              <Pressable
                accessibilityLabel={offline ? '离线保存' : '保存'}
                accessibilityRole="button"
                hitSlop={GLOVE_HIT_SLOP}
                onPress={() => onSave(route)}
                style={({ pressed }) => [
                  styles.footerActionBtn,
                  {
                    backgroundColor: tokens.chipBg,
                    borderColor: tokens.borderStrongColor,
                    borderWidth: tokens.borderWidth,
                  },
                  pressed && styles.pressed,
                ]}
                testID="autowalk-save-route"
              >
                <Text style={[styles.footerActionBtnText, { color: tokens.ink }]}>
                  {offline ? '离线保存' : '保存'}
                </Text>
              </Pressable>
            ) : null}

            {onStartMission && !offline ? (
              <Pressable
                accessibilityLabel="出发"
                accessibilityRole="button"
                disabled={route.waypoints.length === 0}
                hitSlop={GLOVE_HIT_SLOP}
                onPress={() => onStartMission(route)}
                style={({ pressed }) => [
                  styles.footerActionBtn,
                  {
                    backgroundColor: tokens.fsdBlue,
                    borderColor: isDaylight ? '#0F172A' : tokens.fsdBlueBorder,
                    borderWidth: tokens.borderWidth,
                  },
                  route.waypoints.length === 0 && styles.dimmed,
                  pressed && styles.pressed,
                ]}
                testID="autowalk-start-mission"
              >
                <Text style={styles.finishBtnText}>出发</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 10,
  },
  recordBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  recordLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 5,
    minHeight: 34,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '800',
  },
  telemetryText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  loopBadge: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  loopBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  recordCenterGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  checkpointBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 44,
    minWidth: 74,
    borderRadius: 22,
    paddingHorizontal: 14,
  },
  checkpointBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '900',
  },
  quickCapsuleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 36,
    minWidth: 58,
    borderRadius: 18,
    paddingHorizontal: 10,
  },
  quickCapsuleText: {
    fontSize: 12,
    fontWeight: '700',
  },
  recordRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  secondaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
    minWidth: 50,
    borderRadius: 10,
    paddingHorizontal: 10,
  },
  secondaryBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  finishBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
    minWidth: 56,
    borderRadius: 10,
    paddingHorizontal: 14,
  },
  finishBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  drawerPanel: {
    width: 316,
    maxHeight: 460,
    borderRadius: 16,
    overflow: 'hidden',
  },
  syncBanner: {
    borderBottomWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  syncHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  syncBannerTitle: {
    fontSize: 12,
    fontWeight: '800',
  },
  syncMetaText: {
    fontSize: 11,
    fontWeight: '800',
  },
  syncNowBtn: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    minHeight: 28,
    justifyContent: 'center',
  },
  syncNowText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  waypointRail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 6,
  },
  waypointTab: {
    minWidth: 40,
    minHeight: 30,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  waypointTabText: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  drawerBody: {
    paddingHorizontal: 12,
    paddingBottom: 12,
    gap: 10,
  },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 4,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  wpIndexTag: {
    fontSize: 14,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  wpTitleInput: {
    flex: 1,
    fontSize: 14,
    fontWeight: '800',
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  headerActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerMiniBtn: {
    minHeight: 30,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerMiniBtnText: {
    fontSize: 11,
    fontWeight: '800',
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionLabel: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  choiceChip: {
    minHeight: 30,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceChipText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    width: '100%',
  },
  scriptHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scriptSectionTitle: {
    fontSize: 12.5,
    fontWeight: '800',
  },
  restoreBadge: {
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  restoreBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  emptyScriptText: {
    fontSize: 12,
    fontWeight: '600',
    paddingVertical: 6,
  },
  emptyRouteBox: {
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionList: {
    gap: 8,
  },
  actionCard: {
    borderRadius: 12,
    padding: 9,
    gap: 8,
  },
  actionCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  actionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  stepBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBadgeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '900',
  },
  actionTitle: {
    fontSize: 12,
    fontWeight: '800',
  },
  actionSummary: {
    fontSize: 11,
    fontWeight: '700',
  },
  actionControlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  iconMiniBtn: {
    width: 24,
    height: 24,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconMiniText: {
    fontSize: 12,
    fontWeight: '900',
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepperBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperBtnText: {
    fontSize: 15,
    fontWeight: '900',
  },
  stepperValue: {
    minWidth: 46,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  speakInput: {
    minHeight: 34,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
    fontSize: 12,
    fontWeight: '600',
  },
  addActionBlock: {
    gap: 6,
    paddingTop: 2,
  },
  addActionChip: {
    minHeight: 32,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addActionChipText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  drawerFooter: {
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  footerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  footerMetaText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  footerModeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  footerModeChip: {
    minHeight: 28,
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerModeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  footerBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  footerActionBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  footerActionBtnText: {
    fontSize: 12.5,
    fontWeight: '800',
  },
  textShadow: {
    textShadowColor: 'rgba(0, 0, 0, 0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  pressed: {
    opacity: 0.78,
  },
  dimmed: {
    opacity: 0.4,
  },
});
