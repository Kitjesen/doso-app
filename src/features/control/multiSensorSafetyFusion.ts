/**
 * P2-05 Multi-Sensor Safety Fusion Engine (Frameless Glass + Near-Field Cliff + Slippery/Dark Surface).
 *
 * Four-dimensional confidence fusion:
 * 1. Front vision glass shield & surface texture classifier
 * 2. 60GHz mmWave / ultrasonic near-field echo + LiDAR penetration differential
 * 3. Downward depth drop-off & NaN hole analyzer
 * 4. Foot-drop overreach & IMU collision proprioceptive safety backup
 *
 * Pure TypeScript module with zero external runtime dependencies.
 */

export const NEARFIELD_SECTOR_COUNT = 12;
export const NEARFIELD_SECTOR_STEP_DEG = 30;
export const DEFAULT_NOMINAL_FLOOR_HEIGHT_M = 0.39;
export const DEFAULT_NEARFIELD_MAX_RANGE_M = 1.8;

export type NearfieldAlertKind = 'none' | 'glass' | 'cliff' | 'obstacle' | 'surface_warn';
export type NearfieldAlertLevel = 'none' | 'caution' | 'stop';
export type NearfieldDistanceRing = 'none' | 'outer' | 'inner' | 'critical';

export type SafetyFusionDecision =
  | 'CLEAR'
  | 'SURFACE_CAUTION'
  | 'OBSTACLE_CAUTION'
  | 'GLASS_CAUTION'
  | 'OBSTACLE_STOP'
  | 'GLASS_STOP'
  | 'CLIFF_STOP'
  | 'FOOT_DROP_ESTOP';

export type SafetyAlertTone = 'safe' | 'glass' | 'warn' | 'danger';
export type SensorHealthStatus = 'healthy' | 'degraded' | 'critical';
export type SensorDimensionKey = 'frontVision' | 'nearfieldRadar' | 'downwardDepth' | 'footImu';
export type SurfaceMaterialHint = 'normal' | 'dark_carpet' | 'wet_puddle' | 'reflective_floor' | 'unknown';

export type VirtualGlassPlane3D = Readonly<{
  p1: readonly [number, number, number];
  p2: readonly [number, number, number];
  heightM: number;
}>;

export type NearfieldSectorAlert = Readonly<{
  sectorId: number; // 0..11 (30 deg per sector, 0 = straight ahead)
  angleDeg: number; // -150..180 deg (positive = clockwise / right)
  distanceM: number; // meters, Infinity when clear
  kind: NearfieldAlertKind;
  level: NearfieldAlertLevel;
  ring: NearfieldDistanceRing;
  confidence: number; // [0, 1]
  plane3d?: VirtualGlassPlane3D;
}>;

export type ProtectionToggles = Readonly<{
  glassShieldEnabled: boolean;
  cliffGuardEnabled: boolean;
  darkSurfaceFilterEnabled: boolean;
}>;

export type ProtectionHealth = Readonly<{
  frontVisionOk: boolean;
  nearfieldRadarOk: boolean;
  downwardDepthOk: boolean;
  footImuOk: boolean;
  glassShieldEnabled: boolean;
  cliffGuardEnabled: boolean;
  darkSurfaceFilterEnabled: boolean;
  status: SensorHealthStatus;
  degradedSensors: readonly SensorDimensionKey[];
}>;

export type VisionSectorHint = Readonly<{
  sectorId?: number;
  angleDeg?: number;
  glassConfidence?: number;
  specularConfidence?: number;
  distanceM?: number | null;
}>;

export type VisionGlassShieldInput = Readonly<{
  healthy: boolean;
  glassConfidence?: number; // p_vis in [0, 1]
  specularConfidence?: number; // p_spec in [0, 1]
  glassDistanceM?: number | null;
  glassAngleDeg?: number;
  surfaceType?: SurfaceMaterialHint;
  surfaceConfidence?: number; // [0, 1]
  sectorHints?: readonly VisionSectorHint[];
}>;

export type RadarSectorReading = Readonly<{
  sectorId?: number;
  angleDeg?: number;
  rfDistanceM: number | null; // 60GHz mmWave or ultrasonic echo distance
  lidarDistanceM?: number | null; // co-located LiDAR distance at same azimuth
  echoStrength?: number; // [0, 1]
  groundPlaneContinuous?: boolean; // continuous near-ground floor echo (~ -0.39m)
  lidarSpecularConfidence?: number; // p_spec from LiDAR intensity/reflection
}>;

export type NearfieldRadarInput = Readonly<{
  healthy: boolean;
  source?: 'mmwave_60g' | 'ultrasonic' | 'hybrid';
  sectors?: readonly RadarSectorReading[];
  frontRfDistanceM?: number | null;
  frontLidarDistanceM?: number | null;
  frontEchoStrength?: number;
  groundPlaneContinuous?: boolean;
  lidarSpecularConfidence?: number;
}>;

export type DownwardDepthSectorReading = Readonly<{
  sectorId?: number;
  angleDeg?: number;
  heightDeltaM: number | null; // negative means drop below nominal floor, e.g. -0.32m
  distanceM?: number | null;
  nanRatio?: number; // [0, 1]
  stepEdgeSharpness?: number; // [0, 1]
  lidarDiscontinuity?: boolean;
}>;

export type DownwardDepthInput = Readonly<{
  healthy: boolean;
  heightDeltaM?: number | null; // negative means drop below floor (<= -0.25m = cliff)
  cliffDistanceM?: number | null;
  cliffAngleDeg?: number;
  nanRatio?: number; // [0, 1]
  stepEdgeSharpness?: number; // [0, 1]
  lidarDiscontinuity?: boolean;
  sectors?: readonly DownwardDepthSectorReading[];
}>;

export type FootImuProprioceptionInput = Readonly<{
  healthy: boolean;
  swingFootOverreachM?: number; // > 0.06m below nominal stance plane
  footContactForceN?: number; // < 15N indicates unsupported foot
  footDropDurationMs?: number; // >= 50ms triggers emergency stop
  imuImpactG?: number; // sudden frontal shock for proprioceptive glass fallback
  imuPitchRateDps?: number; // sudden forward pitch drop rate
  impactAngleDeg?: number;
}>;

export type MultiSensorSafetyFrame = Readonly<{
  timestampMs?: number;
  robotSpeedMps?: number;
  vision?: VisionGlassShieldInput;
  radar?: NearfieldRadarInput;
  downwardDepth?: DownwardDepthInput;
  proprioception?: FootImuProprioceptionInput;
  toggles?: Partial<ProtectionToggles>;
}>;

export type MultiSensorFusionConfig = Readonly<{
  glassConfirmFrames: number;
  glassConfidenceThreshold: number;
  glassCriticalImmediateDistanceM: number;
  glassCriticalConfidenceThreshold: number;
  glassStopDistanceM: number;
  glassCautionDistanceM: number;
  glassMinRfDistanceM: number;
  glassMaxRfDistanceM: number;
  glassPenetrationDeltaM: number;
  radarPenetrationBaseProb: number;
  cliffDropThresholdM: number;
  cliffStopDistanceM: number;
  cliffCautionDistanceM: number;
  surfaceNanRatioThreshold: number;
  surfaceVisualConfidenceThreshold: number;
  surfaceCautionMaxSpeedMps: number;
  footDropOverreachM: number;
  footDropForceThresholdN: number;
  footDropDurationThresholdMs: number;
  imuImpactFallbackG: number;
  obstacleStopDistanceM: number;
  obstacleCautionDistanceM: number;
  radarOuterRingM: number;
  radarInnerRingM: number;
  radarCriticalRingM: number;
  nominalMaxSpeedMps: number;
  nominalFloorHeightM: number;
}>;

export type DimensionConfidences = Readonly<{
  visionGlass: number;
  radarGlass: number;
  specularGlass: number;
  fusedGlass: number;
  downwardCliff: number;
  surfaceSlip: number;
  footImuEmergency: number;
}>;

export type SafetyBadgeLabel = '' | '前方玻璃' | '前方落差' | '注意防滑' | '前方障碍';

export type SafetyBadgeModel = Readonly<{
  visible: boolean;
  label: SafetyBadgeLabel;
  statusTag: string | null;
  distanceText: string | null;
  tone: SafetyAlertTone;
}>;

export type MultiSensorFusionResult = Readonly<{
  decision: SafetyFusionDecision;
  primaryKind: NearfieldAlertKind;
  alertLevel: NearfieldAlertLevel;
  tone: SafetyAlertTone;
  shouldStop: boolean;
  emergencyStop: boolean;
  blockForward: boolean;
  allowReverseEscape: boolean;
  enableFootProbing: boolean;
  centerOfMassShiftBack: boolean;
  falseCliffSuppressed: boolean;
  glassConfirmed: boolean;
  glassStreakFrames: number;
  proprioFallbackTriggered: boolean;
  maxSpeedMps: number;
  nearestDistanceM: number | null;
  nearestSectorId: number | null;
  confidences: DimensionConfidences;
  sectors: readonly NearfieldSectorAlert[];
  virtualGlassWalls: readonly VirtualGlassPlane3D[];
  health: ProtectionHealth;
  badge: SafetyBadgeModel;
  radarVisible: boolean;
  timestampMs: number;
}>;

export type MultiSensorFusionState = Readonly<{
  glassStreakBySector: readonly number[];
  maxGlassStreak: number;
  lastTimestampMs: number;
  lastDecision: SafetyFusionDecision;
}>;

export type ProtectionToggleItem = Readonly<{
  key: keyof ProtectionToggles;
  label: '玻璃防护' | '防跌落' | '涉水降敏';
  enabled: boolean;
}>;

export type SensorHealthChip = Readonly<{
  key: SensorDimensionKey;
  label: '前视' | '雷达' | '下视' | '足端';
  ok: boolean;
}>;

export type NearFieldRadarDisplayModel = Readonly<{
  radarVisible: boolean;
  topBadge: SafetyBadgeModel;
  nearestDistanceText: string | null;
  shieldButton: Readonly<{
    label: '防护开' | '防护异常' | '部分关闭';
    tone: 'safe' | 'warn' | 'danger';
  }>;
  toggleItems: readonly ProtectionToggleItem[];
  sensorChips: readonly SensorHealthChip[];
  showCliffEscapeCue: boolean;
  cliffEscapeLabel: '后退脱困';
}>;

export const DEFAULT_PROTECTION_TOGGLES: ProtectionToggles = Object.freeze({
  glassShieldEnabled: true,
  cliffGuardEnabled: true,
  darkSurfaceFilterEnabled: true,
});

export const DEFAULT_FUSION_CONFIG: MultiSensorFusionConfig = Object.freeze({
  glassConfirmFrames: 3,
  glassConfidenceThreshold: 0.75,
  glassCriticalImmediateDistanceM: 0.6,
  glassCriticalConfidenceThreshold: 0.85,
  glassStopDistanceM: 1.0,
  glassCautionDistanceM: 1.8,
  glassMinRfDistanceM: 0.15,
  glassMaxRfDistanceM: 2.2,
  glassPenetrationDeltaM: 0.6,
  radarPenetrationBaseProb: 0.92,
  cliffDropThresholdM: -0.25,
  cliffStopDistanceM: 0.95,
  cliffCautionDistanceM: 1.6,
  surfaceNanRatioThreshold: 0.4,
  surfaceVisualConfidenceThreshold: 0.55,
  surfaceCautionMaxSpeedMps: 0.35,
  footDropOverreachM: 0.06,
  footDropForceThresholdN: 15,
  footDropDurationThresholdMs: 50,
  imuImpactFallbackG: 1.8,
  obstacleStopDistanceM: 0.6,
  obstacleCautionDistanceM: 1.8,
  radarOuterRingM: 1.8,
  radarInnerRingM: 1.2,
  radarCriticalRingM: 0.6,
  nominalMaxSpeedMps: 1.2,
  nominalFloorHeightM: DEFAULT_NOMINAL_FLOOR_HEIGHT_M,
});

function clamp01(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function finitePositiveOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

function finiteOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
}

function roundMetric(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function normalizeAngleDeg(angleDeg: number): number {
  if (typeof angleDeg !== 'number' || !Number.isFinite(angleDeg)) return 0;
  let wrapped = ((angleDeg + 180) % 360 + 360) % 360 - 180;
  if (wrapped <= -180) wrapped += 360;
  return wrapped === 0 ? 0 : wrapped;
}

export function sectorIdToAngleDeg(sectorId: number): number {
  const safeId = ((Math.round(Number.isFinite(sectorId) ? sectorId : 0) % NEARFIELD_SECTOR_COUNT) + NEARFIELD_SECTOR_COUNT) % NEARFIELD_SECTOR_COUNT;
  return safeId <= 6 ? safeId * NEARFIELD_SECTOR_STEP_DEG : (safeId - NEARFIELD_SECTOR_COUNT) * NEARFIELD_SECTOR_STEP_DEG;
}

export function angleDegToSectorId(angleDeg: number): number {
  const norm = normalizeAngleDeg(angleDeg);
  const raw = Math.round(norm / NEARFIELD_SECTOR_STEP_DEG);
  return ((raw % NEARFIELD_SECTOR_COUNT) + NEARFIELD_SECTOR_COUNT) % NEARFIELD_SECTOR_COUNT;
}

function resolveSectorId(sectorId?: number, angleDeg?: number): number {
  if (typeof sectorId === 'number' && Number.isFinite(sectorId)) {
    return ((Math.round(sectorId) % NEARFIELD_SECTOR_COUNT) + NEARFIELD_SECTOR_COUNT) % NEARFIELD_SECTOR_COUNT;
  }
  return angleDegToSectorId(angleDeg ?? 0);
}

export function classifyDistanceRing(
  distanceM: number,
  config: Partial<MultiSensorFusionConfig> = {},
): NearfieldDistanceRing {
  const cfg = mergeConfig(config);
  if (typeof distanceM !== 'number' || !Number.isFinite(distanceM) || distanceM < 0) return 'none';
  if (distanceM <= cfg.radarCriticalRingM) return 'critical';
  if (distanceM <= cfg.radarInnerRingM) return 'inner';
  if (distanceM <= cfg.radarOuterRingM) return 'outer';
  return 'none';
}

function mergeConfig(overrides?: Partial<MultiSensorFusionConfig>): MultiSensorFusionConfig {
  if (!overrides) return DEFAULT_FUSION_CONFIG;
  return {
    ...DEFAULT_FUSION_CONFIG,
    ...overrides,
  };
}

function resolveToggles(raw?: Partial<ProtectionToggles>): ProtectionToggles {
  return {
    glassShieldEnabled: typeof raw?.glassShieldEnabled === 'boolean' ? raw.glassShieldEnabled : DEFAULT_PROTECTION_TOGGLES.glassShieldEnabled,
    cliffGuardEnabled: typeof raw?.cliffGuardEnabled === 'boolean' ? raw.cliffGuardEnabled : DEFAULT_PROTECTION_TOGGLES.cliffGuardEnabled,
    darkSurfaceFilterEnabled:
      typeof raw?.darkSurfaceFilterEnabled === 'boolean'
        ? raw.darkSurfaceFilterEnabled
        : DEFAULT_PROTECTION_TOGGLES.darkSurfaceFilterEnabled,
  };
}

/**
 * Bayesian Noisy-OR glass probability fusion:
 * P_glass = 1 - (1 - p_rf) * (1 - p_vis) * (1 - p_spec)
 */
export function computeBayesianGlassConfidence(pRf: number, pVis: number, pSpec: number): number {
  const rf = clamp01(pRf);
  const vis = clamp01(pVis);
  const spec = clamp01(pSpec);
  return roundMetric(1 - (1 - rf) * (1 - vis) * (1 - spec), 4);
}

/**
 * Golden frameless glass criterion:
 * Radar echo in [0.15, 2.2]m while LiDAR penetrates past it (deltaR = r_lidar - r_rf > 0.6m)
 * or LiDAR returns no hit (Infinity) against a strong planar radar echo.
 */
export function computeRadarPenetrationProbability(
  rfDistanceM: number | null,
  lidarDistanceM: number | null | undefined,
  echoStrength?: number,
  config: Partial<MultiSensorFusionConfig> = {},
): number {
  const cfg = mergeConfig(config);
  const rf = finitePositiveOrNull(rfDistanceM);
  if (rf === null || rf < cfg.glassMinRfDistanceM || rf > cfg.glassMaxRfDistanceM) {
    return 0;
  }
  const strength = typeof echoStrength === 'number' && Number.isFinite(echoStrength) ? clamp01(echoStrength) : 0.85;
  if (strength < 0.35) {
    return 0;
  }

  let penetrated = false;
  let deltaFactor = 1;
  if (lidarDistanceM === Infinity) {
    penetrated = strength >= 0.65;
  } else {
    const lidar = finitePositiveOrNull(lidarDistanceM);
    if (lidar !== null) {
      const deltaR = lidar - rf;
      if (deltaR > cfg.glassPenetrationDeltaM) {
        penetrated = true;
        deltaFactor = Math.min(1, 0.92 + Math.min(0.08, (deltaR - cfg.glassPenetrationDeltaM) * 0.08));
      }
    }
  }

  if (!penetrated) return 0;

  const strengthScale = strength >= 0.7 ? 1 : 0.72 + ((strength - 0.35) / 0.35) * 0.28;
  return roundMetric(Math.min(0.96, cfg.radarPenetrationBaseProb * strengthScale * deltaFactor), 4);
}

function buildVirtualGlassPlane(angleDeg: number, distanceM: number, halfWidthM = 0.6): VirtualGlassPlane3D {
  const rad = (angleDeg * Math.PI) / 180;
  // Base-link frame: +X forward, +Y left; clockwise HUD angleDeg maps to -rad around +Z.
  const cx = distanceM * Math.cos(rad);
  const cy = -distanceM * Math.sin(rad);
  const tx = Math.sin(rad);
  const ty = Math.cos(rad);
  return {
    p1: [roundMetric(cx - tx * halfWidthM, 3), roundMetric(cy - ty * halfWidthM, 3), 0],
    p2: [roundMetric(cx + tx * halfWidthM, 3), roundMetric(cy + ty * halfWidthM, 3), 0],
    heightM: 1.8,
  };
}

function formatDistanceText(distanceM: number | null): string | null {
  if (distanceM === null || !Number.isFinite(distanceM) || distanceM < 0) return null;
  if (distanceM < 1) return `${distanceM.toFixed(2)}m`;
  return `${distanceM.toFixed(1)}m`;
}

export function createInitialFusionState(): MultiSensorFusionState {
  return {
    glassStreakBySector: new Array<number>(NEARFIELD_SECTOR_COUNT).fill(0),
    maxGlassStreak: 0,
    lastTimestampMs: 0,
    lastDecision: 'CLEAR',
  };
}

type MutableSectorAccum = {
  sectorId: number;
  angleDeg: number;
  rfDistanceM: number | null;
  lidarDistanceM: number | null | undefined;
  echoStrength: number;
  groundPlaneContinuous: boolean | null;
  pRf: number;
  pVis: number;
  pSpec: number;
  visDistanceM: number | null;
  downwardHeightDeltaM: number | null;
  downwardDistanceM: number | null;
  downwardNanRatio: number;
  stepEdgeSharpness: number;
  lidarDiscontinuity: boolean;
};

function createSectorAccums(): MutableSectorAccum[] {
  const list: MutableSectorAccum[] = [];
  for (let id = 0; id < NEARFIELD_SECTOR_COUNT; id += 1) {
    list.push({
      sectorId: id,
      angleDeg: sectorIdToAngleDeg(id),
      rfDistanceM: null,
      lidarDistanceM: undefined,
      echoStrength: 0,
      groundPlaneContinuous: null,
      pRf: 0,
      pVis: 0,
      pSpec: 0,
      visDistanceM: null,
      downwardHeightDeltaM: null,
      downwardDistanceM: null,
      downwardNanRatio: 0,
      stepEdgeSharpness: 0,
      lidarDiscontinuity: false,
    });
  }
  return list;
}

function decisionPriority(decision: SafetyFusionDecision): number {
  switch (decision) {
    case 'FOOT_DROP_ESTOP':
      return 7;
    case 'CLIFF_STOP':
      return 6;
    case 'GLASS_STOP':
      return 5;
    case 'OBSTACLE_STOP':
      return 4;
    case 'GLASS_CAUTION':
      return 3;
    case 'OBSTACLE_CAUTION':
      return 2;
    case 'SURFACE_CAUTION':
      return 1;
    case 'CLEAR':
    default:
      return 0;
  }
}

function levelPriority(level: NearfieldAlertLevel): number {
  if (level === 'stop') return 2;
  if (level === 'caution') return 1;
  return 0;
}

function kindPriority(kind: NearfieldAlertKind): number {
  switch (kind) {
    case 'cliff':
      return 4;
    case 'glass':
      return 3;
    case 'obstacle':
      return 2;
    case 'surface_warn':
      return 1;
    case 'none':
    default:
      return 0;
  }
}

function buildProtectionHealth(
  frame: MultiSensorSafetyFrame,
  toggles: ProtectionToggles,
): ProtectionHealth {
  const frontVisionOk = frame.vision ? Boolean(frame.vision.healthy) : true;
  const nearfieldRadarOk = frame.radar ? Boolean(frame.radar.healthy) : true;
  const downwardDepthOk = frame.downwardDepth ? Boolean(frame.downwardDepth.healthy) : true;
  const footImuOk = frame.proprioception ? Boolean(frame.proprioception.healthy) : true;

  const degradedSensors: SensorDimensionKey[] = [];
  if (!frontVisionOk) degradedSensors.push('frontVision');
  if (!nearfieldRadarOk) degradedSensors.push('nearfieldRadar');
  if (!downwardDepthOk) degradedSensors.push('downwardDepth');
  if (!footImuOk) degradedSensors.push('footImu');

  let status: SensorHealthStatus = 'healthy';
  if (degradedSensors.length >= 2) {
    status = 'critical';
  } else if (degradedSensors.length === 1) {
    status = 'degraded';
  }

  return {
    frontVisionOk,
    nearfieldRadarOk,
    downwardDepthOk,
    footImuOk,
    glassShieldEnabled: toggles.glassShieldEnabled,
    cliffGuardEnabled: toggles.cliffGuardEnabled,
    darkSurfaceFilterEnabled: toggles.darkSurfaceFilterEnabled,
    status,
    degradedSensors,
  };
}

function computeDegradedSpeedCap(health: ProtectionHealth, cfg: MultiSensorFusionConfig): number {
  let cap = cfg.nominalMaxSpeedMps;
  if (!health.frontVisionOk) cap = Math.min(cap, 0.8);
  if (!health.nearfieldRadarOk) cap = Math.min(cap, 0.6);
  if (!health.downwardDepthOk) cap = Math.min(cap, 0.5);
  if (!health.footImuOk) cap = Math.min(cap, 0.65);
  if (health.status === 'critical') cap = Math.min(cap, 0.35);
  return cap;
}

/**
 * Pure multi-frame reducer for 4D multi-sensor safety fusion.
 * Defaults to 3 consecutive confirmation frames for frameless glass unless critically close (<0.6m) or IMU-impacted.
 */
export function stepMultiSensorSafetyFusion(
  prevState: MultiSensorFusionState,
  frame: MultiSensorSafetyFrame,
  configOverrides?: Partial<MultiSensorFusionConfig>,
): Readonly<{ state: MultiSensorFusionState; result: MultiSensorFusionResult }> {
  const cfg = mergeConfig(configOverrides);
  const toggles = resolveToggles(frame.toggles);
  const health = buildProtectionHealth(frame, toggles);
  const accums = createSectorAccums();

  const timestampMs =
    typeof frame.timestampMs === 'number' && Number.isFinite(frame.timestampMs)
      ? frame.timestampMs
      : prevState.lastTimestampMs + 40;

  // 1. Ingest Dimension 1: Front vision glass shield & surface hints
  const visionHealthy = health.frontVisionOk && Boolean(frame.vision);
  const surfaceType: SurfaceMaterialHint = visionHealthy ? (frame.vision?.surfaceType ?? 'normal') : 'unknown';
  const surfaceConfidence = visionHealthy ? clamp01(frame.vision?.surfaceConfidence) : 0;
  const isSlipperyOrDarkSurfaceVisual =
    visionHealthy &&
    (surfaceType === 'dark_carpet' || surfaceType === 'wet_puddle' || surfaceType === 'reflective_floor') &&
    surfaceConfidence >= cfg.surfaceVisualConfidenceThreshold;

  if (visionHealthy && frame.vision) {
    const baseVis = clamp01(frame.vision.glassConfidence);
    const baseSpec = clamp01(frame.vision.specularConfidence);
    const baseDist = finitePositiveOrNull(frame.vision.glassDistanceM);
    if (baseVis > 0 || baseSpec > 0) {
      const sid = resolveSectorId(undefined, frame.vision.glassAngleDeg ?? 0);
      accums[sid].pVis = Math.max(accums[sid].pVis, baseVis);
      accums[sid].pSpec = Math.max(accums[sid].pSpec, baseSpec);
      if (baseDist !== null) {
        accums[sid].visDistanceM = accums[sid].visDistanceM === null ? baseDist : Math.min(accums[sid].visDistanceM, baseDist);
      }
    }
    for (const hint of frame.vision.sectorHints ?? []) {
      const sid = resolveSectorId(hint.sectorId, hint.angleDeg);
      accums[sid].pVis = Math.max(accums[sid].pVis, clamp01(hint.glassConfidence));
      accums[sid].pSpec = Math.max(accums[sid].pSpec, clamp01(hint.specularConfidence));
      const d = finitePositiveOrNull(hint.distanceM);
      if (d !== null) {
        accums[sid].visDistanceM = accums[sid].visDistanceM === null ? d : Math.min(accums[sid].visDistanceM, d);
      }
    }
  }

  // 2. Ingest Dimension 2: 60GHz mmWave / ultrasonic radar + LiDAR penetration
  const radarHealthy = health.nearfieldRadarOk && Boolean(frame.radar);
  let globalGroundPlaneContinuous: boolean | null = null;
  if (radarHealthy && frame.radar) {
    if (typeof frame.radar.groundPlaneContinuous === 'boolean') {
      globalGroundPlaneContinuous = frame.radar.groundPlaneContinuous;
    }
    const frontRf = finitePositiveOrNull(frame.radar.frontRfDistanceM);
    if (frontRf !== null || typeof frame.radar.lidarSpecularConfidence === 'number') {
      const s0 = accums[0];
      if (frontRf !== null) {
        s0.rfDistanceM = s0.rfDistanceM === null ? frontRf : Math.min(s0.rfDistanceM, frontRf);
      }
      if (frame.radar.frontLidarDistanceM !== undefined) {
        s0.lidarDistanceM = frame.radar.frontLidarDistanceM;
      }
      if (typeof frame.radar.frontEchoStrength === 'number') {
        s0.echoStrength = Math.max(s0.echoStrength, clamp01(frame.radar.frontEchoStrength));
      } else if (frontRf !== null) {
        s0.echoStrength = Math.max(s0.echoStrength, 0.85);
      }
      if (typeof frame.radar.groundPlaneContinuous === 'boolean') {
        s0.groundPlaneContinuous = frame.radar.groundPlaneContinuous;
      }
      s0.pSpec = Math.max(s0.pSpec, clamp01(frame.radar.lidarSpecularConfidence));
    }

    for (const reading of frame.radar.sectors ?? []) {
      const sid = resolveSectorId(reading.sectorId, reading.angleDeg);
      const s = accums[sid];
      const rf = finitePositiveOrNull(reading.rfDistanceM);
      if (rf !== null) {
        if (s.rfDistanceM === null || rf < s.rfDistanceM) {
          s.rfDistanceM = rf;
          s.lidarDistanceM = reading.lidarDistanceM;
        }
        const strength = typeof reading.echoStrength === 'number' ? clamp01(reading.echoStrength) : 0.85;
        s.echoStrength = Math.max(s.echoStrength, strength);
      } else if (reading.lidarDistanceM !== undefined && s.lidarDistanceM === undefined) {
        s.lidarDistanceM = reading.lidarDistanceM;
      }
      if (typeof reading.groundPlaneContinuous === 'boolean') {
        s.groundPlaneContinuous = reading.groundPlaneContinuous;
        if (sid === 0 && globalGroundPlaneContinuous === null) {
          globalGroundPlaneContinuous = reading.groundPlaneContinuous;
        }
      }
      s.pSpec = Math.max(s.pSpec, clamp01(reading.lidarSpecularConfidence));
    }

    for (const s of accums) {
      s.pRf = computeRadarPenetrationProbability(s.rfDistanceM, s.lidarDistanceM, s.echoStrength, cfg);
    }
  }

  // 3. Ingest Dimension 3: Downward depth drop-off & NaN hole analysis
  const depthHealthy = health.downwardDepthOk && Boolean(frame.downwardDepth);
  if (depthHealthy && frame.downwardDepth) {
    const baseHeightDelta = finiteOrNull(frame.downwardDepth.heightDeltaM);
    const baseNan = clamp01(frame.downwardDepth.nanRatio);
    const baseEdge = clamp01(frame.downwardDepth.stepEdgeSharpness);
    const baseDist = finitePositiveOrNull(frame.downwardDepth.cliffDistanceM);
    const baseLidarDisc = Boolean(frame.downwardDepth.lidarDiscontinuity);

    if (baseHeightDelta !== null || baseNan > 0 || baseEdge > 0 || baseLidarDisc) {
      const sid = resolveSectorId(undefined, frame.downwardDepth.cliffAngleDeg ?? 0);
      const s = accums[sid];
      if (baseHeightDelta !== null) {
        s.downwardHeightDeltaM =
          s.downwardHeightDeltaM === null ? baseHeightDelta : Math.min(s.downwardHeightDeltaM, baseHeightDelta);
      }
      if (baseDist !== null) {
        s.downwardDistanceM = s.downwardDistanceM === null ? baseDist : Math.min(s.downwardDistanceM, baseDist);
      }
      s.downwardNanRatio = Math.max(s.downwardNanRatio, baseNan);
      s.stepEdgeSharpness = Math.max(s.stepEdgeSharpness, baseEdge);
      s.lidarDiscontinuity = s.lidarDiscontinuity || baseLidarDisc;
    }

    for (const reading of frame.downwardDepth.sectors ?? []) {
      const sid = resolveSectorId(reading.sectorId, reading.angleDeg);
      const s = accums[sid];
      const hd = finiteOrNull(reading.heightDeltaM);
      if (hd !== null) {
        s.downwardHeightDeltaM = s.downwardHeightDeltaM === null ? hd : Math.min(s.downwardHeightDeltaM, hd);
      }
      const d = finitePositiveOrNull(reading.distanceM);
      if (d !== null) {
        s.downwardDistanceM = s.downwardDistanceM === null ? d : Math.min(s.downwardDistanceM, d);
      }
      s.downwardNanRatio = Math.max(s.downwardNanRatio, clamp01(reading.nanRatio));
      s.stepEdgeSharpness = Math.max(s.stepEdgeSharpness, clamp01(reading.stepEdgeSharpness));
      s.lidarDiscontinuity = s.lidarDiscontinuity || Boolean(reading.lidarDiscontinuity);
    }
  }

  // 4. Ingest Dimension 4: Foot-drop & IMU proprioception
  const proprioHealthy = health.footImuOk && Boolean(frame.proprioception);
  const footOverreachM = proprioHealthy ? Math.max(0, finiteOrNull(frame.proprioception?.swingFootOverreachM) ?? 0) : 0;
  const footForceN =
    proprioHealthy && typeof frame.proprioception?.footContactForceN === 'number' && Number.isFinite(frame.proprioception.footContactForceN)
      ? Math.max(0, frame.proprioception.footContactForceN)
      : 100;
  const footDropMs = proprioHealthy ? Math.max(0, finiteOrNull(frame.proprioception?.footDropDurationMs) ?? 0) : 0;
  const imuImpactG = proprioHealthy ? Math.max(0, finiteOrNull(frame.proprioception?.imuImpactG) ?? 0) : 0;
  const imuPitchRateDps = proprioHealthy ? Math.abs(finiteOrNull(frame.proprioception?.imuPitchRateDps) ?? 0) : 0;
  const impactSectorId = resolveSectorId(undefined, frame.proprioception?.impactAngleDeg ?? 0);

  const footDropTriggered =
    proprioHealthy &&
    footOverreachM > cfg.footDropOverreachM &&
    footForceN < cfg.footDropForceThresholdN &&
    footDropMs >= cfg.footDropDurationThresholdMs;

  const pitchDropAssist = proprioHealthy && footOverreachM > cfg.footDropOverreachM && imuPitchRateDps >= 45;
  const footDropEstop = footDropTriggered || pitchDropAssist;

  const footImuEmergencyConfidence = footDropEstop
    ? roundMetric(Math.min(1, 0.92 + Math.min(0.08, (footOverreachM - cfg.footDropOverreachM) * 2)), 4)
    : imuImpactG >= cfg.imuImpactFallbackG
      ? roundMetric(Math.min(1, 0.85 + Math.min(0.15, (imuImpactG - cfg.imuImpactFallbackG) * 0.12)), 4)
      : 0;

  // Proprioceptive transparent barrier fallback: sudden frontal shock while LiDAR saw clear path (>1.5m or no return)
  const impactSectorAccum = accums[impactSectorId];
  const impactLidarClear =
    impactSectorAccum.lidarDistanceM === undefined ||
    impactSectorAccum.lidarDistanceM === null ||
    impactSectorAccum.lidarDistanceM === Infinity ||
    (Number.isFinite(impactSectorAccum.lidarDistanceM) && impactSectorAccum.lidarDistanceM > 1.5);
  const proprioGlassFallback =
    proprioHealthy && imuImpactG >= cfg.imuImpactFallbackG && impactLidarClear;

  // 5. Evaluate all 12 sectors & aggregate 4D decision
  const nextGlassStreaks = new Array<number>(NEARFIELD_SECTOR_COUNT).fill(0);
  const sectors: NearfieldSectorAlert[] = [];
  const virtualGlassWalls: VirtualGlassPlane3D[] = [];

  let peakVisionGlass = 0;
  let peakRadarGlass = 0;
  let peakSpecularGlass = 0;
  let peakFusedGlass = 0;
  let peakDownwardCliff = 0;
  let peakSurfaceSlip = isSlipperyOrDarkSurfaceVisual ? surfaceConfidence : 0;

  let falseCliffSuppressed = false;
  let anyGlassConfirmed = false;
  let decision: SafetyFusionDecision = 'CLEAR';

  const requiredConfirmFrames = Math.max(1, Math.round(cfg.glassConfirmFrames));

  for (let id = 0; id < NEARFIELD_SECTOR_COUNT; id += 1) {
    const s = accums[id];

    // Check if radar + LiDAR strongly agree on an opaque solid object (deltaR <= 0.25m)
    const solidOpaqueAgreement =
      s.rfDistanceM !== null &&
      typeof s.lidarDistanceM === 'number' &&
      Number.isFinite(s.lidarDistanceM) &&
      Math.abs(s.lidarDistanceM - s.rfDistanceM) <= 0.25;

    // Attenuate isolated visual glass cue if radar & LiDAR both agree on an opaque solid wall
    const effectiveVisGlass = solidOpaqueAgreement && s.pRf === 0 ? s.pVis * 0.35 : s.pVis;
    let fusedGlass = computeBayesianGlassConfidence(s.pRf, effectiveVisGlass, s.pSpec);

    if (proprioGlassFallback && id === impactSectorId) {
      fusedGlass = Math.max(fusedGlass, 0.94);
    }

    peakVisionGlass = Math.max(peakVisionGlass, s.pVis);
    peakRadarGlass = Math.max(peakRadarGlass, s.pRf);
    peakSpecularGlass = Math.max(peakSpecularGlass, s.pSpec);
    peakFusedGlass = Math.max(peakFusedGlass, fusedGlass);

    const glassDistanceM =
      s.rfDistanceM !== null
        ? s.rfDistanceM
        : s.visDistanceM !== null
          ? s.visDistanceM
          : proprioGlassFallback && id === impactSectorId
            ? 0.25
            : null;

    // Multi-frame glass streak
    const prevStreak = prevState.glassStreakBySector[id] ?? 0;
    const glassCandidate = toggles.glassShieldEnabled && fusedGlass > cfg.glassConfidenceThreshold;
    const streak = glassCandidate ? prevStreak + 1 : 0;
    nextGlassStreaks[id] = streak;

    const criticalGlassBypass =
      glassCandidate &&
      ((glassDistanceM !== null &&
        glassDistanceM <= cfg.glassCriticalImmediateDistanceM &&
        fusedGlass >= cfg.glassCriticalConfidenceThreshold) ||
        (proprioGlassFallback && id === impactSectorId));

    const sectorGlassConfirmed = glassCandidate && (streak >= requiredConfirmFrames || criticalGlassBypass);
    if (sectorGlassConfirmed) {
      anyGlassConfirmed = true;
    }

    // Evaluate cliff vs dark carpet / wet puddle on this sector
    const radarFloorContinuousHere =
      s.groundPlaneContinuous !== null ? s.groundPlaneContinuous : globalGroundPlaneContinuous;

    const hasRealLowerPlane =
      depthHealthy &&
      s.downwardHeightDeltaM !== null &&
      s.downwardHeightDeltaM <= cfg.cliffDropThresholdM;

    const hasNanHole = depthHealthy && s.downwardNanRatio >= cfg.surfaceNanRatioThreshold;

    // Degraded fallback when downward depth is offline: mmWave loses ground plane + LiDAR discontinuity
    const degradedNoDepthCliff =
      !depthHealthy &&
      radarHealthy &&
      radarFloorContinuousHere === false &&
      (s.lidarDiscontinuity || (s.rfDistanceM === null && s.lidarDistanceM === Infinity));

    const hasSharpStepDiscontinuity =
      depthHealthy &&
      s.stepEdgeSharpness >= 0.65 &&
      s.lidarDiscontinuity &&
      radarFloorContinuousHere !== true;

    // Surface caution (dark carpet / reflective wet puddle) suppresses false cliff when there is NO real lower plane
    const corroboratedFlatSurface =
      radarFloorContinuousHere === true || isSlipperyOrDarkSurfaceVisual;

    // When proprioception is offline, dark surface suppression requires stronger corroboration (both radar & vision or high confidence)
    const strictFilterOk =
      health.footImuOk ||
      (radarFloorContinuousHere === true && isSlipperyOrDarkSurfaceVisual) ||
      (radarFloorContinuousHere === true && !s.lidarDiscontinuity);

    const sectorFalseCliffSuppressed =
      toggles.darkSurfaceFilterEnabled &&
      !hasRealLowerPlane &&
      hasNanHole &&
      corroboratedFlatSurface &&
      strictFilterOk;

    if (sectorFalseCliffSuppressed) {
      falseCliffSuppressed = true;
    }

    const sectorTrueCliff =
      toggles.cliffGuardEnabled &&
      (hasRealLowerPlane ||
        hasSharpStepDiscontinuity ||
        (!sectorFalseCliffSuppressed &&
          hasNanHole &&
          s.downwardNanRatio >= 0.6 &&
          radarFloorContinuousHere === false &&
          s.lidarDiscontinuity) ||
        degradedNoDepthCliff);

    let sectorCliffConf = 0;
    if (sectorTrueCliff) {
      if (hasRealLowerPlane && s.downwardHeightDeltaM !== null) {
        const dropSeverity = Math.min(1, Math.abs(s.downwardHeightDeltaM) / 0.45);
        sectorCliffConf = roundMetric(Math.min(0.99, 0.78 + dropSeverity * 0.16 + (radarFloorContinuousHere === false ? 0.05 : 0)), 4);
      } else if (hasSharpStepDiscontinuity) {
        sectorCliffConf = roundMetric(0.84 + s.stepEdgeSharpness * 0.1, 4);
      } else if (degradedNoDepthCliff) {
        sectorCliffConf = 0.78;
      } else {
        sectorCliffConf = 0.82;
      }
      peakDownwardCliff = Math.max(peakDownwardCliff, sectorCliffConf);
    }

    const sectorSurfaceWarn =
      sectorFalseCliffSuppressed ||
      (id === 0 && isSlipperyOrDarkSurfaceVisual && !sectorTrueCliff);

    if (sectorSurfaceWarn) {
      const slipScore = Math.max(
        isSlipperyOrDarkSurfaceVisual ? surfaceConfidence : 0,
        sectorFalseCliffSuppressed ? Math.min(0.92, 0.55 + s.downwardNanRatio * 0.45) : 0,
      );
      peakSurfaceSlip = Math.max(peakSurfaceSlip, roundMetric(slipScore, 4));
    }

    // Choose winning hazard for this sector
    let sectorKind: NearfieldAlertKind = 'none';
    let sectorLevel: NearfieldAlertLevel = 'none';
    let sectorDistanceM = Infinity;
    let sectorConfidence = 0;
    let sectorPlane: VirtualGlassPlane3D | undefined;

    const consider = (
      kind: NearfieldAlertKind,
      level: NearfieldAlertLevel,
      distanceM: number,
      confidence: number,
      plane3d?: VirtualGlassPlane3D,
    ) => {
      if (level === 'none') return;
      const better =
        levelPriority(level) > levelPriority(sectorLevel) ||
        (levelPriority(level) === levelPriority(sectorLevel) && kindPriority(kind) > kindPriority(sectorKind)) ||
        (levelPriority(level) === levelPriority(sectorLevel) &&
          kindPriority(kind) === kindPriority(sectorKind) &&
          distanceM < sectorDistanceM);
      if (better) {
        sectorKind = kind;
        sectorLevel = level;
        sectorDistanceM = roundMetric(distanceM, 3);
        sectorConfidence = roundMetric(confidence, 4);
        sectorPlane = plane3d;
      }
    };

    // Candidate A: Foot-drop emergency stop
    if (footDropEstop && id === impactSectorId) {
      consider('cliff', 'stop', 0.2, footImuEmergencyConfidence);
      if (decisionPriority('FOOT_DROP_ESTOP') > decisionPriority(decision)) {
        decision = 'FOOT_DROP_ESTOP';
      }
    }

    // Candidate B: Downward / fused cliff
    if (sectorTrueCliff) {
      const cliffDist = s.downwardDistanceM ?? 0.65;
      if (cliffDist <= cfg.cliffStopDistanceM) {
        consider('cliff', 'stop', cliffDist, sectorCliffConf);
        if (decisionPriority('CLIFF_STOP') > decisionPriority(decision)) {
          decision = 'CLIFF_STOP';
        }
      } else if (cliffDist <= cfg.cliffCautionDistanceM) {
        consider('cliff', 'caution', cliffDist, sectorCliffConf);
        if (decisionPriority('CLIFF_STOP') > decisionPriority(decision) && cliffDist <= 1.2) {
          decision = 'CLIFF_STOP';
        }
      }
    }

    // Candidate C: Frameless transparent glass
    if (glassCandidate && glassDistanceM !== null && glassDistanceM <= cfg.glassCautionDistanceM) {
      const plane3d = sectorGlassConfirmed ? buildVirtualGlassPlane(s.angleDeg, glassDistanceM) : undefined;
      if (plane3d) {
        virtualGlassWalls.push(plane3d);
      }
      if (sectorGlassConfirmed && glassDistanceM <= cfg.glassStopDistanceM) {
        consider('glass', 'stop', glassDistanceM, fusedGlass, plane3d);
        if (decisionPriority('GLASS_STOP') > decisionPriority(decision)) {
          decision = 'GLASS_STOP';
        }
      } else {
        consider('glass', 'caution', glassDistanceM, fusedGlass, plane3d);
        if (decisionPriority('GLASS_CAUTION') > decisionPriority(decision)) {
          decision = 'GLASS_CAUTION';
        }
      }
    }

    // Candidate D: Generic near-field opaque obstacle (radar or LiDAR)
    const opaqueCandidates: number[] = [];
    if (s.rfDistanceM !== null && !glassCandidate) opaqueCandidates.push(s.rfDistanceM);
    if (typeof s.lidarDistanceM === 'number' && Number.isFinite(s.lidarDistanceM) && s.lidarDistanceM > 0) {
      opaqueCandidates.push(s.lidarDistanceM);
    }
    if (opaqueCandidates.length > 0) {
      const obsDist = Math.min(...opaqueCandidates);
      if (obsDist <= cfg.obstacleStopDistanceM) {
        consider('obstacle', 'stop', obsDist, 0.9);
        if (decisionPriority('OBSTACLE_STOP') > decisionPriority(decision)) {
          decision = 'OBSTACLE_STOP';
        }
      } else if (obsDist <= cfg.obstacleCautionDistanceM) {
        consider('obstacle', 'caution', obsDist, 0.75);
        if (decisionPriority('OBSTACLE_CAUTION') > decisionPriority(decision)) {
          decision = 'OBSTACLE_CAUTION';
        }
      }
    }

    // Candidate E: Dark carpet / wet reflective surface caution (NEVER escalates to stop!)
    if (sectorSurfaceWarn) {
      const surfaceDist = s.downwardDistanceM ?? 0.9;
      consider('surface_warn', 'caution', Math.min(surfaceDist, cfg.radarInnerRingM), peakSurfaceSlip || 0.72);
      if (decisionPriority('SURFACE_CAUTION') > decisionPriority(decision)) {
        decision = 'SURFACE_CAUTION';
      }
    }

    sectors.push({
      sectorId: id,
      angleDeg: s.angleDeg,
      distanceM: sectorDistanceM,
      kind: sectorKind,
      level: sectorLevel,
      ring: sectorLevel === 'none' ? 'none' : classifyDistanceRing(sectorDistanceM, cfg),
      confidence: sectorConfidence,
      ...(sectorPlane ? { plane3d: sectorPlane } : {}),
    });
  }

  // Find nearest active sector
  let nearestDistanceM: number | null = null;
  let nearestSectorId: number | null = null;
  for (const sec of sectors) {
    if (sec.level !== 'none' && Number.isFinite(sec.distanceM)) {
      if (nearestDistanceM === null || sec.distanceM < nearestDistanceM) {
        nearestDistanceM = sec.distanceM;
        nearestSectorId = sec.sectorId;
      }
    }
  }

  // Compute decision semantics
  const degradedCap = computeDegradedSpeedCap(health, cfg);
  let primaryKind: NearfieldAlertKind = 'none';
  let alertLevel: NearfieldAlertLevel = 'none';
  let tone: SafetyAlertTone = 'safe';
  let shouldStop = false;
  let emergencyStop = false;
  let blockForward = false;
  let allowReverseEscape = false;
  let enableFootProbing = false;
  let centerOfMassShiftBack = false;
  let maxSpeedMps = degradedCap;
  let badgeLabel: SafetyBadgeLabel = '';
  let statusTag: string | null = null;

  switch (decision) {
    case 'FOOT_DROP_ESTOP':
      primaryKind = 'cliff';
      alertLevel = 'stop';
      tone = 'danger';
      shouldStop = true;
      emergencyStop = true;
      blockForward = true;
      allowReverseEscape = true;
      centerOfMassShiftBack = true;
      maxSpeedMps = 0;
      badgeLabel = '前方落差';
      statusTag = '已刹停';
      break;
    case 'CLIFF_STOP':
      primaryKind = 'cliff';
      alertLevel = 'stop';
      tone = 'danger';
      shouldStop = true;
      blockForward = true;
      allowReverseEscape = true;
      maxSpeedMps = 0;
      badgeLabel = '前方落差';
      statusTag = '已刹停';
      break;
    case 'GLASS_STOP':
      primaryKind = 'glass';
      alertLevel = 'stop';
      tone = 'glass';
      shouldStop = true;
      blockForward = true;
      allowReverseEscape = true;
      maxSpeedMps = 0;
      badgeLabel = '前方玻璃';
      statusTag = '已停障';
      break;
    case 'OBSTACLE_STOP':
      primaryKind = 'obstacle';
      alertLevel = 'stop';
      tone = 'danger';
      shouldStop = true;
      blockForward = true;
      allowReverseEscape = true;
      maxSpeedMps = 0;
      badgeLabel = '前方障碍';
      statusTag = '已刹停';
      break;
    case 'GLASS_CAUTION':
      primaryKind = 'glass';
      alertLevel = 'caution';
      tone = 'glass';
      maxSpeedMps = Math.min(degradedCap, 0.45);
      badgeLabel = '前方玻璃';
      statusTag = '减速';
      break;
    case 'OBSTACLE_CAUTION':
      primaryKind = 'obstacle';
      alertLevel = 'caution';
      tone = 'warn';
      maxSpeedMps = Math.min(degradedCap, 0.5);
      badgeLabel = '前方障碍';
      statusTag = '减速';
      break;
    case 'SURFACE_CAUTION':
      primaryKind = 'surface_warn';
      alertLevel = 'caution';
      tone = 'warn';
      enableFootProbing = true;
      maxSpeedMps = Math.min(degradedCap, cfg.surfaceCautionMaxSpeedMps);
      badgeLabel = '注意防滑';
      statusTag = '慢行';
      break;
    case 'CLEAR':
    default:
      primaryKind = 'none';
      alertLevel = 'none';
      tone = 'safe';
      maxSpeedMps = degradedCap;
      badgeLabel = '';
      statusTag = null;
      break;
  }

  const maxGlassStreak = Math.max(...nextGlassStreaks);
  const hasAnyActiveSector = sectors.some(sec => sec.level !== 'none');
  const radarVisible = decision !== 'CLEAR' || hasAnyActiveSector;
  const distanceText =
    decision === 'SURFACE_CAUTION' || decision === 'FOOT_DROP_ESTOP'
      ? null
      : formatDistanceText(nearestDistanceM);

  const badge: SafetyBadgeModel = {
    visible: badgeLabel.length > 0,
    label: badgeLabel,
    statusTag,
    distanceText,
    tone,
  };

  const result: MultiSensorFusionResult = {
    decision,
    primaryKind,
    alertLevel,
    tone,
    shouldStop,
    emergencyStop,
    blockForward,
    allowReverseEscape,
    enableFootProbing,
    centerOfMassShiftBack,
    falseCliffSuppressed,
    glassConfirmed: anyGlassConfirmed,
    glassStreakFrames: maxGlassStreak,
    proprioFallbackTriggered: proprioGlassFallback,
    maxSpeedMps: roundMetric(maxSpeedMps, 2),
    nearestDistanceM,
    nearestSectorId,
    confidences: {
      visionGlass: roundMetric(peakVisionGlass, 4),
      radarGlass: roundMetric(peakRadarGlass, 4),
      specularGlass: roundMetric(peakSpecularGlass, 4),
      fusedGlass: roundMetric(peakFusedGlass, 4),
      downwardCliff: roundMetric(peakDownwardCliff, 4),
      surfaceSlip: roundMetric(peakSurfaceSlip, 4),
      footImuEmergency: roundMetric(footImuEmergencyConfidence, 4),
    },
    sectors,
    virtualGlassWalls,
    health,
    badge,
    radarVisible,
    timestampMs,
  };

  const nextState: MultiSensorFusionState = {
    glassStreakBySector: nextGlassStreaks,
    maxGlassStreak,
    lastTimestampMs: timestampMs,
    lastDecision: decision,
  };

  return { state: nextState, result };
}

/**
 * Stateless single-frame convenience wrapper.
 * Defaults glassConfirmFrames to 1 so single-snapshot callers receive immediate classification
 * unless a multi-frame confirm threshold is explicitly supplied.
 */
export function fuseMultiSensorSafetyFrame(
  frame: MultiSensorSafetyFrame,
  configOverrides?: Partial<MultiSensorFusionConfig>,
): MultiSensorFusionResult {
  const effectiveConfig: Partial<MultiSensorFusionConfig> = {
    glassConfirmFrames: 1,
    ...configOverrides,
  };
  return stepMultiSensorSafetyFusion(createInitialFusionState(), frame, effectiveConfig).result;
}

export type MultiSensorSafetyFusionEngine = Readonly<{
  step: (frame: MultiSensorSafetyFrame) => MultiSensorFusionResult;
  reset: () => void;
  getState: () => MultiSensorFusionState;
}>;

/**
 * Stateful multi-frame safety fusion engine (defaults to 3-frame temporal confirmation for frameless glass).
 */
export function createMultiSensorSafetyFusionEngine(
  configOverrides?: Partial<MultiSensorFusionConfig>,
): MultiSensorSafetyFusionEngine {
  let state = createInitialFusionState();
  return {
    step(frame: MultiSensorSafetyFrame): MultiSensorFusionResult {
      const next = stepMultiSensorSafetyFusion(state, frame, configOverrides);
      state = next.state;
      return next.result;
    },
    reset(): void {
      state = createInitialFusionState();
    },
    getState(): MultiSensorFusionState {
      return state;
    },
  };
}

/**
 * Converts a fusion result into strictly concise (2-6 chars, zero internal jargon) UI display descriptors.
 */
export function buildNearFieldRadarDisplayModel(
  result: MultiSensorFusionResult,
  options?: Readonly<{ alwaysShowRadar?: boolean }>,
): NearFieldRadarDisplayModel {
  const { health } = result;
  const allTogglesOn =
    health.glassShieldEnabled && health.cliffGuardEnabled && health.darkSurfaceFilterEnabled;

  let shieldLabel: '防护开' | '防护异常' | '部分关闭' = '防护开';
  let shieldTone: 'safe' | 'warn' | 'danger' = 'safe';
  if (health.status === 'critical') {
    shieldLabel = '防护异常';
    shieldTone = 'danger';
  } else if (health.status === 'degraded') {
    shieldLabel = '防护异常';
    shieldTone = 'warn';
  } else if (!allTogglesOn) {
    shieldLabel = '部分关闭';
    shieldTone = 'warn';
  }

  return {
    radarVisible: Boolean(options?.alwaysShowRadar) || result.radarVisible,
    topBadge: result.badge,
    nearestDistanceText: formatDistanceText(result.nearestDistanceM),
    shieldButton: {
      label: shieldLabel,
      tone: shieldTone,
    },
    toggleItems: [
      { key: 'glassShieldEnabled', label: '玻璃防护', enabled: health.glassShieldEnabled },
      { key: 'cliffGuardEnabled', label: '防跌落', enabled: health.cliffGuardEnabled },
      { key: 'darkSurfaceFilterEnabled', label: '涉水降敏', enabled: health.darkSurfaceFilterEnabled },
    ],
    sensorChips: [
      { key: 'frontVision', label: '前视', ok: health.frontVisionOk },
      { key: 'nearfieldRadar', label: '雷达', ok: health.nearfieldRadarOk },
      { key: 'downwardDepth', label: '下视', ok: health.downwardDepthOk },
      { key: 'footImu', label: '足端', ok: health.footImuOk },
    ],
    showCliffEscapeCue:
      result.decision === 'CLIFF_STOP' || result.decision === 'FOOT_DROP_ESTOP',
    cliffEscapeLabel: '后退脱困',
  };
}
