import { memo } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import {
  getControlThemeTokens,
  type ControlVisualTheme,
} from '../features/control/controlTheme';
import {
  evaluateDockAlignment,
  type AutoDockStage,
  type AutoDockStatus,
  type DockAlignmentEvaluation,
  type LowBatteryCountdownState,
} from '../services/lingtuAutoDock';

export type AutoDockHudOverlayProps = Readonly<{
  /** Current auto-docking FSM status snapshot (null when inactive). */
  status: AutoDockStatus | null;
  /** Low-battery 10-second return countdown arbitration state. */
  countdown?: LowBatteryCountdownState | null;
  /** Whether the connected robot supports auto-docking (false hides overlay cleanly). */
  supported?: boolean;
  /** Visual theme ('darkGlass' | 'daylightHighContrast'). */
  theme?: ControlVisualTheme;
  /** Disables action triggers while a gateway request is in flight. */
  busy?: boolean;
  /** Fired when operator taps `立即返航` on the low-battery countdown bar. */
  onStartAutoDockNow?: () => void;
  /** Fired when operator taps `取消` on the low-battery countdown bar. */
  onCancelCountdown?: () => void;
  /** Fired when operator taps `重试对准` during alignment or failure recovery. */
  onRetryAutoDock?: () => void;
  /** Fired when operator taps `终止` to cancel active approaching/aligning/docking/undocking. */
  onCancelAutoDock?: () => void;
  /** Fired when operator toggles the `满电续巡` switch while charging. */
  onToggleAutoResume?: (nextEnabled: boolean) => void;
  /** Optional threshold cycler (e.g. 85% <-> 95%) when operator taps the threshold chip. */
  onCycleResumeSocPct?: (nextSocPct: number) => void;
  /** Fired when operator taps `离桩` on the in-dock charging card. */
  onUndockAndResume?: (resumeMission: boolean) => void;
  /** Optional callback to end a suspended inspection mission while charging. */
  onEndSuspendedMission?: () => void;
}>;

export type AutoDockHudPalette = Readonly<{
  isDaylight: boolean;
  cardBg: string;
  cardBorder: string;
  cardBorderWidth: number;
  wellBg: string;
  ink: string;
  inkMuted: string;
  safe: string;
  safeBg: string;
  safeBorder: string;
  warn: string;
  warnBg: string;
  warnBorder: string;
  warnInk: string;
  danger: string;
  dangerBg: string;
  dangerBorder: string;
  dangerInk: string;
  primary: string;
  primaryBg: string;
  primaryBorder: string;
  primaryInk: string;
  divider: string;
  knobBg: string;
  textShadow: TextStyle;
}>;

export type AutoDockProgressStep = Readonly<{
  key: 'approaching' | 'aligning' | 'docking' | 'charging';
  label: '接近' | '对准' | '入桩' | '充电';
  state: 'done' | 'current' | 'pending';
}>;

const GLOVE_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 } as const;
const STEP_ORDER = ['approaching', 'aligning', 'docking', 'charging'] as const;
const STEP_LABELS: Readonly<Record<(typeof STEP_ORDER)[number], AutoDockProgressStep['label']>> = {
  approaching: '接近',
  aligning: '对准',
  docking: '入桩',
  charging: '充电',
};
const COUNTDOWN_TOTAL_MS = 10_000;

export function resolveAutoDockPalette(theme?: ControlVisualTheme | null): AutoDockHudPalette {
  const tokens = getControlThemeTokens(theme);
  const isDaylight = tokens.id === 'daylightHighContrast';

  return {
    isDaylight,
    cardBg: tokens.cardBg,
    cardBorder: tokens.borderColor,
    cardBorderWidth: tokens.borderWidth,
    wellBg: isDaylight ? '#E2E8F0' : 'rgba(255, 255, 255, 0.10)',
    ink: tokens.ink,
    inkMuted: tokens.inkMuted,
    safe: tokens.safe,
    safeBg: isDaylight ? '#D1FAE5' : 'rgba(16, 185, 129, 0.22)',
    safeBorder: isDaylight ? '#047857' : 'rgba(52, 211, 153, 0.56)',
    warn: tokens.warn,
    warnBg: isDaylight ? '#FEF3C7' : 'rgba(42, 26, 4, 0.92)',
    warnBorder: isDaylight ? '#B45309' : 'rgba(245, 158, 11, 0.72)',
    warnInk: isDaylight ? '#78350F' : '#FDE68A',
    danger: tokens.danger,
    dangerBg: isDaylight ? '#FEE2E2' : 'rgba(68, 12, 12, 0.92)',
    dangerBorder: isDaylight ? '#B91C1C' : 'rgba(248, 113, 113, 0.60)',
    dangerInk: isDaylight ? '#991B1B' : '#FECACA',
    primary: tokens.fsdBlue,
    primaryBg: tokens.fsdBlueBg,
    primaryBorder: tokens.fsdBlueBorder,
    primaryInk: isDaylight ? '#FFFFFF' : tokens.fsdBlueInk,
    divider: tokens.dividerColor,
    knobBg: '#FFFFFF',
    textShadow: tokens.textShadow
      ? {
        textShadowColor: 'rgba(0, 0, 0, 0.82)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 4,
      }
      : {
        textShadowColor: 'transparent',
        textShadowOffset: { width: 0, height: 0 },
        textShadowRadius: 0,
      },
  };
}

export function resolveAutoDockProgressSteps(stage: AutoDockStage): readonly AutoDockProgressStep[] {
  const currentIdx = STEP_ORDER.indexOf(stage as (typeof STEP_ORDER)[number]);
  const effectiveIdx = stage === 'undocking' ? STEP_ORDER.length : currentIdx;
  return STEP_ORDER.map((key, idx) => ({
    key,
    label: STEP_LABELS[key],
    state: effectiveIdx > idx ? 'done' : effectiveIdx === idx ? 'current' : 'pending',
  }));
}

function formatVoltageCurrentText(voltageV: number | null, currentA: number | null): string | null {
  const parts: string[] = [];
  if (voltageV !== null && Number.isFinite(voltageV)) {
    parts.push(`${voltageV.toFixed(1)}V`);
  }
  if (currentA !== null && Number.isFinite(currentA)) {
    const sign = currentA > 0 ? '+' : '';
    parts.push(`${sign}${currentA.toFixed(1)}A`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

function formatCountdownPctRatio(countdown: LowBatteryCountdownState): number {
  const total = countdown.startedAtMs !== null && countdown.deadlineAtMs !== null
    ? Math.max(1000, countdown.deadlineAtMs - countdown.startedAtMs)
    : COUNTDOWN_TOTAL_MS;
  return Math.min(1, Math.max(0, countdown.remainingMs / total));
}

function renderBidirectionalBar(
  ratio: number,
  ok: boolean,
  palette: AutoDockHudPalette,
  testID: string,
) {
  const clamped = Math.min(1, Math.max(-1, ratio));
  const halfPct = Math.round(Math.abs(clamped) * 50);
  const fillStyle: ViewStyle = clamped < 0
    ? { right: '50%', width: `${halfPct}%` }
    : { left: '50%', width: `${halfPct}%` };
  const fillColor = ok ? palette.safe : palette.warn;

  return (
    <View
      style={[styles.axisTrack, { backgroundColor: palette.wellBg }]}
      testID={testID}
    >
      <View style={[styles.axisCenterMark, { backgroundColor: palette.divider }]} />
      {halfPct > 0 ? (
        <View style={[styles.axisBiFill, fillStyle, { backgroundColor: fillColor }]} />
      ) : null}
    </View>
  );
}

function renderAlignmentView(
  status: AutoDockStatus,
  evalResult: DockAlignmentEvaluation,
  palette: AutoDockHudPalette,
  busy: boolean,
  onRetryAutoDock?: () => void,
  onCancelAutoDock?: () => void,
) {
  const locked = Boolean(status.alignment?.targetLocked);
  const aligned = evalResult.readyToEngage;
  const frameColor = aligned ? palette.safe : locked ? palette.primary : palette.warn;
  const bbox = status.alignment?.targetBboxNorm ?? null;
  const shiftX = bbox
    ? Math.round((bbox.x + bbox.width * 0.5 - 0.5) * 80)
    : Math.round(evalResult.lateralRatio * 26);
  const shiftY = bbox
    ? Math.round((bbox.y + bbox.height * 0.5 - 0.5) * 40)
    : 0;
  const distFillPct = Math.round(evalResult.proximityRatio * 100);
  const stageTitle = status.stage === 'docking'
    ? '正在入桩'
    : aligned
      ? '对准锁定'
      : '回充对准';

  return (
    <>
      {/* Top-Center Stage Capsule */}
      <View style={styles.topCenterLane} pointerEvents="box-none">
        <View
          style={[
            styles.stageCapsule,
            {
              backgroundColor: palette.cardBg,
              borderColor: aligned ? palette.safeBorder : palette.cardBorder,
              borderWidth: palette.cardBorderWidth,
            },
          ]}
          testID="autodock-stage-capsule"
        >
          <View style={[styles.statusDot, { backgroundColor: frameColor }]} />
          <Text style={[styles.capsuleTitle, { color: palette.ink }, palette.textShadow]}>
            {stageTitle}
          </Text>
          <Text style={[styles.capsuleMetric, { color: frameColor }, palette.textShadow]}>
            {evalResult.distanceLabel}
          </Text>
        </View>
      </View>

      {/* Center Industrial Alignment Reticle */}
      <View style={styles.reticleStage} pointerEvents="none" testID="autodock-reticle">
        <View style={styles.reticleBox}>
          {/* Dynamic Target Corner Brackets */}
          <View
            style={[
              styles.targetBrackets,
              { transform: [{ translateX: shiftX }, { translateY: shiftY }] },
            ]}
            testID="autodock-target-brackets"
          >
            <View style={[styles.cornerTL, { borderColor: frameColor }]} />
            <View style={[styles.cornerTR, { borderColor: frameColor }]} />
            <View style={[styles.cornerBL, { borderColor: frameColor }]} />
            <View style={[styles.cornerBR, { borderColor: frameColor }]} />
          </View>

          {/* Fixed Robot Center Crosshair */}
          <View
            style={[
              styles.crosshairRing,
              { borderColor: palette.isDaylight ? palette.primary : palette.primaryInk },
            ]}
          />
          <View
            style={[
              styles.crosshairH,
              { backgroundColor: palette.isDaylight ? palette.primary : palette.primaryInk },
            ]}
          />
          <View
            style={[
              styles.crosshairV,
              { backgroundColor: palette.isDaylight ? palette.primary : palette.primaryInk },
            ]}
          />
        </View>

        {/* Compact Alignment Summary Pill e.g. 左偏 2cm · 距 0.45m */}
        <View
          style={[
            styles.summaryPill,
            {
              backgroundColor: palette.cardBg,
              borderColor: aligned ? palette.safeBorder : palette.cardBorder,
              borderWidth: palette.cardBorderWidth,
            },
          ]}
          testID="autodock-alignment-summary"
        >
          <Text
            style={[
              styles.summaryText,
              { color: aligned ? palette.safe : palette.ink },
              palette.textShadow,
            ]}
          >
            {evalResult.summaryText}
          </Text>
        </View>
      </View>

      {/* Bottom 3-Axis Micro-Bars + 4-Step Rail + Controls */}
      <View style={styles.bottomCenterLane} pointerEvents="box-none">
        <View
          style={[
            styles.metricsStrip,
            {
              backgroundColor: palette.cardBg,
              borderColor: palette.cardBorder,
              borderWidth: palette.cardBorderWidth,
            },
          ]}
          testID="autodock-alignment-bars"
        >
          <View style={styles.axisCol}>
            <View style={styles.axisLabelRow}>
              <Text style={[styles.axisName, { color: palette.inkMuted }]}>横向</Text>
              <Text style={[styles.axisValue, { color: evalResult.lateralOk ? palette.safe : palette.warn }]}>
                {evalResult.lateralLabel}
              </Text>
            </View>
            {renderBidirectionalBar(evalResult.lateralRatio, evalResult.lateralOk, palette, 'autodock-bar-lateral')}
          </View>

          <View style={[styles.axisDivider, { backgroundColor: palette.divider }]} />

          <View style={styles.axisCol}>
            <View style={styles.axisLabelRow}>
              <Text style={[styles.axisName, { color: palette.inkMuted }]}>偏角</Text>
              <Text style={[styles.axisValue, { color: evalResult.yawOk ? palette.safe : palette.warn }]}>
                {evalResult.yawLabel}
              </Text>
            </View>
            {renderBidirectionalBar(evalResult.yawRatio, evalResult.yawOk, palette, 'autodock-bar-yaw')}
          </View>

          <View style={[styles.axisDivider, { backgroundColor: palette.divider }]} />

          <View style={styles.axisCol}>
            <View style={styles.axisLabelRow}>
              <Text style={[styles.axisName, { color: palette.inkMuted }]}>距离</Text>
              <Text style={[styles.axisValue, { color: evalResult.distanceReady ? palette.safe : palette.ink }]}>
                {evalResult.distanceLabel}
              </Text>
            </View>
            <View style={[styles.axisTrack, { backgroundColor: palette.wellBg }]} testID="autodock-bar-distance">
              <View
                style={[
                  styles.axisLinearFill,
                  {
                    width: `${distFillPct}%`,
                    backgroundColor: evalResult.distanceReady ? palette.safe : palette.primary,
                  },
                ]}
              />
            </View>
          </View>
        </View>

        {renderProgressStepsRail(status.stage, palette)}

        {(onRetryAutoDock || onCancelAutoDock) ? (
          <View style={styles.actionRow}>
            {onRetryAutoDock ? (
              <Pressable
                accessibilityLabel="重试对准"
                accessibilityRole="button"
                disabled={busy}
                hitSlop={GLOVE_HIT_SLOP}
                onPress={onRetryAutoDock}
                style={({ pressed }) => [
                  styles.actionBtn,
                  {
                    backgroundColor: palette.cardBg,
                    borderColor: palette.cardBorder,
                    borderWidth: palette.cardBorderWidth,
                  },
                  busy && styles.disabled,
                  pressed && styles.pressed,
                ]}
                testID="autodock-retry-btn"
              >
                <Text style={[styles.actionBtnText, { color: palette.ink }]}>重试对准</Text>
              </Pressable>
            ) : null}
            {onCancelAutoDock ? (
              <Pressable
                accessibilityLabel="终止回充"
                accessibilityRole="button"
                disabled={busy}
                hitSlop={GLOVE_HIT_SLOP}
                onPress={onCancelAutoDock}
                style={({ pressed }) => [
                  styles.actionBtn,
                  {
                    backgroundColor: palette.dangerBg,
                    borderColor: palette.dangerBorder,
                    borderWidth: palette.cardBorderWidth,
                  },
                  busy && styles.disabled,
                  pressed && styles.pressed,
                ]}
                testID="autodock-cancel-btn"
              >
                <Text style={[styles.actionBtnText, { color: palette.dangerInk }]}>终止</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    </>
  );
}

function renderProgressStepsRail(stage: AutoDockStage, palette: AutoDockHudPalette) {
  const steps = resolveAutoDockProgressSteps(stage);
  return (
    <View
      style={[
        styles.stepsRail,
        {
          backgroundColor: palette.cardBg,
          borderColor: palette.cardBorder,
          borderWidth: palette.cardBorderWidth,
        },
      ]}
      testID="autodock-steps-rail"
    >
      {steps.map((step, idx) => {
        const dotColor = step.state === 'done'
          ? palette.safe
          : step.state === 'current'
            ? palette.primary
            : palette.inkMuted;
        const textColor = step.state === 'done'
          ? palette.safe
          : step.state === 'current'
            ? (palette.isDaylight ? palette.primary : palette.primaryInk)
            : palette.inkMuted;
        return (
          <View key={step.key} style={styles.stepItem}>
            {idx > 0 ? (
              <View
                style={[
                  styles.stepConnector,
                  { backgroundColor: step.state === 'pending' ? palette.divider : palette.safe },
                ]}
              />
            ) : null}
            <View style={[styles.stepDot, { backgroundColor: dotColor }]} />
            <Text style={[styles.stepLabel, { color: textColor }]}>{step.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

function renderChargingCard(
  status: AutoDockStatus,
  palette: AutoDockHudPalette,
  busy: boolean,
  onToggleAutoResume?: (nextEnabled: boolean) => void,
  onCycleResumeSocPct?: (nextSocPct: number) => void,
  onUndockAndResume?: (resumeMission: boolean) => void,
  onEndSuspendedMission?: () => void,
) {
  const { charging, suspendedMission, autoResume, resumeSocPct } = status;
  const soc = charging.socPct;
  const socFillPct = soc !== null ? Math.min(100, Math.max(0, soc)) : 0;
  const title = soc !== null && soc >= 99 ? '已充满' : '充电中';
  const powerLine = formatVoltageCurrentText(charging.voltageV, charging.currentA);
  const etaText = charging.etaMin !== null ? `预计 ${charging.etaMin} 分钟` : null;
  const nextResumeSoc = resumeSocPct >= 95 ? 85 : 95;

  return (
    <View style={styles.centerModalWrap} pointerEvents="box-none">
      <View
        style={[
          styles.chargingCard,
          {
            backgroundColor: palette.cardBg,
            borderColor: palette.safeBorder,
            borderWidth: palette.cardBorderWidth,
          },
        ]}
        testID="autodock-charging-card"
      >
        <View style={styles.chargeHeadRow}>
          <View>
            <Text style={[styles.chargeSubtitle, { color: palette.inkMuted }]}>{title}</Text>
            <Text
              style={[styles.chargeSocText, { color: palette.safe }]}
              testID="autodock-charging-soc"
            >
              {soc !== null ? `${soc}%` : '--%'}
            </Text>
          </View>
          <View style={styles.chargeMetricsRight}>
            {etaText ? (
              <Text style={[styles.chargeMetaText, { color: palette.ink }]}>{etaText}</Text>
            ) : null}
            {powerLine ? (
              <Text
                style={[styles.chargePowerText, { color: palette.inkMuted }]}
                testID="autodock-charging-power"
              >
                {powerLine}
              </Text>
            ) : null}
          </View>
        </View>

        {/* Charge Level Progress Bar */}
        <View style={[styles.chargeTrack, { backgroundColor: palette.wellBg }]}>
          <View
            style={[
              styles.chargeFill,
              { width: `${socFillPct}%`, backgroundColor: palette.safe },
            ]}
          />
        </View>

        {/* Suspended Patrol Summary */}
        {suspendedMission ? (
          <View
            style={[styles.chargeRow, { borderTopColor: palette.divider, borderTopWidth: 1, paddingTop: 8 }]}
            testID="autodock-suspended-mission"
          >
            <Text style={[styles.chargeRowLabel, { color: palette.inkMuted }]}>已挂起</Text>
            <Text style={[styles.chargeRowValue, { color: palette.ink }]}>
              {suspendedMission.totalPoints > 0
                ? `${suspendedMission.name} · ${suspendedMission.completedPoints}/${suspendedMission.totalPoints}`
                : suspendedMission.name}
            </Text>
          </View>
        ) : null}

        {/* Auto-Resume Toggle Row */}
        <View style={styles.chargeRow}>
          <View style={styles.autoResumeLabelGroup}>
            <Text style={[styles.chargeRowValue, { color: palette.ink }]}>满电续巡</Text>
            {onCycleResumeSocPct ? (
              <Pressable
                accessibilityLabel={`续巡电量 ${resumeSocPct}%`}
                accessibilityRole="button"
                disabled={busy}
                hitSlop={GLOVE_HIT_SLOP}
                onPress={() => onCycleResumeSocPct(nextResumeSoc)}
                style={[
                  styles.socChip,
                  {
                    backgroundColor: palette.wellBg,
                    borderColor: palette.cardBorder,
                    borderWidth: 1,
                  },
                ]}
                testID="autodock-resume-soc-chip"
              >
                <Text style={[styles.socChipText, { color: palette.ink }]}>{`${resumeSocPct}%`}</Text>
              </Pressable>
            ) : (
              <Text style={[styles.chargeRowLabel, { color: palette.inkMuted }]}>
                {`· ${resumeSocPct}%`}
              </Text>
            )}
          </View>

          {onToggleAutoResume ? (
            <Pressable
              accessibilityLabel="满电续巡"
              accessibilityRole="switch"
              accessibilityState={{ checked: autoResume, disabled: busy }}
              disabled={busy}
              hitSlop={GLOVE_HIT_SLOP}
              onPress={() => onToggleAutoResume(!autoResume)}
              style={[
                styles.toggleTrack,
                {
                  backgroundColor: autoResume ? palette.safe : palette.wellBg,
                  borderColor: autoResume ? palette.safe : palette.cardBorder,
                },
                busy && styles.disabled,
              ]}
              testID="autodock-autoresume-switch"
            >
              <View
                style={[
                  styles.toggleKnob,
                  {
                    backgroundColor: palette.knobBg,
                    transform: [{ translateX: autoResume ? 18 : 0 }],
                  },
                ]}
              />
            </Pressable>
          ) : (
            <Text style={[styles.chargeRowValue, { color: autoResume ? palette.safe : palette.inkMuted }]}>
              {autoResume ? '已开启' : '已关闭'}
            </Text>
          )}
        </View>

        {/* Actions: 离桩 (+ optional 结束巡检) */}
        {(onUndockAndResume || (suspendedMission && onEndSuspendedMission)) ? (
          <View style={styles.chargeActionRow}>
            {onUndockAndResume ? (
              <Pressable
                accessibilityLabel="离桩"
                accessibilityRole="button"
                disabled={busy}
                hitSlop={GLOVE_HIT_SLOP}
                onPress={() => onUndockAndResume(Boolean(suspendedMission && autoResume))}
                style={({ pressed }) => [
                  styles.chargePrimaryBtn,
                  {
                    backgroundColor: palette.primary,
                    borderColor: palette.primaryBorder,
                    borderWidth: palette.cardBorderWidth,
                  },
                  busy && styles.disabled,
                  pressed && styles.pressed,
                ]}
                testID="autodock-undock-btn"
              >
                <Text style={styles.chargePrimaryBtnText}>离桩</Text>
              </Pressable>
            ) : null}

            {suspendedMission && onEndSuspendedMission ? (
              <Pressable
                accessibilityLabel="结束巡检"
                accessibilityRole="button"
                disabled={busy}
                hitSlop={GLOVE_HIT_SLOP}
                onPress={onEndSuspendedMission}
                style={({ pressed }) => [
                  styles.chargeSecondaryBtn,
                  {
                    backgroundColor: palette.dangerBg,
                    borderColor: palette.dangerBorder,
                    borderWidth: palette.cardBorderWidth,
                  },
                  busy && styles.disabled,
                  pressed && styles.pressed,
                ]}
                testID="autodock-end-mission-btn"
              >
                <Text style={[styles.actionBtnText, { color: palette.dangerInk }]}>结束巡检</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {charging.motorSleeping ? (
          <Text style={[styles.sleepFooter, { color: palette.inkMuted }]}>电机已休眠</Text>
        ) : null}
      </View>
    </View>
  );
}

export const AutoDockHudOverlay = memo(function AutoDockHudOverlay({
  status,
  countdown = null,
  supported = true,
  theme = 'darkGlass',
  busy = false,
  onStartAutoDockNow,
  onCancelCountdown,
  onRetryAutoDock,
  onCancelAutoDock,
  onToggleAutoResume,
  onCycleResumeSocPct,
  onUndockAndResume,
  onEndSuspendedMission,
}: AutoDockHudOverlayProps) {
  if (!supported) return null;

  const stage: AutoDockStage = status?.stage ?? 'idle';
  const showCountdown = stage === 'idle' && countdown?.phase === 'counting';
  if (stage === 'idle' && !showCountdown) return null;

  const palette = resolveAutoDockPalette(theme);

  // 1. Low-Battery 10-second return countdown bar
  if (showCountdown && countdown) {
    const progressPct = Math.round(formatCountdownPctRatio(countdown) * 100);
    const socBadge = countdown.triggerSocPct !== null ? `低电 ${Math.round(countdown.triggerSocPct)}%` : '低电返航';
    return (
      <View style={styles.root} pointerEvents="box-none" testID="autodock-hud-overlay">
        <View style={styles.topCenterLane} pointerEvents="box-none">
          <View
            style={[
              styles.countdownBar,
              {
                backgroundColor: palette.warnBg,
                borderColor: palette.warnBorder,
                borderWidth: palette.cardBorderWidth,
              },
            ]}
            testID="autodock-countdown-bar"
          >
            <View style={styles.countdownRow}>
              <View style={[styles.statusDot, { backgroundColor: palette.warn }]} />
              <Text style={[styles.countdownTitle, { color: palette.warnInk }]}>
                {`低电返航 · ${countdown.remainingSec}s`}
              </Text>
              {countdown.triggerSocPct !== null ? (
                <Text style={[styles.countdownSoc, { color: palette.warnInk }]}>{socBadge}</Text>
              ) : null}

              {onStartAutoDockNow ? (
                <Pressable
                  accessibilityLabel="立即返航"
                  accessibilityRole="button"
                  disabled={busy}
                  hitSlop={GLOVE_HIT_SLOP}
                  onPress={onStartAutoDockNow}
                  style={({ pressed }) => [
                    styles.countdownPrimaryBtn,
                    { backgroundColor: palette.warn },
                    busy && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                  testID="autodock-countdown-start"
                >
                  <Text style={styles.countdownPrimaryText}>立即返航</Text>
                </Pressable>
              ) : null}

              {onCancelCountdown ? (
                <Pressable
                  accessibilityLabel="取消低电返航"
                  accessibilityRole="button"
                  disabled={busy}
                  hitSlop={GLOVE_HIT_SLOP}
                  onPress={onCancelCountdown}
                  style={({ pressed }) => [
                    styles.countdownCancelBtn,
                    { borderColor: palette.warnBorder },
                    busy && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                  testID="autodock-countdown-cancel"
                >
                  <Text style={[styles.countdownCancelText, { color: palette.warnInk }]}>取消</Text>
                </Pressable>
              ) : null}
            </View>

            <View style={[styles.countdownTrack, { backgroundColor: palette.wellBg }]}>
              <View
                style={[
                  styles.countdownFill,
                  { width: `${progressPct}%`, backgroundColor: palette.warn },
                ]}
              />
            </View>
          </View>
        </View>
      </View>
    );
  }

  if (!status) return null;

  // 2. Near-dock alignment & final engage reticle + 3-axis micro-bars
  if (stage === 'aligning' || stage === 'docking') {
    const evalResult = evaluateDockAlignment(
      status.alignment ?? {
        lateralErrCm: 0,
        yawErrDeg: 0,
        distanceM: status.remainingDistanceM ?? 0,
        targetLocked: false,
        targetBboxNorm: null,
        withinTolerance: false,
      },
    );
    return (
      <View style={styles.root} pointerEvents="box-none" testID="autodock-hud-overlay">
        {renderAlignmentView(status, evalResult, palette, busy, onRetryAutoDock, onCancelAutoDock)}
      </View>
    );
  }

  // 3. In-dock charging card
  if (stage === 'charging') {
    return (
      <View style={styles.root} pointerEvents="box-none" testID="autodock-hud-overlay">
        {renderChargingCard(
          status,
          palette,
          busy,
          onToggleAutoResume,
          onCycleResumeSocPct,
          onUndockAndResume,
          onEndSuspendedMission,
        )}
      </View>
    );
  }

  // 4. Approaching / Undocking / Failed status capsule + actions
  const isFailed = stage === 'failed';
  const titleText = isFailed
    ? (status.reason ?? '回充异常')
    : stage === 'undocking'
      ? (status.suspendedMission ? '离桩续巡' : '正在离桩')
      : '返航充电';
  const distText = stage === 'approaching' && status.remainingDistanceM !== null
    ? `剩 ${status.remainingDistanceM.toFixed(1)}m`
    : null;
  const dotColor = isFailed ? palette.danger : palette.primary;

  return (
    <View style={styles.root} pointerEvents="box-none" testID="autodock-hud-overlay">
      <View style={styles.topCenterLane} pointerEvents="box-none">
        <View
          style={[
            styles.stageCapsule,
            {
              backgroundColor: isFailed ? palette.dangerBg : palette.cardBg,
              borderColor: isFailed ? palette.dangerBorder : palette.cardBorder,
              borderWidth: palette.cardBorderWidth,
            },
          ]}
          testID="autodock-stage-capsule"
        >
          <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
          <Text
            style={[
              styles.capsuleTitle,
              { color: isFailed ? palette.dangerInk : palette.ink },
              palette.textShadow,
            ]}
          >
            {titleText}
          </Text>
          {distText ? (
            <Text style={[styles.capsuleMetric, { color: palette.primaryInk }, palette.textShadow]}>
              {distText}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.bottomCenterLane} pointerEvents="box-none">
        {stage === 'approaching' ? renderProgressStepsRail(stage, palette) : null}
        <View style={styles.actionRow}>
          {isFailed && onRetryAutoDock ? (
            <Pressable
              accessibilityLabel="重试对准"
              accessibilityRole="button"
              disabled={busy}
              hitSlop={GLOVE_HIT_SLOP}
              onPress={onRetryAutoDock}
              style={({ pressed }) => [
                styles.actionBtn,
                {
                  backgroundColor: palette.primary,
                  borderColor: palette.primaryBorder,
                  borderWidth: palette.cardBorderWidth,
                },
                busy && styles.disabled,
                pressed && styles.pressed,
              ]}
              testID="autodock-retry-btn"
            >
              <Text style={styles.chargePrimaryBtnText}>重试对准</Text>
            </Pressable>
          ) : null}
          {onCancelAutoDock ? (
            <Pressable
              accessibilityLabel="终止回充"
              accessibilityRole="button"
              disabled={busy}
              hitSlop={GLOVE_HIT_SLOP}
              onPress={onCancelAutoDock}
              style={({ pressed }) => [
                styles.actionBtn,
                {
                  backgroundColor: palette.dangerBg,
                  borderColor: palette.dangerBorder,
                  borderWidth: palette.cardBorderWidth,
                },
                busy && styles.disabled,
                pressed && styles.pressed,
              ]}
              testID="autodock-cancel-btn"
            >
              <Text style={[styles.actionBtnText, { color: palette.dangerInk }]}>终止</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 18,
  },
  topCenterLane: {
    position: 'absolute',
    top: 12,
    left: 128,
    right: 132,
    alignItems: 'center',
  },
  bottomCenterLane: {
    position: 'absolute',
    bottom: 62,
    left: 88,
    right: 88,
    alignItems: 'center',
    gap: 8,
  },
  centerModalWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  stageCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 7,
    minHeight: 34,
  },
  capsuleTitle: {
    fontSize: 13,
    fontWeight: '800',
  },
  capsuleMetric: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  countdownBar: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingTop: 7,
    paddingBottom: 6,
    gap: 6,
    minWidth: 270,
    maxWidth: 440,
  },
  countdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  countdownTitle: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  countdownSoc: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  countdownPrimaryBtn: {
    borderRadius: 8,
    paddingHorizontal: 10,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countdownPrimaryText: {
    color: '#09090B',
    fontSize: 12,
    fontWeight: '800',
  },
  countdownCancelBtn: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countdownCancelText: {
    fontSize: 12,
    fontWeight: '800',
  },
  countdownTrack: {
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
  },
  countdownFill: {
    height: '100%',
    borderRadius: 2,
  },
  reticleStage: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 42,
    gap: 10,
  },
  reticleBox: {
    width: 176,
    height: 126,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetBrackets: {
    position: 'absolute',
    width: 152,
    height: 108,
  },
  cornerTL: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 22,
    height: 22,
    borderTopWidth: 3,
    borderLeftWidth: 3,
    borderTopLeftRadius: 6,
  },
  cornerTR: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 22,
    height: 22,
    borderTopWidth: 3,
    borderRightWidth: 3,
    borderTopRightRadius: 6,
  },
  cornerBL: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    width: 22,
    height: 22,
    borderBottomWidth: 3,
    borderLeftWidth: 3,
    borderBottomLeftRadius: 6,
  },
  cornerBR: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 22,
    height: 22,
    borderBottomWidth: 3,
    borderRightWidth: 3,
    borderBottomRightRadius: 6,
  },
  crosshairRing: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
  },
  crosshairH: {
    position: 'absolute',
    width: 48,
    height: 2,
    borderRadius: 1,
  },
  crosshairV: {
    position: 'absolute',
    width: 2,
    height: 48,
    borderRadius: 1,
  },
  summaryPill: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  summaryText: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  metricsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 10,
    minWidth: 320,
    maxWidth: 460,
  },
  axisCol: {
    flex: 1,
    gap: 5,
  },
  axisLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  axisName: {
    fontSize: 11,
    fontWeight: '700',
  },
  axisValue: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  axisDivider: {
    width: 1,
    height: 26,
  },
  axisTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    position: 'relative',
  },
  axisCenterMark: {
    position: 'absolute',
    left: '50%',
    top: 0,
    bottom: 0,
    width: 1,
  },
  axisBiFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 3,
  },
  axisLinearFill: {
    height: '100%',
    borderRadius: 3,
  },
  stepsRail: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 99,
    paddingHorizontal: 14,
    paddingVertical: 5,
    gap: 6,
  },
  stepItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  stepConnector: {
    width: 16,
    height: 2,
    borderRadius: 1,
    marginRight: 2,
  },
  stepDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  stepLabel: {
    fontSize: 11,
    fontWeight: '800',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  actionBtn: {
    borderRadius: 10,
    paddingHorizontal: 16,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '800',
  },
  chargingCard: {
    width: 332,
    borderRadius: 18,
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 11,
  },
  chargeHeadRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  chargeSubtitle: {
    fontSize: 12,
    fontWeight: '800',
  },
  chargeSocText: {
    fontSize: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  chargeMetricsRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  chargeMetaText: {
    fontSize: 12,
    fontWeight: '700',
  },
  chargePowerText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  chargeTrack: {
    height: 10,
    borderRadius: 5,
    overflow: 'hidden',
  },
  chargeFill: {
    height: '100%',
    borderRadius: 5,
  },
  chargeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  chargeRowLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  chargeRowValue: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  autoResumeLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  socChip: {
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 3,
    minHeight: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  socChipText: {
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  toggleTrack: {
    width: 44,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    padding: 2,
    justifyContent: 'center',
  },
  toggleKnob: {
    width: 19,
    height: 19,
    borderRadius: 10,
  },
  chargeActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  chargePrimaryBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chargePrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  chargeSecondaryBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sleepFooter: {
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.48,
  },
  pressed: {
    opacity: 0.78,
  },
});
