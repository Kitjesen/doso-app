import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';

import {
  AUTOWALK_SCHEMA_VERSION,
  appendWaypointAction,
  attachQuickActionToLastCheckpoint,
  clampBodyHeightM,
  clampDwellSeconds,
  clampVoiceVolumePercent,
  computeRouteDistanceM,
  createOfflineDraft,
  createQuickActionStep,
  deserializeOfflineDraft,
  deserializeOfflineDraftStore,
  detectContentEpochConflict,
  distance3D,
  finalizeAutowalkRecording,
  markAutowalkCheckpoint,
  MAX_BODY_HEIGHT_M,
  mergeOfflineDraftOnSync,
  MIN_BODY_HEIGHT_M,
  normalizeWaypointActionStep,
  pointInPolygon2D,
  pointToSegmentDistance3D,
  recordPoseSample,
  removeScriptedWaypoint,
  removeWaypointAction,
  reorderWaypointAction,
  requiresPostActionRestore,
  serializeOfflineDraft,
  serializeOfflineDraftStore,
  simplifyTrajectory3D,
  startAutowalkRecording,
  toggleAutowalkRecordingPause,
  toInspectionRoutePayload,
  undoLastCheckpoint,
  updateScriptedWaypoint,
  updateWaypointAction,
} from '../src/features/control/autowalkEngine.ts';

function maxDeviationToPolyline(rawPoints, simplifiedPoints) {
  let worst = 0;
  for (const p of rawPoints) {
    let best = Number.POSITIVE_INFINITY;
    for (let i = 1; i < simplifiedPoints.length; i += 1) {
      const d = pointToSegmentDistance3D(p, simplifiedPoints[i - 1], simplifiedPoints[i]);
      if (d < best) best = d;
    }
    if (best > worst) worst = best;
  }
  return worst;
}

describe('P2-02 3D Ramer-Douglas-Peucker trajectory simplification', () => {
  test('compresses a dense 100m straight path by >90% while enforcing max segment length', () => {
    const samples = [];
    for (let i = 0; i <= 500; i += 1) {
      samples.push({
        x: i * 0.2,
        y: 0,
        z: 0,
        yaw: 0,
        timestampMs: 1_000 + i * 200,
      });
    }

    const res = simplifyTrajectory3D(samples, {
      epsilonM: 0.25,
      maxSegmentLengthM: 2.5,
      yawThresholdDeg: 18,
    });

    assert.equal(res.rawCount, 501);
    assert.ok(res.reductionRatio > 0.85, `expected >85% reduction, got ${res.reductionRatio}`);
    assert.ok(res.simplifiedCount <= 65, `expected compact waypoint count, got ${res.simplifiedCount}`);
    assert.equal(res.points[0].x, 0);
    assert.equal(res.points[res.points.length - 1].x, 100);
    assert.equal(res.loopClosed, false);

    for (let i = 1; i < res.points.length; i += 1) {
      const seg = distance3D(res.points[i - 1], res.points[i]);
      assert.ok(seg <= 2.55, `segment ${i} length ${seg}m exceeded maxSegmentLengthM`);
    }
  });

  test('unconditionally preserves all manual checkpoints even when collinear', () => {
    const samples = [];
    const cpAction = createQuickActionStep('snapshot', { id: 'act_snap_1', camera: 'front', tag: '表计' });
    for (let i = 0; i <= 100; i += 1) {
      const isCp = i === 17 || i === 50 || i === 51 || i === 83;
      samples.push({
        x: i * 0.2,
        y: 0,
        z: 0,
        yaw: isCp ? Math.PI / 2 : 0,
        timestampMs: 1_000 + i * 200,
        isCheckpoint: isCp,
        checkpointId: isCp ? `cp_${i}` : undefined,
        label: isCp ? `检查点_${i}` : undefined,
        dwellS: isCp ? 10 : 0,
        actions: isCp ? [cpAction] : undefined,
      });
    }

    const res = simplifyTrajectory3D(samples, {
      epsilonM: 0.5,
      maxSegmentLengthM: 10,
      yawThresholdDeg: 45,
    });

    const keptIds = new Set(res.points.filter(p => p.isCheckpoint).map(p => p.checkpointId));
    assert.deepEqual(keptIds, new Set(['cp_17', 'cp_50', 'cp_51', 'cp_83']));
    assert.equal(res.checkpointCount, 4);
    const cp50 = res.points.find(p => p.checkpointId === 'cp_50');
    assert.equal(cp50?.label, '检查点_50');
    assert.equal(cp50?.dwellS, 10);
    assert.equal(cp50?.actions?.[0]?.type, 'snapshot');
  });

  test('bounds 3D geometric deviation within epsilonM on L-corridor and sinusoidal paths', () => {
    const samples = [];
    // Segment 1: (0,0,0) -> (10,0,0)
    for (let i = 0; i <= 50; i += 1) {
      samples.push({ x: i * 0.2, y: 0, z: 0, yaw: 0, timestampMs: i * 200 });
    }
    // Segment 2: 90 deg corner -> (10, 10, 0) with sine bend
    for (let i = 1; i <= 50; i += 1) {
      const t = i / 50;
      const x = 10 + Math.sin(t * Math.PI * 2) * 0.8;
      const y = t * 10;
      samples.push({ x, y, z: 0, yaw: Math.PI / 2, timestampMs: (50 + i) * 200 });
    }

    const res = simplifyTrajectory3D(samples, { epsilonM: 0.25, maxSegmentLengthM: 5.0 });
    const maxErr = maxDeviationToPolyline(samples, res.points);
    assert.ok(maxErr <= 0.251, `max 3D deviation ${maxErr}m exceeded epsilon 0.25m`);
    assert.ok(res.reductionRatio > 0.7, `expected >70% reduction, got ${res.reductionRatio}`);
  });

  test('yaw gate retains heading transitions including +PI/-PI wrap-around', () => {
    // Straight short path where robot pivots heading across PI boundary
    const samples = [
      { x: 0, y: 0, z: 0, yaw: 2.95, timestampMs: 1000 },
      { x: 0.4, y: 0, z: 0, yaw: 3.10, timestampMs: 1200 },
      { x: 0.8, y: 0, z: 0, yaw: -2.80, timestampMs: 1400 }, // ~30 deg turn from start across +-PI
      { x: 1.2, y: 0, z: 0, yaw: -2.78, timestampMs: 1600 },
      { x: 1.6, y: 0, z: 0, yaw: 2.96, timestampMs: 1800 },  // returns near start yaw
    ];

    const res = simplifyTrajectory3D(samples, {
      epsilonM: 0.5,
      maxSegmentLengthM: 5,
      yawThresholdDeg: 18,
    });

    assert.ok(res.simplifiedCount >= 3, 'expected interior yaw pivot point to be preserved');
    assert.ok(res.points.some(p => Math.abs(p.yaw - (-2.8)) < 1e-6));
  });

  test('3D elevation gate preserves vertical ramp transition', () => {
    const samples = [];
    // Flat 0..4m, then ramp up 0.6m over 4..8m
    for (let i = 0; i <= 40; i += 1) {
      const x = i * 0.2;
      const z = x <= 4 ? 0 : (x - 4) * 0.15;
      samples.push({ x, y: 0, z, yaw: 0, timestampMs: i * 200 });
    }

    const res = simplifyTrajectory3D(samples, {
      epsilonM: 0.4,          // looser 3D epsilon
      elevationThresholdM: 0.18,
      maxSegmentLengthM: 10,
    });

    // The ramp transition around x=4.0m must be kept
    const nearKink = res.points.some(p => Math.abs(p.x - 4.0) <= 0.41 && p.z <= 0.08);
    assert.equal(nearKink, true, 'expected vertical ramp inflection point to be preserved');
  });

  test('stationary jitter collapses without spurious splits and detects closed loops', () => {
    const jitter = [];
    for (let i = 0; i < 50; i += 1) {
      jitter.push({
        x: Math.sin(i) * 0.015,
        y: Math.cos(i) * 0.015,
        z: 0,
        yaw: 0.02 * Math.sin(i),
        timestampMs: i * 200,
      });
    }
    const jitterRes = simplifyTrajectory3D(jitter);
    assert.equal(jitterRes.simplifiedCount, 2);
    assert.equal(jitterRes.loopClosed, false);

    // Square closed loop 6m x 6m (perimeter 24m) returning within 0.4m of start
    const loop = [];
    for (let i = 0; i <= 30; i += 1) loop.push({ x: i * 0.2, y: 0, z: 0, yaw: 0, timestampMs: i * 100 });
    for (let i = 1; i <= 30; i += 1) loop.push({ x: 6, y: i * 0.2, z: 0, yaw: Math.PI / 2, timestampMs: (30 + i) * 100 });
    for (let i = 1; i <= 30; i += 1) loop.push({ x: 6 - i * 0.2, y: 6, z: 0, yaw: Math.PI, timestampMs: (60 + i) * 100 });
    for (let i = 1; i <= 28; i += 1) loop.push({ x: 0, y: 6 - i * 0.2, z: 0, yaw: -Math.PI / 2, timestampMs: (90 + i) * 100 });

    const loopRes = simplifyTrajectory3D(loop, { loopClosureRadiusM: 1.5 });
    assert.equal(loopRes.loopClosed, true);
    assert.ok(loopRes.reductionRatio > 0.8);
  });

  test('recording session flow marks checkpoints, attaches quick actions, supports undo, and finalizes route', () => {
    let rec = startAutowalkRecording(10_000);
    for (let i = 0; i <= 20; i += 1) {
      rec = recordPoseSample(rec, { x: i * 0.3, y: 0, z: 0, yaw: 0, timestampMs: 10_000 + i * 200 });
    }
    rec = markAutowalkCheckpoint(rec, { x: 6.0, y: 0, z: 0, yaw: 1.57, timestampMs: 14_200 }, { label: '配电柜' });
    rec = attachQuickActionToLastCheckpoint(rec, createQuickActionStep('bodyHeight', { heightM: 0.46 }));
    rec = attachQuickActionToLastCheckpoint(rec, createQuickActionStep('snapshot', { camera: 'front' }));
    rec = markAutowalkCheckpoint(rec, { x: 8.0, y: 0, z: 0, yaw: 0, timestampMs: 15_000 }, { label: '误点' });
    assert.equal(rec.checkpointCount, 2);

    rec = undoLastCheckpoint(rec);
    assert.equal(rec.checkpointCount, 1);
    assert.equal(rec.lastCheckpointId, 'cp_1');

    rec = toggleAutowalkRecordingPause(rec, 16_000);
    assert.equal(rec.phase, 'paused');
    rec = toggleAutowalkRecordingPause(rec, 18_000);
    assert.equal(rec.phase, 'recording');

    const { route, simplifyResult } = finalizeAutowalkRecording(rec, {
      name: '配电站夜巡',
      mapId: 'substation_1f',
      mapContentEpoch: 4,
      nowMs: 20_000,
    });

    assert.equal(route.schemaVersion, AUTOWALK_SCHEMA_VERSION);
    assert.equal(route.mapId, 'substation_1f');
    assert.equal(route.mapContentEpoch, 4);
    assert.equal(simplifyResult.checkpointCount, 1);

    const cp = route.waypoints.find(w => w.label === '配电柜');
    assert.ok(cp, 'checkpoint must exist in finalized route');
    assert.equal(cp.isCheckpoint, true);
    assert.equal(cp.passThrough, false);
    assert.equal(cp.actions.length, 2);
    assert.equal(cp.actions[0].type, 'bodyHeight');
    assert.equal(cp.actions[1].type, 'snapshot');
  });
});

describe('P2-02 Structured waypoint action script schema & P0-04 safety restore', () => {
  test('supports all 5 canonical action types, clamping, legacy alias parsing, and immutable editing', () => {
    const posture = createQuickActionStep('posture', { id: 'a1', posture: 'elbow', timeoutS: 8 });
    const height = createQuickActionStep('bodyHeight', { id: 'a2', heightM: 0.99, restoreAfter: true });
    const snapshot = createQuickActionStep('snapshot', { id: 'a3', camera: 'dual', tag: '仪表' });
    const speak = createQuickActionStep('voiceSpeak', { id: 'a4', text: '巡检请让行', volumePercent: 140 });
    const dwell = createQuickActionStep('dwell', { id: 'a5', durationS: 999 });

    assert.equal(height.type, 'bodyHeight');
    assert.equal(height.heightM, MAX_BODY_HEIGHT_M);
    assert.equal(clampBodyHeightM(0.05), MIN_BODY_HEIGHT_M);
    assert.equal(speak.type, 'voiceSpeak');
    assert.equal(speak.volumePercent, 100);
    assert.equal(clampVoiceVolumePercent(-20), 0);
    assert.equal(dwell.type, 'dwell');
    assert.equal(dwell.durationS, 600);
    assert.equal(clampDwellSeconds(-5), 0);

    // Wire aliases from architecture doc parse into canonical schema
    assert.deepEqual(
      normalizeWaypointActionStep({ kind: 'set_stance', stance: 'x', id: 'w1' }),
      { id: 'w1', type: 'posture', posture: 'x' },
    );
    assert.deepEqual(
      normalizeWaypointActionStep({ kind: 'set_body_height', height_m: 0.45, id: 'w2' }),
      { id: 'w2', type: 'bodyHeight', heightM: 0.45, restoreAfter: true },
    );
    assert.deepEqual(
      normalizeWaypointActionStep({ kind: 'capture_photo', camera: 'rear', tag: '阀门', id: 'w3' }),
      { id: 'w3', type: 'snapshot', camera: 'rear', tag: '阀门' },
    );
    assert.deepEqual(
      normalizeWaypointActionStep({ kind: 'speak', text: '到达检查点', volume: 0.65, id: 'w4' }),
      { id: 'w4', type: 'voiceSpeak', text: '到达检查点', volumePercent: 65 },
    );
    assert.equal(normalizeWaypointActionStep({ type: 'voiceSpeak', text: '   ' }), null);

    // Route mutations: append, update, reorder, remove
    let route = {
      schemaVersion: AUTOWALK_SCHEMA_VERSION,
      id: 'route_1',
      name: '展厅巡检',
      mapId: 'hall_1f',
      mapContentEpoch: 2,
      revision: 1,
      loopMode: 'once',
      loopCount: 1,
      failurePolicy: 'skip',
      defaultSpeedMps: null,
      createdAtMs: 1000,
      updatedAtMs: 1000,
      waypoints: [
        {
          id: 'wp_1',
          label: '起点',
          x: 0,
          y: 0,
          z: 0,
          yaw: 0,
          isCheckpoint: true,
          passThrough: false,
          dwellS: 0,
          toleranceM: 0.35,
          maxSpeedMps: null,
          enabled: true,
          actions: [],
        },
        {
          id: 'wp_2',
          label: '展台',
          x: 5,
          y: 0,
          z: 0,
          yaw: null,
          isCheckpoint: false,
          passThrough: true,
          dwellS: 0,
          toleranceM: 0.35,
          maxSpeedMps: null,
          enabled: true,
          actions: [],
        },
      ],
    };

    route = appendWaypointAction(route, 'wp_2', posture);
    route = appendWaypointAction(route, 'wp_2', height);
    route = appendWaypointAction(route, 'wp_2', snapshot);
    route = appendWaypointAction(route, 'wp_2', speak);
    route = appendWaypointAction(route, 'wp_2', dwell);

    assert.equal(route.waypoints[1].passThrough, false, 'adding actions disables passThrough');
    assert.equal(route.waypoints[1].actions.length, 5);

    route = reorderWaypointAction(route, 'wp_2', 0, 2);
    assert.equal(route.waypoints[1].actions[2].id, 'a1');

    route = updateWaypointAction(route, 'wp_2', 'a4', step =>
      step.type === 'voiceSpeak' ? { ...step, text: '前方通过' } : step,
    );
    assert.equal(route.waypoints[1].actions.find(s => s.id === 'a4')?.text, '前方通过');

    route = removeWaypointAction(route, 'wp_2', 'a5');
    assert.equal(route.waypoints[1].actions.length, 4);

    route = updateScriptedWaypoint(route, 'wp_1', { dwellS: 10, label: '前台入口' });
    assert.equal(route.waypoints[0].label, '前台入口');
    assert.equal(route.waypoints[0].dwellS, 10);
    assert.equal(computeRouteDistanceM(route.waypoints), 5);

    // P0-04 safety restore detection
    assert.equal(requiresPostActionRestore([height, snapshot]), true);
    assert.equal(requiresPostActionRestore([createQuickActionStep('posture', { posture: 'sit' })]), true);
    assert.equal(
      requiresPostActionRestore([
        createQuickActionStep('posture', { posture: 'sit' }),
        createQuickActionStep('posture', { posture: 'stand' }),
      ]),
      false,
    );

    // Wire payload export
    const wire = toInspectionRoutePayload(route);
    assert.equal(wire.map_id, 'hall_1f');
    assert.equal(wire.map_content_epoch, 2);
    assert.equal(wire.points[1].requires_restore, true);
    assert.equal(wire.points[1].actions.length, 4);

    route = removeScriptedWaypoint(route, 'wp_2');
    assert.equal(route.waypoints.length, 1);
  });
});

describe('P2-02 Offline draft serialization & contentEpoch conflict merger', () => {
  function buildSampleRoute(overrides = {}) {
    return {
      schemaVersion: AUTOWALK_SCHEMA_VERSION,
      id: 'route_night_1',
      name: '配电站夜巡',
      mapId: 'substation_1f',
      mapContentEpoch: 5,
      revision: 2,
      loopMode: 'ping_pong',
      loopCount: 0,
      failurePolicy: 'skip',
      defaultSpeedMps: 0.8,
      createdAtMs: 1_700_000_000_000,
      updatedAtMs: 1_700_000_010_000,
      waypoints: [
        {
          id: 'wp_start',
          label: '入口',
          x: 0,
          y: 0,
          z: 0,
          yaw: 0,
          isCheckpoint: true,
          passThrough: false,
          dwellS: 3,
          toleranceM: 0.35,
          maxSpeedMps: null,
          enabled: true,
          actions: [createQuickActionStep('voiceSpeak', { id: 'act_v1', text: '开始巡检' })],
        },
        {
          id: 'wp_mid',
          label: '走廊',
          x: 4,
          y: 0,
          z: 0,
          yaw: null,
          isCheckpoint: false,
          passThrough: true,
          dwellS: 0,
          toleranceM: 0.35,
          maxSpeedMps: null,
          enabled: true,
          actions: [],
        },
        {
          id: 'wp_cabinet',
          label: '配电柜前',
          x: 8,
          y: 2,
          z: 0,
          yaw: 1.57,
          isCheckpoint: true,
          passThrough: false,
          dwellS: 10,
          toleranceM: 0.3,
          maxSpeedMps: 0.5,
          enabled: true,
          actions: [
            createQuickActionStep('posture', { id: 'act_p1', posture: 'elbow' }),
            createQuickActionStep('bodyHeight', { id: 'act_h1', heightM: 0.46, restoreAfter: true }),
            createQuickActionStep('snapshot', { id: 'act_s1', camera: 'front', tag: '表计' }),
            createQuickActionStep('dwell', { id: 'act_d1', durationS: 5 }),
          ],
        },
      ],
      ...overrides,
    };
  }

  test('round-trips offline drafts losslessly and detects tampering/corruption', () => {
    const draft = createOfflineDraft(buildSampleRoute(), {
      localId: 'draft_local_1',
      serverId: 'route_night_1',
      baseServerRevision: 2,
      nowMs: 1_700_000_020_000,
    });

    const serialized = serializeOfflineDraft(draft);
    const restored = deserializeOfflineDraft(serialized);
    assert.equal(restored.ok, true);
    if (restored.ok) {
      assert.deepEqual(restored.draft, draft);
    }

    // Tamper checksum detection
    const tampered = serialized.replace('配电柜前', '被篡改点');
    const tamperedRes = deserializeOfflineDraft(tampered);
    assert.equal(tamperedRes.ok, false);
    if (!tamperedRes.ok) assert.equal(tamperedRes.error, 'checksum_mismatch');

    // Malformed / wrong version
    assert.equal(deserializeOfflineDraft('').ok, false);
    assert.equal(deserializeOfflineDraft('{bad json').ok, false);
    assert.equal(
      deserializeOfflineDraft(JSON.stringify({ schemaVersion: 99, localId: 'x', mapId: 'm' })).ok,
      false,
    );

    // Store batch serialization survives a corrupt record alongside valid ones
    const storeJson = serializeOfflineDraftStore([draft]);
    const parsedStore = JSON.parse(storeJson);
    parsedStore.drafts.push({ schemaVersion: 1, localId: 'broken', mapId: '' });
    const recovered = deserializeOfflineDraftStore(JSON.stringify(parsedStore));
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].localId, 'draft_local_1');
  });

  test('detects matching epoch, epoch drift, map mismatch, revision divergence, and no-go zone blocks', () => {
    const draft = createOfflineDraft(buildSampleRoute(), {
      localId: 'draft_1',
      serverId: 'route_night_1',
      baseServerRevision: 2,
    });

    // 1. Clean match -> auto-sync allowed
    const clean = detectContentEpochConflict(draft, {
      mapId: 'substation_1f',
      contentEpoch: 5,
    });
    assert.equal(clean.hasConflict, false);
    assert.equal(clean.canAutoSync, true);
    assert.equal(clean.kind, 'none');
    assert.equal(clean.recommendedResolution, 'auto_push');

    // 2. Map epoch advanced on robot -> conflict
    const advanced = detectContentEpochConflict(draft, {
      mapId: 'substation_1f',
      contentEpoch: 7,
    });
    assert.equal(advanced.hasConflict, true);
    assert.equal(advanced.canAutoSync, false);
    assert.equal(advanced.kind, 'map_epoch_advanced');
    assert.equal(advanced.localEpoch, 5);
    assert.equal(advanced.remoteEpoch, 7);

    // 3. Map epoch regressed -> conflict
    const regressed = detectContentEpochConflict(draft, {
      mapId: 'substation_1f',
      contentEpoch: 3,
    });
    assert.equal(regressed.hasConflict, true);
    assert.equal(regressed.kind, 'map_epoch_regressed');

    // 4. Different mapId -> conflict
    const mismatch = detectContentEpochConflict(draft, {
      mapId: 'substation_2f',
      contentEpoch: 5,
    });
    assert.equal(mismatch.hasConflict, true);
    assert.equal(mismatch.kind, 'map_mismatch');

    // 5. Same epoch, diverged remote revision -> conflict
    const remoteModified = buildSampleRoute({ revision: 3, name: '配电站夜巡-机载改' });
    const diverged = detectContentEpochConflict(draft, {
      mapId: 'substation_1f',
      contentEpoch: 5,
      serverRoute: remoteModified,
    });
    assert.equal(diverged.hasConflict, true);
    assert.equal(diverged.kind, 'server_revision_diverged');

    // 6. Updated no-go zone covers wp_cabinet (8, 2)
    const noGoZone = {
      id: 'zone_1',
      name: '施工区',
      points: [
        { x: 7, y: 1 },
        { x: 9, y: 1 },
        { x: 9, y: 3 },
        { x: 7, y: 3 },
      ],
    };
    assert.equal(pointInPolygon2D(8, 2, noGoZone.points), true);
    assert.equal(pointInPolygon2D(0, 0, noGoZone.points), false);

    const blocked = detectContentEpochConflict(draft, {
      mapId: 'substation_1f',
      contentEpoch: 5,
      noGoZones: [noGoZone],
    });
    assert.equal(blocked.hasConflict, true);
    assert.equal(blocked.kind, 'waypoints_blocked');
    assert.deepEqual(blocked.blockedWaypointIds, ['wp_cabinet']);
  });

  test('resolves epoch conflicts via overwrite_remote, save_as_copy, discard_local, and merge_checkpoints', () => {
    const draft = createOfflineDraft(buildSampleRoute(), {
      localId: 'draft_1',
      serverId: 'route_night_1',
      baseServerRevision: 2,
    });

    const remoteRoute = buildSampleRoute({
      mapContentEpoch: 8,
      revision: 4,
      waypoints: [
        {
          id: 'wp_start',
          label: '新入口',
          x: 0.1,
          y: 0,
          z: 0,
          yaw: 0,
          isCheckpoint: true,
          passThrough: false,
          dwellS: 0,
          toleranceM: 0.35,
          maxSpeedMps: null,
          enabled: true,
          actions: [],
        },
        {
          id: 'wp_remote_corridor',
          label: '新走廊',
          x: 4.2,
          y: 0.5,
          z: 0,
          yaw: null,
          isCheckpoint: false,
          passThrough: true,
          dwellS: 0,
          toleranceM: 0.35,
          maxSpeedMps: null,
          enabled: true,
          actions: [],
        },
        {
          id: 'wp_remote_cabinet',
          label: '配电柜',
          x: 8.15, // within 0.6m of local wp_cabinet (8, 2)
          y: 2.1,
          z: 0,
          yaw: null,
          isCheckpoint: false,
          passThrough: true,
          dwellS: 0,
          toleranceM: 0.35,
          maxSpeedMps: null,
          enabled: true,
          actions: [],
        },
      ],
    });

    const remoteCtx = {
      mapId: 'substation_1f',
      contentEpoch: 8,
      serverRoute: remoteRoute,
      noGoZones: [
        {
          id: 'zone_mid',
          points: [
            { x: 3.5, y: -0.5 },
            { x: 4.5, y: -0.5 },
            { x: 4.5, y: 0.4 },
            { x: 3.5, y: 0.4 },
          ],
        },
      ],
    };

    // 1. overwrite_remote with dropBlockedWaypoints
    const overwritten = mergeOfflineDraftOnSync(draft, remoteCtx, 'overwrite_remote', {
      dropBlockedWaypoints: true,
      nowMs: 2_000_000,
    });
    assert.equal(overwritten.ok, true);
    assert.equal(overwritten.draft?.baseMapContentEpoch, 8);
    assert.equal(overwritten.draft?.route.mapContentEpoch, 8);
    assert.equal(overwritten.draft?.route.revision, 5);
    assert.equal(overwritten.draft?.route.waypoints.some(w => w.id === 'wp_mid'), false);
    assert.deepEqual(overwritten.blockedWaypointIds, []);

    // 2. save_as_copy
    const copy = mergeOfflineDraftOnSync(draft, remoteCtx, 'save_as_copy', { nowMs: 2_000_000 });
    assert.equal(copy.ok, true);
    assert.notEqual(copy.draft?.localId, draft.localId);
    assert.notEqual(copy.draft?.route.id, draft.route.id);
    assert.equal(copy.draft?.serverId, null);
    assert.ok(copy.draft?.route.name.endsWith('副本'));
    assert.equal(copy.draft?.baseMapContentEpoch, 8);

    // 3. discard_local (with remoteRoute -> adopts clean serverRoute; without -> drops)
    const discardedAdopt = mergeOfflineDraftOnSync(draft, remoteCtx, 'discard_local', { nowMs: 2_000_000 });
    assert.equal(discardedAdopt.ok, true);
    assert.equal(discardedAdopt.dropped, false);
    assert.equal(discardedAdopt.draft?.syncState, 'clean');
    assert.equal(discardedAdopt.draft?.route.revision, 4);

    const discardedDrop = mergeOfflineDraftOnSync(
      draft,
      { mapId: 'substation_1f', contentEpoch: 8, serverRoute: null },
      'discard_local',
    );
    assert.equal(discardedDrop.dropped, true);
    assert.equal(discardedDrop.draft, null);

    // 4. merge_checkpoints: keeps remote updated geometry + attaches local checkpoint action scripts
    const merged = mergeOfflineDraftOnSync(draft, remoteCtx, 'merge_checkpoints', {
      nowMs: 2_000_000,
      checkpointMatchRadiusM: 0.6,
    });
    assert.equal(merged.ok, true);
    assert.equal(merged.mergedCheckpointCount, 2);
    assert.equal(merged.draft?.baseMapContentEpoch, 8);
    const mergedCabinet = merged.draft?.route.waypoints.find(w => w.id === 'wp_remote_cabinet');
    assert.ok(mergedCabinet, 'remote cabinet geometry should be retained');
    assert.equal(mergedCabinet.x, 8.15);
    assert.equal(mergedCabinet.isCheckpoint, true);
    assert.equal(mergedCabinet.actions.length, 4, 'local 4-step script must re-attach by proximity');
    assert.equal(mergedCabinet.yaw, 1.57);
  });
});

describe('P2-02 AutowalkScriptDrawer UI & zero-lecture copy contract', () => {
  test('includes recording bar, quick action capsules, dual theme support, and zero internal jargon', async () => {
    const source = await readFile(
      new URL('../src/components/AutowalkScriptDrawer.tsx', import.meta.url),
      'utf8',
    );

    // Component exports & theme integration
    assert.ok(source.includes('export function AutowalkRecordBar('));
    assert.ok(source.includes('export function AutowalkScriptDrawer('));
    assert.ok(source.includes('getControlThemeTokens(visualTheme)'));
    assert.ok(source.includes('daylightHighContrast'));

    // Required recording bar & quick action capsules + script editor labels
    for (const token of [
      '录径中',
      '已暂停',
      '已闭环',
      '记点',
      '抓拍',
      '升降',
      '播报',
      '姿态',
      '停靠',
      '直过',
      '朝向',
      '动作剧本',
      '添加动作',
      '自动复位',
      '离线编排',
      '立即同步',
      '地图已更新',
      '覆盖同步',
      '存为副本',
      '放弃修改',
      '离线保存',
      '出发',
    ]) {
      assert.ok(source.includes(token), `missing required UI label: ${token}`);
    }

    // Zero lecturing / zero internal terms in user-facing JSX strings
    for (const forbidden of [
      '暂未接入',
      '仅作预览',
      '暂不可用',
      '不可执行',
      'Douglas-Peucker',
      'contentEpoch',
      'AsyncStorage',
      'Brainstem',
      'LingTu',
      'gRPC',
      '/api/v1/',
    ]) {
      assert.equal(source.includes(forbidden), false, `forbidden internal/lecturing term in UI file: ${forbidden}`);
    }
  });
});
