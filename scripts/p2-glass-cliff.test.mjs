import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

import {
  NEARFIELD_SECTOR_COUNT,
  angleDegToSectorId,
  buildNearFieldRadarDisplayModel,
  classifyDistanceRing,
  computeBayesianGlassConfidence,
  computeRadarPenetrationProbability,
  createMultiSensorSafetyFusionEngine,
  fuseMultiSensorSafetyFrame,
  normalizeAngleDeg,
  sectorIdToAngleDeg,
} from '../src/features/control/multiSensorSafetyFusion.ts';

const require = createRequire(import.meta.url);
const projectRoot = new URL('../', import.meta.url);

// Lightweight React Native host harness matching scripts/helpers/auth-screen-harness.mjs
function mountNearFieldArcRadar(initialProps) {
  const slots = [];
  let cursor = 0;
  let props = { ...initialProps };
  const cache = new Map();

  const react = {
    useMemo: factory => factory(),
    useState(initial) {
      const slot = cursor++;
      if (!(slot in slots)) {
        slots[slot] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = value => {
        slots[slot] = typeof value === 'function' ? value(slots[slot]) : value;
      };
      return [slots[slot], setState];
    },
  };

  const host = {
    View: 'View',
    Pressable: 'Pressable',
    Text: 'Text',
    StyleSheet: {
      create: value => value,
      absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    },
  };

  function loadTsModule(relativePath) {
    if (cache.has(relativePath)) return cache.get(relativePath);
    const mod = { exports: {} };
    const source = readFileSync(new URL(relativePath, projectRoot), 'utf8');
    const code = ts.transpileModule(source, {
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;

    const localRequire = id => {
      if (id === 'react') return react;
      if (id === 'react/jsx-runtime') return require('react/jsx-runtime');
      if (id === 'react-native') return host;
      if (id === './AppText') return { Text: host.Text };
      if (id === '../features/control/controlTheme') return loadTsModule('src/features/control/controlTheme.ts');
      if (id === '../features/control/multiSensorSafetyFusion') {
        return loadTsModule('src/features/control/multiSensorSafetyFusion.ts');
      }
      throw new Error(`Unexpected dependency while mounting NearFieldArcRadar: ${id}`);
    };

    vm.runInNewContext(
      code,
      { exports: mod.exports, module: mod, require: localRequire, Error, Math, Number, Object, Array },
      { filename: relativePath },
    );
    cache.set(relativePath, mod.exports);
    return mod.exports;
  }

  const componentMod = loadTsModule('src/components/NearFieldArcRadar.tsx');

  function flattenTree(node, out = []) {
    if (node == null || typeof node === 'boolean') return out;
    if (Array.isArray(node)) {
      for (const child of node) flattenTree(child, out);
      return out;
    }
    if (typeof node === 'string' || typeof node === 'number') {
      out.push(String(node));
      return out;
    }
    if (typeof node.type === 'function') {
      return flattenTree(node.type(node.props ?? {}), out);
    }
    out.push(node);
    if (node.props && 'children' in node.props) {
      flattenTree(node.props.children, out);
    }
    return out;
  }

  let nodes = [];
  function render(nextProps) {
    if (nextProps) props = { ...props, ...nextProps };
    cursor = 0;
    const tree = componentMod.NearFieldArcRadar(props);
    nodes = flattenTree(tree);
    return api;
  }

  const api = {
    module: componentMod,
    render,
    get nodes() {
      return nodes.filter(n => typeof n === 'object' && n !== null);
    },
    get texts() {
      return nodes.filter(n => typeof n === 'string');
    },
    byTestId(testID) {
      return nodes.find(n => typeof n === 'object' && n?.props?.testID === testID);
    },
    allByTestIdPrefix(prefix) {
      return nodes.filter(
        n => typeof n === 'object' && typeof n?.props?.testID === 'string' && n.props.testID.startsWith(prefix),
      );
    },
    flattenStyle(style) {
      const resolved = typeof style === 'function' ? style({ pressed: false }) : style;
      return Object.assign({}, ...[resolved].flat(Infinity).filter(Boolean));
    },
  };

  return render();
}

test('polar sector mapping and distance ring classification cover all 12 sectors cleanly', () => {
  assert.equal(NEARFIELD_SECTOR_COUNT, 12);
  const seen = new Set();
  for (let id = 0; id < 12; id += 1) {
    const angle = sectorIdToAngleDeg(id);
    assert.equal(angleDegToSectorId(angle), id);
    seen.add(angle);
  }
  assert.equal(seen.size, 12);
  assert.equal(sectorIdToAngleDeg(0), 0);
  assert.equal(sectorIdToAngleDeg(3), 90);
  assert.equal(sectorIdToAngleDeg(6), 180);
  assert.equal(sectorIdToAngleDeg(9), -90);
  assert.equal(sectorIdToAngleDeg(11), -30);

  assert.equal(normalizeAngleDeg(375), 15);
  assert.equal(normalizeAngleDeg(-180), 180);
  assert.equal(normalizeAngleDeg(Number.NaN), 0);
  assert.equal(angleDegToSectorId(-28), 11);
  assert.equal(angleDegToSectorId(332), 11);
  assert.equal(angleDegToSectorId(179), 6);

  assert.equal(classifyDistanceRing(0.45), 'critical');
  assert.equal(classifyDistanceRing(0.6), 'critical');
  assert.equal(classifyDistanceRing(0.85), 'inner');
  assert.equal(classifyDistanceRing(1.2), 'inner');
  assert.equal(classifyDistanceRing(1.5), 'outer');
  assert.equal(classifyDistanceRing(1.8), 'outer');
  assert.equal(classifyDistanceRing(2.1), 'none');
  assert.equal(classifyDistanceRing(Number.NaN), 'none');
});

test('Bayesian glass confidence and radar-vs-LiDAR penetration math follow exact physical equations', () => {
  // P_glass = 1 - (1 - 0.92)(1 - 0.5)(1 - 0.2) = 1 - 0.08 * 0.5 * 0.8 = 0.968
  assert.equal(computeBayesianGlassConfidence(0.92, 0.5, 0.2), 0.968);
  assert.equal(computeBayesianGlassConfidence(0, 0, 0), 0);
  assert.equal(computeBayesianGlassConfidence(1.5, -0.2, Number.NaN), 1);

  // Golden criterion: r_rf = 0.85m, r_lidar = 4.2m -> deltaR = 3.35m > 0.6m => p_rf = 0.92
  const pPenetrated = computeRadarPenetrationProbability(0.85, 4.2, 0.9);
  assert.ok(pPenetrated >= 0.9 && pPenetrated <= 0.96, `expected ~0.92, got ${pPenetrated}`);

  // Opaque solid wall: r_rf = 0.85m, r_lidar = 0.87m -> deltaR = 0.02m <= 0.6m => p_rf = 0
  assert.equal(computeRadarPenetrationProbability(0.85, 0.87, 0.9), 0);

  // LiDAR complete penetration (Infinity) with strong planar radar echo
  const pInfinite = computeRadarPenetrationProbability(1.1, Infinity, 0.85);
  assert.ok(pInfinite >= 0.9, `expected >= 0.9, got ${pInfinite}`);

  // Out of near-field radar glass window (> 2.2m)
  assert.equal(computeRadarPenetrationProbability(2.8, 6.0, 0.9), 0);
});

test('frameless transparent glass requires 3-frame confirmation at mid-range and triggers ice-cyan 前方玻璃 stop', () => {
  const engine = createMultiSensorSafetyFusionEngine();
  const glassFrame = {
    vision: { healthy: true, glassConfidence: 0.68, specularConfidence: 0.42, glassDistanceM: 0.88, glassAngleDeg: 0 },
    radar: {
      healthy: true,
      source: 'mmwave_60g',
      frontRfDistanceM: 0.85,
      frontLidarDistanceM: 4.6,
      frontEchoStrength: 0.92,
      groundPlaneContinuous: true,
    },
    downwardDepth: { healthy: true, heightDeltaM: 0, nanRatio: 0.05 },
    proprioception: { healthy: true, swingFootOverreachM: 0.01, footContactForceN: 45, footDropDurationMs: 0 },
  };

  // Frame 1 & Frame 2: caution / slowdown before 3-frame persistence locks virtual wall
  const r1 = engine.step({ ...glassFrame, timestampMs: 1000 });
  assert.equal(r1.decision, 'GLASS_CAUTION');
  assert.equal(r1.glassConfirmed, false);
  assert.equal(r1.glassStreakFrames, 1);
  assert.equal(r1.shouldStop, false);
  assert.equal(r1.badge.label, '前方玻璃');
  assert.equal(r1.tone, 'glass');

  const r2 = engine.step({ ...glassFrame, timestampMs: 1040 });
  assert.equal(r2.decision, 'GLASS_CAUTION');
  assert.equal(r2.glassConfirmed, false);
  assert.equal(r2.glassStreakFrames, 2);

  // Frame 3: confirmed frameless glass stop + virtual 3D wall emission
  const r3 = engine.step({ ...glassFrame, timestampMs: 1080 });
  assert.equal(r3.decision, 'GLASS_STOP');
  assert.equal(r3.primaryKind, 'glass');
  assert.equal(r3.glassConfirmed, true);
  assert.equal(r3.glassStreakFrames, 3);
  assert.equal(r3.shouldStop, true);
  assert.equal(r3.blockForward, true);
  assert.equal(r3.maxSpeedMps, 0);
  assert.equal(r3.tone, 'glass');
  assert.equal(r3.badge.label, '前方玻璃');
  assert.equal(r3.badge.distanceText, '0.85m');
  assert.equal(r3.virtualGlassWalls.length, 1);
  assert.equal(r3.sectors.length, 12);
  assert.equal(r3.sectors[0].kind, 'glass');
  assert.equal(r3.sectors[0].level, 'stop');
  assert.equal(r3.sectors[0].distanceM, 0.85);
  assert.equal(r3.sectors[0].ring, 'inner');
  assert.ok(r3.sectors[0].plane3d, 'confirmed glass sector emits plane3d virtual wall');
  assert.ok(r3.confidences.fusedGlass > 0.95);
});

test('critically close frameless glass (<0.6m) triggers immediate stop on frame 1 without waiting 3 frames', () => {
  const engine = createMultiSensorSafetyFusionEngine();
  const r = engine.step({
    vision: { healthy: true, glassConfidence: 0.6 },
    radar: { healthy: true, frontRfDistanceM: 0.48, frontLidarDistanceM: 3.9, frontEchoStrength: 0.9 },
    downwardDepth: { healthy: true, heightDeltaM: 0, nanRatio: 0.02 },
    proprioception: { healthy: true },
  });
  assert.equal(r.decision, 'GLASS_STOP');
  assert.equal(r.glassConfirmed, true);
  assert.equal(r.shouldStop, true);
  assert.equal(r.sectors[0].ring, 'critical');
  assert.equal(r.badge.label, '前方玻璃');
});

test('opaque solid wall where radar and LiDAR agree is classified as obstacle, not glass', () => {
  const r = fuseMultiSensorSafetyFrame({
    vision: { healthy: true, glassConfidence: 0.25 },
    radar: { healthy: true, frontRfDistanceM: 0.82, frontLidarDistanceM: 0.84, frontEchoStrength: 0.9 },
    downwardDepth: { healthy: true, heightDeltaM: 0, nanRatio: 0.02 },
    proprioception: { healthy: true },
  });
  assert.equal(r.decision, 'OBSTACLE_CAUTION');
  assert.equal(r.primaryKind, 'obstacle');
  assert.equal(r.sectors[0].kind, 'obstacle');
  assert.equal(r.badge.label, '前方障碍');
  assert.equal(r.virtualGlassWalls.length, 0);
});

test('near-field cliff drop-off triggers red 前方落差 hard stop with reverse escape unlocked', () => {
  const r = fuseMultiSensorSafetyFrame({
    vision: { healthy: true, surfaceType: 'normal' },
    radar: { healthy: true, groundPlaneContinuous: false },
    downwardDepth: {
      healthy: true,
      heightDeltaM: -0.34,
      cliffDistanceM: 0.72,
      cliffAngleDeg: 0,
      nanRatio: 0.12,
      stepEdgeSharpness: 0.86,
      lidarDiscontinuity: true,
    },
    proprioception: { healthy: true },
    toggles: { darkSurfaceFilterEnabled: true, cliffGuardEnabled: true },
  });

  assert.equal(r.decision, 'CLIFF_STOP');
  assert.equal(r.primaryKind, 'cliff');
  assert.equal(r.alertLevel, 'stop');
  assert.equal(r.tone, 'danger');
  assert.equal(r.shouldStop, true);
  assert.equal(r.blockForward, true);
  assert.equal(r.allowReverseEscape, true);
  assert.equal(r.falseCliffSuppressed, false);
  assert.equal(r.maxSpeedMps, 0);
  assert.equal(r.badge.label, '前方落差');
  assert.equal(r.badge.statusTag, '已刹停');
  assert.equal(r.sectors[0].kind, 'cliff');
  assert.equal(r.sectors[0].level, 'stop');
  assert.equal(r.sectors[0].distanceM, 0.72);
});

test('foot-drop proprioception triggers highest-priority FOOT_DROP_ESTOP even over glass or disabled cliff toggle', () => {
  const r = fuseMultiSensorSafetyFrame({
    vision: { healthy: true, glassConfidence: 0.9 },
    radar: { healthy: true, frontRfDistanceM: 0.8, frontLidarDistanceM: 4.5, groundPlaneContinuous: true },
    downwardDepth: { healthy: false },
    proprioception: {
      healthy: true,
      swingFootOverreachM: 0.085,
      footContactForceN: 4.5,
      footDropDurationMs: 65,
      impactAngleDeg: 0,
    },
    toggles: { cliffGuardEnabled: false },
  });

  assert.equal(r.decision, 'FOOT_DROP_ESTOP');
  assert.equal(r.primaryKind, 'cliff');
  assert.equal(r.emergencyStop, true);
  assert.equal(r.shouldStop, true);
  assert.equal(r.blockForward, true);
  assert.equal(r.allowReverseEscape, true);
  assert.equal(r.centerOfMassShiftBack, true);
  assert.equal(r.maxSpeedMps, 0);
  assert.equal(r.tone, 'danger');
  assert.equal(r.badge.label, '前方落差');
  assert.equal(r.badge.statusTag, '已刹停');
});

test('dark light-absorbing carpet suppresses false cliff brake and triggers amber 注意防滑 slowdown only', () => {
  const r = fuseMultiSensorSafetyFrame({
    vision: { healthy: true, surfaceType: 'dark_carpet', surfaceConfidence: 0.82 },
    radar: { healthy: true, groundPlaneContinuous: true },
    downwardDepth: {
      healthy: true,
      heightDeltaM: null,
      cliffDistanceM: 0.85,
      nanRatio: 0.76,
      lidarDiscontinuity: true,
    },
    proprioception: { healthy: true, swingFootOverreachM: 0.01, footContactForceN: 42 },
  });

  assert.equal(r.decision, 'SURFACE_CAUTION');
  assert.equal(r.primaryKind, 'surface_warn');
  assert.equal(r.alertLevel, 'caution');
  assert.equal(r.tone, 'warn');
  assert.equal(r.falseCliffSuppressed, true);
  assert.equal(r.shouldStop, false);
  assert.equal(r.blockForward, false);
  assert.equal(r.enableFootProbing, true);
  assert.equal(r.maxSpeedMps, 0.35);
  assert.equal(r.badge.label, '注意防滑');
  assert.equal(r.badge.statusTag, '慢行');
  assert.equal(r.sectors[0].kind, 'surface_warn');
  assert.equal(r.sectors[0].level, 'caution');
});

test('reflective wet puddle suppresses false cliff brake via mmWave continuity or visual surface cue', () => {
  const r = fuseMultiSensorSafetyFrame({
    vision: { healthy: true, surfaceType: 'wet_puddle', surfaceConfidence: 0.78 },
    radar: { healthy: false }, // even with radar offline, vision wet puddle suppresses NaN false brake
    downwardDepth: {
      healthy: true,
      heightDeltaM: null,
      nanRatio: 0.64,
      lidarDiscontinuity: true,
    },
    proprioception: { healthy: true },
  });

  assert.equal(r.decision, 'SURFACE_CAUTION');
  assert.equal(r.falseCliffSuppressed, true);
  assert.equal(r.shouldStop, false);
  assert.equal(r.tone, 'warn');
  assert.equal(r.badge.label, '注意防滑');
  assert.equal(r.maxSpeedMps, 0.35);
  assert.equal(r.health.status, 'degraded');
  assert.deepEqual(r.health.degradedSensors, ['nearfieldRadar']);
});

test('uncorroborated NaN cliff edge with LiDAR discontinuity and no radar ground echo still hard-stops', () => {
  const r = fuseMultiSensorSafetyFrame({
    vision: { healthy: true, surfaceType: 'normal', surfaceConfidence: 0.1 },
    radar: { healthy: true, groundPlaneContinuous: false },
    downwardDepth: {
      healthy: true,
      heightDeltaM: null,
      cliffDistanceM: 0.78,
      nanRatio: 0.68,
      stepEdgeSharpness: 0.75,
      lidarDiscontinuity: true,
    },
    proprioception: { healthy: true },
  });

  assert.equal(r.decision, 'CLIFF_STOP');
  assert.equal(r.falseCliffSuppressed, false);
  assert.equal(r.shouldStop, true);
  assert.equal(r.badge.label, '前方落差');
});

test('single-sensor fault degradation preserves safety and reports exact degraded sensor health', () => {
  // 1. Vision offline -> radar + LiDAR penetration still catches frameless glass
  const visionDown = fuseMultiSensorSafetyFrame({
    vision: { healthy: false, glassConfidence: 0.99 },
    radar: { healthy: true, frontRfDistanceM: 0.8, frontLidarDistanceM: 4.0, frontEchoStrength: 0.9 },
    downwardDepth: { healthy: true, heightDeltaM: 0, nanRatio: 0.05 },
    proprioception: { healthy: true },
  });
  assert.equal(visionDown.decision, 'GLASS_STOP');
  assert.equal(visionDown.confidences.visionGlass, 0);
  assert.ok(visionDown.confidences.radarGlass >= 0.9);
  assert.equal(visionDown.health.status, 'degraded');
  assert.equal(visionDown.health.frontVisionOk, false);
  assert.deepEqual(visionDown.health.degradedSensors, ['frontVision']);

  // 2. Radar offline -> vision + specular fusion still catches glass & clear speed is capped <= 0.6 m/s
  const radarDownGlass = fuseMultiSensorSafetyFrame({
    vision: { healthy: true, glassConfidence: 0.75, specularConfidence: 0.5, glassDistanceM: 0.9 },
    radar: { healthy: false, frontRfDistanceM: 0.5, frontLidarDistanceM: 4.0 },
    downwardDepth: { healthy: true, heightDeltaM: 0, nanRatio: 0.02 },
    proprioception: { healthy: true },
  });
  assert.equal(radarDownGlass.decision, 'GLASS_STOP');
  assert.equal(radarDownGlass.confidences.radarGlass, 0);
  assert.equal(radarDownGlass.health.nearfieldRadarOk, false);

  const radarDownClear = fuseMultiSensorSafetyFrame({
    vision: { healthy: true },
    radar: { healthy: false },
    downwardDepth: { healthy: true },
    proprioception: { healthy: true },
  });
  assert.equal(radarDownClear.decision, 'CLEAR');
  assert.equal(radarDownClear.radarVisible, false);
  assert.ok(radarDownClear.maxSpeedMps <= 0.6);

  // 3. Radar + vision blind to ultra-clean glass -> IMU frontal impact fallback stops robot
  const imuFallback = fuseMultiSensorSafetyFrame({
    vision: { healthy: false },
    radar: { healthy: false },
    downwardDepth: { healthy: true },
    proprioception: { healthy: true, imuImpactG: 2.3, impactAngleDeg: 0 },
  });
  assert.equal(imuFallback.decision, 'GLASS_STOP');
  assert.equal(imuFallback.proprioFallbackTriggered, true);
  assert.equal(imuFallback.shouldStop, true);
  assert.equal(imuFallback.health.status, 'critical');
  assert.deepEqual(imuFallback.health.degradedSensors, ['frontVision', 'nearfieldRadar']);

  // 4. Downward depth offline -> mmWave ground loss + LiDAR discontinuity fallback still stops for cliff
  const depthDownCliff = fuseMultiSensorSafetyFrame({
    vision: { healthy: true },
    radar: {
      healthy: true,
      sectors: [{ sectorId: 0, rfDistanceM: null, lidarDistanceM: Infinity, groundPlaneContinuous: false }],
    },
    downwardDepth: { healthy: false },
    proprioception: { healthy: true },
  });
  assert.equal(depthDownCliff.decision, 'CLIFF_STOP');
  assert.equal(depthDownCliff.health.downwardDepthOk, false);

  // 5. Malformed NaN / negative inputs fail safely without NaN leakage
  const malformed = fuseMultiSensorSafetyFrame({
    vision: { healthy: true, glassConfidence: Number.NaN, glassDistanceM: -5 },
    radar: { healthy: true, frontRfDistanceM: Number.NaN, frontLidarDistanceM: Number.NaN },
    downwardDepth: { healthy: true, heightDeltaM: Number.NaN, nanRatio: Number.NaN },
    proprioception: { healthy: true, swingFootOverreachM: Number.NaN, footContactForceN: Number.NaN },
  });
  assert.equal(malformed.decision, 'CLEAR');
  assert.equal(malformed.sectors.length, 12);
  for (const val of Object.values(malformed.confidences)) {
    assert.ok(Number.isFinite(val), 'confidence must be finite');
  }
});

test('multi-sector 12-sector output tracks simultaneous directional hazards accurately', () => {
  const r = fuseMultiSensorSafetyFrame({
    vision: {
      healthy: true,
      sectorHints: [{ angleDeg: -30, glassConfidence: 0.72, distanceM: 0.9 }],
    },
    radar: {
      healthy: true,
      sectors: [
        { angleDeg: -30, rfDistanceM: 0.88, lidarDistanceM: 3.6, echoStrength: 0.9 },
        { angleDeg: 90, rfDistanceM: 1.45, lidarDistanceM: 1.46, echoStrength: 0.85 },
        { angleDeg: 180, rfDistanceM: 3.2, lidarDistanceM: 3.2, echoStrength: 0.8 },
      ],
    },
    downwardDepth: { healthy: true },
    proprioception: { healthy: true },
  });

  assert.equal(r.sectors.length, 12);
  assert.equal(r.sectors[11].kind, 'glass'); // -30 deg = sector 11
  assert.equal(r.sectors[11].level, 'stop');
  assert.equal(r.sectors[11].ring, 'inner');
  assert.equal(r.sectors[3].kind, 'obstacle'); // +90 deg = sector 3
  assert.equal(r.sectors[3].level, 'caution');
  assert.equal(r.sectors[3].ring, 'outer');
  assert.equal(r.sectors[6].level, 'none'); // 180 deg at 3.2m > 1.8m => clear
  assert.equal(r.nearestSectorId, 11);
  assert.equal(r.nearestDistanceM, 0.88);
});

test('NearFieldArcRadar renders zero-noise clear state, 12 sectors, dual themes, popover switches, and zero jargon', () => {
  const bannedJargon = [
    /lidar/i,
    /60\s*ghz/i,
    /mmwave/i,
    /\bimu\b/i,
    /\btof\b/i,
    /\bdds\b/i,
    /\bsse\b/i,
    /\bnan\b/i,
    /\brpc\b/i,
    /brainstem/i,
    /glass_guard/i,
    /local_map/i,
    /\bhz\b/i,
    /[（()）]/,
  ];

  function assertConciseZeroJargonCopy(texts) {
    for (const text of texts) {
      const trimmed = text.trim();
      if (!trimmed) continue;
      for (const pattern of bannedJargon) {
        assert.equal(pattern.test(trimmed), false, `Found banned jargon or parenthetical copy: "${trimmed}"`);
      }
      assert.ok(trimmed.length <= 6, `UI label exceeds 6-char restraint rule: "${trimmed}"`);
    }
  }

  // 1. CLEAR state: zero-noise default hides bottom radar and top badge
  const clearResult = fuseMultiSensorSafetyFrame({
    vision: { healthy: true },
    radar: { healthy: true },
    downwardDepth: { healthy: true },
    proprioception: { healthy: true },
  });
  const clearMount = mountNearFieldArcRadar({ fusionResult: clearResult, theme: 'darkGlass' });
  assert.equal(clearMount.byTestId('nearfield-arc-radar'), undefined);
  assert.equal(clearMount.byTestId('nearfield-top-badge'), undefined);
  assert.ok(clearMount.byTestId('nearfield-shield-button'));
  assert.ok(clearMount.texts.includes('防护开'));
  assertConciseZeroJargonCopy(clearMount.texts);

  // 2. GLASS_STOP in darkGlass and daylightHighContrast themes
  const glassResult = fuseMultiSensorSafetyFrame({
    vision: { healthy: true, glassConfidence: 0.72 },
    radar: { healthy: true, frontRfDistanceM: 0.85, frontLidarDistanceM: 4.5, frontEchoStrength: 0.9 },
    downwardDepth: { healthy: true },
    proprioception: { healthy: true },
  });

  const darkGlassMount = mountNearFieldArcRadar({ fusionResult: glassResult, theme: 'darkGlass' });
  assert.ok(darkGlassMount.byTestId('nearfield-arc-radar'));
  assert.equal(darkGlassMount.allByTestIdPrefix('nearfield-sector-').filter(n => /^nearfield-sector-\d+$/.test(n.props.testID)).length, 12);
  assert.ok(darkGlassMount.texts.includes('前方玻璃'));
  assert.ok(darkGlassMount.texts.includes('0.85m'));
  const darkBadgeStyle = darkGlassMount.flattenStyle(darkGlassMount.byTestId('nearfield-top-badge').props.style);
  assert.equal(darkBadgeStyle.borderColor, '#22D3EE');
  assert.equal(darkBadgeStyle.borderWidth, 1);
  assertConciseZeroJargonCopy(darkGlassMount.texts);

  const dayGlassMount = mountNearFieldArcRadar({ fusionResult: glassResult, theme: 'daylightHighContrast' });
  const dayBadgeStyle = dayGlassMount.flattenStyle(dayGlassMount.byTestId('nearfield-top-badge').props.style);
  assert.equal(dayBadgeStyle.borderColor, '#0E7490');
  assert.equal(dayBadgeStyle.borderWidth, 2);
  assert.equal(dayBadgeStyle.backgroundColor, '#ECFEFF');
  assertConciseZeroJargonCopy(dayGlassMount.texts);

  // 3. CLIFF_STOP + reverse escape action + degraded sensor popover interaction
  const cliffResult = fuseMultiSensorSafetyFrame({
    vision: { healthy: true },
    radar: { healthy: false },
    downwardDepth: { healthy: true, heightDeltaM: -0.35, cliffDistanceM: 0.7 },
    proprioception: { healthy: true },
  });

  let escaped = 0;
  const toggleCalls = [];
  const cliffMount = mountNearFieldArcRadar({
    fusionResult: cliffResult,
    theme: 'daylightHighContrast',
    onReverseEscapePress: () => { escaped += 1; },
    onToggleProtection: (key, next) => { toggleCalls.push([key, next]); },
  });

  assert.ok(cliffMount.texts.includes('前方落差'));
  assert.ok(cliffMount.texts.includes('防护异常'));
  assert.ok(cliffMount.byTestId('nearfield-cliff-arrows'));
  const escapeBtn = cliffMount.byTestId('nearfield-reverse-escape-btn');
  assert.ok(escapeBtn);
  escapeBtn.props.onPress();
  assert.equal(escaped, 1);

  // Open shield health popover and verify switches + 4 sensor chips
  assert.equal(cliffMount.byTestId('nearfield-health-popover'), undefined);
  cliffMount.byTestId('nearfield-shield-button').props.onPress();
  cliffMount.render();
  assert.ok(cliffMount.byTestId('nearfield-health-popover'));
  assert.ok(cliffMount.texts.includes('玻璃防护'));
  assert.ok(cliffMount.texts.includes('防跌落'));
  assert.ok(cliffMount.texts.includes('涉水降敏'));
  assert.ok(cliffMount.texts.includes('前视'));
  assert.ok(cliffMount.texts.includes('雷达'));
  assert.ok(cliffMount.texts.includes('下视'));
  assert.ok(cliffMount.texts.includes('足端'));

  cliffMount.byTestId('shield-toggle-glassShieldEnabled').props.onPress();
  cliffMount.byTestId('shield-toggle-cliffGuardEnabled').props.onPress();
  cliffMount.byTestId('shield-toggle-darkSurfaceFilterEnabled').props.onPress();
  assert.deepEqual(toggleCalls, [
    ['glassShieldEnabled', false],
    ['cliffGuardEnabled', false],
    ['darkSurfaceFilterEnabled', false],
  ]);
  assertConciseZeroJargonCopy(cliffMount.texts);

  // 4. SURFACE_CAUTION (dark carpet) displays amber 注意防滑 without cliff arrows
  const carpetResult = fuseMultiSensorSafetyFrame({
    vision: { healthy: true, surfaceType: 'dark_carpet', surfaceConfidence: 0.85 },
    radar: { healthy: true, groundPlaneContinuous: true },
    downwardDepth: { healthy: true, heightDeltaM: null, nanRatio: 0.72 },
    proprioception: { healthy: true },
  });
  const carpetMount = mountNearFieldArcRadar({ fusionResult: carpetResult, theme: 'darkGlass' });
  assert.ok(carpetMount.texts.includes('注意防滑'));
  assert.ok(carpetMount.texts.includes('慢行'));
  assert.equal(carpetMount.byTestId('nearfield-cliff-arrows'), undefined);
  const carpetBadgeStyle = carpetMount.flattenStyle(carpetMount.byTestId('nearfield-top-badge').props.style);
  assert.equal(carpetBadgeStyle.borderColor, '#F59E0B');
  assertConciseZeroJargonCopy(carpetMount.texts);

  // Display model partial-disabled check
  const partialDisplay = buildNearFieldRadarDisplayModel(
    fuseMultiSensorSafetyFrame({
      vision: { healthy: true },
      radar: { healthy: true },
      downwardDepth: { healthy: true },
      proprioception: { healthy: true },
      toggles: { glassShieldEnabled: false },
    }),
  );
  assert.equal(partialDisplay.shieldButton.label, '部分关闭');
  assert.equal(partialDisplay.shieldButton.tone, 'warn');
});
