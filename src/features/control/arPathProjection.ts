/**
 * Pure TypeScript 3D <-> 2D pinhole camera projection engine for FPV AR ground path
 * rendering and long-press "tap-to-go" ground-plane ray unprojection.
 *
 * Frame conventions (aligned with ROS / Thunder V4 robot.yaml):
 * - `map`: Right-handed world frame (+X east/forward, +Y north/left, +Z up).
 * - `base_link`: Robot body frame (+X forward, +Y left, +Z up).
 * - `camera_optical`: Optical frame (+X right, +Y down, +Z forward along optical axis).
 * - `extrinsicBaseToCam`: Column-major 4x4 rigid transform T_{base}^{cam} mapping points
 *   from `camera_optical` to `base_link` (i.e. P_base = T_base_cam * P_cam,
 *   and P_cam = inv(T_base_cam) * P_base).
 */

export type Vec3 = Readonly<{
  x: number;
  y: number;
  z: number;
}>;

export type ScreenPoint = Readonly<{
  x: number;
  y: number;
}>;

/** Column-major 4x4 homogeneous transform matrix (length 16). */
export type Matrix4x4 = readonly [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

export type RobotPose3D = Readonly<{
  x: number;
  y: number;
  z: number;
  roll?: number;
  pitch?: number;
  yaw: number;
}>;

export type CameraCalibration = Readonly<{
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
  /** Column-major 4x4 rigid transform base_link -> camera_optical (pose of camera in base_link). */
  extrinsicBaseToCam: readonly number[];
  distCoeffs?: readonly [number, number, number, number, number];
  /** Standing body-origin height above ground in meters (default 0.39 m for Thunder V4). */
  supportHeightM?: number;
}>;

export type ViewportFitMode = 'cover' | 'contain' | 'fill';

export type ViewportRect = Readonly<{
  width: number;
  height: number;
  fitMode?: ViewportFitMode;
}>;

export type ViewportTransform = Readonly<{
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
}>;

export type PointProjectionResult = Readonly<{
  visible: boolean;
  clippedBehindCamera: boolean;
  inViewport: boolean;
  screenX: number;
  screenY: number;
  imageU: number;
  imageV: number;
  cameraPoint: Vec3;
  depthM: number;
}>;

export type TapToGoUnreachableReason =
  | 'invalid_input'
  | 'out_of_bounds'
  | 'above_horizon'
  | 'behind_camera'
  | 'too_close'
  | 'too_far'
  | 'wall_or_obstacle';

export type TapToGoCandidate = Readonly<{
  screenX: number;
  screenY: number;
  mapX: number;
  mapY: number;
  mapZ: number;
  distanceM: number;
  source: 'depth_map' | 'ground_plane';
  reachable: boolean;
  reason: TapToGoUnreachableReason | null;
}>;

export type UnprojectGroundOptions = Readonly<{
  /** Explicit ground Z in `map` frame; defaults to `robotPose.z - supportHeightM`. */
  groundZ?: number;
  /** Minimum reachable horizontal distance from robot in meters (default 0.6 m). */
  minDistanceM?: number;
  /** Maximum reachable horizontal distance from robot in meters (default 12.0 m). */
  maxDistanceM?: number;
  /** Minimum downward ray Z component (-d_z >= minDownwardSlope) to avoid horizon grazing (default 0.02). */
  minDownwardSlope?: number;
  /** Optional aligned depth-map Z sample (meters along optical +Z) for obstacle/wall rejection. */
  depthSampleZ_M?: number | null;
  /** Max elevation deviation from ground plane when validating a depth hit (default 0.25 m). */
  maxObstacleHeightM?: number;
}>;

export type GroundSnapMode = 'robot_floor' | 'clamp_to_ground' | 'preserve_z';

export type ArPathProjectionOptions = Readonly<{
  /** Half-width of the projected ground path ribbon in meters (default 0.28 m). */
  halfWidthM?: number;
  /** Camera near-clip plane Z in meters to prevent behind-camera wrap-around (default 0.35 m). */
  nearClipZ?: number;
  /** Maximum ground path projection distance along arc in meters (default 12.0 m). */
  maxPathLengthM?: number;
  /** Maximum spacing between resampled vertices in meters for smooth perspective (default 0.45 m). */
  resampleStepM?: number;
  /** Distance between flowing directional arrows in meters (default 0.90 m). */
  arrowSpacingM?: number;
  /** Flowing animation phase offset in meters (advance by max(0.3, v_x) * dt). */
  flowPhaseM?: number;
  /** Explicit ground Z in `map` frame; defaults to `robotPose.z - supportHeightM`. */
  groundZ?: number;
  /** How path point Z values are aligned to the ground plane (default 'robot_floor'). */
  groundSnapMode?: GroundSnapMode;
  /** Off-screen culling margin in pixels (default 80 px). */
  cullMarginPx?: number;
}>;

export type ArRibbonSegment = Readonly<{
  index: number;
  polygon: readonly ScreenPoint[];
  nearLeft: ScreenPoint;
  nearRight: ScreenPoint;
  farLeft: ScreenPoint;
  farRight: ScreenPoint;
  centerNear: ScreenPoint;
  centerFar: ScreenPoint;
  widthNearPx: number;
  widthFarPx: number;
  depthM: number;
  distanceAlongPathM: number;
  turnSharpness: number;
  opacity: number;
}>;

export type ArFlowArrow = Readonly<{
  index: number;
  screenX: number;
  screenY: number;
  /** Screen-space travel direction in radians (0 = +X right, +PI/2 = +Y down). */
  angleRad: number;
  /** Perspective-scaled arrow width in screen pixels. */
  scalePx: number;
  depthM: number;
  distanceAlongPathM: number;
  opacity: number;
}>;

export type ArGoalProjection = Readonly<{
  screenX: number;
  screenY: number;
  radiusPx: number;
  depthM: number;
  distanceM: number;
  inViewport: boolean;
}>;

export type ArPathProjectionResult = Readonly<{
  segments: readonly ArRibbonSegment[];
  leftEdge: readonly ScreenPoint[];
  rightEdge: readonly ScreenPoint[];
  ribbonPolygon: readonly ScreenPoint[];
  centerline: readonly ScreenPoint[];
  arrows: readonly ArFlowArrow[];
  goalMarker: ArGoalProjection | null;
  horizonY: number | null;
  visiblePointCount: number;
  clippedBehindCameraCount: number;
  totalPathLengthM: number;
}>;

export type SmoothedAttitude = Readonly<{
  roll: number;
  pitch: number;
}>;

export const DEFAULT_SUPPORT_HEIGHT_M = 0.39;
export const DEFAULT_RIBBON_HALF_WIDTH_M = 0.28;
export const DEFAULT_NEAR_CLIP_Z_M = 0.35;
export const DEFAULT_MIN_REACHABLE_DISTANCE_M = 0.6;
export const DEFAULT_MAX_REACHABLE_DISTANCE_M = 12.0;
export const DEFAULT_MIN_DOWNWARD_SLOPE = 0.02;
export const DEFAULT_MAX_OBSTACLE_HEIGHT_M = 0.25;
export const DEFAULT_ATTITUDE_TAU_S = 0.08;
export const DEFAULT_IDLE_FLOW_SPEED_MPS = 0.3;

const EPSILON = 1e-9;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Build a column-major 4x4 rigid transform matrix from translation and ZYX Euler angles
 * (R = Rz(yaw) * Ry(pitch) * Rx(roll)), matching ROS/URDF conventions.
 */
export function composeRigidMatrix4x4(pose: Readonly<{
  x: number;
  y: number;
  z: number;
  roll?: number;
  pitch?: number;
  yaw?: number;
}>): Matrix4x4 {
  const roll = pose.roll ?? 0;
  const pitch = pose.pitch ?? 0;
  const yaw = pose.yaw ?? 0;

  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);

  const r00 = cy * cp;
  const r01 = cy * sp * sr - sy * cr;
  const r02 = cy * sp * cr + sy * sr;

  const r10 = sy * cp;
  const r11 = sy * sp * sr + cy * cr;
  const r12 = sy * sp * cr - cy * sr;

  const r20 = -sp;
  const r21 = cp * sr;
  const r22 = cp * cr;

  // Column-major layout: [col0, col1, col2, col3]
  return [
    r00, r10, r20, 0,
    r01, r11, r21, 0,
    r02, r12, r22, 0,
    pose.x, pose.y, pose.z, 1,
  ];
}

/**
 * Default front camera calibration from Thunder V4 `robot.yaml`
 * (640x480, fx=fy=615, cx=320, cy=240, pitched down 20 deg).
 */
export const DEFAULT_THUNDER_V4_CALIBRATION: CameraCalibration = {
  fx: 615.0,
  fy: 615.0,
  cx: 320.0,
  cy: 240.0,
  width: 640,
  height: 480,
  extrinsicBaseToCam: composeRigidMatrix4x4({
    x: 0.423358800364963,
    y: -0.000496202974186816,
    z: 0.11370714960317,
    roll: -1.91986217719376,
    pitch: 0.0,
    yaw: -1.57079632501758,
  }),
  supportHeightM: DEFAULT_SUPPORT_HEIGHT_M,
};

/** Validate a column-major 4x4 rigid transform matrix. */
export function isValidRigidMatrix4x4(m: readonly number[] | null | undefined): m is Matrix4x4 {
  if (!m || m.length !== 16) return false;
  for (let i = 0; i < 16; i += 1) {
    if (!Number.isFinite(m[i])) return false;
  }
  // Check bottom row is [0, 0, 0, 1] and upper-left 3x3 is right-handed orthonormal.
  if (
    Math.abs(m[3]) > 1e-3 ||
    Math.abs(m[7]) > 1e-3 ||
    Math.abs(m[11]) > 1e-3 ||
    Math.abs(m[15] - 1) > 1e-3
  ) {
    return false;
  }
  const det =
    m[0] * (m[5] * m[10] - m[9] * m[6]) -
    m[4] * (m[1] * m[10] - m[9] * m[2]) +
    m[8] * (m[1] * m[6] - m[5] * m[2]);
  if (!Number.isFinite(det) || Math.abs(det - 1) > 1e-2) return false;
  return true;
}

/** Multiply two column-major 4x4 matrices: result = a * b. */
export function multiplyMatrix4x4(a: readonly number[], b: readonly number[]): Matrix4x4 {
  const out = new Array<number>(16);
  for (let col = 0; col < 4; col += 1) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    for (let row = 0; row < 4; row += 1) {
      out[col * 4 + row] =
        a[row] * b0 +
        a[4 + row] * b1 +
        a[8 + row] * b2 +
        a[12 + row] * b3;
    }
  }
  return out as unknown as Matrix4x4;
}

/** Exact analytical inverse of a column-major 4x4 rigid SE(3) matrix: [R^T, -R^T t]. */
export function invertRigidMatrix4x4(m: readonly number[]): Matrix4x4 {
  const r00 = m[0]; const r10 = m[1]; const r20 = m[2];
  const r01 = m[4]; const r11 = m[5]; const r21 = m[6];
  const r02 = m[8]; const r12 = m[9]; const r22 = m[10];
  const tx = m[12]; const ty = m[13]; const tz = m[14];

  const itx = -(r00 * tx + r10 * ty + r20 * tz);
  const ity = -(r01 * tx + r11 * ty + r21 * tz);
  const itz = -(r02 * tx + r12 * ty + r22 * tz);

  return [
    r00, r01, r02, 0,
    r10, r11, r12, 0,
    r20, r21, r22, 0,
    itx, ity, itz, 1,
  ];
}

/** Transform a 3D point by a column-major 4x4 rigid matrix. */
export function transformPointMatrix4x4(m: readonly number[], p: Vec3): Vec3 {
  return {
    x: m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
    y: m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13],
    z: m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14],
  };
}

/** Transform a 3D direction vector by the rotation part of a column-major 4x4 matrix. */
export function transformDirectionMatrix4x4(m: readonly number[], d: Vec3): Vec3 {
  return {
    x: m[0] * d.x + m[4] * d.y + m[8] * d.z,
    y: m[1] * d.x + m[5] * d.y + m[9] * d.z,
    z: m[2] * d.x + m[6] * d.y + m[10] * d.z,
  };
}

/** Validate calibration intrinsics and extrinsic rigid transform. */
export function isValidCameraCalibration(cal: CameraCalibration | null | undefined): cal is CameraCalibration {
  if (!cal) return false;
  return (
    isFiniteNumber(cal.fx) && cal.fx > 0 &&
    isFiniteNumber(cal.fy) && cal.fy > 0 &&
    isFiniteNumber(cal.cx) &&
    isFiniteNumber(cal.cy) &&
    isFiniteNumber(cal.width) && cal.width > 0 &&
    isFiniteNumber(cal.height) && cal.height > 0 &&
    isValidRigidMatrix4x4(cal.extrinsicBaseToCam)
  );
}

function isValidRobotPose(pose: RobotPose3D | null | undefined): pose is RobotPose3D {
  if (!pose) return false;
  return (
    isFiniteNumber(pose.x) &&
    isFiniteNumber(pose.y) &&
    isFiniteNumber(pose.z) &&
    isFiniteNumber(pose.yaw) &&
    (pose.roll === undefined || isFiniteNumber(pose.roll)) &&
    (pose.pitch === undefined || isFiniteNumber(pose.pitch))
  );
}

/**
 * Compute camera-image to container-viewport affine scaling/offset transform
 * matching CSS `object-fit: cover | contain | fill` / RN `resizeMode`.
 */
export function computeViewportTransform(
  calibration: Pick<CameraCalibration, 'width' | 'height'>,
  viewport: ViewportRect,
): ViewportTransform | null {
  if (
    !isFiniteNumber(calibration.width) || calibration.width <= 0 ||
    !isFiniteNumber(calibration.height) || calibration.height <= 0 ||
    !isFiniteNumber(viewport.width) || viewport.width <= 0 ||
    !isFiniteNumber(viewport.height) || viewport.height <= 0
  ) {
    return null;
  }
  const fitMode: ViewportFitMode = viewport.fitMode ?? 'cover';
  const sxRaw = viewport.width / calibration.width;
  const syRaw = viewport.height / calibration.height;
  let scaleX: number;
  let scaleY: number;
  if (fitMode === 'contain') {
    const s = Math.min(sxRaw, syRaw);
    scaleX = s;
    scaleY = s;
  } else if (fitMode === 'fill') {
    scaleX = sxRaw;
    scaleY = syRaw;
  } else {
    const s = Math.max(sxRaw, syRaw);
    scaleX = s;
    scaleY = s;
  }
  return {
    scaleX,
    scaleY,
    offsetX: (viewport.width - calibration.width * scaleX) * 0.5,
    offsetY: (viewport.height - calibration.height * scaleY) * 0.5,
  };
}

export function imagePixelToScreen(u: number, v: number, xform: ViewportTransform): ScreenPoint {
  return {
    x: u * xform.scaleX + xform.offsetX,
    y: v * xform.scaleY + xform.offsetY,
  };
}

export function screenToImagePixel(screenX: number, screenY: number, xform: ViewportTransform): ScreenPoint {
  return {
    x: (screenX - xform.offsetX) / xform.scaleX,
    y: (screenY - xform.offsetY) / xform.scaleY,
  };
}

/**
 * First-order low-pass filter on roll/pitch attitude (tau = 0.08s default)
 * to damp quadruped walking-gait pitch/roll jitter in AR overlays.
 */
export function smoothRobotAttitude(
  previous: SmoothedAttitude | null | undefined,
  measured: SmoothedAttitude,
  dtSeconds: number,
  tauSeconds: number = DEFAULT_ATTITUDE_TAU_S,
): SmoothedAttitude {
  if (!previous || !isFiniteNumber(dtSeconds) || dtSeconds <= 0 || !isFiniteNumber(tauSeconds) || tauSeconds <= 0) {
    return {
      roll: isFiniteNumber(measured.roll) ? measured.roll : 0,
      pitch: isFiniteNumber(measured.pitch) ? measured.pitch : 0,
    };
  }
  const alpha = 1 - Math.exp(-dtSeconds / tauSeconds);
  return {
    roll: previous.roll + alpha * (measured.roll - previous.roll),
    pitch: previous.pitch + alpha * (measured.pitch - previous.pitch),
  };
}

/**
 * Advance the AR ground flow arrow phase (meters) synchronized with actual robot speed.
 * Uses a gentle 0.3 m/s idle breathing speed when stationary so direction remains readable.
 */
export function advanceArFlowPhase(
  previousPhaseM: number,
  linearVelocityMps: number,
  dtSeconds: number,
  arrowSpacingM: number = 0.9,
): number {
  const safePhase = isFiniteNumber(previousPhaseM) ? previousPhaseM : 0;
  if (!isFiniteNumber(dtSeconds) || dtSeconds <= 0 || !isFiniteNumber(arrowSpacingM) || arrowSpacingM <= 0) {
    return safePhase;
  }
  const speed = isFiniteNumber(linearVelocityMps) ? Math.max(DEFAULT_IDLE_FLOW_SPEED_MPS, Math.abs(linearVelocityMps)) : DEFAULT_IDLE_FLOW_SPEED_MPS;
  const next = (safePhase + speed * dtSeconds) % arrowSpacingM;
  return next < 0 ? next + arrowSpacingM : next;
}

/**
 * Compute camera-in-map transform T_map_cam = T_map_base * T_base_cam
 * and its exact inverse T_cam_map = inv(T_map_cam).
 */
export function buildMapCameraTransforms(
  robotPose: RobotPose3D,
  calibration: CameraCalibration,
): Readonly<{ mapFromCam: Matrix4x4; camFromMap: Matrix4x4 }> | null {
  if (!isValidRobotPose(robotPose) || !isValidCameraCalibration(calibration)) return null;
  const mapFromBase = composeRigidMatrix4x4(robotPose);
  const mapFromCam = multiplyMatrix4x4(mapFromBase, calibration.extrinsicBaseToCam);
  const camFromMap = invertRigidMatrix4x4(mapFromCam);
  return { mapFromCam, camFromMap };
}

/**
 * Compute the screen-space Y coordinate of the true horizontal horizon at image center X.
 */
export function computeHorizonScreenY(
  robotPose: RobotPose3D,
  calibration: CameraCalibration,
  viewport: ViewportRect,
): number | null {
  const transforms = buildMapCameraTransforms(robotPose, calibration);
  const xform = computeViewportTransform(calibration, viewport);
  if (!transforms || !xform) return null;
  // Horizontal forward ray in map frame satisfies d_map.z = 0 at image x = cx (x_n = 0):
  // d_map.z = R_map_cam[2,1] * y_n + R_map_cam[2,2] * 1 = 0 => y_n = -r22 / r21
  const r21 = transforms.mapFromCam[6]; // row 2, col 1
  const r22 = transforms.mapFromCam[10]; // row 2, col 2
  if (Math.abs(r21) < EPSILON) return null;
  const yn = -r22 / r21;
  const v = calibration.fy * yn + calibration.cy;
  return v * xform.scaleY + xform.offsetY;
}

function projectCameraPointInternal(
  camPt: Vec3,
  calibration: CameraCalibration,
  xform: ViewportTransform,
  viewport: ViewportRect,
  nearClipZ: number,
): PointProjectionResult {
  const depthM = camPt.z;
  if (!Number.isFinite(depthM) || depthM < nearClipZ) {
    return {
      visible: false,
      clippedBehindCamera: true,
      inViewport: false,
      screenX: Number.NaN,
      screenY: Number.NaN,
      imageU: Number.NaN,
      imageV: Number.NaN,
      cameraPoint: camPt,
      depthM,
    };
  }
  const imageU = calibration.fx * (camPt.x / depthM) + calibration.cx;
  const imageV = calibration.fy * (camPt.y / depthM) + calibration.cy;
  const screen = imagePixelToScreen(imageU, imageV, xform);
  const inViewport =
    screen.x >= 0 &&
    screen.x <= viewport.width &&
    screen.y >= 0 &&
    screen.y <= viewport.height;
  return {
    visible: true,
    clippedBehindCamera: false,
    inViewport,
    screenX: screen.x,
    screenY: screen.y,
    imageU,
    imageV,
    cameraPoint: camPt,
    depthM,
  };
}

/**
 * Project a single 3D point in `map` coordinates into 2D viewport screen coordinates.
 */
export function projectMapPointToScreen(
  pointMap: Vec3,
  robotPose: RobotPose3D,
  calibration: CameraCalibration,
  viewport: ViewportRect,
  nearClipZ: number = DEFAULT_NEAR_CLIP_Z_M,
): PointProjectionResult {
  const invalid: PointProjectionResult = {
    visible: false,
    clippedBehindCamera: false,
    inViewport: false,
    screenX: Number.NaN,
    screenY: Number.NaN,
    imageU: Number.NaN,
    imageV: Number.NaN,
    cameraPoint: { x: Number.NaN, y: Number.NaN, z: Number.NaN },
    depthM: Number.NaN,
  };
  if (
    !pointMap ||
    !isFiniteNumber(pointMap.x) ||
    !isFiniteNumber(pointMap.y) ||
    !isFiniteNumber(pointMap.z)
  ) {
    return invalid;
  }
  const transforms = buildMapCameraTransforms(robotPose, calibration);
  const xform = computeViewportTransform(calibration, viewport);
  if (!transforms || !xform) return invalid;
  const safeNear = isFiniteNumber(nearClipZ) && nearClipZ > 0 ? nearClipZ : DEFAULT_NEAR_CLIP_Z_M;
  const camPt = transformPointMatrix4x4(transforms.camFromMap, pointMap);
  return projectCameraPointInternal(camPt, calibration, xform, viewport, safeNear);
}

/**
 * Unproject a screen-space long-press pixel onto the ground plane in `map` coordinates.
 * Rejects sky / above-horizon rays, behind-camera rays, targets closer than `minDistanceM`,
 * distant targets beyond `maxDistanceM` (default 12 m), and walls detected via optional depth sample.
 */
export function unprojectScreenToGround(
  screenX: number,
  screenY: number,
  robotPose: RobotPose3D,
  calibration: CameraCalibration,
  viewport: ViewportRect,
  options: UnprojectGroundOptions = {},
): TapToGoCandidate {
  const makeRejected = (
    reason: TapToGoUnreachableReason,
    source: 'depth_map' | 'ground_plane' = 'ground_plane',
    mapPoint: Vec3 = { x: Number.NaN, y: Number.NaN, z: Number.NaN },
    distanceM: number = Number.NaN,
  ): TapToGoCandidate => ({
    screenX,
    screenY,
    mapX: mapPoint.x,
    mapY: mapPoint.y,
    mapZ: mapPoint.z,
    distanceM,
    source,
    reachable: false,
    reason,
  });

  if (!isFiniteNumber(screenX) || !isFiniteNumber(screenY)) {
    return makeRejected('invalid_input');
  }
  const transforms = buildMapCameraTransforms(robotPose, calibration);
  const xform = computeViewportTransform(calibration, viewport);
  if (!transforms || !xform) {
    return makeRejected('invalid_input');
  }
  if (screenX < 0 || screenX > viewport.width || screenY < 0 || screenY > viewport.height) {
    return makeRejected('out_of_bounds');
  }

  const supportHeightM = isFiniteNumber(calibration.supportHeightM)
    ? calibration.supportHeightM
    : DEFAULT_SUPPORT_HEIGHT_M;
  const groundZ = isFiniteNumber(options.groundZ) ? options.groundZ : robotPose.z - supportHeightM;
  const minDistanceM = isFiniteNumber(options.minDistanceM) && options.minDistanceM >= 0
    ? options.minDistanceM
    : DEFAULT_MIN_REACHABLE_DISTANCE_M;
  const maxDistanceM = isFiniteNumber(options.maxDistanceM) && options.maxDistanceM > 0
    ? options.maxDistanceM
    : DEFAULT_MAX_REACHABLE_DISTANCE_M;
  const minDownwardSlope = isFiniteNumber(options.minDownwardSlope) && options.minDownwardSlope >= 0
    ? options.minDownwardSlope
    : DEFAULT_MIN_DOWNWARD_SLOPE;
  const maxObstacleHeightM = isFiniteNumber(options.maxObstacleHeightM) && options.maxObstacleHeightM > 0
    ? options.maxObstacleHeightM
    : DEFAULT_MAX_OBSTACLE_HEIGHT_M;

  // Invert viewport mapping to raw camera pixel coordinates.
  const img = screenToImagePixel(screenX, screenY, xform);
  const xn = (img.x - calibration.cx) / calibration.fx;
  const yn = (img.y - calibration.cy) / calibration.fy;
  const rayNorm = Math.hypot(xn, yn, 1);
  const dirCam: Vec3 = { x: xn / rayNorm, y: yn / rayNorm, z: 1 / rayNorm };

  // Priority path: aligned depth sample (meters along optical +Z).
  if (options.depthSampleZ_M !== undefined && options.depthSampleZ_M !== null) {
    const depthZ = options.depthSampleZ_M;
    if (!isFiniteNumber(depthZ) || depthZ <= 0) {
      return makeRejected('invalid_input', 'depth_map');
    }
    const camHit: Vec3 = { x: xn * depthZ, y: yn * depthZ, z: depthZ };
    const mapHit = transformPointMatrix4x4(transforms.mapFromCam, camHit);
    const distanceM = Math.hypot(mapHit.x - robotPose.x, mapHit.y - robotPose.y);
    const heightAboveGround = Math.abs(mapHit.z - groundZ);
    if (heightAboveGround > maxObstacleHeightM) {
      return makeRejected('wall_or_obstacle', 'depth_map', mapHit, distanceM);
    }
    if (distanceM > maxDistanceM) {
      return makeRejected('too_far', 'depth_map', mapHit, distanceM);
    }
    if (distanceM < minDistanceM) {
      return makeRejected('too_close', 'depth_map', mapHit, distanceM);
    }
    return {
      screenX,
      screenY,
      mapX: mapHit.x,
      mapY: mapHit.y,
      mapZ: mapHit.z,
      distanceM,
      source: 'depth_map',
      reachable: true,
      reason: null,
    };
  }

  // Ground-plane ray intersection in `map` frame (auto-compensates robot roll/pitch).
  const originMap: Vec3 = {
    x: transforms.mapFromCam[12],
    y: transforms.mapFromCam[13],
    z: transforms.mapFromCam[14],
  };
  const dirMap = transformDirectionMatrix4x4(transforms.mapFromCam, dirCam);

  // Reject sky or near-horizon grazing rays.
  if (dirMap.z >= -minDownwardSlope) {
    return makeRejected('above_horizon', 'ground_plane');
  }

  const t = (groundZ - originMap.z) / dirMap.z;
  if (!Number.isFinite(t) || t <= 0) {
    return makeRejected('behind_camera', 'ground_plane');
  }

  const mapHit: Vec3 = {
    x: originMap.x + t * dirMap.x,
    y: originMap.y + t * dirMap.y,
    z: groundZ,
  };
  const distanceM = Math.hypot(mapHit.x - robotPose.x, mapHit.y - robotPose.y);

  if (distanceM > maxDistanceM) {
    return makeRejected('too_far', 'ground_plane', mapHit, distanceM);
  }
  if (distanceM < minDistanceM) {
    return makeRejected('too_close', 'ground_plane', mapHit, distanceM);
  }

  return {
    screenX,
    screenY,
    mapX: mapHit.x,
    mapY: mapHit.y,
    mapZ: mapHit.z,
    distanceM,
    source: 'ground_plane',
    reachable: true,
    reason: null,
  };
}

/** Clip a 3D line segment in camera space against the half-space z >= nearClipZ. */
function clipSegmentNearZ(a: Vec3, b: Vec3, nearClipZ: number): readonly [Vec3, Vec3] | null {
  const aIn = a.z >= nearClipZ;
  const bIn = b.z >= nearClipZ;
  if (!aIn && !bIn) return null;
  if (aIn && bIn) return [a, b];
  const dz = b.z - a.z;
  if (Math.abs(dz) < EPSILON) return null;
  const t = clamp((nearClipZ - a.z) / dz, 0, 1);
  const hit: Vec3 = {
    x: a.x + t * (b.x - a.x),
    y: a.y + t * (b.y - a.y),
    z: nearClipZ,
  };
  return aIn ? [a, hit] : [hit, b];
}

/** Sutherland-Hodgman clip of a 3D convex polygon in camera space against z >= nearClipZ. */
function clipPolygonNearZ(vertices: readonly Vec3[], nearClipZ: number): readonly Vec3[] {
  if (vertices.length === 0) return [];
  const output: Vec3[] = [];
  for (let i = 0; i < vertices.length; i += 1) {
    const curr = vertices[i];
    const prev = vertices[(i + vertices.length - 1) % vertices.length];
    const currIn = curr.z >= nearClipZ;
    const prevIn = prev.z >= nearClipZ;
    if (currIn) {
      if (!prevIn) {
        const dz = curr.z - prev.z;
        const t = Math.abs(dz) > EPSILON ? clamp((nearClipZ - prev.z) / dz, 0, 1) : 0;
        output.push({
          x: prev.x + t * (curr.x - prev.x),
          y: prev.y + t * (curr.y - prev.y),
          z: nearClipZ,
        });
      }
      output.push(curr);
    } else if (prevIn) {
      const dz = curr.z - prev.z;
      const t = Math.abs(dz) > EPSILON ? clamp((nearClipZ - prev.z) / dz, 0, 1) : 0;
      output.push({
        x: prev.x + t * (curr.x - prev.x),
        y: prev.y + t * (curr.y - prev.y),
        z: nearClipZ,
      });
    }
  }
  return output;
}

type ResampledVertex = Readonly<{
  x: number;
  y: number;
  z: number;
  arcM: number;
}>;

/**
 * Clean, ground-align, truncate to `maxPathLengthM`, and subdivide a `map` path polyline
 * so perspective ribbon width, opacity decay, and near-plane clipping stay smooth.
 */
function prepareGroundPath(
  pathPoints: readonly Vec3[],
  groundZ: number,
  groundSnapMode: GroundSnapMode,
  maxStepM: number,
  maxPathLengthM: number,
): readonly ResampledVertex[] {
  const cleaned: Vec3[] = [];
  for (const pt of pathPoints) {
    if (!pt || !isFiniteNumber(pt.x) || !isFiniteNumber(pt.y)) continue;
    const rawZ = isFiniteNumber(pt.z) ? pt.z : groundZ;
    let z = groundZ;
    if (groundSnapMode === 'preserve_z') {
      z = rawZ;
    } else if (groundSnapMode === 'clamp_to_ground') {
      z = clamp(rawZ, groundZ - 0.15, groundZ + 0.15);
    }
    const prev = cleaned[cleaned.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y, z - prev.z) < 0.02) continue;
    cleaned.push({ x: pt.x, y: pt.y, z });
  }
  if (cleaned.length < 2) return [];

  const result: ResampledVertex[] = [{ x: cleaned[0].x, y: cleaned[0].y, z: cleaned[0].z, arcM: 0 }];
  let cumulativeArc = 0;
  const safeStep = Math.max(0.1, maxStepM);

  for (let i = 1; i < cleaned.length; i += 1) {
    const a = cleaned[i - 1];
    const b = cleaned[i];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (segLen < 1e-4) continue;

    const remainingBudget = maxPathLengthM - cumulativeArc;
    if (remainingBudget <= 1e-4) break;

    const clippedLen = Math.min(segLen, remainingBudget);
    const ratio = clippedLen / segLen;
    const endX = a.x + (b.x - a.x) * ratio;
    const endY = a.y + (b.y - a.y) * ratio;
    const endZ = a.z + (b.z - a.z) * ratio;

    const steps = Math.max(1, Math.ceil(clippedLen / safeStep));
    for (let s = 1; s <= steps; s += 1) {
      const f = s / steps;
      result.push({
        x: a.x + (endX - a.x) * f,
        y: a.y + (endY - a.y) * f,
        z: a.z + (endZ - a.z) * f,
        arcM: cumulativeArc + clippedLen * f,
      });
    }
    cumulativeArc += clippedLen;
    if (clippedLen < segLen) break;
  }

  return result;
}

function projectRawCamPoint(
  camPt: Vec3,
  calibration: CameraCalibration,
  xform: ViewportTransform,
): ScreenPoint {
  const u = calibration.fx * (camPt.x / camPt.z) + calibration.cx;
  const v = calibration.fy * (camPt.y / camPt.z) + calibration.cy;
  return imagePixelToScreen(u, v, xform);
}

function isAnyPointInsideMargin(
  points: readonly ScreenPoint[],
  viewport: ViewportRect,
  marginPx: number,
): boolean {
  for (const p of points) {
    if (
      p.x >= -marginPx &&
      p.x <= viewport.width + marginPx &&
      p.y >= -marginPx &&
      p.y <= viewport.height + marginPx
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Project a 3D navigation path in `map` coordinates into a perspective AR ground ribbon,
 * clipped screen polygon, flowing directional arrows, and goal beacon.
 */
export function projectPathToArOverlay(
  pathPoints: readonly Vec3[],
  robotPose: RobotPose3D,
  calibration: CameraCalibration,
  viewport: ViewportRect,
  options: ArPathProjectionOptions = {},
): ArPathProjectionResult {
  const empty: ArPathProjectionResult = {
    segments: [],
    leftEdge: [],
    rightEdge: [],
    ribbonPolygon: [],
    centerline: [],
    arrows: [],
    goalMarker: null,
    horizonY: null,
    visiblePointCount: 0,
    clippedBehindCameraCount: 0,
    totalPathLengthM: 0,
  };

  if (!Array.isArray(pathPoints) || pathPoints.length < 2) return empty;
  const transforms = buildMapCameraTransforms(robotPose, calibration);
  const xform = computeViewportTransform(calibration, viewport);
  if (!transforms || !xform) return empty;

  const supportHeightM = isFiniteNumber(calibration.supportHeightM)
    ? calibration.supportHeightM
    : DEFAULT_SUPPORT_HEIGHT_M;
  const groundZ = isFiniteNumber(options.groundZ) ? options.groundZ : robotPose.z - supportHeightM;
  const groundSnapMode: GroundSnapMode = options.groundSnapMode ?? 'robot_floor';
  const halfWidthM = isFiniteNumber(options.halfWidthM) && options.halfWidthM > 0
    ? options.halfWidthM
    : DEFAULT_RIBBON_HALF_WIDTH_M;
  const nearClipZ = isFiniteNumber(options.nearClipZ) && options.nearClipZ > 0.05
    ? options.nearClipZ
    : DEFAULT_NEAR_CLIP_Z_M;
  const maxPathLengthM = isFiniteNumber(options.maxPathLengthM) && options.maxPathLengthM > 0
    ? options.maxPathLengthM
    : DEFAULT_MAX_REACHABLE_DISTANCE_M;
  const resampleStepM = isFiniteNumber(options.resampleStepM) && options.resampleStepM > 0
    ? options.resampleStepM
    : 0.45;
  const arrowSpacingM = isFiniteNumber(options.arrowSpacingM) && options.arrowSpacingM > 0.1
    ? options.arrowSpacingM
    : 0.9;
  const flowPhaseM = isFiniteNumber(options.flowPhaseM) ? options.flowPhaseM : 0;
  const cullMarginPx = isFiniteNumber(options.cullMarginPx) && options.cullMarginPx >= 0
    ? options.cullMarginPx
    : 80;

  const horizonY = computeHorizonScreenY(robotPose, calibration, viewport);
  const verts = prepareGroundPath(pathPoints, groundZ, groundSnapMode, resampleStepM, maxPathLengthM);
  if (verts.length < 2) {
    return { ...empty, horizonY };
  }

  const totalPathLengthM = verts[verts.length - 1].arcM;

  // Build smoothed left/right ribbon edges and turn sharpness in `map` frame, then convert to camera space.
  const leftCam: Vec3[] = new Array(verts.length);
  const rightCam: Vec3[] = new Array(verts.length);
  const centerCam: Vec3[] = new Array(verts.length);
  const turnSharpnessPerVertex: number[] = new Array(verts.length).fill(0);

  let clippedBehindCameraCount = 0;
  let visiblePointCount = 0;

  for (let i = 0; i < verts.length; i += 1) {
    const curr = verts[i];
    let tInX = 0; let tInY = 0; let hasIn = false;
    let tOutX = 0; let tOutY = 0; let hasOut = false;

    if (i > 0) {
      const dx = curr.x - verts[i - 1].x;
      const dy = curr.y - verts[i - 1].y;
      const len = Math.hypot(dx, dy);
      if (len > EPSILON) {
        tInX = dx / len;
        tInY = dy / len;
        hasIn = true;
      }
    }
    if (i < verts.length - 1) {
      const dx = verts[i + 1].x - curr.x;
      const dy = verts[i + 1].y - curr.y;
      const len = Math.hypot(dx, dy);
      if (len > EPSILON) {
        tOutX = dx / len;
        tOutY = dy / len;
        hasOut = true;
      }
    }

    let tx = 1;
    let ty = 0;
    let miterScale = 1;
    if (hasIn && hasOut) {
      const bx = tInX + tOutX;
      const by = tInY + tOutY;
      const bLen = Math.hypot(bx, by);
      const dot = clamp(tInX * tOutX + tInY * tOutY, -1, 1);
      turnSharpnessPerVertex[i] = clamp((1 - dot) * 0.5, 0, 1);
      if (bLen > 1e-4) {
        tx = bx / bLen;
        ty = by / bLen;
        const cosHalf = clamp(tInX * tx + tInY * ty, 0.55, 1);
        miterScale = clamp(1 / cosHalf, 1, 1.55);
      } else {
        tx = tOutX;
        ty = tOutY;
      }
    } else if (hasOut) {
      tx = tOutX;
      ty = tOutY;
    } else if (hasIn) {
      tx = tInX;
      ty = tInY;
    }

    // Left normal in right-handed Z-up `map` frame: (-ty, tx)
    const nx = -ty * halfWidthM * miterScale;
    const ny = tx * halfWidthM * miterScale;

    const cCam = transformPointMatrix4x4(transforms.camFromMap, curr);
    centerCam[i] = cCam;
    leftCam[i] = transformPointMatrix4x4(transforms.camFromMap, { x: curr.x + nx, y: curr.y + ny, z: curr.z });
    rightCam[i] = transformPointMatrix4x4(transforms.camFromMap, { x: curr.x - nx, y: curr.y - ny, z: curr.z });

    if (cCam.z < nearClipZ) {
      clippedBehindCameraCount += 1;
    } else {
      visiblePointCount += 1;
    }
  }

  // Project clipped ribbon segments & screen edges.
  const segments: ArRibbonSegment[] = [];
  const leftEdge: ScreenPoint[] = [];
  const rightEdge: ScreenPoint[] = [];
  const centerline: ScreenPoint[] = [];

  for (let i = 0; i < verts.length - 1; i += 1) {
    const clippedQuad = clipPolygonNearZ(
      [leftCam[i], rightCam[i], rightCam[i + 1], leftCam[i + 1]],
      nearClipZ,
    );
    if (clippedQuad.length < 3) continue;

    const clippedLeft = clipSegmentNearZ(leftCam[i], leftCam[i + 1], nearClipZ);
    const clippedRight = clipSegmentNearZ(rightCam[i], rightCam[i + 1], nearClipZ);
    const clippedCenter = clipSegmentNearZ(centerCam[i], centerCam[i + 1], nearClipZ);
    if (!clippedLeft || !clippedRight || !clippedCenter) continue;

    const polygon = clippedQuad.map(pt => projectRawCamPoint(pt, calibration, xform));
    if (!isAnyPointInsideMargin(polygon, viewport, cullMarginPx)) continue;

    const nearLeft = projectRawCamPoint(clippedLeft[0], calibration, xform);
    const farLeft = projectRawCamPoint(clippedLeft[1], calibration, xform);
    const nearRight = projectRawCamPoint(clippedRight[0], calibration, xform);
    const farRight = projectRawCamPoint(clippedRight[1], calibration, xform);
    const centerNear = projectRawCamPoint(clippedCenter[0], calibration, xform);
    const centerFar = projectRawCamPoint(clippedCenter[1], calibration, xform);

    const widthNearPx = Math.hypot(nearRight.x - nearLeft.x, nearRight.y - nearLeft.y);
    const widthFarPx = Math.hypot(farRight.x - farLeft.x, farRight.y - farLeft.y);
    const depthM = (clippedCenter[0].z + clippedCenter[1].z) * 0.5;
    const distanceAlongPathM = (verts[i].arcM + verts[i + 1].arcM) * 0.5;
    const turnSharpness = Math.max(turnSharpnessPerVertex[i], turnSharpnessPerVertex[i + 1]);

    // Smooth near/far fade with slight glow boost ahead of sharp turns.
    const farFade = clamp(1 - (distanceAlongPathM / Math.max(maxPathLengthM, 1)) * 0.62, 0.25, 1);
    const nearFade = clamp((depthM - nearClipZ) / 0.45, 0.35, 1);
    const opacity = clamp(farFade * nearFade + turnSharpness * 0.16, 0.2, 1);

    if (leftEdge.length === 0) {
      leftEdge.push(nearLeft);
      rightEdge.push(nearRight);
      centerline.push(centerNear);
    }
    leftEdge.push(farLeft);
    rightEdge.push(farRight);
    centerline.push(centerFar);

    segments.push({
      index: segments.length,
      polygon,
      nearLeft,
      nearRight,
      farLeft,
      farRight,
      centerNear,
      centerFar,
      widthNearPx,
      widthFarPx,
      depthM,
      distanceAlongPathM,
      turnSharpness,
      opacity,
    });
  }

  const ribbonPolygon: ScreenPoint[] = leftEdge.length >= 2
    ? [...leftEdge, ...[...rightEdge].reverse()]
    : [];

  // Sample flowing directional arrows at uniform arc intervals shifted by flowPhaseM.
  const arrows: ArFlowArrow[] = [];
  const wrappedPhase = ((flowPhaseM % arrowSpacingM) + arrowSpacingM) % arrowSpacingM;
  const startArc = Math.max(0.25, wrappedPhase);
  let vertCursor = 0;

  for (let arc = startArc; arc < totalPathLengthM - 0.15; arc += arrowSpacingM) {
    while (vertCursor < verts.length - 2 && verts[vertCursor + 1].arcM < arc) {
      vertCursor += 1;
    }
    const v0 = verts[vertCursor];
    const v1 = verts[vertCursor + 1];
    const span = Math.max(EPSILON, v1.arcM - v0.arcM);
    const f = clamp((arc - v0.arcM) / span, 0, 1);

    const posMap: Vec3 = {
      x: v0.x + (v1.x - v0.x) * f,
      y: v0.y + (v1.y - v0.y) * f,
      z: v0.z + (v1.z - v0.z) * f,
    };
    const segDx = v1.x - v0.x;
    const segDy = v1.y - v0.y;
    const segDz = v1.z - v0.z;
    const segLen = Math.hypot(segDx, segDy, segDz);
    if (segLen < EPSILON) continue;

    const aheadStep = 0.2;
    const aheadMap: Vec3 = {
      x: posMap.x + (segDx / segLen) * aheadStep,
      y: posMap.y + (segDy / segLen) * aheadStep,
      z: posMap.z + (segDz / segLen) * aheadStep,
    };

    const pCam = transformPointMatrix4x4(transforms.camFromMap, posMap);
    const aCam = transformPointMatrix4x4(transforms.camFromMap, aheadMap);
    if (pCam.z < nearClipZ || aCam.z < nearClipZ) continue;

    const pScr = projectRawCamPoint(pCam, calibration, xform);
    const aScr = projectRawCamPoint(aCam, calibration, xform);
    if (!isAnyPointInsideMargin([pScr], viewport, cullMarginPx * 0.5)) continue;

    const angleRad = Math.atan2(aScr.y - pScr.y, aScr.x - pScr.x);
    const rawScalePx = (calibration.fx * halfWidthM * 0.92 / pCam.z) * xform.scaleX;
    const scalePx = clamp(rawScalePx, 8, 44);
    const opacity = clamp((1 - (arc / Math.max(maxPathLengthM, 1)) * 0.65) * clamp((pCam.z - nearClipZ) / 0.5, 0.3, 1), 0.22, 0.96);

    arrows.push({
      index: arrows.length,
      screenX: pScr.x,
      screenY: pScr.y,
      angleRad,
      scalePx,
      depthM: pCam.z,
      distanceAlongPathM: arc,
      opacity,
    });
  }

  // Project goal beacon at the final path point.
  let goalMarker: ArGoalProjection | null = null;
  const lastVert = verts[verts.length - 1];
  const lastCam = centerCam[verts.length - 1];
  if (lastCam && lastCam.z >= nearClipZ) {
    const goalScr = projectRawCamPoint(lastCam, calibration, xform);
    const inViewport =
      goalScr.x >= 0 &&
      goalScr.x <= viewport.width &&
      goalScr.y >= 0 &&
      goalScr.y <= viewport.height;
    if (isAnyPointInsideMargin([goalScr], viewport, cullMarginPx)) {
      const radiusPx = clamp((calibration.fx * halfWidthM * 0.85 / lastCam.z) * xform.scaleX, 10, 42);
      goalMarker = {
        screenX: goalScr.x,
        screenY: goalScr.y,
        radiusPx,
        depthM: lastCam.z,
        distanceM: Math.hypot(lastVert.x - robotPose.x, lastVert.y - robotPose.y),
        inViewport,
      };
    }
  }

  return {
    segments,
    leftEdge,
    rightEdge,
    ribbonPolygon,
    centerline,
    arrows,
    goalMarker,
    horizonY,
    visiblePointCount,
    clippedBehindCameraCount,
    totalPathLengthM,
  };
}
