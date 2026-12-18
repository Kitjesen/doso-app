/**
 * P2-04 Indoor-Outdoor Hybrid Coordinate & Cross-Boundary Transition Engine.
 *
 * Pure TypeScript module (zero runtime dependencies, Node `--experimental-strip-types`
 * and strict TypeScript compatible) providing:
 * 1. Exact WGS84 ellipsoid <-> ECEF <-> local ENU coordinate transforms (< 1 mm roundtrip),
 *    plus local ellipsoid curvature radii / tangent approximation and WGS84 <-> GCJ-02 alignment.
 * 2. Doorway rigid 2D anchor calibration (`RigidAnchor2D`, SE(2) planar translation + yaw)
 *    solved analytically via weighted 2D Kabsch / Procrustes from >= 2 control point pairs.
 * 3. Hysteresis-protected Indoor / Transition / Outdoor state arbiter fusing point-cloud
 *    degeneracy, overhead occlusion rate, and RTK accuracy with asymmetric dwell timers,
 *    post-switch cooldown, and cosine GNSS-weight blending to eliminate doorway chatter.
 * 4. Cross-boundary multi-waypoint route automatic segmentation & dual-theme colorizer
 *    with exact polygon boundary intersection splitting and doorway transition feathering.
 */

// ---------------------------------------------------------------------------
// 1. WGS84 Ellipsoid Constants & Coordinate Types
// ---------------------------------------------------------------------------

export const WGS84_SEMI_MAJOR_AXIS_M = 6_378_137.0;
export const WGS84_FLATTENING = 1 / 298.257223563;
export const WGS84_SEMI_MINOR_AXIS_M = WGS84_SEMI_MAJOR_AXIS_M * (1 - WGS84_FLATTENING);
export const WGS84_FIRST_ECCENTRICITY_SQ =
  2 * WGS84_FLATTENING - WGS84_FLATTENING * WGS84_FLATTENING;
export const WGS84_SECOND_ECCENTRICITY_SQ =
  WGS84_FIRST_ECCENTRICITY_SQ / (1 - WGS84_FIRST_ECCENTRICITY_SQ);

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const TWO_PI = Math.PI * 2;

export type Wgs84Coord = Readonly<{
  /** Geodetic latitude in degrees, [-90, 90]. */
  lat: number;
  /** Geodetic longitude in degrees, [-180, 180]. */
  lon: number;
  /** Ellipsoidal height above WGS84 in meters. */
  alt: number;
}>;

export type EcefCoord = Readonly<{
  x: number;
  y: number;
  z: number;
}>;

export type EnuCoord = Readonly<{
  east: number;
  north: number;
  up: number;
}>;

export type MapPoint2D = Readonly<{
  x: number;
  y: number;
}>;

export type MapPoint3D = Readonly<{
  x: number;
  y: number;
  z: number;
}>;

export type Wgs84CurvatureRadii = Readonly<{
  /** Prime vertical radius of curvature R_N(phi) in meters. */
  primeVerticalRadiusM: number;
  /** Meridional radius of curvature R_M(phi) in meters. */
  meridionalRadiusM: number;
  /** Local meters per degree of latitude at this latitude. */
  metersPerDegLat: number;
  /** Local meters per degree of longitude at this latitude. */
  metersPerDegLon: number;
}>;

function assertFinite(value: number, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number`);
  }
}

function assertValidWgs84(coord: Wgs84Coord, label: string): void {
  assertFinite(coord.lat, `${label}.lat`);
  assertFinite(coord.lon, `${label}.lon`);
  assertFinite(coord.alt, `${label}.alt`);
  if (coord.lat < -90 || coord.lat > 90) {
    throw new RangeError(`${label}.lat must be within [-90, 90], got ${coord.lat}`);
  }
}

function assertValidEnu(enu: EnuCoord, label: string): void {
  assertFinite(enu.east, `${label}.east`);
  assertFinite(enu.north, `${label}.north`);
  assertFinite(enu.up, `${label}.up`);
}

function clamp(value: number, min: number, max: number): number {
  if (value <= min) return min;
  if (value >= max) return max;
  return value;
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/** Normalizes longitude in degrees into (-180, 180]. */
export function normalizeLongitudeDeg(lonDeg: number): number {
  assertFinite(lonDeg, 'lonDeg');
  let wrapped = ((lonDeg + 180) % 360 + 360) % 360 - 180;
  if (wrapped === -180 && lonDeg > 0) wrapped = 180;
  return wrapped;
}

/** Normalizes an angle in radians into (-PI, PI]. */
export function normalizeAngleRad(rad: number): number {
  assertFinite(rad, 'rad');
  let wrapped = ((rad + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI;
  if (wrapped <= -Math.PI) wrapped += TWO_PI;
  return wrapped;
}

/** Computes WGS84 principal curvature radii at the given geodetic latitude (degrees). */
export function computeWgs84CurvatureRadii(latDeg: number): Wgs84CurvatureRadii {
  assertFinite(latDeg, 'latDeg');
  if (latDeg < -90 || latDeg > 90) {
    throw new RangeError(`latDeg must be within [-90, 90], got ${latDeg}`);
  }
  const phi = latDeg * DEG_TO_RAD;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const denom = 1 - WGS84_FIRST_ECCENTRICITY_SQ * sinPhi * sinPhi;
  const sqrtDenom = Math.sqrt(denom);
  const primeVerticalRadiusM = WGS84_SEMI_MAJOR_AXIS_M / sqrtDenom;
  const meridionalRadiusM =
    (WGS84_SEMI_MAJOR_AXIS_M * (1 - WGS84_FIRST_ECCENTRICITY_SQ)) / (denom * sqrtDenom);
  return {
    primeVerticalRadiusM,
    meridionalRadiusM,
    metersPerDegLat: meridionalRadiusM * DEG_TO_RAD,
    metersPerDegLon: primeVerticalRadiusM * cosPhi * DEG_TO_RAD,
  };
}

/** Converts WGS84 geodetic coordinates to Earth-Centered Earth-Fixed (ECEF) meters. */
export function wgs84ToEcef(coord: Wgs84Coord): EcefCoord {
  assertValidWgs84(coord, 'coord');
  const phi = coord.lat * DEG_TO_RAD;
  const lam = coord.lon * DEG_TO_RAD;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const sinLam = Math.sin(lam);
  const cosLam = Math.cos(lam);
  const n = WGS84_SEMI_MAJOR_AXIS_M / Math.sqrt(1 - WGS84_FIRST_ECCENTRICITY_SQ * sinPhi * sinPhi);
  const nPlusH = n + coord.alt;
  return {
    x: nPlusH * cosPhi * cosLam,
    y: nPlusH * cosPhi * sinLam,
    z: (n * (1 - WGS84_FIRST_ECCENTRICITY_SQ) + coord.alt) * sinPhi,
  };
}

/**
 * Converts ECEF meters to WGS84 geodetic coordinates using Bowring's initial estimate
 * refined by fixed-point ellipsoid iteration and singularity-free altitude projection.
 * Achieves sub-micrometer roundtrip precision at all latitudes (including poles).
 */
export function ecefToWgs84(ecef: EcefCoord): Wgs84Coord {
  assertFinite(ecef.x, 'ecef.x');
  assertFinite(ecef.y, 'ecef.y');
  assertFinite(ecef.z, 'ecef.z');

  const p = Math.hypot(ecef.x, ecef.y);
  if (p < 1e-12) {
    const lat = ecef.z >= 0 ? 90 : -90;
    const alt = Math.abs(ecef.z) - WGS84_SEMI_MINOR_AXIS_M;
    return { lat, lon: 0, alt };
  }

  const lonRad = Math.atan2(ecef.y, ecef.x);
  const theta = Math.atan2(ecef.z * WGS84_SEMI_MAJOR_AXIS_M, p * WGS84_SEMI_MINOR_AXIS_M);
  const sinTheta = Math.sin(theta);
  const cosTheta = Math.cos(theta);

  let phi = Math.atan2(
    ecef.z + WGS84_SECOND_ECCENTRICITY_SQ * WGS84_SEMI_MINOR_AXIS_M * sinTheta * sinTheta * sinTheta,
    p - WGS84_FIRST_ECCENTRICITY_SQ * WGS84_SEMI_MAJOR_AXIS_M * cosTheta * cosTheta * cosTheta,
  );

  // 3 iterations converge well below IEEE-754 double machine precision (< 1e-15 rad).
  for (let i = 0; i < 3; i += 1) {
    const sinPhi = Math.sin(phi);
    const n = WGS84_SEMI_MAJOR_AXIS_M / Math.sqrt(1 - WGS84_FIRST_ECCENTRICITY_SQ * sinPhi * sinPhi);
    phi = Math.atan2(ecef.z + WGS84_FIRST_ECCENTRICITY_SQ * n * sinPhi, p);
  }

  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const oneMinusE2Sin2 = 1 - WGS84_FIRST_ECCENTRICITY_SQ * sinPhi * sinPhi;
  const n = WGS84_SEMI_MAJOR_AXIS_M / Math.sqrt(oneMinusE2Sin2);
  // Singularity-free ellipsoidal height formula valid across equator, mid-latitudes, and poles.
  const alt = p * cosPhi + ecef.z * sinPhi - n * oneMinusE2Sin2;

  return {
    lat: phi * RAD_TO_DEG,
    lon: normalizeLongitudeDeg(lonRad * RAD_TO_DEG),
    alt,
  };
}

/**
 * Exact WGS84 geodetic -> local tangent ENU (meters) via WGS84 ellipsoid ECEF rotation.
 * Roundtrip precision with `enuToWgs84` is < 1e-6 m (far tighter than the 1 mm requirement)
 * across campus to regional distances, high latitudes, and antimeridian crossings.
 */
export function wgs84ToEnu(coord: Wgs84Coord, origin: Wgs84Coord): EnuCoord {
  assertValidWgs84(coord, 'coord');
  assertValidWgs84(origin, 'origin');

  const p = wgs84ToEcef(coord);
  const p0 = wgs84ToEcef(origin);
  const dx = p.x - p0.x;
  const dy = p.y - p0.y;
  const dz = p.z - p0.z;

  const phi0 = origin.lat * DEG_TO_RAD;
  const lam0 = origin.lon * DEG_TO_RAD;
  const sinPhi = Math.sin(phi0);
  const cosPhi = Math.cos(phi0);
  const sinLam = Math.sin(lam0);
  const cosLam = Math.cos(lam0);

  return {
    east: -sinLam * dx + cosLam * dy,
    north: -sinPhi * cosLam * dx - sinPhi * sinLam * dy + cosPhi * dz,
    up: cosPhi * cosLam * dx + cosPhi * sinLam * dy + sinPhi * dz,
  };
}

/**
 * Exact inverse local ENU (meters) -> WGS84 geodetic coordinates relative to `origin`.
 */
export function enuToWgs84(enu: EnuCoord, origin: Wgs84Coord): Wgs84Coord {
  assertValidEnu(enu, 'enu');
  assertValidWgs84(origin, 'origin');

  const p0 = wgs84ToEcef(origin);
  const phi0 = origin.lat * DEG_TO_RAD;
  const lam0 = origin.lon * DEG_TO_RAD;
  const sinPhi = Math.sin(phi0);
  const cosPhi = Math.cos(phi0);
  const sinLam = Math.sin(lam0);
  const cosLam = Math.cos(lam0);

  const dx = -sinLam * enu.east - sinPhi * cosLam * enu.north + cosPhi * cosLam * enu.up;
  const dy = cosLam * enu.east - sinPhi * sinLam * enu.north + cosPhi * sinLam * enu.up;
  const dz = cosPhi * enu.north + sinPhi * enu.up;

  return ecefToWgs84({
    x: p0.x + dx,
    y: p0.y + dy,
    z: p0.z + dz,
  });
}

/**
 * First-order local WGS84 ellipsoid tangent-plane approximation:
 * E = dLon * R_N(phi0) * cos(phi0), N = dLat * R_M(phi0), U = dAlt.
 * Provided as a fast linear diagnostic / short-range utility alongside exact `wgs84ToEnu`.
 */
export function wgs84ToEnuTangentApprox(coord: Wgs84Coord, origin: Wgs84Coord): EnuCoord {
  assertValidWgs84(coord, 'coord');
  assertValidWgs84(origin, 'origin');
  const radii = computeWgs84CurvatureRadii(origin.lat);
  const dLatDeg = coord.lat - origin.lat;
  const dLonDeg = normalizeLongitudeDeg(coord.lon - origin.lon);
  return {
    east: dLonDeg * radii.metersPerDegLon,
    north: dLatDeg * radii.metersPerDegLat,
    up: coord.alt - origin.alt,
  };
}

/** Inverse of `wgs84ToEnuTangentApprox` on the local tangent plane. */
export function enuTangentApproxToWgs84(enu: EnuCoord, origin: Wgs84Coord): Wgs84Coord {
  assertValidEnu(enu, 'enu');
  assertValidWgs84(origin, 'origin');
  const radii = computeWgs84CurvatureRadii(origin.lat);
  const lat = clamp(origin.lat + enu.north / radii.metersPerDegLat, -90, 90);
  const lon =
    Math.abs(radii.metersPerDegLon) > 1e-9
      ? normalizeLongitudeDeg(origin.lon + enu.east / radii.metersPerDegLon)
      : normalizeLongitudeDeg(origin.lon);
  return {
    lat,
    lon,
    alt: origin.alt + enu.up,
  };
}

// --- Optional GCJ-02 alignment helper for domestic satellite / vector tile overlays ---

const GCJ_A = 6_378_245.0;
const GCJ_EE = 0.00669342162296594323;

function isOutsideChinaMainland(lat: number, lon: number): boolean {
  return lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function gcj02Delta(lat: number, lon: number): Readonly<{ dLat: number; dLon: number }> {
  const x = lon - 105.0;
  const y = lat - 35.0;
  let dLat =
    -100.0 +
    2.0 * x +
    3.0 * y +
    0.2 * y * y +
    0.1 * x * y +
    0.2 * Math.sqrt(Math.abs(x)) +
    ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0 +
    ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0 +
    ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320.0 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0;
  let dLon =
    300.0 +
    x +
    2.0 * y +
    0.1 * x * x +
    0.1 * x * y +
    0.1 * Math.sqrt(Math.abs(x)) +
    ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0 +
    ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0 +
    ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0;

  const radLat = lat * DEG_TO_RAD;
  const magic = 1 - GCJ_EE * Math.sin(radLat) * Math.sin(radLat);
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((GCJ_A * (1 - GCJ_EE)) / (magic * sqrtMagic)) * Math.PI);
  dLon = (dLon * 180.0) / ((GCJ_A / sqrtMagic) * Math.cos(radLat) * Math.PI);
  return { dLat, dLon };
}

/** Converts WGS84 to GCJ-02 for domestic satellite/vector tile overlay alignment. */
export function wgs84ToGcj02(coord: Wgs84Coord): Wgs84Coord {
  assertValidWgs84(coord, 'coord');
  if (isOutsideChinaMainland(coord.lat, coord.lon)) return { ...coord };
  const { dLat, dLon } = gcj02Delta(coord.lat, coord.lon);
  return {
    lat: coord.lat + dLat,
    lon: normalizeLongitudeDeg(coord.lon + dLon),
    alt: coord.alt,
  };
}

/** Iterative inverse GCJ-02 -> WGS84 (< 1 mm roundtrip accuracy inside China). */
export function gcj02ToWgs84(coord: Wgs84Coord): Wgs84Coord {
  assertValidWgs84(coord, 'coord');
  if (isOutsideChinaMainland(coord.lat, coord.lon)) return { ...coord };
  let lat = coord.lat;
  let lon = coord.lon;
  for (let i = 0; i < 8; i += 1) {
    const { dLat, dLon } = gcj02Delta(lat, lon);
    const errLat = lat + dLat - coord.lat;
    const errLon = lon + dLon - coord.lon;
    lat -= errLat;
    lon -= errLon;
    if (Math.abs(errLat) < 1e-11 && Math.abs(errLon) < 1e-11) break;
  }
  return { lat, lon: normalizeLongitudeDeg(lon), alt: coord.alt };
}

// ---------------------------------------------------------------------------
// 2. Doorway Rigid Anchor Calibration Solver (Map <-> ENU, SE(2) RigidAnchor2D)
// ---------------------------------------------------------------------------

export type AnchorControlPair2D = Readonly<{
  map: Readonly<{ x: number; y: number; z?: number }>;
  enu: Readonly<{ east: number; north: number; up?: number }>;
  /** Optional positive weight (e.g. higher for RTK_FIXED control points). Default 1. */
  weight?: number;
  label?: string;
}>;

export type DoorwayGeoControlPair = Readonly<{
  map: Readonly<{ x: number; y: number; z?: number }>;
  wgs84: Wgs84Coord;
  weight?: number;
  label?: string;
}>;

/**
 * Rigid 2D planar transformation (SE(2): proper rotation + translation, zero shear/scale)
 * mapping Local Map `(x, y)` to Local ENU `(east, north)`:
 *   east  =  cosYaw * x - sinYaw * y + translationEastM
 *   north =  sinYaw * x + cosYaw * y + translationNorthM
 *   up    =  z + zOffsetM
 */
export type RigidAnchor2D = Readonly<{
  translationEastM: number;
  translationNorthM: number;
  /** Counter-clockwise yaw angle from Map +X to ENU +East in radians, (-PI, PI]. */
  yawRad: number;
  cosYaw: number;
  sinYaw: number;
  /** Vertical offset U - z in meters (0 when no z/up pairs provided). */
  zOffsetM: number;
  /** Fit RMSE across control points in meters. */
  rmseM: number;
  /** Maximum single-point Euclidean residual in meters. */
  maxResidualM: number;
  /** Number of control point pairs used to solve the anchor. */
  pointCount: number;
  /** Maximum pairwise baseline span among Map control points in meters. */
  baselineSpanM: number;
  /** Ratio of ENU dispersion to Map dispersion (ideal rigid body = 1.0). */
  scaleRatio: number;
}>;

export type RigidAnchor2DSolveResult = Readonly<{
  anchor: RigidAnchor2D;
  /** Euclidean residual error (meters) for each input pair, in input order. */
  residualsM: readonly number[];
  /** Weighted RMS error in meters. */
  weightedRmseM: number;
  /** Qualitative fit health indicator. */
  quality: 'good' | 'marginal' | 'poor';
}>;

export type GeoRigidAnchor = Readonly<{
  origin: Wgs84Coord;
  rigid: RigidAnchor2D;
  /** Inverse rotation angle yaw_enu_to_map = -rigid.yawRad (radians) for map_meta.json interop. */
  yawEnuToMapRad: number;
}>;

export type MapMetaGeoAnchor = Readonly<{
  lat0: number;
  lon0: number;
  alt0: number;
  /** Rotation from ENU frame to Map frame (radians), matching Ch 4.2 map_meta.json spec. */
  yaw_enu_to_map: number;
  translationMapX?: number;
  translationMapY?: number;
  zOffsetM?: number;
}>;

export type SolveRigidAnchorOptions = Readonly<{
  /** Minimum baseline span among Map control points in meters (default 1e-3 m). */
  minBaselineM?: number;
}>;

/**
 * Analytically solves the globally optimal proper 2D rigid transform `Map -> ENU`
 * (`RigidAnchor2D`, det(R) = +1, no reflections or scale distortion) from >= 2
 * control point correspondences via weighted 2D Kabsch / Procrustes alignment.
 */
export function solveRigidAnchor2D(
  pairs: readonly AnchorControlPair2D[],
  options?: SolveRigidAnchorOptions,
): RigidAnchor2DSolveResult {
  if (!Array.isArray(pairs) || pairs.length < 2) {
    throw new RangeError('solveRigidAnchor2D requires at least 2 control point pairs');
  }
  const minBaselineM =
    typeof options?.minBaselineM === 'number' && Number.isFinite(options.minBaselineM) && options.minBaselineM > 0
      ? options.minBaselineM
      : 1e-3;

  let weightSum = 0;
  let meanMapX = 0;
  let meanMapY = 0;
  let meanEnuE = 0;
  let meanEnuN = 0;
  let zWeightSum = 0;
  let zOffsetSum = 0;

  const weights: number[] = [];
  for (let i = 0; i < pairs.length; i += 1) {
    const pair = pairs[i];
    assertFinite(pair.map.x, `pairs[${i}].map.x`);
    assertFinite(pair.map.y, `pairs[${i}].map.y`);
    assertFinite(pair.enu.east, `pairs[${i}].enu.east`);
    assertFinite(pair.enu.north, `pairs[${i}].enu.north`);
    const w = pair.weight === undefined ? 1 : pair.weight;
    assertFinite(w, `pairs[${i}].weight`);
    if (w <= 0) {
      throw new RangeError(`pairs[${i}].weight must be > 0, got ${w}`);
    }
    weights.push(w);
    weightSum += w;
    meanMapX += w * pair.map.x;
    meanMapY += w * pair.map.y;
    meanEnuE += w * pair.enu.east;
    meanEnuN += w * pair.enu.north;

    if (pair.map.z !== undefined && pair.enu.up !== undefined) {
      assertFinite(pair.map.z, `pairs[${i}].map.z`);
      assertFinite(pair.enu.up, `pairs[${i}].enu.up`);
      zWeightSum += w;
      zOffsetSum += w * (pair.enu.up - pair.map.z);
    }
  }

  meanMapX /= weightSum;
  meanMapY /= weightSum;
  meanEnuE /= weightSum;
  meanEnuN /= weightSum;

  let baselineSpanM = 0;
  for (let i = 0; i < pairs.length; i += 1) {
    for (let j = i + 1; j < pairs.length; j += 1) {
      const span = Math.hypot(pairs[i].map.x - pairs[j].map.x, pairs[i].map.y - pairs[j].map.y);
      if (span > baselineSpanM) baselineSpanM = span;
    }
  }
  if (baselineSpanM < minBaselineM) {
    throw new RangeError(
      `Control point baseline (${baselineSpanM.toFixed(6)} m) is below minimum (${minBaselineM} m)`,
    );
  }

  // Cross-covariance terms maximizing sum w_i * q_i^T * R(yaw) * p_i:
  //   C = sum w_i * (px_i * qe_i + py_i * qn_i)
  //   S = sum w_i * (px_i * qn_i - py_i * qe_i)
  let c = 0;
  let s = 0;
  let mapDispersionSq = 0;
  let enuDispersionSq = 0;
  for (let i = 0; i < pairs.length; i += 1) {
    const w = weights[i];
    const px = pairs[i].map.x - meanMapX;
    const py = pairs[i].map.y - meanMapY;
    const qe = pairs[i].enu.east - meanEnuE;
    const qn = pairs[i].enu.north - meanEnuN;
    c += w * (px * qe + py * qn);
    s += w * (px * qn - py * qe);
    mapDispersionSq += w * (px * px + py * py);
    enuDispersionSq += w * (qe * qe + qn * qn);
  }

  if (Math.hypot(c, s) < 1e-12) {
    throw new RangeError('Degenerate control point geometry: ENU points collapse or cannot determine yaw');
  }

  const yawRad = normalizeAngleRad(Math.atan2(s, c));
  const cosYaw = Math.cos(yawRad);
  const sinYaw = Math.sin(yawRad);

  const translationEastM = meanEnuE - (cosYaw * meanMapX - sinYaw * meanMapY);
  const translationNorthM = meanEnuN - (sinYaw * meanMapX + cosYaw * meanMapY);
  const zOffsetM = zWeightSum > 0 ? zOffsetSum / zWeightSum : 0;

  const residualsM: number[] = [];
  let sumSq = 0;
  let weightedSumSq = 0;
  let maxResidualM = 0;
  for (let i = 0; i < pairs.length; i += 1) {
    const predE = cosYaw * pairs[i].map.x - sinYaw * pairs[i].map.y + translationEastM;
    const predN = sinYaw * pairs[i].map.x + cosYaw * pairs[i].map.y + translationNorthM;
    const err = Math.hypot(predE - pairs[i].enu.east, predN - pairs[i].enu.north);
    residualsM.push(err);
    sumSq += err * err;
    weightedSumSq += weights[i] * err * err;
    if (err > maxResidualM) maxResidualM = err;
  }

  const rmseM = Math.sqrt(sumSq / pairs.length);
  const weightedRmseM = Math.sqrt(weightedSumSq / weightSum);
  const scaleRatio = mapDispersionSq > 0 ? Math.sqrt(enuDispersionSq / mapDispersionSq) : 1;

  const scaleDeviation = Math.abs(scaleRatio - 1);
  let quality: 'good' | 'marginal' | 'poor';
  if (rmseM <= 0.15 && scaleDeviation <= 0.03 && baselineSpanM >= 1.0) {
    quality = 'good';
  } else if (rmseM <= 0.5 && scaleDeviation <= 0.08 && baselineSpanM >= 0.4) {
    quality = 'marginal';
  } else {
    quality = 'poor';
  }

  const anchor: RigidAnchor2D = {
    translationEastM,
    translationNorthM,
    yawRad,
    cosYaw,
    sinYaw,
    zOffsetM,
    rmseM,
    maxResidualM,
    pointCount: pairs.length,
    baselineSpanM,
    scaleRatio,
  };

  return { anchor, residualsM, weightedRmseM, quality };
}

/**
 * Solves a full doorway geographic rigid anchor directly from >= 2 (Map, WGS84) pairs
 * anchored at `origin`.
 */
export function solveDoorwayGeoAnchor(
  origin: Wgs84Coord,
  pairs: readonly DoorwayGeoControlPair[],
  options?: SolveRigidAnchorOptions,
): Readonly<{ geoAnchor: GeoRigidAnchor; fit: RigidAnchor2DSolveResult }> {
  assertValidWgs84(origin, 'origin');
  const enuPairs: AnchorControlPair2D[] = pairs.map((pair) => ({
    map: pair.map,
    enu: wgs84ToEnu(pair.wgs84, origin),
    weight: pair.weight,
    label: pair.label,
  }));
  const fit = solveRigidAnchor2D(enuPairs, options);
  return {
    geoAnchor: {
      origin: { lat: origin.lat, lon: normalizeLongitudeDeg(origin.lon), alt: origin.alt },
      rigid: fit.anchor,
      yawEnuToMapRad: normalizeAngleRad(-fit.anchor.yawRad),
    },
    fit,
  };
}

/**
 * Constructs a `GeoRigidAnchor` from persisted `map_meta.json` `geo_anchor` metadata:
 * p_map = R_z(yaw_enu_to_map) * p_enu + [translationMapX, translationMapY]
 * (with default translation = 0 when origin is at Map (0, 0)).
 */
export function createGeoRigidAnchorFromMeta(meta: MapMetaGeoAnchor): GeoRigidAnchor {
  const origin: Wgs84Coord = {
    lat: meta.lat0,
    lon: normalizeLongitudeDeg(meta.lon0),
    alt: meta.alt0,
  };
  assertValidWgs84(origin, 'meta');
  assertFinite(meta.yaw_enu_to_map, 'meta.yaw_enu_to_map');
  const yawRad = normalizeAngleRad(-meta.yaw_enu_to_map);
  const cosYaw = Math.cos(yawRad);
  const sinYaw = Math.sin(yawRad);
  const txMap = meta.translationMapX ?? 0;
  const tyMap = meta.translationMapY ?? 0;
  const zOffsetM = meta.zOffsetM ?? 0;
  assertFinite(txMap, 'meta.translationMapX');
  assertFinite(tyMap, 'meta.translationMapY');
  assertFinite(zOffsetM, 'meta.zOffsetM');

  // If p_map = R(-yaw) * p_enu + t_map, then p_enu = R(yaw) * (p_map - t_map) = R(yaw)*p_map - R(yaw)*t_map.
  const translationEastM = -(cosYaw * txMap - sinYaw * tyMap);
  const translationNorthM = -(sinYaw * txMap + cosYaw * tyMap);

  const rigid: RigidAnchor2D = {
    translationEastM,
    translationNorthM,
    yawRad,
    cosYaw,
    sinYaw,
    zOffsetM,
    rmseM: 0,
    maxResidualM: 0,
    pointCount: 0,
    baselineSpanM: 0,
    scaleRatio: 1,
  };
  return {
    origin,
    rigid,
    yawEnuToMapRad: normalizeAngleRad(meta.yaw_enu_to_map),
  };
}

/** Transforms a 2D Local Map point into Local ENU (east, north) using `anchor`. */
export function mapToEnu2D(
  point: MapPoint2D,
  anchor: RigidAnchor2D,
): Readonly<{ east: number; north: number }> {
  assertFinite(point.x, 'point.x');
  assertFinite(point.y, 'point.y');
  return {
    east: anchor.cosYaw * point.x - anchor.sinYaw * point.y + anchor.translationEastM,
    north: anchor.sinYaw * point.x + anchor.cosYaw * point.y + anchor.translationNorthM,
  };
}

/** Inverse transform: Local ENU (east, north) -> 2D Local Map point. */
export function enuToMap2D(
  point: Readonly<{ east: number; north: number }>,
  anchor: RigidAnchor2D,
): MapPoint2D {
  assertFinite(point.east, 'point.east');
  assertFinite(point.north, 'point.north');
  const de = point.east - anchor.translationEastM;
  const dn = point.north - anchor.translationNorthM;
  return {
    x: anchor.cosYaw * de + anchor.sinYaw * dn,
    y: -anchor.sinYaw * de + anchor.cosYaw * dn,
  };
}

/** Transforms a 3D Local Map point into Local ENU (east, north, up). */
export function mapToEnu3D(point: MapPoint3D, anchor: RigidAnchor2D): EnuCoord {
  assertFinite(point.z, 'point.z');
  const xy = mapToEnu2D(point, anchor);
  return { east: xy.east, north: xy.north, up: point.z + anchor.zOffsetM };
}

/** Inverse transform: 3D Local ENU -> 3D Local Map point. */
export function enuToMap3D(point: EnuCoord, anchor: RigidAnchor2D): MapPoint3D {
  assertValidEnu(point, 'point');
  const xy = enuToMap2D(point, anchor);
  return { x: xy.x, y: xy.y, z: point.up - anchor.zOffsetM };
}

/** Full chain transform: Local Map 3D -> Local ENU -> WGS84. */
export function mapToWgs84(point: MapPoint3D, geoAnchor: GeoRigidAnchor): Wgs84Coord {
  return enuToWgs84(mapToEnu3D(point, geoAnchor.rigid), geoAnchor.origin);
}

/** Full inverse chain transform: WGS84 -> Local ENU -> Local Map 3D. */
export function wgs84ToMap(coord: Wgs84Coord, geoAnchor: GeoRigidAnchor): MapPoint3D {
  return enuToMap3D(wgs84ToEnu(coord, geoAnchor.origin), geoAnchor.rigid);
}

/** Converts a heading angle (radians, CCW from +X) from Map frame to ENU frame (CCW from +East). */
export function mapHeadingToEnuHeading(mapYawRad: number, anchor: RigidAnchor2D): number {
  return normalizeAngleRad(mapYawRad + anchor.yawRad);
}

/** Converts a heading angle (radians, CCW from +East) from ENU frame to Map frame. */
export function enuHeadingToMapHeading(enuYawRad: number, anchor: RigidAnchor2D): number {
  return normalizeAngleRad(enuYawRad - anchor.yawRad);
}

// ---------------------------------------------------------------------------
// 3. Hysteresis Indoor / Transition / Outdoor State Arbiter
// ---------------------------------------------------------------------------

export type SceneDomain = 'indoor' | 'transition' | 'outdoor';

export type SceneTransitionMode =
  | 'indoor'
  | 'transition_out'
  | 'outdoor'
  | 'transition_in';

export type RtkFixType = 'none' | 'spp' | 'rtk_float' | 'rtk_fixed';

export type IndoorOutdoorObservation = Readonly<{
  /** Monotonic timestamp in milliseconds. */
  timestampMs: number;
  /**
   * LiDAR point-cloud degeneracy index in [0, 1].
   * 0 = dense indoor planar/wall constraints; 1 = highly degenerate / open space.
   */
  pointCloudDegeneracy: number;
  /**
   * Overhead sky occlusion rate in [0, 1] (= 1 - skyOpenness).
   * 0 = open sky; 1 = fully roofed / occluded ceiling.
   */
  occlusionRate: number;
  /**
   * RTK / GNSS 3D or horizontal accuracy standard deviation in meters (smaller is better).
   * Use `Infinity` or `null` when GNSS fix is unavailable.
   */
  rtkAccuracyM: number | null;
  /** Optional GNSS/RTK fix tier. Inferred from `rtkAccuracyM` if omitted. */
  rtkFixType?: RtkFixType;
  /** Optional tracked satellite count (e.g. >= 12 optimal). */
  satellites?: number;
  /** Optional HDOP (e.g. < 1.5 optimal). */
  hdop?: number;
  /**
   * Optional direct indoor structural density in [0, 1] (near-field walls/ceiling planes).
   * When omitted, synthesized from `occlusionRate` and `1 - pointCloudDegeneracy`.
   */
  indoorStructureDensity?: number;
}>;

export type IndoorOutdoorArbiterConfig = Readonly<{
  /** Max overhead occlusion allowed to initiate indoor -> outdoor (default 0.50; S_sky >= 0.50). */
  enterOutdoorMaxOcclusion: number;
  /** Min overhead occlusion to confirm physical building entry outdoor -> indoor (default 0.65). */
  enterIndoorMinOcclusion: number;
  /** Min GNSS confidence in [0, 1] to enter outdoor (default 0.70). */
  enterOutdoorMinGnssConfidence: number;
  /** Max RTK accuracy std (meters) to enter outdoor (default 0.35 m). */
  enterOutdoorMaxRtkAccuracyM: number;
  /** Max GNSS confidence below which multipath collapse can pull back indoor (default 0.30). */
  enterIndoorMaxGnssConfidence: number;
  /** Min occlusion or structure needed with GNSS collapse to pull back indoor (default 0.42). */
  gnssCollapseMinOcclusion: number;
  /** Max indoor structure score allowed when leaving indoor (default 0.55). */
  enterOutdoorMaxIndoorStructure: number;
  /** Min indoor structure score to trigger physical entry to indoor (default 0.62). */
  enterIndoorMinIndoorStructure: number;
  /** Sustained outdoor evidence duration required before entering `transition_out` (ms, default 1500). */
  toOutdoorDwellMs: number;
  /** Sustained indoor evidence duration required before entering `transition_in` (ms, default 1000). */
  toIndoorDwellMs: number;
  /** Sustained counter-evidence duration required to abort an in-progress transition (ms, default 600). */
  abortTransitionDwellMs: number;
  /** Cosine blend duration for `transition_out` (ms, default 2000). */
  transitionOutDurationMs: number;
  /** Cosine blend duration for `transition_in` (ms, default 1500). */
  transitionInDurationMs: number;
  /** Minimum post-switch state hold duration to suppress doorway oscillation (ms, default 1500). */
  minHoldAfterSwitchMs: number;
  /** Asymmetric leaky decay multiplier (>1 ensures 50/50 chatter decays to 0, default 1.6). */
  dwellDecayFactor: number;
  /** Target GNSS fusion weight in full outdoor mode (default 0.85). */
  maxGnssWeight: number;
  /** Maximum single step dt cap in ms for numerical resilience after telemetry pauses (default 500). */
  maxStepDtMs: number;
}>;

export const DEFAULT_INDOOR_OUTDOOR_ARBITER_CONFIG: IndoorOutdoorArbiterConfig = Object.freeze({
  enterOutdoorMaxOcclusion: 0.50,
  enterIndoorMinOcclusion: 0.65,
  enterOutdoorMinGnssConfidence: 0.70,
  enterOutdoorMaxRtkAccuracyM: 0.35,
  enterIndoorMaxGnssConfidence: 0.30,
  gnssCollapseMinOcclusion: 0.42,
  enterOutdoorMaxIndoorStructure: 0.55,
  enterIndoorMinIndoorStructure: 0.62,
  toOutdoorDwellMs: 1_500,
  toIndoorDwellMs: 1_000,
  abortTransitionDwellMs: 600,
  transitionOutDurationMs: 2_000,
  transitionInDurationMs: 1_500,
  minHoldAfterSwitchMs: 1_500,
  dwellDecayFactor: 1.6,
  maxGnssWeight: 0.85,
  maxStepDtMs: 500,
});

export type IndoorOutdoorArbiterState = Readonly<{
  mode: SceneTransitionMode;
  domain: SceneDomain;
  /** Smoothly interpolated GNSS fusion weight in [0, maxGnssWeight]. */
  gnssFusionWeight: number;
  /** Recommended LiDAR clip range in meters (20m indoor <-> 45m outdoor). */
  lidarClipRangeM: number;
  /** Recommended map grid scale step in meters (2m indoor / 3m transition / 5m outdoor). */
  recommendedGridScaleM: 2 | 3 | 5;
  /** True when in outdoor mode while GNSS quality is degraded. */
  satelliteWeak: boolean;
  /** Concise 2-6 character zero-preach UI status badge. */
  statusLabel: '室内 · 点云' | '室内外过渡' | '室外 · 卫星优' | '卫星弱';
  /** Latest computed feature scores for telemetry/diagnostics. */
  lastGnssConfidence: number;
  lastIndoorStructureScore: number;
  lastSkyOpenness: number;
  /** Internal dwell & transition tracking (monotonic ms). */
  lastTimestampMs: number | null;
  modeEnteredAtMs: number | null;
  lastSettledSwitchAtMs: number | null;
  dwellAccumulatorMs: number;
  abortAccumulatorMs: number;
  transitionElapsedMs: number;
  transitionStartWeight: number;
  switchCount: number;
}>;

export type IndoorOutdoorTransitionEvent =
  | 'entering_outdoor_transition'
  | 'switched_to_outdoor'
  | 'entering_indoor_transition'
  | 'switched_to_indoor'
  | 'aborted_to_indoor'
  | 'aborted_to_outdoor'
  | null;

export type IndoorOutdoorStepResult = Readonly<{
  state: IndoorOutdoorArbiterState;
  event: IndoorOutdoorTransitionEvent;
  /** Short non-blocking toast label shown only when a boundary switch completes. */
  toastLabel: '切至室外' | '切至室内' | null;
}>;

/**
 * Evaluates normalized GNSS/RTK confidence Q_gnss in [0, 1] from RTK fix type,
 * accuracy std (meters), satellite count, and HDOP.
 */
export function evaluateGnssConfidence(
  observation: Pick<IndoorOutdoorObservation, 'rtkAccuracyM' | 'rtkFixType' | 'satellites' | 'hdop'>,
): number {
  const rawAcc = observation.rtkAccuracyM;
  if (rawAcc === null || typeof rawAcc !== 'number' || !Number.isFinite(rawAcc) || rawAcc < 0) {
    return 0;
  }

  const fixType: RtkFixType =
    observation.rtkFixType ??
    (rawAcc <= 0.12 ? 'rtk_fixed' : rawAcc <= 0.60 ? 'rtk_float' : rawAcc <= 5.0 ? 'spp' : 'none');

  if (fixType === 'none') return 0;

  // Smooth accuracy score: <= 0.05 m -> 1.0, 0.35 m -> ~0.78, 0.80 m -> ~0.35, >= 2.0 m -> ~0.04
  const accScore = 1 / (1 + Math.pow(rawAcc / 0.58, 2.2));

  const fixFactor =
    fixType === 'rtk_fixed' ? 1.0 : fixType === 'rtk_float' ? 0.86 : 0.45;

  let satFactor = 1.0;
  if (typeof observation.satellites === 'number' && Number.isFinite(observation.satellites)) {
    if (observation.satellites <= 4) satFactor = 0.25;
    else if (observation.satellites < 12) satFactor = 0.25 + ((observation.satellites - 4) / 8) * 0.75;
  }

  let hdopFactor = 1.0;
  if (typeof observation.hdop === 'number' && Number.isFinite(observation.hdop) && observation.hdop > 0) {
    if (observation.hdop > 1.5) {
      hdopFactor = clamp(1.5 / observation.hdop, 0.25, 1.0);
    }
  }

  return clamp01(accScore * fixFactor * satFactor * hdopFactor);
}

/**
 * Evaluates indoor enclosure structural density in [0, 1] combining overhead occlusion
 * and inverse point-cloud degeneracy (dense planar indoor walls & ceilings).
 */
export function evaluateIndoorStructureScore(
  observation: Pick<
    IndoorOutdoorObservation,
    'occlusionRate' | 'pointCloudDegeneracy' | 'indoorStructureDensity'
  >,
): number {
  if (
    typeof observation.indoorStructureDensity === 'number' &&
    Number.isFinite(observation.indoorStructureDensity)
  ) {
    return clamp01(observation.indoorStructureDensity);
  }
  const occ = clamp01(observation.occlusionRate);
  const degen = clamp01(observation.pointCloudDegeneracy);
  return clamp01(0.55 * occ + 0.45 * (1 - degen));
}

function resolveStatusLabel(
  mode: SceneTransitionMode,
  satelliteWeak: boolean,
): IndoorOutdoorArbiterState['statusLabel'] {
  if (mode === 'indoor') return '室内 · 点云';
  if (mode === 'transition_out' || mode === 'transition_in') return '室内外过渡';
  return satelliteWeak ? '卫星弱' : '室外 · 卫星优';
}

function domainForMode(mode: SceneTransitionMode): SceneDomain {
  if (mode === 'indoor') return 'indoor';
  if (mode === 'outdoor') return 'outdoor';
  return 'transition';
}

function lidarRangeForWeight(gnssWeight: number, maxGnssWeight: number): number {
  const ratio = maxGnssWeight > 0 ? clamp01(gnssWeight / maxGnssWeight) : 0;
  return 20 + ratio * 25;
}

function cosineBlend(start: number, end: number, progress01: number): number {
  const u = clamp01(progress01);
  const w = 0.5 * (1 - Math.cos(Math.PI * u));
  return start + (end - start) * w;
}

export function createIndoorOutdoorArbiterState(
  initialMode: 'indoor' | 'outdoor' = 'indoor',
  timestampMs: number | null = null,
  config?: Partial<IndoorOutdoorArbiterConfig>,
): IndoorOutdoorArbiterState {
  const cfg = { ...DEFAULT_INDOOR_OUTDOOR_ARBITER_CONFIG, ...config };
  const isOutdoor = initialMode === 'outdoor';
  const weight = isOutdoor ? cfg.maxGnssWeight : 0;
  return {
    mode: initialMode,
    domain: initialMode,
    gnssFusionWeight: weight,
    lidarClipRangeM: lidarRangeForWeight(weight, cfg.maxGnssWeight),
    recommendedGridScaleM: isOutdoor ? 5 : 2,
    satelliteWeak: false,
    statusLabel: resolveStatusLabel(initialMode, false),
    lastGnssConfidence: isOutdoor ? 1 : 0,
    lastIndoorStructureScore: isOutdoor ? 0 : 1,
    lastSkyOpenness: isOutdoor ? 1 : 0,
    lastTimestampMs: timestampMs,
    modeEnteredAtMs: timestampMs,
    lastSettledSwitchAtMs: null,
    dwellAccumulatorMs: 0,
    abortAccumulatorMs: 0,
    transitionElapsedMs: 0,
    transitionStartWeight: weight,
    switchCount: 0,
  };
}

/**
 * Pure state-transition step for the hysteresis indoor/transition/outdoor arbiter.
 * Uses dual-threshold Schmitt deadbands, asymmetric leaky dwell accumulators,
 * post-switch cooldown hold, and continuous half-cosine GNSS weight ramps.
 */
export function stepIndoorOutdoorArbiter(
  prev: IndoorOutdoorArbiterState,
  observation: IndoorOutdoorObservation,
  config?: Partial<IndoorOutdoorArbiterConfig>,
): IndoorOutdoorStepResult {
  assertFinite(observation.timestampMs, 'observation.timestampMs');
  const cfg: IndoorOutdoorArbiterConfig = config
    ? { ...DEFAULT_INDOOR_OUTDOOR_ARBITER_CONFIG, ...config }
    : DEFAULT_INDOOR_OUTDOOR_ARBITER_CONFIG;

  const occ = clamp01(
    Number.isFinite(observation.occlusionRate) ? observation.occlusionRate : 1,
  );
  const degen = clamp01(
    Number.isFinite(observation.pointCloudDegeneracy) ? observation.pointCloudDegeneracy : 0,
  );
  const skyOpenness = 1 - occ;
  const gnssConf = evaluateGnssConfidence(observation);
  const indoorStructure = evaluateIndoorStructureScore({
    occlusionRate: occ,
    pointCloudDegeneracy: degen,
    indoorStructureDensity: observation.indoorStructureDensity,
  });

  const rawDt =
    prev.lastTimestampMs === null ? 0 : Math.max(0, observation.timestampMs - prev.lastTimestampMs);
  const dtMs = Math.min(rawDt, cfg.maxStepDtMs);
  const nowMs = observation.timestampMs;

  const rtkAccurateEnough =
    observation.rtkAccuracyM !== null &&
    Number.isFinite(observation.rtkAccuracyM) &&
    observation.rtkAccuracyM >= 0 &&
    observation.rtkAccuracyM <= cfg.enterOutdoorMaxRtkAccuracyM;

  // Outdoor qualification: open sky + strong RTK + not enclosed by indoor structure.
  // Note: High point-cloud degeneracy inside a roofed corridor (high occ, poor RTK) NEVER passes.
  const outdoorQualified =
    occ <= cfg.enterOutdoorMaxOcclusion &&
    gnssConf >= cfg.enterOutdoorMinGnssConfidence &&
    rtkAccurateEnough &&
    indoorStructure <= cfg.enterOutdoorMaxIndoorStructure;

  // Indoor qualification (strictly separated hysteresis band from outdoorQualified):
  // Either clear physical entry under roof/walls OR GNSS multipath collapse with structural enclosure.
  const physicalIndoorEntry =
    occ >= cfg.enterIndoorMinOcclusion && indoorStructure >= cfg.enterIndoorMinIndoorStructure;
  const gnssMultipathIndoorEntry =
    gnssConf <= cfg.enterIndoorMaxGnssConfidence &&
    (occ >= cfg.gnssCollapseMinOcclusion || degen <= 0.45);
  const indoorQualified = physicalIndoorEntry || gnssMultipathIndoorEntry;

  const inCooldown =
    prev.lastSettledSwitchAtMs !== null &&
    nowMs - prev.lastSettledSwitchAtMs < cfg.minHoldAfterSwitchMs;

  let mode: SceneTransitionMode = prev.mode;
  let gnssFusionWeight = prev.gnssFusionWeight;
  let dwellAccumulatorMs = prev.dwellAccumulatorMs;
  let abortAccumulatorMs = prev.abortAccumulatorMs;
  let transitionElapsedMs = prev.transitionElapsedMs;
  let transitionStartWeight = prev.transitionStartWeight;
  let modeEnteredAtMs = prev.modeEnteredAtMs ?? nowMs;
  let lastSettledSwitchAtMs = prev.lastSettledSwitchAtMs;
  let switchCount = prev.switchCount;
  let event: IndoorOutdoorTransitionEvent = null;
  let toastLabel: '切至室外' | '切至室内' | null = null;

  if (mode === 'indoor') {
    gnssFusionWeight = 0;
    if (!inCooldown && outdoorQualified) {
      dwellAccumulatorMs = Math.min(cfg.toOutdoorDwellMs, dwellAccumulatorMs + dtMs);
    } else {
      dwellAccumulatorMs = Math.max(0, dwellAccumulatorMs - dtMs * cfg.dwellDecayFactor);
    }

    if (!inCooldown && dwellAccumulatorMs >= cfg.toOutdoorDwellMs) {
      mode = 'transition_out';
      modeEnteredAtMs = nowMs;
      dwellAccumulatorMs = 0;
      abortAccumulatorMs = 0;
      transitionElapsedMs = 0;
      transitionStartWeight = 0;
      event = 'entering_outdoor_transition';
    }
  } else if (mode === 'transition_out') {
    // Check whether robot turned around back inside before completing transition.
    if (indoorQualified) {
      abortAccumulatorMs = Math.min(cfg.abortTransitionDwellMs, abortAccumulatorMs + dtMs);
    } else {
      abortAccumulatorMs = Math.max(0, abortAccumulatorMs - dtMs * cfg.dwellDecayFactor);
    }

    if (abortAccumulatorMs >= cfg.abortTransitionDwellMs) {
      mode = 'transition_in';
      modeEnteredAtMs = nowMs;
      transitionStartWeight = gnssFusionWeight;
      transitionElapsedMs = 0;
      abortAccumulatorMs = 0;
      dwellAccumulatorMs = 0;
      event = 'aborted_to_indoor';
    } else {
      transitionElapsedMs += dtMs;
      const progress =
        cfg.transitionOutDurationMs > 0 ? transitionElapsedMs / cfg.transitionOutDurationMs : 1;
      gnssFusionWeight = cosineBlend(transitionStartWeight, cfg.maxGnssWeight, progress);
      if (progress >= 1) {
        mode = 'outdoor';
        gnssFusionWeight = cfg.maxGnssWeight;
        modeEnteredAtMs = nowMs;
        lastSettledSwitchAtMs = nowMs;
        transitionElapsedMs = 0;
        dwellAccumulatorMs = 0;
        abortAccumulatorMs = 0;
        switchCount += 1;
        event = 'switched_to_outdoor';
        toastLabel = '切至室外';
      }
    }
  } else if (mode === 'outdoor') {
    // Rate-limit active outdoor GNSS weight adjustment when satellites weaken so no single-frame jump occurs.
    const targetWeight =
      gnssConf < 0.45 ? cfg.maxGnssWeight * clamp(gnssConf / 0.45, 0.25, 1) : cfg.maxGnssWeight;
    const maxDelta = (cfg.maxGnssWeight / Math.max(cfg.transitionInDurationMs, 1)) * dtMs;
    const delta = targetWeight - gnssFusionWeight;
    gnssFusionWeight =
      Math.abs(delta) <= maxDelta ? targetWeight : gnssFusionWeight + Math.sign(delta) * maxDelta;

    if (!inCooldown && indoorQualified) {
      dwellAccumulatorMs = Math.min(cfg.toIndoorDwellMs, dwellAccumulatorMs + dtMs);
    } else {
      dwellAccumulatorMs = Math.max(0, dwellAccumulatorMs - dtMs * cfg.dwellDecayFactor);
    }

    if (!inCooldown && dwellAccumulatorMs >= cfg.toIndoorDwellMs) {
      mode = 'transition_in';
      modeEnteredAtMs = nowMs;
      dwellAccumulatorMs = 0;
      abortAccumulatorMs = 0;
      transitionElapsedMs = 0;
      transitionStartWeight = gnssFusionWeight;
      event = 'entering_indoor_transition';
    }
  } else {
    // mode === 'transition_in'
    if (outdoorQualified) {
      abortAccumulatorMs = Math.min(cfg.abortTransitionDwellMs, abortAccumulatorMs + dtMs);
    } else {
      abortAccumulatorMs = Math.max(0, abortAccumulatorMs - dtMs * cfg.dwellDecayFactor);
    }

    if (abortAccumulatorMs >= cfg.abortTransitionDwellMs) {
      mode = 'transition_out';
      modeEnteredAtMs = nowMs;
      transitionStartWeight = gnssFusionWeight;
      transitionElapsedMs = 0;
      abortAccumulatorMs = 0;
      dwellAccumulatorMs = 0;
      event = 'aborted_to_outdoor';
    } else {
      transitionElapsedMs += dtMs;
      const progress =
        cfg.transitionInDurationMs > 0 ? transitionElapsedMs / cfg.transitionInDurationMs : 1;
      gnssFusionWeight = cosineBlend(transitionStartWeight, 0, progress);
      if (progress >= 1) {
        mode = 'indoor';
        gnssFusionWeight = 0;
        modeEnteredAtMs = nowMs;
        lastSettledSwitchAtMs = nowMs;
        transitionElapsedMs = 0;
        dwellAccumulatorMs = 0;
        abortAccumulatorMs = 0;
        switchCount += 1;
        event = 'switched_to_indoor';
        toastLabel = '切至室内';
      }
    }
  }

  const satelliteWeak =
    mode === 'outdoor' &&
    (gnssConf < 0.55 || observation.rtkAccuracyM === null || observation.rtkAccuracyM > 0.35);

  const domain = domainForMode(mode);
  const recommendedGridScaleM: 2 | 3 | 5 =
    domain === 'indoor' ? 2 : domain === 'transition' ? 3 : 5;

  const state: IndoorOutdoorArbiterState = {
    mode,
    domain,
    gnssFusionWeight,
    lidarClipRangeM: lidarRangeForWeight(gnssFusionWeight, cfg.maxGnssWeight),
    recommendedGridScaleM,
    satelliteWeak,
    statusLabel: resolveStatusLabel(mode, satelliteWeak),
    lastGnssConfidence: gnssConf,
    lastIndoorStructureScore: indoorStructure,
    lastSkyOpenness: skyOpenness,
    lastTimestampMs: nowMs,
    modeEnteredAtMs,
    lastSettledSwitchAtMs,
    dwellAccumulatorMs,
    abortAccumulatorMs,
    transitionElapsedMs,
    transitionStartWeight,
    switchCount,
  };

  return { state, event, toastLabel };
}

/** Stateful wrapper for `stepIndoorOutdoorArbiter`. */
export class IndoorOutdoorArbiter {
  private state: IndoorOutdoorArbiterState;
  private readonly config: IndoorOutdoorArbiterConfig;

  constructor(
    initialMode: 'indoor' | 'outdoor' = 'indoor',
    config?: Partial<IndoorOutdoorArbiterConfig>,
    initialTimestampMs: number | null = null,
  ) {
    this.config = { ...DEFAULT_INDOOR_OUTDOOR_ARBITER_CONFIG, ...config };
    this.state = createIndoorOutdoorArbiterState(initialMode, initialTimestampMs, this.config);
  }

  getState(): IndoorOutdoorArbiterState {
    return this.state;
  }

  reset(initialMode: 'indoor' | 'outdoor' = 'indoor', timestampMs: number | null = null): void {
    this.state = createIndoorOutdoorArbiterState(initialMode, timestampMs, this.config);
  }

  step(observation: IndoorOutdoorObservation): IndoorOutdoorStepResult {
    const result = stepIndoorOutdoorArbiter(this.state, observation, this.config);
    this.state = result.state;
    return result;
  }
}

// ---------------------------------------------------------------------------
// 4. Cross-Boundary Multi-Waypoint Route Segmenter & Dual-Theme Colorizer
// ---------------------------------------------------------------------------

export type RouteVisualTheme = 'darkGlass' | 'daylightHighContrast';
export type RouteZone = 'indoor' | 'transition' | 'outdoor';
export type CrossingDirection = 'indoor_to_outdoor' | 'outdoor_to_indoor';

export type RoutePalette = Readonly<{
  theme: RouteVisualTheme;
  indoorColor: string;
  outdoorColor: string;
  transitionColor: string;
  strokeWidthPx: number;
  casingColor: string | null;
  casingWidthPx: number;
}>;

export const ROUTE_COLOR_PALETTES: Readonly<Record<RouteVisualTheme, RoutePalette>> = Object.freeze({
  darkGlass: Object.freeze({
    theme: 'darkGlass',
    indoorColor: '#34D399',
    outdoorColor: '#3E6AE1',
    transitionColor: '#22D3EE',
    strokeWidthPx: 3.5,
    casingColor: null,
    casingWidthPx: 0,
  }),
  daylightHighContrast: Object.freeze({
    theme: 'daylightHighContrast',
    indoorColor: '#047857',
    outdoorColor: '#1D4ED8',
    transitionColor: '#0E7490',
    strokeWidthPx: 5.0,
    casingColor: '#09090B',
    casingWidthPx: 2.0,
  }),
});

export function getRouteColorPalette(theme: RouteVisualTheme = 'darkGlass'): RoutePalette {
  return ROUTE_COLOR_PALETTES[theme];
}

export type RouteWaypointInput = Readonly<{
  id?: string;
  label?: string;
  x: number;
  y: number;
  z?: number;
  /** Optional explicit zone hint when no polygon footprint is provided. */
  zoneHint?: 'indoor' | 'outdoor';
}>;

export type DoorwayPortal = Readonly<{
  id: string;
  label?: string;
  x: number;
  y: number;
  /** Snap/match radius around doorway crossing in meters (default 3.0 m). */
  matchRadiusM?: number;
  /** Override half-width of feathering zone at this portal in meters (default 0.6 m -> 1.2 m total). */
  transitionHalfWidthM?: number;
}>;

export type IndoorBounds2D = Readonly<{
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}>;

export type SegmentRouteOptions = Readonly<{
  /** One or more 2D polygons defining indoor floorplan footprints (Map coordinates). */
  indoorPolygons?: readonly (readonly MapPoint2D[])[];
  /** Convenience axis-aligned indoor bounding box (converted to a 4-vertex polygon). */
  indoorBounds?: IndoorBounds2D;
  /** Optional doorway portals for tagging crossings & per-doorway feathering width. */
  portals?: readonly DoorwayPortal[];
  /** Visual theme for color tokens (default `'darkGlass'`). */
  theme?: RouteVisualTheme;
  /**
   * Half-width of doorway transition blend segment around each boundary crossing in meters.
   * Default `0.6` m (total `1.2` m feathering zone matching Ch 4.1 C). Set `0` for sharp binary split.
   */
  transitionHalfWidthM?: number;
  /** Optional custom point classifier fallback when neither polygons nor hints determine a point. */
  classifyPoint?: (point: MapPoint2D) => 'indoor' | 'outdoor';
}>;

export type RouteSegmentPoint = Readonly<{
  x: number;
  y: number;
  z: number;
}>;

export type RouteSegment = Readonly<{
  index: number;
  zone: RouteZone;
  /** Concise 2-4 char label (`室内段` / `过渡段` / `室外段`). */
  label: '室内段' | '过渡段' | '室外段';
  points: readonly RouteSegmentPoint[];
  startDistanceM: number;
  endDistanceM: number;
  lengthM: number;
  color: string;
  gradientStartColor: string;
  gradientEndColor: string;
  strokeWidthPx: number;
  casingColor: string | null;
  casingWidthPx: number;
  direction: CrossingDirection | null;
  portalId: string | null;
}>;

export type RouteCrossing = Readonly<{
  x: number;
  y: number;
  z: number;
  distanceAlongRouteM: number;
  direction: CrossingDirection;
  nearestPortalId: string | null;
  portalLabel: string | null;
}>;

export type SegmentedCrossBoundaryRoute = Readonly<{
  theme: RouteVisualTheme;
  segments: readonly RouteSegment[];
  crossings: readonly RouteCrossing[];
  crossingCount: number;
  isCrossBoundary: boolean;
  totalLengthM: number;
  indoorLengthM: number;
  transitionLengthM: number;
  outdoorLengthM: number;
  waypointZones: readonly ('indoor' | 'outdoor')[];
}>;

const GEOM_EPS = 1e-9;

function pointOnSegment2D(p: MapPoint2D, a: MapPoint2D, b: MapPoint2D, eps = 1e-7): boolean {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const apx = p.x - a.x;
  const apy = p.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= eps * eps) {
    return Math.hypot(apx, apy) <= eps;
  }
  const cross = Math.abs(abx * apy - aby * apx);
  if (cross > eps * Math.sqrt(lenSq)) return false;
  const dot = apx * abx + apy * aby;
  return dot >= -eps * Math.sqrt(lenSq) && dot <= lenSq + eps * Math.sqrt(lenSq);
}

/**
 * Exact 2D point-in-polygon test using ray casting with boundary inclusion.
 * Supports convex and concave simple polygons with >= 3 vertices.
 */
export function isPointInPolygon2D(point: MapPoint2D, polygon: readonly MapPoint2D[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[j];
    const b = polygon[i];
    if (pointOnSegment2D(point, a, b)) return true;
    const intersects =
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

function segmentIntersectionParam(
  p1: MapPoint2D,
  p2: MapPoint2D,
  q1: MapPoint2D,
  q2: MapPoint2D,
): number | null {
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const sx = q2.x - q1.x;
  const sy = q2.y - q1.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < GEOM_EPS) return null;
  const qpx = q1.x - p1.x;
  const qpy = q1.y - p1.y;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;
  if (t > GEOM_EPS && t < 1 - GEOM_EPS && u >= -GEOM_EPS && u <= 1 + GEOM_EPS) {
    return t;
  }
  return null;
}

function boundsToPolygon(bounds: IndoorBounds2D): readonly MapPoint2D[] {
  const minX = Math.min(bounds.minX, bounds.maxX);
  const maxX = Math.max(bounds.minX, bounds.maxX);
  const minY = Math.min(bounds.minY, bounds.maxY);
  const maxY = Math.max(bounds.minY, bounds.maxY);
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

function interpolatePoint3D(a: RouteSegmentPoint, b: RouteSegmentPoint, t: number): RouteSegmentPoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

function findNearestPortal(
  pt: MapPoint2D,
  portals: readonly DoorwayPortal[],
): DoorwayPortal | null {
  let best: DoorwayPortal | null = null;
  let bestDist = Infinity;
  for (const portal of portals) {
    const radius = portal.matchRadiusM ?? 3.0;
    const dist = Math.hypot(pt.x - portal.x, pt.y - portal.y);
    if (dist <= radius && dist < bestDist) {
      bestDist = dist;
      best = portal;
    }
  }
  return best;
}

function findPortalProjectionParamOnSegment(
  a: MapPoint2D,
  b: MapPoint2D,
  portals: readonly DoorwayPortal[],
): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < GEOM_EPS) return null;
  let bestT: number | null = null;
  let bestDist = Infinity;
  for (const portal of portals) {
    const radius = portal.matchRadiusM ?? 3.0;
    const t = clamp(((portal.x - a.x) * dx + (portal.y - a.y) * dy) / lenSq, 0.05, 0.95);
    const projX = a.x + dx * t;
    const projY = a.y + dy * t;
    const dist = Math.hypot(portal.x - projX, portal.y - projY);
    if (dist <= radius && dist < bestDist) {
      bestDist = dist;
      bestT = t;
    }
  }
  return bestT;
}

function slicePolylineByArcLength(
  vertices: readonly RouteSegmentPoint[],
  cumDist: readonly number[],
  startS: number,
  endS: number,
): RouteSegmentPoint[] {
  const out: RouteSegmentPoint[] = [];

  const sampleAt = (s: number): RouteSegmentPoint => {
    if (s <= cumDist[0] + GEOM_EPS) return vertices[0];
    const lastIdx = vertices.length - 1;
    if (s >= cumDist[lastIdx] - GEOM_EPS) return vertices[lastIdx];
    for (let i = 0; i < lastIdx; i += 1) {
      const s0 = cumDist[i];
      const s1 = cumDist[i + 1];
      if (s >= s0 - GEOM_EPS && s <= s1 + GEOM_EPS) {
        const span = s1 - s0;
        const t = span > GEOM_EPS ? clamp((s - s0) / span, 0, 1) : 0;
        return interpolatePoint3D(vertices[i], vertices[i + 1], t);
      }
    }
    return vertices[lastIdx];
  };

  out.push(sampleAt(startS));
  for (let i = 0; i < vertices.length; i += 1) {
    const s = cumDist[i];
    if (s > startS + 1e-7 && s < endS - 1e-7) {
      out.push(vertices[i]);
    }
  }
  const endPt = sampleAt(endS);
  const last = out[out.length - 1];
  if (Math.hypot(endPt.x - last.x, endPt.y - last.y) > 1e-9 || Math.abs(endPt.z - last.z) > 1e-9) {
    out.push(endPt);
  } else if (out.length === 1) {
    out.push(endPt);
  }
  return out;
}

function zoneLabel(zone: RouteZone): '室内段' | '过渡段' | '室外段' {
  if (zone === 'indoor') return '室内段';
  if (zone === 'transition') return '过渡段';
  return '室外段';
}

/**
 * Automatically splits and colorizes a cross-boundary multi-waypoint route into
 * indoor, doorway transition (feathered gradient), and outdoor segments.
 */
export function segmentCrossBoundaryRoute(
  waypoints: readonly RouteWaypointInput[],
  options?: SegmentRouteOptions,
): SegmentedCrossBoundaryRoute {
  const theme: RouteVisualTheme = options?.theme ?? 'darkGlass';
  const palette = getRouteColorPalette(theme);
  const portals = options?.portals ?? [];
  const defaultHalfWidth =
    typeof options?.transitionHalfWidthM === 'number' &&
    Number.isFinite(options.transitionHalfWidthM) &&
    options.transitionHalfWidthM >= 0
      ? options.transitionHalfWidthM
      : 0.6;

  const polygons: (readonly MapPoint2D[])[] = [];
  if (options?.indoorPolygons) {
    for (const poly of options.indoorPolygons) {
      if (poly.length >= 3) polygons.push(poly);
    }
  }
  if (options?.indoorBounds) {
    polygons.push(boundsToPolygon(options.indoorBounds));
  }

  const hasGeometricMask = polygons.length > 0 || typeof options?.classifyPoint === 'function';

  const classifyPoint = (pt: MapPoint2D, hint?: 'indoor' | 'outdoor'): 'indoor' | 'outdoor' => {
    if (polygons.length > 0) {
      for (const poly of polygons) {
        if (isPointInPolygon2D(pt, poly)) return 'indoor';
      }
      return 'outdoor';
    }
    if (typeof options?.classifyPoint === 'function') {
      return options.classifyPoint(pt);
    }
    return hint ?? 'indoor';
  };

  for (let i = 0; i < waypoints.length; i += 1) {
    assertFinite(waypoints[i].x, `waypoints[${i}].x`);
    assertFinite(waypoints[i].y, `waypoints[${i}].y`);
    if (waypoints[i].z !== undefined) {
      assertFinite(waypoints[i].z!, `waypoints[${i}].z`);
    }
  }

  const waypointZones: ('indoor' | 'outdoor')[] = waypoints.map((wp) =>
    classifyPoint(wp, wp.zoneHint),
  );

  if (waypoints.length < 2) {
    return {
      theme,
      segments: [],
      crossings: [],
      crossingCount: 0,
      isCrossBoundary: false,
      totalLengthM: 0,
      indoorLengthM: 0,
      transitionLengthM: 0,
      outdoorLengthM: 0,
      waypointZones,
    };
  }

  // Step 1: Split every consecutive waypoint leg at exact boundary intersections
  // so every atomic sub-leg lies strictly inside a single zone ('indoor' or 'outdoor').
  const atomicVertices: RouteSegmentPoint[] = [
    { x: waypoints[0].x, y: waypoints[0].y, z: waypoints[0].z ?? 0 },
  ];
  const atomicLegZones: ('indoor' | 'outdoor')[] = [];

  for (let i = 0; i < waypoints.length - 1; i += 1) {
    const a: RouteSegmentPoint = {
      x: waypoints[i].x,
      y: waypoints[i].y,
      z: waypoints[i].z ?? 0,
    };
    const b: RouteSegmentPoint = {
      x: waypoints[i + 1].x,
      y: waypoints[i + 1].y,
      z: waypoints[i + 1].z ?? 0,
    };
    const legLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (legLen < 1e-9) continue;

    const splitParams: number[] = [0, 1];

    if (polygons.length > 0) {
      for (const poly of polygons) {
        for (let e = 0; e < poly.length; e += 1) {
          const q1 = poly[e];
          const q2 = poly[(e + 1) % poly.length];
          const t = segmentIntersectionParam(a, b, q1, q2);
          if (t !== null) splitParams.push(t);
        }
      }
    } else if (typeof options?.classifyPoint === 'function') {
      // Sample along leg and binary-search each zone flip for arbitrary custom classifiers.
      const samples = Math.max(8, Math.ceil(legLen / 0.5));
      let prevZone = classifyPoint(a);
      for (let s = 1; s <= samples; s += 1) {
        const t1 = s / samples;
        const p1 = interpolatePoint3D(a, b, t1);
        const z1 = classifyPoint(p1);
        if (z1 !== prevZone) {
          let lo = (s - 1) / samples;
          let hi = t1;
          for (let iter = 0; iter < 24; iter += 1) {
            const mid = 0.5 * (lo + hi);
            if (classifyPoint(interpolatePoint3D(a, b, mid)) === prevZone) lo = mid;
            else hi = mid;
          }
          splitParams.push(0.5 * (lo + hi));
          prevZone = z1;
        }
      }
    } else if (waypointZones[i] !== waypointZones[i + 1]) {
      // Hint-only mode: snap crossing to a nearby doorway portal if present, else midpoint.
      const portalT = findPortalProjectionParamOnSegment(a, b, portals);
      splitParams.push(portalT ?? 0.5);
    }

    splitParams.sort((u, v) => u - v);
    const uniqueParams: number[] = [splitParams[0]];
    for (let k = 1; k < splitParams.length; k += 1) {
      if (splitParams[k] - uniqueParams[uniqueParams.length - 1] > 1e-7) {
        uniqueParams.push(splitParams[k]);
      }
    }

    for (let k = 0; k < uniqueParams.length - 1; k += 1) {
      const t0 = uniqueParams[k];
      const t1 = uniqueParams[k + 1];
      const endPt = interpolatePoint3D(a, b, t1);
      const midPt = interpolatePoint3D(a, b, 0.5 * (t0 + t1));

      let zone: 'indoor' | 'outdoor';
      if (hasGeometricMask) {
        zone = classifyPoint(midPt);
      } else if (waypointZones[i] === waypointZones[i + 1]) {
        zone = waypointZones[i];
      } else {
        zone = k === 0 ? waypointZones[i] : waypointZones[i + 1];
      }

      atomicVertices.push(endPt);
      atomicLegZones.push(zone);
    }
  }

  if (atomicLegZones.length === 0) {
    return {
      theme,
      segments: [],
      crossings: [],
      crossingCount: 0,
      isCrossBoundary: false,
      totalLengthM: 0,
      indoorLengthM: 0,
      transitionLengthM: 0,
      outdoorLengthM: 0,
      waypointZones,
    };
  }

  // Step 2: Build cumulative 2D planar arc-lengths along the atomic polyline.
  const cumDist: number[] = [0];
  for (let i = 0; i < atomicLegZones.length; i += 1) {
    const p0 = atomicVertices[i];
    const p1 = atomicVertices[i + 1];
    cumDist.push(cumDist[i] + Math.hypot(p1.x - p0.x, p1.y - p0.y));
  }
  const totalLengthM = cumDist[cumDist.length - 1];

  // Step 3: Detect exact boundary crossings where consecutive atomic leg zones differ.
  type RawCrossing = Readonly<{
    s: number;
    point: RouteSegmentPoint;
    direction: CrossingDirection;
    portal: DoorwayPortal | null;
    halfWidthM: number;
  }>;
  const rawCrossings: RawCrossing[] = [];

  for (let i = 1; i < atomicLegZones.length; i += 1) {
    const prevZone = atomicLegZones[i - 1];
    const nextZone = atomicLegZones[i];
    if (prevZone !== nextZone) {
      const pt = atomicVertices[i];
      const portal = findNearestPortal(pt, portals);
      const halfWidthM =
        portal?.transitionHalfWidthM !== undefined && Number.isFinite(portal.transitionHalfWidthM)
          ? Math.max(0, portal.transitionHalfWidthM)
          : defaultHalfWidth;
      rawCrossings.push({
        s: cumDist[i],
        point: pt,
        direction: prevZone === 'indoor' ? 'indoor_to_outdoor' : 'outdoor_to_indoor',
        portal,
        halfWidthM,
      });
    }
  }

  // Step 4: Partition [0, totalLengthM] into exact non-overlapping zone intervals
  // (carving out feathered doorway transition windows around each crossing).
  type IntervalSpec = Readonly<{
    zone: RouteZone;
    startS: number;
    endS: number;
    direction: CrossingDirection | null;
    portalId: string | null;
  }>;

  const intervals: IntervalSpec[] = [];
  if (rawCrossings.length === 0) {
    intervals.push({
      zone: atomicLegZones[0],
      startS: 0,
      endS: totalLengthM,
      direction: null,
      portalId: null,
    });
  } else {
    // Clamp each crossing's [a_j, b_j] against [0, totalLengthM] and neighbor midpoints.
    const transBounds: Array<{ a: number; b: number; crossing: RawCrossing }> = [];
    for (let j = 0; j < rawCrossings.length; j += 1) {
      const c = rawCrossings[j];
      const leftLimit = j === 0 ? 0 : 0.5 * (rawCrossings[j - 1].s + c.s);
      const rightLimit =
        j === rawCrossings.length - 1 ? totalLengthM : 0.5 * (c.s + rawCrossings[j + 1].s);
      const a = Math.max(leftLimit, c.s - c.halfWidthM);
      const b = Math.min(rightLimit, c.s + c.halfWidthM);
      transBounds.push({ a, b, crossing: c });
    }

    let cursor = 0;
    let currentZone: 'indoor' | 'outdoor' = atomicLegZones[0];
    for (const tb of transBounds) {
      if (tb.a - cursor > 1e-7) {
        intervals.push({
          zone: currentZone,
          startS: cursor,
          endS: tb.a,
          direction: null,
          portalId: null,
        });
      }
      if (tb.b - tb.a > 1e-7) {
        intervals.push({
          zone: 'transition',
          startS: tb.a,
          endS: tb.b,
          direction: tb.crossing.direction,
          portalId: tb.crossing.portal?.id ?? null,
        });
      }
      cursor = tb.b;
      currentZone = tb.crossing.direction === 'indoor_to_outdoor' ? 'outdoor' : 'indoor';
    }
    if (totalLengthM - cursor > 1e-7) {
      intervals.push({
        zone: currentZone,
        startS: cursor,
        endS: totalLengthM,
        direction: null,
        portalId: null,
      });
    }
  }

  // Step 5: Materialize colored segments and summary metrics.
  const segments: RouteSegment[] = [];
  let indoorLengthM = 0;
  let transitionLengthM = 0;
  let outdoorLengthM = 0;

  for (let idx = 0; idx < intervals.length; idx += 1) {
    const iv = intervals[idx];
    const lengthM = Math.max(0, iv.endS - iv.startS);
    const points = slicePolylineByArcLength(atomicVertices, cumDist, iv.startS, iv.endS);

    let color: string;
    let gradientStartColor: string;
    let gradientEndColor: string;

    if (iv.zone === 'indoor') {
      color = palette.indoorColor;
      gradientStartColor = palette.indoorColor;
      gradientEndColor = palette.indoorColor;
      indoorLengthM += lengthM;
    } else if (iv.zone === 'outdoor') {
      color = palette.outdoorColor;
      gradientStartColor = palette.outdoorColor;
      gradientEndColor = palette.outdoorColor;
      outdoorLengthM += lengthM;
    } else {
      color = palette.transitionColor;
      if (iv.direction === 'outdoor_to_indoor') {
        gradientStartColor = palette.outdoorColor;
        gradientEndColor = palette.indoorColor;
      } else {
        gradientStartColor = palette.indoorColor;
        gradientEndColor = palette.outdoorColor;
      }
      transitionLengthM += lengthM;
    }

    segments.push({
      index: idx,
      zone: iv.zone,
      label: zoneLabel(iv.zone),
      points,
      startDistanceM: iv.startS,
      endDistanceM: iv.endS,
      lengthM,
      color,
      gradientStartColor,
      gradientEndColor,
      strokeWidthPx: palette.strokeWidthPx,
      casingColor: palette.casingColor,
      casingWidthPx: palette.casingWidthPx,
      direction: iv.direction,
      portalId: iv.portalId,
    });
  }

  const crossings: RouteCrossing[] = rawCrossings.map((c) => ({
    x: c.point.x,
    y: c.point.y,
    z: c.point.z,
    distanceAlongRouteM: c.s,
    direction: c.direction,
    nearestPortalId: c.portal?.id ?? null,
    portalLabel: c.portal?.label ?? null,
  }));

  return {
    theme,
    segments,
    crossings,
    crossingCount: crossings.length,
    isCrossBoundary: crossings.length > 0,
    totalLengthM,
    indoorLengthM,
    transitionLengthM,
    outdoorLengthM,
    waypointZones,
  };
}
