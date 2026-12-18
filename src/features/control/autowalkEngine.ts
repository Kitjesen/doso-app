/**
 * P2-02 Autowalk teach-and-repeat trajectory simplification,
 * structured waypoint action script schema, offline draft serialization,
 * and robot map contentEpoch conflict detection & merging.
 *
 * Pure self-contained TypeScript module (zero runtime relative imports)
 * so it runs directly in React Native, Expo Web, tsc --noEmit, and
 * Node --experimental-strip-types tests.
 */

export const AUTOWALK_SCHEMA_VERSION = 1 as const;

export const DEFAULT_RDP_EPSILON_M = 0.25;
export const DEFAULT_RDP_MAX_SEGMENT_LENGTH_M = 2.5;
export const DEFAULT_RDP_YAW_THRESHOLD_DEG = 18;
export const DEFAULT_RDP_ELEVATION_THRESHOLD_M = 0.18;
export const DEFAULT_RDP_MIN_SPACING_M = 0.05;
export const DEFAULT_LOOP_CLOSURE_RADIUS_M = 1.5;

export const MIN_BODY_HEIGHT_M = 0.22;
export const MAX_BODY_HEIGHT_M = 0.52;
export const NOMINAL_WALK_BODY_HEIGHT_M = 0.39;
export const MAX_DWELL_SECONDS = 600;
export const DEFAULT_WAYPOINT_TOLERANCE_M = 0.35;

export type AutowalkPostureMode = 'x' | 'elbow' | 'stand' | 'sit';
export type AutowalkSnapshotCamera = 'front' | 'rear' | 'dual';
export type AutowalkActionType = 'posture' | 'bodyHeight' | 'snapshot' | 'voiceSpeak' | 'dwell';
export type AutowalkLoopMode = 'once' | 'loop' | 'ping_pong' | 'return_home';
export type AutowalkFailurePolicy = 'stop' | 'skip' | 'retry';
export type OfflineDraftSyncState = 'clean' | 'dirty' | 'conflict';

export type PostureActionStep = Readonly<{
  id: string;
  type: 'posture';
  posture: AutowalkPostureMode;
  timeoutS?: number;
}>;

export type BodyHeightActionStep = Readonly<{
  id: string;
  type: 'bodyHeight';
  heightM: number;
  restoreAfter: boolean;
}>;

export type SnapshotActionStep = Readonly<{
  id: string;
  type: 'snapshot';
  camera: AutowalkSnapshotCamera;
  tag?: string;
}>;

export type VoiceSpeakActionStep = Readonly<{
  id: string;
  type: 'voiceSpeak';
  text: string;
  volumePercent?: number;
}>;

export type DwellActionStep = Readonly<{
  id: string;
  type: 'dwell';
  durationS: number;
}>;

export type WaypointActionStep =
  | PostureActionStep
  | BodyHeightActionStep
  | SnapshotActionStep
  | VoiceSpeakActionStep
  | DwellActionStep;

export type AutowalkPoseSample = Readonly<{
  x: number;
  y: number;
  z: number;
  yaw: number;
  timestampMs: number;
  isCheckpoint?: boolean;
  checkpointId?: string;
  label?: string;
  dwellS?: number;
  actions?: readonly WaypointActionStep[];
}>;

export type RdpSimplifyOptions = Readonly<{
  epsilonM?: number;
  maxSegmentLengthM?: number;
  yawThresholdDeg?: number;
  elevationThresholdM?: number;
  minPointSpacingM?: number;
  loopClosureRadiusM?: number;
}>;

export type RdpSimplifyResult = Readonly<{
  points: readonly AutowalkPoseSample[];
  rawCount: number;
  simplifiedCount: number;
  checkpointCount: number;
  reductionRatio: number;
  totalDistanceM: number;
  simplifiedDistanceM: number;
  loopClosed: boolean;
}>;

export type ScriptedWaypoint = Readonly<{
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  yaw: number | null;
  isCheckpoint: boolean;
  passThrough: boolean;
  dwellS: number;
  toleranceM: number;
  maxSpeedMps: number | null;
  enabled: boolean;
  actions: readonly WaypointActionStep[];
}>;

export type ScriptedAutowalkRoute = Readonly<{
  schemaVersion: typeof AUTOWALK_SCHEMA_VERSION;
  id: string;
  name: string;
  mapId: string;
  mapContentEpoch: number;
  revision: number;
  loopMode: AutowalkLoopMode;
  loopCount: number;
  failurePolicy: AutowalkFailurePolicy;
  defaultSpeedMps: number | null;
  createdAtMs: number;
  updatedAtMs: number;
  waypoints: readonly ScriptedWaypoint[];
}>;

export type AutowalkRecorderPhase = 'idle' | 'recording' | 'paused' | 'reviewing';

export type AutowalkRecorderState = Readonly<{
  phase: AutowalkRecorderPhase;
  startedAtMs: number | null;
  elapsedMs: number;
  samples: readonly AutowalkPoseSample[];
  totalDistanceM: number;
  checkpointCount: number;
  loopClosed: boolean;
  lastCheckpointId: string | null;
}>;

export type OfflineAutowalkDraft = Readonly<{
  schemaVersion: typeof AUTOWALK_SCHEMA_VERSION;
  localId: string;
  serverId: string | null;
  mapId: string;
  baseMapContentEpoch: number;
  baseServerRevision: number | null;
  localRevision: number;
  syncState: OfflineDraftSyncState;
  updatedAtMs: number;
  route: ScriptedAutowalkRoute;
}>;

export type NoGoPolygon2D = Readonly<{
  id: string;
  name?: string;
  points: readonly Readonly<{ x: number; y: number }>[];
}>;

export type RobotMapSyncContext = Readonly<{
  mapId: string;
  contentEpoch: number;
  serverRoute?: ScriptedAutowalkRoute | null;
  noGoZones?: readonly NoGoPolygon2D[];
}>;

export type EpochConflictKind =
  | 'none'
  | 'map_mismatch'
  | 'map_epoch_advanced'
  | 'map_epoch_regressed'
  | 'server_revision_diverged'
  | 'waypoints_blocked';

export type ConflictResolutionStrategy =
  | 'overwrite_remote'
  | 'save_as_copy'
  | 'discard_local'
  | 'merge_checkpoints';

export type EpochConflictReport = Readonly<{
  hasConflict: boolean;
  canAutoSync: boolean;
  kind: EpochConflictKind;
  mapId: string;
  localEpoch: number;
  remoteEpoch: number;
  localRevision: number;
  remoteRevision: number | null;
  blockedWaypointIds: readonly string[];
  recommendedResolution: ConflictResolutionStrategy | 'auto_push';
}>;

export type DraftMergeOptions = Readonly<{
  nowMs?: number;
  copySuffix?: string;
  dropBlockedWaypoints?: boolean;
  checkpointMatchRadiusM?: number;
}>;

export type DraftMergeOutcome = Readonly<{
  ok: boolean;
  strategy: ConflictResolutionStrategy;
  dropped: boolean;
  draft: OfflineAutowalkDraft | null;
  mergedCheckpointCount: number;
  blockedWaypointIds: readonly string[];
}>;

export type DraftDeserializeResult =
  | Readonly<{ ok: true; draft: OfflineAutowalkDraft }>
  | Readonly<{ ok: false; error: string }>;

const VALID_POSTURES: readonly AutowalkPostureMode[] = ['x', 'elbow', 'stand', 'sit'];
const VALID_CAMERAS: readonly AutowalkSnapshotCamera[] = ['front', 'rear', 'dual'];
const VALID_LOOP_MODES: readonly AutowalkLoopMode[] = ['once', 'loop', 'ping_pong', 'return_home'];
const VALID_FAILURE_POLICIES: readonly AutowalkFailurePolicy[] = ['stop', 'skip', 'retry'];
const VALID_SYNC_STATES: readonly OfflineDraftSyncState[] = ['clean', 'dirty', 'conflict'];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Normalize angle in radians to (-PI, PI]. */
export function normalizeAngleRad(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  let wrapped = (rad + Math.PI) % (2 * Math.PI);
  if (wrapped <= 0) wrapped += 2 * Math.PI;
  return wrapped - Math.PI;
}

/** Shortest unsigned angular separation in radians [0, PI]. */
export function angularDiffRad(a: number, b: number): number {
  return Math.abs(normalizeAngleRad(b - a));
}

/** Shortest unsigned angular separation in degrees [0, 180]. */
export function angularDiffDeg(a: number, b: number): number {
  return (angularDiffRad(a, b) * 180) / Math.PI;
}

/** Euclidean distance between two 3D points. */
export function distance3D(
  a: Readonly<{ x: number; y: number; z: number }>,
  b: Readonly<{ x: number; y: number; z: number }>,
): number {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

/** Shortest 3D perpendicular distance from point p to line segment [a, b]. */
export function pointToSegmentDistance3D(
  p: Readonly<{ x: number; y: number; z: number }>,
  a: Readonly<{ x: number; y: number; z: number }>,
  b: Readonly<{ x: number; y: number; z: number }>,
): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  if (abLenSq <= 1e-12) {
    return distance3D(p, a);
  }
  const apx = p.x - a.x;
  const apy = p.y - a.y;
  const apz = p.z - a.z;
  const t = clamp((apx * abx + apy * aby + apz * abz) / abLenSq, 0, 1);
  const cx = a.x + t * abx;
  const cy = a.y + t * aby;
  const cz = a.z + t * abz;
  return Math.hypot(p.x - cx, p.y - cy, p.z - cz);
}

/** Cumulative 3D polyline length in meters. */
export function computePolylineDistance3D(
  points: readonly Readonly<{ x: number; y: number; z: number }>[],
): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += distance3D(points[i - 1], points[i]);
  }
  return total;
}

function isValidPoseSample(sample: AutowalkPoseSample): boolean {
  return (
    Number.isFinite(sample.x) &&
    Number.isFinite(sample.y) &&
    Number.isFinite(sample.z) &&
    Number.isFinite(sample.yaw)
  );
}

/**
 * 3D Ramer-Douglas-Peucker trajectory simplification with:
 * - unconditional manual checkpoint preservation (`isCheckpoint === true`),
 * - 3D perpendicular distance threshold (`epsilonM`),
 * - heading-change gate (`yawThresholdDeg`),
 * - 3D vertical slope-deviation gate (`elevationThresholdM`),
 * - maximum chord length gate (`maxSegmentLengthM`).
 */
export function simplifyTrajectory3D(
  rawSamples: readonly AutowalkPoseSample[],
  options: RdpSimplifyOptions = {},
): RdpSimplifyResult {
  const epsilonM = Math.max(0.01, finiteOr(options.epsilonM, DEFAULT_RDP_EPSILON_M));
  const maxSegmentLengthM = Math.max(epsilonM * 2, finiteOr(options.maxSegmentLengthM, DEFAULT_RDP_MAX_SEGMENT_LENGTH_M));
  const yawThresholdDeg = Math.max(1, finiteOr(options.yawThresholdDeg, DEFAULT_RDP_YAW_THRESHOLD_DEG));
  const elevationThresholdM = Math.max(0.01, finiteOr(options.elevationThresholdM, DEFAULT_RDP_ELEVATION_THRESHOLD_M));
  const minPointSpacingM = Math.max(0, finiteOr(options.minPointSpacingM, DEFAULT_RDP_MIN_SPACING_M));
  const loopClosureRadiusM = Math.max(0.1, finiteOr(options.loopClosureRadiusM, DEFAULT_LOOP_CLOSURE_RADIUS_M));

  const valid = rawSamples.filter(isValidPoseSample);
  const n = valid.length;
  if (n === 0) {
    return {
      points: [],
      rawCount: 0,
      simplifiedCount: 0,
      checkpointCount: 0,
      reductionRatio: 0,
      totalDistanceM: 0,
      simplifiedDistanceM: 0,
      loopClosed: false,
    };
  }
  if (n === 1) {
    const cpCount = valid[0].isCheckpoint ? 1 : 0;
    return {
      points: [valid[0]],
      rawCount: 1,
      simplifiedCount: 1,
      checkpointCount: cpCount,
      reductionRatio: 0,
      totalDistanceM: 0,
      simplifiedDistanceM: 0,
      loopClosed: false,
    };
  }

  // Mandatory anchors: first point, last point, and EVERY manual checkpoint.
  const anchorIndices: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (i === 0 || i === n - 1 || valid[i].isCheckpoint === true) {
      anchorIndices.push(i);
    }
  }

  const kept = new Set<number>(anchorIndices);

  const simplifySpan = (startIdx: number, endIdx: number): void => {
    if (endIdx - startIdx <= 1) return;
    const startPt = valid[startIdx];
    const endPt = valid[endIdx];
    const chordLen = distance3D(startPt, endPt);
    const spanYawDeltaDeg = angularDiffDeg(startPt.yaw, endPt.yaw);

    let maxPosDist = -1;
    let maxPosIdx = -1;
    let maxYawDev = -1;
    let maxYawIdx = -1;
    let maxElevDev = -1;
    let maxElevIdx = -1;

    const spanLen = endIdx - startIdx;
    const endYawDelta = normalizeAngleRad(endPt.yaw - startPt.yaw);

    for (let i = startIdx + 1; i < endIdx; i += 1) {
      const pt = valid[i];
      const posDist = pointToSegmentDistance3D(pt, startPt, endPt);
      if (posDist > maxPosDist) {
        maxPosDist = posDist;
        maxPosIdx = i;
      }

      const frac = (i - startIdx) / spanLen;
      const interpYaw = normalizeAngleRad(startPt.yaw + frac * endYawDelta);
      const yawFromStart = angularDiffDeg(startPt.yaw, pt.yaw);
      const yawFromInterp = angularDiffDeg(interpYaw, pt.yaw);
      const yawMetric = Math.max(yawFromStart, yawFromInterp);
      if (yawMetric > maxYawDev) {
        maxYawDev = yawMetric;
        maxYawIdx = i;
      }

      const expectedZ = startPt.z + frac * (endPt.z - startPt.z);
      const elevDev = Math.abs(pt.z - expectedZ);
      if (elevDev > maxElevDev) {
        maxElevDev = elevDev;
        maxElevIdx = i;
      }
    }

    let splitIdx = -1;

    if (maxPosDist > epsilonM && maxPosIdx > startIdx && maxPosIdx < endIdx) {
      splitIdx = maxPosIdx;
    } else if (
      (maxYawDev >= yawThresholdDeg || spanYawDeltaDeg >= yawThresholdDeg) &&
      maxYawIdx > startIdx &&
      maxYawIdx < endIdx
    ) {
      if (spanYawDeltaDeg >= yawThresholdDeg && maxYawDev < yawThresholdDeg) {
        // Monotonic smooth turn: split near half of the heading rotation.
        let bestIdx = Math.floor((startIdx + endIdx) / 2);
        let bestErr = Number.POSITIVE_INFINITY;
        const halfTarget = spanYawDeltaDeg * 0.5;
        for (let i = startIdx + 1; i < endIdx; i += 1) {
          const err = Math.abs(angularDiffDeg(startPt.yaw, valid[i].yaw) - halfTarget);
          if (err < bestErr) {
            bestErr = err;
            bestIdx = i;
          }
        }
        splitIdx = bestIdx;
      } else {
        splitIdx = maxYawIdx;
      }
    } else if (maxElevDev >= elevationThresholdM && maxElevIdx > startIdx && maxElevIdx < endIdx) {
      splitIdx = maxElevIdx;
    } else if (chordLen > maxSegmentLengthM) {
      // Split at the interior point closest to the geometric midpoint of the chord.
      let bestIdx = Math.floor((startIdx + endIdx) / 2);
      let bestErr = Number.POSITIVE_INFINITY;
      const halfChord = chordLen * 0.5;
      for (let i = startIdx + 1; i < endIdx; i += 1) {
        const dStart = distance3D(startPt, valid[i]);
        const dEnd = distance3D(valid[i], endPt);
        if (dStart < minPointSpacingM || dEnd < minPointSpacingM) continue;
        const err = Math.abs(dStart - halfChord);
        if (err < bestErr) {
          bestErr = err;
          bestIdx = i;
        }
      }
      if (bestIdx > startIdx && bestIdx < endIdx) {
        splitIdx = bestIdx;
      }
    }

    if (splitIdx > startIdx && splitIdx < endIdx) {
      kept.add(splitIdx);
      simplifySpan(startIdx, splitIdx);
      simplifySpan(splitIdx, endIdx);
    }
  };

  for (let s = 0; s < anchorIndices.length - 1; s += 1) {
    simplifySpan(anchorIndices[s], anchorIndices[s + 1]);
  }

  const sortedIndices = Array.from(kept).sort((a, b) => a - b);
  const simplifiedPoints = sortedIndices.map(idx => valid[idx]);
  const totalDistanceM = computePolylineDistance3D(valid);
  const simplifiedDistanceM = computePolylineDistance3D(simplifiedPoints);
  const checkpointCount = simplifiedPoints.filter(p => p.isCheckpoint === true).length;
  const endToStartM = distance3D(valid[0], valid[n - 1]);
  const loopClosed =
    totalDistanceM >= loopClosureRadiusM * 2 &&
    endToStartM <= loopClosureRadiusM;

  return {
    points: simplifiedPoints,
    rawCount: n,
    simplifiedCount: simplifiedPoints.length,
    checkpointCount,
    reductionRatio: n > 0 ? roundTo(1 - simplifiedPoints.length / n, 4) : 0,
    totalDistanceM: roundTo(totalDistanceM, 3),
    simplifiedDistanceM: roundTo(simplifiedDistanceM, 3),
    loopClosed,
  };
}

let actionSeqCounter = 0;

function nextGeneratedId(prefix: string): string {
  actionSeqCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${actionSeqCounter.toString(36)}`;
}

export function clampBodyHeightM(value: unknown): number {
  const num = finiteOr(value, NOMINAL_WALK_BODY_HEIGHT_M);
  return roundTo(clamp(num, MIN_BODY_HEIGHT_M, MAX_BODY_HEIGHT_M), 2);
}

export function clampDwellSeconds(value: unknown): number {
  const num = finiteOr(value, 0);
  return roundTo(clamp(num, 0, MAX_DWELL_SECONDS), 1);
}

export function clampVoiceVolumePercent(value: unknown): number {
  const num = finiteOr(value, 80);
  return Math.round(clamp(num, 0, 100));
}

export function createQuickActionStep(
  type: AutowalkActionType,
  overrides: Partial<{
    id: string;
    posture: AutowalkPostureMode;
    timeoutS: number;
    heightM: number;
    restoreAfter: boolean;
    camera: AutowalkSnapshotCamera;
    tag: string;
    text: string;
    volumePercent: number;
    durationS: number;
  }> = {},
): WaypointActionStep {
  const id = cleanString(overrides.id) || nextGeneratedId(`act_${type}`);
  switch (type) {
    case 'posture': {
      const posture = VALID_POSTURES.includes(overrides.posture as AutowalkPostureMode)
        ? (overrides.posture as AutowalkPostureMode)
        : 'elbow';
      const timeoutS = finiteOrNull(overrides.timeoutS);
      return timeoutS !== null && timeoutS > 0
        ? { id, type: 'posture', posture, timeoutS: roundTo(clamp(timeoutS, 1, 60), 1) }
        : { id, type: 'posture', posture };
    }
    case 'bodyHeight': {
      return {
        id,
        type: 'bodyHeight',
        heightM: clampBodyHeightM(overrides.heightM ?? 0.46),
        restoreAfter: overrides.restoreAfter !== false,
      };
    }
    case 'snapshot': {
      const camera = VALID_CAMERAS.includes(overrides.camera as AutowalkSnapshotCamera)
        ? (overrides.camera as AutowalkSnapshotCamera)
        : 'front';
      const tag = cleanString(overrides.tag);
      return tag
        ? { id, type: 'snapshot', camera, tag }
        : { id, type: 'snapshot', camera };
    }
    case 'voiceSpeak': {
      const text = cleanString(overrides.text) || '巡检请让行';
      return {
        id,
        type: 'voiceSpeak',
        text,
        volumePercent: clampVoiceVolumePercent(overrides.volumePercent ?? 80),
      };
    }
    case 'dwell': {
      return {
        id,
        type: 'dwell',
        durationS: clampDwellSeconds(overrides.durationS ?? 10),
      };
    }
  }
}

/**
 * Normalize a canonical or wire-alias action step (`set_stance`, `set_body_height`,
 * `capture_photo`, `speak`, `dwell`) into a strictly validated `WaypointActionStep`.
 */
export function normalizeWaypointActionStep(
  raw: unknown,
  fallbackIndex = 0,
): WaypointActionStep | null {
  const src = asRecord(raw);
  if (!src) return null;

  const rawType = cleanString(src.type ?? src.kind);
  const id = cleanString(src.id) || `act_${fallbackIndex + 1}`;

  if (rawType === 'posture' || rawType === 'set_stance') {
    const rawPosture = cleanString(src.posture ?? src.stance);
    const posture: AutowalkPostureMode = VALID_POSTURES.includes(rawPosture as AutowalkPostureMode)
      ? (rawPosture as AutowalkPostureMode)
      : 'stand';
    const timeoutS = finiteOrNull(src.timeoutS ?? src.timeout_s);
    return timeoutS !== null && timeoutS > 0
      ? { id, type: 'posture', posture, timeoutS: roundTo(clamp(timeoutS, 1, 60), 1) }
      : { id, type: 'posture', posture };
  }

  if (rawType === 'bodyHeight' || rawType === 'set_body_height') {
    const heightM = clampBodyHeightM(src.heightM ?? src.height_m);
    const restoreFlag = src.restoreAfter ?? src.restore_after;
    return {
      id,
      type: 'bodyHeight',
      heightM,
      restoreAfter: typeof restoreFlag === 'boolean' ? restoreFlag : true,
    };
  }

  if (rawType === 'snapshot' || rawType === 'capture_photo') {
    const rawCam = cleanString(src.camera);
    const camera: AutowalkSnapshotCamera = VALID_CAMERAS.includes(rawCam as AutowalkSnapshotCamera)
      ? (rawCam as AutowalkSnapshotCamera)
      : 'front';
    const tag = cleanString(src.tag);
    return tag
      ? { id, type: 'snapshot', camera, tag }
      : { id, type: 'snapshot', camera };
  }

  if (rawType === 'voiceSpeak' || rawType === 'speak') {
    const text = cleanString(src.text);
    if (!text) return null;
    const rawVol = src.volumePercent ?? src.volume_percent ?? (
      typeof src.volume === 'number' && src.volume <= 1 ? src.volume * 100 : src.volume
    );
    return {
      id,
      type: 'voiceSpeak',
      text,
      volumePercent: clampVoiceVolumePercent(rawVol ?? 80),
    };
  }

  if (rawType === 'dwell') {
    const durationS = clampDwellSeconds(src.durationS ?? src.duration_s);
    if (durationS <= 0) return null;
    return {
      id,
      type: 'dwell',
      durationS,
    };
  }

  return null;
}

/**
 * Safety redline check: returns true if a waypoint's action script alters
 * stance to `sit` or adjusts body height without an explicit subsequent reset
 * to walking posture/nominal height, meaning the onboard executor must restore
 * standing walk height before dispatching the next leg.
 */
export function requiresPostActionRestore(actions: readonly WaypointActionStep[]): boolean {
  let needsRestore = false;
  for (const step of actions) {
    if (step.type === 'posture') {
      if (step.posture === 'sit') {
        needsRestore = true;
      } else if (step.posture === 'stand') {
        needsRestore = false;
      }
    } else if (step.type === 'bodyHeight') {
      const deviatesFromNominal = Math.abs(step.heightM - NOMINAL_WALK_BODY_HEIGHT_M) > 0.02;
      if (deviatesFromNominal && step.restoreAfter !== false) {
        needsRestore = true;
      } else if (!deviatesFromNominal) {
        needsRestore = false;
      }
    }
  }
  return needsRestore;
}

/** Recording session pure state transitions. */
export function createAutowalkRecorderState(): AutowalkRecorderState {
  return {
    phase: 'idle',
    startedAtMs: null,
    elapsedMs: 0,
    samples: [],
    totalDistanceM: 0,
    checkpointCount: 0,
    loopClosed: false,
    lastCheckpointId: null,
  };
}

export function startAutowalkRecording(
  nowMs = Date.now(),
): AutowalkRecorderState {
  return {
    phase: 'recording',
    startedAtMs: nowMs,
    elapsedMs: 0,
    samples: [],
    totalDistanceM: 0,
    checkpointCount: 0,
    loopClosed: false,
    lastCheckpointId: null,
  };
}

export function toggleAutowalkRecordingPause(
  state: AutowalkRecorderState,
  nowMs = Date.now(),
): AutowalkRecorderState {
  if (state.phase === 'recording') {
    const delta = state.startedAtMs !== null ? Math.max(0, nowMs - state.startedAtMs) : 0;
    return {
      ...state,
      phase: 'paused',
      startedAtMs: null,
      elapsedMs: state.elapsedMs + delta,
    };
  }
  if (state.phase === 'paused') {
    return {
      ...state,
      phase: 'recording',
      startedAtMs: nowMs,
    };
  }
  return state;
}

export function recordPoseSample(
  state: AutowalkRecorderState,
  sample: AutowalkPoseSample,
  loopClosureRadiusM = DEFAULT_LOOP_CLOSURE_RADIUS_M,
): AutowalkRecorderState {
  if (state.phase !== 'recording' || !isValidPoseSample(sample)) {
    return state;
  }
  const prev = state.samples[state.samples.length - 1];
  const segDist = prev ? distance3D(prev, sample) : 0;
  const nextSamples = [...state.samples, sample];
  const nextTotalDist = roundTo(state.totalDistanceM + segDist, 3);
  const first = nextSamples[0];
  const loopClosed =
    nextTotalDist >= loopClosureRadiusM * 2 &&
    distance3D(first, sample) <= loopClosureRadiusM;
  const elapsedMs = state.startedAtMs !== null
    ? state.elapsedMs + Math.max(0, sample.timestampMs - state.startedAtMs)
    : state.elapsedMs;

  return {
    ...state,
    elapsedMs,
    startedAtMs: sample.timestampMs,
    samples: nextSamples,
    totalDistanceM: nextTotalDist,
    checkpointCount: state.checkpointCount + (sample.isCheckpoint ? 1 : 0),
    loopClosed,
    lastCheckpointId: sample.isCheckpoint
      ? (sample.checkpointId ?? state.lastCheckpointId)
      : state.lastCheckpointId,
  };
}

export function markAutowalkCheckpoint(
  state: AutowalkRecorderState,
  pose: Readonly<{ x: number; y: number; z: number; yaw: number; timestampMs: number }>,
  opts: Readonly<{
    id?: string;
    label?: string;
    dwellS?: number;
    actions?: readonly WaypointActionStep[];
    loopClosureRadiusM?: number;
  }> = {},
): AutowalkRecorderState {
  if (state.phase !== 'recording' && state.phase !== 'paused') {
    return state;
  }
  const nextIndex = state.checkpointCount + 1;
  const checkpointId = cleanString(opts.id) || `cp_${nextIndex}`;
  const label = cleanString(opts.label) || `点位 ${nextIndex}`;
  const sample: AutowalkPoseSample = {
    x: pose.x,
    y: pose.y,
    z: pose.z,
    yaw: pose.yaw,
    timestampMs: pose.timestampMs,
    isCheckpoint: true,
    checkpointId,
    label,
    dwellS: clampDwellSeconds(opts.dwellS ?? 3),
    actions: opts.actions ? [...opts.actions] : [],
  };

  if (state.phase === 'paused') {
    const prev = state.samples[state.samples.length - 1];
    const segDist = prev ? distance3D(prev, sample) : 0;
    const nextSamples = [...state.samples, sample];
    const nextTotalDist = roundTo(state.totalDistanceM + segDist, 3);
    const radius = opts.loopClosureRadiusM ?? DEFAULT_LOOP_CLOSURE_RADIUS_M;
    return {
      ...state,
      samples: nextSamples,
      totalDistanceM: nextTotalDist,
      checkpointCount: nextIndex,
      loopClosed: nextTotalDist >= radius * 2 && distance3D(nextSamples[0], sample) <= radius,
      lastCheckpointId: checkpointId,
    };
  }

  return recordPoseSample(state, sample, opts.loopClosureRadiusM);
}

export function attachQuickActionToLastCheckpoint(
  state: AutowalkRecorderState,
  action: WaypointActionStep,
): AutowalkRecorderState {
  if (!state.lastCheckpointId || state.samples.length === 0) return state;
  let targetIdx = -1;
  for (let i = state.samples.length - 1; i >= 0; i -= 1) {
    if (state.samples[i].isCheckpoint && state.samples[i].checkpointId === state.lastCheckpointId) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx < 0) return state;

  const target = state.samples[targetIdx];
  const updated: AutowalkPoseSample = {
    ...target,
    actions: [...(target.actions ?? []), action],
  };
  const nextSamples = state.samples.slice();
  nextSamples[targetIdx] = updated;
  return {
    ...state,
    samples: nextSamples,
  };
}

export function undoLastCheckpoint(
  state: AutowalkRecorderState,
): AutowalkRecorderState {
  let targetIdx = -1;
  for (let i = state.samples.length - 1; i >= 0; i -= 1) {
    if (state.samples[i].isCheckpoint) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx < 0) return state;

  const nextSamples = state.samples.slice();
  const prevSample = nextSamples[targetIdx];
  nextSamples[targetIdx] = {
    x: prevSample.x,
    y: prevSample.y,
    z: prevSample.z,
    yaw: prevSample.yaw,
    timestampMs: prevSample.timestampMs,
    isCheckpoint: false,
  };

  let prevCheckpointId: string | null = null;
  for (let i = targetIdx - 1; i >= 0; i -= 1) {
    if (nextSamples[i].isCheckpoint && nextSamples[i].checkpointId) {
      prevCheckpointId = nextSamples[i].checkpointId ?? null;
      break;
    }
  }

  return {
    ...state,
    samples: nextSamples,
    checkpointCount: Math.max(0, state.checkpointCount - 1),
    lastCheckpointId: prevCheckpointId,
  };
}

export function finalizeAutowalkRecording(
  state: AutowalkRecorderState,
  meta: Readonly<{
    id?: string;
    name: string;
    mapId: string;
    mapContentEpoch: number;
    loopMode?: AutowalkLoopMode;
    loopCount?: number;
    failurePolicy?: AutowalkFailurePolicy;
    nowMs?: number;
  }>,
  simplifyOptions: RdpSimplifyOptions = {},
): Readonly<{ route: ScriptedAutowalkRoute; simplifyResult: RdpSimplifyResult }> {
  const simplifyResult = simplifyTrajectory3D(state.samples, simplifyOptions);
  const nowMs = meta.nowMs ?? Date.now();
  let checkpointNum = 0;

  const waypoints: ScriptedWaypoint[] = simplifyResult.points.map((pt, idx) => {
    const isCp = pt.isCheckpoint === true;
    const isTerminal = idx === simplifyResult.points.length - 1;
    if (isCp) checkpointNum += 1;
    const actions = pt.actions ? [...pt.actions] : [];
    const dwellS = isCp
      ? clampDwellSeconds(pt.dwellS ?? (actions.length > 0 ? 3 : 0))
      : 0;
    const yaw = isCp ? roundTo(normalizeAngleRad(pt.yaw), 4) : null;
    const passThrough = !isCp && !isTerminal && dwellS <= 0 && actions.length === 0 && yaw === null;

    return {
      id: cleanString(pt.checkpointId) || `wp_${idx + 1}`,
      label: cleanString(pt.label) || (isCp ? `检查点 ${checkpointNum}` : `途经点 ${idx + 1}`),
      x: roundTo(pt.x, 4),
      y: roundTo(pt.y, 4),
      z: roundTo(pt.z, 4),
      yaw,
      isCheckpoint: isCp,
      passThrough,
      dwellS,
      toleranceM: DEFAULT_WAYPOINT_TOLERANCE_M,
      maxSpeedMps: null,
      enabled: true,
      actions,
    };
  });

  const loopMode: AutowalkLoopMode = meta.loopMode
    ?? (simplifyResult.loopClosed ? 'loop' : 'once');
  const loopCount = typeof meta.loopCount === 'number' && Number.isFinite(meta.loopCount)
    ? Math.max(0, Math.round(meta.loopCount))
    : (loopMode === 'loop' ? 0 : 1);

  const route: ScriptedAutowalkRoute = {
    schemaVersion: AUTOWALK_SCHEMA_VERSION,
    id: cleanString(meta.id) || nextGeneratedId('route'),
    name: cleanString(meta.name) || '示教路线',
    mapId: cleanString(meta.mapId),
    mapContentEpoch: Math.max(0, Math.round(finiteOr(meta.mapContentEpoch, 0))),
    revision: 1,
    loopMode,
    loopCount,
    failurePolicy: VALID_FAILURE_POLICIES.includes(meta.failurePolicy as AutowalkFailurePolicy)
      ? (meta.failurePolicy as AutowalkFailurePolicy)
      : 'skip',
    defaultSpeedMps: null,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    waypoints,
  };

  return { route, simplifyResult };
}

/** Immutable route editing helpers. */
export function computeRouteDistanceM(waypoints: readonly ScriptedWaypoint[]): number {
  const enabled = waypoints.filter(w => w.enabled !== false);
  return roundTo(computePolylineDistance3D(enabled), 2);
}

export function updateScriptedWaypoint(
  route: ScriptedAutowalkRoute,
  waypointId: string,
  patch: Partial<Pick<ScriptedWaypoint, 'label' | 'yaw' | 'dwellS' | 'passThrough' | 'toleranceM' | 'maxSpeedMps' | 'enabled' | 'isCheckpoint'>>,
  nowMs = Date.now(),
): ScriptedAutowalkRoute {
  let changed = false;
  const waypoints = route.waypoints.map(wp => {
    if (wp.id !== waypointId) return wp;
    changed = true;
    const nextDwell = patch.dwellS !== undefined ? clampDwellSeconds(patch.dwellS) : wp.dwellS;
    const nextYaw = patch.yaw !== undefined
      ? (patch.yaw === null ? null : roundTo(normalizeAngleRad(patch.yaw), 4))
      : wp.yaw;
    const nextPassThrough = patch.passThrough !== undefined
      ? (patch.passThrough && nextDwell <= 0 && nextYaw === null && wp.actions.length === 0)
      : (wp.passThrough && nextDwell <= 0 && nextYaw === null && wp.actions.length === 0);
    return {
      ...wp,
      label: patch.label !== undefined ? (cleanString(patch.label) || wp.label) : wp.label,
      yaw: nextYaw,
      dwellS: nextPassThrough ? 0 : nextDwell,
      passThrough: nextPassThrough,
      toleranceM: patch.toleranceM !== undefined
        ? roundTo(clamp(finiteOr(patch.toleranceM, wp.toleranceM), 0.1, 2.0), 2)
        : wp.toleranceM,
      maxSpeedMps: patch.maxSpeedMps !== undefined
        ? (patch.maxSpeedMps === null ? null : roundTo(clamp(finiteOr(patch.maxSpeedMps, 0.8), 0.1, 2.0), 2))
        : wp.maxSpeedMps,
      enabled: patch.enabled !== undefined ? patch.enabled : wp.enabled,
      isCheckpoint: patch.isCheckpoint !== undefined ? patch.isCheckpoint : wp.isCheckpoint,
    };
  });
  return changed ? { ...route, waypoints, updatedAtMs: nowMs } : route;
}

export function removeScriptedWaypoint(
  route: ScriptedAutowalkRoute,
  waypointId: string,
  nowMs = Date.now(),
): ScriptedAutowalkRoute {
  const waypoints = route.waypoints.filter(wp => wp.id !== waypointId);
  if (waypoints.length === route.waypoints.length) return route;
  return { ...route, waypoints, updatedAtMs: nowMs };
}

export function appendWaypointAction(
  route: ScriptedAutowalkRoute,
  waypointId: string,
  action: WaypointActionStep,
  nowMs = Date.now(),
): ScriptedAutowalkRoute {
  let changed = false;
  const waypoints = route.waypoints.map(wp => {
    if (wp.id !== waypointId) return wp;
    changed = true;
    return {
      ...wp,
      passThrough: false,
      actions: [...wp.actions, action],
    };
  });
  return changed ? { ...route, waypoints, updatedAtMs: nowMs } : route;
}

export function updateWaypointAction(
  route: ScriptedAutowalkRoute,
  waypointId: string,
  actionId: string,
  updater: (step: WaypointActionStep) => WaypointActionStep,
  nowMs = Date.now(),
): ScriptedAutowalkRoute {
  let changed = false;
  const waypoints = route.waypoints.map(wp => {
    if (wp.id !== waypointId) return wp;
    const nextActions = wp.actions.map(step => {
      if (step.id !== actionId) return step;
      changed = true;
      return updater(step);
    });
    return changed ? { ...wp, actions: nextActions } : wp;
  });
  return changed ? { ...route, waypoints, updatedAtMs: nowMs } : route;
}

export function removeWaypointAction(
  route: ScriptedAutowalkRoute,
  waypointId: string,
  actionId: string,
  nowMs = Date.now(),
): ScriptedAutowalkRoute {
  let changed = false;
  const waypoints = route.waypoints.map(wp => {
    if (wp.id !== waypointId) return wp;
    const nextActions = wp.actions.filter(step => step.id !== actionId);
    if (nextActions.length === wp.actions.length) return wp;
    changed = true;
    return { ...wp, actions: nextActions };
  });
  return changed ? { ...route, waypoints, updatedAtMs: nowMs } : route;
}

export function reorderWaypointAction(
  route: ScriptedAutowalkRoute,
  waypointId: string,
  fromIndex: number,
  toIndex: number,
  nowMs = Date.now(),
): ScriptedAutowalkRoute {
  let changed = false;
  const waypoints = route.waypoints.map(wp => {
    if (wp.id !== waypointId) return wp;
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= wp.actions.length ||
      toIndex >= wp.actions.length ||
      fromIndex === toIndex
    ) {
      return wp;
    }
    const nextActions = wp.actions.slice();
    const [moved] = nextActions.splice(fromIndex, 1);
    nextActions.splice(toIndex, 0, moved);
    changed = true;
    return { ...wp, actions: nextActions };
  });
  return changed ? { ...route, waypoints, updatedAtMs: nowMs } : route;
}

/** Wire payload compatible with POST /api/v1/inspection/routes. */
export function toInspectionRoutePayload(route: ScriptedAutowalkRoute): Readonly<Record<string, unknown>> {
  return {
    id: route.id,
    name: route.name,
    map_id: route.mapId,
    map_content_epoch: route.mapContentEpoch,
    revision: route.revision,
    loop_mode: route.loopMode,
    loop_count: route.loopCount,
    ...(route.defaultSpeedMps !== null ? { default_speed_mps: route.defaultSpeedMps } : {}),
    failure_policy: route.failurePolicy,
    points: route.waypoints.map(wp => ({
      id: wp.id,
      label: wp.label,
      x: wp.x,
      y: wp.y,
      z: wp.z,
      yaw: wp.yaw,
      is_checkpoint: wp.isCheckpoint,
      pass_through: wp.passThrough,
      dwell: wp.dwellS,
      dwell_s: wp.dwellS,
      tolerance: wp.toleranceM,
      position_tolerance_m: wp.toleranceM,
      ...(wp.maxSpeedMps !== null ? { max_speed_mps: wp.maxSpeedMps } : {}),
      enabled: wp.enabled,
      requires_restore: requiresPostActionRestore(wp.actions),
      action: wp.actions.map(step => step.type).join(','),
      actions: wp.actions,
    })),
  };
}

/** Normalize raw waypoint / route objects from disk or network. */
export function normalizeScriptedWaypoint(
  raw: unknown,
  index: number,
): ScriptedWaypoint | null {
  const src = asRecord(raw);
  if (!src) return null;
  const x = finiteOrNull(src.x);
  const y = finiteOrNull(src.y);
  if (x === null || y === null) return null;
  const z = finiteOr(src.z, 0);
  const rawYaw = finiteOrNull(src.yaw);
  const yaw = rawYaw === null ? null : roundTo(normalizeAngleRad(rawYaw), 4);
  const rawActions = Array.isArray(src.actions) ? src.actions : [];
  const actions: WaypointActionStep[] = [];
  for (let i = 0; i < rawActions.length; i += 1) {
    const normalized = normalizeWaypointActionStep(rawActions[i], i);
    if (normalized) actions.push(normalized);
  }
  const dwellS = clampDwellSeconds(src.dwellS ?? src.dwell_s ?? src.dwell ?? 0);
  const isCheckpoint = typeof src.isCheckpoint === 'boolean'
    ? src.isCheckpoint
    : Boolean(src.is_checkpoint ?? (actions.length > 0 || dwellS > 0));
  const rawPass = src.passThrough ?? src.pass_through;
  const passThrough = typeof rawPass === 'boolean'
    ? (rawPass && dwellS <= 0 && yaw === null && actions.length === 0)
    : (!isCheckpoint && dwellS <= 0 && yaw === null && actions.length === 0);

  return {
    id: cleanString(src.id) || `wp_${index + 1}`,
    label: cleanString(src.label) || `点位 ${index + 1}`,
    x: roundTo(x, 4),
    y: roundTo(y, 4),
    z: roundTo(z, 4),
    yaw,
    isCheckpoint,
    passThrough,
    dwellS: passThrough ? 0 : dwellS,
    toleranceM: roundTo(clamp(finiteOr(src.toleranceM ?? src.tolerance ?? src.position_tolerance_m, DEFAULT_WAYPOINT_TOLERANCE_M), 0.1, 2.0), 2),
    maxSpeedMps: (() => {
      const s = finiteOrNull(src.maxSpeedMps ?? src.max_speed_mps);
      return s !== null && s > 0 ? roundTo(clamp(s, 0.1, 2.0), 2) : null;
    })(),
    enabled: src.enabled !== false,
    actions,
  };
}

export function normalizeScriptedRoute(raw: unknown): ScriptedAutowalkRoute | null {
  const src = asRecord(raw);
  if (!src) return null;
  const mapId = cleanString(src.mapId ?? src.map_id);
  if (!mapId) return null;
  const rawPoints = Array.isArray(src.waypoints)
    ? src.waypoints
    : (Array.isArray(src.points) ? src.points : null);
  if (!rawPoints) return null;

  const waypoints: ScriptedWaypoint[] = [];
  for (let i = 0; i < rawPoints.length; i += 1) {
    const normalized = normalizeScriptedWaypoint(rawPoints[i], i);
    if (normalized) waypoints.push(normalized);
  }

  const rawLoopMode = cleanString(src.loopMode ?? src.loop_mode);
  const loopMode: AutowalkLoopMode = VALID_LOOP_MODES.includes(rawLoopMode as AutowalkLoopMode)
    ? (rawLoopMode as AutowalkLoopMode)
    : 'once';
  const rawFailure = cleanString(src.failurePolicy ?? src.failure_policy);
  const failurePolicy: AutowalkFailurePolicy = VALID_FAILURE_POLICIES.includes(rawFailure as AutowalkFailurePolicy)
    ? (rawFailure as AutowalkFailurePolicy)
    : 'skip';
  const defaultSpeed = finiteOrNull(src.defaultSpeedMps ?? src.default_speed_mps);
  const nowMs = Date.now();

  return {
    schemaVersion: AUTOWALK_SCHEMA_VERSION,
    id: cleanString(src.id) || nextGeneratedId('route'),
    name: cleanString(src.name) || '示教路线',
    mapId,
    mapContentEpoch: Math.max(0, Math.round(finiteOr(src.mapContentEpoch ?? src.map_content_epoch, 0))),
    revision: Math.max(1, Math.round(finiteOr(src.revision, 1))),
    loopMode,
    loopCount: Math.max(0, Math.round(finiteOr(src.loopCount ?? src.loop_count, loopMode === 'loop' ? 0 : 1))),
    failurePolicy,
    defaultSpeedMps: defaultSpeed !== null && defaultSpeed > 0 ? roundTo(clamp(defaultSpeed, 0.1, 2.0), 2) : null,
    createdAtMs: Math.round(finiteOr(src.createdAtMs ?? src.created_at_ms, nowMs)),
    updatedAtMs: Math.round(finiteOr(src.updatedAtMs ?? src.updated_at_ms, nowMs)),
    waypoints,
  };
}

/** Deterministic FNV-1a 32-bit hex checksum for offline draft integrity verification. */
function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function createOfflineDraft(
  route: ScriptedAutowalkRoute,
  opts: Readonly<{
    localId?: string;
    serverId?: string | null;
    baseServerRevision?: number | null;
    syncState?: OfflineDraftSyncState;
    nowMs?: number;
  }> = {},
): OfflineAutowalkDraft {
  const nowMs = opts.nowMs ?? route.updatedAtMs ?? Date.now();
  return {
    schemaVersion: AUTOWALK_SCHEMA_VERSION,
    localId: cleanString(opts.localId) || nextGeneratedId('draft'),
    serverId: opts.serverId ?? null,
    mapId: route.mapId,
    baseMapContentEpoch: route.mapContentEpoch,
    baseServerRevision: opts.baseServerRevision ?? null,
    localRevision: 1,
    syncState: opts.syncState ?? 'dirty',
    updatedAtMs: nowMs,
    route,
  };
}

export function serializeOfflineDraft(draft: OfflineAutowalkDraft): string {
  const body = {
    schemaVersion: AUTOWALK_SCHEMA_VERSION,
    localId: draft.localId,
    serverId: draft.serverId,
    mapId: draft.mapId,
    baseMapContentEpoch: draft.baseMapContentEpoch,
    baseServerRevision: draft.baseServerRevision,
    localRevision: draft.localRevision,
    syncState: draft.syncState,
    updatedAtMs: draft.updatedAtMs,
    route: draft.route,
  };
  const payloadJson = JSON.stringify(body);
  return JSON.stringify({
    ...body,
    checksum: fnv1aHex(payloadJson),
  });
}

export function deserializeOfflineDraft(raw: string): DraftDeserializeResult {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'empty_draft' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }
  const src = asRecord(parsed);
  if (!src) return { ok: false, error: 'invalid_object' };

  if (src.schemaVersion !== AUTOWALK_SCHEMA_VERSION) {
    return { ok: false, error: 'unsupported_schema_version' };
  }

  if (typeof src.checksum === 'string') {
    const { checksum, ...withoutChecksum } = src;
    const expected = fnv1aHex(JSON.stringify(withoutChecksum));
    if (checksum !== expected) {
      return { ok: false, error: 'checksum_mismatch' };
    }
  }

  const localId = cleanString(src.localId);
  const mapId = cleanString(src.mapId);
  if (!localId || !mapId) {
    return { ok: false, error: 'missing_identity' };
  }

  const route = normalizeScriptedRoute(src.route);
  if (!route) {
    return { ok: false, error: 'invalid_route' };
  }

  const syncState = VALID_SYNC_STATES.includes(src.syncState as OfflineDraftSyncState)
    ? (src.syncState as OfflineDraftSyncState)
    : 'dirty';

  const draft: OfflineAutowalkDraft = {
    schemaVersion: AUTOWALK_SCHEMA_VERSION,
    localId,
    serverId: cleanString(src.serverId) || null,
    mapId,
    baseMapContentEpoch: Math.max(0, Math.round(finiteOr(src.baseMapContentEpoch, route.mapContentEpoch))),
    baseServerRevision: finiteOrNull(src.baseServerRevision),
    localRevision: Math.max(1, Math.round(finiteOr(src.localRevision, 1))),
    syncState,
    updatedAtMs: Math.round(finiteOr(src.updatedAtMs, route.updatedAtMs)),
    route,
  };

  return { ok: true, draft };
}

export function serializeOfflineDraftStore(drafts: readonly OfflineAutowalkDraft[]): string {
  return JSON.stringify({
    schemaVersion: AUTOWALK_SCHEMA_VERSION,
    drafts: drafts.map(d => JSON.parse(serializeOfflineDraft(d))),
  });
}

export function deserializeOfflineDraftStore(raw: string): readonly OfflineAutowalkDraft[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = asRecord(JSON.parse(raw));
    if (!parsed || !Array.isArray(parsed.drafts)) return [];
    const out: OfflineAutowalkDraft[] = [];
    for (const item of parsed.drafts) {
      const res = deserializeOfflineDraft(JSON.stringify(item));
      if (res.ok) out.push(res.draft);
    }
    return out;
  } catch {
    return [];
  }
}

/** Ray-casting point-in-polygon check for 2D no-go zones. */
export function pointInPolygon2D(
  x: number,
  y: number,
  polygon: readonly Readonly<{ x: number; y: number }>[],
): boolean {
  if (polygon.length < 3 || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersects = ((yi > y) !== (yj > y)) &&
      (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

export function findBlockedWaypointIds(
  waypoints: readonly ScriptedWaypoint[],
  noGoZones: readonly NoGoPolygon2D[] = [],
): readonly string[] {
  if (noGoZones.length === 0) return [];
  const blocked: string[] = [];
  for (const wp of waypoints) {
    if (wp.enabled === false) continue;
    for (const zone of noGoZones) {
      if (pointInPolygon2D(wp.x, wp.y, zone.points)) {
        blocked.push(wp.id);
        break;
      }
    }
  }
  return blocked;
}

function routeContentSignature(route: ScriptedAutowalkRoute): string {
  return fnv1aHex(JSON.stringify({
    name: route.name,
    loopMode: route.loopMode,
    loopCount: route.loopCount,
    failurePolicy: route.failurePolicy,
    defaultSpeedMps: route.defaultSpeedMps,
    waypoints: route.waypoints,
  }));
}

/**
 * Detect whether an offline autowalk draft conflicts with the connected robot's
 * active map contentEpoch, remote route revision, or updated no-go zones.
 */
export function detectContentEpochConflict(
  draft: OfflineAutowalkDraft,
  remote: RobotMapSyncContext,
): EpochConflictReport {
  const blockedWaypointIds = findBlockedWaypointIds(draft.route.waypoints, remote.noGoZones);
  const remoteRevision = remote.serverRoute ? remote.serverRoute.revision : null;

  if (draft.mapId !== remote.mapId) {
    return {
      hasConflict: true,
      canAutoSync: false,
      kind: 'map_mismatch',
      mapId: draft.mapId,
      localEpoch: draft.baseMapContentEpoch,
      remoteEpoch: remote.contentEpoch,
      localRevision: draft.localRevision,
      remoteRevision,
      blockedWaypointIds,
      recommendedResolution: 'save_as_copy',
    };
  }

  if (remote.contentEpoch > draft.baseMapContentEpoch) {
    return {
      hasConflict: true,
      canAutoSync: false,
      kind: 'map_epoch_advanced',
      mapId: draft.mapId,
      localEpoch: draft.baseMapContentEpoch,
      remoteEpoch: remote.contentEpoch,
      localRevision: draft.localRevision,
      remoteRevision,
      blockedWaypointIds,
      recommendedResolution: remote.serverRoute ? 'merge_checkpoints' : 'overwrite_remote',
    };
  }

  if (remote.contentEpoch < draft.baseMapContentEpoch) {
    return {
      hasConflict: true,
      canAutoSync: false,
      kind: 'map_epoch_regressed',
      mapId: draft.mapId,
      localEpoch: draft.baseMapContentEpoch,
      remoteEpoch: remote.contentEpoch,
      localRevision: draft.localRevision,
      remoteRevision,
      blockedWaypointIds,
      recommendedResolution: 'save_as_copy',
    };
  }

  if (
    remote.serverRoute &&
    draft.baseServerRevision !== null &&
    remote.serverRoute.revision > draft.baseServerRevision &&
    routeContentSignature(remote.serverRoute) !== routeContentSignature(draft.route)
  ) {
    return {
      hasConflict: true,
      canAutoSync: false,
      kind: 'server_revision_diverged',
      mapId: draft.mapId,
      localEpoch: draft.baseMapContentEpoch,
      remoteEpoch: remote.contentEpoch,
      localRevision: draft.localRevision,
      remoteRevision,
      blockedWaypointIds,
      recommendedResolution: 'merge_checkpoints',
    };
  }

  if (blockedWaypointIds.length > 0) {
    return {
      hasConflict: true,
      canAutoSync: false,
      kind: 'waypoints_blocked',
      mapId: draft.mapId,
      localEpoch: draft.baseMapContentEpoch,
      remoteEpoch: remote.contentEpoch,
      localRevision: draft.localRevision,
      remoteRevision,
      blockedWaypointIds,
      recommendedResolution: 'overwrite_remote',
    };
  }

  return {
    hasConflict: false,
    canAutoSync: true,
    kind: 'none',
    mapId: draft.mapId,
    localEpoch: draft.baseMapContentEpoch,
    remoteEpoch: remote.contentEpoch,
    localRevision: draft.localRevision,
    remoteRevision,
    blockedWaypointIds: [],
    recommendedResolution: 'auto_push',
  };
}

/**
 * Resolve a contentEpoch or revision conflict according to operator choice:
 * - `overwrite_remote`: rebase local route onto remote epoch and bump revision
 * - `save_as_copy`: fork local route as a brand new copy on remote epoch
 * - `discard_local`: adopt remote serverRoute (or drop draft if none exists)
 * - `merge_checkpoints`: keep remote geometry/epoch while re-attaching local checkpoint action scripts
 */
export function mergeOfflineDraftOnSync(
  draft: OfflineAutowalkDraft,
  remote: RobotMapSyncContext,
  strategy: ConflictResolutionStrategy,
  opts: DraftMergeOptions = {},
): DraftMergeOutcome {
  const nowMs = opts.nowMs ?? Date.now();
  const copySuffix = cleanString(opts.copySuffix) || '副本';
  const matchRadiusM = Math.max(0.1, finiteOr(opts.checkpointMatchRadiusM, 0.6));
  const blockedSet = new Set(findBlockedWaypointIds(draft.route.waypoints, remote.noGoZones));

  if (strategy === 'discard_local') {
    if (!remote.serverRoute) {
      return {
        ok: true,
        strategy,
        dropped: true,
        draft: null,
        mergedCheckpointCount: 0,
        blockedWaypointIds: [],
      };
    }
    const adopted: OfflineAutowalkDraft = {
      schemaVersion: AUTOWALK_SCHEMA_VERSION,
      localId: draft.localId,
      serverId: remote.serverRoute.id,
      mapId: remote.mapId,
      baseMapContentEpoch: remote.contentEpoch,
      baseServerRevision: remote.serverRoute.revision,
      localRevision: draft.localRevision + 1,
      syncState: 'clean',
      updatedAtMs: nowMs,
      route: {
        ...remote.serverRoute,
        mapId: remote.mapId,
        mapContentEpoch: remote.contentEpoch,
      },
    };
    return {
      ok: true,
      strategy,
      dropped: false,
      draft: adopted,
      mergedCheckpointCount: 0,
      blockedWaypointIds: findBlockedWaypointIds(adopted.route.waypoints, remote.noGoZones),
    };
  }

  if (strategy === 'overwrite_remote') {
    const nextWaypoints = opts.dropBlockedWaypoints
      ? draft.route.waypoints.filter(wp => !blockedSet.has(wp.id))
      : draft.route.waypoints;
    const nextRevision = Math.max(
      draft.route.revision,
      (remote.serverRoute?.revision ?? 0) + 1,
    );
    const rebasedRoute: ScriptedAutowalkRoute = {
      ...draft.route,
      mapId: remote.mapId,
      mapContentEpoch: remote.contentEpoch,
      revision: nextRevision,
      updatedAtMs: nowMs,
      waypoints: nextWaypoints,
    };
    const nextDraft: OfflineAutowalkDraft = {
      ...draft,
      mapId: remote.mapId,
      baseMapContentEpoch: remote.contentEpoch,
      baseServerRevision: remote.serverRoute?.revision ?? draft.baseServerRevision,
      localRevision: draft.localRevision + 1,
      syncState: 'dirty',
      updatedAtMs: nowMs,
      route: rebasedRoute,
    };
    return {
      ok: true,
      strategy,
      dropped: false,
      draft: nextDraft,
      mergedCheckpointCount: nextWaypoints.filter(w => w.isCheckpoint).length,
      blockedWaypointIds: findBlockedWaypointIds(nextWaypoints, remote.noGoZones),
    };
  }

  if (strategy === 'save_as_copy') {
    const nextWaypoints = opts.dropBlockedWaypoints
      ? draft.route.waypoints.filter(wp => !blockedSet.has(wp.id))
      : draft.route.waypoints;
    const newRouteId = nextGeneratedId('route_copy');
    const baseName = draft.route.name.endsWith(copySuffix)
      ? draft.route.name
      : `${draft.route.name} ${copySuffix}`;
    const copiedRoute: ScriptedAutowalkRoute = {
      ...draft.route,
      id: newRouteId,
      name: baseName,
      mapId: remote.mapId,
      mapContentEpoch: remote.contentEpoch,
      revision: 1,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      waypoints: nextWaypoints,
    };
    const copiedDraft: OfflineAutowalkDraft = {
      schemaVersion: AUTOWALK_SCHEMA_VERSION,
      localId: nextGeneratedId('draft_copy'),
      serverId: null,
      mapId: remote.mapId,
      baseMapContentEpoch: remote.contentEpoch,
      baseServerRevision: null,
      localRevision: 1,
      syncState: 'dirty',
      updatedAtMs: nowMs,
      route: copiedRoute,
    };
    return {
      ok: true,
      strategy,
      dropped: false,
      draft: copiedDraft,
      mergedCheckpointCount: nextWaypoints.filter(w => w.isCheckpoint).length,
      blockedWaypointIds: findBlockedWaypointIds(nextWaypoints, remote.noGoZones),
    };
  }

  // strategy === 'merge_checkpoints'
  const baseRoute = remote.serverRoute ?? draft.route;
  const localCheckpoints = draft.route.waypoints.filter(
    wp => wp.isCheckpoint || wp.actions.length > 0,
  );
  const consumedLocalIds = new Set<string>();
  let mergedCheckpointCount = 0;

  const mergedBaseWaypoints = baseRoute.waypoints.map(remoteWp => {
    // 1. Exact ID match
    let matched = localCheckpoints.find(
      cp => !consumedLocalIds.has(cp.id) && cp.id === remoteWp.id,
    );
    // 2. Spatial proximity match
    if (!matched) {
      let bestDist = matchRadiusM;
      for (const cp of localCheckpoints) {
        if (consumedLocalIds.has(cp.id)) continue;
        const d = distance3D(remoteWp, cp);
        if (d <= bestDist) {
          bestDist = d;
          matched = cp;
        }
      }
    }
    if (!matched) return remoteWp;
    consumedLocalIds.add(matched.id);
    mergedCheckpointCount += 1;
    return {
      ...remoteWp,
      label: matched.label || remoteWp.label,
      yaw: matched.yaw !== null ? matched.yaw : remoteWp.yaw,
      isCheckpoint: true,
      passThrough: false,
      dwellS: Math.max(remoteWp.dwellS, matched.dwellS),
      actions: matched.actions.length > 0 ? matched.actions : remoteWp.actions,
    };
  });

  // Retain unmatched local checkpoints that are not blocked by updated no-go zones
  const extraCheckpoints: ScriptedWaypoint[] = [];
  for (const cp of localCheckpoints) {
    if (consumedLocalIds.has(cp.id)) continue;
    if (opts.dropBlockedWaypoints && blockedSet.has(cp.id)) continue;
    extraCheckpoints.push(cp);
    mergedCheckpointCount += 1;
  }

  const finalWaypoints = [...mergedBaseWaypoints, ...extraCheckpoints].filter(
    wp => !(opts.dropBlockedWaypoints && findBlockedWaypointIds([wp], remote.noGoZones).length > 0),
  );
  const nextRevision = Math.max(
    draft.route.revision,
    (remote.serverRoute?.revision ?? 0) + 1,
  );

  const mergedRoute: ScriptedAutowalkRoute = {
    ...baseRoute,
    name: draft.route.name || baseRoute.name,
    mapId: remote.mapId,
    mapContentEpoch: remote.contentEpoch,
    revision: nextRevision,
    loopMode: draft.route.loopMode,
    loopCount: draft.route.loopCount,
    failurePolicy: draft.route.failurePolicy,
    updatedAtMs: nowMs,
    waypoints: finalWaypoints,
  };

  const mergedDraft: OfflineAutowalkDraft = {
    ...draft,
    serverId: remote.serverRoute?.id ?? draft.serverId,
    mapId: remote.mapId,
    baseMapContentEpoch: remote.contentEpoch,
    baseServerRevision: remote.serverRoute?.revision ?? draft.baseServerRevision,
    localRevision: draft.localRevision + 1,
    syncState: 'dirty',
    updatedAtMs: nowMs,
    route: mergedRoute,
  };

  return {
    ok: true,
    strategy,
    dropped: false,
    draft: mergedDraft,
    mergedCheckpointCount,
    blockedWaypointIds: findBlockedWaypointIds(finalWaypoints, remote.noGoZones),
  };
}
