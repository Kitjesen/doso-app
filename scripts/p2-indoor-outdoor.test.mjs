import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  DEFAULT_INDOOR_OUTDOOR_ARBITER_CONFIG,
  IndoorOutdoorArbiter,
  ROUTE_COLOR_PALETTES,
  computeWgs84CurvatureRadii,
  createGeoRigidAnchorFromMeta,
  createIndoorOutdoorArbiterState,
  ecefToWgs84,
  enuHeadingToMapHeading,
  enuTangentApproxToWgs84,
  enuToMap2D,
  enuToMap3D,
  enuToWgs84,
  evaluateGnssConfidence,
  gcj02ToWgs84,
  getRouteColorPalette,
  isPointInPolygon2D,
  mapHeadingToEnuHeading,
  mapToEnu2D,
  mapToEnu3D,
  mapToWgs84,
  normalizeAngleRad,
  segmentCrossBoundaryRoute,
  solveDoorwayGeoAnchor,
  solveRigidAnchor2D,
  stepIndoorOutdoorArbiter,
  wgs84ToEcef,
  wgs84ToEnu,
  wgs84ToEnuTangentApprox,
  wgs84ToGcj02,
  wgs84ToMap,
} from '../src/features/control/indoorOutdoorFrame.ts';

const ONE_MM = 1e-3;

function ecefDistanceM(a, b) {
  const pa = wgs84ToEcef(a);
  const pb = wgs84ToEcef(b);
  return Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
}

// ---------------------------------------------------------------------------
// 1. WGS84 <-> ENU Precision & Ellipsoid Roundtrip Tests
// ---------------------------------------------------------------------------

describe('WGS84 <-> Local ENU ellipsoid conversions', () => {
  test('WGS84 -> ENU -> WGS84 roundtrip error stays far below 1 mm across global origins and 50 km span', () => {
    const origins = [
      { name: 'Hangzhou campus', lat: 30.274085, lon: 120.15507, alt: 18.4 },
      { name: 'Beijing park', lat: 39.984154, lon: 116.30749, alt: 52.0 },
      { name: 'Shenzhen plaza', lat: 22.543096, lon: 114.057865, alt: 12.6 },
      { name: 'Equator', lat: 0.0, lon: 0.0, alt: 0.0 },
      { name: 'Southern hemisphere', lat: -33.86882, lon: 151.209295, alt: 45.2 },
      { name: 'High Arctic latitude', lat: 78.223172, lon: 15.626723, alt: 120.0 },
      { name: 'Antimeridian east', lat: 18.123456, lon: 179.995, alt: 25.0 },
    ];

    const enuSamples = [
      { east: 0, north: 0, up: 0 },
      { east: 0.5, north: -0.75, up: 0.12 },
      { east: 125.432, north: 342.891, up: 6.75 },
      { east: -2_500.0, north: 1_850.5, up: -35.2 },
      { east: 35_000.0, north: -35_000.0, up: 420.0 },
    ];

    for (const origin of origins) {
      for (const enu of enuSamples) {
        const wgs = enuToWgs84(enu, origin);
        const enuBack = wgs84ToEnu(wgs, origin);
        const enuErrM = Math.hypot(
          enuBack.east - enu.east,
          enuBack.north - enu.north,
          enuBack.up - enu.up,
        );
        assert.ok(
          enuErrM < ONE_MM,
          `${origin.name} ENU->WGS84->ENU error ${enuErrM} m exceeded 1 mm`,
        );
        assert.ok(enuErrM < 1e-6, `${origin.name} expected sub-micrometer error, got ${enuErrM} m`);

        const wgsBack = enuToWgs84(enuBack, origin);
        const geoErrM = ecefDistanceM(wgs, wgsBack);
        assert.ok(
          geoErrM < ONE_MM,
          `${origin.name} WGS84->ENU->WGS84 error ${geoErrM} m exceeded 1 mm`,
        );
      }
    }
  });

  test('antimeridian crossing preserves continuous local ENU displacement and <1 mm roundtrip', () => {
    const origin = { lat: 10.5, lon: 179.999, alt: 15.0 };
    const eastAcrossDateLine = { lat: 10.5, lon: -179.999, alt: 15.0 };
    const enu = wgs84ToEnu(eastAcrossDateLine, origin);
    // 0.002 deg longitude at lat 10.5 deg is ~219 m east.
    assert.ok(enu.east > 210 && enu.east < 230, `unexpected east displacement ${enu.east}`);
    assert.ok(Math.abs(enu.north) < 0.01);
    const recovered = enuToWgs84(enu, origin);
    assert.ok(ecefDistanceM(eastAcrossDateLine, recovered) < 1e-6);
  });

  test('polar coordinates avoid division-by-zero singularities in ECEF <-> WGS84', () => {
    const northPole = { lat: 90, lon: 0, alt: 12.5 };
    const southPole = { lat: -90, lon: 0, alt: -5.25 };
    for (const pole of [northPole, southPole]) {
      const ecef = wgs84ToEcef(pole);
      const back = ecefToWgs84(ecef);
      assert.ok(Math.abs(back.lat - pole.lat) < 1e-12);
      assert.ok(Math.abs(back.alt - pole.alt) < 1e-6);
    }
  });

  test('exact WGS84->ENU agrees with local ellipsoid curvature derivatives and tangent approx at campus range', () => {
    const origin = { lat: 30.274085, lon: 120.15507, alt: 20.0 };
    const radii = computeWgs84CurvatureRadii(origin.lat);
    assert.ok(radii.primeVerticalRadiusM > 6_380_000 && radii.primeVerticalRadiusM < 6_390_000);
    assert.ok(radii.meridionalRadiusM > 6_350_000 && radii.meridionalRadiusM < 6_360_000);

    const target = {
      lat: origin.lat + 50 / radii.metersPerDegLat,
      lon: origin.lon + 80 / radii.metersPerDegLon,
      alt: origin.alt + 3.5,
    };

    const exact = wgs84ToEnu(target, origin);
    const approx = wgs84ToEnuTangentApprox(target, origin);
    // Horizontally within < 0.5 mm at ~94 m distance.
    assert.ok(Math.hypot(exact.east - approx.east, exact.north - approx.north) < 5e-4);
    // Exact captures earth curvature drop -d^2 / (2R) ~= -0.7 mm while approx keeps exact dAlt.
    const expectedCurvatureDrop = -(50 * 50 + 80 * 80) / (2 * radii.primeVerticalRadiusM);
    assert.ok(Math.abs(exact.up - (3.5 + expectedCurvatureDrop)) < 5e-5);

    const approxBack = enuTangentApproxToWgs84(approx, origin);
    assert.ok(ecefDistanceM(target, approxBack) < ONE_MM);
  });

  test('WGS84 <-> GCJ-02 roundtrip stays below 1 mm in China and passes through outside China', () => {
    const hz = { lat: 30.274085, lon: 120.15507, alt: 15.0 };
    const gcj = wgs84ToGcj02(hz);
    assert.ok(ecefDistanceM(hz, gcj) > 50, 'GCJ-02 offset in China should be non-trivial');
    const back = gcj02ToWgs84(gcj);
    assert.ok(ecefDistanceM(hz, back) < ONE_MM, 'GCJ-02 inverse must stay < 1 mm');

    const zurich = { lat: 47.376887, lon: 8.541694, alt: 408.0 };
    assert.deepEqual(wgs84ToGcj02(zurich), zurich);
    assert.deepEqual(gcj02ToWgs84(zurich), zurich);
  });

  test('rejects invalid WGS84 inputs cleanly', () => {
    const valid = { lat: 30, lon: 120, alt: 0 };
    assert.throws(() => wgs84ToEnu({ lat: 91, lon: 120, alt: 0 }, valid), RangeError);
    assert.throws(() => wgs84ToEnu({ lat: NaN, lon: 120, alt: 0 }, valid), RangeError);
    assert.throws(() => enuToWgs84({ east: Infinity, north: 0, up: 0 }, valid), RangeError);
  });
});

// ---------------------------------------------------------------------------
// 2. Doorway Rigid Anchor Calibration (Map <-> ENU, RigidAnchor2D)
// ---------------------------------------------------------------------------

describe('Doorway RigidAnchor2D calibration solver', () => {
  test('recovers exact planar translation, yaw, and zOffset from 2 doorway control points', () => {
    const trueYaw = (37.5 * Math.PI) / 180;
    const trueTx = 124.58;
    const trueTy = -63.22;
    const trueZOffset = 14.35;

    const mapPts = [
      { x: 18.0, y: 5.5, z: 0.2 },
      { x: 24.0, y: 11.5, z: 0.4 },
    ];
    const pairs = mapPts.map((p) => ({
      map: p,
      enu: {
        east: Math.cos(trueYaw) * p.x - Math.sin(trueYaw) * p.y + trueTx,
        north: Math.sin(trueYaw) * p.x + Math.cos(trueYaw) * p.y + trueTy,
        up: p.z + trueZOffset,
      },
    }));

    const result = solveRigidAnchor2D(pairs);
    assert.equal(result.quality, 'good');
    assert.equal(result.anchor.pointCount, 2);
    assert.ok(Math.abs(normalizeAngleRad(result.anchor.yawRad - trueYaw)) < 1e-11);
    assert.ok(Math.abs(result.anchor.translationEastM - trueTx) < 1e-11);
    assert.ok(Math.abs(result.anchor.translationNorthM - trueTy) < 1e-11);
    assert.ok(Math.abs(result.anchor.zOffsetM - trueZOffset) < 1e-11);
    assert.ok(result.anchor.rmseM < 1e-11);
    assert.ok(Math.abs(result.anchor.scaleRatio - 1) < 1e-11);

    // Check forward/inverse roundtrip & heading conversion.
    const testMapPt = { x: -12.4, y: 48.7, z: 2.15 };
    const enuPt = mapToEnu3D(testMapPt, result.anchor);
    const mapBack = enuToMap3D(enuPt, result.anchor);
    assert.ok(
      Math.hypot(mapBack.x - testMapPt.x, mapBack.y - testMapPt.y, mapBack.z - testMapPt.z) < 1e-11,
    );

    const enuYaw = mapHeadingToEnuHeading(1.2, result.anchor);
    const mapYawBack = enuHeadingToMapHeading(enuYaw, result.anchor);
    assert.ok(Math.abs(normalizeAngleRad(mapYawBack - 1.2)) < 1e-12);
  });

  test('fits multi-point doorway calibration accurately under centimeter RTK noise and wraps yaw near +/-PI', () => {
    const trueYaw = (-178.4 * Math.PI) / 180;
    const trueTx = -42.1;
    const trueTy = 88.7;
    const noises = [
      [0.012, -0.008],
      [-0.01, 0.014],
      [0.006, 0.009],
      [-0.015, -0.005],
      [0.008, -0.011],
    ];
    const mapPts = [
      { x: 0, y: 0 },
      { x: 6, y: 0 },
      { x: 12, y: 2 },
      { x: 14, y: 8 },
      { x: 8, y: 10 },
    ];
    const pairs = mapPts.map((p, idx) => ({
      map: p,
      enu: {
        east: Math.cos(trueYaw) * p.x - Math.sin(trueYaw) * p.y + trueTx + noises[idx][0],
        north: Math.sin(trueYaw) * p.x + Math.cos(trueYaw) * p.y + trueTy + noises[idx][1],
      },
    }));

    const fit = solveRigidAnchor2D(pairs);
    assert.equal(fit.quality, 'good');
    assert.ok(fit.anchor.rmseM < 0.02, `expected rmse < 2cm, got ${fit.anchor.rmseM}`);
    assert.ok(fit.anchor.maxResidualM < 0.03);
    assert.ok(Math.abs(normalizeAngleRad(fit.anchor.yawRad - trueYaw)) < 0.003);
    assert.ok(Math.abs(fit.anchor.translationEastM - trueTx) < 0.02);
    assert.ok(Math.abs(fit.anchor.translationNorthM - trueTy) < 0.02);
    // Proper SO(2) rotation determinant invariant: cos^2 + sin^2 === 1.
    assert.ok(Math.abs(fit.anchor.cosYaw ** 2 + fit.anchor.sinYaw ** 2 - 1) < 1e-12);
  });

  test('weights high-confidence RTK_FIXED control points over noisy low-weight points', () => {
    const trueYaw = 0.6;
    const trueTx = 10;
    const trueTy = -5;
    const makePair = (x, y, errE, errN, weight) => ({
      map: { x, y },
      enu: {
        east: Math.cos(trueYaw) * x - Math.sin(trueYaw) * y + trueTx + errE,
        north: Math.sin(trueYaw) * x + Math.cos(trueYaw) * y + trueTy + errN,
      },
      weight,
    });

    const pairsUnweighted = [
      makePair(0, 0, 0, 0, 1),
      makePair(10, 0, 0, 0, 1),
      makePair(10, 10, 0, 0, 1),
      makePair(0, 10, 0.8, -0.6, 1), // noisy RTK_FLOAT corner
    ];
    const pairsWeighted = pairsUnweighted.map((p, i) => ({
      ...p,
      weight: i === 3 ? 0.05 : 10,
    }));

    const unweighted = solveRigidAnchor2D(pairsUnweighted);
    const weighted = solveRigidAnchor2D(pairsWeighted);
    const yawErrUnweighted = Math.abs(normalizeAngleRad(unweighted.anchor.yawRad - trueYaw));
    const yawErrWeighted = Math.abs(normalizeAngleRad(weighted.anchor.yawRad - trueYaw));
    assert.ok(
      yawErrWeighted < yawErrUnweighted * 0.1,
      `weighted yaw err ${yawErrWeighted} should be much smaller than unweighted ${yawErrUnweighted}`,
    );
  });

  test('full doorway geo-anchor calibration Map <-> WGS84 roundtrips within < 1 mm', () => {
    const origin = { lat: 30.274085, lon: 120.15507, alt: 16.0 };
    const trueYaw = (-48.2 * Math.PI) / 180;
    const trueTx = 31.5;
    const trueTy = -18.25;

    const mapControlPts = [
      { x: 19.5, y: 6.0, z: 0.0 },
      { x: 20.5, y: 12.0, z: 0.1 },
      { x: 28.0, y: 9.0, z: -0.2 },
    ];
    const geoPairs = mapControlPts.map((pt) => {
      const enu = {
        east: Math.cos(trueYaw) * pt.x - Math.sin(trueYaw) * pt.y + trueTx,
        north: Math.sin(trueYaw) * pt.x + Math.cos(trueYaw) * pt.y + trueTy,
        up: pt.z + 1.2,
      };
      return { map: pt, wgs84: enuToWgs84(enu, origin) };
    });

    const { geoAnchor, fit } = solveDoorwayGeoAnchor(origin, geoPairs);
    assert.equal(fit.quality, 'good');
    assert.ok(fit.anchor.rmseM < 1e-6);

    const queryMap = { x: 45.2, y: -14.8, z: 1.5 };
    const wgs = mapToWgs84(queryMap, geoAnchor);
    const mapBack = wgs84ToMap(wgs, geoAnchor);
    const errM = Math.hypot(
      mapBack.x - queryMap.x,
      mapBack.y - queryMap.y,
      mapBack.z - queryMap.z,
    );
    assert.ok(errM < ONE_MM, `Map -> WGS84 -> Map error ${errM} m exceeded 1 mm`);
    assert.ok(errM < 1e-6);

    // Check map_meta.json geo_anchor interop helper.
    const metaAnchor = createGeoRigidAnchorFromMeta({
      lat0: origin.lat,
      lon0: origin.lon,
      alt0: origin.alt,
      yaw_enu_to_map: 0.75,
      translationMapX: 4.0,
      translationMapY: -2.0,
    });
    const pt = { x: 10, y: 5, z: 0.5 };
    const metaBack = wgs84ToMap(mapToWgs84(pt, metaAnchor), metaAnchor);
    assert.ok(Math.hypot(metaBack.x - pt.x, metaBack.y - pt.y, metaBack.z - pt.z) < 1e-6);
    const enu2 = mapToEnu2D({ x: 4.0, y: -2.0 }, metaAnchor.rigid);
    assert.ok(Math.hypot(enu2.east, enu2.north) < 1e-12);
    const back2 = enuToMap2D(enu2, metaAnchor.rigid);
    assert.ok(Math.hypot(back2.x - 4.0, back2.y - -2.0) < 1e-12);
  });

  test('rejects insufficient, coincident, or degenerate control points', () => {
    assert.throws(
      () => solveRigidAnchor2D([{ map: { x: 0, y: 0 }, enu: { east: 0, north: 0 } }]),
      RangeError,
    );
    assert.throws(
      () =>
        solveRigidAnchor2D([
          { map: { x: 1, y: 2 }, enu: { east: 3, north: 4 } },
          { map: { x: 1, y: 2 }, enu: { east: 5, north: 6 } },
        ]),
      RangeError,
    );
    assert.throws(
      () =>
        solveRigidAnchor2D([
          { map: { x: 0, y: 0 }, enu: { east: 5, north: 5 } },
          { map: { x: 5, y: 0 }, enu: { east: 5, north: 5 } },
        ]),
      RangeError,
    );
    assert.throws(
      () =>
        solveRigidAnchor2D([
          { map: { x: 0, y: 0 }, enu: { east: 0, north: 0 }, weight: 0 },
          { map: { x: 5, y: 0 }, enu: { east: 5, north: 0 }, weight: 1 },
        ]),
      RangeError,
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Hysteresis Indoor / Transition / Outdoor State Arbiter Tests
// ---------------------------------------------------------------------------

describe('Hysteresis Indoor/Transition/Outdoor state arbiter', () => {
  const INDOOR_OBS = {
    pointCloudDegeneracy: 0.12,
    occlusionRate: 0.88,
    rtkAccuracyM: 3.5,
    rtkFixType: 'none',
    satellites: 3,
    hdop: 5.2,
  };

  const OUTDOOR_OBS = {
    pointCloudDegeneracy: 0.70,
    occlusionRate: 0.12,
    rtkAccuracyM: 0.03,
    rtkFixType: 'rtk_fixed',
    satellites: 16,
    hdop: 0.85,
  };

  test('executes smooth indoor -> transition_out -> outdoor and outdoor -> transition_in -> indoor cycles', () => {
    const arbiter = new IndoorOutdoorArbiter('indoor', undefined, 0);
    assert.equal(arbiter.getState().mode, 'indoor');
    assert.equal(arbiter.getState().statusLabel, '室内 · 点云');
    assert.equal(arbiter.getState().gnssFusionWeight, 0);
    assert.equal(arbiter.getState().lidarClipRangeM, 20);

    // Sustained outdoor observations at 10 Hz (100 ms steps).
    let t = 0;
    let enteredTransOut = false;
    let switchedOutdoor = false;
    let prevWeight = 0;
    let maxSingleStepJump = 0;

    for (let i = 0; i < 45; i += 1) {
      t += 100;
      const res = arbiter.step({ timestampMs: t, ...OUTDOOR_OBS });
      const jump = Math.abs(res.state.gnssFusionWeight - prevWeight);
      if (jump > maxSingleStepJump) maxSingleStepJump = jump;
      prevWeight = res.state.gnssFusionWeight;

      if (res.event === 'entering_outdoor_transition') {
        enteredTransOut = true;
        assert.equal(t, DEFAULT_INDOOR_OUTDOOR_ARBITER_CONFIG.toOutdoorDwellMs);
        assert.equal(res.state.domain, 'transition');
        assert.equal(res.state.statusLabel, '室内外过渡');
      }
      if (res.event === 'switched_to_outdoor') {
        switchedOutdoor = true;
        assert.equal(res.toastLabel, '切至室外');
        assert.equal(res.state.mode, 'outdoor');
        assert.equal(res.state.domain, 'outdoor');
        assert.equal(res.state.statusLabel, '室外 · 卫星优');
        assert.equal(res.state.recommendedGridScaleM, 5);
        assert.ok(Math.abs(res.state.gnssFusionWeight - 0.85) < 1e-9);
        assert.ok(Math.abs(res.state.lidarClipRangeM - 45) < 1e-9);
      }
    }

    assert.equal(enteredTransOut, true);
    assert.equal(switchedOutdoor, true);
    // Cosine blend over 2000 ms (max derivative pi/2 * 0.85 / 20 = 0.067 per 100 ms): no abrupt step.
    assert.ok(maxSingleStepJump < 0.08, `weight jump ${maxSingleStepJump} was not smooth`);

    // Wait past post-switch cooldown (1500 ms), then walk back indoors.
    for (let i = 0; i < 16; i += 1) {
      t += 100;
      arbiter.step({ timestampMs: t, ...OUTDOOR_OBS });
    }

    let enteredTransIn = false;
    let switchedIndoor = false;
    let maxIndoorStepJump = 0;
    prevWeight = arbiter.getState().gnssFusionWeight;

    for (let i = 0; i < 35; i += 1) {
      t += 100;
      const res = arbiter.step({ timestampMs: t, ...INDOOR_OBS });
      const jump = Math.abs(res.state.gnssFusionWeight - prevWeight);
      if (jump > maxIndoorStepJump) maxIndoorStepJump = jump;
      prevWeight = res.state.gnssFusionWeight;

      if (res.event === 'entering_indoor_transition') {
        enteredTransIn = true;
        assert.equal(res.state.domain, 'transition');
        assert.equal(res.state.statusLabel, '室内外过渡');
      }
      if (res.event === 'switched_to_indoor') {
        switchedIndoor = true;
        assert.equal(res.toastLabel, '切至室内');
        assert.equal(res.state.mode, 'indoor');
        assert.equal(res.state.gnssFusionWeight, 0);
        assert.equal(res.state.lidarClipRangeM, 20);
        assert.equal(res.state.statusLabel, '室内 · 点云');
      }
    }

    assert.equal(enteredTransIn, true);
    assert.equal(switchedIndoor, true);
    assert.ok(maxIndoorStepJump < 0.1, `indoor ramp jump ${maxIndoorStepJump} too large`);
    assert.equal(arbiter.getState().switchCount, 2);
  });

  test('prevents doorway chatter under 20 seconds of oscillating multipath and deadband signals', () => {
    const indoorArbiter = new IndoorOutdoorArbiter('indoor', undefined, 0);
    const outdoorArbiter = new IndoorOutdoorArbiter('outdoor', undefined, 0);

    // 1. Ambiguous doorway deadband signals (occlusion 0.56, rtk 0.45 m, degeneracy 0.45)
    for (let t = 100; t <= 10_000; t += 100) {
      const doorwayObs = {
        timestampMs: t,
        pointCloudDegeneracy: 0.45 + 0.08 * Math.sin(t / 300),
        occlusionRate: 0.56 + 0.05 * Math.cos(t / 250),
        rtkAccuracyM: 0.48 + 0.15 * Math.sin(t / 180),
        rtkFixType: 'rtk_float',
        satellites: 10,
        hdop: 1.6,
      };
      const r1 = indoorArbiter.step(doorwayObs);
      const r2 = outdoorArbiter.step(doorwayObs);
      assert.equal(r1.state.mode, 'indoor');
      assert.equal(r2.state.mode, 'outdoor');
    }

    // 2. Hard alternating 300 ms bursts of outdoor vs indoor signals at doorway threshold
    for (let step = 0; step < 100; step += 1) {
      const t = 10_100 + step * 100;
      const burstOutdoor = Math.floor(step / 3) % 2 === 0;
      const obs = { timestampMs: t, ...(burstOutdoor ? OUTDOOR_OBS : INDOOR_OBS) };
      indoorArbiter.step(obs);
      outdoorArbiter.step(obs);
    }

    assert.equal(indoorArbiter.getState().mode, 'indoor');
    assert.equal(indoorArbiter.getState().switchCount, 0);
    assert.equal(outdoorArbiter.getState().mode, 'outdoor');
    assert.equal(outdoorArbiter.getState().switchCount, 0);
  });

  test('guards against false outdoor trigger in degenerate indoor corridors and beside glass windows', () => {
    const arbiter = new IndoorOutdoorArbiter('indoor', undefined, 0);
    let t = 0;

    // Degenerate featureless indoor corridor: very high degeneracy, roofed occlusion, no RTK.
    for (let i = 0; i < 40; i += 1) {
      t += 100;
      const res = arbiter.step({
        timestampMs: t,
        pointCloudDegeneracy: 0.88,
        occlusionRate: 0.85,
        rtkAccuracyM: 2.8,
        rtkFixType: 'spp',
      });
      assert.equal(res.state.mode, 'indoor');
    }

    // Next to indoor glass curtain wall: stray RTK fix leaks in, but ceiling & walls remain present.
    for (let i = 0; i < 40; i += 1) {
      t += 100;
      const res = arbiter.step({
        timestampMs: t,
        pointCloudDegeneracy: 0.15,
        occlusionRate: 0.72,
        rtkAccuracyM: 0.12,
        rtkFixType: 'rtk_fixed',
        satellites: 13,
      });
      assert.equal(res.state.mode, 'indoor');
    }
  });

  test('handles mid-transition doorway turnaround continuously without GNSS weight step jumps', () => {
    let state = createIndoorOutdoorArbiterState('indoor', 0);
    let t = 0;

    // Trigger transition_out and progress halfway (~1000 ms into 2000 ms ramp).
    for (let i = 0; i < 25; i += 1) {
      t += 100;
      state = stepIndoorOutdoorArbiter(state, { timestampMs: t, ...OUTDOOR_OBS }).state;
    }
    assert.equal(state.mode, 'transition_out');
    const midWeight = state.gnssFusionWeight;
    assert.ok(midWeight > 0.3 && midWeight < 0.6, `expected midpoint weight, got ${midWeight}`);

    // Robot turns back inside: after abortTransitionDwellMs (600 ms), reverses into transition_in
    // starting smoothly from current weight (no step jump).
    let aborted = false;
    let prevWeight = midWeight;
    for (let i = 0; i < 30; i += 1) {
      t += 100;
      const res = stepIndoorOutdoorArbiter(state, { timestampMs: t, ...INDOOR_OBS });
      const jump = Math.abs(res.state.gnssFusionWeight - prevWeight);
      assert.ok(jump < 0.12, `unexpected weight discontinuity ${jump} during turnaround`);
      prevWeight = res.state.gnssFusionWeight;
      state = res.state;
      if (res.event === 'aborted_to_indoor') aborted = true;
    }

    assert.equal(aborted, true);
    assert.equal(state.mode, 'indoor');
    assert.equal(state.gnssFusionWeight, 0);
  });

  test('shows concise 卫星弱 outdoors during open-sky temporary GNSS dip without falsely switching indoor', () => {
    const arbiter = new IndoorOutdoorArbiter('outdoor', undefined, 0);
    assert.ok(evaluateGnssConfidence(OUTDOOR_OBS) > 0.9);
    assert.ok(evaluateGnssConfidence(INDOOR_OBS) === 0);

    for (let t = 100; t <= 3_000; t += 100) {
      const res = arbiter.step({
        timestampMs: t,
        pointCloudDegeneracy: 0.78,
        occlusionRate: 0.10,
        rtkAccuracyM: 1.35,
        rtkFixType: 'spp',
        satellites: 7,
        hdop: 2.6,
      });
      assert.equal(res.state.mode, 'outdoor');
      assert.equal(res.state.satelliteWeak, true);
      assert.equal(res.state.statusLabel, '卫星弱');
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Cross-Boundary Multi-Waypoint Route Automatic Segmenter & Colorizer
// ---------------------------------------------------------------------------

describe('Cross-boundary multi-waypoint route segmenter & colorizer', () => {
  const BUILDING_POLY = [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 20, y: 15 },
    { x: 0, y: 15 },
  ];

  test('splits indoor -> doorway -> outdoor route with exact 1.2 m transition blend and darkGlass colors', () => {
    assert.equal(isPointInPolygon2D({ x: 5, y: 7.5 }, BUILDING_POLY), true);
    assert.equal(isPointInPolygon2D({ x: 20, y: 7.5 }, BUILDING_POLY), true);
    assert.equal(isPointInPolygon2D({ x: 35, y: 7.5 }, BUILDING_POLY), false);

    const route = segmentCrossBoundaryRoute(
      [
        { id: 'wp1', label: '前台', x: 5, y: 7.5, z: 0 },
        { id: 'wp2', label: '门厅', x: 16, y: 7.5, z: 0 },
        { id: 'wp3', label: '南门广场', x: 35, y: 7.5, z: 0.3 },
        { id: 'wp4', label: '广场东角', x: 35, y: 17.5, z: 0.3 },
      ],
      {
        indoorPolygons: [BUILDING_POLY],
        portals: [{ id: 'portal-south', label: '南门出入口', x: 20, y: 7.5 }],
        theme: 'darkGlass',
        transitionHalfWidthM: 0.6,
      },
    );

    assert.equal(route.isCrossBoundary, true);
    assert.equal(route.crossingCount, 1);
    assert.equal(route.segments.length, 3);
    assert.deepEqual(route.waypointZones, ['indoor', 'indoor', 'outdoor', 'outdoor']);

    const [segIn, segTrans, segOut] = route.segments;
    assert.equal(segIn.zone, 'indoor');
    assert.equal(segIn.label, '室内段');
    assert.equal(segIn.color, ROUTE_COLOR_PALETTES.darkGlass.indoorColor);
    assert.ok(Math.abs(segIn.lengthM - 14.4) < 1e-6);

    assert.equal(segTrans.zone, 'transition');
    assert.equal(segTrans.label, '过渡段');
    assert.equal(segTrans.color, ROUTE_COLOR_PALETTES.darkGlass.transitionColor);
    assert.equal(segTrans.gradientStartColor, '#34D399');
    assert.equal(segTrans.gradientEndColor, '#3E6AE1');
    assert.equal(segTrans.direction, 'indoor_to_outdoor');
    assert.equal(segTrans.portalId, 'portal-south');
    assert.ok(Math.abs(segTrans.lengthM - 1.2) < 1e-6);

    assert.equal(segOut.zone, 'outdoor');
    assert.equal(segOut.label, '室外段');
    assert.equal(segOut.color, ROUTE_COLOR_PALETTES.darkGlass.outdoorColor);
    assert.ok(Math.abs(segOut.lengthM - 24.4) < 1e-6);

    // Exact crossing position & length conservation.
    assert.ok(Math.abs(route.crossings[0].x - 20) < 1e-9);
    assert.ok(Math.abs(route.crossings[0].y - 7.5) < 1e-9);
    assert.equal(route.crossings[0].nearestPortalId, 'portal-south');
    assert.ok(
      Math.abs(
        route.indoorLengthM + route.transitionLengthM + route.outdoorLengthM - route.totalLengthM,
      ) < 1e-9,
    );
    assert.ok(Math.abs(route.totalLengthM - 40.0) < 1e-9);

    // Endpoint continuity between adjacent segments (no visual cracks).
    const lastIn = segIn.points[segIn.points.length - 1];
    const firstTrans = segTrans.points[0];
    const lastTrans = segTrans.points[segTrans.points.length - 1];
    const firstOut = segOut.points[0];
    assert.ok(Math.hypot(lastIn.x - firstTrans.x, lastIn.y - firstTrans.y) < 1e-9);
    assert.ok(Math.hypot(lastTrans.x - firstOut.x, lastTrans.y - firstOut.y) < 1e-9);
  });

  test('handles multi-crossing building A -> courtyard -> building B with daylightHighContrast styling', () => {
    const buildingA = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    const buildingB = [
      { x: 25, y: 0 },
      { x: 35, y: 0 },
      { x: 35, y: 10 },
      { x: 25, y: 10 },
    ];

    const route = segmentCrossBoundaryRoute(
      [
        { x: 2, y: 5 },
        { x: 33, y: 5 },
      ],
      {
        indoorPolygons: [buildingA, buildingB],
        theme: 'daylightHighContrast',
        transitionHalfWidthM: 0.6,
      },
    );

    const palette = getRouteColorPalette('daylightHighContrast');
    assert.equal(route.crossingCount, 2);
    assert.deepEqual(
      route.segments.map((s) => s.zone),
      ['indoor', 'transition', 'outdoor', 'transition', 'indoor'],
    );
    assert.equal(route.segments[0].color, palette.indoorColor);
    assert.equal(route.segments[0].strokeWidthPx, 5.0);
    assert.equal(route.segments[0].casingColor, '#09090B');
    assert.equal(route.segments[0].casingWidthPx, 2.0);
    assert.equal(route.segments[1].gradientStartColor, palette.indoorColor);
    assert.equal(route.segments[1].gradientEndColor, palette.outdoorColor);
    assert.equal(route.segments[3].gradientStartColor, palette.outdoorColor);
    assert.equal(route.segments[3].gradientEndColor, palette.indoorColor);
    assert.ok(Math.abs(route.totalLengthM - 31.0) < 1e-9);
    assert.ok(
      Math.abs(
        route.indoorLengthM + route.transitionLengthM + route.outdoorLengthM - route.totalLengthM,
      ) < 1e-9,
    );
  });

  test('supports sharp binary split (transitionHalfWidthM = 0), pure routes, hint-only portals, and short legs', () => {
    const sharp = segmentCrossBoundaryRoute(
      [
        { x: 5, y: 5 },
        { x: 25, y: 5 },
      ],
      {
        indoorBounds: { minX: 0, maxX: 20, minY: 0, maxY: 10 },
        transitionHalfWidthM: 0,
      },
    );
    assert.deepEqual(
      sharp.segments.map((s) => s.zone),
      ['indoor', 'outdoor'],
    );
    assert.equal(sharp.transitionLengthM, 0);
    assert.ok(Math.abs(sharp.indoorLengthM - 15) < 1e-9);
    assert.ok(Math.abs(sharp.outdoorLengthM - 5) < 1e-9);

    // Pure indoor route
    const pureIn = segmentCrossBoundaryRoute(
      [
        { x: 2, y: 2 },
        { x: 8, y: 2 },
        { x: 8, y: 8 },
      ],
      { indoorBounds: { minX: 0, maxX: 20, minY: 0, maxY: 15 } },
    );
    assert.equal(pureIn.isCrossBoundary, false);
    assert.equal(pureIn.segments.length, 1);
    assert.equal(pureIn.segments[0].zone, 'indoor');

    // Hint-only mode snaps to doorway portal
    const hintRoute = segmentCrossBoundaryRoute(
      [
        { x: 0, y: 0, zoneHint: 'indoor' },
        { x: 10, y: 0, zoneHint: 'outdoor' },
      ],
      {
        portals: [{ id: 'gate-1', x: 7, y: 0.2, matchRadiusM: 2.0 }],
        transitionHalfWidthM: 0.5,
      },
    );
    assert.equal(hintRoute.crossingCount, 1);
    assert.ok(Math.abs(hintRoute.crossings[0].x - 7) < 1e-6);
    assert.equal(hintRoute.crossings[0].nearestPortalId, 'gate-1');

    // Very short leg (0.8 m) with 0.6 m transition half-width clamps cleanly without negative length
    const shortLeg = segmentCrossBoundaryRoute(
      [
        { x: 19.6, y: 5 },
        { x: 20.4, y: 5 },
      ],
      {
        indoorBounds: { minX: 0, maxX: 20, minY: 0, maxY: 10 },
        transitionHalfWidthM: 0.6,
      },
    );
    assert.equal(shortLeg.crossingCount, 1);
    assert.equal(shortLeg.segments.length, 1);
    assert.equal(shortLeg.segments[0].zone, 'transition');
    assert.ok(Math.abs(shortLeg.segments[0].lengthM - 0.8) < 1e-9);

    // Empty and single-waypoint routes
    assert.equal(segmentCrossBoundaryRoute([]).segments.length, 0);
    assert.equal(segmentCrossBoundaryRoute([{ x: 1, y: 1 }]).segments.length, 0);
  });
});
