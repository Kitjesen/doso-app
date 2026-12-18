import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

import * as arProjection from '../src/features/control/arPathProjection.ts';
import * as controlTheme from '../src/features/control/controlTheme.ts';

const {
  DEFAULT_THUNDER_V4_CALIBRATION,
  advanceArFlowPhase,
  composeRigidMatrix4x4,
  computeHorizonScreenY,
  computeViewportTransform,
  imagePixelToScreen,
  invertRigidMatrix4x4,
  isValidRigidMatrix4x4,
  multiplyMatrix4x4,
  projectMapPointToScreen,
  projectPathToArOverlay,
  screenToImagePixel,
  smoothRobotAttitude,
  transformDirectionMatrix4x4,
  unprojectScreenToGround,
} = arProjection;

const require = createRequire(import.meta.url);
const jsxRuntime = require('react/jsx-runtime');

const VIEWPORT_960_540 = { width: 960, height: 540, fitMode: 'cover' };
const VIEWPORT_800_600_CONTAIN = { width: 800, height: 600, fitMode: 'contain' };
const LEVEL_POSE = { x: 0, y: 0, z: 0.39, roll: 0, pitch: 0, yaw: 0 };

/**
 * Lightweight deterministic React renderer for testing FpvArPathOverlay.tsx in Node
 * without pulling in react-native runtime or external test renderers.
 */
function loadFpvArPathOverlayHarness() {
  const source = readFileSync(
    new URL('../src/components/FpvArPathOverlay.tsx', import.meta.url),
    'utf8',
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  let hookCursor = 0;
  const hookSlots = [];
  const effectCleanups = [];
  const scheduledTimers = [];

  const reactStub = {
    memo: comp => comp,
    useState(initial) {
      const idx = hookCursor++;
      if (!(idx in hookSlots)) {
        hookSlots[idx] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = next => {
        hookSlots[idx] = typeof next === 'function' ? next(hookSlots[idx]) : next;
      };
      return [hookSlots[idx], setState];
    },
    useMemo(factory, _deps) {
      const idx = hookCursor++;
      hookSlots[idx] = factory();
      return hookSlots[idx];
    },
    useCallback(fn, _deps) {
      const idx = hookCursor++;
      hookSlots[idx] = fn;
      return fn;
    },
    useEffect(effect, _deps) {
      const idx = hookCursor++;
      const prevCleanup = effectCleanups[idx];
      if (typeof prevCleanup === 'function') prevCleanup();
      const cleanup = effect();
      effectCleanups[idx] = typeof cleanup === 'function' ? cleanup : null;
    },
  };

  const rnStub = {
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    StyleSheet: {
      create: value => value,
      absoluteFill: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
      absoluteFillObject: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
    },
  };

  const mod = { exports: {} };
  vm.runInNewContext(compiled, {
    module: mod,
    exports: mod.exports,
    setTimeout(fn, ms) {
      const id = scheduledTimers.length + 1;
      scheduledTimers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const found = scheduledTimers.find(item => item.id === id);
      if (found) found.cleared = true;
    },
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (name === 'react-native') return rnStub;
      if (name === '../features/control/arPathProjection') return arProjection;
      if (name === '../features/control/controlTheme') return controlTheme;
      throw new Error(`Unexpected dependency in FpvArPathOverlay: ${name}`);
    },
  });

  function renderTree(props) {
    hookCursor = 0;
    return mod.exports.FpvArPathOverlay(props);
  }

  function resetHooks() {
    for (const cleanup of effectCleanups) {
      if (typeof cleanup === 'function') cleanup();
    }
    effectCleanups.length = 0;
    hookSlots.length = 0;
    scheduledTimers.length = 0;
    hookCursor = 0;
  }

  function flushTimers() {
    for (const item of [...scheduledTimers]) {
      if (!item.cleared) {
        item.cleared = true;
        item.fn();
      }
    }
  }

  return {
    exports: mod.exports,
    renderTree,
    resetHooks,
    flushTimers,
    scheduledTimers,
  };
}

function walkElements(node, visitor) {
  if (node === null || node === undefined || typeof node === 'boolean') return;
  if (Array.isArray(node)) {
    for (const child of node) walkElements(child, visitor);
    return;
  }
  if (typeof node === 'object' && 'type' in node) {
    visitor(node);
    const children = node.props?.children;
    if (children !== undefined) walkElements(children, visitor);
  }
}

function findByTestId(root, testID) {
  let found = null;
  walkElements(root, el => {
    if (!found && el.props?.testID === testID) found = el;
  });
  return found;
}

function findAllByTestIdPrefix(root, prefix) {
  const results = [];
  walkElements(root, el => {
    if (typeof el.props?.testID === 'string' && el.props.testID.startsWith(prefix)) {
      results.push(el);
    }
  });
  return results;
}

function collectRenderedText(root) {
  const texts = [];
  walkElements(root, el => {
    if (el.type === 'Text') {
      const raw = el.props?.children;
      if (typeof raw === 'string' || typeof raw === 'number') {
        texts.push(String(raw));
      } else if (Array.isArray(raw)) {
        texts.push(raw.filter(v => typeof v === 'string' || typeof v === 'number').join(''));
      }
    }
  });
  return texts;
}

function flattenStyle(style) {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  return typeof style === 'object' ? style : {};
}

// ---------------------------------------------------------------------------
// 1. Calibration, Rigid 4x4 Transforms & Viewport Mapping
// ---------------------------------------------------------------------------

test('Thunder V4 calibration has valid orthonormal 4x4 extrinsic and 20-deg downward optical axis', () => {
  const cal = DEFAULT_THUNDER_V4_CALIBRATION;
  assert.equal(cal.fx, 615);
  assert.equal(cal.fy, 615);
  assert.equal(cal.cx, 320);
  assert.equal(cal.cy, 240);
  assert.equal(cal.width, 640);
  assert.equal(cal.height, 480);
  assert.equal(cal.extrinsicBaseToCam.length, 16);
  assert.equal(isValidRigidMatrix4x4(cal.extrinsicBaseToCam), true);

  // Verify T * inv(T) == Identity
  const inv = invertRigidMatrix4x4(cal.extrinsicBaseToCam);
  const prod = multiplyMatrix4x4(cal.extrinsicBaseToCam, inv);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      const expected = col === row ? 1 : 0;
      assert.ok(
        Math.abs(prod[col * 4 + row] - expected) < 1e-12,
        `T*inv(T)[${row},${col}] = ${prod[col * 4 + row]}, expected ${expected}`,
      );
    }
  }

  // Camera +Z optical axis in base_link should point forward (+X) and 20 deg down (-Z).
  const opticalInBase = transformDirectionMatrix4x4(cal.extrinsicBaseToCam, { x: 0, y: 0, z: 1 });
  const pitchDownDeg = Math.asin(-opticalInBase.z) * (180 / Math.PI);
  assert.ok(opticalInBase.x > 0.93 && opticalInBase.x < 0.95);
  assert.ok(Math.abs(opticalInBase.y) < 1e-6);
  assert.ok(Math.abs(pitchDownDeg - 20.0) < 0.05, `expected ~20 deg downward tilt, got ${pitchDownDeg}`);

  // Camera +X (image right) in base_link should point to -Y (right).
  const rightInBase = transformDirectionMatrix4x4(cal.extrinsicBaseToCam, { x: 1, y: 0, z: 0 });
  assert.ok(Math.abs(rightInBase.x) < 1e-6);
  assert.ok(Math.abs(rightInBase.y - (-1)) < 1e-6);
  assert.ok(Math.abs(rightInBase.z) < 1e-6);
});

test('Viewport cover/contain/fill transforms are exact mathematical inverses', () => {
  for (const fitMode of ['cover', 'contain', 'fill']) {
    const vp = { width: 960, height: 540, fitMode };
    const xform = computeViewportTransform(DEFAULT_THUNDER_V4_CALIBRATION, vp);
    assert.ok(xform);
    for (const [u, v] of [[0, 0], [320, 240], [640, 480], [123.45, 378.9]]) {
      const scr = imagePixelToScreen(u, v, xform);
      const back = screenToImagePixel(scr.x, scr.y, xform);
      assert.ok(Math.abs(back.x - u) < 1e-10);
      assert.ok(Math.abs(back.y - v) < 1e-10);
    }
  }
  // Specific 640x480 -> 960x540 cover crop check: scale=1.5, offsetX=0, offsetY=-90
  const cover = computeViewportTransform(DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(cover.scaleX, 1.5);
  assert.equal(cover.scaleY, 1.5);
  assert.equal(cover.offsetX, 0);
  assert.equal(cover.offsetY, -90);
});

// ---------------------------------------------------------------------------
// 2. Forward Pinhole Projection & Behind-Camera Culling
// ---------------------------------------------------------------------------

test('Forward projection maps optical-axis ground hit to image/viewport center and preserves left-right sign', () => {
  // Camera origin is at z_map = 0.39 + 0.113707 = 0.503707 m above ground (z = 0).
  // Optical axis tilts down 20 deg => hits z = 0 at dx = 0.503707 / tan(20 deg) = 1.38392 m ahead of cam.
  const camHeight = 0.39 + 0.11370714960317;
  const hitX = 0.423358800364963 + camHeight / Math.tan((20 * Math.PI) / 180);
  const hitY = -0.000496202974186816;

  const centerProj = projectMapPointToScreen(
    { x: hitX, y: hitY, z: 0 },
    LEVEL_POSE,
    DEFAULT_THUNDER_V4_CALIBRATION,
    VIEWPORT_960_540,
  );
  assert.equal(centerProj.visible, true);
  assert.equal(centerProj.inViewport, true);
  assert.ok(Math.abs(centerProj.imageU - 320) < 0.05, `imageU=${centerProj.imageU}`);
  assert.ok(Math.abs(centerProj.imageV - 240) < 0.05, `imageV=${centerProj.imageV}`);
  assert.ok(Math.abs(centerProj.screenX - 480) < 0.1, `screenX=${centerProj.screenX}`);
  assert.ok(Math.abs(centerProj.screenY - 270) < 0.1, `screenY=${centerProj.screenY}`);

  // Left point (+Y in base_link) projects to left half of screen; right point (-Y) to right half.
  const leftProj = projectMapPointToScreen({ x: 3.0, y: 0.8, z: 0 }, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  const rightProj = projectMapPointToScreen({ x: 3.0, y: -0.8, z: 0 }, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(leftProj.visible, true);
  assert.equal(rightProj.visible, true);
  assert.ok(leftProj.screenX < 480, `left point should be left of center, got ${leftProj.screenX}`);
  assert.ok(rightProj.screenX > 480, `right point should be right of center, got ${rightProj.screenX}`);
  assert.ok(Math.abs((leftProj.screenX + rightProj.screenX) * 0.5 - 480) < 1.0);

  // Points behind camera or inside near-clip plane are cleanly rejected.
  const behind = projectMapPointToScreen({ x: -2.0, y: 0, z: 0 }, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(behind.visible, false);
  assert.equal(behind.clippedBehindCamera, true);

  const tooNear = projectMapPointToScreen({ x: 0.5, y: 0, z: 0.45 }, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(tooNear.visible, false);
  assert.equal(tooNear.clippedBehindCamera, true);
});

// ---------------------------------------------------------------------------
// 3. Closed-Loop Round-Trip Accuracy (< 1 cm)
// ---------------------------------------------------------------------------

test('Forward projection -> unprojectScreenToGround closed-loop error is < 1 cm across poses, viewports & custom calibrations', () => {
  const customCalibration = {
    fx: 520,
    fy: 540,
    cx: 310,
    cy: 230,
    width: 640,
    height: 480,
    extrinsicBaseToCam: composeRigidMatrix4x4({
      x: 0.35,
      y: 0.02,
      z: 0.18,
      roll: (-108 * Math.PI) / 180,
      pitch: (2 * Math.PI) / 180,
      yaw: (-92 * Math.PI) / 180,
    }),
    supportHeightM: 0.42,
  };

  const scenarios = [
    { name: 'origin level cover', pose: LEVEL_POSE, cal: DEFAULT_THUNDER_V4_CALIBRATION, vp: VIEWPORT_960_540 },
    {
      name: 'translated + yawed cover',
      pose: { x: 14.2, y: -7.8, z: 0.89, roll: 0, pitch: 0, yaw: 1.15 },
      cal: DEFAULT_THUNDER_V4_CALIBRATION,
      vp: VIEWPORT_960_540,
    },
    {
      name: 'pitched + rolled quadruped gait',
      pose: { x: -3.5, y: 6.1, z: 0.39, roll: 0.06, pitch: -0.05, yaw: -2.1 },
      cal: DEFAULT_THUNDER_V4_CALIBRATION,
      vp: VIEWPORT_960_540,
    },
    {
      name: 'contain viewport',
      pose: { x: 2.0, y: 1.0, z: 0.39, roll: 0, pitch: 0, yaw: Math.PI / 2 },
      cal: DEFAULT_THUNDER_V4_CALIBRATION,
      vp: VIEWPORT_800_600_CONTAIN,
    },
    {
      name: 'custom fx/fy/cx/cy + 4x4 extrinsic',
      pose: { x: 5.0, y: -2.0, z: 0.42, roll: -0.03, pitch: 0.04, yaw: 0.45 },
      cal: customCalibration,
      vp: VIEWPORT_960_540,
    },
  ];

  let testedSamples = 0;

  for (const sc of scenarios) {
    const groundZ = sc.pose.z - (sc.cal.supportHeightM ?? 0.39);
    const cy = Math.cos(sc.pose.yaw);
    const sy = Math.sin(sc.pose.yaw);

    for (const forwardM of [1.2, 2.0, 3.4, 5.5, 8.0, 10.5]) {
      for (const lateralM of [-1.2, -0.4, 0, 0.4, 1.2]) {
        const targetMap = {
          x: sc.pose.x + cy * forwardM - sy * lateralM,
          y: sc.pose.y + sy * forwardM + cy * lateralM,
          z: groundZ,
        };
        const proj = projectMapPointToScreen(targetMap, sc.pose, sc.cal, sc.vp);
        if (!proj.visible || !proj.inViewport) continue;

        const recovered = unprojectScreenToGround(proj.screenX, proj.screenY, sc.pose, sc.cal, sc.vp, {
          groundZ,
        });

        assert.equal(
          recovered.reachable,
          true,
          `[${sc.name}] expected reachable for (${forwardM}, ${lateralM}), got reason=${recovered.reason}`,
        );
        assert.equal(recovered.source, 'ground_plane');
        assert.equal(recovered.reason, null);

        const errM = Math.hypot(
          recovered.mapX - targetMap.x,
          recovered.mapY - targetMap.y,
          recovered.mapZ - targetMap.z,
        );
        assert.ok(
          errM < 0.001,
          `[${sc.name}] round-trip error ${errM * 100} cm exceeded 0.1 cm (< 1 cm requirement)`,
        );

        const expectedDist = Math.hypot(forwardM, lateralM);
        assert.ok(Math.abs(recovered.distanceM - expectedDist) < 0.001);
        testedSamples += 1;
      }
    }
  }

  assert.ok(testedSamples >= 60, `Expected broad grid coverage, tested ${testedSamples} samples`);
});

// ---------------------------------------------------------------------------
// 4. Sky / Horizon / Over-Range >12m / Wall / Invalid Input Rejection
// ---------------------------------------------------------------------------

test('unprojectScreenToGround rejects sky, horizon, >12m distant ground/wall, <0.6m too close, and depth walls', () => {
  // Slight nose-up pitch (-6 deg) brings sky, horizon, >12m ground, and near ground all inside 16:9 cover viewport.
  const slightPitchUpPose = { x: 0, y: 0, z: 0.39, roll: 0, pitch: (-6 * Math.PI) / 180, yaw: 0 };
  const horizonY = computeHorizonScreenY(slightPitchUpPose, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.ok(horizonY !== null && horizonY > 10 && horizonY < 200, `unexpected horizonY=${horizonY}`);

  // Sky above horizon -> reachable: false, reason: 'above_horizon'
  const skyHit = unprojectScreenToGround(480, Math.max(1, horizonY - 25), slightPitchUpPose, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(skyHit.reachable, false);
  assert.equal(skyHit.reason, 'above_horizon');

  // Directly on horizon -> reachable: false, reason: 'above_horizon'
  const horizonHit = unprojectScreenToGround(480, horizonY, slightPitchUpPose, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(horizonHit.reachable, false);
  assert.equal(horizonHit.reason, 'above_horizon');

  // Distant ground at 14.5 m (> 12 m limit) inside 16:9 cover viewport -> rejected as too_far
  const farGroundProj = projectMapPointToScreen({ x: 14.5, y: 0, z: 0 }, slightPitchUpPose, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(farGroundProj.visible, true);
  assert.equal(farGroundProj.inViewport, true);
  const farHit = unprojectScreenToGround(farGroundProj.screenX, farGroundProj.screenY, slightPitchUpPose, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(farHit.reachable, false);
  assert.equal(farHit.reason, 'too_far');
  assert.ok(farHit.distanceM > 12.0);

  // Also verify level robot in uncropped 4:3 contain viewport rejects 14.5 m as too_far
  const levelFarContain = projectMapPointToScreen({ x: 14.5, y: 0, z: 0 }, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_800_600_CONTAIN);
  assert.equal(levelFarContain.inViewport, true);
  const levelFarHit = unprojectScreenToGround(levelFarContain.screenX, levelFarContain.screenY, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_800_600_CONTAIN);
  assert.equal(levelFarHit.reachable, false);
  assert.equal(levelFarHit.reason, 'too_far');

  // Just inside 12 m limit (11.2 m) -> reachable: true
  const insideLimitProj = projectMapPointToScreen({ x: 11.2, y: 0, z: 0 }, slightPitchUpPose, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(insideLimitProj.visible, true);
  assert.equal(insideLimitProj.inViewport, true);
  const insideLimitHit = unprojectScreenToGround(insideLimitProj.screenX, insideLimitProj.screenY, slightPitchUpPose, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(insideLimitHit.reachable, true);
  assert.ok(Math.abs(insideLimitHit.distanceM - 11.2) < 0.01);

  // Too close (< 0.6 m) -> rejected as too_close
  const nearGroundProj = projectMapPointToScreen({ x: 0.55, y: 0, z: 0 }, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540, 0.1);
  if (nearGroundProj.inViewport) {
    const nearHit = unprojectScreenToGround(nearGroundProj.screenX, nearGroundProj.screenY, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
    assert.equal(nearHit.reachable, false);
    assert.equal(nearHit.reason, 'too_close');
  }

  // Depth-assisted vertical wall rejection: ray at upper screen with depth Z=2.5m hits z >> groundZ -> wall_or_obstacle
  const wallHit = unprojectScreenToGround(480, 40, slightPitchUpPose, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540, {
    depthSampleZ_M: 2.5,
  });
  assert.equal(wallHit.reachable, false);
  assert.equal(wallHit.source, 'depth_map');
  assert.equal(wallHit.reason, 'wall_or_obstacle');

  // Depth-assisted valid ground hit at 3.4 m -> reachable: true, source: 'depth_map'
  const groundTarget = { x: 3.4, y: 0.0, z: 0 };
  const groundProj = projectMapPointToScreen(groundTarget, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  const depthGroundHit = unprojectScreenToGround(groundProj.screenX, groundProj.screenY, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540, {
    depthSampleZ_M: groundProj.depthM,
  });
  assert.equal(depthGroundHit.reachable, true);
  assert.equal(depthGroundHit.source, 'depth_map');
  assert.ok(Math.abs(depthGroundHit.mapX - 3.4) < 0.001);

  // Out-of-bounds & invalid inputs fail closed safely
  const oob = unprojectScreenToGround(-5, 300, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(oob.reachable, false);
  assert.equal(oob.reason, 'out_of_bounds');

  const nanHit = unprojectScreenToGround(Number.NaN, 300, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(nanHit.reachable, false);
  assert.equal(nanHit.reason, 'invalid_input');
});

// ---------------------------------------------------------------------------
// 5. AR Ground Path Ribbon, Perspective Foreshortening, Behind-Camera Clipping & Flow
// ---------------------------------------------------------------------------

test('projectPathToArOverlay builds perspective ground ribbon, narrows with depth, and flows arrows forward', () => {
  const straightPath = [
    { x: 1.0, y: 0, z: 0 },
    { x: 3.5, y: 0, z: 0 },
    { x: 6.5, y: 0, z: 0 },
  ];
  const res0 = projectPathToArOverlay(straightPath, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540, {
    flowPhaseM: 0,
  });

  assert.ok(res0.segments.length >= 8, `expected subdivided segments, got ${res0.segments.length}`);
  assert.equal(res0.ribbonPolygon.length, res0.leftEdge.length + res0.rightEdge.length);
  assert.ok(res0.arrows.length >= 3, `expected flowing arrows, got ${res0.arrows.length}`);
  assert.ok(res0.goalMarker !== null);
  assert.equal(res0.goalMarker.inViewport, true);

  // Perspective foreshortening: near ribbon width strictly > far ribbon width
  const firstSeg = res0.segments[0];
  const lastSeg = res0.segments[res0.segments.length - 1];
  assert.ok(
    firstSeg.widthNearPx > lastSeg.widthFarPx * 1.5,
    `expected perspective narrowing: near=${firstSeg.widthNearPx}, far=${lastSeg.widthFarPx}`,
  );
  // Perspective elevation: further points appear higher on screen (smaller screenY)
  assert.ok(firstSeg.centerNear.y > lastSeg.centerFar.y);

  // Advancing flowPhaseM moves arrows monotonically forward along path (smaller screenY / larger arc)
  const nextPhase = advanceArFlowPhase(0, 0.8, 0.4, 0.9);
  assert.ok(Math.abs(nextPhase - 0.32) < 1e-6);
  const res1 = projectPathToArOverlay(straightPath, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540, {
    flowPhaseM: nextPhase,
  });
  assert.ok(res1.arrows[0].distanceAlongPathM > res0.arrows[0].distanceAlongPathM);
  assert.ok(res1.arrows[0].screenY < res0.arrows[0].screenY);

  // Idle velocity floors at 0.3 m/s breathing speed
  assert.ok(Math.abs(advanceArFlowPhase(0, 0, 1.0, 0.9) - 0.3) < 1e-6);

  // Curved path flags higher turnSharpness around the corner
  const bentPath = [
    { x: 1.5, y: 0, z: 0 },
    { x: 3.5, y: 0, z: 0 },
    { x: 3.5, y: 2.0, z: 0 },
  ];
  const bentRes = projectPathToArOverlay(bentPath, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  const maxTurn = Math.max(...bentRes.segments.map(s => s.turnSharpness));
  assert.ok(maxTurn > 0.3, `expected corner turnSharpness > 0.3, got ${maxTurn}`);
});

test('projectPathToArOverlay clips behind-camera paths cleanly and obeys groundSnapMode + attitude smoothing', () => {
  // Path starting 2.5 m behind the robot and extending 5 m forward
  const crossingPath = [
    { x: -2.5, y: 0, z: 1.8 }, // intentionally elevated Z to test robot_floor snap
    { x: 0.0, y: 0, z: 1.8 },
    { x: 5.0, y: 0, z: 1.8 },
  ];
  const res = projectPathToArOverlay(crossingPath, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540, {
    groundSnapMode: 'robot_floor',
  });
  assert.ok(res.clippedBehindCameraCount > 0);
  assert.ok(res.segments.length > 0);
  for (const seg of res.segments) {
    assert.ok(seg.depthM >= 0.35);
    for (const pt of seg.polygon) {
      assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y));
    }
  }
  // Because groundSnapMode='robot_floor' snaps Z=1.8 -> Z=0, goalMarker matches ground projection at (5,0,0)
  const expectedGoal = projectMapPointToScreen({ x: 5.0, y: 0, z: 0 }, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.ok(Math.abs(res.goalMarker.screenY - expectedGoal.screenY) < 0.5);

  // preserve_z keeps elevated stair step Z=0.25m (projects higher on screen than ground Z=0)
  const elevatedRes = projectPathToArOverlay(
    [{ x: 2.0, y: 0, z: 0.25 }, { x: 5.0, y: 0, z: 0.25 }],
    LEVEL_POSE,
    DEFAULT_THUNDER_V4_CALIBRATION,
    VIEWPORT_960_540,
    { groundSnapMode: 'preserve_z' },
  );
  assert.ok(elevatedRes.goalMarker !== null);
  assert.ok(elevatedRes.goalMarker.screenY < expectedGoal.screenY - 25);

  // Path entirely behind the camera is completely culled
  const behindOnlyPath = [
    { x: -1.0, y: 0, z: 0 },
    { x: -5.0, y: 0, z: 0 },
  ];
  const behindRes = projectPathToArOverlay(behindOnlyPath, LEVEL_POSE, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(behindRes.segments.length, 0);
  assert.equal(behindRes.arrows.length, 0);
  assert.equal(behindRes.goalMarker, null);
  assert.ok(behindRes.clippedBehindCameraCount > 0);

  // Attitude complementary low-pass filter damps step impulse smoothly
  const step1 = smoothRobotAttitude({ roll: 0, pitch: 0 }, { roll: 0.2, pitch: -0.1 }, 0.08, 0.08);
  const expectedAlpha = 1 - Math.exp(-1);
  assert.ok(Math.abs(step1.roll - 0.2 * expectedAlpha) < 1e-6);
  assert.ok(Math.abs(step1.pitch - (-0.1) * expectedAlpha) < 1e-6);
});

// ---------------------------------------------------------------------------
// 6. FpvArPathOverlay Component Rendering, Dual Theme, Ergonomics & Copy Audit
// ---------------------------------------------------------------------------

test('FpvArPathOverlay renders perspective ribbon, reticle, and `3.4m · 去这里 · 取消` with callbacks & glove hit targets', () => {
  const harness = loadFpvArPathOverlayHarness();
  const samplePath = [
    { x: 1.0, y: 0, z: 0 },
    { x: 4.5, y: 0.2, z: 0 },
  ];
  const reachableCandidate = {
    screenX: 460,
    screenY: 300,
    mapX: 3.4,
    mapY: 0,
    mapZ: 0,
    distanceM: 3.4,
    source: 'ground_plane',
    reachable: true,
    reason: null,
  };

  let confirmed = null;
  let cancelledCount = 0;

  const tree = harness.renderTree({
    pathPoints: samplePath,
    robotPose: LEVEL_POSE,
    viewportWidth: 960,
    viewportHeight: 540,
    theme: 'darkGlass',
    candidate: reachableCandidate,
    onConfirmTarget: c => { confirmed = c; },
    onCancelTarget: () => { cancelledCount += 1; },
  });

  // Path layer must be pointerEvents="none" so it never steals touches
  const pathLayer = findByTestId(tree, 'fpv-ar-path-layer');
  assert.ok(pathLayer);
  assert.equal(pathLayer.props.pointerEvents, 'none');

  // Rendered ribbon segments, rails, flowing arrows, goal beacon, reticle
  assert.ok(findAllByTestIdPrefix(tree, 'fpv-ar-ribbon-body-').length >= 4);
  assert.ok(findAllByTestIdPrefix(tree, 'fpv-ar-ribbon-rail-left-').length >= 4);
  assert.ok(findAllByTestIdPrefix(tree, 'fpv-ar-ribbon-rail-right-').length >= 4);
  assert.ok(findAllByTestIdPrefix(tree, 'fpv-ar-arrow-').length >= 2);
  assert.ok(findByTestId(tree, 'fpv-ar-goal-beacon'));
  assert.ok(findByTestId(tree, 'fpv-ar-reticle'));

  // Exact short labels: `3.4m`, `去这里`, `取消`
  const texts = collectRenderedText(tree);
  assert.deepEqual(texts, ['3.4m', '去这里', '取消']);

  // Confirm & cancel callbacks + glove-friendly hitSlop & min dimensions
  const confirmBtn = findByTestId(tree, 'fpv-ar-confirm-button');
  const cancelBtn = findByTestId(tree, 'fpv-ar-cancel-button');
  assert.ok(confirmBtn && cancelBtn);
  assert.ok(confirmBtn.props.hitSlop.top >= 6 && confirmBtn.props.hitSlop.bottom >= 6);
  const confirmStyle = flattenStyle(confirmBtn.props.style);
  assert.ok(confirmStyle.minHeight >= 36 && confirmStyle.minWidth >= 44);

  confirmBtn.props.onPress();
  assert.equal(confirmed, reachableCandidate);
  cancelBtn.props.onPress();
  assert.equal(cancelledCount, 1);
});

test('FpvArPathOverlay renders unreachable badge without confirm button and switches darkGlass / daylightHighContrast tokens', () => {
  const harness = loadFpvArPathOverlayHarness();
  const { computeCalloutPosition } = harness.exports;

  // Unreachable cases: above_horizon -> 无法到达, too_far -> 距离过远, too_close -> 距离过近
  for (const [reason, expectedLabel] of [
    ['above_horizon', '无法到达'],
    ['wall_or_obstacle', '无法到达'],
    ['too_far', '距离过远'],
    ['too_close', '距离过近'],
  ]) {
    const tree = harness.renderTree({
      robotPose: LEVEL_POSE,
      viewportWidth: 960,
      viewportHeight: 540,
      theme: 'darkGlass',
      candidate: {
        screenX: 480,
        screenY: 120,
        mapX: Number.NaN,
        mapY: Number.NaN,
        mapZ: Number.NaN,
        distanceM: Number.NaN,
        source: 'ground_plane',
        reachable: false,
        reason,
      },
    });
    assert.equal(findByTestId(tree, 'fpv-ar-confirm-button'), null, 'must never show confirm button when unreachable');
    assert.ok(findByTestId(tree, 'fpv-ar-unreachable-badge'));
    assert.deepEqual(collectRenderedText(tree), [expectedLabel, '取消']);
  }

  // Dual-theme visual token verification
  const samplePath = [{ x: 1.0, y: 0, z: 0 }, { x: 4.0, y: 0, z: 0 }];
  const candidate = {
    screenX: 480,
    screenY: 280,
    mapX: 3.4,
    mapY: 0,
    mapZ: 0,
    distanceM: 3.4,
    source: 'ground_plane',
    reachable: true,
    reason: null,
  };

  const darkTree = harness.renderTree({
    pathPoints: samplePath,
    robotPose: LEVEL_POSE,
    viewportWidth: 960,
    viewportHeight: 540,
    theme: 'darkGlass',
    candidate,
  });
  const daylightTree = harness.renderTree({
    pathPoints: samplePath,
    robotPose: LEVEL_POSE,
    viewportWidth: 960,
    viewportHeight: 540,
    theme: 'daylightHighContrast',
    candidate,
  });

  const darkCardStyle = flattenStyle(findByTestId(darkTree, 'fpv-ar-callout').props.style);
  const daylightCardStyle = flattenStyle(findByTestId(daylightTree, 'fpv-ar-callout').props.style);
  assert.equal(darkCardStyle.backgroundColor, 'rgba(22, 22, 22, 0.90)');
  assert.equal(darkCardStyle.borderWidth, 1);
  assert.equal(daylightCardStyle.backgroundColor, '#F8FAFC');
  assert.equal(daylightCardStyle.borderColor, '#0F172A');
  assert.equal(daylightCardStyle.borderWidth, 2);

  // Daylight ribbon rail thickens from 3.5px to 5.0px
  const darkRailStyle = flattenStyle(findByTestId(darkTree, 'fpv-ar-ribbon-rail-left-0').props.style);
  const daylightRailStyle = flattenStyle(findByTestId(daylightTree, 'fpv-ar-ribbon-rail-left-0').props.style);
  assert.equal(darkRailStyle.height, 3.5);
  assert.equal(daylightRailStyle.height, 5.0);

  // Callout never overlaps top-right E-Stop safety margin
  const nearTopRight = computeCalloutPosition(920, 20, true, 960, 540, { width: 120, height: 64 });
  const overlapsEstop = nearTopRight.left + nearTopRight.width > 960 - 120 && nearTopRight.top < 64;
  assert.equal(overlapsEstop, false, 'floating callout must never overlap top-right E-Stop');
});

test('FpvArPathOverlay long-press interaction unprojects ground vs sky and passes zero-preaching copy audit', () => {
  const harness = loadFpvArPathOverlayHarness();
  const observedCandidates = [];

  // Use slight nose-up pitch (-6 deg) so 3.4m ground, 15m distant ground, and sky are all inside 960x540 cover.
  const interactivePose = { x: 0, y: 0, z: 0.39, roll: 0, pitch: (-6 * Math.PI) / 180, yaw: 0 };

  // 1. Initial mount with no candidate
  const baseProps = {
    robotPose: interactivePose,
    viewportWidth: 960,
    viewportHeight: 540,
    theme: 'darkGlass',
    longPressDelayMs: 350,
    autoDismissMs: 3000,
    onCandidateChange: c => observedCandidates.push(c),
  };
  let tree = harness.renderTree(baseProps);
  const gesture = findByTestId(tree, 'fpv-ar-gesture-surface');
  assert.ok(gesture);
  assert.equal(gesture.props.delayLongPress, 350);
  assert.equal(findByTestId(tree, 'fpv-ar-callout'), null);

  // 2. Simulate long-press on a valid 3.4m ground pixel
  const target34 = projectMapPointToScreen({ x: 3.4, y: 0, z: 0 }, interactivePose, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(target34.inViewport, true);
  gesture.props.onLongPress({ nativeEvent: { locationX: target34.screenX, locationY: target34.screenY } });
  tree = harness.renderTree(baseProps);
  assert.equal(observedCandidates[0].reachable, true);
  assert.deepEqual(collectRenderedText(tree), ['3.4m', '去这里', '取消']);

  // 3. Auto-dismiss timer clears the unconfirmed reticle cleanly
  harness.flushTimers();
  tree = harness.renderTree(baseProps);
  assert.equal(findByTestId(tree, 'fpv-ar-callout'), null);

  // 4. Simulate long-press on distant >12m point -> shows `距离过远` + `取消` without confirm button
  const far15 = projectMapPointToScreen({ x: 15.0, y: 0, z: 0 }, interactivePose, DEFAULT_THUNDER_V4_CALIBRATION, VIEWPORT_960_540);
  assert.equal(far15.inViewport, true);
  findByTestId(tree, 'fpv-ar-gesture-surface').props.onLongPress({
    nativeEvent: { locationX: far15.screenX, locationY: far15.screenY },
  });
  tree = harness.renderTree(baseProps);
  assert.deepEqual(collectRenderedText(tree), ['距离过远', '取消']);

  // 5. Simulate long-press on sky above horizon -> shows `无法到达` + `取消` without confirm button
  findByTestId(tree, 'fpv-ar-gesture-surface').props.onLongPress({
    nativeEvent: { locationX: 480, locationY: 4 },
  });
  tree = harness.renderTree(baseProps);
  assert.deepEqual(collectRenderedText(tree), ['无法到达', '取消']);

  // 5. Strict zero-preaching / zero-internal-jargon audit across all rendered strings
  const forbiddenTerms = [
    'base_link', 'camera_optical', 'map', 'ROS', 'WebGL', 'SVG', 'RPC', 'Hz',
    'depth_map', 'ground_plane', '暂未', '预览', '不可执行', '（', '(',
  ];
  const allPossibleLabels = [
    ...collectRenderedText(tree),
    harness.exports.formatArDistanceLabel(3.4),
    harness.exports.resolveTapToGoStatusLabel('above_horizon'),
    harness.exports.resolveTapToGoStatusLabel('too_far'),
    harness.exports.resolveTapToGoStatusLabel('too_close'),
    '去这里',
    '取消',
  ];
  for (const label of allPossibleLabels) {
    assert.ok(label.length >= 2 && label.length <= 6, `label "${label}" violates 2-6 char brevity rule`);
    for (const bad of forbiddenTerms) {
      assert.equal(label.includes(bad), false, `label "${label}" leaked forbidden internal/preachy token "${bad}"`);
    }
  }

  harness.resetHooks();
});
