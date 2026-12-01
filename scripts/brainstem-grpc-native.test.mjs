import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const moduleRoot = new URL('modules/brainstem-grpc/', root);
const javaRoot = new URL('android/src/main/java/expo/modules/brainstemgrpc/', moduleRoot);
const read = async (file) => readFile(new URL(file, moduleRoot), 'utf8');

test('native read-only protobuf parser agrees with the real brainstem proto contract', async () => {
  const proto = await readFile(process.env.BRAINSTEM_CMS_PROTO || new URL('../contracts/brainstem_api/cms.proto', import.meta.url), 'utf8');
  assert.match(proto, /package brainstem\.api\.v1;/);
  assert.match(proto, /rpc GetControlStatus\(google\.protobuf\.Empty\) returns \(ControlStatus\)/);
  assert.match(proto, /rpc SetBodyHeight\(BodyHeightCommand\) returns \(BodyHeightStatus\)/);
  assert.match(proto, /rpc GetBodyHeightStatus\(google\.protobuf\.Empty\) returns \(BodyHeightStatus\)/);
  const fields = (message) => [...proto.match(new RegExp(`message ${message} \\{([^}]+)\\}`))[1]
    .matchAll(/\b(\w+)\s+(\w+)\s*=\s*(\d+)\s*;/g)].map((m) => [m[1], m[2], Number(m[3])]);
  assert.deepEqual(fields('BodyHeightCommand'), [['double', 'height_m', 1]]);
  assert.deepEqual(fields('BodyHeightStatus'), [
    ['bool', 'supported', 1], ['double', 'current_height_m', 2], ['double', 'target_height_m', 3],
    ['double', 'min_height_m', 4], ['double', 'max_height_m', 5], ['double', 'rate_mps', 6],
  ]);
  assert.deepEqual(fields('BodyHeightCapability'), [
    ['double', 'default_height_m', 1], ['double', 'min_height_m', 2], ['double', 'max_height_m', 3], ['double', 'rate_mps', 4],
  ]);
  assert.deepEqual(fields('RobotModeCapability'), [
    ['string', 'id', 1], ['RobotModeKind', 'kind', 2], ['RobotModeAvailability', 'availability', 3],
    ['string', 'profile_id', 4], ['string', 'unavailable_reason', 5], ['BodyHeightCapability', 'body_height', 6],
  ]);
  assert.deepEqual(fields('ControlStatus'), [
    ['CmsState', 'fsm', 1], ['bool', 'motor_output_enabled', 2], ['ControlOwner', 'owner', 3],
    ['bool', 'critical_motor_fault', 4], ['bool', 'grpc_lease_active', 5], ['uint32', 'lease_remaining_ms', 6],
    ['uint64', 'last_accepted_sequence', 7], ['CommandRejectReason', 'last_decision', 8],
    ['bool', 'ready_for_walk', 9], ['string', 'owner_id', 10], ['uint64', 'accepted_count', 11], ['uint64', 'rejected_count', 12],
  ]);
  assert.deepEqual(fields('CmsState'), [['CmsStateKind', 'kind', 1], ['CmsTransitionKind', 'transition', 2], ['string', 'gesture_name', 3]]);
  for (const [name, expected] of [
    ['CmsStateKind', ['ZERO', 'GROUNDED', 'STANDING', 'WALKING', 'TRANSITIONING', 'DAMPING']],
    ['CmsTransitionKind', ['NONE', 'STAND_UP', 'SIT_DOWN', 'GESTURE']],
    ['ControlOwner', ['NONE', 'GRPC', 'YUNZHUO']],
  ]) {
    const block = proto.match(new RegExp(`enum ${name} \\{([^}]+)\\}`))[1];
    const values = [...block.matchAll(/\b[A-Z_]+_([A-Z_]+)\s*=\s*(\d+)\s*;/g)];
    // Compare suffixes separately: enum names themselves contain underscores.
    for (const [index, suffix] of expected.entries()) assert.match(block, new RegExp(`_${suffix}\\s*=\\s*${index}\\s*;`));
    assert.equal(values.length, expected.length);
  }
  const output = await mkdtemp(path.join(tmpdir(), 'doso-grpc-parser-'));
  try {
    const { fileURLToPath } = await import('node:url');
    const compile = spawnSync('javac', ['-encoding', 'UTF-8', '-d', output,
      fileURLToPath(new URL('ControlStatusParser.java', javaRoot)),
      fileURLToPath(new URL('ProfileInfoParser.java', javaRoot)),
      fileURLToPath(new URL('BodyHeightStatusParser.java', javaRoot)),
      fileURLToPath(new URL('VoltageParser.java', javaRoot)),
      fileURLToPath(new URL('MotorStatusParser.java', javaRoot)),
      fileURLToPath(new URL('GestureListParser.java', javaRoot)),
      fileURLToPath(new URL('android/src/test/java/expo/modules/brainstemgrpc/ControlStatusParserTest.java', moduleRoot)),
      fileURLToPath(new URL('android/src/test/java/expo/modules/brainstemgrpc/ProfileInfoParserTest.java', moduleRoot)),
      fileURLToPath(new URL('android/src/test/java/expo/modules/brainstemgrpc/BodyHeightStatusParserTest.java', moduleRoot)),
      fileURLToPath(new URL('android/src/test/java/expo/modules/brainstemgrpc/DiagnosticsParserTest.java', moduleRoot)),
      fileURLToPath(new URL('android/src/test/java/expo/modules/brainstemgrpc/GestureListParserTest.java', moduleRoot)),
    ], { encoding: 'utf8' });
    assert.equal(compile.status, 0, compile.stderr || compile.error?.message);
    const run = spawnSync('java', ['-cp', output, 'expo.modules.brainstemgrpc.ControlStatusParserTest'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.error?.message);
    assert.match(run.stdout, /PASS: 60 enum combinations, proto defaults, sensitive field omission, malformed and size fixtures/);
    const profileRun = spawnSync('java', ['-cp', output, 'expo.modules.brainstemgrpc.ProfileInfoParserTest'], { encoding: 'utf8' });
    assert.equal(profileRun.status, 0, profileRun.stderr || profileRun.error?.message);
    assert.match(profileRun.stdout, /PASS: profile metadata/);
    const bodyHeightRun = spawnSync('java', ['-cp', output, 'expo.modules.brainstemgrpc.BodyHeightStatusParserTest'], { encoding: 'utf8' });
    assert.equal(bodyHeightRun.status, 0, bodyHeightRun.stderr || bodyHeightRun.error?.message);
    assert.match(bodyHeightRun.stdout, /PASS: body height status protobuf projections and bounds/);
    const diagnosticsRun = spawnSync('java', ['-cp', output, 'expo.modules.brainstemgrpc.DiagnosticsParserTest'], { encoding: 'utf8' });
    assert.equal(diagnosticsRun.status, 0, diagnosticsRun.stderr || diagnosticsRun.error?.message);
    assert.match(diagnosticsRun.stdout, /PASS: voltage and motor diagnostics/);
    const gestureRun = spawnSync('java', ['-cp', output, 'expo.modules.brainstemgrpc.GestureListParserTest'], { encoding: 'utf8' });
    assert.equal(gestureRun.status, 0, gestureRun.stderr || gestureRun.error?.message);
    assert.match(gestureRun.stdout, /PASS: gesture list protobuf projections and bounds/);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

test('four read-only unary RPCs use TLS, bounded lifecycle and OS picker', async () => {
  const native = await read('android/src/main/java/expo/modules/brainstemgrpc/BrainstemGrpcModule.kt');
  assert.match(native, /brainstem\.api\.v1\.RobotControl\/GetControlStatus/);
  assert.match(native, /RobotControl\/GetProfile/);
  assert.match(native, /RobotControl\/GetVoltage/);
  assert.match(native, /RobotControl\/GetMotorStatus/);
  assert.doesNotMatch(native, /\/(?:Enable|Disable|Walk|WalkChecked|SwitchProfile|AcquireControl|RenewControlLease|ReleaseControl|StandUp|SitDown|Task|Recall)["')]/);
  assert.doesNotMatch(native, /overrideAuthority|hostnameVerifier|checkServerTrusted|(?:privateKey|key)\.encoded|FileOutputStream|Log\./);
  assert.match(native, /if \(lanDev\) builder\.usePlaintext\(\) else builder\.useTransportSecurity\(\)/);
  assert.match(native, /lanDev && \(!validLanEndpoint/);
  for (const required of ['KeyChain.choosePrivateKeyAlias', 'KeyChain.getPrivateKey', 'KeyChain.getCertificateChain',
    'useTransportSecurity()', 'sslSocketFactory(', 'maxInboundMessageSize(ControlStatusParser.MAX_BYTES)',
    'withDeadlineAfter(', 'OnActivityEntersBackground', 'OnDestroy', 'shutdownNow()', 'cancelStatus', 'AtomicBoolean']) {
    assert.ok(native.includes(required), required);
  }
  assert.match(native, /init\(emptyArray<KeyManager>\(\), null, null\)/);
  assert.match(native, /alias\?\.let \{ selectedIdentityTls\(host, port, it\) \}/);
  const gradle = await read('android/build.gradle');
  assert.match(gradle, /io\.grpc:grpc-okhttp:1\.85\.1/);
  assert.match(gradle, /io\.grpc:grpc-api:1\.85\.1/);
  const config = JSON.parse(await read('expo-module.config.json'));
  assert.deepEqual(config.platforms, ['android']);
  assert.deepEqual(config.android.modules, ['expo.modules.brainstemgrpc.BrainstemGrpcModule']);
});

test('native callback envelopes match the JS readers, including the unwrapped motor array', async () => {
  const native = await read('android/src/main/java/expo/modules/brainstemgrpc/BrainstemGrpcModule.kt');
  const service = await readFile(new URL('src/services/brainstemGrpc.ts', root), 'utf8');
  for (const [method, key, parser] of [
    ['STATUS', 'status', 'ControlStatusParser'], ['PROFILE', 'profile', 'ProfileInfoParser'], ['VOLTAGE', 'voltage', 'VoltageParser'],
  ]) {
    assert.ok(native.includes(`promise, ${method}_METHOD) { bytes -> mapOf("${key}" to ${parser}.parse(bytes)) }`), key);
    assert.ok(service.includes(`!('${key}' in value)`), `${key} JS boundary`);
  }
  assert.ok(native.includes('promise, MOTOR_STATUS_METHOD) { bytes -> MotorStatusParser.parse(bytes) }'));
  assert.match(await read('android/src/main/java/expo/modules/brainstemgrpc/MotorStatusParser.java'), /result\.put\("motors", motors\)/);
  assert.ok(service.includes("const motors = value.motors"));
  assert.ok(native.includes('mapOf("requestId" to read.id) + projected'));
  assert.doesNotMatch(native, /"status" to projected/, 'all payloads must not be placed in status');
});

test('ListenImu is the existing server stream and omits acceleration when the field is absent', async () => {
  const proto = await readFile(new URL('contracts/brainstem_api/cms.proto', root), 'utf8');
  const common = await readFile(new URL('contracts/brainstem_api/common.proto', root), 'utf8');
  assert.match(proto, /rpc ListenImu\(google\.protobuf\.Empty\) returns \(stream Imu\)/);
  assert.match(proto, /Vector3 gyroscope = 1;/);
  assert.match(proto, /Quaternion quaternion = 2;/);
  assert.match(proto, /google\.protobuf\.Duration timestamp = 3;/);
  assert.match(proto, /Vector3 linear_acceleration = 4;/);
  assert.match(common, /double x = 1;\s+double y = 2;\s+double z = 3;/);
  assert.match(common, /double w = 1;\s+double x = 2;\s+double y = 3;\s+double z = 4;/);
  const native = await read('android/src/main/java/expo/modules/brainstemgrpc/BrainstemGrpcModule.kt');
  const session = await read('android/src/main/java/expo/modules/brainstemgrpc/ControlSession.kt');
  assert.match(native, /Events\([^)]*"onBrainstemImu"[^)]*\)/);
  assert.match(native, /Events\([^)]*"onBrainstemHistory"[^)]*\)/);
  assert.match(native, /AsyncFunction\("startListenImu"\)/);
  assert.match(native, /AsyncFunction\("stopListenImu"\)/);
  assert.match(session, /MethodType\.SERVER_STREAMING/);
  assert.match(session, /brainstem\.api\.v1\.RobotControl\/ListenImu/);
  assert.match(session, /fun startImu/);
  assert.match(session, /fun stopImu/);
  const { fileURLToPath } = await import('node:url');
  const output = await mkdtemp(path.join(tmpdir(), 'doso-imu-parser-'));
  try {
    const compile = spawnSync('javac', ['-encoding', 'UTF-8', '-d', output,
      fileURLToPath(new URL('ImuParser.java', javaRoot)),
      fileURLToPath(new URL('ProfileInfoParser.java', javaRoot)),
      fileURLToPath(new URL('BodyHeightStatusParser.java', javaRoot)),
      fileURLToPath(new URL('RecoveryStatusParser.java', javaRoot)),
      fileURLToPath(new URL('android/src/test/java/expo/modules/brainstemgrpc/ImuParserTest.java', moduleRoot)),
      fileURLToPath(new URL('android/src/test/java/expo/modules/brainstemgrpc/RecoveryStatusParserTest.java', moduleRoot)),
    ], { encoding: 'utf8' });
    assert.equal(compile.status, 0, compile.stderr || compile.error?.message);
    const run = spawnSync('java', ['-cp', output, 'expo.modules.brainstemgrpc.ImuParserTest'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.error?.message);
    assert.match(run.stdout, /PASS: imu gyroscope quaternion optional acceleration and malformed fixtures/);
    const recoveryRun = spawnSync('java', ['-cp', output, 'expo.modules.brainstemgrpc.RecoveryStatusParserTest'], { encoding: 'utf8' });
    assert.equal(recoveryRun.status, 0, recoveryRun.stderr || recoveryRun.error?.message);
    assert.match(recoveryRun.stdout, /PASS: recovery status and profile mode capabilities/);
    assert.match(session, /brainstem\.api\.v1\.RobotRecovery\/\$name/);
    assert.match(session, /scheduleAtFixedRate/);
    assert.match(native, /readRecoveryStatus/);
    assert.match(native, /setRecoveryHeartbeat/);
    assert.doesNotMatch(native, /RobotRecovery\/Enable/);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});
