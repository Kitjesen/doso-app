import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from './AppText';
import type { ControlAccentTone } from '../features/control/controlPreferences';
import type { UwbFollowController } from '../features/control/useUwbFollow';
import {
  formatUwbAngleText,
  UWB_FOLLOW_MODE_LABELS,
  UWB_FOLLOW_MODES,
} from '../services/uwbFollow';

const PANEL_BG = 'rgba(24, 24, 24, 0.96)';
const WELL_BG = '#222222';
const ACTIVE_GRAPHITE_BG = '#323232';
const ACTIVE_BLUE_BG = '#3E6AE1';
const PANEL_BORDER = 'rgba(255, 255, 255, 0.10)';
const SUBTLE_BORDER = 'rgba(255, 255, 255, 0.08)';
const INK = '#F2F2F2';
const MUTED = '#9A9A9A';
const GREEN = '#34D399';
const AMBER = '#F59E0B';
const RED = '#EF4444';

export type UwbFollowPanelProps = Readonly<{
  controller: UwbFollowController;
  accentTone?: ControlAccentTone;
  maxHeight?: number;
  onClose: () => void;
}>;

export function UwbFollowPanel({
  controller,
  accentTone = 'graphite',
  maxHeight = 320,
  onClose,
}: UwbFollowPanelProps) {
  const { state, busy, selectedMode } = controller;
  if (!state) return null;

  const isBlue = accentTone === 'fsdBlue';
  const activeBg = isBlue ? ACTIVE_BLUE_BG : ACTIVE_GRAPHITE_BG;
  const activeBorder = isBlue ? 'rgba(147, 197, 253, 0.56)' : 'rgba(255, 255, 255, 0.30)';

  const statusColor = !state.uwbConnected
    ? RED
    : state.enabled
      ? (state.signalFresh ? (isBlue ? '#60A5FA' : GREEN) : AMBER)
      : state.signalFresh
        ? GREEN
        : MUTED;

  const statusText = !state.uwbConnected
    ? '未插模块'
    : state.enabled
      ? (state.signalFresh ? '跟随中' : '等待信号')
      : state.state === 'preempted'
        ? '已被接管'
        : state.signalFresh
          ? '信号就绪'
          : '待命';

  const distText = state.distanceM !== null ? `${state.distanceM.toFixed(2)} m` : '--';
  const angleText = formatUwbAngleText(state.angleDeg);
  // Map [-60, +60] deg onto [6%, 94%] horizontal indicator bar.
  const clampedAngle = state.angleDeg !== null ? Math.max(-60, Math.min(60, state.angleDeg)) : 0;
  const markerLeftPct = 50 + (clampedAngle / 60) * 44;

  return (
    <View style={[styles.card, { maxHeight }]} testID="uwb-follow-panel">
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
          <Text numberOfLines={1} style={styles.title}>UWB 跟随</Text>
          <Text numberOfLines={1} style={styles.badge}>{statusText}</Text>
        </View>
        <Pressable
          accessibilityLabel="关闭UWB跟随面板"
          accessibilityRole="button"
          onPress={onClose}
          style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          testID="uwb-follow-panel-close"
        >
          <Ionicons color={MUTED} name="close" size={16} />
        </Pressable>
      </View>

      <View style={styles.metricsBox}>
        <View style={styles.metricRow}>
          <View style={styles.metricItem}>
            <Text style={styles.metricLabel}>距离</Text>
            <Text style={styles.metricValue} testID="uwb-follow-distance">{distText}</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricItem}>
            <Text style={styles.metricLabel}>方位</Text>
            <Text style={styles.metricValue} testID="uwb-follow-angle">{angleText}</Text>
          </View>
        </View>
        <View style={styles.bearingTrack}>
          <View style={styles.bearingCenterTick} />
          {state.signalFresh ? (
            <View
              style={[
                styles.bearingDot,
                {
                  left: `${markerLeftPct}%`,
                  backgroundColor: isBlue ? '#60A5FA' : GREEN,
                },
              ]}
            />
          ) : null}
        </View>
        <View style={styles.bearingLabels}>
          <Text style={styles.bearingEnd}>左 60°</Text>
          <Text style={styles.bearingEnd}>正前</Text>
          <Text style={styles.bearingEnd}>右 60°</Text>
        </View>
      </View>

      {state.lastError ? (
        <Text numberOfLines={2} style={styles.errorText} testID="uwb-follow-error">
          {state.lastError}
        </Text>
      ) : null}

      <View style={styles.modeGrid}>
        {UWB_FOLLOW_MODES.map(mode => {
          const selected = selectedMode === mode;
          return (
            <Pressable
              key={mode}
              accessibilityLabel={`选择${UWB_FOLLOW_MODE_LABELS[mode]}`}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy, selected }}
              disabled={busy}
              onPress={() => {
                controller.setSelectedMode(mode);
                if (state.enabled && state.mode !== mode) {
                  void controller.startFollow(mode);
                }
              }}
              style={({ pressed }) => [
                styles.modeBtn,
                selected && { backgroundColor: activeBg, borderColor: activeBorder },
                busy && styles.disabled,
                pressed && styles.pressed,
              ]}
              testID={`uwb-follow-mode-${mode}`}
            >
              <Text numberOfLines={1} style={[styles.modeBtnText, selected && styles.modeBtnTextActive]}>
                {UWB_FOLLOW_MODE_LABELS[mode]}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.actionRow}>
        {state.enabled ? (
          <Pressable
            accessibilityLabel="停止UWB跟随"
            accessibilityRole="button"
            disabled={busy}
            onPress={() => { void controller.stopFollow(); }}
            style={({ pressed }) => [styles.stopBtn, busy && styles.disabled, pressed && styles.pressed]}
            testID="uwb-follow-stop"
          >
            <Ionicons color="#FCA5A5" name="stop-circle-outline" size={15} />
            <Text style={styles.stopBtnText}>停止跟随</Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityLabel="开启UWB跟随"
            accessibilityRole="button"
            disabled={busy || !state.uwbConnected}
            onPress={() => { void controller.startFollow(selectedMode); }}
            style={({ pressed }) => [
              styles.startBtn,
              { backgroundColor: isBlue ? ACTIVE_BLUE_BG : '#1F7A54' },
              (busy || !state.uwbConnected) && styles.disabled,
              pressed && styles.pressed,
            ]}
            testID="uwb-follow-start"
          >
            <Ionicons color="#FFFFFF" name="walk-outline" size={15} />
            <Text style={styles.startBtnText}>开启跟随</Text>
          </Pressable>
        )}

        <Pressable
          accessibilityLabel="正前方1米校零"
          accessibilityRole="button"
          disabled={busy || state.enabled || !state.signalFresh}
          onPress={() => { void controller.calibrate(); }}
          style={({ pressed }) => [
            styles.calBtn,
            (busy || state.enabled || !state.signalFresh) && styles.disabled,
            pressed && styles.pressed,
          ]}
          testID="uwb-follow-calibrate"
        >
          <Text numberOfLines={1} style={styles.calBtnText}>1m 校零</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: PANEL_BG,
    borderColor: PANEL_BORDER,
    borderRadius: 14,
    borderWidth: 1,
    gap: 9,
    minWidth: 238,
    maxWidth: 276,
    padding: 12,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: 6,
  },
  statusDot: {
    borderRadius: 4,
    height: 7,
    width: 7,
  },
  title: {
    color: INK,
    fontSize: 13,
    fontWeight: '700',
  },
  badge: {
    backgroundColor: WELL_BG,
    borderColor: SUBTLE_BORDER,
    borderRadius: 6,
    borderWidth: 1,
    color: '#D4D4D4',
    fontSize: 11,
    fontWeight: '600',
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  closeBtn: {
    alignItems: 'center',
    borderRadius: 8,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  metricsBox: {
    backgroundColor: WELL_BG,
    borderColor: SUBTLE_BORDER,
    borderRadius: 10,
    borderWidth: 1,
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  metricRow: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  metricItem: {
    alignItems: 'center',
    flex: 1,
    gap: 2,
  },
  metricDivider: {
    backgroundColor: SUBTLE_BORDER,
    height: 24,
    width: 1,
  },
  metricLabel: {
    color: MUTED,
    fontSize: 10.5,
    fontWeight: '500',
  },
  metricValue: {
    color: INK,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
  },
  bearingTrack: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 4,
    height: 6,
    justifyContent: 'center',
    position: 'relative',
  },
  bearingCenterTick: {
    backgroundColor: 'rgba(255, 255, 255, 0.30)',
    height: 8,
    left: '50%',
    position: 'absolute',
    width: 1,
  },
  bearingDot: {
    borderRadius: 5,
    height: 10,
    marginLeft: -5,
    position: 'absolute',
    width: 10,
  },
  bearingLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  bearingEnd: {
    color: MUTED,
    fontSize: 9.5,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 11,
    lineHeight: 15,
  },
  modeGrid: {
    flexDirection: 'row',
    gap: 6,
  },
  modeBtn: {
    alignItems: 'center',
    backgroundColor: WELL_BG,
    borderColor: SUBTLE_BORDER,
    borderRadius: 9,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 33,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  modeBtnText: {
    color: '#D4D4D4',
    fontSize: 12,
    fontWeight: '600',
  },
  modeBtnTextActive: {
    color: '#FFFFFF',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 6,
  },
  startBtn: {
    alignItems: 'center',
    borderRadius: 9,
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
    minHeight: 36,
    paddingHorizontal: 10,
  },
  startBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  stopBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.22)',
    borderColor: 'rgba(239, 68, 68, 0.45)',
    borderRadius: 9,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
    minHeight: 36,
    paddingHorizontal: 10,
  },
  stopBtnText: {
    color: '#FCA5A5',
    fontSize: 12.5,
    fontWeight: '700',
  },
  calBtn: {
    alignItems: 'center',
    backgroundColor: WELL_BG,
    borderColor: SUBTLE_BORDER,
    borderRadius: 9,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 36,
    paddingHorizontal: 10,
  },
  calBtnText: {
    color: INK,
    fontSize: 11.5,
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.42,
  },
  pressed: {
    opacity: 0.78,
  },
});
