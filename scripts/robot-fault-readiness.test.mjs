import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateRobotFaults,
  extractComponentIndices,
  FaultDismissTracker,
  hasClearableRobotFault,
  hasFatalRobotFault,
  JointFaultLatch,
  ROBSTRIDE_FAULT_SPECS,
} from '../src/features/control/robotFaultDictionary.ts';
import {
  deriveRobotControlCapabilities,
  sameDerivedCapabilities,
} from '../src/features/control/robotControlReadiness.ts';
import {
  createStandardG20Calibration,
  detectG20PresetHazards,
  G20IntentGate,
  isG20AutoControllable,
  projectG20Input,
  STANDARD_G20_USA_PRESET,
} from '../src/features/control/g20InputModel.ts';
import { BrainstemControlSession } from '../src/features/control/brainstemControlSession.ts';

function standardSettings() {
  return Array.from({ length: 16 }, (_, idx) => ({
    channelIndex: idx,
    index: idx + 1,
    mapping: idx + 1,
    min: 1050,
    middle: 1500,
    max: 1950,
    reverse: false,
  }));
}

function makeG20Sample(channels, overrides = {}) {
  return {
    requestId: 'preset-test',
    generation: 1,
    sequence: 1,
    receivedAtMonotonicMs: 100,
    requestStartedAtMonotonicMs: 90,
    channels,
    channelSettings: standardSettings(),
    controlMode: 'USA',
    configurationReady: true,
    ...overrides,
  };
}

test('robotFaultDictionary decodes all 8 RobStride bits, OR-merges shared faults, and sorts 4 levels', () => {
  assert.equal(ROBSTRIDE_FAULT_SPECS.length, 8);
  const allBits = ROBSTRIDE_FAULT_SPECS.reduce((acc, spec) => acc | spec.bit, 0);
  assert.equal(allBits, 0xff);

  // 6 motors share 0x02 (overcurrent) -> single bitmask-merged entry; 1 motor has 0x08 (fatal encoder);
  // 1 motor has 0x40 (major overvoltage); 1 motor has 68C (minor thermal warn).
  const faults = aggregateRobotFaults({
    runtimeState: {
      faultStatus: 'active',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'active', errors: [0x02] },
        { id: '1', label: '右前大腿', source: 'device', online: true, fault: 'active', errors: [0x02] },
        { id: '2', label: '右前小腿', source: 'device', online: true, fault: 'active', errors: [0x02] },
        { id: '3', label: '左前髋', source: 'device', online: true, fault: 'active', errors: [0x02 | 0x08] },
        { id: '4', label: '左前大腿', source: 'device', online: true, fault: 'active', errors: [0x02] },
        { id: '5', label: '左前小腿', source: 'device', online: true, fault: 'active', errors: [0x02 | 0x40] },
        { id: '12', label: '右前足轮', source: 'device', online: true, temperatureC: 68 },
      ],
    },
  });

  // Generic robot-critical-fault shell omitted because specific motor faults exist.
  assert.equal(faults.some(item => item.id === 'robot-critical-fault'), false);

  // Sorted strictly fatal > critical > major > minor.
  assert.deepEqual(faults.map(item => item.level), ['fatal', 'critical', 'major', 'minor']);
  assert.equal(hasFatalRobotFault(faults), true);
  assert.equal(hasClearableRobotFault(faults), true);

  const encoder = faults[0];
  assert.equal(encoder.code, 'motor-encoder');
  assert.equal(encoder.clearable, false);
  assert.equal(encoder.componentMask, 1 << 3);
  assert.deepEqual(extractComponentIndices(encoder.componentMask), [3]);

  const overcurrent = faults[1];
  assert.equal(overcurrent.code, 'motor-overcurrent');
  assert.equal(overcurrent.clearable, true);
  assert.equal(overcurrent.componentMask, 0b111111);
  assert.deepEqual(extractComponentIndices(overcurrent.componentMask), [0, 1, 2, 3, 4, 5]);
  assert.equal(overcurrent.detail, '右前髋、右前大腿等 6 个关节');

  const overvoltage = faults[2];
  assert.equal(overvoltage.code, 'bus-overvoltage');
  assert.equal(overvoltage.domain, 'power');

  const tempWarn = faults[3];
  assert.equal(tempWarn.code, 'joint-temp-warn');
  assert.equal(tempWarn.id, 'joint-temp-12');
  assert.equal(tempWarn.clearable, false);
});

test('robotFaultDictionary deduplicates hardware 0x04 overtemp against soft thermal protect and merges multi-offline', () => {
  const faults = aggregateRobotFaults({
    runtimeState: {
      faultStatus: 'active',
      joints: [
        { id: '1', label: '右前大腿', source: 'device', online: true, fault: 'active', errors: [0x04], temperatureC: 82 },
        { id: '2', label: '右前小腿', source: 'device', online: false },
        { id: '3', label: '左前髋', source: 'device', online: false },
      ],
    },
  });

  assert.equal(faults.filter(item => item.code === 'motor-overtemp-hw').length, 1);
  assert.equal(faults.some(item => item.code === 'joint-temp-protect'), false);
  const offline = faults.find(item => item.code === 'joint-offline');
  assert.equal(offline?.id, 'joint-offline');
  assert.equal(offline?.title, '关节离线');
  assert.equal(offline?.detail, '右前小腿、左前髋');
  assert.equal(offline?.componentMask, (1 << 2) | (1 << 3));
  assert.equal(hasClearableRobotFault(faults), false);
});

test('FaultDismissTracker suppresses ongoing faults, clears on recovery, and re-alerts on recurrence', () => {
  const tracker = new FaultDismissTracker();
  const activeA = [{ code: 'motor-overcurrent', level: 'critical' }];
  const activeAB = [
    { code: 'motor-encoder', level: 'fatal' },
    { code: 'motor-overcurrent', level: 'critical' },
  ];

  assert.equal(tracker.getNextAlert(activeA)?.code, 'motor-overcurrent');
  tracker.dismiss('motor-overcurrent');
  assert.equal(tracker.getNextAlert(activeA), null);

  // New higher-severity fault surfaces even while previous fault stays dismissed.
  assert.equal(tracker.getNextAlert(activeAB)?.code, 'motor-encoder');
  tracker.dismissAll(activeAB);
  assert.equal(tracker.getNextAlert(activeAB), null);

  // Once fault disappears, tracker evicts it so recurrence alerts again.
  tracker.sync([]);
  assert.equal(tracker.isDismissed('motor-overcurrent'), false);
  assert.equal(tracker.getNextAlert(activeA)?.code, 'motor-overcurrent');
});

test('deriveRobotControlCapabilities unifies control/mode/clearFault gating and deduplicates equal snapshots', () => {
  const standingReady = deriveRobotControlCapabilities({
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      controlOwner: 'none',
      fsmState: 'standing',
      motorState: 'enabled',
      faultStatus: 'clear',
    },
    faults: [],
  });
  assert.equal(standingReady.controlAllowed, true);
  assert.equal(standingReady.modeSwitchAllowed, true);
  assert.equal(standingReady.clearFaultAllowed, false);

  const duplicate = deriveRobotControlCapabilities({
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      controlOwner: 'none',
      fsmState: 'standing',
      motorState: 'enabled',
      faultStatus: 'clear',
    },
    faults: [],
  });
  assert.equal(sameDerivedCapabilities(standingReady, duplicate), true);

  // Moving robot allows continuous velocity control but locks terrain/mode switch.
  const walking = deriveRobotControlCapabilities({
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      controlOwner: 'this-device',
      fsmState: 'walking',
      motorState: 'enabled',
      faultStatus: 'clear',
      speed: { source: 'device', linearMps: 0.45, lateralMps: 0, yawRps: 0 },
    },
    faults: [],
  });
  assert.equal(walking.controlAllowed, true);
  assert.equal(walking.modeSwitchAllowed, false);
  assert.equal(walking.modeSwitchBlockedReason, '行走中不可切换');
  assert.equal(sameDerivedCapabilities(standingReady, walking), false);

  // Fatal-only hardware fault blocks both control and ClearMotorFault.
  const fatalOnlyFaults = aggregateRobotFaults({
    runtimeState: {
      faultStatus: 'active',
      joints: [{ id: '0', label: '右前髋', source: 'device', online: true, fault: 'active', errors: [0x08] }],
    },
  });
  const fatalCaps = deriveRobotControlCapabilities({
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      controlOwner: 'none',
      fsmState: 'standing',
      motorState: 'enabled',
      faultStatus: 'active',
    },
    faults: fatalOnlyFaults,
  });
  assert.equal(fatalCaps.hasFatalFault, true);
  assert.equal(fatalCaps.highestFaultLevel, 'fatal');
  assert.equal(fatalCaps.controlAllowed, false);
  assert.equal(fatalCaps.clearFaultAllowed, false);

  // Clearable critical fault enables clearFaultAllowed.
  const clearableFaults = aggregateRobotFaults({
    runtimeState: {
      faultStatus: 'active',
      joints: [{ id: '0', label: '右前髋', source: 'device', online: true, fault: 'active', errors: [0x02] }],
    },
  });
  const clearableCaps = deriveRobotControlCapabilities({
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      controlOwner: 'none',
      fsmState: 'standing',
      motorState: 'enabled',
      faultStatus: 'active',
    },
    faults: clearableFaults,
  });
  assert.equal(clearableCaps.hasFatalFault, false);
  assert.equal(clearableCaps.clearFaultAllowed, true);
});

test('STANDARD_G20_USA_PRESET aligns 1:1 with BrainStem yunzhuo.rs, detects lock/off-center hazards, and ignores CH6 H-switch', () => {
  // Exact Yunzhuo G20 channel alignment with brainstem/hal/src/yunzhuo.rs.
  assert.deepEqual(STANDARD_G20_USA_PRESET.axes, {
    rightX: { channel: 0, baseSign: 1 },
    rightY: { channel: 1, baseSign: -1 },
    leftY: { channel: 2, baseSign: -1 },
    leftX: { channel: 3, baseSign: 1 },
  });
  assert.deepEqual(STANDARD_G20_USA_PRESET.buttons, {
    sit: { channel: 6 },
    stand: { channel: 10 },
    stop: { channel: 12 },
    switchPolicy: { channel: 14 },
    toggleJointParams: { channel: 15 },
  });
  // CH6 (index 5) is physical SBUS H-switch and must NOT be claimed as a momentary button.
  assert.equal(Object.values(STANDARD_G20_USA_PRESET.buttons).some(b => b?.channel === 5), false);

  // Clean neutral sample with CH6 H-switch active (1950) produces zero hazards.
  const neutralChannels = Array(16).fill(1500);
  neutralChannels[5] = 1950;
  for (const b of Object.values(STANDARD_G20_USA_PRESET.buttons)) {
    if (b) neutralChannels[b.channel] = 1050;
  }
  const cleanSample = makeG20Sample(neutralChannels);
  const cleanHazard = detectG20PresetHazards(cleanSample);
  assert.equal(cleanHazard.ok, true);
  assert.deepEqual(cleanHazard.offCenterAxes, []);
  assert.deepEqual(cleanHazard.lockedButtonChannels, []);

  // Off-center stick is detected and blocks createStandardG20Calibration.
  const stickOff = [...neutralChannels];
  stickOff[2] = 1850;
  const stickHazard = detectG20PresetHazards(makeG20Sample(stickOff));
  assert.equal(stickHazard.ok, false);
  assert.deepEqual(stickHazard.offCenterAxes, ['leftY']);
  assert.throws(() => createStandardG20Calibration(makeG20Sample(stickOff)), /摇杆回中/);

  // Self-locked button (stuck at high PWM 1950) is detected and blocks createStandardG20Calibration.
  const lockedBtn = [...neutralChannels];
  lockedBtn[12] = 1950;
  const btnHazard = detectG20PresetHazards(makeG20Sample(lockedBtn));
  assert.equal(btnHazard.ok, false);
  assert.deepEqual(btnHazard.lockedButtonChannels, [12]);
  assert.throws(() => createStandardG20Calibration(makeG20Sample(lockedBtn)), /自锁/);

  // Standard preset builds a verified G20Calibration accepted immediately by G20IntentGate.
  const calibration = createStandardG20Calibration(cleanSample);
  const gate = new G20IntentGate();
  gate.setEnabled(true, () => 80);

  const neutralFrame = projectG20Input(calibration, cleanSample);
  assert.equal(neutralFrame.neutral, true);
  const neutralGate = gate.accept(cleanSample, neutralFrame, true);
  assert.deepEqual(neutralGate, { send: false, action: null });

  // Pushing left stick forward (CH3/index 2 = 1950) yields leftY = -1 (negated by brainstemControlSession to +forward).
  const pushForward = [...neutralChannels];
  pushForward[2] = 1950;
  const forwardSample = makeG20Sample(pushForward, { sequence: 2, receivedAtMonotonicMs: 120, requestStartedAtMonotonicMs: 110 });
  const forwardFrame = projectG20Input(calibration, forwardSample);
  assert.equal(forwardFrame.vector.leftY, -1);
  assert.equal(forwardFrame.vector.leftX, 0);
  assert.equal(forwardFrame.vector.rightX, 0);
  assert.deepEqual(gate.accept(forwardSample, forwardFrame, true), { send: true, action: null });

  // Pressing STOP (CH13/index 12 = 1950) triggers emergency stop and blocks velocity send.
  const stopPress = [...neutralChannels];
  stopPress[12] = 1950;
  const stopSample = makeG20Sample(stopPress, { sequence: 3, receivedAtMonotonicMs: 140, requestStartedAtMonotonicMs: 130 });
  const stopFrame = projectG20Input(calibration, stopSample);
  assert.deepEqual(stopFrame.pressed, ['stop']);
  assert.deepEqual(gate.accept(stopSample, stopFrame, true), { send: false, action: 'stop' });
});

test('BrainstemControlSession delegates idle retry budget strictly to native without double JS retries', async () => {
  let at = 1000;
  let readBehavior = 'ok';
  let readAttempts = 0;
  let current = {
    fsmKind: 'standing', transition: 'none', motorOutputEnabled: true,
    owner: 'none', criticalMotorFault: false, grpcLeaseActive: false, readyForWalk: true,
  };
  let lease = false;
  let closeCalls = 0;

  const transport = {
    async open() {
      return {
        status: { ...current }, leaseActive: false, principalVerified: false,
        sessionId: 's-heal', transport: 'grpc-mtls', mutualTlsVerified: true,
        profile: { current: 'flat', available: ['flat', 'stairs'], descriptions: [], currentDescription: '' },
      };
    },
    async read() {
      readAttempts += 1;
      if (readBehavior === 'timeout') {
        const err = new Error('deadline exceeded');
        err.code = 'timeout';
        throw err;
      }
      if (readBehavior === 'auth-error') {
        const err = new Error('certificate rejected');
        err.code = 'unauthenticated';
        throw err;
      }
      return { status: { ...current }, leaseActive: lease, principalVerified: lease };
    },
    async action() { return { status: { ...current }, leaseActive: false, principalVerified: true }; },
    async acquire() {
      lease = true;
      current = { ...current, owner: 'grpc', grpcLeaseActive: true };
      return { status: { ...current }, leaseActive: true, principalVerified: true, sequence: 1 };
    },
    async input() { return { status: { ...current }, leaseActive: true, principalVerified: true, sequence: 2 }; },
    async interrupt() { lease = false; current = { ...current, owner: 'none', grpcLeaseActive: false }; return { status: { ...current }, leaseActive: false, principalVerified: true }; },
    async close() { closeCalls += 1; },
  };

  const session = new BrainstemControlSession(transport, () => true, () => at);
  try {
    await session.connect({ host: '192.0.2.1', port: 13145, clientIdentityAlias: 'heal' }, 'heal');
    assert.equal(session.runtimeState.controlLink, 'connected');

    // Once native's own 3-attempt idle retry budget fails, JS fails closed in 1 call (no 6x/9.2s doubling).
    readAttempts = 0;
    readBehavior = 'timeout';
    at += 200;
    await session.refresh();
    assert.equal(readAttempts, 1);
    assert.equal(session.runtimeState.controlLink, 'disconnected');
    assert.equal(closeCalls, 1);

    // Active lease fails closed immediately on timeout.
    readBehavior = 'ok';
    await session.connect({ host: '192.0.2.1', port: 13145, clientIdentityAlias: 'heal' }, 'heal');
    await session.acquire();
    assert.equal(session.runtimeState.controlOwner, 'this-device');
    readAttempts = 0;
    readBehavior = 'timeout';
    at += 50;
    await session.refresh();
    assert.equal(readAttempts, 1);
    assert.equal(session.runtimeState.controlLink, 'disconnected');
  } finally {
    await session.disconnect();
  }
});

test('Astra P0-03/P2-03/P2-04 regressions: remapped G20 rejected, STOP required for auto-physical, unknown >0xff non-clearable, and joint-spread re-alerts', () => {
  // P0-03: Swapping CH7 (index 6) and CH13 (index 12) mapping must be rejected by detectG20PresetHazards.
  const neutralChannels = Array(16).fill(1500);
  for (const idx of [6, 10, 12, 14, 15]) neutralChannels[idx] = 1050;
  const swappedSettings = standardSettings().map(item => {
    if (item.channelIndex === 6) return { ...item, mapping: 13 };
    if (item.channelIndex === 12) return { ...item, mapping: 7 };
    return item;
  });
  const remappedHazard = detectG20PresetHazards(makeG20Sample(neutralChannels, { channelSettings: swappedSettings }));
  assert.equal(remappedHazard.ok, false);
  assert.match(remappedHazard.reason ?? '', /自定义/);

  // Stick-only calibration without STOP mapping is NOT auto-controllable.
  const stdCal = createStandardG20Calibration(makeG20Sample(neutralChannels));
  assert.equal(isG20AutoControllable(stdCal), true);
  assert.equal(isG20AutoControllable({ ...stdCal, buttons: {} }), false);

  // P2-03: faultStatus='active' with only major 0x40 preserves critical severity via robot-critical-fault.
  const ovCritical = aggregateRobotFaults({
    runtimeState: {
      faultStatus: 'active',
      joints: [{ id: '0', label: '右前髋', source: 'device', online: true, fault: 'active', errors: [0x40] }],
    },
  });
  assert.equal(ovCritical.some(item => item.level === 'critical'), true);
  assert.equal(ovCritical.some(item => item.code === 'bus-overvoltage'), true);

  // Unknown >0xff error code does NOT decode low 8 bits and defaults to clearable=false.
  const unknownFaults = aggregateRobotFaults({
    runtimeState: {
      faultStatus: 'active',
      joints: [{ id: '0', label: '右前髋', source: 'device', online: true, fault: 'active', errors: [0x108] }],
    },
  });
  assert.equal(unknownFaults.some(item => item.code === 'motor-encoder'), false);
  const unk = unknownFaults.find(item => item.code === 'joint-fault-unknown');
  assert.ok(unk);
  assert.equal(unk.clearable, false);

  // P2-04: FaultDismissTracker re-alerts on new joint spread and ignores telemetryValid=false wipes.
  const tracker = new FaultDismissTracker();
  const joint0 = { code: 'motor-overcurrent', componentMask: 0b01, level: 'critical' };
  const joint01 = { code: 'motor-overcurrent', componentMask: 0b11, level: 'critical' };
  tracker.dismissAll([joint0], 'dog-a');
  assert.equal(tracker.isDismissed(joint0, 'dog-a'), true);
  // Temporary telemetry loss must NOT wipe dismissal.
  tracker.sync([], { telemetryValid: false, deviceKey: 'dog-a' });
  assert.equal(tracker.isDismissed(joint0, 'dog-a'), true);
  // Spreading to joint 1 MUST re-alert!
  assert.equal(tracker.isDismissed(joint01, 'dog-a'), false);
  assert.equal(tracker.getNextAlert([joint01], { telemetryValid: true, deviceKey: 'dog-a' }), joint01);
  // P2-R2-06: transient motor telemetry dropout (jointTelemetryValid=false) must NOT wipe per-joint dismissals.
  tracker.sync([], { telemetryValid: true, jointTelemetryValid: false, deviceKey: 'dog-a' });
  assert.equal(tracker.isDismissed(joint0, 'dog-a'), true);
  // Fresh motor telemetry confirming joint recovered clears the dismissal cleanly.
  tracker.sync([], { telemetryValid: true, jointTelemetryValid: true, deviceKey: 'dog-a' });
  assert.equal(tracker.isDismissed(joint0, 'dog-a'), false);
});

test('R3-P0-03 / R3-P0-05 / R3-P2-01: offline fatal error decoding, per-joint JointFaultLatch, unencodable J31 clear block, and dismiss key migration', () => {
  // 1. Offline joint carrying fatal 0x08 must emit BOTH joint-offline AND fatal motor-encoder.
  const offlineFatal = aggregateRobotFaults({
    runtimeState: {
      faultStatus: 'clear',
      joints: [{ id: '1', label: '右前大腿', source: 'device', online: false, fault: 'active', errors: [0x08] }],
    },
  });
  assert.equal(hasFatalRobotFault(offlineFatal), true, 'offline joint with 0x08 must emit fatal fault');
  assert.equal(offlineFatal.some(f => f.code === 'motor-encoder'), true);
  assert.equal(offlineFatal.some(f => f.code === 'joint-offline'), true);

  // 2. Unencodable joint ID > 15 (J31) must produce componentMask=0 AND clearable=false (never Clear-All).
  const j31Faults = aggregateRobotFaults({
    runtimeState: {
      faultStatus: 'active',
      joints: [{ id: '31', label: '扩展关节31', source: 'device', online: true, fault: 'active', errors: [0x02] }],
    },
  });
  const j31Item = j31Faults.find(f => f.code === 'motor-overcurrent');
  assert.ok(j31Item);
  assert.equal(j31Item.componentMask, 0);
  assert.equal(j31Item.clearable, false, 'unencodable joint ID > 15 must never degrade to Clear-All');

  // 3. Per-joint JointFaultLatch: offline / partial telemetry / identity backfill never clear J1; only J1 online+healthy clears it.
  const latch = new JointFaultLatch();
  latch.syncSession(true, { baseKey: '192.168.50.1:13145|1', deviceIdentity: 'DOSO-THUNDER-1111', isAliasOrEmpty: true });
  assert.equal(latch.snapshot().hasReceivedDeviceMotorTelemetry, false);

  let snap = latch.observe([{ id: '1', label: '右前大腿', source: 'device', online: false, errors: [0x08] }]);
  assert.equal(snap.hasFatal, true);
  assert.equal(snap.hasNonClearable, true);
  assert.equal(snap.hasReceivedDeviceMotorTelemetry, true);

  // Offline J1 with empty errors keeps latch locked.
  snap = latch.observe([{ id: '1', label: '右前大腿', source: 'device', online: false, errors: [] }]);
  assert.equal(snap.hasFatal, true, 'offline J1 with empty errors must NOT unlock fatal latch');

  // Partial telemetry reporting only healthy J0 keeps J1 locked.
  snap = latch.observe([{ id: '0', label: '右前髋', source: 'device', online: true, errors: [] }]);
  assert.equal(snap.hasFatal, true, 'partial telemetry omitting J1 must NOT unlock fatal latch');

  // Identity backfill from hotspot alias to real deviceId during empty motor dropout preserves latch!
  latch.syncSession(true, { baseKey: '192.168.50.1:13145|1', deviceIdentity: 'robot-a', isAliasOrEmpty: false });
  snap = latch.observe([]);
  assert.equal(snap.hasFatal, true, 'same-session deviceId backfill during dropout must migrate latch');

  // R5-P0-03: Online J1 with fault='unknown' or fault=undefined must NOT unlock fatal or non-clearable latch!
  snap = latch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'unknown', statusCode: 3, errors: [] }]);
  assert.equal(snap.hasFatal, true, 'R5-P0-03: online J1 with fault=unknown must NOT unlock fatal latch');
  assert.equal(snap.hasNonClearable, true, 'R5-P0-03: online J1 with fault=unknown must NOT unlock non-clearable latch');
  snap = latch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, errors: [] }]);
  assert.equal(snap.hasFatal, true, 'R5-P0-03: online J1 missing explicit fault=clear must NOT unlock fatal latch');

  // Explicit online & fault='clear' error-free J1 unlocks cleanly.
  snap = latch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }]);
  assert.equal(snap.hasFatal, false, 'online healthy J1 must clear fatal latch');
  assert.equal(snap.hasNonClearable, false);

  // Switching to a different real deviceId resets cleanly.
  latch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, errors: [0x08] }]);
  assert.equal(latch.snapshot().hasFatal, true);
  latch.syncSession(true, { baseKey: '192.168.50.1:13145|1', deviceIdentity: 'robot-b', isAliasOrEmpty: false });
  assert.equal(latch.snapshot().hasFatal, false, 'real Robot A -> Robot B switch must reset latch');

  // 4. R3-P2-01: FaultDismissTracker.migrateDeviceKey preserves dismissals across identity backfill.
  const tracker = new FaultDismissTracker();
  const oc = { code: 'motor-overcurrent', componentMask: 0b10, level: 'critical' };
  tracker.dismissAll([oc], 'DOSO-THUNDER-1111');
  assert.equal(tracker.migrateDeviceKey('DOSO-THUNDER-1111', 'robot-a'), true);
  assert.equal(tracker.isDismissed(oc, 'robot-a'), true);
  assert.equal(tracker.isDismissed(oc, 'DOSO-THUNDER-1111'), false);

  // 5. R4-P0-02 / R4-P0-03 / R4-P2-01:
  // - All-offline motor telemetry does NOT set hasOnlineDeviceMotorTelemetry.
  const offlineLatch = new JointFaultLatch();
  offlineLatch.syncSession(true, { baseKey: '192.168.50.1:13145|2', deviceIdentity: 'robot-c', isAliasOrEmpty: false });
  const allOfflineSnap = offlineLatch.observe([
    { id: '0', label: '右前髋', source: 'device', online: false, errors: [] },
    { id: '1', label: '右前大腿', source: 'device', online: false, errors: [] },
  ]);
  assert.equal(allOfflineSnap.hasReceivedDeviceMotorTelemetry, true);
  assert.equal(allOfflineSnap.hasOnlineDeviceMotorTelemetry, false, 'R4-P0-02: all-offline joints must NOT satisfy online motor telemetry readiness');
  assert.equal(allOfflineSnap.hasCurrentOnlineDeviceMotorTelemetry, false);
  const onlineSnap = offlineLatch.observe([
    { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [] },
  ]);
  assert.equal(onlineSnap.hasOnlineDeviceMotorTelemetry, true);
  assert.equal(onlineSnap.hasCurrentOnlineDeviceMotorTelemetry, true);
  // R5-P0-03: Once previously online, a subsequent all-offline snapshot MUST flip hasCurrentOnlineDeviceMotorTelemetry back to false!
  const wentOfflineSnap = offlineLatch.observe([
    { id: '0', label: '右前髋', source: 'device', online: false, fault: 'unknown', errors: [] },
    { id: '1', label: '右前大腿', source: 'device', online: false, fault: 'unknown', errors: [] },
  ]);
  assert.equal(wentOfflineSnap.hasOnlineDeviceMotorTelemetry, true);
  assert.equal(wentOfflineSnap.hasCurrentOnlineDeviceMotorTelemetry, false, 'R5-P0-03: all-offline snapshot after earlier online frame must set hasCurrentOnlineDeviceMotorTelemetry=false');

  // - J31 major (0x40) + faultStatus='active' marks robot-critical-fault non-clearable AND latches J31 in nonClearableJointIds.
  const j31MajorFaults = aggregateRobotFaults({
    runtimeState: {
      faultStatus: 'active',
      joints: [{ id: '31', label: 'J31', source: 'device', online: true, fault: 'active', errors: [0x40] }],
    },
  });
  assert.equal(j31MajorFaults.some(f => f.clearable), false, 'R4-P0-03: J31 major 0x40 + faultStatus=active must emit ZERO clearable items');
  const j31Latch = new JointFaultLatch();
  j31Latch.syncSession(true, { baseKey: '192.168.50.1:13145|3', deviceIdentity: 'robot-d', isAliasOrEmpty: false });
  assert.equal(j31Latch.observe([{ id: '31', label: 'J31', source: 'device', online: true, fault: 'active', errors: [0x40] }]).hasNonClearable, true);
  assert.equal(j31Latch.observe([]).hasNonClearable, true, 'R4-P0-03: J31 major fault stays latched across empty dropout');

  // - FaultDismissTracker.sync with observedJointMask keeps J1 muted across partial J0-only telemetry!
  const partialTracker = new FaultDismissTracker();
  const j1Oc = { code: 'motor-overcurrent', componentMask: 0b10, level: 'critical' };
  partialTracker.dismissAll([j1Oc], 'robot-e');
  partialTracker.sync([], { telemetryValid: true, jointTelemetryValid: true, observedJointMask: 0b01, deviceKey: 'robot-e' });
  assert.equal(partialTracker.isDismissed(j1Oc, 'robot-e'), true, 'R4-P2-01: partial telemetry containing only J0 must NOT wipe J1 dismissal');
  partialTracker.sync([], { telemetryValid: true, jointTelemetryValid: true, observedJointMask: 0b11, deviceKey: 'robot-e' });
  assert.equal(partialTracker.isDismissed(j1Oc, 'robot-e'), false, 'R4-P2-01: observing healthy J1 clears J1 dismissal');

  // 6. R6-P2-02 & R6-P0-01: Malformed errors (undefined, [0], [-1], [1.5]) MUST NOT clear latched fatal/non-clearable faults,
  //    AND monotonic sampleSeq ignores stale older snapshots!
  const strictLatch = new JointFaultLatch();
  strictLatch.syncSession(true, { baseKey: '192.168.50.1:13145|9', deviceIdentity: 'robot-f', isAliasOrEmpty: false });
  strictLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'active', errors: [0x08] }], 5);
  assert.equal(strictLatch.snapshot().hasFatal, true);
  for (const badErrors of [undefined, [0], [-1], [1.5]]) {
    const res = strictLatch.observe([
      { id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: badErrors },
    ], 6);
    assert.equal(res.hasFatal, true, `R6-P2-02: malformed errors=${JSON.stringify(badErrors)} must NOT unlock fatal latch`);
    assert.equal(res.hasNonClearable, true, `R6-P2-02: malformed errors=${JSON.stringify(badErrors)} must NOT unlock non-clearable latch`);
  }
  // Stale lower sampleSeq=4 (or unsequenced undefined after sequenced observation) with valid errors: [] must NOT clear seq=6 latch!
  assert.equal(strictLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }], 4).hasFatal, true);
  assert.equal(strictLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }]).hasFatal, true);
  // Fresh seq=7 with strict empty errors: [] unlocks cleanly!
  const unlocked = strictLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }], 7);
  assert.equal(unlocked.hasFatal, false);
  assert.equal(unlocked.hasNonClearable, false);

  // 7. R7-P0-02: Expired (`allowHealthyClear: false`), future, or backward-timestamp healthy telemetry MUST NOT unlock fatal latch,
  //    while new danger still latches even on expired/regressed frames!
  const clockLatch = new JointFaultLatch();
  clockLatch.syncSession(true, { baseKey: '192.168.50.1:13145|10', deviceIdentity: 'robot-g', isAliasOrEmpty: false });
  const t0 = 1_700_000_100_000;
  assert.equal(
    clockLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'active', errors: [0x08] }], 1, {
      observedAtMs: t0,
      allowHealthyClear: true,
      allowCurrentOnline: true,
    }).hasFatal,
    true,
  );
  // Expired healthy telemetry (-2min) with higher seq=2 must NOT unlock fatal latch or claim currentOnline!
  const expiredRes = clockLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }], 2, {
    observedAtMs: t0 - 120_000,
    allowHealthyClear: false,
    allowCurrentOnline: false,
  });
  assert.equal(expiredRes.hasFatal, true, 'R7-P0-02: expired healthy telemetry must NOT unlock fatal latch');
  assert.equal(expiredRes.hasCurrentOnlineDeviceMotorTelemetry, false);
  // Fresh-window but backward timestamp (-2s relative to t0) with higher seq=3 must NOT unlock fatal latch!
  const backwardRes = clockLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }], 3, {
    observedAtMs: t0 - 2_000,
    allowHealthyClear: true,
    allowCurrentOnline: true,
  });
  assert.equal(backwardRes.hasFatal, true, 'R7-P0-02: backward-timestamp healthy telemetry must NOT unlock fatal latch');
  assert.equal(backwardRes.hasCurrentOnlineDeviceMotorTelemetry, false);
  // Future clock (allowHealthyClear: false) must NOT unlock fatal latch AND must NOT poison maxObservedAtMs!
  const futureRes = clockLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }], 4, {
    observedAtMs: t0 + 60_000,
    allowHealthyClear: false,
    allowCurrentOnline: false,
  });
  assert.equal(futureRes.hasFatal, true, 'R7-P0-02: future-clock healthy telemetry must NOT unlock fatal latch');
  // Missing/unparseable timestamp after valid t0 must NOT unlock fatal latch!
  const nullTsRes = clockLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }], 5, {
    observedAtMs: null,
    allowHealthyClear: true,
    allowCurrentOnline: true,
  });
  assert.equal(nullTsRes.hasFatal, true, 'R7-P0-02: null timestamp after valid t0 must NOT unlock fatal latch');
  // Genuine fresh monotonic healthy telemetry (t0 + 2s, seq=6) unlocks cleanly!
  const freshUnlock = clockLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }], 6, {
    observedAtMs: t0 + 2_000,
    allowHealthyClear: true,
    allowCurrentOnline: true,
  });
  assert.equal(freshUnlock.hasFatal, false, 'R7-P0-02: fresh monotonic healthy telemetry must unlock fatal latch');
  assert.equal(freshUnlock.hasCurrentOnlineDeviceMotorTelemetry, true);

  // 8. R8-P0-01: Equal sampleSeq re-observation CANNOT upgrade a previously rejected allowHealthyClear=false frame!
  const eqSeqLatch = new JointFaultLatch();
  eqSeqLatch.syncSession(true, { baseKey: '192.168.50.1:13145|11', deviceIdentity: 'robot-h', isAliasOrEmpty: false });
  eqSeqLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'active', errors: [0x08] }], 1, {
    observedAtMs: t0,
    allowHealthyClear: true,
    allowCurrentOnline: true,
  });
  assert.equal(eqSeqLatch.maxObservedTimestampMs, t0);
  // First observation at seq=2 rejected (e.g. future timestamp -> allowHealthyClear=false)
  eqSeqLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }], 2, {
    observedAtMs: t0 + 5_000,
    allowHealthyClear: false,
    allowCurrentOnline: false,
  });
  // Second observation at SAME seq=2 attempting to pass allowHealthyClear=true MUST stay rejected!
  const upgraded = eqSeqLatch.observe([{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }], 2, {
    observedAtMs: t0 + 5_000,
    allowHealthyClear: true,
    allowCurrentOnline: true,
  });
  assert.equal(upgraded.hasFatal, true, 'R8-P0-01: re-observing same sampleSeq must NEVER upgrade allowHealthyClear from false to true');
  assert.equal(upgraded.hasCurrentOnlineDeviceMotorTelemetry, false);
  assert.equal(eqSeqLatch.maxObservedTimestampMs, t0, 'rejected future timestamp must NOT advance maxObservedTimestampMs');

  // 9. R10-P2-02: Same sampleSeq replay may downgrade trust or add danger, NEVER clear latched faults!
  const sameSeqLatch = new JointFaultLatch();
  sameSeqLatch.syncSession(true, { baseKey: '192.168.50.1:13145|12', deviceIdentity: 'robot-i', isAliasOrEmpty: false });
  assert.equal(
    sameSeqLatch.observe(
      [{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'active', errors: [0x08] }],
      5,
      { observedAtMs: t0, allowHealthyClear: true, allowCurrentOnline: true },
    ).hasFatal,
    true,
  );
  // Healthy replay on the EXACT SAME sampleSeq=5 MUST NOT clear hasFatal!
  const sameSeqHealthy = sameSeqLatch.observe(
    [{ id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] }],
    5,
    { observedAtMs: t0, allowHealthyClear: true, allowCurrentOnline: true },
  );
  assert.equal(sameSeqHealthy.hasFatal, true, 'R10-P2-02: same sampleSeq=5 healthy replay MUST NOT clear latched fatal fault');
  assert.equal(sameSeqHealthy.hasNonClearable, true, 'R10-P2-02: same sampleSeq=5 healthy replay MUST NOT clear latched non-clearable fault');
  // Same sampleSeq=5 CAN still add new danger (J2 fatal) and downgrade trust (allowCurrentOnline=false).
  const sameSeqAddDanger = sameSeqLatch.observe(
    [{ id: '2', label: '右前小腿', source: 'device', online: true, fault: 'active', errors: [0x08] }],
    5,
    { observedAtMs: t0, allowHealthyClear: false, allowCurrentOnline: false },
  );
  assert.equal(sameSeqAddDanger.fatalJointIds.includes('2'), true, 'R10-P2-02: same sampleSeq must still allow adding danger');
  assert.equal(sameSeqAddDanger.hasCurrentOnlineDeviceMotorTelemetry, false, 'R10-P2-02: same sampleSeq must still allow trust downgrade');
  // Strictly newer sampleSeq=6 with healthy J1 & J2 clears both latched faults cleanly!
  const nextSeqHealthy = sameSeqLatch.observe(
    [
      { id: '1', label: '右前大腿', source: 'device', online: true, fault: 'clear', errors: [] },
      { id: '2', label: '右前小腿', source: 'device', online: true, fault: 'clear', errors: [] },
    ],
    6,
    { observedAtMs: t0 + 1_000, allowHealthyClear: true, allowCurrentOnline: true },
  );
  assert.equal(nextSeqHealthy.hasFatal, false, 'R10-P2-02: strictly newer sampleSeq=6 healthy frame must clear latched fatal');
  assert.equal(nextSeqHealthy.hasNonClearable, false);
  assert.equal(nextSeqHealthy.hasCurrentOnlineDeviceMotorTelemetry, true);
});
