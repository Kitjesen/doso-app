import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import {
  DEFAULT_THUNDER_V4_CALIBRATION,
  projectPathToArOverlay,
  unprojectScreenToGround,
  type ArPathProjectionOptions,
  type ArPathProjectionResult,
  type CameraCalibration,
  type RobotPose3D,
  type ScreenPoint,
  type TapToGoCandidate,
  type TapToGoUnreachableReason,
  type UnprojectGroundOptions,
  type Vec3,
  type ViewportFitMode,
} from '../features/control/arPathProjection';
import {
  getControlThemeTokens,
  type ControlVisualTheme,
} from '../features/control/controlTheme';

export type ArPathVisualVariant = 'nav' | 'return' | 'preview';

export type FpvArPathOverlayProps = Readonly<{
  /** Planned 3D path polyline in world coordinates. */
  pathPoints?: readonly Vec3[];
  /** Current robot pose. */
  robotPose: RobotPose3D;
  /** Front camera calibration parameters (defaults to Thunder V4). */
  calibration?: CameraCalibration;
  /** Visual theme matching control HUD ('darkGlass' | 'daylightHighContrast'). */
  theme?: ControlVisualTheme;
  /** Visual palette for the projected ribbon. */
  pathVariant?: ArPathVisualVariant;
  /** Optional explicit container width; falls back to onLayout measurement. */
  viewportWidth?: number;
  /** Optional explicit container height; falls back to onLayout measurement. */
  viewportHeight?: number;
  /** Video scaling mode matching the underlying FPV video surface (default 'cover'). */
  fitMode?: ViewportFitMode;
  /** Flowing chevron phase in meters. */
  flowPhaseM?: number;
  /** Projection tuning overrides. */
  projectionOptions?: ArPathProjectionOptions;
  /** Ground unprojection tuning overrides. */
  unprojectOptions?: UnprojectGroundOptions;
  /** Enable long-press ground tap-to-go interaction (default true). */
  tapToGoEnabled?: boolean;
  /** Long-press hold duration in ms before placing ground target reticle (default 350 ms). */
  longPressDelayMs?: number;
  /** Auto-dismiss timeout in ms for unconfirmed local reticle (default 3000 ms; 0 disables). */
  autoDismissMs?: number;
  /** Controlled target candidate (overrides internal long-press state when provided). */
  candidate?: TapToGoCandidate | null;
  /** Optional pre-computed projection result to avoid duplicate math. */
  precomputedProjection?: ArPathProjectionResult | null;
  /** Fired whenever a ground long-press resolves a candidate target. */
  onCandidateChange?: (candidate: TapToGoCandidate | null) => void;
  /** Fired when user taps '去这里' on a reachable candidate. */
  onConfirmTarget?: (candidate: TapToGoCandidate) => void;
  /** Fired when user taps '取消' or dismisses the floating reticle. */
  onCancelTarget?: () => void;
  /** Reserve margin from top-right edge so floating callout never overlaps E-Stop. */
  topRightSafetyMargin?: Readonly<{ width: number; height: number }>;
}>;

export type SegmentBarGeometry = Readonly<{
  left: number;
  top: number;
  width: number;
  height: number;
  angleDeg: number;
}>;

export type CalloutLayout = Readonly<{
  left: number;
  top: number;
  width: number;
  height: number;
}>;

const GLOVE_HIT_SLOP = { top: 8, bottom: 8, left: 6, right: 6 } as const;
const DEFAULT_TOP_RIGHT_SAFETY = { width: 120, height: 64 } as const;
const CALLOUT_HEIGHT_PX = 48;
const REACHABLE_CALLOUT_WIDTH_PX = 214;
const UNREACHABLE_CALLOUT_WIDTH_PX = 160;

/** Format target distance into concise 2–5 char text, e.g. `3.4m`. */
export function formatArDistanceLabel(distanceM: number): string {
  if (!Number.isFinite(distanceM) || distanceM < 0) return '0.0m';
  return `${distanceM.toFixed(1)}m`;
}

/** Map unreachable reason to strict 4-char zero-preaching user copy. */
export function resolveTapToGoStatusLabel(reason: TapToGoUnreachableReason | null): string {
  switch (reason) {
    case 'too_far':
      return '距离过远';
    case 'too_close':
      return '距离过近';
    default:
      return '无法到达';
  }
}

/** Compute rotated rectangle bar geometry connecting two 2D screen points. */
export function buildSegmentBarGeometry(
  a: ScreenPoint,
  b: ScreenPoint,
  thicknessPx: number,
  lengthPadPx: number = 0,
): SegmentBarGeometry | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const rawLength = Math.hypot(dx, dy);
  if (!Number.isFinite(rawLength) || rawLength < 0.5) return null;
  const width = rawLength + lengthPadPx;
  const height = Math.max(1, thicknessPx);
  const midX = (a.x + b.x) * 0.5;
  const midY = (a.y + b.y) * 0.5;
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return {
    left: midX - width * 0.5,
    top: midY - height * 0.5,
    width,
    height,
    angleDeg,
  };
}

/**
 * Clamp floating callout box inside viewport bounds and outside the top-right E-Stop safety slot.
 */
export function computeCalloutPosition(
  anchorX: number,
  anchorY: number,
  reachable: boolean,
  viewportWidth: number,
  viewportHeight: number,
  topRightSafety: Readonly<{ width: number; height: number }> = DEFAULT_TOP_RIGHT_SAFETY,
): CalloutLayout {
  const width = reachable ? REACHABLE_CALLOUT_WIDTH_PX : UNREACHABLE_CALLOUT_WIDTH_PX;
  const height = CALLOUT_HEIGHT_PX;
  const edgePad = 12;
  const maxLeft = Math.max(edgePad, viewportWidth - width - edgePad);
  const maxTop = Math.max(edgePad, viewportHeight - height - edgePad);

  let left = Math.min(maxLeft, Math.max(edgePad, anchorX - width * 0.5));
  // Prefer sitting cleanly above the reticle; flip below if near the top edge.
  const preferredTop = anchorY - height - 26;
  let top = preferredTop >= edgePad ? preferredTop : Math.min(maxTop, anchorY + 28);
  top = Math.min(maxTop, Math.max(edgePad, top));

  // Never intrude into top-right E-Stop reserve slot.
  const overlapsSafetyZone =
    left + width > viewportWidth - topRightSafety.width &&
    top < topRightSafety.height;
  if (overlapsSafetyZone) {
    const shiftedDown = topRightSafety.height + 8;
    if (shiftedDown <= maxTop) {
      top = shiftedDown;
    } else {
      left = Math.max(edgePad, viewportWidth - topRightSafety.width - width - 8);
    }
  }

  return { left, top, width, height };
}

type ArThemePalette = Readonly<{
  isDaylight: boolean;
  ribbonFill: string;
  ribbonGlow: string;
  ribbonRail: string;
  ribbonOuterStroke: string | null;
  arrowColor: string;
  arrowOuterStroke: string | null;
  goalColor: string;
  reticleReachable: string;
  reticleUnreachable: string;
  cardBg: string;
  cardBorder: string;
  cardBorderWidth: number;
  ink: string;
  confirmBg: string;
  confirmBorder: string;
  confirmInk: string;
  cancelBg: string;
  cancelBorder: string;
  cancelInk: string;
  dangerBg: string;
  dangerBorder: string;
  dangerInk: string;
  railWidth: number;
  textShadow: TextStyle;
}>;

function resolveArPalette(theme: ControlVisualTheme | undefined, variant: ArPathVisualVariant): ArThemePalette {
  const tokens = getControlThemeTokens(theme);
  const isDaylight = tokens.id === 'daylightHighContrast';

  const isEmerald = variant === 'nav';
  const primaryColor = isEmerald ? tokens.safe : tokens.fsdBlue;
  const ribbonFill = isDaylight
    ? (isEmerald ? 'rgba(4, 120, 87, 0.34)' : 'rgba(29, 78, 216, 0.32)')
    : (isEmerald ? 'rgba(52, 211, 153, 0.22)' : 'rgba(62, 106, 225, 0.26)');
  const ribbonGlow = isDaylight
    ? 'rgba(9, 9, 11, 0.85)'
    : (isEmerald ? 'rgba(52, 211, 153, 0.38)' : 'rgba(147, 197, 253, 0.38)');

  return {
    isDaylight,
    ribbonFill,
    ribbonGlow,
    ribbonRail: primaryColor,
    ribbonOuterStroke: isDaylight ? '#09090B' : null,
    arrowColor: isDaylight ? '#FFFFFF' : (isEmerald ? '#A7F3D0' : '#BFDBFE'),
    arrowOuterStroke: isDaylight ? '#09090B' : null,
    goalColor: primaryColor,
    reticleReachable: tokens.fsdBlue,
    reticleUnreachable: tokens.danger,
    cardBg: tokens.cardBg,
    cardBorder: tokens.borderColor,
    cardBorderWidth: tokens.borderWidth,
    ink: tokens.ink,
    confirmBg: tokens.fsdBlue,
    confirmBorder: isDaylight ? '#0F172A' : tokens.fsdBlueBorder,
    confirmInk: '#FFFFFF',
    cancelBg: isDaylight ? '#EAEEF2' : 'rgba(255, 255, 255, 0.12)',
    cancelBorder: isDaylight ? '#0F172A' : 'rgba(255, 255, 255, 0.18)',
    cancelInk: tokens.ink,
    dangerBg: tokens.danger,
    dangerBorder: isDaylight ? '#FFFFFF' : 'rgba(254, 202, 202, 0.45)',
    dangerInk: '#FFFFFF',
    railWidth: tokens.pathLineWidth,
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

function FpvArPathOverlayInner({
  pathPoints,
  robotPose,
  calibration = DEFAULT_THUNDER_V4_CALIBRATION,
  theme = 'darkGlass',
  pathVariant = 'nav',
  viewportWidth,
  viewportHeight,
  fitMode = 'cover',
  flowPhaseM = 0,
  projectionOptions,
  unprojectOptions,
  tapToGoEnabled = true,
  longPressDelayMs = 350,
  autoDismissMs = 3000,
  candidate: controlledCandidate,
  precomputedProjection,
  onCandidateChange,
  onConfirmTarget,
  onCancelTarget,
  topRightSafetyMargin = DEFAULT_TOP_RIGHT_SAFETY,
}: FpvArPathOverlayProps) {
  const [measured, setMeasured] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [localCandidate, setLocalCandidate] = useState<TapToGoCandidate | null>(null);

  const isControlled = controlledCandidate !== undefined;
  const activeCandidate = isControlled ? controlledCandidate : localCandidate;

  const width = typeof viewportWidth === 'number' && viewportWidth > 0 ? viewportWidth : measured.width;
  const height = typeof viewportHeight === 'number' && viewportHeight > 0 ? viewportHeight : measured.height;

  const palette = useMemo(() => resolveArPalette(theme, pathVariant), [theme, pathVariant]);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const layout = event?.nativeEvent?.layout;
    if (!layout) return;
    const nextW = Math.round(layout.width);
    const nextH = Math.round(layout.height);
    if (nextW > 0 && nextH > 0) {
      setMeasured(prev => (prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }));
    }
  }, []);

  // Auto-dismiss unconfirmed local reticle after `autoDismissMs` (default 3s).
  useEffect(() => {
    if (isControlled || !localCandidate || autoDismissMs <= 0) return;
    const timer = setTimeout(() => {
      setLocalCandidate(null);
      onCandidateChange?.(null);
    }, autoDismissMs);
    return () => clearTimeout(timer);
  }, [isControlled, localCandidate, autoDismissMs, onCandidateChange]);

  const projection = useMemo<ArPathProjectionResult | null>(() => {
    if (precomputedProjection) return precomputedProjection;
    if (!pathPoints || pathPoints.length < 2 || width <= 0 || height <= 0) return null;
    return projectPathToArOverlay(
      pathPoints,
      robotPose,
      calibration,
      { width, height, fitMode },
      { ...projectionOptions, flowPhaseM },
    );
  }, [precomputedProjection, pathPoints, robotPose, calibration, width, height, fitMode, projectionOptions, flowPhaseM]);

  const handleGroundLongPress = useCallback((event: GestureResponderEvent) => {
    if (!tapToGoEnabled || width <= 0 || height <= 0) return;
    const nativeEvent = event?.nativeEvent;
    if (!nativeEvent) return;
    const sx = nativeEvent.locationX;
    const sy = nativeEvent.locationY;
    const next = unprojectScreenToGround(
      sx,
      sy,
      robotPose,
      calibration,
      { width, height, fitMode },
      unprojectOptions,
    );
    if (!isControlled) {
      setLocalCandidate(next);
    }
    onCandidateChange?.(next);
  }, [tapToGoEnabled, width, height, robotPose, calibration, fitMode, unprojectOptions, isControlled, onCandidateChange]);

  const handleConfirm = useCallback(() => {
    if (!activeCandidate || !activeCandidate.reachable) return;
    onConfirmTarget?.(activeCandidate);
    if (!isControlled) {
      setLocalCandidate(null);
    }
    onCandidateChange?.(null);
  }, [activeCandidate, onConfirmTarget, isControlled, onCandidateChange]);

  const handleCancel = useCallback(() => {
    if (!isControlled) {
      setLocalCandidate(null);
    }
    onCandidateChange?.(null);
    onCancelTarget?.();
  }, [isControlled, onCandidateChange, onCancelTarget]);

  const calloutLayout = useMemo(() => {
    if (!activeCandidate || width <= 0 || height <= 0) return null;
    return computeCalloutPosition(
      activeCandidate.screenX,
      activeCandidate.screenY,
      activeCandidate.reachable,
      width,
      height,
      topRightSafetyMargin,
    );
  }, [activeCandidate, width, height, topRightSafetyMargin]);

  return (
    <View
      style={styles.root}
      pointerEvents="box-none"
      onLayout={handleLayout}
      testID="fpv-ar-overlay-root"
    >
      {/* Layer zIndex=2: Non-interactive AR ground perspective path ribbon & flowing arrows */}
      <View style={styles.pathLayer} pointerEvents="none" testID="fpv-ar-path-layer">
        {projection?.segments.map(seg => {
          const avgWidth = Math.max(4, (seg.widthNearPx + seg.widthFarPx) * 0.5);
          const bodyBar = buildSegmentBarGeometry(seg.centerNear, seg.centerFar, avgWidth, 1.8);
          const leftRail = buildSegmentBarGeometry(seg.nearLeft, seg.farLeft, palette.railWidth, 1.4);
          const rightRail = buildSegmentBarGeometry(seg.nearRight, seg.farRight, palette.railWidth, 1.4);
          const leftOutline = palette.ribbonOuterStroke
            ? buildSegmentBarGeometry(seg.nearLeft, seg.farLeft, palette.railWidth + 4, 2.0)
            : null;
          const rightOutline = palette.ribbonOuterStroke
            ? buildSegmentBarGeometry(seg.nearRight, seg.farRight, palette.railWidth + 4, 2.0)
            : null;
          const segOpacity = seg.opacity;

          return (
            <View key={`seg-${seg.index}`} style={StyleSheet.absoluteFill} pointerEvents="none">
              {bodyBar ? (
                <View
                  testID={`fpv-ar-ribbon-body-${seg.index}`}
                  style={[
                    styles.absoluteBar,
                    {
                      left: bodyBar.left,
                      top: bodyBar.top,
                      width: bodyBar.width,
                      height: bodyBar.height,
                      backgroundColor: palette.ribbonFill,
                      opacity: segOpacity,
                      transform: [{ rotate: `${bodyBar.angleDeg}deg` }],
                    },
                  ]}
                />
              ) : null}

              {leftOutline ? (
                <View
                  style={[
                    styles.absoluteBar,
                    {
                      left: leftOutline.left,
                      top: leftOutline.top,
                      width: leftOutline.width,
                      height: leftOutline.height,
                      backgroundColor: palette.ribbonOuterStroke!,
                      borderRadius: leftOutline.height * 0.5,
                      opacity: segOpacity,
                      transform: [{ rotate: `${leftOutline.angleDeg}deg` }],
                    },
                  ]}
                />
              ) : null}

              {rightOutline ? (
                <View
                  style={[
                    styles.absoluteBar,
                    {
                      left: rightOutline.left,
                      top: rightOutline.top,
                      width: rightOutline.width,
                      height: rightOutline.height,
                      backgroundColor: palette.ribbonOuterStroke!,
                      borderRadius: rightOutline.height * 0.5,
                      opacity: segOpacity,
                      transform: [{ rotate: `${rightOutline.angleDeg}deg` }],
                    },
                  ]}
                />
              ) : null}

              {leftRail ? (
                <View
                  testID={`fpv-ar-ribbon-rail-left-${seg.index}`}
                  style={[
                    styles.absoluteBar,
                    {
                      left: leftRail.left,
                      top: leftRail.top,
                      width: leftRail.width,
                      height: leftRail.height,
                      backgroundColor: palette.ribbonRail,
                      borderRadius: leftRail.height * 0.5,
                      opacity: Math.min(1, segOpacity + 0.12),
                      transform: [{ rotate: `${leftRail.angleDeg}deg` }],
                    },
                  ]}
                />
              ) : null}

              {rightRail ? (
                <View
                  testID={`fpv-ar-ribbon-rail-right-${seg.index}`}
                  style={[
                    styles.absoluteBar,
                    {
                      left: rightRail.left,
                      top: rightRail.top,
                      width: rightRail.width,
                      height: rightRail.height,
                      backgroundColor: palette.ribbonRail,
                      borderRadius: rightRail.height * 0.5,
                      opacity: Math.min(1, segOpacity + 0.12),
                      transform: [{ rotate: `${rightRail.angleDeg}deg` }],
                    },
                  ]}
                />
              ) : null}
            </View>
          );
        })}

        {/* Flowing directional chevrons along ribbon centerline */}
        {projection?.arrows.map(arrow => {
          const armLen = Math.max(6, arrow.scalePx * 0.58);
          const armThick = palette.isDaylight ? 3.2 : 2.4;
          const deg = (arrow.angleRad * 180) / Math.PI;
          const boxSize = Math.max(16, arrow.scalePx);
          const armStyle: ViewStyle = {
            position: 'absolute',
            width: armLen,
            height: armThick,
            borderRadius: armThick * 0.5,
            backgroundColor: palette.arrowColor,
            left: boxSize * 0.5 - armLen * 0.5,
            top: boxSize * 0.5 - armThick * 0.5,
          };

          return (
            <View
              key={`arrow-${arrow.index}`}
              testID={`fpv-ar-arrow-${arrow.index}`}
              style={[
                styles.arrowWrap,
                {
                  left: arrow.screenX - boxSize * 0.5,
                  top: arrow.screenY - boxSize * 0.5,
                  width: boxSize,
                  height: boxSize,
                  opacity: arrow.opacity,
                  transform: [{ rotate: `${deg}deg` }],
                },
              ]}
            >
              <View
                style={[
                  armStyle,
                  {
                    transform: [
                      { translateY: -armLen * 0.24 },
                      { rotate: '34deg' },
                    ],
                  },
                ]}
              />
              <View
                style={[
                  armStyle,
                  {
                    transform: [
                      { translateY: armLen * 0.24 },
                      { rotate: '-34deg' },
                    ],
                  },
                ]}
              />
            </View>
          );
        })}

        {/* Ground goal beacon ellipse */}
        {projection?.goalMarker ? (
          <View
            testID="fpv-ar-goal-beacon"
            style={[
              styles.goalRing,
              {
                left: projection.goalMarker.screenX - projection.goalMarker.radiusPx,
                top: projection.goalMarker.screenY - projection.goalMarker.radiusPx,
                width: projection.goalMarker.radiusPx * 2,
                height: projection.goalMarker.radiusPx * 2,
                borderRadius: projection.goalMarker.radiusPx,
                borderColor: palette.goalColor,
                borderWidth: palette.isDaylight ? 3.5 : 2.5,
                transform: [{ scaleY: 0.44 }],
              },
            ]}
          >
            <View
              style={[
                styles.goalCore,
                {
                  backgroundColor: palette.goalColor,
                },
              ]}
            />
          </View>
        ) : null}
      </View>

      {/* Layer zIndex=3: Long-press ground tap-to-go capture surface */}
      {tapToGoEnabled ? (
        <Pressable
          testID="fpv-ar-gesture-surface"
          style={styles.gestureLayer}
          delayLongPress={longPressDelayMs}
          onLongPress={handleGroundLongPress}
          accessibilityRole="button"
          accessibilityLabel="长按地面指点"
        />
      ) : null}

      {/* Layer zIndex=18: Ground reticle & floating action callout */}
      {activeCandidate ? (
        <View style={styles.calloutLayer} pointerEvents="box-none" testID="fpv-ar-candidate-layer">
          {/* Perspective ground reticle (( ◎ )) */}
          <View
            testID="fpv-ar-reticle"
            pointerEvents="none"
            style={[
              styles.reticleOuter,
              {
                left: activeCandidate.screenX - 24,
                top: activeCandidate.screenY - 24,
                borderColor: activeCandidate.reachable
                  ? palette.reticleReachable
                  : palette.reticleUnreachable,
                borderWidth: palette.isDaylight ? 3 : 2,
                transform: [{ scaleY: 0.46 }],
              },
            ]}
          >
            <View
              style={[
                styles.reticleInner,
                {
                  borderColor: activeCandidate.reachable
                    ? palette.reticleReachable
                    : palette.reticleUnreachable,
                  backgroundColor: activeCandidate.reachable
                    ? 'rgba(62, 106, 225, 0.24)'
                    : 'rgba(239, 68, 68, 0.24)',
                },
              ]}
            />
          </View>

          {/* Reticle center dot */}
          <View
            pointerEvents="none"
            style={[
              styles.reticleDot,
              {
                left: activeCandidate.screenX - 4,
                top: activeCandidate.screenY - 4,
                backgroundColor: activeCandidate.reachable
                  ? palette.reticleReachable
                  : palette.reticleUnreachable,
                borderColor: palette.isDaylight ? '#09090B' : '#FFFFFF',
              },
            ]}
          />

          {/* Floating callout bar: `3.4m · 去这里 · 取消` or `无法到达 · 取消` */}
          {calloutLayout ? (
            <View
              testID="fpv-ar-callout"
              style={[
                styles.calloutCard,
                {
                  left: calloutLayout.left,
                  top: calloutLayout.top,
                  minWidth: calloutLayout.width,
                  minHeight: calloutLayout.height,
                  backgroundColor: palette.cardBg,
                  borderColor: palette.cardBorder,
                  borderWidth: palette.cardBorderWidth,
                },
              ]}
            >
              {activeCandidate.reachable ? (
                <>
                  <Text
                    testID="fpv-ar-distance-label"
                    style={[styles.distanceText, { color: palette.ink }, palette.textShadow]}
                    numberOfLines={1}
                  >
                    {formatArDistanceLabel(activeCandidate.distanceM)}
                  </Text>

                  <Pressable
                    testID="fpv-ar-confirm-button"
                    onPress={handleConfirm}
                    hitSlop={GLOVE_HIT_SLOP}
                    accessibilityRole="button"
                    accessibilityLabel="去这里"
                    style={[
                      styles.actionButton,
                      {
                        backgroundColor: palette.confirmBg,
                        borderColor: palette.confirmBorder,
                        borderWidth: palette.isDaylight ? 2 : 1,
                      },
                    ]}
                  >
                    <Text style={[styles.actionButtonText, { color: palette.confirmInk }]} numberOfLines={1}>
                      去这里
                    </Text>
                  </Pressable>
                </>
              ) : (
                <View
                  testID="fpv-ar-unreachable-badge"
                  style={[
                    styles.unreachablePill,
                    {
                      backgroundColor: palette.dangerBg,
                      borderColor: palette.dangerBorder,
                      borderWidth: palette.isDaylight ? 2 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.unreachableText, { color: palette.dangerInk }]} numberOfLines={1}>
                    {resolveTapToGoStatusLabel(activeCandidate.reason)}
                  </Text>
                </View>
              )}

              <Pressable
                testID="fpv-ar-cancel-button"
                onPress={handleCancel}
                hitSlop={GLOVE_HIT_SLOP}
                accessibilityRole="button"
                accessibilityLabel="取消"
                style={[
                  styles.actionButton,
                  {
                    backgroundColor: palette.cancelBg,
                    borderColor: palette.cancelBorder,
                    borderWidth: palette.isDaylight ? 2 : 1,
                  },
                ]}
              >
                <Text style={[styles.actionButtonText, { color: palette.cancelInk }]} numberOfLines={1}>
                  取消
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export const FpvArPathOverlay = memo(FpvArPathOverlayInner);

const FULL_OVERLAY_STYLE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

const styles = StyleSheet.create({
  root: {
    ...FULL_OVERLAY_STYLE,
    overflow: 'hidden',
  },
  pathLayer: {
    ...FULL_OVERLAY_STYLE,
    zIndex: 2,
  },
  gestureLayer: {
    ...FULL_OVERLAY_STYLE,
    zIndex: 3,
  },
  calloutLayer: {
    ...FULL_OVERLAY_STYLE,
    zIndex: 18,
  },
  absoluteBar: {
    position: 'absolute',
  },
  arrowWrap: {
    position: 'absolute',
  },
  goalRing: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  goalCore: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  reticleOuter: {
    position: 'absolute',
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reticleInner: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
  },
  reticleDot: {
    position: 'absolute',
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
  },
  calloutCard: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  distanceText: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 4,
  },
  actionButton: {
    minWidth: 52,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionButtonText: {
    fontSize: 13,
    fontWeight: '700',
  },
  unreachablePill: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreachableText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
