import { useEffect, useState, type ComponentType } from 'react';
import { KeyboardAvoidingView, LayoutAnimation, Platform, Pressable, StyleSheet, View } from 'react-native';

function animateFoldTransition() {
  // Global LayoutAnimation.configureNext animates unrelated overlays/modals on Android Fabric;
  // keep mode drawer fold instantaneous.
}

import { Text, TextInput } from './AppText';
import type { ControlAccentTone } from '../features/control/controlPreferences';
import type { LingtuControlController } from '../features/control/useLingtuControl';
import {
  isAutonomousLingtuMode,
  LINGTU_MODE_LABELS,
  suggestDefaultMapName,
  type LingtuLocalizationTone,
  type LingtuRuntimeMode,
} from '../services/lingtuControl';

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

const DOCK_BG = 'rgba(20, 20, 22, 0.84)';
const DOCK_BORDER = 'rgba(255, 255, 255, 0.10)';
const DOCK_WELL = 'rgba(255, 255, 255, 0.08)';
const INK = '#FFFFFF';
const MUTED = 'rgba(255, 255, 255, 0.56)';
const GREEN = '#34D399';
const BLUE = '#60A5FA';
const AMBER = '#F59E0B';
const RED = '#EF4444';
const TEXT_SHADOW = {
  textShadowColor: 'rgba(0, 0, 0, 0.88)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 5,
} as const;

// Glove-friendly >=44dp effective hit targets without bloating visual chrome.
const MODE_PILL_HIT_SLOP = { top: 12, bottom: 12, left: 6, right: 6 } as const;
const MODE_ITEM_HIT_SLOP = { top: 12, bottom: 12, left: 10, right: 10 } as const;
const INLINE_ACTION_HIT_SLOP = { top: 12, bottom: 12, left: 10, right: 10 } as const;
const ESTOP_ACTION_HIT_SLOP = { top: 11, bottom: 11, left: 8, right: 8 } as const;

const SWITCHER_MODES: readonly LingtuRuntimeMode[] = ['teleop', 'map', 'nav', 'explore'];

const MODE_ICONS: Readonly<Record<LingtuRuntimeMode, string>> = {
  teleop: 'radio-button-on-outline',
  teleop_avoid: 'shield-checkmark-outline',
  map: 'map-outline',
  nav: 'navigate-outline',
  explore: 'compass-outline',
};

function locDotColor(tone?: LingtuLocalizationTone | null): string {
  if (tone === 'ok') return GREEN;
  if (tone === 'warn') return AMBER;
  if (tone === 'error') return RED;
  return 'rgba(255, 255, 255, 0.38)';
}

export type LingtuModePanelProps = Readonly<{
  controller: LingtuControlController;
  accentTone?: ControlAccentTone;
  defaultExpanded?: boolean;
  maxHeight?: number;
  onClose?: () => void;
}>;

export function LingtuModePanel({
  controller,
  accentTone = 'graphite',
  defaultExpanded = true,
}: LingtuModePanelProps) {
  const { state, localization, mapSave, busy, mapsLoading, pickingMap } = controller;
  const isReconnecting = Boolean(controller.reconnecting);
  const [mapNameDraft, setMapNameDraft] = useState(() => suggestDefaultMapName());
  const [saveInputOpen, setSaveInputOpen] = useState(false);
  const [confirmingEstopReset, setConfirmingEstopReset] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    if (state?.mapSaveAllowed && mapSave.phase === 'idle') {
      setMapNameDraft(prev => (prev.trim() ? prev : suggestDefaultMapName()));
    }
    if (!state?.mapSaveAllowed && mapSave.phase === 'idle') {
      setSaveInputOpen(false);
    }
  }, [mapSave.phase, state?.mapSaveAllowed]);

  const estopActive = typeof controller.estopActive === 'boolean'
    ? controller.estopActive
    : Boolean(state?.estopActive);
  const showEstopBanner = estopActive || Boolean(controller.estopUnconfirmed);
  const resetDisabled = busy || controller.canResetEstop === false;

  useEffect(() => {
    if (!showEstopBanner || resetDisabled) setConfirmingEstopReset(false);
  }, [resetDisabled, showEstopBanner]);

  const estopBanner = showEstopBanner ? (
    <View style={styles.estopChip} testID="lingtu-estop-banner">
      <View style={[styles.dot, { backgroundColor: RED }]} />
      <Text style={styles.estopText}>
        {confirmingEstopReset ? '确认解除急停' : estopActive ? '已急停' : '停止未确认'}
      </Text>
      {confirmingEstopReset ? (
        <>
          <Pressable
            accessibilityLabel="取消解除急停"
            accessibilityRole="button"
            disabled={busy}
            hitSlop={ESTOP_ACTION_HIT_SLOP}
            onPress={() => setConfirmingEstopReset(false)}
            style={({ pressed }) => [styles.miniGhostBtn, busy && styles.disabled, pressed && styles.pressed]}
            testID="lingtu-estop-reset-cancel"
          >
            <Text style={styles.miniGhostText}>取消</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="确认解除急停"
            accessibilityRole="button"
            disabled={resetDisabled}
            hitSlop={ESTOP_ACTION_HIT_SLOP}
            onPress={() => {
              setConfirmingEstopReset(false);
              void controller.resetEstop();
            }}
            style={({ pressed }) => [styles.estopConfirmBtn, resetDisabled && styles.disabled, pressed && styles.pressed]}
            testID="lingtu-estop-reset-confirm"
          >
            <Text style={styles.miniGhostText}>确认解除</Text>
          </Pressable>
        </>
      ) : (
        <>
          {!estopActive && controller.estopUnconfirmed ? (
            <Pressable
              accessibilityLabel="重试急停"
              accessibilityRole="button"
              hitSlop={ESTOP_ACTION_HIT_SLOP}
              onPress={() => { void controller.onEstop(); }}
              style={({ pressed }) => [styles.estopConfirmBtn, pressed && styles.pressed]}
              testID="lingtu-estop-retry"
            >
              <Text style={styles.miniGhostText}>重试</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityLabel="解除急停"
            accessibilityRole="button"
            disabled={resetDisabled}
            hitSlop={ESTOP_ACTION_HIT_SLOP}
            onPress={() => setConfirmingEstopReset(true)}
            style={({ pressed }) => [styles.miniGhostBtn, resetDisabled && styles.disabled, pressed && styles.pressed]}
            testID="lingtu-estop-reset"
          >
            <Text style={styles.miniGhostText}>解除</Text>
          </Pressable>
        </>
      )}
    </View>
  ) : null;

  if (!state) {
    if (!estopBanner) return null;
    return (
      <KeyboardAvoidingView
        behavior={Platform?.OS === 'ios' ? 'padding' : undefined}
        pointerEvents="box-none"
        style={styles.root}
        testID="lingtu-mode-panel"
      >
        {estopBanner}
      </KeyboardAvoidingView>
    );
  }

  const isBlue = accentTone === 'fsdBlue';
  const accentColor = isBlue ? BLUE : GREEN;
  const Icon = getIonicons();
  const visibleModes = SWITCHER_MODES.filter(mode => (
    state.availableModes.includes(mode)
    || (mode === 'teleop' && state.availableModes.includes('teleop_avoid'))
  ));
  const renderedModes = visibleModes.length > 0 ? visibleModes : SWITCHER_MODES;
  const inTeleop = state.mode === 'teleop' || state.mode === 'teleop_avoid';
  const avoidActive = state.mode === 'teleop_avoid';
  const estopUncertain = state.estopStateKnown === false || controller.estopUnconfirmed;
  const showAvoidToggle = !estopActive && !estopUncertain && inTeleop;
  const showSaveChip = state.mapSaveAllowed || mapSave.phase !== 'idle';
  const savingMap = mapSave.phase === 'saving';

  const isModeSelected = (mode: LingtuRuntimeMode) => (
    mode === 'teleop' ? inTeleop : state.mode === mode
  );
  const activeMode = renderedModes.find(isModeSelected) ?? renderedModes[0];
  const displayedModes = expanded ? renderedModes : (activeMode ? [activeMode] : renderedModes);

  const openMapPicker = () => {
    setSaveInputOpen(false);
    controller.setPickingMap(true);
    void controller.refreshMaps();
  };

  const handleModePress = (mode: LingtuRuntimeMode) => {
    if (busy || state.switching || estopActive || estopUncertain) return;
    if (isModeSelected(mode)) {
      if (renderedModes.length > 1) {
        animateFoldTransition();
        setExpanded(prev => !prev);
      }
      return;
    }
    setSaveInputOpen(false);
    animateFoldTransition();
    setExpanded(false);
    void controller.switchMode(mode);
  };

  const renderInlineChip = (mode: LingtuRuntimeMode) => {
    const selected = isModeSelected(mode);
    const showInlineAvoid = mode === 'teleop' && selected && showAvoidToggle;
    const showInlineMapLibrary = selected && !state.estopActive && !estopUncertain
      && (mode === 'teleop' || mode === 'explore' || (mode === 'map' && !saveInputOpen && !savingMap));
    const showInlineSave = mode === 'map' && (selected || mapSave.phase !== 'idle') && showSaveChip;
    const showInlineNav = mode === 'nav' && (selected || pickingMap);
    const showInlineExploreLoc = mode === 'explore' && selected && Boolean(localization?.label);
    const showInlineStop = selected && isAutonomousLingtuMode(mode) && !state.estopActive;
    if (!showInlineAvoid && !showInlineMapLibrary && !showInlineSave && !showInlineNav && !showInlineExploreLoc && !showInlineStop) return null;

    return (
      <>
        {/* Inline frameless 避障 toggle right beside 手动 */}
        {showInlineAvoid ? (
          <Pressable
            accessibilityLabel={avoidActive ? '关闭避障' : '开启避障'}
            accessibilityRole="switch"
            accessibilityState={{ checked: avoidActive, disabled: busy || state.switching }}
            disabled={busy || state.switching}
            hitSlop={INLINE_ACTION_HIT_SLOP}
            onPress={() => { void controller.toggleAvoid(); }}
            style={({ pressed }) => [
              styles.avoidInlineBtn,
              (busy || state.switching) && styles.disabled,
              pressed && styles.pressed,
            ]}
            testID="control-hud-lingtu-avoid"
          >
            <View
              style={[
                styles.dot,
                { backgroundColor: avoidActive ? GREEN : 'rgba(255, 255, 255, 0.36)' },
              ]}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.avoidInlineText,
                avoidActive && styles.avoidInlineTextActive,
              ]}
            >
              避障
            </Text>
          </Pressable>
        ) : null}

        {/* Direct frameless 地图库 / 3D 地图 entry during 手动 / 建图 / 探索 */}
        {showInlineMapLibrary ? (
          <Pressable
            accessibilityLabel={mode === 'explore' ? '打开地图' : '打开地图库'}
            accessibilityRole="button"
            accessibilityState={{ expanded: pickingMap, disabled: busy || mapsLoading }}
            disabled={busy || mapsLoading}
            hitSlop={INLINE_ACTION_HIT_SLOP}
            onPress={openMapPicker}
            style={({ pressed }) => [
              styles.avoidInlineBtn,
              (busy || mapsLoading) && styles.disabled,
              pressed && styles.pressed,
            ]}
            testID="lingtu-map-library-trigger"
          >
            {Icon ? (
              <Icon
                color={pickingMap ? INK : 'rgba(255, 255, 255, 0.72)'}
                name="map-outline"
                size={11}
              />
            ) : null}
            <Text
              numberOfLines={1}
              style={[
                styles.avoidInlineText,
                pickingMap && styles.avoidInlineTextActive,
              ]}
            >
              {mode === 'explore' ? '地图' : '地图库'}
            </Text>
          </Pressable>
        ) : null}

        {/* Inline 存图 / 保存进度 / 去导航 chip right beside 建图 */}
        {showInlineSave ? (
          savingMap ? (
            <View style={styles.actionChip} testID="lingtu-map-save-status">
              <Text numberOfLines={1} style={styles.actionChipText}>
                {mapSave.progress !== null
                  ? `${mapSave.stageLabel ?? '保存中'} ${mapSave.progress}%`
                  : (mapSave.stageLabel ?? '保存中')}
              </Text>
              <Pressable
                accessibilityLabel="取消保存地图"
                accessibilityRole="button"
                onPress={() => { void controller.cancelMapSave(); }}
                style={({ pressed }) => [styles.chipSubAction, pressed && styles.pressed]}
                testID="lingtu-map-save-cancel"
              >
                <Text style={styles.chipSubActionText}>取消</Text>
              </Pressable>
            </View>
          ) : mapSave.phase === 'saved' && mapSave.mapName ? (
            <View style={styles.actionChip} testID="lingtu-map-save-done-row">
              <View style={[styles.dot, { backgroundColor: GREEN }]} />
              <Text numberOfLines={1} style={styles.actionChipSavedText} testID="lingtu-map-save-status">已存</Text>
              <Pressable
                accessibilityLabel={`使用 ${mapSave.mapName} 导航`}
                accessibilityRole="button"
                disabled={busy}
                onPress={() => {
                  const target = mapSave.mapName;
                  controller.clearMapSave();
                  void controller.switchMode('nav', target);
                }}
                style={({ pressed }) => [styles.chipSubAction, pressed && styles.pressed]}
                testID="lingtu-map-save-go-nav"
              >
                <Text style={styles.chipSubActionText}>去导航</Text>
              </Pressable>
              <Pressable
                accessibilityLabel="关闭已保存提示"
                accessibilityRole="button"
                onPress={() => controller.clearMapSave()}
                style={({ pressed }) => [styles.iconCloseBtn, pressed && styles.pressed]}
                testID="lingtu-map-save-dismiss"
              >
                <Text style={styles.iconCloseText}>✕</Text>
              </Pressable>
            </View>
          ) : mapSave.phase === 'unknown' || mapSave.phase === 'failed' ? (
            <View style={styles.actionChip} testID="lingtu-map-save-status">
              <View style={[styles.dot, { backgroundColor: mapSave.phase === 'failed' ? RED : AMBER }]} />
              <Text numberOfLines={1} style={styles.actionChipText}>
                {mapSave.phase === 'unknown' ? '结果未知' : (mapSave.error ?? '保存失败')}
              </Text>
              <Pressable
                accessibilityLabel="清除保存提示"
                accessibilityRole="button"
                onPress={() => controller.clearMapSave()}
                style={({ pressed }) => [styles.chipSubAction, pressed && styles.pressed]}
                testID="lingtu-map-save-dismiss"
              >
                <Text style={styles.chipSubActionText}>知道了</Text>
              </Pressable>
            </View>
          ) : saveInputOpen && state.mapSaveAllowed ? (
            <View style={styles.inlineSaveForm} testID="lingtu-map-save-section">
              <TextInput
                accessibilityLabel="地图名称"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy}
                onChangeText={setMapNameDraft}
                onSubmitEditing={() => {
                  if (busy || !state.mapSaveAllowed) return;
                  setSaveInputOpen(false);
                  void controller.saveMap(mapNameDraft);
                }}
                placeholder="地图名称"
                placeholderTextColor="rgba(255, 255, 255, 0.45)"
                returnKeyType="done"
                style={styles.saveInput}
                testID="lingtu-map-save-input"
                value={mapNameDraft}
              />
              <Pressable
                accessibilityLabel="保存当前地图"
                accessibilityRole="button"
                disabled={busy || !state.mapSaveAllowed}
                onPress={() => {
                  setSaveInputOpen(false);
                  void controller.saveMap(mapNameDraft);
                }}
                style={({ pressed }) => [
                  styles.saveSubmitBtn,
                  isBlue && { backgroundColor: '#3E6AE1' },
                  (busy || !state.mapSaveAllowed) && styles.disabled,
                  pressed && styles.pressed,
                ]}
                testID="lingtu-map-save-submit"
              >
                <Text style={[styles.saveSubmitText, isBlue && { color: '#FFFFFF' }]}>保存</Text>
              </Pressable>
              <Pressable
                accessibilityLabel="收起存图"
                accessibilityRole="button"
                onPress={() => setSaveInputOpen(false)}
                style={({ pressed }) => [styles.iconCloseBtn, pressed && styles.pressed]}
                testID="lingtu-map-save-close"
              >
                <Text style={styles.iconCloseText}>✕</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              accessibilityLabel="保存当前地图"
              accessibilityRole="button"
              disabled={busy || !state.mapSaveAllowed}
              hitSlop={INLINE_ACTION_HIT_SLOP}
              onPress={() => setSaveInputOpen(true)}
              style={({ pressed }) => [
                styles.actionChip,
                (busy || !state.mapSaveAllowed) && styles.disabled,
                pressed && styles.pressed,
              ]}
              testID="lingtu-map-save-trigger"
            >
              <View style={[styles.dot, { backgroundColor: locDotColor(localization?.tone) }]} />
              <Text numberOfLines={1} style={styles.actionChipText}>
                {localization?.label && localization.tone !== 'ok' ? `${localization.label} · 存图` : '存图'}
              </Text>
            </Pressable>
          )
        ) : null}

        {/* Inline map selector chip right beside 导航 */}
        {showInlineNav ? (
          <Pressable
            accessibilityLabel="选择导航地图"
            accessibilityRole="button"
            disabled={busy || mapsLoading}
            hitSlop={INLINE_ACTION_HIT_SLOP}
            onPress={openMapPicker}
            style={({ pressed }) => [
              styles.actionChip,
              pickingMap && styles.actionChipActive,
              pressed && styles.pressed,
            ]}
            testID="lingtu-map-picker-toggle"
          >
            <View style={[styles.dot, { backgroundColor: locDotColor(localization?.tone) }]} />
            <Text numberOfLines={1} style={styles.actionChipText}>
              {state.activeMap ? state.activeMap : '选图'}
            </Text>
          </Pressable>
        ) : null}

        {/* Inline localization chip right beside 探索 */}
        {showInlineExploreLoc && localization ? (
          <View style={styles.actionChip} testID="lingtu-localization-label">
            <View style={[styles.dot, { backgroundColor: locDotColor(localization.tone) }]} />
            <Text numberOfLines={1} style={styles.actionChipText}>{localization.label}</Text>
          </View>
        ) : null}

        {/* Normal non-emergency stop task chip during active autonomous nav/explore */}
        {showInlineStop ? (
          <Pressable
            accessibilityLabel="结束任务"
            accessibilityRole="button"
            disabled={busy || state.switching}
            hitSlop={INLINE_ACTION_HIT_SLOP}
            onPress={() => { void controller.stopMode(); }}
            style={({ pressed }) => [
              styles.actionChip,
              (busy || state.switching) && styles.disabled,
              pressed && styles.pressed,
            ]}
            testID="lingtu-mode-stop"
          >
            <Text numberOfLines={1} style={styles.actionChipText}>结束任务</Text>
          </Pressable>
        ) : null}
      </>
    );
  };

  const reconnectingBadge = isReconnecting ? (
    <View
      accessibilityLabel="重连中"
      style={styles.reconnectingBadge}
      testID="lingtu-reconnecting-badge"
    >
      <View style={[styles.dot, { backgroundColor: AMBER }]} />
      <Text numberOfLines={1} style={styles.reconnectingText}>重连中</Text>
    </View>
  ) : null;

  return (
    <KeyboardAvoidingView
      behavior={Platform?.OS === 'ios' ? 'padding' : undefined}
      pointerEvents="box-none"
      style={styles.root}
      testID="lingtu-mode-panel"
    >
      {/* E-STOP 2-step confirmation / unconfirmed recovery chip */}
      {estopBanner}

      {/* Horizontal Slide-Out Mode Strip (collapsed = flush-left tick + inline chip; expanded = frameless horizontal strip) */}
      <View pointerEvents="box-none" style={styles.railCol}>
        {expanded ? (
          <View pointerEvents="box-none" style={styles.railRowWrap}>
            <View pointerEvents="box-none" style={styles.railExpandedPill}>
              {renderedModes.map(mode => {
                const selected = isModeSelected(mode);
                return (
                  <Pressable
                    key={mode}
                    accessibilityLabel={`切换${LINGTU_MODE_LABELS[mode]}`}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: busy || state.switching, selected }}
                    disabled={busy || state.switching}
                    hitSlop={MODE_PILL_HIT_SLOP}
                    onPress={() => handleModePress(mode)}
                    style={({ pressed }) => [
                      styles.modePillItem,
                      selected && styles.modePillItemActive,
                      (busy || state.switching) && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                    testID={`lingtu-mode-btn-${mode}`}
                  >
                    {Icon ? (
                      <Icon
                        color={selected ? INK : MUTED}
                        name={MODE_ICONS[mode]}
                        size={11.5}
                      />
                    ) : null}
                    <Text numberOfLines={1} style={[styles.modeText, selected && styles.modeTextActive]}>
                      {LINGTU_MODE_LABELS[mode]}
                    </Text>
                  </Pressable>
                );
              })}
              {renderedModes.length > 1 ? (
                <Pressable
                  accessibilityLabel="收起导航栏"
                  accessibilityRole="button"
                  hitSlop={INLINE_ACTION_HIT_SLOP}
                  onPress={() => {
                    animateFoldTransition();
                    setExpanded(false);
                  }}
                  style={({ pressed }) => [styles.railCollapseBtn, pressed && styles.pressed]}
                  testID="lingtu-rail-collapse"
                >
                  <Text style={styles.modeChevron}>‹</Text>
                </Pressable>
              ) : null}
              {reconnectingBadge}
            </View>
            {activeMode ? (
              <View pointerEvents="box-none" style={styles.railRow}>
                {renderInlineChip(activeMode)}
              </View>
            ) : null}
          </View>
        ) : displayedModes.map(mode => {
          const selected = isModeSelected(mode);
          return (
            <View key={mode} pointerEvents="box-none" style={styles.railRowWrap}>
              <View pointerEvents="box-none" style={styles.railRow}>
                <Pressable
                  accessibilityLabel={`切换${LINGTU_MODE_LABELS[mode]}`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy || state.switching, selected }}
                  disabled={busy || state.switching}
                  hitSlop={MODE_ITEM_HIT_SLOP}
                  onPress={() => handleModePress(mode)}
                  style={({ pressed }) => [
                    styles.modeItem,
                    (busy || state.switching) && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                  testID={`lingtu-mode-btn-${mode}`}
                >
                  <View
                    style={[
                      styles.tickBar,
                      selected
                        ? { backgroundColor: accentColor }
                        : styles.tickBarIdle,
                    ]}
                  />
                  {Icon ? (
                    <Icon
                      color={selected ? INK : MUTED}
                      name={MODE_ICONS[mode]}
                      size={11.5}
                    />
                  ) : null}
                  <Text numberOfLines={1} style={[styles.modeText, selected && styles.modeTextActive]}>
                    {LINGTU_MODE_LABELS[mode]}
                  </Text>
                  {selected && renderedModes.length > 1 ? (
                    <Text style={styles.modeChevron}>▸</Text>
                  ) : null}
                </Pressable>
                {reconnectingBadge}
                {renderInlineChip(mode)}
              </View>
            </View>
          );
        })}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'flex-start',
    gap: 6,
  },
  railCol: {
    alignItems: 'flex-start',
    gap: 5,
  },
  railRowWrap: {
    alignItems: 'flex-start',
    gap: 5,
  },
  railRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 7,
  },
  railExpandedPill: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  modePillItem: {
    alignItems: 'center',
    borderRadius: 6,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2.5,
  },
  modePillItemActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.20)',
  },
  railCollapseBtn: {
    alignItems: 'center',
    borderRadius: 6,
    justifyContent: 'center',
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  modeItem: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    paddingLeft: 5,
    paddingVertical: 1,
  },
  tickBar: {
    borderRadius: 99,
    bottom: 2,
    left: 0,
    position: 'absolute',
    top: 2,
    width: 2,
  },
  tickBarIdle: {
    backgroundColor: 'rgba(255, 255, 255, 0.20)',
  },
  modeText: {
    color: MUTED,
    fontSize: 12.5,
    fontWeight: '500',
    letterSpacing: 0.3,
    ...TEXT_SHADOW,
  },
  modeTextActive: {
    color: INK,
    fontWeight: '700',
  },
  modeChevron: {
    color: MUTED,
    fontSize: 9.5,
    marginLeft: -1,
    ...TEXT_SHADOW,
  },
  avoidInlineBtn: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 3,
    paddingVertical: 1.5,
  },
  avoidInlineText: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 11.5,
    fontWeight: '500',
    ...TEXT_SHADOW,
  },
  avoidInlineTextActive: {
    color: INK,
    fontWeight: '600',
  },
  dot: {
    borderRadius: 3,
    height: 5,
    width: 5,
  },
  actionChip: {
    alignItems: 'center',
    backgroundColor: DOCK_BG,
    borderColor: DOCK_BORDER,
    borderRadius: 7,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    height: 22,
    maxWidth: 140,
    paddingHorizontal: 8,
  },
  actionChipActive: {
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  actionChipText: {
    color: '#F2F2F2',
    flexShrink: 1,
    fontSize: 10.5,
    fontWeight: '600',
  },
  actionChipSavedText: {
    color: GREEN,
    fontSize: 10.5,
    fontWeight: '600',
  },
  chipSubAction: {
    backgroundColor: DOCK_WELL,
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  chipSubActionText: {
    color: INK,
    fontSize: 10,
    fontWeight: '600',
  },
  inlineSaveForm: {
    alignItems: 'center',
    backgroundColor: DOCK_BG,
    borderColor: DOCK_BORDER,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    padding: 3,
    width: 204,
  },
  saveInput: {
    backgroundColor: DOCK_WELL,
    borderRadius: 6,
    color: INK,
    flex: 1,
    fontSize: 11,
    height: 24,
    includeFontPadding: false,
    paddingHorizontal: 7,
    paddingVertical: 0,
    textAlignVertical: 'center',
  },
  saveSubmitBtn: {
    alignItems: 'center',
    backgroundColor: '#F2F2F2',
    borderRadius: 6,
    height: 24,
    justifyContent: 'center',
    paddingHorizontal: 9,
  },
  saveSubmitText: {
    color: '#141414',
    fontSize: 10.5,
    fontWeight: '700',
  },
  iconCloseBtn: {
    alignItems: 'center',
    height: 22,
    justifyContent: 'center',
    width: 20,
  },
  iconCloseText: {
    color: 'rgba(255, 255, 255, 0.56)',
    fontSize: 10.5,
    fontWeight: '600',
  },
  estopChip: {
    alignItems: 'center',
    backgroundColor: 'rgba(127, 29, 29, 0.88)',
    borderColor: 'rgba(239, 68, 68, 0.45)',
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
  },
  estopText: {
    color: '#FCA5A5',
    fontSize: 10.5,
    fontWeight: '700',
  },
  miniGhostBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 5,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  estopConfirmBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.62)',
    borderRadius: 5,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  miniGhostText: {
    color: INK,
    fontSize: 10,
    fontWeight: '600',
  },
  reconnectingBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.22)',
    borderColor: 'rgba(245, 158, 11, 0.45)',
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    height: 20,
    paddingHorizontal: 6,
  },
  reconnectingText: {
    color: '#FCD34D',
    fontSize: 10,
    fontWeight: '700',
    ...TEXT_SHADOW,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.72,
  },
});
