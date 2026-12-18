import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { Text } from './AppText';
import {
  getControlThemeTokens,
  type ControlThemeTokens,
  type ControlVisualTheme,
} from '../features/control/controlTheme';
import {
  buildSemanticGuideBarViewModel,
  DEFAULT_ESCORT_PACING_CONFIG,
  formatDistanceCompact,
  type EscortPacingConfig,
  type EscortPacingState,
  type EscortPacingTone,
  type GuideClarificationCandidate,
  type GuideClarificationPrompt,
  type GuideMode,
  type GuideStage,
  type SocialYieldState,
} from '../services/lingtuSemanticGuide';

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

// Glove-friendly >=44dp effective hit targets without bloating compact HUD chrome.
const ACTION_HIT_SLOP = { top: 8, bottom: 8, left: 6, right: 6 } as const;
const CANDIDATE_HIT_SLOP = { top: 4, bottom: 4, left: 4, right: 4 } as const;
const CANCEL_CONFIRM_RESET_MS = 3_000;

const TEXT_SHADOW = {
  textShadowColor: 'rgba(0, 0, 0, 0.85)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 4,
} as const;

function resolveToneColor(tone: EscortPacingTone, tokens: ControlThemeTokens): string {
  if (tone === 'warn') return tokens.warn;
  if (tone === 'accent') return tokens.fsdBlue;
  return tokens.safe;
}

function resolveYieldPalette(tokens: ControlThemeTokens): Readonly<{
  bg: string;
  border: string;
  dot: string;
  ink: string;
  detailInk: string;
  bubbleBg: string;
  bubbleBorder: string;
}> {
  if (tokens.paletteMode === 'daylight') {
    return {
      bg: '#FEF3C7',
      border: '#B45309',
      dot: '#B45309',
      ink: '#78350F',
      detailInk: '#0E7490',
      bubbleBg: '#F8FAFC',
      bubbleBorder: '#0F172A',
    };
  }
  return {
    bg: 'rgba(245, 158, 11, 0.18)',
    border: 'rgba(245, 158, 11, 0.56)',
    dot: '#F59E0B',
    ink: '#FDE68A',
    detailInk: '#67E8F9',
    bubbleBg: 'rgba(22, 22, 22, 0.88)',
    bubbleBorder: 'rgba(34, 211, 238, 0.45)',
  };
}

function resolveDangerButtonPalette(tokens: ControlThemeTokens): Readonly<{
  bg: string;
  confirmBg: string;
  border: string;
  ink: string;
  confirmInk: string;
}> {
  if (tokens.paletteMode === 'daylight') {
    return {
      bg: '#FEE2E2',
      confirmBg: '#B91C1C',
      border: '#B91C1C',
      ink: '#991B1B',
      confirmInk: '#FFFFFF',
    };
  }
  return {
    bg: 'rgba(220, 38, 38, 0.22)',
    confirmBg: 'rgba(220, 38, 38, 0.92)',
    border: 'rgba(248, 113, 113, 0.55)',
    ink: '#FCA5A5',
    confirmInk: '#FFFFFF',
  };
}

function resolveTrackBg(tokens: ControlThemeTokens): string {
  return tokens.paletteMode === 'daylight' ? '#CBD5E1' : 'rgba(255, 255, 255, 0.14)';
}

function resolveSurfaceWellBg(tokens: ControlThemeTokens): string {
  return tokens.paletteMode === 'daylight' ? '#E2E8F0' : 'rgba(255, 255, 255, 0.08)';
}

export type SocialYieldBadgeProps = Readonly<{
  socialYield: SocialYieldState | null | undefined;
  theme?: ControlVisualTheme;
  showNarrationCue?: boolean;
  style?: StyleProp<ViewStyle>;
}>;

export function SocialYieldBadge({
  socialYield,
  theme = 'darkGlass',
  showNarrationCue = true,
  style,
}: SocialYieldBadgeProps) {
  if (!socialYield?.active || !socialYield.badgeLabel) return null;

  const tokens = getControlThemeTokens(theme);
  const palette = resolveYieldPalette(tokens);
  const Icon = getIonicons();

  return (
    <View
      pointerEvents="none"
      style={[styles.yieldWrap, style]}
      testID="semantic-social-yield-badge"
    >
      <View
        style={[
          styles.yieldPill,
          {
            backgroundColor: palette.bg,
            borderColor: palette.border,
            borderWidth: tokens.borderWidth,
          },
        ]}
      >
        <View style={[styles.statusDot, { backgroundColor: palette.dot }]} />
        {Icon ? <Icon color={palette.ink} name="walk-outline" size={14} /> : null}
        <Text
          numberOfLines={1}
          style={[
            styles.yieldPrimaryText,
            { color: palette.ink },
            tokens.textShadow && TEXT_SHADOW,
          ]}
          testID="semantic-social-yield-label"
        >
          {socialYield.badgeLabel}
        </Text>
        {socialYield.detailLabel ? (
          <>
            <View style={[styles.dotSep, { backgroundColor: palette.border }]} />
            <Text
              numberOfLines={1}
              style={[
                styles.yieldDetailText,
                { color: palette.detailInk },
                tokens.textShadow && TEXT_SHADOW,
              ]}
              testID="semantic-social-yield-detail"
            >
              {socialYield.detailLabel}
            </Text>
          </>
        ) : null}
      </View>

      {showNarrationCue && socialYield.narrationText ? (
        <View
          style={[
            styles.yieldNarrationPill,
            {
              backgroundColor: palette.bubbleBg,
              borderColor: palette.bubbleBorder,
              borderWidth: tokens.borderWidth,
            },
          ]}
          testID="semantic-social-yield-narration"
        >
          <Text
            numberOfLines={1}
            style={[
              styles.yieldNarrationText,
              { color: tokens.ink },
              tokens.textShadow && TEXT_SHADOW,
            ]}
          >
            「{socialYield.narrationText}」
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export type SemanticClarificationCardProps = Readonly<{
  clarification: GuideClarificationPrompt | null | undefined;
  theme?: ControlVisualTheme;
  busy?: boolean;
  onSelectCandidate: (candidate: GuideClarificationCandidate) => void;
  onCancel?: () => void;
  style?: StyleProp<ViewStyle>;
}>;

export function SemanticClarificationCard({
  clarification,
  theme = 'darkGlass',
  busy = false,
  onSelectCandidate,
  onCancel,
  style,
}: SemanticClarificationCardProps) {
  if (!clarification || clarification.candidates.length === 0) return null;

  const tokens = getControlThemeTokens(theme);
  const wellBg = resolveSurfaceWellBg(tokens);
  const Icon = getIonicons();

  return (
    <View
      style={[
        styles.clarifyCard,
        {
          backgroundColor: tokens.modalBg,
          borderColor: tokens.borderStrongColor,
          borderWidth: tokens.borderWidth,
        },
        style,
      ]}
      testID="semantic-clarification-card"
    >
      <View style={styles.clarifyHeader}>
        <View style={styles.clarifyTitleGroup}>
          <View style={[styles.statusDot, { backgroundColor: tokens.fsdBlue }]} />
          <Text
            numberOfLines={1}
            style={[
              styles.clarifyTitle,
              { color: tokens.inkStrong },
              tokens.textShadow && TEXT_SHADOW,
            ]}
            testID="semantic-clarification-title"
          >
            {clarification.title}
          </Text>
        </View>
        {onCancel ? (
          <Pressable
            accessibilityLabel="取消选择"
            accessibilityRole="button"
            disabled={busy}
            hitSlop={ACTION_HIT_SLOP}
            onPress={onCancel}
            style={({ pressed }) => [
              styles.clarifyCancelBtn,
              {
                backgroundColor: wellBg,
                borderColor: tokens.borderColor,
                borderWidth: tokens.borderWidth,
              },
              pressed && styles.pressed,
              busy && styles.disabled,
            ]}
            testID="semantic-clarification-cancel"
          >
            <Text style={[styles.clarifyCancelText, { color: tokens.ink }]}>取消</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={styles.clarifyList}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.clarifyScroll}
      >
        {clarification.candidates.map((candidate, index) => {
          const distText = formatDistanceCompact(candidate.distanceM);
          const showFloorTag =
            Boolean(candidate.floorLabel) &&
            !candidate.displayName.toUpperCase().includes(candidate.floorLabel!.toUpperCase());

          return (
            <Pressable
              accessibilityLabel={`选择${candidate.displayName}`}
              accessibilityRole="button"
              disabled={busy}
              hitSlop={CANDIDATE_HIT_SLOP}
              key={candidate.placeId}
              onPress={() => onSelectCandidate(candidate)}
              style={({ pressed }) => [
                styles.clarifyRow,
                {
                  backgroundColor: pressed ? tokens.fsdBlueBg : wellBg,
                  borderColor: pressed ? tokens.fsdBlueBorder : tokens.borderColor,
                  borderWidth: tokens.borderWidth,
                },
                busy && styles.disabled,
              ]}
              testID={`semantic-clarification-option-${candidate.placeId}`}
            >
              <View style={styles.clarifyRowLeft}>
                <View
                  style={[
                    styles.clarifyIndexBadge,
                    {
                      backgroundColor: tokens.fsdBlueBg,
                      borderColor: tokens.fsdBlueBorder,
                      borderWidth: 1,
                    },
                  ]}
                >
                  <Text style={[styles.clarifyIndexText, { color: tokens.fsdBlueInk }]}>
                    {index + 1}
                  </Text>
                </View>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.clarifyRowName,
                    { color: tokens.inkStrong },
                    tokens.textShadow && TEXT_SHADOW,
                  ]}
                >
                  {candidate.displayName}
                </Text>
              </View>

              <View style={styles.clarifyRowMeta}>
                {distText ? (
                  <Text style={[styles.clarifyRowDist, { color: tokens.inkMuted }]}>
                    {distText}
                  </Text>
                ) : null}
                {showFloorTag ? (
                  <View
                    style={[
                      styles.floorChip,
                      {
                        backgroundColor: tokens.chipBg,
                        borderColor: tokens.chipBorder,
                        borderWidth: 1,
                      },
                    ]}
                  >
                    <Text style={[styles.floorChipText, { color: tokens.inkSoft }]}>
                      {candidate.floorLabel}
                    </Text>
                  </View>
                ) : null}
                {Icon ? (
                  <Icon color={tokens.inkMuted} name="chevron-forward" size={14} />
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export type SemanticGuideBottomBarProps = Readonly<{
  destinationLabel?: string | null;
  remainingDistanceM?: number | null;
  stage?: GuideStage | null;
  pacing?: EscortPacingState | null;
  pacingConfig?: EscortPacingConfig;
  theme?: ControlVisualTheme;
  busy?: boolean;
  requireCancelConfirm?: boolean;
  onPause?: () => void;
  onResume?: () => void;
  onCancel?: () => void;
  onToggleMode?: (nextMode: GuideMode) => void;
  onAppendStop?: () => void;
  style?: StyleProp<ViewStyle>;
}>;

export function SemanticGuideBottomBar({
  destinationLabel,
  remainingDistanceM,
  stage,
  pacing,
  pacingConfig = DEFAULT_ESCORT_PACING_CONFIG,
  theme = 'darkGlass',
  busy = false,
  requireCancelConfirm = true,
  onPause,
  onResume,
  onCancel,
  onToggleMode,
  onAppendStop,
  style,
}: SemanticGuideBottomBarProps) {
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const vm = useMemo(
    () =>
      buildSemanticGuideBarViewModel({
        destinationLabel,
        remainingDistanceM,
        stage,
        pacing,
        config: pacingConfig,
      }),
    [destinationLabel, remainingDistanceM, stage, pacing, pacingConfig],
  );

  useEffect(() => {
    if (!vm.showBottomBar || vm.isArrived) {
      setConfirmingCancel(false);
    }
  }, [vm.isArrived, vm.showBottomBar]);

  useEffect(() => {
    if (!confirmingCancel) {
      if (confirmTimerRef.current) {
        clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
      return undefined;
    }
    confirmTimerRef.current = setTimeout(() => {
      setConfirmingCancel(false);
      confirmTimerRef.current = null;
    }, CANCEL_CONFIRM_RESET_MS);
    return () => {
      if (confirmTimerRef.current) {
        clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
    };
  }, [confirmingCancel]);

  if (!vm.showBottomBar) return null;

  const tokens = getControlThemeTokens(theme);
  const toneColor = resolveToneColor(vm.tone, tokens);
  const companionColor = resolveToneColor(vm.companionTone, tokens);
  const wellBg = resolveSurfaceWellBg(tokens);
  const trackBg = resolveTrackBg(tokens);
  const dangerPalette = resolveDangerButtonPalette(tokens);

  const fillPercent = `${Math.round(vm.companionRatio * 100)}%` as `${number}%`;
  const slowMarkerLeft = `${Math.round(vm.slowThresholdRatio * 100)}%` as `${number}%`;
  const pauseMarkerLeft = `${Math.round(vm.pauseThresholdRatio * 100)}%` as `${number}%`;

  const handlePauseToggle = () => {
    if (vm.isPaused) {
      onResume?.();
    } else {
      onPause?.();
    }
  };

  const handleCancelPress = () => {
    if (!onCancel) return;
    if (vm.isArrived || !requireCancelConfirm) {
      setConfirmingCancel(false);
      onCancel();
      return;
    }
    if (confirmingCancel) {
      setConfirmingCancel(false);
      onCancel();
    } else {
      setConfirmingCancel(true);
    }
  };

  return (
    <View
      style={[
        styles.bottomBar,
        {
          backgroundColor: tokens.dockBg,
          borderColor: tokens.borderColor,
          borderWidth: tokens.borderWidth,
        },
        style,
      ]}
      testID="semantic-guide-bottom-bar"
    >
      <View style={styles.bottomMainRow}>
        <View style={styles.headlineWrap}>
          <View style={[styles.statusDot, { backgroundColor: toneColor }]} />
          <Text
            numberOfLines={1}
            style={[
              styles.headlineText,
              { color: tokens.inkStrong },
              tokens.textShadow && TEXT_SHADOW,
            ]}
            testID="semantic-guide-headline"
          >
            {vm.headline}
          </Text>
        </View>

        <View style={styles.actionsRow}>
          {onToggleMode && !vm.isArrived ? (
            <View
              style={[
                styles.modeSegment,
                {
                  backgroundColor: wellBg,
                  borderColor: tokens.borderColor,
                  borderWidth: 1,
                },
              ]}
              testID="semantic-guide-mode-toggle"
            >
              <Pressable
                accessibilityLabel="陪行模式"
                accessibilityRole="button"
                disabled={busy}
                hitSlop={ACTION_HIT_SLOP}
                onPress={() => onToggleMode('escort')}
                style={[
                  styles.modeSegBtn,
                  vm.mode === 'escort' && {
                    backgroundColor: tokens.fsdBlueBg,
                    borderColor: tokens.fsdBlueBorder,
                    borderWidth: 1,
                  },
                ]}
                testID="semantic-guide-mode-escort"
              >
                <Text
                  style={[
                    styles.modeSegText,
                    { color: vm.mode === 'escort' ? tokens.fsdBlueInk : tokens.inkMuted },
                  ]}
                >
                  陪行
                </Text>
              </Pressable>
              <Pressable
                accessibilityLabel="直达模式"
                accessibilityRole="button"
                disabled={busy}
                hitSlop={ACTION_HIT_SLOP}
                onPress={() => onToggleMode('direct')}
                style={[
                  styles.modeSegBtn,
                  vm.mode === 'direct' && {
                    backgroundColor: tokens.fsdBlueBg,
                    borderColor: tokens.fsdBlueBorder,
                    borderWidth: 1,
                  },
                ]}
                testID="semantic-guide-mode-direct"
              >
                <Text
                  style={[
                    styles.modeSegText,
                    { color: vm.mode === 'direct' ? tokens.fsdBlueInk : tokens.inkMuted },
                  ]}
                >
                  直达
                </Text>
              </Pressable>
            </View>
          ) : null}

          {onAppendStop && !vm.isArrived ? (
            <Pressable
              accessibilityLabel="加一站"
              accessibilityRole="button"
              disabled={busy}
              hitSlop={ACTION_HIT_SLOP}
              onPress={onAppendStop}
              style={({ pressed }) => [
                styles.actionBtn,
                {
                  backgroundColor: wellBg,
                  borderColor: tokens.borderColor,
                  borderWidth: tokens.borderWidth,
                },
                pressed && styles.pressed,
                busy && styles.disabled,
              ]}
              testID="semantic-guide-append-btn"
            >
              <Text style={[styles.actionBtnText, { color: tokens.ink }]}>加一站</Text>
            </Pressable>
          ) : null}

          {!vm.isArrived && (onPause || onResume) ? (
            <Pressable
              accessibilityLabel={vm.pauseButtonLabel}
              accessibilityRole="button"
              disabled={busy}
              hitSlop={ACTION_HIT_SLOP}
              onPress={handlePauseToggle}
              style={({ pressed }) => [
                styles.actionBtn,
                {
                  backgroundColor: vm.isPaused ? tokens.fsdBlueBg : wellBg,
                  borderColor: vm.isPaused ? tokens.fsdBlueBorder : tokens.borderColor,
                  borderWidth: tokens.borderWidth,
                },
                pressed && styles.pressed,
                busy && styles.disabled,
              ]}
              testID="semantic-guide-pause-btn"
            >
              <Text
                style={[
                  styles.actionBtnText,
                  { color: vm.isPaused ? tokens.fsdBlueInk : tokens.ink },
                ]}
              >
                {vm.pauseButtonLabel}
              </Text>
            </Pressable>
          ) : null}

          {onCancel ? (
            <Pressable
              accessibilityLabel={confirmingCancel ? '确认取消导览' : vm.cancelButtonLabel}
              accessibilityRole="button"
              disabled={busy}
              hitSlop={ACTION_HIT_SLOP}
              onPress={handleCancelPress}
              style={({ pressed }) => [
                styles.actionBtn,
                {
                  backgroundColor: confirmingCancel
                    ? dangerPalette.confirmBg
                    : vm.isArrived
                      ? wellBg
                      : dangerPalette.bg,
                  borderColor: vm.isArrived ? tokens.borderColor : dangerPalette.border,
                  borderWidth: tokens.borderWidth,
                },
                pressed && styles.pressed,
                busy && styles.disabled,
              ]}
              testID="semantic-guide-cancel-btn"
            >
              <Text
                style={[
                  styles.actionBtnText,
                  {
                    color: confirmingCancel
                      ? dangerPalette.confirmInk
                      : vm.isArrived
                        ? tokens.ink
                        : dangerPalette.ink,
                  },
                ]}
              >
                {confirmingCancel ? '确认取消' : vm.cancelButtonLabel}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {vm.showCompanionBar ? (
        <View style={styles.companionRow} testID="semantic-companion-bar">
          <Text
            numberOfLines={1}
            style={[
              styles.companionText,
              { color: vm.companionTone === 'warn' ? tokens.warn : tokens.inkMuted },
            ]}
            testID="semantic-companion-label"
          >
            {vm.companionLabel}
          </Text>

          <View style={[styles.companionTrack, { backgroundColor: trackBg }]}>
            <View
              style={[
                styles.companionFill,
                {
                  width: fillPercent,
                  backgroundColor: companionColor,
                },
              ]}
              testID="semantic-companion-fill"
            />
            <View
              style={[
                styles.thresholdTick,
                {
                  left: slowMarkerLeft,
                  backgroundColor: tokens.dividerColor,
                },
              ]}
            />
            <View
              style={[
                styles.thresholdTick,
                {
                  left: pauseMarkerLeft,
                  backgroundColor: tokens.warn,
                },
              ]}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}

export type SemanticGuideBarProps = Readonly<{
  destinationLabel?: string | null;
  remainingDistanceM?: number | null;
  stage?: GuideStage | null;
  pacing?: EscortPacingState | null;
  pacingConfig?: EscortPacingConfig;
  clarification?: GuideClarificationPrompt | null;
  socialYield?: SocialYieldState | null;
  theme?: ControlVisualTheme;
  busy?: boolean;
  showNarrationCue?: boolean;
  requireCancelConfirm?: boolean;
  onSelectCandidate?: (candidate: GuideClarificationCandidate) => void;
  onDismissClarification?: () => void;
  onPause?: () => void;
  onResume?: () => void;
  onCancel?: () => void;
  onToggleMode?: (nextMode: GuideMode) => void;
  onAppendStop?: () => void;
  style?: StyleProp<ViewStyle>;
}>;

export function SemanticGuideBar({
  destinationLabel,
  remainingDistanceM,
  stage,
  pacing,
  pacingConfig = DEFAULT_ESCORT_PACING_CONFIG,
  clarification,
  socialYield,
  theme = 'darkGlass',
  busy = false,
  showNarrationCue = true,
  requireCancelConfirm = true,
  onSelectCandidate,
  onDismissClarification,
  onPause,
  onResume,
  onCancel,
  onToggleMode,
  onAppendStop,
  style,
}: SemanticGuideBarProps) {
  const vm = useMemo(
    () =>
      buildSemanticGuideBarViewModel({
        destinationLabel,
        remainingDistanceM,
        stage,
        pacing,
        clarification,
        socialYield,
        config: pacingConfig,
      }),
    [destinationLabel, remainingDistanceM, stage, pacing, clarification, socialYield, pacingConfig],
  );

  if (!vm.visible) return null;

  return (
    <View pointerEvents="box-none" style={[styles.root, style]} testID="semantic-guide-bar">
      {vm.showSocialYield ? (
        <SocialYieldBadge
          showNarrationCue={showNarrationCue}
          socialYield={socialYield}
          theme={theme}
        />
      ) : null}

      {vm.showClarification && onSelectCandidate ? (
        <SemanticClarificationCard
          busy={busy}
          clarification={vm.clarification}
          onCancel={onDismissClarification}
          onSelectCandidate={onSelectCandidate}
          theme={theme}
        />
      ) : null}

      {vm.showBottomBar ? (
        <SemanticGuideBottomBar
          busy={busy}
          destinationLabel={destinationLabel}
          onAppendStop={onAppendStop}
          onCancel={onCancel}
          onPause={onPause}
          onResume={onResume}
          onToggleMode={onToggleMode}
          pacing={pacing}
          pacingConfig={pacingConfig}
          remainingDistanceM={remainingDistanceM}
          requireCancelConfirm={requireCancelConfirm}
          stage={stage}
          theme={theme}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    gap: 8,
    maxWidth: 560,
    width: '100%',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  dotSep: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
  },
  pressed: {
    opacity: 0.78,
  },
  disabled: {
    opacity: 0.45,
  },

  // Social Yield Micro-Badge
  yieldWrap: {
    alignItems: 'center',
    gap: 5,
  },
  yieldPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  yieldPrimaryText: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  yieldDetailText: {
    fontSize: 12,
    fontWeight: '700',
  },
  yieldNarrationPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  yieldNarrationText: {
    fontSize: 11,
    fontWeight: '700',
  },

  // Duplicate Room Disambiguation Card
  clarifyCard: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 14,
    padding: 10,
    gap: 8,
  },
  clarifyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  clarifyTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  clarifyTitle: {
    fontSize: 14,
    fontWeight: '800',
    flexShrink: 1,
  },
  clarifyCancelBtn: {
    minHeight: 34,
    minWidth: 48,
    paddingHorizontal: 10,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clarifyCancelText: {
    fontSize: 12,
    fontWeight: '700',
  },
  clarifyScroll: {
    maxHeight: 196,
  },
  clarifyList: {
    gap: 6,
  },
  clarifyRow: {
    minHeight: 44,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  clarifyRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  clarifyIndexBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  clarifyIndexText: {
    fontSize: 11,
    fontWeight: '800',
  },
  clarifyRowName: {
    fontSize: 13,
    fontWeight: '800',
    flexShrink: 1,
  },
  clarifyRowMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  clarifyRowDist: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  floorChip: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  floorChipText: {
    fontSize: 11,
    fontWeight: '700',
  },

  // Companion Leading Bottom Bar
  bottomBar: {
    width: '100%',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  bottomMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  headlineWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
    minWidth: 140,
  },
  headlineText: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  modeSegment: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 9,
    padding: 2,
    gap: 2,
  },
  modeSegBtn: {
    minHeight: 30,
    paddingHorizontal: 9,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeSegText: {
    fontSize: 11,
    fontWeight: '700',
  },
  actionBtn: {
    minHeight: 34,
    minWidth: 48,
    paddingHorizontal: 11,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '800',
  },

  // Companion Follow-Distance Track
  companionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  companionText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    minWidth: 74,
  },
  companionTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    position: 'relative',
  },
  companionFill: {
    height: '100%',
    borderRadius: 3,
  },
  thresholdTick: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1.5,
  },
});

export default SemanticGuideBar;
