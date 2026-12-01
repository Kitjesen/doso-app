import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from './AppText';
import type { ControlAccentTone } from '../features/control/controlPreferences';
import type { LingtuControlController } from '../features/control/useLingtuControl';
import {
  isAutonomousLingtuMode,
  LINGTU_MODE_LABELS,
  type LingtuRuntimeMode,
} from '../services/lingtuControl';

const PANEL_BG = 'rgba(24, 24, 24, 0.96)';
const WELL_BG = '#222222';
const ACTIVE_GRAPHITE_BG = '#323232';
const ACTIVE_BLUE_BG = '#3E6AE1';
const PANEL_BORDER = 'rgba(255, 255, 255, 0.10)';
const SUBTLE_BORDER = 'rgba(255, 255, 255, 0.08)';
const INK = '#F2F2F2';
const MUTED = '#9A9A9A';
const RED = '#EF4444';
const GREEN = '#34D399';

export type LingtuModePanelProps = Readonly<{
  controller: LingtuControlController;
  accentTone?: ControlAccentTone;
  maxHeight?: number;
  onClose: () => void;
}>;

export function LingtuModePanel({
  controller,
  accentTone = 'graphite',
  maxHeight = 320,
  onClose,
}: LingtuModePanelProps) {
  const { state, busy, maps, mapsLoading, pickingMap } = controller;
  if (!state) return null;

  const isBlue = accentTone === 'fsdBlue';
  const activeBg = isBlue ? ACTIVE_BLUE_BG : ACTIVE_GRAPHITE_BG;
  const activeBorder = isBlue ? 'rgba(147, 197, 253, 0.56)' : 'rgba(255, 255, 255, 0.30)';
  const canStop = isAutonomousLingtuMode(state.mode) || state.mode === 'map';

  const handleModePress = (mode: LingtuRuntimeMode) => {
    if (busy || state.switching) return;
    if (mode === state.mode && mode !== 'nav') return;
    void controller.switchMode(mode);
  };

  return (
    <View style={[styles.card, { maxHeight }]} testID="lingtu-mode-panel">
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View
            style={[
              styles.statusDot,
              {
                backgroundColor: state.estopActive
                  ? RED
                  : canStop
                    ? (isBlue ? '#60A5FA' : GREEN)
                    : GREEN,
              },
            ]}
          />
          <Text numberOfLines={1} style={styles.title}>导航模式</Text>
          <Text numberOfLines={1} style={[styles.badge, state.estopActive && styles.badgeDanger]}>
            {busy || state.switching ? '切换中' : controller.modeLabel}
          </Text>
        </View>
        <Pressable
          accessibilityLabel="关闭导航模式"
          accessibilityRole="button"
          onPress={onClose}
          style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          testID="lingtu-mode-panel-close"
        >
          <Ionicons color={MUTED} name="close" size={16} />
        </Pressable>
      </View>

      {state.estopActive ? (
        <View style={styles.estopRow} testID="lingtu-estop-banner">
          <Text style={styles.estopText}>已急停</Text>
          <Pressable
            accessibilityLabel="解除急停"
            accessibilityRole="button"
            disabled={busy}
            onPress={() => { void controller.resetEstop(); }}
            style={({ pressed }) => [styles.estopResetBtn, busy && styles.disabled, pressed && styles.pressed]}
            testID="lingtu-estop-reset"
          >
            <Text style={styles.estopResetText}>解除急停</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.modeGrid}>
        {state.availableModes.map(mode => {
          const selected = state.mode === mode;
          return (
            <Pressable
              key={mode}
              accessibilityLabel={`切换${LINGTU_MODE_LABELS[mode]}`}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || state.switching, selected }}
              disabled={busy || state.switching}
              onPress={() => handleModePress(mode)}
              style={({ pressed }) => [
                styles.modeBtn,
                selected && { backgroundColor: activeBg, borderColor: activeBorder },
                (busy || state.switching) && styles.disabled,
                pressed && styles.pressed,
              ]}
              testID={`lingtu-mode-btn-${mode}`}
            >
              <Text numberOfLines={1} style={[styles.modeBtnText, selected && styles.modeBtnTextActive]}>
                {LINGTU_MODE_LABELS[mode]}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {canStop ? (
        <Pressable
          accessibilityLabel="停止自主任务"
          accessibilityRole="button"
          disabled={busy}
          onPress={() => { void controller.stopMode(); }}
          style={({ pressed }) => [styles.stopBtn, busy && styles.disabled, pressed && styles.pressed]}
          testID="lingtu-mode-stop"
        >
          <Ionicons color="#FCA5A5" name="stop-circle-outline" size={15} />
          <Text style={styles.stopBtnText}>停止</Text>
        </Pressable>
      ) : null}

      {(state.activeMap || state.mode === 'nav' || pickingMap) ? (
        <View style={styles.mapSection}>
          <View style={styles.mapHeader}>
            <Text numberOfLines={1} style={styles.mapLabel}>
              {state.activeMap ? `地图：${state.activeMap}` : '选择地图'}
            </Text>
            <Pressable
              accessibilityLabel="切换地图"
              accessibilityRole="button"
              disabled={busy || mapsLoading}
              onPress={() => {
                const next = !pickingMap;
                controller.setPickingMap(next);
                if (next) void controller.refreshMaps();
              }}
              style={({ pressed }) => [styles.mapToggleBtn, pressed && styles.pressed]}
              testID="lingtu-map-picker-toggle"
            >
              <Text style={styles.mapToggleText}>{pickingMap ? '收起' : '换图'}</Text>
            </Pressable>
          </View>

          {pickingMap ? (
            <ScrollView style={styles.mapList} showsVerticalScrollIndicator={false}>
              {mapsLoading ? (
                <Text style={styles.mapEmpty}>加载中</Text>
              ) : maps.length === 0 ? (
                <Text style={styles.mapEmpty}>暂无地图</Text>
              ) : (
                maps.map(name => {
                  const selected = state.activeMap === name;
                  return (
                    <Pressable
                      key={name}
                      accessibilityLabel={`选择地图 ${name}`}
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => { void controller.switchMode('nav', name); }}
                      style={({ pressed }) => [
                        styles.mapItem,
                        selected && { backgroundColor: activeBg, borderColor: activeBorder },
                        pressed && styles.pressed,
                      ]}
                      testID={`lingtu-map-item-${name}`}
                    >
                      <Text numberOfLines={1} style={[styles.mapItemText, selected && styles.modeBtnTextActive]}>
                        {name}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: PANEL_BG,
    borderColor: PANEL_BORDER,
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
    padding: 12,
    width: 264,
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
    borderRadius: 3.5,
    height: 7,
    width: 7,
  },
  title: {
    color: INK,
    fontSize: 13,
    fontWeight: '700',
  },
  badge: {
    color: MUTED,
    fontSize: 11.5,
    fontWeight: '600',
  },
  badgeDanger: {
    color: '#FCA5A5',
  },
  closeBtn: {
    alignItems: 'center',
    borderRadius: 8,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  estopRow: {
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderColor: 'rgba(239, 68, 68, 0.42)',
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  estopText: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '700',
  },
  estopResetBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 7,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  estopResetText: {
    color: INK,
    fontSize: 11.5,
    fontWeight: '600',
  },
  modeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  modeBtn: {
    alignItems: 'center',
    backgroundColor: WELL_BG,
    borderColor: SUBTLE_BORDER,
    borderRadius: 9,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  modeBtnText: {
    color: '#D4D4D4',
    fontSize: 12,
    fontWeight: '600',
  },
  modeBtnTextActive: {
    color: '#FFFFFF',
  },
  stopBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.18)',
    borderColor: 'rgba(239, 68, 68, 0.40)',
    borderRadius: 9,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: 12,
  },
  stopBtnText: {
    color: '#FCA5A5',
    fontSize: 12.5,
    fontWeight: '700',
  },
  mapSection: {
    borderTopColor: SUBTLE_BORDER,
    borderTopWidth: 1,
    gap: 6,
    paddingTop: 8,
  },
  mapHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  mapLabel: {
    color: MUTED,
    flexShrink: 1,
    fontSize: 11.5,
    fontWeight: '500',
  },
  mapToggleBtn: {
    backgroundColor: WELL_BG,
    borderColor: SUBTLE_BORDER,
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  mapToggleText: {
    color: INK,
    fontSize: 11,
    fontWeight: '600',
  },
  mapList: {
    maxHeight: 116,
  },
  mapItem: {
    backgroundColor: WELL_BG,
    borderColor: SUBTLE_BORDER,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  mapItemText: {
    color: '#D4D4D4',
    fontSize: 12,
    fontWeight: '500',
  },
  mapEmpty: {
    color: MUTED,
    fontSize: 11.5,
    paddingVertical: 6,
    textAlign: 'center',
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.78,
  },
});
