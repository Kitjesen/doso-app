import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

import * as autoDock from '../src/services/lingtuAutoDock.ts';
import * as controlTheme from '../src/features/control/controlTheme.ts';

const {
  AUTO_DOCK_ACTIVE_STAGES,
  AUTO_DOCK_STAGES,
  AUTO_DOCK_STAGE_LABELS,
  DEFAULT_AUTO_DOCK_CLIENT_ID,
  DEFAULT_AUTO_DOCK_POLICY,
  DEFAULT_DOCK_ALIGNMENT_TOLERANCE,
  cancelAutoDock,
  cancelLowBatteryReturnCountdown,
  createAutoDockFetchTransport,
  createInitialLowBatteryCountdownState,
  deleteDockStation,
  evaluateDockAlignment,
  evaluateLowBatteryReturnCountdown,
  formatAutoDockErrorReason,
  formatAutoDockStageBadge,
  formatDockAlignmentSummary,
  formatDockDistanceLabel,
  formatLateralErrorLabel,
  formatYawErrorLabel,
  isActiveAutoDockStage,
  normalizeAutoDockStage,
  parseAutoDockPolicy,
  parseAutoDockSseEvent,
  parseAutoDockStatus,
  parseDockAlignmentError,
  parseDockStationPose,
  readAutoDockStatus,
  readDockStation,
  retryAutoDock,
  saveDockStation,
  startAutoDock,
  triggerLowBatteryReturnImmediately,
  undockAndResume,
  updateAutoDockPolicy,
} = autoDock;

const require = createRequire(import.meta.url);
const jsxRuntime = require('react/jsx-runtime');

function loadAutoDockOverlayHarness() {
  const source = readFileSync(
    new URL('../src/components/AutoDockHudOverlay.tsx', import.meta.url),
    'utf8',
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const reactStub = {
    memo: comp => comp,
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
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (name === 'react-native') return rnStub;
      if (name === '../services/lingtuAutoDock') return autoDock;
      if (name === '../features/control/controlTheme') return controlTheme;
      throw new Error(`Unexpected AutoDockHudOverlay dependency: ${name}`);
    },
  });

  return mod.exports;
}

function collectText(node, out = []) {
  if (node == null || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out);
    return out;
  }
  if (node.props?.children !== undefined) {
    collectText(node.props.children, out);
  }
  return out;
}

function findByTestId(node, id) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findByTestId(child, id);
      if (hit) return hit;
    }
    return null;
  }
  if (node.props?.testID === id) return node;
  return node.props?.children ? findByTestId(node.props.children, id) : null;
}

function flattenStyle(style) {
  if (!style) return {};
  if (typeof style === 'function') return flattenStyle(style({ pressed: false }));
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  return typeof style === 'object' ? { ...style } : {};
}

const BANNED_UI_PATTERNS = [
  /apriltag/i,
  /\bpnp\b/i,
  /\bekf\b/i,
  /lidar/i,
  /\bbms\b/i,
  /\bsse\b/i,
  /\bhttp\b/i,
  /\b404\b/,
  /\bfsm\b/i,
  /dock_controller/i,
  /\bnavd\b/i,
  /\/api\/v1/i,
  /[()（）]/,
];

function assertZeroPreachingCopy(tree, contextLabel) {
  const texts = collectText(tree);
  assert.ok(texts.length > 0, `${contextLabel} should render visible copy`);
  for (const text of texts) {
    for (const pattern of BANNED_UI_PATTERNS) {
      assert.equal(
        pattern.test(text),
        false,
        `${contextLabel} leaked banned token/parenthesis in "${text}" (${pattern})`,
      );
    }
  }
}

// --- 1. 5-State FSM Parsing ---

test('normalizeAutoDockStage maps all 5 active FSM states, idle, failed, and backend aliases', () => {
  assert.deepEqual([...AUTO_DOCK_ACTIVE_STAGES], [
    'approaching',
    'aligning',
    'docking',
    'charging',
    'undocking',
  ]);
  assert.deepEqual([...AUTO_DOCK_STAGES], [
    'idle',
    'approaching',
    'aligning',
    'docking',
    'charging',
    'undocking',
    'failed',
  ]);

  const cases = [
    ['idle', 'idle'],
    ['IDLE', 'idle'],
    ['standby', 'idle'],
    ['COMPLETED', 'idle'],
    ['CANCELLED', 'idle'],
    ['', 'idle'],
    [null, 'idle'],
    ['approaching', 'approaching'],
    ['NAV_TO_PRE_DOCK', 'approaching'],
    ['pre_dock', 'approaching'],
    ['RETURN_TO_DOCK', 'approaching'],
    ['aligning', 'aligning'],
    ['DOCK_SEARCH', 'aligning'],
    ['SERVO_ALIGN', 'aligning'],
    ['BACK_OFF', 'aligning'],
    ['docking', 'docking'],
    ['FINAL_ENGAGE', 'docking'],
    ['ENGAGING', 'docking'],
    ['charging', 'charging'],
    ['CHARGING', 'charging'],
    ['DOCKED', 'charging'],
    ['undocking', 'undocking'],
    ['UNDOCK_RESUME', 'undocking'],
    ['LEAVING_DOCK', 'undocking'],
    ['failed', 'failed'],
    ['FAULT/HOLD', 'failed'],
    ['FAULT_HOLD', 'failed'],
    ['TIMEOUT', 'failed'],
  ];

  for (const [raw, expected] of cases) {
    assert.equal(normalizeAutoDockStage(raw), expected, `stage alias "${String(raw)}"`);
  }

  for (const stage of AUTO_DOCK_ACTIVE_STAGES) {
    assert.equal(isActiveAutoDockStage(stage), true);
    assert.ok(AUTO_DOCK_STAGE_LABELS[stage].length >= 2 && AUTO_DOCK_STAGE_LABELS[stage].length <= 6);
  }
  assert.equal(isActiveAutoDockStage('idle'), false);
  assert.equal(isActiveAutoDockStage('failed'), false);

  assert.equal(formatAutoDockStageBadge('charging').tone, 'ok');
  assert.equal(formatAutoDockStageBadge('aligning').tone, 'warn');
  assert.equal(formatAutoDockStageBadge('failed').tone, 'error');
  assert.equal(formatAutoDockStageBadge('idle').tone, 'idle');
});

test('parseAutoDockStatus and parseAutoDockSseEvent parse all 5 stages, charging metrics, and suspended mission', () => {
  assert.equal(parseAutoDockStatus(null), null);
  assert.equal(parseAutoDockStatus({}), null);
  assert.equal(parseAutoDockSseEvent('nav.status', { stage: 'aligning' }), null);

  const alignPayload = {
    stage: 'SERVO_ALIGN',
    lateral_err_cm: -2.0,
    yaw_err_deg: -0.4,
    dist_m: 0.45,
    target_locked: true,
    target_bbox_norm: [0.38, 0.32, 0.24, 0.28],
    retry_count: 1,
    max_retries: 3,
    auto_resume: true,
    resume_soc_pct: 85,
    updated_at_ms: 1_700_000_000_123,
  };
  const aligned = parseAutoDockSseEvent('dock.state', alignPayload);
  assert.ok(aligned);
  assert.equal(aligned.stage, 'aligning');
  assert.equal(aligned.active, true);
  assert.equal(aligned.rawStage, 'SERVO_ALIGN');
  assert.equal(aligned.retryCount, 1);
  assert.ok(aligned.alignment);
  assert.equal(aligned.alignment.lateralErrCm, -2);
  assert.equal(aligned.alignment.yawErrDeg, -0.4);
  assert.equal(aligned.alignment.distanceM, 0.45);
  assert.equal(aligned.alignment.targetLocked, true);
  assert.equal(aligned.alignment.withinTolerance, true);
  assert.deepEqual(aligned.alignment.targetBboxNorm, {
    x: 0.38,
    y: 0.32,
    width: 0.24,
    height: 0.28,
  });

  const chargingPayload = {
    dock: {
      stage: 'CHARGING',
      charging_soc: 68.4,
      voltage_v: 54.24,
      charge_current_a: 8.21,
      eta_min: 20,
      auto_resume: true,
      resume_soc_pct: 85,
      suspended_mission: {
        task_id: 'mission-42',
        name: '园区夜巡',
        completed_points: 4,
        total_points: 12,
        resume_point_index: 4,
      },
    },
  };
  const charging = parseAutoDockStatus(chargingPayload);
  assert.ok(charging);
  assert.equal(charging.stage, 'charging');
  assert.equal(charging.active, true);
  assert.equal(charging.charging.socPct, 68);
  assert.equal(charging.charging.voltageV, 54.2);
  assert.equal(charging.charging.currentA, 8.2);
  assert.equal(charging.charging.etaMin, 20);
  assert.equal(charging.charging.chargingConnected, true);
  assert.equal(charging.charging.motorSleeping, true);
  assert.deepEqual(charging.suspendedMission, {
    taskId: 'mission-42',
    name: '园区夜巡',
    completedPoints: 4,
    totalPoints: 12,
    resumePointIndex: 4,
  });

  const failed = parseAutoDockStatus({
    stage: 'FAULT/HOLD',
    reason_code: 'target_lost',
    retry_count: 3,
  });
  assert.ok(failed);
  assert.equal(failed.stage, 'failed');
  assert.equal(failed.active, false);
  assert.equal(failed.reason, '未找到桩位');
  assert.equal(failed.retryCount, 3);
});

// --- 2. Three-Axis Alignment Error Parsing & Formatting ---

test('parseDockAlignmentError and evaluateDockAlignment handle metric/radian units, tolerances, and compact labels', () => {
  const fromSi = parseDockAlignmentError({
    lateral_err_m: -0.02,
    yaw_err_rad: -Math.PI / 180, // -1 deg
    ex_m: 0.45,
    locked: true,
  });
  assert.ok(fromSi);
  assert.equal(fromSi.lateralErrCm, -2);
  assert.equal(fromSi.yawErrDeg, -1);
  assert.equal(fromSi.distanceM, 0.45);
  assert.equal(fromSi.withinTolerance, true);

  const evalOk = evaluateDockAlignment(fromSi, DEFAULT_DOCK_ALIGNMENT_TOLERANCE);
  assert.equal(evalOk.lateralOk, true);
  assert.equal(evalOk.yawOk, true);
  assert.equal(evalOk.distanceReady, true);
  assert.equal(evalOk.readyToEngage, true);
  assert.equal(evalOk.summaryText, '左偏 2cm · 距 0.45m');
  assert.equal(evalOk.lateralLabel, '左偏 2cm');
  assert.equal(evalOk.yawLabel, '-1.0°');
  assert.equal(evalOk.distanceLabel, '距 0.45m');
  assert.ok(evalOk.lateralRatio < 0 && evalOk.lateralRatio >= -1);
  assert.ok(evalOk.proximityRatio > 0.7 && evalOk.proximityRatio <= 1);

  // Out-of-tolerance & right offset formatting
  assert.equal(formatLateralErrorLabel(0.8), '右偏 0.8cm');
  assert.equal(formatLateralErrorLabel(-0.2), '居中');
  assert.equal(formatYawErrorLabel(0.01), '0.0°');
  assert.equal(formatYawErrorLabel(2.4), '+2.4°');
  assert.equal(formatDockDistanceLabel(0.58), '距 0.58m');
  assert.equal(
    formatDockAlignmentSummary({
      lateralErrCm: 0.8,
      yawErrDeg: -0.4,
      distanceM: 0.58,
      targetLocked: true,
      targetBboxNorm: null,
      withinTolerance: true,
    }),
    '右偏 0.8cm · 距 0.58m',
  );

  const outOfTol = evaluateDockAlignment({
    lateralErrCm: 3.6,
    yawErrDeg: 4.5,
    distanceM: 1.2,
    targetLocked: true,
    targetBboxNorm: null,
    withinTolerance: false,
  });
  assert.equal(outOfTol.lateralOk, false);
  assert.equal(outOfTol.yawOk, false);
  assert.equal(outOfTol.distanceReady, false);
  assert.equal(outOfTol.readyToEngage, false);

  const unlocked = evaluateDockAlignment({
    lateralErrCm: 0.2,
    yawErrDeg: 0.1,
    distanceM: 0.4,
    targetLocked: false,
    targetBboxNorm: null,
    withinTolerance: false,
  });
  assert.equal(unlocked.readyToEngage, false);
});

// --- 3. Low-Battery 10s Countdown Trigger Arbitrator ---

test('evaluateLowBatteryReturnCountdown enforces exact 10s countdown boundaries and single-shot trigger', () => {
  const t0 = 100_000;
  let state = createInitialLowBatteryCountdownState();

  // 21% is above default 20% threshold -> stays idle
  let res = evaluateLowBatteryReturnCountdown(state, {
    nowMs: t0,
    socPct: 21,
    voltageV: 46.2,
    dockStage: 'idle',
    dockConfigured: true,
  });
  assert.equal(res.shouldStartAutoDock, false);
  assert.equal(res.state.phase, 'idle');

  // Exact boundary 20% starts 10s countdown
  res = evaluateLowBatteryReturnCountdown(res.state, {
    nowMs: t0,
    socPct: 20,
    voltageV: 45.2,
    dockStage: 'idle',
    dockConfigured: true,
  });
  assert.equal(res.shouldStartAutoDock, false);
  assert.equal(res.state.phase, 'counting');
  assert.equal(res.state.remainingMs, 10_000);
  assert.equal(res.state.remainingSec, 10);
  assert.equal(res.state.triggerReason, 'soc');
  state = res.state;

  // Mid-countdown at +5000ms -> 5s remaining, not yet triggered
  res = evaluateLowBatteryReturnCountdown(state, {
    nowMs: t0 + 5_000,
    socPct: 19,
    dockStage: 'idle',
    dockConfigured: true,
  });
  assert.equal(res.shouldStartAutoDock, false);
  assert.equal(res.state.phase, 'counting');
  assert.equal(res.state.remainingSec, 5);
  state = res.state;

  // 1ms before deadline (+9999ms) -> 1s remaining, still NOT triggered
  res = evaluateLowBatteryReturnCountdown(state, {
    nowMs: t0 + 9_999,
    socPct: 19,
    dockStage: 'idle',
    dockConfigured: true,
  });
  assert.equal(res.shouldStartAutoDock, false);
  assert.equal(res.state.phase, 'counting');
  assert.equal(res.state.remainingSec, 1);
  state = res.state;

  // Exact deadline (+10000ms) -> triggers once!
  res = evaluateLowBatteryReturnCountdown(state, {
    nowMs: t0 + 10_000,
    socPct: 19,
    dockStage: 'idle',
    dockConfigured: true,
  });
  assert.equal(res.shouldStartAutoDock, true);
  assert.equal(res.state.phase, 'triggered');
  assert.equal(res.state.remainingMs, 0);
  assert.equal(res.state.remainingSec, 0);
  state = res.state;

  // Subsequent tick while gateway hasn't transitioned out of idle yet -> MUST NOT double-fire
  res = evaluateLowBatteryReturnCountdown(state, {
    nowMs: t0 + 11_000,
    socPct: 19,
    dockStage: 'idle',
    dockConfigured: true,
  });
  assert.equal(res.shouldStartAutoDock, false);
  assert.equal(res.state.phase, 'triggered');
});

test('evaluateLowBatteryReturnCountdown respects hysteresis, voltage backup, suppressors, cancel snooze, and immediate confirm', () => {
  const t0 = 500_000;
  let state = createInitialLowBatteryCountdownState();

  // Start at 20%
  state = evaluateLowBatteryReturnCountdown(state, {
    nowMs: t0,
    socPct: 20,
    dockStage: 'idle',
    dockConfigured: true,
  }).state;
  assert.equal(state.phase, 'counting');

  // Slight bounce to 22% (below hysteresis 20 + 3 = 23%) keeps counting
  state = evaluateLowBatteryReturnCountdown(state, {
    nowMs: t0 + 2_000,
    socPct: 22,
    dockStage: 'idle',
    dockConfigured: true,
  }).state;
  assert.equal(state.phase, 'counting');
  assert.equal(state.remainingSec, 8);

  // Recovery to 23% cancels countdown cleanly
  state = evaluateLowBatteryReturnCountdown(state, {
    nowMs: t0 + 3_000,
    socPct: 23,
    dockStage: 'idle',
    dockConfigured: true,
  }).state;
  assert.equal(state.phase, 'idle');

  // Voltage-only fallback (< 44.5V) triggers when SOC is null
  let res = evaluateLowBatteryReturnCountdown(state, {
    nowMs: t0 + 4_000,
    socPct: null,
    voltageV: 44.5,
    dockStage: 'idle',
  });
  assert.equal(res.state.phase, 'idle');

  res = evaluateLowBatteryReturnCountdown(res.state, {
    nowMs: t0 + 5_000,
    socPct: null,
    voltageV: 44.4,
    dockStage: 'idle',
  });
  assert.equal(res.state.phase, 'counting');
  assert.equal(res.state.triggerReason, 'voltage');

  // Suppressors immediately cancel counting without firing
  for (const [override, expectedReason] of [
    [{ estopActive: true }, 'estop'],
    [{ chargingConnected: true }, 'charging'],
    [{ dockStage: 'approaching' }, 'dock_busy'],
    [{ dockStage: 'failed' }, 'dock_busy'],
    [{ dockConfigured: false }, 'no_dock'],
    [{ manualOverrideActive: true }, 'manual_override'],
    [{ enabled: false }, 'disabled'],
  ]) {
    const blocked = evaluateLowBatteryReturnCountdown(res.state, {
      nowMs: t0 + 6_000,
      socPct: 15,
      dockStage: 'idle',
      dockConfigured: true,
      ...override,
    });
    assert.equal(blocked.shouldStartAutoDock, false);
    assert.equal(blocked.state.phase, 'suppressed');
    assert.equal(blocked.state.suppressedReason, expectedReason);
  }

  // Cancel & snooze window (60s)
  const cancelled = cancelLowBatteryReturnCountdown(res.state, t0 + 7_000, 60_000);
  assert.equal(cancelled.phase, 'cancelled');
  assert.equal(cancelled.snoozedUntilMs, t0 + 67_000);

  // Inside snooze window -> stays cancelled
  const duringSnooze = evaluateLowBatteryReturnCountdown(cancelled, {
    nowMs: t0 + 66_999,
    socPct: 16,
    dockStage: 'idle',
  });
  assert.equal(duringSnooze.shouldStartAutoDock, false);
  assert.equal(duringSnooze.state.phase, 'cancelled');

  // Critical SOC bypass overrides snooze when configured
  const criticalBypass = evaluateLowBatteryReturnCountdown(
    cancelled,
    { nowMs: t0 + 30_000, socPct: 10, dockStage: 'idle' },
    { bypassSnoozeBelowSocPct: 10 },
  );
  assert.equal(criticalBypass.state.phase, 'counting');

  // After snooze expires -> re-arms countdown
  const afterSnooze = evaluateLowBatteryReturnCountdown(cancelled, {
    nowMs: t0 + 67_000,
    socPct: 16,
    dockStage: 'idle',
  });
  assert.equal(afterSnooze.state.phase, 'counting');
  assert.equal(afterSnooze.state.remainingSec, 10);

  // Immediate confirmation triggers immediately
  const immediate = triggerLowBatteryReturnImmediately(afterSnooze.state, t0 + 68_000);
  assert.equal(immediate.shouldStartAutoDock, true);
  assert.equal(immediate.state.phase, 'triggered');
});

// --- 4. Gateway Wrappers, Station R/W & 404 Graceful Degradation ---

test('gateway wrappers handle dock station R/W, start/retry/cancel/undock/policy, and X-Client-Id header', async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    if (url.endsWith('/api/v1/maps/%E5%B1%95%E5%8E%85%201F/dock') && init.method === 'PUT') {
      return new Response(JSON.stringify({
        ok: true,
        dock: { map_name: '展厅 1F', x: 1.2, y: -3.4, z: 0, approach_yaw: 1.57, pre_dock_dist_m: 1.5, entry_mode: 'front', dock_id: 'dock-1' },
      }), { status: 200 });
    }
    if (url.endsWith('/api/v1/maps/%E5%B1%95%E5%8E%85%201F/dock') && init.method === 'GET') {
      return new Response(JSON.stringify({
        dock: { map_name: '展厅 1F', x: 1.2, y: -3.4, z: 0, approach_yaw: 1.57, pre_dock_dist_m: 1.5, entry_mode: 'front', dock_id: 'dock-1' },
      }), { status: 200 });
    }
    if (url.endsWith('/api/v1/dock/return') && init.method === 'POST') {
      return new Response(JSON.stringify({ ok: true, stage: 'approaching', remaining_distance_m: 8.4 }), { status: 200 });
    }
    if (url.endsWith('/api/v1/dock/retry') && init.method === 'POST') {
      return new Response(JSON.stringify({ ok: true, stage: 'aligning', retry_count: 1 }), { status: 200 });
    }
    if (url.endsWith('/api/v1/dock/cancel') && init.method === 'POST') {
      return new Response(JSON.stringify({ ok: true, stage: 'idle' }), { status: 200 });
    }
    if (url.endsWith('/api/v1/dock/undock') && init.method === 'POST') {
      return new Response(JSON.stringify({ ok: true, stage: 'undocking' }), { status: 200 });
    }
    if (url.endsWith('/api/v1/dock/policy') && init.method === 'PATCH') {
      return new Response(JSON.stringify({
        ok: true,
        policy: { low_soc_pct: 18, low_voltage_v: 44.5, resume_soc_pct: 95, auto_resume: false },
      }), { status: 200 });
    }
    if (url.endsWith('/api/v1/dock/status') && init.method === 'GET') {
      return new Response(JSON.stringify({ stage: 'charging', charging_soc: 82, charge_current_a: 6.4 }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const transport = createAutoDockFetchTransport(mockFetch);
  const origin = 'http://192.168.10.2:5050/';

  const saved = await saveDockStation(origin, '展厅 1F', { x: 1.2, y: -3.4, approachYaw: 1.57 }, transport);
  assert.equal(saved.ok, true);
  assert.equal(saved.supported, true);
  assert.equal(saved.station?.mapName, '展厅 1F');
  assert.equal(saved.station?.x, 1.2);
  assert.equal(calls[0].headers['X-Client-Id'], DEFAULT_AUTO_DOCK_CLIENT_ID);

  const loaded = await readDockStation(origin, '展厅 1F', transport);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.supported, true);
  assert.equal(loaded.station?.dockId, 'dock-1');

  const started = await startAutoDock(origin, { reason: 'low_battery', autoResume: true, resumeSocPct: 85 }, transport);
  assert.equal(started.ok, true);
  assert.equal(started.supported, true);
  assert.equal(started.status?.stage, 'approaching');
  assert.equal(started.status?.remainingDistanceM, 8.4);

  const retried = await retryAutoDock(origin, {}, transport);
  assert.equal(retried.ok, true);
  assert.equal(retried.status?.stage, 'aligning');

  const cancelled = await cancelAutoDock(origin, {}, transport);
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.status?.stage, 'idle');

  const undocked = await undockAndResume(origin, { resumeMission: true, backoutDistM: 0.8 }, transport);
  assert.equal(undocked.ok, true);
  assert.equal(undocked.message, '离桩续巡');
  assert.equal(undocked.status?.stage, 'undocking');

  const policyAck = await updateAutoDockPolicy(origin, { lowSocPct: 18, resumeSocPct: 95, autoResume: false }, transport);
  assert.equal(policyAck.ok, true);
  assert.equal(policyAck.supported, true);
  assert.equal(policyAck.policy?.lowSocPct, 18);
  assert.equal(policyAck.policy?.resumeSocPct, 95);
  assert.equal(policyAck.policy?.autoResume, false);

  const statusRes = await readAutoDockStatus(origin, transport);
  assert.equal(statusRes.ok, true);
  assert.equal(statusRes.status?.stage, 'charging');
  assert.equal(statusRes.status?.charging.socPct, 82);

  // Every request carried X-Client-Id
  assert.ok(calls.length >= 8);
  for (const call of calls) {
    assert.equal(call.headers['X-Client-Id'], DEFAULT_AUTO_DOCK_CLIENT_ID);
  }
});

test('all auto-dock gateway calls degrade gracefully to supported: false on 404/405/501 and sanitize errors', async () => {
  for (const statusCode of [404, 405, 501]) {
    const transport = async () => ({ status: statusCode, body: 'Not Found' });
    const origin = 'http://10.0.0.5:5050';

    const r1 = await readDockStation(origin, 'hall', transport);
    assert.equal(r1.ok, false);
    assert.equal(r1.supported, false);
    assert.equal(r1.station, null);

    const r2 = await saveDockStation(origin, 'hall', { x: 0, y: 0, approachYaw: 0 }, transport);
    assert.equal(r2.ok, false);
    assert.equal(r2.supported, false);

    const r3 = await deleteDockStation(origin, 'hall', transport);
    assert.equal(r3.ok, false);
    assert.equal(r3.supported, false);

    const r4 = await readAutoDockStatus(origin, transport);
    assert.equal(r4.ok, false);
    assert.equal(r4.supported, false);

    const r5 = await startAutoDock(origin, {}, transport);
    assert.equal(r5.ok, false);
    assert.equal(r5.supported, false);

    const r6 = await retryAutoDock(origin, {}, transport);
    assert.equal(r6.ok, false);
    assert.equal(r6.supported, false);

    const r7 = await cancelAutoDock(origin, {}, transport);
    assert.equal(r7.ok, false);
    assert.equal(r7.supported, false);

    const r8 = await undockAndResume(origin, {}, transport);
    assert.equal(r8.ok, false);
    assert.equal(r8.supported, false);

    const r9 = await updateAutoDockPolicy(origin, { autoResume: true }, transport);
    assert.equal(r9.ok, false);
    assert.equal(r9.supported, false);
  }

  // 404 with explicit dock_not_configured marker means endpoint IS supported, station just unset
  const unconfigured = await readDockStation(
    'http://10.0.0.5:5050',
    'hall',
    async () => ({ status: 404, body: JSON.stringify({ reason_code: 'dock_not_configured' }) }),
  );
  assert.equal(unconfigured.ok, true);
  assert.equal(unconfigured.supported, true);
  assert.equal(unconfigured.station, null);

  // Lease conflict / estop error sanitization + network exception safety
  const estopDenied = await startAutoDock(
    'http://10.0.0.5:5050',
    {},
    async () => ({ status: 409, body: JSON.stringify({ reason_code: 'estop_active' }) }),
  );
  assert.equal(estopDenied.ok, false);
  assert.equal(estopDenied.supported, true);
  assert.equal(estopDenied.message, '请先解除急停');

  const networkFail = await cancelAutoDock('http://10.0.0.5:5050', {}, async () => {
    throw new Error('ECONNREFUSED');
  });
  assert.equal(networkFail.ok, false);
  assert.equal(networkFail.supported, true);
  assert.equal(networkFail.message, '终止回充失败');

  // Station & policy parser edge cases
  assert.equal(parseDockStationPose({ configured: false }), null);
  assert.equal(parseAutoDockPolicy({}), null);
  assert.equal(formatAutoDockErrorReason('lease_held_by_other', 403), '控权被占用');
  assert.equal(DEFAULT_AUTO_DOCK_POLICY.countdownS, 10);
});

// --- 5. AutoDockHudOverlay.tsx Component Rendering & Dual Themes ---

test('AutoDockHudOverlay hides cleanly when unsupported or idle and renders countdown bar with callbacks', () => {
  const { AutoDockHudOverlay } = loadAutoDockOverlayHarness();

  assert.equal(AutoDockHudOverlay({ status: null, supported: false }), null);
  assert.equal(AutoDockHudOverlay({ status: null, countdown: createInitialLowBatteryCountdownState() }), null);

  let started = 0;
  let cancelled = 0;
  const countdown = evaluateLowBatteryReturnCountdown(createInitialLowBatteryCountdownState(), {
    nowMs: 1_000,
    socPct: 18,
    dockStage: 'idle',
  }).state;

  const tree = AutoDockHudOverlay({
    status: null,
    countdown,
    theme: 'darkGlass',
    onStartAutoDockNow: () => { started += 1; },
    onCancelCountdown: () => { cancelled += 1; },
  });
  assert.ok(tree);
  assertZeroPreachingCopy(tree, 'countdown-bar');

  const texts = collectText(tree);
  assert.ok(texts.includes('低电返航 · 10s'));
  assert.ok(texts.includes('低电 18%'));
  assert.ok(texts.includes('立即返航'));
  assert.ok(texts.includes('取消'));

  const startBtn = findByTestId(tree, 'autodock-countdown-start');
  const cancelBtn = findByTestId(tree, 'autodock-countdown-cancel');
  assert.ok(startBtn && cancelBtn);
  startBtn.props.onPress();
  cancelBtn.props.onPress();
  assert.equal(started, 1);
  assert.equal(cancelled, 1);
});

test('AutoDockHudOverlay renders alignment reticle, 3-axis micro-bars (左偏 2cm · 距 0.45m), and step progress', () => {
  const { AutoDockHudOverlay, resolveAutoDockProgressSteps } = loadAutoDockOverlayHarness();
  let retried = 0;
  let stopped = 0;

  const alignStatus = parseAutoDockStatus({
    stage: 'aligning',
    lateral_err_cm: -2.0,
    yaw_err_deg: -0.4,
    dist_m: 0.45,
    target_locked: true,
    target_bbox_norm: [0.40, 0.36, 0.20, 0.24],
  });

  const tree = AutoDockHudOverlay({
    status: alignStatus,
    theme: 'darkGlass',
    onRetryAutoDock: () => { retried += 1; },
    onCancelAutoDock: () => { stopped += 1; },
  });
  assert.ok(tree);
  assertZeroPreachingCopy(tree, 'alignment-hud');

  const summaryNode = findByTestId(tree, 'autodock-alignment-summary');
  assert.ok(summaryNode);
  assert.deepEqual(collectText(summaryNode), ['左偏 2cm · 距 0.45m']);

  assert.ok(findByTestId(tree, 'autodock-reticle'));
  assert.ok(findByTestId(tree, 'autodock-bar-lateral'));
  assert.ok(findByTestId(tree, 'autodock-bar-yaw'));
  assert.ok(findByTestId(tree, 'autodock-bar-distance'));
  assert.ok(findByTestId(tree, 'autodock-steps-rail'));

  const texts = collectText(tree);
  assert.ok(texts.includes('对准锁定'));
  assert.ok(texts.includes('横向'));
  assert.ok(texts.includes('偏角'));
  assert.ok(texts.includes('距离'));
  assert.ok(texts.includes('左偏 2cm'));
  assert.ok(texts.includes('-0.4°'));
  assert.ok(texts.includes('距 0.45m'));
  assert.ok(texts.includes('重试对准'));
  assert.ok(texts.includes('终止'));

  findByTestId(tree, 'autodock-retry-btn').props.onPress();
  findByTestId(tree, 'autodock-cancel-btn').props.onPress();
  assert.equal(retried, 1);
  assert.equal(stopped, 1);

  // Verify progress step ordering across stages
  const dockingSteps = resolveAutoDockProgressSteps('docking');
  assert.deepEqual(
    Array.from(dockingSteps, s => `${s.label}:${s.state}`),
    ['接近:done', '对准:done', '入桩:current', '充电:pending'],
  );
});

test('AutoDockHudOverlay renders in-dock charging card with SOC/current, 满电续巡 switch, and 离桩 action', () => {
  const { AutoDockHudOverlay } = loadAutoDockOverlayHarness();
  const toggledValues = [];
  const undockCalls = [];
  const cycledSoc = [];
  let endedMission = 0;

  const chargingStatus = parseAutoDockStatus({
    stage: 'charging',
    charging_soc: 68,
    voltage_v: 54.2,
    charge_current_a: 8.2,
    eta_min: 20,
    auto_resume: true,
    resume_soc_pct: 85,
    motor_sleeping: true,
    suspended_mission: {
      task_id: 'patrol-1',
      name: '园区夜巡',
      completed_points: 4,
      total_points: 12,
    },
  });

  const tree = AutoDockHudOverlay({
    status: chargingStatus,
    theme: 'darkGlass',
    onToggleAutoResume: v => toggledValues.push(v),
    onCycleResumeSocPct: v => cycledSoc.push(v),
    onUndockAndResume: resume => undockCalls.push(resume),
    onEndSuspendedMission: () => { endedMission += 1; },
  });
  assert.ok(tree);
  assertZeroPreachingCopy(tree, 'charging-card');

  const texts = collectText(tree);
  assert.ok(texts.includes('充电中'));
  assert.ok(texts.includes('68%'));
  assert.ok(texts.includes('54.2V · +8.2A'));
  assert.ok(texts.includes('预计 20 分钟'));
  assert.ok(texts.includes('满电续巡'));
  assert.ok(texts.includes('85%'));
  assert.ok(texts.includes('离桩'));
  assert.ok(texts.includes('结束巡检'));
  assert.ok(texts.includes('电机已休眠'));
  assert.ok(texts.includes('园区夜巡 · 4/12'));

  const switchNode = findByTestId(tree, 'autodock-autoresume-switch');
  assert.equal(switchNode.props.accessibilityRole, 'switch');
  assert.equal(switchNode.props.accessibilityState.checked, true);
  switchNode.props.onPress();
  assert.deepEqual(toggledValues, [false]);

  findByTestId(tree, 'autodock-resume-soc-chip').props.onPress();
  assert.deepEqual(cycledSoc, [95]);

  findByTestId(tree, 'autodock-undock-btn').props.onPress();
  assert.deepEqual(undockCalls, [true]);

  findByTestId(tree, 'autodock-end-mission-btn').props.onPress();
  assert.equal(endedMission, 1);
});

test('AutoDockHudOverlay renders approaching, undocking, failed stages and switches between darkGlass and daylightHighContrast themes', () => {
  const { AutoDockHudOverlay, resolveAutoDockPalette } = loadAutoDockOverlayHarness();

  const darkPalette = resolveAutoDockPalette('darkGlass');
  const dayPalette = resolveAutoDockPalette('daylightHighContrast');
  assert.equal(darkPalette.isDaylight, false);
  assert.equal(dayPalette.isDaylight, true);
  assert.equal(darkPalette.cardBg, 'rgba(22, 22, 22, 0.90)');
  assert.equal(dayPalette.cardBg, '#F8FAFC');
  assert.equal(darkPalette.cardBorderWidth, 1);
  assert.equal(dayPalette.cardBorderWidth, 2);
  assert.equal(darkPalette.safe, '#34D399');
  assert.equal(dayPalette.safe, '#047857');
  assert.equal(dayPalette.ink, '#09090B');

  // Approaching in daylightHighContrast
  const approachTree = AutoDockHudOverlay({
    status: parseAutoDockStatus({ stage: 'approaching', remaining_distance_m: 8.4 }),
    theme: 'daylightHighContrast',
    onCancelAutoDock: () => {},
  });
  assert.ok(approachTree);
  assertZeroPreachingCopy(approachTree, 'approaching-daylight');
  const approachCapsule = findByTestId(approachTree, 'autodock-stage-capsule');
  const approachStyle = flattenStyle(approachCapsule.props.style);
  assert.equal(approachStyle.backgroundColor, '#F8FAFC');
  assert.equal(approachStyle.borderWidth, 2);
  assert.ok(collectText(approachTree).includes('返航充电'));
  assert.ok(collectText(approachTree).includes('剩 8.4m'));

  // Undocking
  const undockTree = AutoDockHudOverlay({
    status: parseAutoDockStatus({
      stage: 'undocking',
      suspended_mission: { name: '园区夜巡', completed_points: 4, total_points: 12 },
    }),
    theme: 'darkGlass',
    onCancelAutoDock: () => {},
  });
  assert.ok(undockTree);
  assertZeroPreachingCopy(undockTree, 'undocking');
  assert.ok(collectText(undockTree).includes('离桩续巡'));

  // Failed
  const failedTree = AutoDockHudOverlay({
    status: parseAutoDockStatus({ stage: 'failed', reason_code: 'no_current' }),
    theme: 'daylightHighContrast',
    onRetryAutoDock: () => {},
    onCancelAutoDock: () => {},
  });
  assert.ok(failedTree);
  assertZeroPreachingCopy(failedTree, 'failed');
  const failedTexts = collectText(failedTree);
  assert.ok(failedTexts.includes('未接通充电'));
  assert.ok(failedTexts.includes('重试对准'));
  assert.ok(failedTexts.includes('终止'));
});
