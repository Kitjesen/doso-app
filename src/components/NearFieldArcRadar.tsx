import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from './AppText';
import {
  getControlThemeTokens,
  normalizeControlVisualTheme,
  type ControlThemeTokens,
  type ControlVisualTheme,
} from '../features/control/controlTheme';
import {
  buildNearFieldRadarDisplayModel,
  type MultiSensorFusionResult,
  type NearfieldAlertKind,
  type NearfieldAlertLevel,
  type NearfieldSectorAlert,
  type ProtectionToggles,
  type SafetyAlertTone,
} from '../features/control/multiSensorSafetyFusion';

export type ProtectionToggleKey = keyof ProtectionToggles;

export type NearFieldArcRadarProps = Readonly<{
  fusionResult: MultiSensorFusionResult;
  theme?: ControlVisualTheme;
  alwaysShowRadar?: boolean;
  showTopBadge?: boolean;
  showShieldControl?: boolean;
  popoverOpen?: boolean;
  defaultPopoverOpen?: boolean;
  onPopoverOpenChange?: (open: boolean) => void;
  onToggleProtection?: (key: ProtectionToggleKey, nextValue: boolean) => void;
  onReverseEscapePress?: () => void;
  radarSize?: number;
}>;

export type NearFieldToneStyle = Readonly<{
  bg: string;
  border: string;
  ink: string;
  dot: string;
}>;

export type NearFieldRadarPalette = Readonly<{
  theme: ControlVisualTheme;
  tokens: ControlThemeTokens;
  isDaylight: boolean;
  surfaceBg: string;
  popoverBg: string;
  borderColor: string;
  borderWidth: number;
  dividerColor: string;
  ink: string;
  inkMuted: string;
  trackBg: string;
  switchOffBg: string;
  switchOnBg: string;
  switchKnobBg: string;
  robotBodyBg: string;
  robotBodyBorder: string;
  tones: Readonly<Record<SafetyAlertTone, NearFieldToneStyle>>;
}>;

export type NearFieldRingBarGeometry = Readonly<{
  ring: 'outer' | 'inner' | 'critical';
  left: number;
  top: number;
  width: number;
  height: number;
  rotateDeg: number;
  active: boolean;
}>;

export type NearFieldSectorGeometry = Readonly<{
  sectorId: number;
  angleDeg: number;
  bars: readonly NearFieldRingBarGeometry[];
}>;

const SHIELD_BUTTON_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 } as const;
const TOGGLE_ROW_HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 6 } as const;
const ESCAPE_BUTTON_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 } as const;

export function resolveNearFieldRadarPalette(theme?: ControlVisualTheme | null): NearFieldRadarPalette {
  const normalized = normalizeControlVisualTheme(theme);
  const tokens = getControlThemeTokens(normalized);
  const isDaylight = normalized === 'daylightHighContrast';

  const tones: Readonly<Record<SafetyAlertTone, NearFieldToneStyle>> = isDaylight
    ? {
        safe: {
          bg: '#ECFDF5',
          border: tokens.safe,
          ink: '#064E3B',
          dot: tokens.safe,
        },
        glass: {
          bg: '#ECFEFF',
          border: tokens.glassWall,
          ink: '#164E63',
          dot: tokens.glassWall,
        },
        warn: {
          bg: '#FFFBEB',
          border: tokens.warn,
          ink: '#78350F',
          dot: tokens.warn,
        },
        danger: {
          bg: '#FEF2F2',
          border: tokens.danger,
          ink: '#7F1D1D',
          dot: tokens.danger,
        },
      }
    : {
        safe: {
          bg: 'rgba(6, 44, 30, 0.92)',
          border: tokens.safe,
          ink: '#A7F3D0',
          dot: tokens.safe,
        },
        glass: {
          bg: 'rgba(6, 36, 44, 0.92)',
          border: tokens.glassWall,
          ink: '#CFFAFE',
          dot: tokens.glassWall,
        },
        warn: {
          bg: 'rgba(42, 26, 4, 0.92)',
          border: tokens.warn,
          ink: '#FDE68A',
          dot: tokens.warn,
        },
        danger: {
          bg: 'rgba(68, 12, 12, 0.94)',
          border: tokens.danger,
          ink: '#FECACA',
          dot: tokens.danger,
        },
      };

  return {
    theme: normalized,
    tokens,
    isDaylight,
    surfaceBg: isDaylight ? '#F8FAFC' : 'rgba(18, 18, 20, 0.86)',
    popoverBg: isDaylight ? '#F8FAFC' : 'rgba(20, 20, 22, 0.96)',
    borderColor: tokens.borderColor,
    borderWidth: tokens.borderWidth,
    dividerColor: tokens.dividerColor,
    ink: tokens.ink,
    inkMuted: tokens.inkMuted,
    trackBg: isDaylight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.14)',
    switchOffBg: isDaylight ? '#CBD5E1' : 'rgba(255, 255, 255, 0.16)',
    switchOnBg: tokens.safe,
    switchKnobBg: '#FFFFFF',
    robotBodyBg: isDaylight ? '#0F172A' : '#F4F4F6',
    robotBodyBorder: isDaylight ? '#FFFFFF' : 'rgba(255, 255, 255, 0.24)',
    tones,
  };
}

function resolveSectorColor(
  kind: NearfieldAlertKind,
  level: NearfieldAlertLevel,
  palette: NearFieldRadarPalette,
): string {
  if (level === 'none' || kind === 'none') return palette.trackBg;
  if (kind === 'glass') return palette.tokens.glassWall;
  if (kind === 'cliff') return palette.tokens.danger;
  if (kind === 'surface_warn') return palette.tokens.warn;
  return level === 'stop' ? palette.tokens.danger : palette.tokens.warn;
}

function isRingActive(sector: NearfieldSectorAlert, ring: 'outer' | 'inner' | 'critical'): boolean {
  if (sector.level === 'none' || sector.ring === 'none') return false;
  if (ring === 'outer') return true;
  if (ring === 'inner') return sector.ring === 'inner' || sector.ring === 'critical';
  return sector.ring === 'critical';
}

export function computeNearFieldSectorGeometry(
  sector: NearfieldSectorAlert,
  radarSize = 168,
): NearFieldSectorGeometry {
  const size = Math.max(120, Math.min(260, Math.round(radarSize)));
  const cx = size * 0.5;
  const cy = size * 0.5;
  const rad = (sector.angleDeg * Math.PI) / 180;
  const sinA = Math.sin(rad);
  const cosA = Math.cos(rad);
  const chordSin = Math.sin((11.5 * Math.PI) / 180);

  const ringSpecs: readonly Readonly<{ ring: 'outer' | 'inner' | 'critical'; radiusFactor: number; thickness: number }>[] = [
    { ring: 'outer', radiusFactor: 0.43, thickness: 5 },
    { ring: 'inner', radiusFactor: 0.34, thickness: 5.5 },
    { ring: 'critical', radiusFactor: 0.25, thickness: 6 },
  ];

  const bars: NearFieldRingBarGeometry[] = ringSpecs.map(spec => {
    const r = size * spec.radiusFactor;
    const width = Math.max(10, Math.round(2 * r * chordSin * 10) / 10);
    const height = spec.thickness;
    const px = cx + r * sinA;
    const py = cy - r * cosA;
    return {
      ring: spec.ring,
      left: Math.round((px - width * 0.5) * 10) / 10,
      top: Math.round((py - height * 0.5) * 10) / 10,
      width,
      height,
      rotateDeg: sector.angleDeg,
      active: isRingActive(sector, spec.ring),
    };
  });

  return {
    sectorId: sector.sectorId,
    angleDeg: sector.angleDeg,
    bars,
  };
}

export function NearFieldArcRadar({
  fusionResult,
  theme = 'darkGlass',
  alwaysShowRadar = false,
  showTopBadge = true,
  showShieldControl = true,
  popoverOpen,
  defaultPopoverOpen = false,
  onPopoverOpenChange,
  onToggleProtection,
  onReverseEscapePress,
  radarSize = 168,
}: NearFieldArcRadarProps) {
  const [internalPopoverOpen, setInternalPopoverOpen] = useState(defaultPopoverOpen);
  const isPopoverOpen = popoverOpen !== undefined ? popoverOpen : internalPopoverOpen;

  const palette = useMemo(() => resolveNearFieldRadarPalette(theme), [theme]);
  const display = useMemo(
    () => buildNearFieldRadarDisplayModel(fusionResult, { alwaysShowRadar }),
    [fusionResult, alwaysShowRadar],
  );

  const clampedSize = Math.max(120, Math.min(260, Math.round(radarSize)));
  const sectorGeometries = useMemo(
    () => fusionResult.sectors.map(sector => computeNearFieldSectorGeometry(sector, clampedSize)),
    [fusionResult.sectors, clampedSize],
  );

  const handleTogglePopover = () => {
    const next = !isPopoverOpen;
    if (popoverOpen === undefined) {
      setInternalPopoverOpen(next);
    }
    onPopoverOpenChange?.(next);
  };

  const handleToggleRow = (key: ProtectionToggleKey, current: boolean) => {
    onToggleProtection?.(key, !current);
  };

  const badgeToneStyle = palette.tones[display.topBadge.tone];
  const shieldToneStyle = palette.tones[display.shieldButton.tone];
  const primaryAccentColor =
    fusionResult.primaryKind === 'glass'
      ? palette.tokens.glassWall
      : fusionResult.primaryKind === 'cliff'
        ? palette.tokens.danger
        : fusionResult.primaryKind === 'surface_warn'
          ? palette.tokens.warn
          : fusionResult.alertLevel === 'stop'
            ? palette.tokens.danger
            : palette.tokens.safe;

  const badgeMeta = display.topBadge.distanceText ?? display.topBadge.statusTag;

  return (
    <View style={styles.root} pointerEvents="box-none" testID="nearfield-hud-root">
      {/* Top Row: 4-char Short Alert Micro-Badge + Shield Health Entry */}
      <View style={styles.topBar} pointerEvents="box-none">
        <View style={styles.topCenterSlot} pointerEvents="box-none">
          {showTopBadge && display.topBadge.visible ? (
            <View
              testID="nearfield-top-badge"
              accessibilityRole="alert"
              accessibilityLabel={display.topBadge.label}
              style={[
                styles.topBadge,
                {
                  backgroundColor: badgeToneStyle.bg,
                  borderColor: badgeToneStyle.border,
                  borderWidth: palette.borderWidth,
                },
              ]}
            >
              <View style={[styles.statusDot, { backgroundColor: badgeToneStyle.dot }]} />
              <Text
                testID="nearfield-top-badge-label"
                style={[
                  styles.topBadgeLabel,
                  { color: badgeToneStyle.ink },
                  palette.tokens.textShadow ? styles.darkTextShadow : null,
                ]}
              >
                {display.topBadge.label}
              </Text>
              {badgeMeta ? (
                <>
                  <View style={[styles.badgeSep, { backgroundColor: badgeToneStyle.border }]} />
                  <Text
                    testID="nearfield-top-badge-meta"
                    style={[
                      styles.topBadgeMeta,
                      { color: badgeToneStyle.ink },
                    ]}
                  >
                    {badgeMeta}
                  </Text>
                </>
              ) : null}
            </View>
          ) : null}
        </View>

        {showShieldControl ? (
          <View style={styles.shieldAnchor} pointerEvents="box-none">
            <Pressable
              testID="nearfield-shield-button"
              accessibilityRole="button"
              accessibilityLabel={display.shieldButton.label}
              accessibilityState={{ expanded: isPopoverOpen }}
              hitSlop={SHIELD_BUTTON_HIT_SLOP}
              onPress={handleTogglePopover}
              style={({ pressed }) => [
                styles.shieldButton,
                {
                  backgroundColor: shieldToneStyle.bg,
                  borderColor: shieldToneStyle.border,
                  borderWidth: palette.borderWidth,
                  opacity: pressed ? 0.82 : 1,
                },
              ]}
            >
              <View style={[styles.statusDot, { backgroundColor: shieldToneStyle.dot }]} />
              <Text
                testID="nearfield-shield-label"
                style={[styles.shieldButtonLabel, { color: shieldToneStyle.ink }]}
              >
                {display.shieldButton.label}
              </Text>
            </Pressable>

            {isPopoverOpen ? (
              <View
                testID="nearfield-health-popover"
                style={[
                  styles.popoverCard,
                  {
                    backgroundColor: palette.popoverBg,
                    borderColor: palette.borderColor,
                    borderWidth: palette.borderWidth,
                  },
                ]}
              >
                {display.toggleItems.map(item => (
                  <Pressable
                    key={item.key}
                    testID={`shield-toggle-${item.key}`}
                    accessibilityRole="switch"
                    accessibilityLabel={item.label}
                    accessibilityState={{ checked: item.enabled }}
                    hitSlop={TOGGLE_ROW_HIT_SLOP}
                    onPress={() => handleToggleRow(item.key, item.enabled)}
                    style={({ pressed }) => [
                      styles.toggleRow,
                      { opacity: pressed ? 0.8 : 1 },
                    ]}
                  >
                    <Text style={[styles.toggleLabel, { color: palette.ink }]}>
                      {item.label}
                    </Text>
                    <View
                      style={[
                        styles.switchTrack,
                        {
                          backgroundColor: item.enabled ? palette.switchOnBg : palette.switchOffBg,
                          borderColor: item.enabled ? palette.switchOnBg : palette.borderColor,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.switchKnob,
                          {
                            backgroundColor: palette.switchKnobBg,
                            transform: [{ translateX: item.enabled ? 16 : 0 }],
                          },
                        ]}
                      />
                    </View>
                  </Pressable>
                ))}

                <View
                  testID="nearfield-sensor-strip"
                  style={[
                    styles.sensorStrip,
                    { borderTopColor: palette.dividerColor },
                  ]}
                >
                  {display.sensorChips.map(chip => (
                    <View
                      key={chip.key}
                      testID={`sensor-health-${chip.key}`}
                      accessibilityLabel={chip.label}
                      style={styles.sensorChip}
                    >
                      <View
                        style={[
                          styles.sensorDot,
                          { backgroundColor: chip.ok ? palette.tokens.safe : palette.tokens.warn },
                        ]}
                      />
                      <Text
                        style={[
                          styles.sensorLabel,
                          { color: chip.ok ? palette.ink : palette.tokens.warn },
                        ]}
                      >
                        {chip.label}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      {/* Bottom Near-Field 12-Sector Arc Radar (zero-noise hidden when clear) */}
      {display.radarVisible ? (
        <View style={styles.bottomRadarDock} pointerEvents="box-none">
          <View
            testID="nearfield-arc-radar"
            style={[
              styles.radarPlate,
              {
                width: clampedSize,
                height: clampedSize,
                borderRadius: clampedSize * 0.5,
                backgroundColor: palette.surfaceBg,
                borderColor: palette.borderColor,
                borderWidth: palette.borderWidth,
              },
            ]}
          >
            {fusionResult.sectors.map((sector, index) => {
              const geom = sectorGeometries[index];
              const activeColor = resolveSectorColor(sector.kind, sector.level, palette);
              const isFrontArc = Math.abs(sector.angleDeg) <= 60;
              return (
                <View
                  key={sector.sectorId}
                  testID={`nearfield-sector-${sector.sectorId}`}
                  accessibilityLabel={`${sector.sectorId}`}
                  style={StyleSheet.absoluteFill}
                  pointerEvents="none"
                >
                  {geom.bars.map(bar => (
                    <View
                      key={bar.ring}
                      testID={`nearfield-sector-${sector.sectorId}-${bar.ring}`}
                      style={[
                        styles.arcBar,
                        {
                          left: bar.left,
                          top: bar.top,
                          width: bar.width,
                          height: bar.height,
                          borderRadius: bar.height * 0.5,
                          backgroundColor: bar.active ? activeColor : palette.trackBg,
                          opacity: bar.active
                            ? bar.ring === 'critical'
                              ? 1
                              : bar.ring === 'inner'
                                ? 0.92
                                : 0.78
                            : isFrontArc
                              ? 0.26
                              : 0.12,
                          transform: [{ rotate: `${bar.rotateDeg}deg` }],
                        },
                      ]}
                    />
                  ))}
                </View>
              );
            })}

            {/* Center Top-Down Robot Silhouette */}
            <View testID="nearfield-robot-marker" style={styles.robotCenter} pointerEvents="none">
              <View
                style={[
                  styles.headingChevron,
                  { borderBottomColor: primaryAccentColor },
                ]}
              />
              <View
                style={[
                  styles.robotBody,
                  {
                    backgroundColor: palette.robotBodyBg,
                    borderColor: palette.robotBodyBorder,
                  },
                ]}
              />
            </View>

            {/* Nearest Distance Readout */}
            {display.nearestDistanceText ? (
              <View
                testID="nearfield-distance-readout"
                style={[
                  styles.distanceChip,
                  {
                    backgroundColor: badgeToneStyle.bg,
                    borderColor: badgeToneStyle.border,
                    borderWidth: palette.borderWidth,
                  },
                ]}
              >
                <Text style={[styles.distanceText, { color: badgeToneStyle.ink }]}>
                  {display.nearestDistanceText}
                </Text>
              </View>
            ) : null}

            {/* Cliff Stop Downward Cue */}
            {display.showCliffEscapeCue ? (
              <Text
                testID="nearfield-cliff-arrows"
                style={[styles.cliffArrows, { color: palette.tokens.danger }]}
              >
                ▼▼▼
              </Text>
            ) : null}
          </View>

          {display.showCliffEscapeCue && onReverseEscapePress ? (
            <Pressable
              testID="nearfield-reverse-escape-btn"
              accessibilityRole="button"
              accessibilityLabel={display.cliffEscapeLabel}
              hitSlop={ESCAPE_BUTTON_HIT_SLOP}
              onPress={onReverseEscapePress}
              style={({ pressed }) => [
                styles.escapeButton,
                {
                  backgroundColor: palette.tokens.fsdBlue,
                  borderColor: palette.tokens.fsdBlueBorder,
                  borderWidth: palette.borderWidth,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <Text style={styles.escapeButtonLabel}>{display.cliffEscapeLabel}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    minHeight: 40,
  },
  topCenterSlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  topBadgeLabel: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  topBadgeMeta: {
    fontSize: 12,
    fontWeight: '700',
  },
  badgeSep: {
    width: 1,
    height: 11,
    opacity: 0.45,
  },
  darkTextShadow: {
    textShadowColor: 'rgba(0, 0, 0, 0.82)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  shieldAnchor: {
    alignItems: 'flex-end',
    position: 'relative',
    zIndex: 35,
  },
  shieldButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minWidth: 74,
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  shieldButtonLabel: {
    fontSize: 12,
    fontWeight: '800',
  },
  popoverCard: {
    marginTop: 8,
    width: 224,
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
  },
  toggleLabel: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  switchTrack: {
    width: 40,
    height: 22,
    borderRadius: 999,
    borderWidth: 1,
    padding: 2,
    justifyContent: 'center',
  },
  switchKnob: {
    width: 16,
    height: 16,
    borderRadius: 999,
  },
  sensorStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  sensorChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sensorDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
  },
  sensorLabel: {
    fontSize: 11,
    fontWeight: '700',
  },
  bottomRadarDock: {
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  radarPlate: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  arcBar: {
    position: 'absolute',
  },
  robotCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  headingChevron: {
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderBottomWidth: 9,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  robotBody: {
    width: 22,
    height: 28,
    borderRadius: 6,
    borderWidth: 1.5,
  },
  distanceChip: {
    position: 'absolute',
    bottom: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  distanceText: {
    fontSize: 11,
    fontWeight: '800',
  },
  cliffArrows: {
    position: 'absolute',
    top: 12,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 3,
  },
  escapeButton: {
    minWidth: 88,
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  escapeButtonLabel: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
});
