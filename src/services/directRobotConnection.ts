import type { BrainstemGrpcMotorState, BrainstemGrpcObservation, BrainstemGrpcProfile, RobotModeCapability } from './brainstemGrpc';
// @ts-expect-error Node 24 type stripping requires explicit TypeScript extensions.
import { recoveryModeFromProfile } from '../features/control/robotModeCapabilities.ts';
import type { ControlJointState, ControlPolicyOption, ControlRuntimeState, ControlStanceId, ControlTerrainModeId, ControlTerrainModeOption } from '../features/control/controlOperations';

const TERRAIN_MODE_OPTIONS: readonly ControlTerrainModeOption[] = [
  { id: 'flat', label: '平地模式' },
  { id: 'stairs', label: '楼梯模式' },
  { id: 'platform', label: '高台模式' },
  { id: 'spin', label: '陀螺模式' },
  { id: 'jump', label: '跳跃模式' },
  { id: 'runjump', label: '助跑跳模式' },
];

const TERRAIN_SLOT_ALIASES: Readonly<Record<string, ControlTerrainModeId>> = {
  flat: 'flat',
  stairs: 'stairs',
  platform: 'platform',
  climb: 'platform',
  high_platform: 'platform',
  'high-platform': 'platform',
  spin: 'spin',
  handstand: 'spin',
  handstand_spin: 'spin',
  'handstand-spin': 'spin',
  gyro: 'spin',
  jump: 'jump',
  jumping: 'jump',
  broadjump: 'jump',
  broad_jump: 'jump',
  'broad-jump': 'jump',
  runjump: 'runjump',
  run_jump: 'runjump',
  'run-jump': 'runjump',
  spinjump: 'jump',
};

function parseStanceTerrainSlot(raw: string): { stance: ControlStanceId; terrain: ControlTerrainModeId } | null {
  const norm = raw.trim().toLowerCase();
  if (!norm) return null;
  if (norm === 'elbow') return { stance: 'elbow', terrain: 'flat' };
  let stance: ControlStanceId = 'x';
  let rest = norm;
  if (norm.startsWith('elbow_') || norm.startsWith('elbow-')) {
    stance = 'elbow';
    rest = norm.slice(6);
  } else if (norm.startsWith('x_') || norm.startsWith('x-')) {
    stance = 'x';
    rest = norm.slice(2);
  }
  const terrain = TERRAIN_SLOT_ALIASES[rest];
  return terrain ? { stance, terrain } : null;
}

function optionStance(option: Pick<ControlPolicyOption, 'id' | 'stance'>): ControlStanceId {
  if (option.stance === 'elbow') return 'elbow';
  return /^elbow([_-]|$)/i.test(option.id.trim()) ? 'elbow' : 'x';
}
// Brainstem JointsMatrix: 12 leg joints first, then the four foot motors.
const JOINT_LABELS = ['前右髋', '前右大腿', '前右小腿', '前左髋', '前左大腿', '前左小腿', '后右髋', '后右大腿', '后右小腿', '后左髋', '后左大腿', '后左小腿', '前右足轮', '前左足轮', '后右足轮', '后左足轮'];

export type DirectRobotConnectionSnapshot = Readonly<{
  endpoint: Readonly<{ host: string; port: number; transport?: 'tls' | 'lan-dev' }>;
  observation: Readonly<Omit<BrainstemGrpcObservation, 'status'> & { status: Readonly<BrainstemGrpcObservation['status']> }>;
}>;

function invalidSnapshot(): never {
  throw new Error('无法验证机器人直连状态，请重新检查。');
}

// Kept pure: importing the native service at runtime would require Expo/React Native.
function normalizedEndpoint(value: unknown): { host: string; port: number; transport?: 'tls' | 'lan-dev' } {
  if (!value || typeof value !== 'object') invalidSnapshot();
  const endpoint = value as Record<string, unknown>;
  if (typeof endpoint.host !== 'string' || typeof endpoint.port !== 'number' ||
    !Number.isInteger(endpoint.port) || endpoint.port < 1 || endpoint.port > 65535) invalidSnapshot();
  let host = endpoint.host.trim().toLowerCase();
  if (!host || host.length > 253) invalidSnapshot();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (host.includes(':')) {
    if (!/^[a-f0-9:.]+$/.test(host)) invalidSnapshot();
    try { host = new URL(`https://[${host}]/`).hostname.replace(/^\[|\]$/g, ''); }
    catch { invalidSnapshot(); }
    if (/^::ffff:/.test(host)) invalidSnapshot();
  } else if (/^[0-9.]+$/.test(host)) {
    const parts = host.split('.');
    if (parts.length !== 4 || parts.some(part => !/^(0|[1-9][0-9]{0,2})$/.test(part) || Number(part) > 255)) invalidSnapshot();
  } else if (host.split('.').some(label => label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) invalidSnapshot();
  if (endpoint.transport !== undefined && endpoint.transport !== 'tls' && endpoint.transport !== 'lan-dev') invalidSnapshot();
  if (endpoint.transport === 'lan-dev') {
    const parts = host.split('.').map(Number);
    if (endpoint.clientIdentityAlias !== undefined || !/^[0-9.]+$/.test(host) || parts.length !== 4 ||
      !(host === '127.0.0.1' || parts[0] === 10 || parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31 || parts[0] === 192 && parts[1] === 168)) invalidSnapshot();
  }
  return { host, port: endpoint.port, ...(endpoint.transport ? { transport: endpoint.transport } : {}) };
}

function validObservation(value: unknown): value is BrainstemGrpcObservation {
  if (!value || typeof value !== 'object') return false;
  const o = value as Record<string, unknown>;
  if (o.source !== 'brainstem.grpc.direct' || !['grpc-tls', 'grpc-lan'].includes(String(o.transport)) ||
    o.transport === 'grpc-lan' && (o.mutualTlsVerified !== false || o.clientIdentitySelected !== false || o.clientCertificateSha256 !== undefined) ||
    o.motionAuthorized !== false || o.cloudBindingVerified !== false ||
    typeof o.observedAt !== 'string' || !Number.isFinite(Date.parse(o.observedAt)) ||
    !o.status || typeof o.status !== 'object') return false;
  const s = o.status as Record<string, unknown>;
  if (!(typeof s.fsmKind === 'string' && ['zero', 'grounded', 'standing', 'walking', 'transitioning', 'damping'].includes(s.fsmKind)) ||
    !(typeof s.transition === 'string' && ['none', 'stand_up', 'sit_down', 'gesture'].includes(s.transition)) ||
    !(typeof s.owner === 'string' && ['none', 'grpc', 'yunzhuo'].includes(s.owner)) ||
    !['motorOutputEnabled', 'criticalMotorFault', 'grpcLeaseActive', 'readyForWalk'].every(key => typeof s[key] === 'boolean')) return false;
  if (o.profile !== undefined && !validProfile(o.profile)) return false;
  if (o.voltage !== undefined) {
    const voltage = o.voltage as Record<string, unknown>;
    if (!voltage || typeof voltage !== 'object' || !Array.isArray(voltage.values)
      || !voltage.values.every((item: unknown) => typeof item === 'number' && Number.isFinite(item) && item >= 0 && item <= 1000)) return false;
  }
  if (o.motors !== undefined && (!Array.isArray(o.motors) || !o.motors.every(validMotorState))) return false;
  return true;
}

function validProfile(value: unknown): value is BrainstemGrpcProfile {
  if (!value || typeof value !== 'object') return false;
  const profile = value as Record<string, unknown>;
  return typeof profile.current === 'string' && profile.current.length <= 128 &&
    typeof profile.currentDescription === 'string' && profile.currentDescription.length <= 512 &&
    Array.isArray(profile.available) && profile.available.length <= 64 && profile.available.every(item => typeof item === 'string' && item.length <= 128) &&
    Array.isArray(profile.descriptions) && profile.descriptions.length <= 64 && profile.descriptions.every(item => typeof item === 'string' && item.length <= 512) &&
    (profile.modeCapabilities === undefined || Array.isArray(profile.modeCapabilities) && profile.modeCapabilities.length <= 16 && profile.modeCapabilities.every(validModeCapability)) &&
    (profile.activeModeId === undefined || profile.activeModeId === null || typeof profile.activeModeId === 'string' && profile.activeModeId.length <= 64 && !profile.activeModeId.includes('\0'));
}

function validBodyHeightCapability(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const h = value as Record<string, unknown>;
  const ok = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
  if (!ok(h.defaultHeightM, 5) || !ok(h.minHeightM, 5) || !ok(h.maxHeightM, 5) || !ok(h.rateMps, 10)) return false;
  if ((h.minHeightM as number) > 0 && (h.maxHeightM as number) > 0 && (h.minHeightM as number) > (h.maxHeightM as number)) return false;
  return true;
}

function validModeCapability(value: unknown): value is RobotModeCapability {
  if (!value || typeof value !== 'object') return false;
  const mode = value as Record<string, unknown>;
  return typeof mode.id === 'string' && !!mode.id && mode.id.trim() === mode.id && mode.id.length <= 64 && !mode.id.includes('\0') &&
    typeof mode.kind === 'string' && ['unspecified', 'locomotion', 'recovery-action', 'body-height'].includes(mode.kind) && typeof mode.available === 'boolean' &&
    typeof mode.label === 'string' && mode.label.length <= 64 && !mode.label.includes('\0') &&
    typeof mode.unavailableReason === 'string' && mode.unavailableReason.length <= 200 && !mode.unavailableReason.includes('\0') &&
    (mode.availability === undefined || typeof mode.availability === 'string' && ['unknown', 'unavailable', 'available'].includes(mode.availability) && (mode.availability === 'available') === mode.available) &&
    (mode.profileId === undefined || typeof mode.profileId === 'string' && mode.profileId.length <= 128 && !mode.profileId.includes('\0')) &&
    (mode.bodyHeight === undefined || validBodyHeightCapability(mode.bodyHeight));
}

function validMotorState(value: unknown): value is BrainstemGrpcMotorState {
  if (!value || typeof value !== 'object') return false;
  const motor = value as Record<string, unknown>;
  return Number.isInteger(motor.id) && Number(motor.id) >= 0 && Number(motor.id) <= 255
    && typeof motor.online === 'boolean'
    && Number.isInteger(motor.statusCode) && Number(motor.statusCode) >= 0
    && ['temperatureC', 'voltageV', 'positionRad', 'velocityRps', 'torqueNm'].every(key => typeof motor[key] === 'number' && Number.isFinite(motor[key]))
    && Number(motor.voltageV) >= 0 && Number(motor.voltageV) <= 1000
    && Array.isArray(motor.errors) && motor.errors.every(error => Number.isInteger(error) && error >= 0);
}

export function projectMotorJointStates(
  motors: readonly BrainstemGrpcMotorState[] | undefined,
  voltages?: readonly number[],
  observedAt?: string,
): readonly ControlJointState[] {
  return jointStatesFromMotors(motors, voltages, observedAt);
}

function jointStatesFromMotors(
  motors: readonly BrainstemGrpcMotorState[] | undefined,
  voltages?: readonly number[],
  observedAt?: string,
): readonly ControlJointState[] {
  if (!motors?.length) return [];
  const validMotors = motors.filter(validMotorState);
  if (!validMotors.length) return [];
  // Conservatively merge duplicate motor IDs so a later healthy record can never overwrite
  // an earlier dangerous record on the same joint within one frame.
  const mergedById = new Map<number, BrainstemGrpcMotorState>();
  for (const motor of validMotors) {
    const prev = mergedById.get(motor.id);
    if (prev) {
      mergedById.set(motor.id, {
        ...prev,
        online: prev.online && motor.online,
        statusCode: Math.max(prev.statusCode, motor.statusCode),
        temperatureC: Math.max(prev.temperatureC, motor.temperatureC),
        errors: Array.from(new Set([...prev.errors, ...motor.errors])),
      });
    } else {
      mergedById.set(motor.id, motor);
    }
  }
  return Array.from(mergedById.values()).sort((a, b) => a.id - b.id).map(motor => ({
    id: String(motor.id),
    label: JOINT_LABELS[motor.id] ?? `关节 ${motor.id + 1}`,
    online: motor.online,
    statusCode: motor.statusCode,
    // GetMotorStatus replaces missing/offline reports with zeros. Those are not measurements.
    positionDeg: motor.online ? motor.positionRad * 180 / Math.PI : null,
    velocityRps: motor.online ? motor.velocityRps : null,
    torqueNm: motor.online ? motor.torqueNm : null,
    // MotorState.voltage is currently a server placeholder; use the separate Vbus read by id.
    voltageV: motor.online && voltages?.[motor.id] && voltages[motor.id] > 0 ? voltages[motor.id] : null,
    temperatureC: motor.online ? motor.temperatureC : null,
    errors: motor.errors,
    fault: motor.errors.length > 0 ? 'active' : motor.online && motor.statusCode <= 2 ? 'clear' : 'unknown',
    source: 'device' as const,
    ...(observedAt ? { updatedAt: observedAt } : {}),
  }));
}

export function profileOptions(profile: BrainstemGrpcProfile): readonly ControlPolicyOption[] {
  const motion = profile.modeCapabilities?.filter(mode => mode.kind === 'locomotion');
  if (motion?.length) {
    return motion.filter(mode => mode.available && mode.availability === 'available' &&
      profile.modeCapabilities!.filter(other => other.id === mode.id).length === 1).map(mode => {
      const parsed = parseStanceTerrainSlot(mode.id);
      const terrain = parsed ? TERRAIN_MODE_OPTIONS.find(option => option.id === parsed.terrain) : undefined;
      return {
        id: mode.id,
        label: mode.label || terrain?.label || mode.id,
        ...(terrain ? { terrainModeId: terrain.id } : {}),
        ...(parsed?.stance === 'elbow' ? { stance: 'elbow' as const } : {}),
      };
    });
  }
  // Older/custom catalogs retain their full-profile-name path.
  const descriptions = profile.descriptions;
  const seen = new Set<string>();
  return profile.available.map((id, index) => {
    // Slot-enabled Brainstem prefixes descriptions with the configured slot key.
    const prefix = /^((?:elbow[_-]|x[_-])?(?:flat|stairs|platform|climb|high_platform|high-platform|spin|handstand|handstand_spin|handstand-spin|gyro|jump|jumping|broadjump|broad_jump|broad-jump|runjump|run_jump|run-jump|spinjump)|elbow):/i.exec(descriptions[index] ?? '')?.[1];
    const parsed = parseStanceTerrainSlot(prefix ?? id);
    const terrainModeId = parsed ? TERRAIN_MODE_OPTIONS.find(option => option.id === parsed.terrain)?.id : undefined;
    const recovery = /^(?:elbow[_-]|x[_-])?recovery$/i.test(id.trim())
      || /^(?:elbow[_-]|x[_-])?recovery:/i.test(descriptions[index] ?? '');
    return {
      id,
      label: descriptions[index] || id,
      ...(terrainModeId ? { terrainModeId } : {}),
      ...(parsed?.stance === 'elbow' ? { stance: 'elbow' as const } : {}),
      recovery,
    };
  }).filter(option => {
    if (!option.id || !option.label || option.recovery || seen.has(option.id)) return false;
    seen.add(option.id);
    return true;
  }).map(({ recovery: _recovery, ...option }) => option);
}

export function currentPolicyFromProfile(profile: BrainstemGrpcProfile): ControlRuntimeState['currentPolicy'] {
  if (profile.modeCapabilities?.some(mode => mode.kind === 'locomotion')) {
    const selected = profileOptions(profile).find(option => option.id === profile.activeModeId);
    return selected ? {
      id: selected.id,
      label: selected.label,
      ...(selected.terrainModeId ? { terrainModeId: selected.terrainModeId } : {}),
      ...(selected.stance ? { stance: selected.stance } : {}),
    } : null;
  }
  if (!profile.current) return null;
  const matched = profileOptions(profile).find(option => option.id === profile.current);
  const stance = matched?.stance ?? (/^elbow([_-]|$)/i.test(profile.current.trim()) ? 'elbow' : undefined);
  return {
    id: profile.current,
    label: profile.currentDescription || profile.current,
    ...(stance ? { stance } : {}),
  };
}

export function terrainModeFromProfile(profile: BrainstemGrpcProfile): { current: ControlTerrainModeId | null; options: readonly ControlTerrainModeOption[] } {
  const allPolicies = profileOptions(profile);
  const currentPolicy = currentPolicyFromProfile(profile);
  const activeModeId = (profile.activeModeId ?? '').trim();
  const activeStance: ControlStanceId = currentPolicy
    ? optionStance(currentPolicy)
    : /^elbow([_-]|$)/i.test(activeModeId)
      ? 'elbow'
      : allPolicies.length > 0
        ? optionStance(allPolicies[0])
        : 'x';
  const policies = allPolicies.filter(item => optionStance(item) === activeStance);
  const options = TERRAIN_MODE_OPTIONS.filter(option => policies.filter(item => item.terrainModeId === option.id).length === 1);
  const current = policies.find(item => item.id === currentPolicy?.id)?.terrainModeId ?? null;
  return { current: options.some(option => option.id === current) ? current : null, options };
}

function runtimeFromObservation(observation: BrainstemGrpcObservation, fresh: boolean): ControlRuntimeState {
  const profile = observation.profile;
  const policy = profile && validProfile(profile) ? profileOptions(profile) : [];
  const terrain = profile && validProfile(profile) ? terrainModeFromProfile(profile) : null;
  // readVoltage fills timed-out channels with zero, so zeros cannot establish a bus voltage.
  const busVoltages = observation.voltage?.values.filter(value => value > 0) ?? [];
  return {
    controlLink: 'unknown', controlAuthority: 'not-held',
    motorState: fresh ? observation.status.motorOutputEnabled ? 'enabled' : 'disabled' : 'unknown',
    posture: fresh && observation.status.fsmKind === 'standing' ? 'standing' : 'unknown',
    currentPolicy: profile && validProfile(profile) ? currentPolicyFromProfile(profile) : null,
    policyCatalogStatus: profile && validProfile(profile) ? 'synced' : 'unknown',
    policyOptions: policy,
    recoveryMode: recoveryModeFromProfile(fresh ? profile : null),
    ...(observation.voltage ? { battery: { percent: null, voltageV: busVoltages.length ? Math.min(...busVoltages) : null, source: 'device' as const, updatedAt: observation.observedAt } } : {}),
    ...(observation.motors ? {
      joints: jointStatesFromMotors(observation.motors, observation.voltage?.values, observation.observedAt),
      motorTelemetryObservedAt: observation.observedAt,
    } : {}),
    ...(terrain ? { terrainMode: { current: terrain.current, options: terrain.options, catalogStatus: 'synced' as const, source: 'device' as const, updatedAt: observation.observedAt } } : {}),
  };
}

function isRecent(observedAt: string, now: number): boolean {
  if (!Number.isFinite(now)) return false;
  const age = now - Date.parse(observedAt);
  return Number.isFinite(age) && age >= 0 && age < 15_000;
}

export function createDirectRobotConnectionSnapshot(
  endpoint: { host: string; port: number; transport?: 'tls' | 'lan-dev' }, observation: BrainstemGrpcObservation, now = Date.now(),
): DirectRobotConnectionSnapshot {
  if (!validObservation(observation) || !isRecent(observation.observedAt, now)) invalidSnapshot();
  const checkedEndpoint = normalizedEndpoint(endpoint);
  if ((checkedEndpoint.transport === 'lan-dev') !== (observation.transport === 'grpc-lan')) invalidSnapshot();
  const s = observation.status;
  // Whitelist fields rather than cloning unknown credentials/identity metadata.
  const status = Object.freeze({
    fsmKind: s.fsmKind, transition: s.transition, motorOutputEnabled: s.motorOutputEnabled,
    owner: s.owner, criticalMotorFault: s.criticalMotorFault, grpcLeaseActive: s.grpcLeaseActive,
    readyForWalk: s.readyForWalk,
  });
  const profile = observation.profile && validProfile(observation.profile)
    ? Object.freeze({
      current: observation.profile.current,
      available: Object.freeze([...observation.profile.available]),
      descriptions: Object.freeze([...observation.profile.descriptions]),
      currentDescription: observation.profile.currentDescription,
      ...(observation.profile.activeModeId !== undefined ? { activeModeId: observation.profile.activeModeId } : {}),
      ...(observation.profile.modeCapabilities ? { modeCapabilities: Object.freeze(observation.profile.modeCapabilities.map(mode => Object.freeze({
        id: mode.id, kind: mode.kind, label: mode.label, available: mode.available, unavailableReason: mode.unavailableReason,
        ...(mode.availability !== undefined ? { availability: mode.availability } : {}),
        ...(mode.profileId !== undefined ? { profileId: mode.profileId } : {}),
        ...(mode.bodyHeight !== undefined ? { bodyHeight: Object.freeze({
          defaultHeightM: mode.bodyHeight.defaultHeightM,
          minHeightM: mode.bodyHeight.minHeightM,
          maxHeightM: mode.bodyHeight.maxHeightM,
          rateMps: mode.bodyHeight.rateMps,
        }) } : {}),
      }))) } : {}),
    })
    : undefined;
  const voltage = observation.voltage && observation.voltage.values.every(value => typeof value === 'number' && Number.isFinite(value))
    ? Object.freeze({ values: Object.freeze([...observation.voltage.values]) })
    : undefined;
  const motors = observation.motors && observation.motors.every(validMotorState)
    ? Object.freeze(observation.motors.map(motor => Object.freeze({
      id: motor.id, online: motor.online, statusCode: motor.statusCode,
      temperatureC: motor.temperatureC, voltageV: motor.voltageV, positionRad: motor.positionRad,
      velocityRps: motor.velocityRps, torqueNm: motor.torqueNm, errors: Object.freeze([...motor.errors]),
    })))
    : undefined;
  return Object.freeze({
    endpoint: Object.freeze(checkedEndpoint),
    observation: Object.freeze({
      source: 'brainstem.grpc.direct', observedAt: observation.observedAt, transport: observation.transport, status,
      ...(observation.transport === 'grpc-lan' ? { mutualTlsVerified: false, clientIdentitySelected: false } : {}),
      motionAuthorized: false, cloudBindingVerified: false,
      ...(profile ? { profile } : {}),
      ...(voltage ? { voltage } : {}),
      ...(motors ? { motors } : {}),
    }),
  });
}

export function isDirectRobotConnectionFresh(snapshot: DirectRobotConnectionSnapshot | null | undefined, now = Date.now()): boolean {
  if (!snapshot || !validObservation(snapshot.observation)) return false;
  try { if ((normalizedEndpoint(snapshot.endpoint).transport === 'lan-dev') !== (snapshot.observation.transport === 'grpc-lan')) return false; } catch { return false; }
  return isRecent(snapshot.observation.observedAt, now);
}

export function describeDirectRobotConnection(snapshot: DirectRobotConnectionSnapshot | null | undefined, now = Date.now()): {
  endpointLabel: string; fresh: boolean; summary: string; runtimeState: ControlRuntimeState;
} {
  const fresh = isDirectRobotConnectionFresh(snapshot, now);
  let endpointLabel = '未连接';
  try {
    const endpoint = normalizedEndpoint(snapshot?.endpoint);
    endpointLabel = `${endpoint.host.includes(':') ? `[${endpoint.host}]` : endpoint.host}:${endpoint.port}`;
  } catch { /* Malformed inputs must not leak arbitrary endpoint text to the UI. */ }
  return {
    endpointLabel,
    fresh,
    summary: !snapshot ? '尚未读取设备状态' : fresh ? '本地状态已更新' : '状态已过期，请重新检查',
    runtimeState: snapshot && fresh ? runtimeFromObservation(snapshot.observation, true) : {
      controlLink: 'unknown', controlAuthority: 'not-held', motorState: 'unknown', posture: 'unknown',
      currentPolicy: null, policyCatalogStatus: 'unknown', policyOptions: [],
    },
  };
}
