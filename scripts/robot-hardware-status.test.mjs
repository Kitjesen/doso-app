import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(resolve(rootDir, 'src/services/robotHardwareStatusCore.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const mod = { exports: {} };
vm.runInNewContext(compiled, {
  module: mod,
  exports: mod.exports,
  Date,
  AbortController,
  setTimeout,
  clearTimeout,
  require(name) {
    if (name === './directFirmwareOtaCore') {
      return {
        DEFAULT_ROBOT_OTA_PORT: 13147,
        buildRobotOtaOrigin: (host, port = 13147) => `http://${host}:${port}`,
      };
    }
    throw new Error(`Unexpected require: ${name}`);
  },
});

const {
  parseRobotHardwareStatus,
  readRobotHardwareStatusWithFetch,
  formatControlOwnerLabel,
  buildHardwareModulesSummary,
} = mod.exports;

test('parseRobotHardwareStatus normalizes live /v1/hardware/status payload safely', () => {
  assert.equal(parseRobotHardwareStatus(null), null);
  assert.equal(parseRobotHardwareStatus({}), null);

  const parsed = parseRobotHardwareStatus({
    observedAtMs: 1764500001234,
    motors: {
      reachable: true,
      brainstemReady: true,
      onlineCount: 16,
      totalCount: 16,
      canUpCount: 4,
      canTotalCount: 4,
      firmwareVersion: 'v0.0.7',
      motorOutputEnabled: false,
      cmsState: 'grounded',
      vbusMinV: 56.88,
    },
    imu: { online: true, hz: 198.0 },
    voice: {
      serviceOnline: true,
      audioRuntimeOnline: true,
      boardConnected: true,
      micStreaming: true,
      volume: 100,
      liveState: 'idle',
      version: '0.1.2',
      roleName: '默认伙伴',
    },
    camera: {
      frontOnline: true,
      rearOnline: false,
      streaming: true,
      streamCount: 1,
      usbDevicePresent: true,
      depthStatus: 'standby',
    },
    lidar: {
      serviceOnline: true,
      online: true,
      hz: 9.99,
      odomHz: 9.0,
      trackingStatus: 'tracking',
    },
  });

  assert.ok(parsed);
  assert.equal(parsed.motors.onlineCount, 16);
  assert.equal(parsed.voice.boardConnected, true);
  assert.equal(parsed.camera.depthStatus, 'standby');
  assert.equal(parsed.lidar.trackingStatus, 'tracking');
});

test('buildHardwareModulesSummary reports 6/6 healthy on live Dog 3 snapshot without internal jargon or Hz', () => {
  const hw = parseRobotHardwareStatus({
    observedAtMs: 1764500001234,
    motors: {
      reachable: true,
      brainstemReady: true,
      onlineCount: 16,
      totalCount: 16,
      canUpCount: 4,
      canTotalCount: 4,
      firmwareVersion: 'v0.0.7',
    },
    imu: { online: true, hz: 198.0 },
    voice: {
      serviceOnline: true,
      audioRuntimeOnline: true,
      boardConnected: true,
      micStreaming: true,
      volume: 100,
      liveState: 'idle',
      version: '0.1.2',
    },
    camera: {
      frontOnline: true,
      rearOnline: false,
      streaming: true,
      streamCount: 1,
      usbDevicePresent: true,
      depthStatus: 'standby',
    },
    lidar: {
      serviceOnline: true,
      online: true,
      hz: 10.0,
      odomHz: 9.0,
      trackingStatus: 'tracking',
    },
  });

  const summary = buildHardwareModulesSummary({
    connected: true,
    hardware: hw,
    maxJointTempC: 36.4,
    videoPhase: 'receiving',
    imu: { quaternion: { w: 1, x: 0, y: 0, z: 0 } },
  });

  assert.equal(summary.okCount, 6);
  assert.equal(summary.totalCount, 6);
  assert.equal(summary.issueCount, 0);

  const byId = Object.fromEntries(summary.modules.map(m => [m.id, m]));
  assert.equal(byId.motors.statusLabel, '16/16');
  assert.equal(byId.voice.statusLabel, '在线');
  assert.equal(byId.camera.statusLabel, '在线');
  assert.equal(byId.depth.statusLabel, '待机');
  assert.equal(byId.lidar.statusLabel, '正常');
  assert.equal(byId.imu.statusLabel, '正常');

  // Verify no double "vv" prefix and zero sampling frequency / protocol leaks.
  const allCopy = summary.modules
    .flatMap(m => [m.label, m.statusLabel, ...m.details.flatMap(d => [d.label, d.value])])
    .join(' ');
  assert.match(allCopy, /v0\.0\.7/);
  assert.doesNotMatch(allCopy, /vv0\.0\.7/);
  assert.doesNotMatch(allCopy, /Hz|帧率|帧\/秒|gRPC|go2rtc|USB|CAN|Zenoh|5050|8780|13147/i);
});

test('buildHardwareModulesSummary degrades cleanly on legacy robots without /v1/hardware/status', () => {
  const summary = buildHardwareModulesSummary({
    connected: true,
    hardware: null,
    joints: Array.from({ length: 16 }, (_, i) => ({
      id: String(i),
      label: `J${i}`,
      source: 'device',
      online: true,
    })),
    videoPhase: 'receiving',
    voicePhase: 'ready',
    imu: { quaternion: { w: 1, x: 0, y: 0, z: 0 } },
  });
  const byId = Object.fromEntries(summary.modules.map(m => [m.id, m]));
  assert.equal(byId.motors.statusLabel, '16/16');
  assert.equal(byId.voice.statusLabel, '在线');
  assert.equal(byId.camera.statusLabel, '在线');
  assert.equal(byId.depth.statusLabel, '—');
  assert.equal(byId.lidar.statusLabel, '—');
  assert.equal(byId.imu.statusLabel, '正常');
  assert.equal(summary.issueCount, 0);
});

test('formatControlOwnerLabel maps all ownership states concisely', () => {
  assert.deepEqual({ ...formatControlOwnerLabel('yunzhuo', false, true) }, { label: '遥控器', tone: 'warn' });
  assert.deepEqual({ ...formatControlOwnerLabel('this-device', true, true) }, { label: '本机', tone: 'ok' });
  assert.deepEqual({ ...formatControlOwnerLabel('remote', false, true) }, { label: '远端', tone: 'warn' });
  assert.deepEqual({ ...formatControlOwnerLabel('none', false, true) }, { label: '空闲', tone: 'idle' });
  assert.deepEqual({ ...formatControlOwnerLabel(undefined, false, false) }, { label: '—', tone: 'idle' });
});

test('readRobotHardwareStatusWithFetch queries /v1/hardware/status and tolerates 404 on legacy robots', async () => {
  const seen = [];
  const res404 = await readRobotHardwareStatusWithFetch('192.168.66.13', {
    fetchImpl: async (url) => {
      seen.push(url);
      return { ok: false, status: 404, json: async () => ({}) };
    },
  });
  assert.equal(res404, null);
  assert.deepEqual(seen, ['http://192.168.66.13:13147/v1/hardware/status']);
});
