import type { BrainstemBodyHeightStatus, BrainstemControlAction, BrainstemControlReply, BrainstemControlTransport, BrainstemGesture, BrainstemSpeedLimitSnapshot, BrainstemSpeedMode } from '../../services/brainstemControl';
import type { ControlBodyHeightState, ControlImuReading } from './controlOperations';
// @ts-expect-error Node 24 type stripping requires explicit TypeScript extensions.
import { projectBrainstemImu } from '../../services/brainstemImu.ts';
// @ts-expect-error Node 24 type stripping requires explicit TypeScript extensions.
import { projectBrainstemHistorySpeed, type BrainstemHistorySpeed } from '../../services/brainstemHistory.ts';
// @ts-expect-error Node 24 type stripping requires explicit TypeScript extensions.
import { emptyRecoveryStatus, type RobotRecoveryCommand, type RobotRecoveryStatus } from './robotRecovery.ts';
import type { BrainstemGrpcEndpoint, BrainstemGrpcProfile, BrainstemGrpcStatus } from '../../services/brainstemGrpc';
import type { ControlActionReadiness, ControlOperation, ControlRuntimeState, ControlStanceId } from './controlOperations';
// @ts-expect-error Node 24 type stripping requires explicit TypeScript extensions.
import { currentPolicyFromProfile, profileOptions, terrainModeFromProfile } from '../../services/directRobotConnection.ts';
// @ts-expect-error Node 24 type stripping requires explicit TypeScript extensions.
import { recoveryModeFromProfile } from './robotModeCapabilities.ts';

export type { ControlBodyHeightState };
export type ControlSpeedLimitState = Readonly<{
  mode: 'normal' | 'high';
  scale: number;
  serverScaleSupported: boolean;
  normalVxMax: number;
  highVxMax: number;
  highVxReverseMax?: number;
  effectiveVxMax: number;
  effectiveVyMax: number;
  effectiveYawMax: number;
}>;
const CONTROL_WIRE_MAX_LINEAR_MPS = 3.0;
const clampLinearMps = (value: number): number =>
  Math.max(-CONTROL_WIRE_MAX_LINEAR_MPS, Math.min(CONTROL_WIRE_MAX_LINEAR_MPS, value));
const DEFAULT_BODY_HEIGHT_MIN_M = 0.15;
const DEFAULT_BODY_HEIGHT_MAX_M = 0.44;
const DEFAULT_BODY_HEIGHT_M = 0.375;

export type BrainstemControlState = Readonly<{
  phase: 'disconnected' | 'connecting' | 'ready' | 'operating' | 'armed' | 'error';
  connected: boolean;
  leaseActive: boolean;
  manualPrepared: boolean;
  principalVerified: boolean;
  leaseOwnerMatched: boolean;
  transport: 'grpc-mtls' | 'grpc-lan' | null;
  clientIdentitySelected: boolean;
  mutualTlsVerified: boolean;
  status: BrainstemGrpcStatus | null;
  profile: BrainstemGrpcProfile | null;
  profileObservedAt: number | null;
  error: string | null;
  failureCode: string | null;
  sequence: number;
  observedAt: number | null;
}>;
export type ControlVector = Readonly<{ x: number; y: number }>;
const initial = (): BrainstemControlState => ({ phase: 'disconnected', connected: false, leaseActive: false, manualPrepared: false,
  principalVerified: false, leaseOwnerMatched: false, transport: null, clientIdentitySelected: false, mutualTlsVerified: false, status: null, profile: null, profileObservedAt: null, error: null, failureCode: null, sequence: 0, observedAt: null });
const FRESH_MS = 1500;
const PROFILE_FRESH_MS = 5000;
const INPUT_FRESH_MS = 150;
const INPUT_PERIOD_MS = 20;
const IDLE_ZERO_PERIOD_MS = 100;
const IDLE_LEASE_RELEASE_MS = 1500;
const failureCodes = new Set(['config', 'native_unavailable', 'invalid_response', 'unauthorized', 'precondition',
  'busy', 'background', 'cancelled', 'timeout', 'unavailable', 'stop_unconfirmed', 'stale_input', 'not_armed',
  'command_rejected', 'preempted', 'unimplemented', 'ack_mismatch']);
// No wall-clock fallback: an unavailable monotonic clock makes freshness fail closed.
const elapsedNow = (): number => {
  try {
    const at = typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now() : NaN;
    return Number.isFinite(at) && at >= 0 ? at : NaN;
  } catch { return NaN; }
};
const neutral = (): ControlVector => ({ x: 0, y: 0 });
const nonzero = (vector: ControlVector) => vector.x !== 0 || vector.y !== 0;
const STOP_UNCONFIRMED_MESSAGE = '停止请求未确认';
const failureMessage = (error: unknown) => error && typeof error === 'object' && 'code' in error
  && error.code === 'unauthorized' ? '此客户端身份未获机器狗授权，请检查配对。'
  : error && typeof error === 'object' && 'code' in error && error.code === 'stop_unconfirmed'
    ? STOP_UNCONFIRMED_MESSAGE
  : error && typeof error === 'object' && 'code' in error && error.code === 'unimplemented'
    ? '机器人服务未开放此操作。'
  : error && typeof error === 'object' && 'code' in error && error.code === 'precondition'
    ? '机器人当前状态不允许此操作。'
  : error && typeof error === 'object' && 'code' in error && error.code === 'timeout'
    ? '请求超时，已断开'
  : '控制已断开，请重新连接';

// Pure zero-dependency host/port canonicalization matching validateBrainstemEndpoint so equivalent
// host representations (uppercase DNS, bracketed/uncompressed IPv6) share one unconfirmed-stop key.
function canonicalizeTargetHost(rawHost: string): string {
  let host = rawHost.trim().toLowerCase();
  if (!host) return '';
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (host.includes(':')) {
    try {
      host = new URL(`https://[${host}]/`).hostname.replace(/^\[|\]$/g, '');
    } catch {
      // Keep trimmed lowercased text if not parseable as an IPv6 literal.
    }
  }
  return host;
}

function formatCanonicalTargetKey(host: string, port: number): string {
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
}

function canonicalizeTargetKeyFromString(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    const close = trimmed.indexOf(']');
    if (close > 1) {
      const host = canonicalizeTargetHost(trimmed.slice(1, close));
      if (!host) return null;
      const rest = trimmed.slice(close + 1);
      const port = rest.startsWith(':') && /^\d+$/.test(rest.slice(1)) ? Number(rest.slice(1)) : 13145;
      return formatCanonicalTargetKey(host, port);
    }
  }
  const firstColon = trimmed.indexOf(':');
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon > 0 && lastColon === firstColon && /^\d+$/.test(trimmed.slice(lastColon + 1))) {
    const host = canonicalizeTargetHost(trimmed.slice(0, lastColon));
    if (!host) return null;
    return formatCanonicalTargetKey(host, Number(trimmed.slice(lastColon + 1)));
  }
  const host = canonicalizeTargetHost(trimmed);
  return host ? formatCanonicalTargetKey(host, 13145) : null;
}

const VALID_ALL_FSM_KINDS = new Set<string>(['zero', 'grounded', 'standing', 'walking', 'transitioning', 'damping']);
const VALID_STOP_SAFE_FSM_KINDS = new Set<string>(['zero', 'grounded', 'standing', 'damping']);
const VALID_TRANSITIONS = new Set<string>(['none', 'stand_up', 'sit_down', 'gesture']);
const VALID_ALL_OWNERS = new Set<string>(['none', 'grpc', 'yunzhuo']);
const VALID_NON_GRPC_OWNERS = new Set<string>(['none', 'yunzhuo']);

/** Owns one foreground connection. No credentials, lease tokens or input replay in JS. */
export class BrainstemControlSession {
  state: BrainstemControlState = initial();
  private listeners = new Set<() => void>();
  private epoch = 0;
  private sessionId: string | null = null;
  private retired = false;
  private stopUnconfirmed = false;
  private stopUnconfirmedRecord: { connection: number; targetKey: string | null; stopSeq: number } | null = null;
  private currentTargetKey: string | null = null;
  private readonly unconfirmedStopTargetsMap = new Map<string, number>();
  private readonly targetLatestConnectionSeq = new Map<string, number>();
  private readonly targetLastConfirmedStopSeq = new Map<string, number>();
  private stopEventSeq = 0;
  private interruptOpSeq = 0;
  private pendingForceStopConnection: number | null = null;
  private pendingForceStopSeq: number | null = null;
  private pendingForceStopDispatched = false;
  private pendingForceStopHadConfirmedLease = false;
  private authorityTouched = false;
  private settling = 0;
  private verifiedConnection = 0;
  private busy = false;
  private pendingAction: object | null = null;
  private reading = false;
  private readDone: Promise<void> | null = null;
  private interrupting: {
    id: string | null;
    epoch: number;
    connection: number;
    force: boolean;
    active: boolean;
    promise: Promise<void>;
    retry: {
      promise: Promise<void>;
      resolve: () => void;
      reject: (error: unknown) => void;
    } | null;
  } | null = null;
  private inputBusy = false;
  private inputDone: Promise<void> | null = null;
  private lastInputSentAt: number | null = null;
  private pendingInput: { id: string; epoch: number; drive: ControlVector; turn: ControlVector;
    driveAt: number; turnAt: number; observedAt: number; sampledAtMonotonicMs?: number } | null = null;
  private acquiring = false;
  private driveVector = neutral();
  private commandSpeed = { linearMps: 0, lateralMps: 0, yawRps: 0 };
  private turnVector = neutral();
  private driveAt = 0;
  private turnAt = 0;
  private inputAt = 0;
  private moving = false;
  private idleTouchLease = false;
  private idleZeroAt = 0;
  private idleLeaseSinceAt = 0;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private imu: ControlImuReading | null = null;
  private imuObservedAt = 0;
  private imuNotifyEnabled = true;
  private stopImu: (() => void) | null = null;
  private historySpeed: BrainstemHistorySpeed | null = null;
  private historyObservedAt = 0;
  private stopHistory: (() => void) | null = null;
  private lastNotifiedHistorySpeed: { linearMps: number; lateralMps: number; yawRps: number } | null = null;
  private recovery: RobotRecoveryStatus | null = null;
  private recoveryHeartbeat = false;
  private recoveryGeneration = 0;
  private readGeneration = 0;
  private measuredLatencyMs: number | null = null;
  private lastNotifiedAt = -Infinity;
  private lastNotifiedLatencyMs: number | null = null;
  private lastNotifiedSpeed = { linearMps: 0, lateralMps: 0, yawRps: 0 };
  private currentSpeedMode: 'normal' | 'high' | 'unsupported' | null = null;
  private currentSpeedLimit: ControlSpeedLimitState | null = null;
  private speedModeReading: Promise<void> | null = null;
  private bodyHeightStatus: BrainstemBodyHeightStatus | null = null;
  private bodyHeightUnsupported = false;
  private bodyHeightReading: Promise<void> | null = null;
  private auxPending = new Set<Promise<void>>();
  private acquirePending: object | null = null;
  private delegatedAvoid = false;

  private readonly transport: BrainstemControlTransport;
  private readonly allowed: () => boolean;
  private readonly now: () => number;
  constructor(transport: BrainstemControlTransport, allowed: () => boolean = () => true, now: () => number = elapsedNow) {
    this.transport = transport; this.allowed = allowed; this.now = now;
  }

  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  get connectionSequence(): number { return this.verifiedConnection; }
  get unconfirmedStopTargets(): readonly string[] { return [...this.unconfirmedStopTargetsMap.keys()]; }
  hasUnconfirmedStopForTarget(endpoint: BrainstemGrpcEndpoint | string | null | undefined): boolean {
    const key = typeof endpoint === 'string' ? canonicalizeTargetKeyFromString(endpoint) : this.endpointKey(endpoint);
    return Boolean(key && this.unconfirmedStopTargetsMap.has(key));
  }
  private endpointKey(endpoint: BrainstemGrpcEndpoint | null | undefined): string | null {
    const host = endpoint?.host ? canonicalizeTargetHost(endpoint.host) : '';
    if (!host) return null;
    const port = Number.isInteger(endpoint?.port) ? endpoint!.port : 13145;
    return formatCanonicalTargetKey(host, port);
  }
  private markUnconfirmedStopTarget(targetKey: string | null, seq?: number): number {
    const eventSeq = seq ?? ++this.stopEventSeq;
    if (targetKey) {
      const lastConfirmed = this.targetLastConfirmedStopSeq.get(targetKey) ?? 0;
      if (eventSeq <= lastConfirmed) return eventSeq;
      const prev = this.unconfirmedStopTargetsMap.get(targetKey) ?? 0;
      if (eventSeq > prev) this.unconfirmedStopTargetsMap.set(targetKey, eventSeq);
    }
    return eventSeq;
  }
  private latchCurrentStopUnconfirmed(connection: number, targetKey: string | null, stopSeq: number): void {
    this.stopUnconfirmed = true;
    const prev = this.stopUnconfirmedRecord;
    if (!prev || prev.connection !== connection || prev.targetKey !== targetKey || stopSeq > prev.stopSeq) {
      this.stopUnconfirmedRecord = { connection, targetKey, stopSeq };
    }
  }
  private clearCurrentStopUnconfirmedIfCovered(targetKey: string | null, proofSeq: number): void {
    if (!this.stopUnconfirmed) return;
    const rec = this.stopUnconfirmedRecord;
    if (!rec) return;
    const sameTarget = rec.targetKey === null || (targetKey !== null && rec.targetKey === targetKey);
    if (sameTarget && proofSeq >= rec.stopSeq) {
      this.stopUnconfirmed = false;
      this.stopUnconfirmedRecord = null;
      if (
        !this.retired
        && this.sessionId === null
        && this.verifiedConnection === rec.connection
        && this.state.phase === 'error'
        && this.state.failureCode === 'stop_unconfirmed'
      ) {
        this.publish({ phase: 'disconnected', failureCode: null, error: null });
      }
    }
  }
  private clearUnconfirmedStopTarget(targetKey: string | null, proofSeq: number): void {
    if (!targetKey) return;
    const latestConnSeq = this.targetLatestConnectionSeq.get(targetKey) ?? 0;
    if (proofSeq < latestConnSeq) return;
    const prevConfirmed = this.targetLastConfirmedStopSeq.get(targetKey) ?? 0;
    if (proofSeq > prevConfirmed) {
      this.targetLastConfirmedStopSeq.set(targetKey, proofSeq);
    }
    const requiredSeq = this.unconfirmedStopTargetsMap.get(targetKey);
    if (requiredSeq !== undefined && proofSeq >= requiredSeq) {
      this.unconfirmedStopTargetsMap.delete(targetKey);
    }
    this.clearCurrentStopUnconfirmedIfCovered(targetKey, proofSeq);
  }
  get recoveryStatus() { return this.recovery; }
  get latencyMs(): number | null { return this.fresh() ? this.measuredLatencyMs : null; }
  get speedMode(): 'normal' | 'high' | 'unsupported' | null { return this.state.connected ? this.currentSpeedMode : null; }
  private liveSpeedMode(): 'normal' | 'high' | 'unsupported' | null { return this.currentSpeedMode; }
  get speedLimit(): ControlSpeedLimitState | null { return this.state.connected ? this.currentSpeedLimit : null; }
  get bodyHeightStatusSynced(): boolean { return this.bodyHeightUnsupported || this.bodyHeightStatus !== null; }
  get bodyHeight(): ControlBodyHeightState {
    return this.bodyHeightState();
  }
  private bodyHeightState(ownedLease?: boolean): ControlBodyHeightState {
    const fresh = this.fresh();
    const profile = fresh ? this.currentProfile(ownedLease) : null;
    const cap = profile ? this.bodyHeightCapability(profile) : null;
    const live = fresh && !this.bodyHeightUnsupported ? this.bodyHeightStatus : null;
    const capRangeValid = Boolean(cap?.bodyHeight && cap.bodyHeight.minHeightM > 0 && cap.bodyHeight.maxHeightM >= cap.bodyHeight.minHeightM);
    const liveRangeValid = Boolean(live && live.minHeightM > 0 && live.maxHeightM >= live.minHeightM);
    const minHeightM = liveRangeValid ? live!.minHeightM : capRangeValid ? cap!.bodyHeight!.minHeightM : DEFAULT_BODY_HEIGHT_MIN_M;
    const maxHeightM = liveRangeValid ? live!.maxHeightM : capRangeValid ? cap!.bodyHeight!.maxHeightM : DEFAULT_BODY_HEIGHT_MAX_M;
    const rawDefault = cap?.bodyHeight && cap.bodyHeight.defaultHeightM > 0 ? cap.bodyHeight.defaultHeightM : DEFAULT_BODY_HEIGHT_M;
    const defaultHeightM = Math.min(maxHeightM, Math.max(minHeightM, rawDefault));
    const rateMps = live && live.rateMps > 0 ? live.rateMps : cap?.bodyHeight && cap.bodyHeight.rateMps > 0 ? cap.bodyHeight.rateMps : null;
    const available = Boolean(cap && cap.available && cap.availability === 'available');
    const modeId = cap ? cap.id : null;
    const active = Boolean(cap && profile?.activeModeId === cap.id);
    const supported = Boolean(live?.supported);
    const currentHeightM = live && live.supported && live.currentHeightM > 0 ? live.currentHeightM : null;
    const targetHeightM = live && live.supported && live.targetHeightM > 0 ? live.targetHeightM : null;
    return {
      available,
      modeId,
      active,
      supported,
      currentHeightM,
      targetHeightM,
      defaultHeightM,
      minHeightM,
      maxHeightM,
      rateMps,
    };
  }
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => { setTimeout(resolve, ms); });
  }
  private trackAux<T>(task: Promise<T>): Promise<T> {
    const bucket = this.auxPending;
    const settled = task.then(() => undefined, () => undefined);
    bucket.add(settled);
    return task.finally(() => {
      bucket.delete(settled);
    });
  }
  private async waitForAuxReads(): Promise<void> {
    while (this.auxPending.size > 0) {
      await Promise.all(Array.from(this.auxPending));
    }
  }
  private modeStance(id?: string | null): ControlStanceId {
    return /^elbow([_-]|$)/i.test((id ?? '').trim()) ? 'elbow' : 'x';
  }
  private bodyHeightCapabilitiesByStance(profile: BrainstemGrpcProfile | null = this.currentProfile()): {
    valid: readonly NonNullable<BrainstemGrpcProfile['modeCapabilities']>[number][];
    x: NonNullable<BrainstemGrpcProfile['modeCapabilities']>[number] | null;
    elbow: NonNullable<BrainstemGrpcProfile['modeCapabilities']>[number] | null;
  } {
    const caps = profile?.modeCapabilities;
    if (!caps?.length) return { valid: [], x: null, elbow: null };
    const uniqueHeightCaps = caps.filter(
      mode => mode.kind === 'body-height' && caps.filter(other => other.id === mode.id).length === 1,
    );
    const xCaps = uniqueHeightCaps.filter(mode => this.modeStance(mode.id) === 'x');
    const elbowCaps = uniqueHeightCaps.filter(mode => this.modeStance(mode.id) === 'elbow');
    const x = xCaps.length === 1 ? xCaps[0] : null;
    const elbow = elbowCaps.length === 1 ? elbowCaps[0] : null;
    const valid = [...(x ? [x] : []), ...(elbow ? [elbow] : [])];
    return { valid, x, elbow };
  }
  private bodyHeightCapability(
    profile: BrainstemGrpcProfile | null = this.currentProfile(),
    preferredStance?: ControlStanceId,
  ) {
    const byStance = this.bodyHeightCapabilitiesByStance(profile);
    if (!byStance.x && !byStance.elbow) return null;
    if (preferredStance) return byStance[preferredStance];
    const activeId = (profile?.activeModeId ?? '').trim();
    if (activeId) {
      const activeHeight = byStance.valid.find(cap => cap.id === activeId);
      if (activeHeight) return activeHeight;
      const activeLocomotion = profileOptions(profile!).find(opt => opt.id === activeId);
      if (activeLocomotion) return byStance[activeLocomotion.stance ?? this.modeStance(activeLocomotion.id)];
      if (this.modeStance(activeId) === 'elbow') return byStance.elbow;
    }
    const policies = profile ? profileOptions(profile) : [];
    const firstStance = policies.length > 0 ? (policies[0].stance ?? this.modeStance(policies[0].id)) : 'x';
    return byStance[firstStance] ?? byStance.x ?? byStance.elbow;
  }
  private hasModernModeCapabilities(profile: BrainstemGrpcProfile | null): boolean {
    return Boolean(profile?.modeCapabilities?.some(mode => mode.kind === 'locomotion' || mode.kind === 'body-height'));
  }
  private isSwitchableProfile(profile: BrainstemGrpcProfile, profileId: string): boolean {
    if (this.hasModernModeCapabilities(profile)) {
      const matches = profile.modeCapabilities!.filter(mode => mode.id === profileId);
      if (matches.length !== 1) return false;
      const mode = matches[0];
      return (mode.kind === 'locomotion' || mode.kind === 'body-height')
        && mode.available === true && mode.availability === 'available';
    }
    return profileOptions(profile).some(option => option.id === profileId);
  }
  private sameBodyHeightStatus(a: BrainstemBodyHeightStatus | null, b: BrainstemBodyHeightStatus | null): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.supported === b.supported
      && a.currentHeightM === b.currentHeightM
      && a.targetHeightM === b.targetHeightM
      && a.minHeightM === b.minHeightM
      && a.maxHeightM === b.maxHeightM
      && a.rateMps === b.rateMps;
  }
  setImuNotifyEnabled(enabled: boolean) {
    if (this.imuNotifyEnabled === enabled) return;
    this.imuNotifyEnabled = enabled;
    if (enabled && this.imu && this.now() - this.imuObservedAt >= 0 && this.now() - this.imuObservedAt < 1000) {
      this.notify();
    }
  }
  setDelegatedAvoid(active: boolean) {
    const next = Boolean(active);
    if (this.delegatedAvoid === next) return;
    this.delegatedAvoid = next;
    this.notify();
  }
  private externalFatalMotorFaultGate: (() => boolean) | null = null;
  private externalClearFaultGate: ((jointIds?: readonly number[]) => boolean) | null = null;
  setExternalFatalMotorFaultGate(gate: (() => boolean) | null) {
    this.externalFatalMotorFaultGate = gate;
  }
  setExternalClearFaultGate(gate: ((jointIds?: readonly number[]) => boolean) | null) {
    this.externalClearFaultGate = gate;
  }
  private isExternalFatalMotorFault(): boolean {
    if (!this.externalFatalMotorFaultGate) return false;
    try {
      return Boolean(this.externalFatalMotorFaultGate());
    } catch {
      return true;
    }
  }
  private isExternalClearFaultAllowed(jointIds?: readonly number[]): boolean {
    if (!this.externalClearFaultGate) return true;
    try {
      return Boolean(this.externalClearFaultGate(jointIds));
    } catch {
      return false;
    }
  }
  private get remoteLeaseLabel(): string {
    return this.delegatedAvoid ? '遥控避障中' : '其他设备操控中';
  }
  private recordLatency(startedAt: number) {
    const finishedAt = this.now();
    const rtt = finishedAt - startedAt;
    if (Number.isFinite(startedAt) && Number.isFinite(finishedAt) && Number.isFinite(rtt) && rtt >= 0 && rtt < 15000) {
      this.measuredLatencyMs = Math.round(rtt);
    }
  }
  private notify() { this.listeners.forEach(listener => listener()); }
  private stopRecoveryHeartbeat() {
    if (this.sessionId && this.recoveryHeartbeat) this.transport.setRecoveryHeartbeat?.(this.sessionId, false);
    this.recoveryHeartbeat = false;
    this.recovery = null;
  }
  private applyRecovery(status: RobotRecoveryStatus) {
    const prev = this.recovery;
    const selected = status.service === 'ready' && status.sessionSelected;
    const heartbeatChanged = Boolean(this.sessionId && selected !== this.recoveryHeartbeat);
    if (this.sessionId && selected !== this.recoveryHeartbeat) {
      this.recoveryHeartbeat = selected;
      this.transport.setRecoveryHeartbeat?.(this.sessionId, selected);
    }
    const unchanged = prev !== null
      && prev.service === status.service
      && prev.phase === status.phase
      && prev.modelConfigured === status.modelConfigured
      && prev.enableSequenceVerified === status.enableSequenceVerified
      && prev.sessionSelected === status.sessionSelected
      && prev.stableStand === status.stableStand
      && prev.locomotionAvailable === status.locomotionAvailable
      && prev.activeModeId === status.activeModeId
      && prev.reason === status.reason
      && prev.detail === status.detail
      && prev.heartbeatFresh === status.heartbeatFresh
      && prev.heartbeatError === status.heartbeatError;
    this.recovery = status;
    if (!unchanged || heartbeatChanged) this.notify();
  }
  async refreshRecovery(): Promise<void> {
    if (!this.sessionId || !this.transport.readRecovery || this.retired || this.recovery?.service === 'missing') return;
    if (this.busy || this.reading || this.inputBusy || this.moving || this.pendingAction !== null
      || this.auxPending.size > 0 || this.acquirePending !== null
      || (this.state.leaseActive && !this.recoveryHeartbeat)) return;
    const epoch = this.epoch;
    const id = this.sessionId;
    try {
      const status = await this.trackAux(this.transport.readRecovery(id));
      if (!this.valid(epoch) || this.sessionId !== id) return;
      this.applyRecovery(status);
    } catch (error) {
      if (!this.valid(epoch) || this.sessionId !== id) return;
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
      if (code === 'busy') return;
      this.applyRecovery(emptyRecoveryStatus(code === 'unimplemented' ? 'missing' : 'unavailable'));
    }
  }
  private applySpeedLimitSnapshot(raw: BrainstemSpeedMode | BrainstemSpeedLimitSnapshot): boolean {
    const mode: BrainstemSpeedMode = typeof raw === 'string' ? raw : raw.speedMode;
    const prevMode = this.currentSpeedMode;
    const prevLimit = this.currentSpeedLimit;
    this.currentSpeedMode = mode;
    if (typeof raw === 'object' && raw !== null) {
      const serverScaleSupported = raw.serverScaleSupported === true || typeof raw.speedScale === 'number';
      const scale = typeof raw.speedScale === 'number' && Number.isFinite(raw.speedScale)
        ? Math.min(1, Math.max(0.1, raw.speedScale))
        : (prevLimit?.scale ?? 1);
      const normalVxMax = typeof raw.normalVxMax === 'number' && raw.normalVxMax > 0
        ? raw.normalVxMax
        : (prevLimit?.normalVxMax ?? 1);
      const highVxMax = typeof raw.highVxMax === 'number' && raw.highVxMax > 0
        ? raw.highVxMax
        : (prevLimit?.highVxMax ?? 2.5);
      const hasLimitRefresh = typeof raw.normalVxMax === 'number' || typeof raw.highVxMax === 'number';
      const highVxReverseMax = typeof raw.highVxReverseMax === 'number' && Number.isFinite(raw.highVxReverseMax) && raw.highVxReverseMax > 0
        ? raw.highVxReverseMax
        : (hasLimitRefresh ? undefined : prevLimit?.highVxReverseMax);
      const baseVx = mode === 'high' ? highVxMax : normalVxMax;
      const effectiveVxMax = typeof raw.effectiveVxMax === 'number' && raw.effectiveVxMax > 0
        ? raw.effectiveVxMax
        : baseVx * scale;
      const effectiveVyMax = typeof raw.effectiveVyMax === 'number' && raw.effectiveVyMax > 0
        ? raw.effectiveVyMax
        : effectiveVxMax;
      const effectiveYawMax = typeof raw.effectiveYawMax === 'number' && raw.effectiveYawMax > 0
        ? raw.effectiveYawMax
        : scale;
      if (serverScaleSupported || hasLimitRefresh) {
        const nextLimit: ControlSpeedLimitState = Object.freeze({
          mode,
          scale,
          serverScaleSupported,
          normalVxMax,
          highVxMax,
          ...(highVxReverseMax !== undefined ? { highVxReverseMax } : {}),
          effectiveVxMax,
          effectiveVyMax,
          effectiveYawMax,
        });
        this.currentSpeedLimit = nextLimit;
        return prevMode !== mode
          || !prevLimit
          || prevLimit.mode !== nextLimit.mode
          || Math.abs(prevLimit.scale - nextLimit.scale) > 1e-4
          || Math.abs(prevLimit.normalVxMax - nextLimit.normalVxMax) > 1e-4
          || Math.abs(prevLimit.highVxMax - nextLimit.highVxMax) > 1e-4
          || Math.abs((prevLimit.highVxReverseMax ?? -1) - (nextLimit.highVxReverseMax ?? -1)) > 1e-4
          || Math.abs(prevLimit.effectiveVxMax - nextLimit.effectiveVxMax) > 1e-4;
      }
    }
    return prevMode !== mode;
  }

  async refreshSpeedMode(options?: { retryOnBusy?: boolean }): Promise<void> {
    if (this.speedModeReading) return this.speedModeReading;
    if (!this.sessionId || !this.transport.getSpeedMode || this.retired) {
      if (this.sessionId && !this.transport.getSpeedMode && this.currentSpeedMode === null) {
        this.currentSpeedMode = 'unsupported';
        this.currentSpeedLimit = null;
      }
      return;
    }
    const epoch = this.epoch;
    const id = this.sessionId;
    const retryDelays = options?.retryOnBusy ? [120, 250] : [];
    const task = (async () => {
      let attempt = 0;
      while (true) {
        if (this.readDone && options?.retryOnBusy) await this.readDone;
        if (!this.valid(epoch) || this.sessionId !== id || this.currentSpeedMode === 'unsupported') return;
        if (this.busy || this.reading || this.inputBusy || this.moving || this.pendingAction !== null
          || this.auxPending.size > 0 || this.acquirePending !== null || this.state.leaseActive) {
          if (attempt >= retryDelays.length) return;
          await this.sleep(retryDelays[attempt++]);
          continue;
        }
        try {
          await this.trackAux(
            this.transport.getSpeedMode!(id).then(
              snap => {
                if (!this.valid(epoch) || this.sessionId !== id) return;
                if (this.applySpeedLimitSnapshot(snap)) {
                  this.notify();
                }
              },
              error => {
                if (!this.valid(epoch) || this.sessionId !== id) return;
                const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
                if (code === 'unimplemented') {
                  this.currentSpeedMode = 'unsupported';
                  this.currentSpeedLimit = null;
                  this.notify();
                }
                throw error;
              },
            ),
          );
          return;
        } catch (error) {
          if (!this.valid(epoch) || this.sessionId !== id) return;
          const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
          if (code === 'busy') {
            if (attempt < retryDelays.length) {
              await this.sleep(retryDelays[attempt++]);
              continue;
            }
            return;
          }
          return;
        }
      }
    })();
    this.speedModeReading = task;
    try { await task; } finally { if (this.speedModeReading === task) this.speedModeReading = null; }
  }
  async setSpeedMode(mode: 'normal' | 'high', speedScale?: number): Promise<void> {
    const epoch = this.epoch;
    const id = this.sessionId;
    if (!id || !this.valid(epoch) || this.sessionId !== id) throw new Error('控制连接已变化，请重新操作。');
    if (typeof this.transport.setSpeedMode !== 'function' || this.currentSpeedMode === 'unsupported') {
      throw Object.assign(new Error('机器人服务未开放此操作。'), { code: 'unimplemented' });
    }
    if (this.busy || this.pendingAction) {
      throw Object.assign(new Error('上一项操作尚未结束，请等待设备响应。'), { code: 'busy' });
    }
    const scaleOnly = speedScale !== undefined && this.currentSpeedMode === mode;
    if (scaleOnly) {
      // Scale-only updates run as a serialized aux call so an active walking lease keeps its
      // 20ms watchdog healthy (`canUseManualControl` stays true) while never overlapping native RPCs.
      let releaseGate: () => void = () => {};
      const gate = new Promise<void>(resolve => { releaseGate = resolve; });
      let gateReleased = false;
      const releaseAuxGate = () => {
        if (gateReleased) return;
        gateReleased = true;
        this.auxPending.delete(gate);
        releaseGate();
      };
      let dispatched = false;
      const connection = this.verifiedConnection;
      const targetKey = this.currentTargetKey;
      try {
        while (this.readDone || this.inputDone || this.auxPending.size > 0) {
          if (this.readDone) await this.readDone;
          if (this.inputDone) await this.inputDone;
          if (this.auxPending.size > 0) await this.waitForAuxReads();
          if (!this.valid(epoch) || this.sessionId !== id) throw new Error('控制连接已变化，请重新操作。');
          if (this.busy || this.pendingAction) {
            throw Object.assign(new Error('上一项操作尚未结束，请等待设备响应。'), { code: 'busy' });
          }
        }
        const latestSpeedMode = this.liveSpeedMode();
        if (latestSpeedMode === 'unsupported') {
          throw Object.assign(new Error('机器人服务未开放此操作。'), { code: 'unimplemented' });
        }
        if (latestSpeedMode !== mode) {
          throw Object.assign(new Error('机器人当前状态不允许此操作。'), { code: 'precondition' });
        }
        const s = this.fresh() ? this.state.status : null;
        if (!s) {
          throw Object.assign(new Error('机器人当前状态不允许此操作。'), { code: 'precondition' });
        }
        const profile = this.currentProfile();
        if (mode === 'high' && (s.criticalMotorFault || this.isExternalFatalMotorFault() || s.fsmKind === 'damping'
          || !profile || profile.activeModeId === 'recovery')) {
          throw Object.assign(new Error('机器人当前状态不允许此操作。'), { code: 'precondition' });
        }
        this.auxPending.add(gate);
        dispatched = true;
        this.authorityTouched = true;
        const reply = await this.transport.setSpeedMode(id, mode, speedScale);
        if (!this.valid(epoch) || this.sessionId !== id) throw new Error('控制连接已变化，请重新操作。');
        this.applySpeedLimitSnapshot(reply);
        this.apply(reply);
        this.notify();
        return;
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
        if (
          dispatched
          && (code === 'precondition' || code === 'unimplemented')
          && this.valid(epoch)
          && this.sessionId === id
          && !this.interrupting
        ) {
          // Keep `gate` inside `this.auxPending` while recovery runs so any queued cross-mode
          // operation stays strictly parked behind `waitForAuxReads()` until recovery refreshes
          // live status & profile (preventing premature fail/close and stale-state dispatch).
          const queuedWaiter = this.pendingAction;
          const ownRecovery = queuedWaiter === null && !this.busy;
          if (ownRecovery || queuedWaiter !== null) {
            const recoveryToken = ownRecovery ? {} : queuedWaiter!;
            if (ownRecovery) {
              this.pendingAction = recoveryToken;
              this.busy = true;
              this.resetInput();
              this.publish({ phase: 'operating', leaseActive: false, manualPrepared: false });
            } else {
              this.resetInput();
            }
            // Re-check ownership AFTER synchronous publish() in case a subscriber disconnected or stopped.
            if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== recoveryToken || this.interrupting) {
              if (ownRecovery && this.pendingAction === recoveryToken) {
                this.pendingAction = null;
                if (this.valid(epoch)) {
                  this.busy = false;
                  this.publish({ phase: this.state.leaseActive ? 'armed' : 'ready' });
                }
              }
              throw Object.assign(new Error(failureMessage(error)), { code: failureCodes.has(code) ? code : 'unknown' });
            }
            try {
              const failure = await this.recoverDispatchedBusinessRejection(
                epoch,
                id,
                recoveryToken,
                connection,
                targetKey,
                error,
                () => {
                  if (code === 'unimplemented') {
                    this.currentSpeedMode = 'unsupported';
                    this.currentSpeedLimit = null;
                  }
                },
                { preservePendingAction: !ownRecovery },
              );
              const failCode = failure && typeof failure === 'object' && 'code' in failure
                && typeof (failure as { code: unknown }).code === 'string' && failureCodes.has((failure as { code: string }).code)
                ? (failure as { code: string }).code
                : 'unknown';
              throw Object.assign(new Error(failureMessage(failure)), { code: failCode });
            } finally {
              if (ownRecovery && this.pendingAction === recoveryToken) {
                this.pendingAction = null;
                if (this.valid(epoch)) {
                  this.busy = false;
                  this.publish({ phase: this.state.leaseActive ? 'armed' : 'ready' });
                }
              }
            }
          }
        }
        releaseAuxGate();
        if (
          !this.valid(epoch)
          || this.sessionId !== id
          || this.interrupting
          || code === 'busy'
          || (!dispatched && (code === 'precondition' || code === 'unimplemented'))
        ) {
          throw Object.assign(new Error(failureMessage(error)), { code: failureCodes.has(code) ? code : 'unknown' });
        }
        await this.fail(epoch, error);
        throw Object.assign(new Error(failureMessage(error)), { code: failureCodes.has(code) ? code : 'unknown' });
      } finally {
        releaseAuxGate();
      }
    }
    const request = {};
    let heldOwnLease = this.state.leaseActive;
    const connection = this.verifiedConnection;
    const targetKey = this.currentTargetKey;
    this.pendingAction = request;
    this.busy = true;
    this.resetInput();
    this.publish({ phase: 'operating', manualPrepared: false });
    let leaseReleased = !heldOwnLease;
    let dispatched = false;
    try {
      while (this.readDone || this.inputDone || this.auxPending.size > 0) {
        if (this.readDone) await this.readDone;
        if (this.inputDone) await this.inputDone;
        if (this.auxPending.size > 0) await this.waitForAuxReads();
      }
      if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request) throw new Error('控制连接已变化，请重新操作。');
      heldOwnLease = this.state.leaseActive;
      leaseReleased = !heldOwnLease;
      if (this.liveSpeedMode() === 'unsupported') {
        throw Object.assign(new Error('机器人服务未开放此操作。'), { code: 'unimplemented' });
      }
      const s = this.fresh() ? this.state.status : null;
      if (!s) {
        throw Object.assign(new Error('机器人当前状态不允许此操作。'), { code: 'precondition' });
      }
      if (!this.state.leaseActive && !s.grpcLeaseActive) {
        leaseReleased = true;
      }
      const profile = this.currentProfile(heldOwnLease);
      if (mode === 'high' && (s.criticalMotorFault || this.isExternalFatalMotorFault() || s.fsmKind === 'damping'
        || !profile || profile.activeModeId === 'recovery')) {
        throw Object.assign(new Error('机器人当前状态不允许此操作。'), { code: 'precondition' });
      }
      if (heldOwnLease && !leaseReleased) {
        // Cross-mode or unknown-mode switch while holding a local lease must positively verify
        // lease release BEFORE dispatching SetSpeedMode (even when speedScale is provided).
        this.publish({ phase: 'operating', leaseActive: false, manualPrepared: false });
        if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request) {
          throw new Error('控制连接已变化，请重新操作。');
        }
        const preRelease = await this.releaseHeldLeaseOrFail(epoch, id, request, connection, targetKey);
        if (preRelease.outcome === 'stop_unconfirmed') {
          throw Object.assign(new Error(STOP_UNCONFIRMED_MESSAGE), { code: 'stop_unconfirmed' });
        }
        if (preRelease.outcome === 'preempted') {
          throw new Error('控制连接已变化，请重新操作。');
        }
        leaseReleased = true;
        // Re-verify session ownership BEFORE syncing release reply so a preempted release can never
        // overwrite newer state, then apply the full verified release reply (status + profile + lease)
        // before evaluating cross-mode high-speed preconditions.
        if (!this.applyVerifiedLeaseRelease(epoch, id, request, preRelease.reply, false)) {
          throw new Error('控制连接已变化，请重新操作。');
        }
        if (mode === 'high' && !this.currentProfile()) {
          // After >= 5s of continuous driving (when GetProfile is skipped while armed),
          // ReleaseControl returns status without profile; force a fresh profile readback before high-speed dispatch.
          const refreshed = await this.transport.read(id, { refreshProfile: true });
          if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request || this.interrupting) {
            throw new Error('控制连接已变化，请重新操作。');
          }
          const normalizedRefreshed: BrainstemControlReply = refreshed.profile && !refreshed.profileUnavailable
            ? refreshed
            : { ...refreshed, profile: undefined, profileUnavailable: true };
          if (!this.applyVerifiedLeaseRelease(epoch, id, request, normalizedRefreshed, false)) {
            throw new Error('控制连接已变化，请重新操作。');
          }
        }
        const sAfterRelease = this.fresh() ? this.state.status : null;
        if (!sAfterRelease) {
          throw Object.assign(new Error('机器人当前状态不允许此操作。'), { code: 'precondition' });
        }
        const profileAfterRelease = this.currentProfile();
        if (
          mode === 'high'
          && (sAfterRelease.criticalMotorFault || this.isExternalFatalMotorFault() || sAfterRelease.fsmKind === 'damping'
            || sAfterRelease.owner === 'yunzhuo' || sAfterRelease.grpcLeaseActive
            || !profileAfterRelease || profileAfterRelease.activeModeId === 'recovery')
        ) {
          throw Object.assign(new Error('机器人当前状态不允许此操作。'), { code: 'precondition' });
        }
      }
      dispatched = true;
      this.authorityTouched = true;
      const reply = speedScale !== undefined
        ? await this.transport.setSpeedMode(id, mode, speedScale)
        : await this.transport.setSpeedMode(id, mode);
      if (!this.valid(epoch) || this.pendingAction !== request) throw new Error('控制连接已变化，请重新操作。');
      this.applySpeedLimitSnapshot(reply);
      this.pendingAction = null;
      this.busy = false;
      this.apply(reply);
      this.notify();
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
      if (dispatched) {
        let failure: unknown = error;
        const recoverable = code === 'precondition' || code === 'unimplemented';
        if (recoverable && this.valid(epoch) && this.sessionId === id && this.pendingAction === request) {
          failure = await this.recoverDispatchedBusinessRejection(
            epoch,
            id,
            request,
            connection,
            targetKey,
            error,
            () => {
              if (code === 'unimplemented') {
                this.currentSpeedMode = 'unsupported';
                this.currentSpeedLimit = null;
              }
            },
            { skipInterrupt: leaseReleased },
          );
        } else {
          await this.fail(epoch, error);
        }
        const failCode = failure && typeof failure === 'object' && 'code' in failure
          && typeof (failure as { code: unknown }).code === 'string' && failureCodes.has((failure as { code: string }).code)
          ? (failure as { code: string }).code
          : 'unknown';
        throw Object.assign(new Error(failureMessage(failure)), { code: failCode });
      }
      if (heldOwnLease && !leaseReleased && this.valid(epoch) && this.sessionId === id && this.pendingAction === request) {
        const releaseOutcome = await this.releaseHeldLeaseOrFail(epoch, id, request, connection, targetKey);
        if (releaseOutcome.outcome === 'stop_unconfirmed') {
          throw Object.assign(new Error(STOP_UNCONFIRMED_MESSAGE), { code: 'stop_unconfirmed' });
        }
        if (releaseOutcome.outcome === 'preempted') {
          throw Object.assign(new Error(failureMessage(error)), { code: failureCodes.has(code) ? code : 'unknown' });
        }
        if (releaseOutcome.outcome === 'released') {
          leaseReleased = true;
          this.applyVerifiedLeaseRelease(epoch, id, request, releaseOutcome.reply, true);
        }
      }
      if ((code === 'precondition' || code === 'unimplemented') && this.valid(epoch) && this.sessionId === id && this.pendingAction === request) {
        if (code === 'unimplemented') {
          this.currentSpeedMode = 'unsupported';
          this.currentSpeedLimit = null;
        }
        this.pendingAction = null;
        this.busy = false;
        this.publish({
          phase: this.state.leaseActive ? 'armed' : 'ready',
          ...(leaseReleased ? { leaseActive: false, leaseOwnerMatched: false, manualPrepared: false } : {}),
          error: failureMessage(error),
          failureCode: null,
        });
        throw Object.assign(new Error(failureMessage(error)), { code });
      }
      await this.fail(epoch, error);
      throw Object.assign(new Error(failureMessage(error)), { code: failureCodes.has(code) ? code : 'unknown' });
    } finally {
      if (this.pendingAction === request) {
        this.pendingAction = null;
        if (this.valid(epoch)) { this.busy = false; this.publish({ phase: this.state.leaseActive ? 'armed' : 'ready' }); }
      }
    }
  }
  async setSpeedLimitScale(scale: number): Promise<void> {
    const mode: 'normal' | 'high' = this.currentSpeedMode === 'high' ? 'high' : 'normal';
    const clamped = Math.min(1, Math.max(0.1, scale));
    await this.setSpeedMode(mode, clamped);
  }
  async refreshBodyHeight(options?: { retryOnBusy?: boolean }): Promise<void> {
    if (this.bodyHeightReading) return this.bodyHeightReading;
    if (!this.sessionId || !this.transport.getBodyHeightStatus || this.retired || this.bodyHeightUnsupported) return;
    const epoch = this.epoch;
    const id = this.sessionId;
    const retryDelays = options?.retryOnBusy ? [120, 250] : [];
    const task = (async () => {
      let attempt = 0;
      while (true) {
        if (this.readDone) await this.readDone;
        if (!this.valid(epoch) || this.sessionId !== id || this.bodyHeightUnsupported) return;
        if (this.busy || this.reading || this.inputBusy || this.moving || this.pendingAction !== null
          || this.auxPending.size > 0 || this.acquirePending !== null || this.state.leaseActive) {
          if (attempt >= retryDelays.length) return;
          await this.sleep(retryDelays[attempt++]);
          continue;
        }
        try {
          await this.trackAux(
            this.transport.getBodyHeightStatus!(id).then(
              next => {
                if (!this.valid(epoch) || this.sessionId !== id) return;
                const changed = !this.sameBodyHeightStatus(this.bodyHeightStatus, next);
                this.bodyHeightStatus = next;
                if (changed) this.notify();
              },
              error => {
                if (!this.valid(epoch) || this.sessionId !== id) return;
                const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
                if (code === 'unimplemented') {
                  const changed = !this.bodyHeightUnsupported || this.bodyHeightStatus !== null;
                  this.bodyHeightUnsupported = true;
                  this.bodyHeightStatus = null;
                  if (changed) this.notify();
                }
                throw error;
              },
            ),
          );
          return;
        } catch (error) {
          if (!this.valid(epoch) || this.sessionId !== id) return;
          const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
          if (code === 'busy') {
            if (attempt < retryDelays.length) {
              await this.sleep(retryDelays[attempt++]);
              continue;
            }
            return;
          }
          return;
        }
      }
    })();
    this.bodyHeightReading = task;
    try { await task; } finally { if (this.bodyHeightReading === task) this.bodyHeightReading = null; }
  }
  async setBodyHeightMode(enabled: boolean, preferredStance?: ControlStanceId): Promise<void> {
    const epoch = this.epoch;
    const id = this.sessionId;
    if (!id || !this.valid(epoch) || this.sessionId !== id) {
      throw Object.assign(new Error('控制连接已变化，请重新操作。'), { code: 'cancelled' });
    }
    const profile = this.currentProfile();
    if (!profile) {
      throw Object.assign(new Error('机器人当前状态不允许此操作。'), { code: 'precondition' });
    }
    const cap = this.bodyHeightCapability(profile, preferredStance);
    if (enabled) {
      if (!cap || !cap.available || cap.availability !== 'available') {
        throw Object.assign(new Error('机器人当前状态不允许此操作。'), { code: 'precondition' });
      }
      if (profile.activeModeId !== cap.id) {
        await this.action('switch-profile', cap.id);
      }
    } else if (!cap || profile.activeModeId === cap.id) {
      const activeStance = this.modeStance(profile.activeModeId ?? cap?.id);
      const locomotion = profileOptions(profile);
      const sameStance = locomotion.filter(option => (option.stance ?? this.modeStance(option.id)) === activeStance);
      const target =
        sameStance.find(option => (option.terrainModeId ?? option.id) === 'flat')?.id
        ?? sameStance[0]?.id
        ?? locomotion.find(option => option.id === 'flat')?.id
        ?? locomotion[0]?.id;
      if (!target) {
        throw Object.assign(new Error('机器人当前状态不允许此操作。'), { code: 'precondition' });
      }
      await this.action('switch-profile', target);
    }
    if (this.valid(epoch) && this.sessionId === id) {
      await this.refreshBodyHeight({ retryOnBusy: true });
    }
  }
  async setBodyHeight(heightM: number): Promise<void> {
    if (typeof heightM !== 'number' || !Number.isFinite(heightM)) {
      throw Object.assign(new Error('目标高度无效。'), { code: 'config' });
    }
    const epoch = this.epoch;
    const id = this.sessionId;
    if (!id || !this.valid(epoch) || this.sessionId !== id) {
      throw Object.assign(new Error('控制连接已变化，请重新操作。'), { code: 'cancelled' });
    }
    if (typeof this.transport.setBodyHeight !== 'function' || this.bodyHeightUnsupported) {
      throw Object.assign(new Error('机器人服务未开放此操作。'), { code: 'unimplemented' });
    }
    if (this.busy || this.pendingAction) {
      throw Object.assign(new Error('上一项操作尚未结束，请等待设备响应。'), { code: 'busy' });
    }
    const request = {};
    let heldOwnLease = this.state.leaseActive;
    const connection = this.verifiedConnection;
    const targetKey = this.currentTargetKey;
    this.pendingAction = request;
    this.busy = true;
    this.resetInput();
    this.publish({ phase: 'operating', manualPrepared: false });
    let dispatched = false;
    try {
      while (this.readDone || this.inputDone || this.bodyHeightReading || this.auxPending.size > 0) {
        if (this.readDone) await this.readDone;
        if (this.inputDone) await this.inputDone;
        if (this.bodyHeightReading) await this.bodyHeightReading;
        if (this.auxPending.size > 0) await this.waitForAuxReads();
      }
      if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request) {
        throw Object.assign(new Error('控制连接已变化，请重新操作。'), { code: 'cancelled' });
      }
      heldOwnLease = this.state.leaseActive;
      if (this.bodyHeightUnsupported) {
        throw Object.assign(new Error('机器人服务未开放此操作。'), { code: 'unimplemented' });
      }
      const checkBodyHeightReady = () => {
        const s = this.fresh() ? this.state.status : null;
        const bh = this.bodyHeightState(heldOwnLease);
        const profile = this.currentProfile(heldOwnLease);
        const remoteLease = Boolean(s?.grpcLeaseActive && !heldOwnLease);
        if (!s || !bh.active || s.owner === 'yunzhuo' || s.criticalMotorFault || this.isExternalFatalMotorFault()
          || s.fsmKind === 'transitioning' || s.fsmKind === 'damping' || remoteLease
          || !profile || profile.activeModeId === 'recovery') {
          throw Object.assign(new Error('机器人当前状态不允许此操作。'), { code: 'precondition' });
        }
        return bh;
      };
      checkBodyHeightReady();
      this.publish({ phase: 'operating', leaseActive: false, manualPrepared: false });
      if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request) {
        throw Object.assign(new Error('控制连接已变化，请重新操作。'), { code: 'cancelled' });
      }
      const bh = checkBodyHeightReady();
      const clamped = heightM <= bh.minHeightM
        ? bh.minHeightM
        : heightM >= bh.maxHeightM
          ? bh.maxHeightM
          : Math.min(bh.maxHeightM, Math.max(bh.minHeightM, Math.round(heightM * 1000) / 1000));
      dispatched = true;
      this.authorityTouched = true;
      const reply = await this.transport.setBodyHeight(id, clamped);
      if (!this.valid(epoch) || this.pendingAction !== request) {
        throw Object.assign(new Error('控制连接已变化，请重新操作。'), { code: 'cancelled' });
      }
      this.bodyHeightStatus = reply.bodyHeight;
      this.pendingAction = null;
      this.busy = false;
      this.apply(reply);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
      if (dispatched) {
        let failure: unknown = error;
        const recoverable = code === 'precondition' || code === 'unimplemented' || code === 'config';
        if (recoverable && this.valid(epoch) && this.sessionId === id && this.pendingAction === request) {
          failure = await this.recoverDispatchedBusinessRejection(
            epoch,
            id,
            request,
            connection,
            targetKey,
            error,
            () => {
              if (code === 'unimplemented') {
                this.bodyHeightUnsupported = true;
                this.bodyHeightStatus = null;
              }
            },
          );
        } else {
          await this.fail(epoch, error);
        }
        const failCode = failure && typeof failure === 'object' && 'code' in failure
          && typeof (failure as { code: unknown }).code === 'string' && failureCodes.has((failure as { code: string }).code)
          ? (failure as { code: string }).code
          : 'unknown';
        throw Object.assign(new Error(failureMessage(failure)), { code: failCode });
      }
      if (heldOwnLease && this.valid(epoch) && this.sessionId === id && this.pendingAction === request) {
        const releaseOutcome = await this.releaseHeldLeaseOrFail(epoch, id, request, connection, targetKey);
        if (releaseOutcome.outcome === 'stop_unconfirmed') {
          throw Object.assign(new Error(STOP_UNCONFIRMED_MESSAGE), { code: 'stop_unconfirmed' });
        }
        if (releaseOutcome.outcome === 'preempted') {
          throw Object.assign(new Error(failureMessage(error)), { code: failureCodes.has(code) ? code : 'unknown' });
        }
        if (releaseOutcome.outcome === 'released') {
          this.applyVerifiedLeaseRelease(epoch, id, request, releaseOutcome.reply, true);
        }
      }
      if ((code === 'precondition' || code === 'unimplemented' || code === 'config') && this.valid(epoch) && this.sessionId === id && this.pendingAction === request) {
        if (code === 'unimplemented') {
          this.bodyHeightUnsupported = true;
          this.bodyHeightStatus = null;
        }
        this.pendingAction = null;
        this.busy = false;
        this.publish({ phase: this.state.leaseActive ? 'armed' : 'ready', error: failureMessage(error), failureCode: null });
        throw Object.assign(new Error(failureMessage(error)), { code });
      }
      await this.fail(epoch, error);
      throw Object.assign(new Error(failureMessage(error)), { code: failureCodes.has(code) ? code : 'unknown' });
    } finally {
      if (this.pendingAction === request) {
        this.pendingAction = null;
        if (this.valid(epoch)) { this.busy = false; this.publish({ phase: this.state.leaseActive ? 'armed' : 'ready' }); }
      }
    }
  }
  async recoveryCommand(command: RobotRecoveryCommand): Promise<RobotRecoveryStatus> {
    if (!this.sessionId || !this.transport.recoveryCommand) throw new Error('当前安装包尚未包含摔倒恢复。');
    const id = this.sessionId;
    const epoch = this.epoch;
    if (command === 'cancel') {
      // Invalidate any queued recovery enter/enable/start/exit immediately, fence any already-running
      // status poll so preemption cannot fail/close the session, and track cancel in auxPending so no
      // new 500ms refresh starts until cancel settles.
      this.recoveryGeneration += 1;
      this.readGeneration += 1;
      this.reading = false;
      try {
        const status = await this.trackAux(this.transport.recoveryCommand(id, 'cancel'));
        if (this.sessionId === id) this.applyRecovery(status);
        return status;
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
        if (code === 'stop_unconfirmed') {
          await this.fail(epoch, error);
        }
        throw error;
      }
    }
    const recoveryGen = this.recoveryGeneration;
    let attempt = 0;
    while (true) {
      if (this.isExternalFatalMotorFault() || this.state.status?.criticalMotorFault) {
        throw Object.assign(new Error('存在严重电机故障，禁止恢复操作。'), { code: 'precondition' });
      }
      while (this.readDone || this.inputDone || this.auxPending.size > 0) {
        if (this.readDone) await this.readDone;
        if (this.inputDone) await this.inputDone;
        if (this.auxPending.size > 0) await this.waitForAuxReads();
      }
      if (this.recoveryGeneration !== recoveryGen) throw new Error('已取消摔倒恢复');
      if (!this.valid(epoch) || this.sessionId !== id) throw new Error('控制连接已变化，请重新操作。');
      if (this.isExternalFatalMotorFault() || this.state.status?.criticalMotorFault) {
        throw Object.assign(new Error('存在严重电机故障，禁止恢复操作。'), { code: 'precondition' });
      }
      try {
        const status = await this.trackAux(this.transport.recoveryCommand(id, command));
        if (this.recoveryGeneration !== recoveryGen) throw new Error('已取消摔倒恢复');
        if (this.sessionId === id) this.applyRecovery(status);
        return status;
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
        if (code === 'busy' && attempt < 2 && this.recoveryGeneration === recoveryGen && this.valid(epoch) && this.sessionId === id) {
          attempt++;
          await this.sleep(120 * attempt);
          if (this.recoveryGeneration !== recoveryGen) throw new Error('已取消摔倒恢复');
          continue;
        }
        throw error;
      }
    }
  }
  private publish(patch: Partial<BrainstemControlState>) {
    this.state = { ...this.state, ...patch };
    this.lastNotifiedAt = this.now();
    this.lastNotifiedLatencyMs = this.measuredLatencyMs;
    this.lastNotifiedSpeed = { ...this.commandSpeed };
    this.listeners.forEach(listener => listener());
  }
  private valid(epoch: number) { return !this.retired && this.allowed() && epoch === this.epoch; }
  private fresh() {
    if (!this.state.connected || this.state.observedAt === null) return false;
    const age = this.now() - this.state.observedAt;
    return Number.isFinite(age) && age >= 0 && age < FRESH_MS;
  }
  private releaseImu() {
    this.stopImu?.();
    this.stopImu = null;
    this.imu = null;
    this.imuObservedAt = 0;
  }
  private releaseHistory() {
    this.stopHistory?.();
    this.stopHistory = null;
    this.historySpeed = null;
    this.historyObservedAt = 0;
    this.lastNotifiedHistorySpeed = null;
  }
  private isDeviceSpeedMoving(): boolean {
    if (!this.historySpeed) return false;
    const age = this.now() - this.historyObservedAt;
    if (age < 0 || age >= 1000) return false;
    return Math.abs(this.historySpeed.linearMps) > 0.05
      || Math.abs(this.historySpeed.lateralMps) > 0.05
      || Math.abs(this.historySpeed.yawRps) > 0.05;
  }
  private armHistory(sessionId: string) {
    this.releaseHistory();
    const listen = this.transport.listenHistory;
    if (!listen) return;
    try {
      this.stopHistory = listen(sessionId, raw => {
        if (this.retired || this.sessionId !== sessionId) return;
        const sample = projectBrainstemHistorySpeed(raw);
        if (!sample) return;
        this.historySpeed = sample;
        this.historyObservedAt = this.now();
        const prev = this.lastNotifiedHistorySpeed;
        const nextMag = Math.hypot(sample.linearMps, sample.lateralMps);
        const prevMag = prev ? Math.hypot(prev.linearMps, prev.lateralMps) : null;
        const zeroCross = prev !== null && ((prevMag === 0) !== (nextMag === 0));
        const prevAboveGate = prev !== null && (
          Math.abs(prev.linearMps) > 0.05 || Math.abs(prev.lateralMps) > 0.05 || Math.abs(prev.yawRps) > 0.05
        );
        const nextAboveGate = Math.abs(sample.linearMps) > 0.05
          || Math.abs(sample.lateralMps) > 0.05
          || Math.abs(sample.yawRps) > 0.05;
        const thresholdCross = prev !== null && prevAboveGate !== nextAboveGate;
        const changed = !prev
          || zeroCross
          || thresholdCross
          || Math.abs(sample.linearMps - prev.linearMps) >= 0.02
          || Math.abs(sample.lateralMps - prev.lateralMps) >= 0.02
          || Math.abs(sample.yawRps - prev.yawRps) >= 0.05;
        if (changed) {
          this.lastNotifiedHistorySpeed = { linearMps: sample.linearMps, lateralMps: sample.lateralMps, yawRps: sample.yawRps };
          this.listeners.forEach(listener => listener());
        }
      });
    } catch { this.stopHistory = null; }
  }
  private armImu(sessionId: string) {
    this.releaseImu();
    const listen = this.transport.listenImu;
    if (!listen) return;
    try {
      this.stopImu = listen(sessionId, raw => {
        if (this.retired || this.sessionId !== sessionId) return;
        const sample = projectBrainstemImu(raw);
        if (!sample) return;
        this.imu = sample;
        this.imuObservedAt = this.now();
        if (this.imuNotifyEnabled) this.listeners.forEach(listener => listener());
      });
    } catch { this.stopImu = null; }
  }
  private resetInput(clearClock = true) {
    this.idleTouchLease = false;
    this.idleLeaseSinceAt = 0;
    this.commandSpeed = { linearMps: 0, lateralMps: 0, yawRps: 0 };
    this.pendingInput = null;
    this.lastInputSentAt = null;
    this.driveVector = neutral(); this.turnVector = neutral(); this.driveAt = 0; this.turnAt = 0;
    this.inputAt = 0; this.moving = false;
    if (clearClock) {
      if (this.watchdog) clearInterval(this.watchdog);
      this.watchdog = null;
    }
  }
  private currentProfile(ownedLease?: boolean) {
    // Active motion lease holds the locomotion profile invariant while GetProfile skips during driving.
    if (this.state.profile && (ownedLease ?? this.state.leaseActive) && this.fresh()) return this.state.profile;
    const age = this.state.profileObservedAt === null ? Infinity : this.now() - this.state.profileObservedAt;
    return Number.isFinite(age) && age >= 0 && age < PROFILE_FRESH_MS ? this.state.profile : null;
  }
  private recordStopFailure(connection: number, targetKey: string | null = this.currentTargetKey, stopSeq?: number) {
    const lastConfirmed = targetKey ? (this.targetLastConfirmedStopSeq.get(targetKey) ?? 0) : 0;
    if (stopSeq !== undefined && stopSeq <= lastConfirmed) return;
    const eventSeq = this.markUnconfirmedStopTarget(targetKey, stopSeq);
    if (this.retired || connection !== this.verifiedConnection) return;
    this.latchCurrentStopUnconfirmed(connection, targetKey, eventSeq);
    this.publish({ error: STOP_UNCONFIRMED_MESSAGE, failureCode: 'stop_unconfirmed', ...(this.state.phase === 'connecting' ? {} : { phase: 'error' as const }) });
  }
  private applyVerifiedLeaseRelease(
    epoch: number,
    id: string,
    request: object,
    reply: BrainstemControlReply,
    publishReady: boolean,
  ): boolean {
    if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request) {
      return false;
    }
    this.apply(reply);
    if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request) {
      return false;
    }
    if (publishReady) {
      this.publish({ leaseActive: false, leaseOwnerMatched: false, manualPrepared: false, phase: 'ready' });
    }
    return true;
  }
  private isValidStatusEnums(status: BrainstemGrpcStatus | null | undefined): status is BrainstemGrpcStatus {
    if (!status || typeof status !== 'object') return false;
    if (typeof status.fsmKind !== 'string' || !VALID_ALL_FSM_KINDS.has(status.fsmKind)) return false;
    if (typeof status.transition !== 'string' || !VALID_TRANSITIONS.has(status.transition)) return false;
    if (typeof status.owner !== 'string' || !VALID_ALL_OWNERS.has(status.owner)) return false;
    if (
      typeof status.motorOutputEnabled !== 'boolean'
      || typeof status.criticalMotorFault !== 'boolean'
      || typeof status.grpcLeaseActive !== 'boolean'
      || typeof status.readyForWalk !== 'boolean'
    ) {
      return false;
    }
    return true;
  }
  private async recoverDispatchedBusinessRejection(
    epoch: number,
    id: string,
    request: object,
    connection: number,
    targetKey: string | null,
    originalError: unknown,
    onRecovered?: () => void,
    options?: { skipInterrupt?: boolean; preservePendingAction?: boolean },
  ): Promise<unknown> {
    const ownsRequest = () => (
      this.valid(epoch)
      && this.sessionId === id
      && this.pendingAction === request
      && !this.interrupting
    );
    // Re-check ownership BEFORE any transport RPC so a synchronous subscriber disconnect/stop
    // during publish({ phase: 'operating' }) never triggers a duplicate interrupt or false latch.
    if (!ownsRequest()) return originalError;
    const startRecoveryInterruptSeq = this.interruptOpSeq;
    const cleanupStopSeq = ++this.stopEventSeq;
    let releaseConfirmed = Boolean(options?.skipInterrupt);
    let readbackVerified = false;
    try {
      // A business rejection on a dispatched RPC keeps the channel only after native authority
      // is positively retired AND latest robot status + fresh profile is re-read and synchronized.
      if (!options?.skipInterrupt) {
        const stopped = await this.transport.interrupt(id);
        if (!ownsRequest()) return originalError;
        if (stopped != null && !this.isLeaseReleasedReply(stopped)) {
          throw { code: 'stop_unconfirmed' };
        }
        if (this.isLeaseReleasedReply(stopped)) releaseConfirmed = true;
      }
      if (!ownsRequest()) return originalError;
      const reply = await this.transport.read(id, { refreshProfile: true });
      if (!ownsRequest()) return originalError;
      if (!this.isLeaseReleasedReply(reply)) {
        throw { code: 'stop_unconfirmed' };
      }
      releaseConfirmed = true;
      readbackVerified = true;
      // Never retain a stale pre-rejection cached profile if the forced readback omitted profile:
      // lease release is already confirmed, while profile-gated actions stay closed until resynced.
      const normalizedReply: BrainstemControlReply = reply.profile && !reply.profileUnavailable
        ? reply
        : { ...reply, profile: undefined, profileUnavailable: true };
      this.apply(normalizedReply);
      if (ownsRequest()) {
        onRecovered?.();
        this.authorityTouched = false;
        if (!options?.preservePendingAction) {
          this.pendingAction = null;
          this.busy = false;
          this.publish({
            phase: 'ready',
            leaseActive: false,
            leaseOwnerMatched: false,
            manualPrepared: false,
            sequence: 0,
            failureCode: null,
            error: failureMessage(originalError),
          });
        }
      }
      return originalError;
    } catch (recoveryError) {
      const preemptedOnSameConnection = !ownsRequest()
        && this.verifiedConnection === connection
        && (this.pendingForceStopConnection === connection || this.interruptOpSeq > startRecoveryInterruptSeq);
      const recoveryComplete = releaseConfirmed && readbackVerified;
      const escalated = !recoveryComplete ? { code: 'stop_unconfirmed' } : recoveryError;
      if (!recoveryComplete && !preemptedOnSameConnection && this.valid(epoch)) {
        this.recordStopFailure(connection, targetKey, cleanupStopSeq);
      }
      await this.fail(epoch, escalated);
      return escalated;
    }
  }
  private isLeaseReleasedReply(reply: BrainstemControlReply | null | undefined): reply is BrainstemControlReply {
    if (!reply || !this.isValidStatusEnums(reply.status)) return false;
    if (reply.leaseActive !== false || (reply.leaseOwnerMatched !== undefined && reply.leaseOwnerMatched !== false)) return false;
    if (reply.status.grpcLeaseActive !== false) return false;
    if (!VALID_NON_GRPC_OWNERS.has(reply.status.owner)) return false;
    return true;
  }
  private isForceStopReplyConfirmed(
    reply: BrainstemControlReply | null | undefined,
    hadConfirmedLocalLease: boolean,
  ): boolean {
    if (!this.isLeaseReleasedReply(reply)) return false;
    const status = reply.status;
    if (!VALID_STOP_SAFE_FSM_KINDS.has(status.fsmKind)) return false;
    if (!VALID_NON_GRPC_OWNERS.has(status.owner)) return false;
    if (!status.motorOutputEnabled || status.fsmKind === 'damping' || status.fsmKind === 'grounded') {
      return true;
    }
    if (hadConfirmedLocalLease) {
      // Releasing our own gRPC lease confirms stop ONLY when no external controller owns
      // active motion and the robot is stationary (never while yunzhuo/remote is walking).
      return !status.grpcLeaseActive && status.owner === 'none' && status.fsmKind === 'standing';
    }
    return false;
  }
  private isStopProofReply(reply: BrainstemControlReply | null | undefined): boolean {
    if (!this.isLeaseReleasedReply(reply)) return false;
    const s = reply.status;
    if (!VALID_STOP_SAFE_FSM_KINDS.has(s.fsmKind)) return false;
    return !s.motorOutputEnabled || s.fsmKind === 'damping' || s.fsmKind === 'grounded';
  }
  private async interruptAndVerifyCleanup(
    id: string,
    connection: number,
    targetKey: string | null,
    cleanupStopSeq: number,
  ): Promise<void> {
    try {
      const stopped = await this.transport.interrupt(id);
      let released = this.isLeaseReleasedReply(stopped);
      if (!released && stopped == null) {
        const verified = await this.transport.read(id).catch(() => null);
        released = this.isLeaseReleasedReply(verified);
      }
      if (!released) {
        this.recordStopFailure(connection, targetKey, cleanupStopSeq);
      }
    } catch {
      this.recordStopFailure(connection, targetKey, cleanupStopSeq);
    }
  }
  private async releaseHeldLeaseOrFail(
    epoch: number,
    id: string,
    request: object,
    connection: number,
    targetKey: string | null,
  ): Promise<
    | { outcome: 'released'; reply: BrainstemControlReply }
    | { outcome: 'preempted' }
    | { outcome: 'stop_unconfirmed' }
  > {
    const startInterruptOpSeq = this.interruptOpSeq;
    const cleanupStopSeq = ++this.stopEventSeq;
    const wasPreemptedBySameConnectionStop = (): boolean => (
      this.verifiedConnection === connection
      && (this.pendingForceStopConnection === connection || this.interruptOpSeq > startInterruptOpSeq)
    );
    try {
      const stopped = await this.transport.interrupt(id);
      let releaseReply: BrainstemControlReply | null | undefined = stopped;
      let releaseVerified = this.isLeaseReleasedReply(stopped);
      if (!releaseVerified && stopped == null) {
        if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request) {
          return { outcome: 'preempted' };
        }
        const verified = await this.transport.read(id);
        releaseReply = verified;
        releaseVerified = this.isLeaseReleasedReply(verified);
      }
      if (!releaseVerified || !releaseReply) {
        const stillOwns = this.valid(epoch) && this.sessionId === id && this.pendingAction === request;
        if (!stillOwns && wasPreemptedBySameConnectionStop()) {
          return { outcome: 'preempted' };
        }
        this.recordStopFailure(connection, targetKey, cleanupStopSeq);
        if (stillOwns) {
          await this.fail(epoch, { code: 'stop_unconfirmed' });
        }
        return { outcome: 'stop_unconfirmed' };
      }
      if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request) {
        return { outcome: 'preempted' };
      }
      this.authorityTouched = false;
      return { outcome: 'released', reply: releaseReply };
    } catch {
      const stillOwns = this.valid(epoch) && this.sessionId === id && this.pendingAction === request;
      if (!stillOwns && wasPreemptedBySameConnectionStop()) {
        return { outcome: 'preempted' };
      }
      this.recordStopFailure(connection, targetKey, cleanupStopSeq);
      if (stillOwns) {
        await this.fail(epoch, { code: 'stop_unconfirmed' });
      }
      return { outcome: 'stop_unconfirmed' };
    }
  }
  private sameStatus(a: BrainstemGrpcStatus | null, b: BrainstemGrpcStatus | null): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.fsmKind === b.fsmKind
      && a.transition === b.transition
      && a.owner === b.owner
      && a.motorOutputEnabled === b.motorOutputEnabled
      && a.criticalMotorFault === b.criticalMotorFault
      && a.grpcLeaseActive === b.grpcLeaseActive
      && a.readyForWalk === b.readyForWalk;
  }
  private sameProfile(a: BrainstemGrpcProfile | null, b: BrainstemGrpcProfile | null): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    if (a.current !== b.current || a.currentDescription !== b.currentDescription || a.activeModeId !== b.activeModeId) return false;
    if (a.available.length !== b.available.length || a.descriptions.length !== b.descriptions.length) return false;
    for (let i = 0; i < a.available.length; i++) {
      if (a.available[i] !== b.available[i] || a.descriptions[i] !== b.descriptions[i]) return false;
    }
    const capsA = a.modeCapabilities ?? [];
    const capsB = b.modeCapabilities ?? [];
    if (capsA.length !== capsB.length) return false;
    for (let i = 0; i < capsA.length; i++) {
      const ca = capsA[i], cb = capsB[i];
      if (ca.id !== cb.id || ca.kind !== cb.kind || ca.available !== cb.available
        || ca.availability !== cb.availability || ca.profileId !== cb.profileId
        || ca.unavailableReason !== cb.unavailableReason
        || ca.bodyHeight?.defaultHeightM !== cb.bodyHeight?.defaultHeightM
        || ca.bodyHeight?.minHeightM !== cb.bodyHeight?.minHeightM
        || ca.bodyHeight?.maxHeightM !== cb.bodyHeight?.maxHeightM
        || ca.bodyHeight?.rateMps !== cb.bodyHeight?.rateMps) return false;
    }
    return true;
  }
  private apply(reply: BrainstemControlReply) {
    if (reply.transport !== undefined && reply.transport !== this.state.transport) throw new Error('Control transport changed');
    if (this.state.transport === 'grpc-lan' && (reply.principalVerified || typeof reply.leaseOwnerMatched !== 'boolean')) throw new Error('Invalid LAN authority');
    if (this.state.transport !== 'grpc-lan' && reply.leaseActive && !reply.principalVerified) throw new Error('Invalid TLS authority');
    if (reply.leaseActive || reply.leaseOwnerMatched) this.authorityTouched = true;
    if (this.currentTargetKey && this.isStopProofReply(reply)) {
      this.clearUnconfirmedStopTarget(this.currentTargetKey, ++this.stopEventSeq);
    }
    const loseIntent = !reply.leaseActive && this.state.leaseActive || reply.status.owner === 'yunzhuo'
      || !reply.status.motorOutputEnabled || reply.status.criticalMotorFault
      || !['standing', 'walking'].includes(reply.status.fsmKind);
    // A live lease keeps its safety clock; unsafe status cannot retain a target.
    if (!reply.leaseActive || loseIntent) this.resetInput(!reply.leaseActive);
    const prev = this.state;
    const prevHeightCap = prev.profile ? this.bodyHeightCapability(prev.profile) : null;
    const prevHeightActive = Boolean(prevHeightCap && prev.profile?.activeModeId === prevHeightCap.id);
    const now = this.now();
    const nextProfile = reply.profileUnavailable ? null : reply.profile ?? this.currentProfile();
    const nextHeightCap = nextProfile ? this.bodyHeightCapability(nextProfile) : null;
    const nextHeightActive = Boolean(nextHeightCap && nextProfile?.activeModeId === nextHeightCap.id);
    if (prevHeightActive && !nextHeightActive && this.bodyHeightStatus?.supported) {
      this.bodyHeightStatus = Object.freeze({
        ...this.bodyHeightStatus,
        supported: false,
        currentHeightM: 0,
        targetHeightM: 0,
      });
    }
    const nextState: BrainstemControlState = {
      ...prev,
      connected: true,
      status: reply.status,
      leaseActive: reply.leaseActive,
      principalVerified: reply.principalVerified,
      sequence: reply.sequence ?? prev.sequence,
      leaseOwnerMatched: reply.leaseOwnerMatched ?? (reply.leaseActive && reply.principalVerified),
      profile: nextProfile,
      profileObservedAt: reply.profileUnavailable ? null : reply.profile ? now : prev.profileObservedAt,
      observedAt: now,
      error: null,
      failureCode: null,
      manualPrepared: loseIntent ? false : prev.manualPrepared,
      phase: this.pendingAction ? 'operating' : reply.leaseActive ? 'armed' : 'ready',
    };
    this.state = nextState;

    const coreChanged = prev.connected !== nextState.connected
      || prev.phase !== nextState.phase
      || prev.leaseActive !== nextState.leaseActive
      || prev.manualPrepared !== nextState.manualPrepared
      || prev.principalVerified !== nextState.principalVerified
      || prev.leaseOwnerMatched !== nextState.leaseOwnerMatched
      || prev.error !== nextState.error
      || prev.failureCode !== nextState.failureCode
      || (prev.sequence === 0) !== (nextState.sequence === 0);
    const statusChanged = !this.sameStatus(prev.status, nextState.status);
    const profileChanged = !this.sameProfile(prev.profile, nextState.profile);
    const elapsedSinceNotify = Number.isFinite(now) && Number.isFinite(this.lastNotifiedAt) ? now - this.lastNotifiedAt : Infinity;
    const speedChanged = this.commandSpeed.linearMps !== this.lastNotifiedSpeed.linearMps
      || this.commandSpeed.lateralMps !== this.lastNotifiedSpeed.lateralMps
      || this.commandSpeed.yawRps !== this.lastNotifiedSpeed.yawRps;
    const latencyChanged = this.measuredLatencyMs !== this.lastNotifiedLatencyMs
      && (this.lastNotifiedLatencyMs === null
        || this.measuredLatencyMs === null
        || (Math.abs(this.measuredLatencyMs - this.lastNotifiedLatencyMs) >= 3 && elapsedSinceNotify >= 500));
    const shouldNotify = coreChanged
      || statusChanged
      || profileChanged
      || (speedChanged && (!nextState.leaseActive || elapsedSinceNotify >= 100))
      || latencyChanged;
    if (shouldNotify) {
      this.lastNotifiedAt = now;
      this.lastNotifiedLatencyMs = this.measuredLatencyMs;
      this.lastNotifiedSpeed = { ...this.commandSpeed };
      this.listeners.forEach(listener => listener());
    }
    if (!prevHeightActive && nextHeightActive && this.sessionId && this.transport.getBodyHeightStatus
      && !this.bodyHeightUnsupported && !this.bodyHeightReading) {
      const targetSessionId = this.sessionId;
      queueMicrotask(() => {
        if (!this.retired && this.sessionId === targetSessionId && !this.busy && !this.pendingAction && !this.state.leaseActive) {
          void this.refreshBodyHeight({ retryOnBusy: true });
        }
      });
    }
    const activePolicySwitched = Boolean(
      prev.profile && nextState.profile
      && (prev.profile.activeModeId !== nextState.profile.activeModeId || prev.profile.current !== nextState.profile.current),
    );
    if (activePolicySwitched && this.sessionId && this.transport.getSpeedMode && this.currentSpeedMode !== 'unsupported') {
      const targetSessionId = this.sessionId;
      queueMicrotask(() => {
        if (!this.retired && this.sessionId === targetSessionId && !this.state.leaseActive) {
          void this.refreshSpeedMode({ retryOnBusy: true });
        }
      });
    }
  }
  private finishSettling() {
    const prevReconnectable = this.canReconnectAfterFailure;
    this.settling = Math.max(0, this.settling - 1);
    if (!this.retired && this.settling === 0 && this.canReconnectAfterFailure !== prevReconnectable) {
      this.notify();
    }
  }
  private async fail(epoch: number, error: unknown) {
    if (!this.valid(epoch)) return;
    const authorityTouched = this.authorityTouched;
    const rawCode = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      && failureCodes.has(error.code) ? error.code : 'unknown';
    const code = !authorityTouched && (rawCode === 'background' || rawCode === 'cancelled') ? 'unavailable' : rawCode;
    try {
      const age = Math.round(this.now() - this.inputAt);
      console.info(`DOSO_CONTROL_FAILURE code=${code} phase=${this.state.phase} seq=${this.state.sequence} inputAgeMs=${Number.isSafeInteger(age) && age >= 0 ? age : 'unknown'}`);
    } catch { /* Diagnostics cannot prevent authority cleanup. */ }
    const targetKey = this.currentTargetKey;
    const cleanupStopSeq = ++this.stopEventSeq;
    if (error && typeof error === 'object' && 'code' in error && error.code === 'stop_unconfirmed') {
      this.latchCurrentStopUnconfirmed(this.verifiedConnection, targetKey, cleanupStopSeq);
      this.markUnconfirmedStopTarget(targetKey, cleanupStopSeq);
    }
    const id = this.sessionId;
    const connection = this.verifiedConnection;
    this.stopRecoveryHeartbeat();
    this.measuredLatencyMs = null;
    this.currentSpeedMode = null;
    this.currentSpeedLimit = null;
    this.speedModeReading = null;
    this.bodyHeightStatus = null;
    this.bodyHeightUnsupported = false;
    this.bodyHeightReading = null;
    this.auxPending = new Set();
    this.acquirePending = null;
    this.sessionId = null; this.epoch += 1; this.busy = false; this.pendingAction = null; this.reading = false; this.inputBusy = false; this.acquiring = false;
    this.releaseImu();
    this.releaseHistory();
    this.resetInput();
    this.settling++;
    this.publish({ ...initial(), phase: 'error', failureCode: this.stopUnconfirmed ? 'stop_unconfirmed' : code,
      error: this.stopUnconfirmed ? STOP_UNCONFIRMED_MESSAGE : failureMessage(error) });
    try {
      if (id) {
        if (authorityTouched && !(error && typeof error === 'object' && 'code' in error && error.code === 'stop_unconfirmed')) {
          await this.interruptAndVerifyCleanup(id, connection, targetKey, cleanupStopSeq);
        }
        await this.transport.close(id).catch(() => undefined);
      }
    } finally { this.finishSettling(); }
  }

  get canReconnectAfterFailure(): boolean { return !this.retired && this.allowed() && !this.busy && !this.settling && !this.stopUnconfirmed; }

  async connect(endpoint: BrainstemGrpcEndpoint, principal: string, automatic = false): Promise<boolean> {
    const nextTargetKey = this.endpointKey(endpoint);
    if (
      this.retired
      || !this.allowed()
      || this.busy
      || (automatic && (!this.canReconnectAfterFailure || Boolean(nextTargetKey && this.unconfirmedStopTargetsMap.has(nextTargetKey))))
    ) {
      return false;
    }
    const previousId = this.sessionId;
    const previousConnection = this.verifiedConnection;
    const previousTargetKey = this.currentTargetKey;
    this.stopRecoveryHeartbeat();
    this.releaseImu();
    this.releaseHistory();
    this.measuredLatencyMs = null;
    this.currentSpeedMode = null;
    this.currentSpeedLimit = null;
    this.speedModeReading = null;
    this.bodyHeightStatus = null;
    this.bodyHeightUnsupported = false;
    this.bodyHeightReading = null;
    this.auxPending = new Set();
    this.acquirePending = null;
    const previousAuthorityTouched = this.authorityTouched;
    const previousCleanupStopSeq = previousId && previousAuthorityTouched ? ++this.stopEventSeq : 0;
    this.sessionId = null; this.resetInput();
    const epoch = ++this.epoch;
    this.busy = true; this.publish({ ...initial(), phase: 'connecting', error: this.stopUnconfirmed ? STOP_UNCONFIRMED_MESSAGE : null });
    try {
      if (previousId) {
        if (previousAuthorityTouched) {
          await this.interruptAndVerifyCleanup(previousId, previousConnection, previousTargetKey, previousCleanupStopSeq);
        }
        await this.transport.close(previousId).catch(() => undefined);
      }
      if (!this.valid(epoch)) return false;
      const openStartedAt = this.now();
      const reply = await this.transport.open(endpoint, principal);
      this.recordLatency(openStartedAt);
      if (!this.valid(epoch)) { await this.transport.close(reply.sessionId).catch(() => undefined); return false; }
      // A status read proves transport, not actuator authorization or a lease.
      const lanDev = endpoint.transport === 'lan-dev';
      if ((lanDev ? reply.transport !== 'grpc-lan' || reply.mutualTlsVerified !== false || reply.clientIdentitySelected !== false
        : reply.transport !== 'grpc-mtls' || reply.mutualTlsVerified !== true) || reply.leaseActive || reply.principalVerified || reply.leaseOwnerMatched) {
        await this.transport.close(reply.sessionId).catch(() => undefined); throw new Error('Invalid open');
      }
      this.sessionId = reply.sessionId; this.verifiedConnection++; this.currentTargetKey = nextTargetKey;
      if (nextTargetKey) {
        this.targetLatestConnectionSeq.set(nextTargetKey, ++this.stopEventSeq);
      }
      this.stopUnconfirmed = false; this.stopUnconfirmedRecord = null; this.authorityTouched = false; this.busy = false;
      this.armImu(reply.sessionId);
      this.armHistory(reply.sessionId);
      this.publish({ transport: reply.transport, mutualTlsVerified: reply.mutualTlsVerified, clientIdentitySelected: !lanDev }); this.apply(reply); return true;
    } catch (error) { await this.fail(epoch, error); return false; }
  }

  async refresh(): Promise<void> {
    if (this.state.profile && !this.currentProfile()) this.publish({ profile: null, profileObservedAt: null });
    if (this.historySpeed !== null) {
      const historyAge = this.now() - this.historyObservedAt;
      if (!Number.isFinite(historyAge) || historyAge < 0 || historyAge >= 1000) {
        const hadMotion = this.historySpeed.linearMps !== 0 || this.historySpeed.lateralMps !== 0 || this.historySpeed.yawRps !== 0;
        this.historySpeed = null;
        this.lastNotifiedHistorySpeed = null;
        if (hadMotion) this.listeners.forEach(listener => listener());
      }
    }
    if (this.imu !== null) {
      const imuAge = this.now() - this.imuObservedAt;
      if (!Number.isFinite(imuAge) || imuAge < 0 || imuAge >= 1000) {
        this.imu = null;
        if (this.imuNotifyEnabled) this.listeners.forEach(listener => listener());
      }
    }
    // Existing polls must expire visible telemetry even while a native request is still pending.
    if (!this.retired && this.state.observedAt !== null && !this.fresh()) {
      this.publish({ status: null, profile: null, observedAt: null, manualPrepared: false });
    }
    // WalkChecked ACKs already carry status; polling this serial channel can starve live input.
    if (!this.sessionId || !this.allowed() || this.retired || this.busy || this.pendingAction !== null || this.reading || this.inputBusy || this.moving
      || this.auxPending.size > 0 || this.acquirePending !== null) return;
    const epoch = this.epoch; const id = this.sessionId; this.reading = true;
    const readGen = ++this.readGeneration;
    let finishRead: () => void = () => {};
    const done = new Promise<void>(resolve => { finishRead = resolve; });
    this.readDone = done;
    try {
      const readStartedAt = this.now();
      const reply = await this.transport.read(id);
      if (this.valid(epoch) && this.readGeneration === readGen) {
        this.recordLatency(readStartedAt);
        this.reading = false;
        this.apply(reply);
      }
    }
    catch (error) {
      // Native ControlSession already owns the bounded 3-attempt idle status retry budget;
      // do not double the disconnect detection window with a second JS-layer retry.
      if (this.readGeneration === readGen) {
        await this.fail(epoch, error);
      }
    }
    finally {
      if (this.valid(epoch) && this.readGeneration === readGen) this.reading = false;
      if (this.readDone === done) this.readDone = null;
      finishRead();
    }
  }

  private isGesturePlaying(s: BrainstemGrpcStatus | null | undefined): boolean {
    return !!s && s.fsmKind === 'transitioning' && s.transition === 'gesture';
  }
  get canAcquire(): boolean {
    const s = this.state.status;
    return !this.retired && this.allowed() && this.fresh() && !this.busy && !this.state.leaseActive
      && !!this.currentProfile() && this.currentProfile()?.activeModeId !== 'recovery'
      && !!s && !s.grpcLeaseActive && s.owner !== 'yunzhuo' && s.motorOutputEnabled
      && !s.criticalMotorFault && !this.isExternalFatalMotorFault()
      && (s.fsmKind === 'standing' || s.fsmKind === 'walking' || this.isGesturePlaying(s));
  }
  get canUseManualControl(): boolean {
    const s = this.state.status;
    return !this.retired && this.allowed() && this.fresh() && !this.busy && this.state.leaseActive
      && this.state.profile?.activeModeId !== 'recovery'
      && this.state.leaseOwnerMatched && (this.state.transport === 'grpc-lan' || this.state.principalVerified) && !!s && s.grpcLeaseActive && s.owner === 'grpc'
      && s.motorOutputEnabled && !s.criticalMotorFault && !this.isExternalFatalMotorFault() && s.readyForWalk;
  }
  get canBeginManualControl(): boolean {
    return this.canUseManualControl || this.state.manualPrepared && this.fresh() && this.allowed() && !this.retired
      && (this.canAcquire || this.acquiring);
  }
  get canBeginTouchControl(): boolean { return this.canAcquire || this.canBeginManualControl; }
  get touchBlockedReason(): string | null {
    if (this.canBeginTouchControl) return null;
    const s = this.state.status;
    if (this.state.error) return this.state.error;
    if (!this.fresh() || !s) return '等待机器人状态';
    if (s.criticalMotorFault) return '请检查电机故障';
    if (!s.motorOutputEnabled) return '请先使能电机';
    if (s.fsmKind === 'grounded' || s.fsmKind === 'zero') return '请先站立';
    if (s.fsmKind === 'transitioning') return '姿态切换中';
    if (s.fsmKind === 'damping') return '阻尼软停中';
    if (s.owner === 'yunzhuo') return '遥控器使用中';
    if (s.grpcLeaseActive && !this.state.leaseActive) return this.remoteLeaseLabel;
    if (!this.currentProfile()) return '等待策略同步';
    if (this.currentProfile()?.activeModeId === 'recovery') return '当前为恢复模式';
    return '等待控制就绪';
  }
  endTouchGesture(): Promise<void> {
    // Normal release sends zero; cancellation and uncertain in-flight movement still revoke authority.
    const at = this.now();
    this.idleTouchLease = this.state.leaseActive;
    this.idleZeroAt = at;
    this.idleLeaseSinceAt = at;
    return this.state.leaseActive ? this.sticks(neutral(), neutral()) : this.interrupt();
  }
  prepareManualControl(): boolean {
    if (!this.canAcquire) return false;
    this.publish({ manualPrepared: true, error: null });
    return true;
  }

  get operationReadiness(): Partial<Record<ControlOperation, ControlActionReadiness>> {
    return this.readiness();
  }
  private readiness(ownedAction?: object, ownedLease?: boolean): Partial<Record<ControlOperation, ControlActionReadiness>> {
    const status = this.state.status;
    const base = !this.retired && this.allowed() && this.fresh()
      && (!this.busy || ownedAction !== undefined && this.pendingAction === ownedAction) && !!status;
    const activeProfile = this.currentProfile(ownedLease);
    const fatalMotorFault = Boolean(status?.criticalMotorFault) || this.isExternalFatalMotorFault();
    const safeBase = base && !!activeProfile && activeProfile.activeModeId !== 'recovery' && status.owner !== 'yunzhuo' && !fatalMotorFault;
    const safe = safeBase && status.fsmKind !== 'transitioning' && status.fsmKind !== 'damping';
    const gestureInterruptible = !!safeBase && this.isGesturePlaying(status);
    const remoteLease = Boolean(status?.grpcLeaseActive && !(ownedLease ?? this.state.leaseActive));
    const result = (ready: boolean, reason: string): ControlActionReadiness => ({ ready, ...(ready ? {} : { blockedReason: reason }) });
    const damping = status?.fsmKind === 'damping';
    const switchBlockedReason = damping
      ? '软停中，请先解除'
      : status?.owner === 'yunzhuo'
        ? '遥控器使用中'
        : remoteLease
          ? this.remoteLeaseLabel
          : this.moving
            ? '行走中不可切换'
            : '当前不可切换模式';
    const standBlockedReason = damping
      ? '软停中，请先解除'
      : !status?.motorOutputEnabled
        ? '请先使能电机'
        : status?.owner === 'yunzhuo'
          ? '遥控器使用中'
          : remoteLease
            ? this.remoteLeaseLabel
            : '当前不可站立';
    const enableBlockedReason = damping
      ? '软停中，请先解除'
      : status?.motorOutputEnabled
        ? '电机已使能'
        : '请先连接机器狗并确认电机状态';
    const sitBlockedReason = damping
      ? '软停中，请先解除'
      : remoteLease
        ? this.remoteLeaseLabel
        : '请先站立';
    const clearFaultBlockedReason = damping
      ? '软停中，请先解除'
      : status?.owner === 'yunzhuo'
        ? '遥控器使用中'
        : status?.fsmKind === 'transitioning'
          ? '姿态切换中'
          : '请先连接机器狗';
    return {
      stop: result(this.state.connected, '未连接机器狗'),
      enableMotor: result(!!safe && !status?.motorOutputEnabled, enableBlockedReason),
      disableMotor: result(!!base && status?.motorOutputEnabled === true, '请先连接机器狗并确认电机状态'),
      stand: result(!!status?.motorOutputEnabled && (!!safe && (status.fsmKind === 'grounded' || status.fsmKind === 'zero'
        || status.fsmKind === 'walking' && !remoteLease)
        || gestureInterruptible), standBlockedReason),
      sit: result(!!status?.motorOutputEnabled && (!!safe && (status.fsmKind === 'standing' || status.fsmKind === 'walking')
        || gestureInterruptible) && !remoteLease, sitBlockedReason),
      switchPolicy: result(
        !!safe
        && !this.isDeviceSpeedMoving()
        && (status?.fsmKind === 'grounded' || status?.fsmKind === 'standing' || (status?.fsmKind === 'walking' && !this.moving))
        && !remoteLease
        && !!activeProfile
        && (profileOptions(activeProfile).length > 0
          || this.bodyHeightCapabilitiesByStance(activeProfile).valid.some(cap => cap.available && cap.availability === 'available')),
        this.isDeviceSpeedMoving() ? '行走中不可切换' : switchBlockedReason,
      ),
      setZero: result(
        !!base
        && !fatalMotorFault
        && status?.owner !== 'yunzhuo'
        && status?.fsmKind === 'grounded'
        && status.motorOutputEnabled === false
        && !status.grpcLeaseActive,
        fatalMotorFault ? '存在致命电机故障' : status?.motorOutputEnabled ? '需先失能电机' : '请先坐下',
      ),
      clearMotorFault: result(!!base && status?.owner !== 'yunzhuo' && status?.fsmKind !== 'transitioning' && status?.fsmKind !== 'damping', clearFaultBlockedReason),
      playGesture: result(!!safe && status?.motorOutputEnabled === true && status.fsmKind === 'standing' && !remoteLease, damping ? '软停中，请先解除' : '请先站立'),
    };
  }

  async listGestures(): Promise<readonly BrainstemGesture[]> {
    const epoch = this.epoch;
    const id = this.sessionId;
    if (!id || typeof this.transport.listGestures !== 'function') return [];
    const retryDelays = [150, 300, 500];
    let attempt = 0;
    while (true) {
      if (this.readDone) await this.readDone;
      if (this.bodyHeightReading) await this.bodyHeightReading;
      if (this.auxPending.size > 0) await this.waitForAuxReads();
      if (!this.valid(epoch) || this.sessionId !== id) {
        throw Object.assign(new Error('控制已断开，请重新连接'), { code: 'cancelled' });
      }
      if (this.busy || this.reading || this.inputBusy || this.moving || this.pendingAction !== null
        || this.auxPending.size > 0 || this.acquirePending !== null || this.state.leaseActive) {
        if (attempt >= retryDelays.length) {
          throw Object.assign(new Error('上一项操作正在处理，请等待机器狗响应。'), { code: 'busy' });
        }
        await this.sleep(retryDelays[attempt++]);
        continue;
      }
      try {
        const gestures = await this.trackAux(this.transport.listGestures(id));
        if (!this.valid(epoch) || this.sessionId !== id) {
          throw Object.assign(new Error('控制已断开，请重新连接'), { code: 'cancelled' });
        }
        return gestures;
      } catch (error) {
        if (!this.valid(epoch) || this.sessionId !== id) {
          throw Object.assign(new Error('控制已断开，请重新连接'), { code: 'cancelled' });
        }
        const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
        if (code === 'busy' && attempt < retryDelays.length) {
          await this.sleep(retryDelays[attempt++]);
          continue;
        }
        throw error;
      }
    }
  }

  async action(
    action: BrainstemControlAction,
    profileId?: string,
    jointIds?: readonly number[],
    options?: {
      blockOnExternalFatal?: boolean;
      authorizeBeforeDispatch?: () => boolean;
      onBeforeDispatch?: () => void;
    },
  ): Promise<void> {
    // Bind the intent before yielding: an old read must not retarget this action after reconnect.
    const epoch = this.epoch; const id = this.sessionId;
    if (!id || !this.valid(epoch) || this.sessionId !== id) throw new Error('控制连接已变化，请重新操作。');
    if (this.busy || this.pendingAction) throw new Error('上一项操作尚未结束，请等待设备响应。');
    const names = { enable: 'enableMotor', disable: 'disableMotor', 'stand-up': 'stand', 'sit-down': 'sit', 'switch-profile': 'switchPolicy',
      'set-zero': 'setZero', 'clear-motor-fault': 'clearMotorFault', 'play-gesture': 'playGesture' } as const;
    const assertActionAuthorized = () => {
      if (action === 'clear-motor-fault') {
        if (!this.isExternalClearFaultAllowed(jointIds)) {
          throw Object.assign(new Error('clear_motor_fault_blocked'), { code: 'precondition' });
        }
      } else if (action !== 'disable' || options?.blockOnExternalFatal) {
        if (this.isExternalFatalMotorFault() || (options?.blockOnExternalFatal && this.state.status?.criticalMotorFault)) {
          throw Object.assign(new Error('critical_motor_fault'), { code: 'precondition' });
        }
      }
      if (options?.authorizeBeforeDispatch) {
        let allowed = false;
        try { allowed = Boolean(options.authorizeBeforeDispatch()); } catch { allowed = false; }
        if (!allowed) {
          throw Object.assign(new Error('Operation authorization changed'), { code: 'precondition' });
        }
      }
    };
    const profileAllowed = () => action === 'play-gesture' ? !!profileId && profileId.length <= 64
      : action !== 'switch-profile' || !!profileId && !!this.currentProfile(heldOwnLease)
      && this.isSwitchableProfile(this.currentProfile(heldOwnLease)!, profileId);
    const request = {};
    let heldOwnLease = this.state.leaseActive;
    const connection = this.verifiedConnection;
    const targetKey = this.currentTargetKey;
    this.pendingAction = request;
    this.busy = true; this.resetInput();
    this.publish({ phase: 'operating', manualPrepared: false });
    let dispatched = false;
    try {
      while (this.readDone || this.inputDone || this.auxPending.size > 0) {
        if (this.readDone) await this.readDone;
        if (this.inputDone) await this.inputDone;
        if (this.auxPending.size > 0) await this.waitForAuxReads();
      }
      if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request) throw new Error('控制连接已变化，请重新操作。');
      heldOwnLease = this.state.leaseActive;
      assertActionAuthorized();
      if (this.readiness(request, heldOwnLease)[names[action]]?.ready !== true) throw new Error('机器狗当前状态不允许此操作。');
      if (!profileAllowed()) throw new Error('所选策略已不可用，请刷新状态。');
      const slotRequest = action === 'switch-profile' && this.hasModernModeCapabilities(this.state.profile);
      // Native action sends zero/release before posture, power or profile changes.
      this.publish({ phase: 'operating', leaseActive: false, manualPrepared: false });
      if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request) throw new Error('控制连接已变化，请重新操作。');
      assertActionAuthorized();
      if (this.readiness(request, heldOwnLease)[names[action]]?.ready !== true) throw new Error('机器狗当前状态不允许此操作。');
      if (!profileAllowed()) throw new Error('所选策略已不可用，请刷新状态。');
      options?.onBeforeDispatch?.();
      if (!this.valid(epoch) || this.sessionId !== id || this.pendingAction !== request) throw new Error('控制连接已变化，请重新操作。');
      assertActionAuthorized();
      if (this.readiness(request, heldOwnLease)[names[action]]?.ready !== true) throw new Error('机器狗当前状态不允许此操作。');
      if (!profileAllowed()) throw new Error('所选策略已不可用，请刷新状态。');
      dispatched = true;
      this.authorityTouched = true;
      const reply = await this.transport.action(id, action, profileId, jointIds);
      if (!this.valid(epoch) || this.pendingAction !== request) throw new Error('控制连接已变化，请重新操作。');
      if (slotRequest && reply.profile?.activeModeId !== profileId && reply.status.fsmKind !== 'transitioning') {
        throw new Error('策略切换结果未确认，请刷新机器狗状态。');
      }
      this.pendingAction = null; this.busy = false; this.apply(reply);
      if (action === 'switch-profile' && this.currentSpeedMode !== 'unsupported') {
        void this.refreshSpeedMode({ retryOnBusy: true });
      }
    } catch (error) {
      if (dispatched) {
        let failure = error;
        const rejected = error && typeof error === 'object' && 'code' in error
          && (error.code === 'precondition' || error.code === 'unimplemented');
        const ownsAction = () => this.valid(epoch) && this.sessionId === id && this.pendingAction === request && !this.interrupting;
        if (rejected && ownsAction()) {
          const startRecoveryInterruptSeq = this.interruptOpSeq;
          const cleanupStopSeq = ++this.stopEventSeq;
          let interruptProvedRelease = false;
          try {
            // A business rejection keeps the channel only after native authority is positively retired and state is re-read.
            const stopped = await this.transport.interrupt(id);
            if (ownsAction()) {
              if (stopped != null && !this.isLeaseReleasedReply(stopped)) throw { code: 'stop_unconfirmed' };
              if (this.isLeaseReleasedReply(stopped)) interruptProvedRelease = true;
              const reply = await this.transport.read(id, { refreshProfile: true });
              if (ownsAction()) {
                if (!this.isLeaseReleasedReply(reply)) throw { code: 'stop_unconfirmed' };
                interruptProvedRelease = true;
                const normalizedReply: BrainstemControlReply = reply.profile && !reply.profileUnavailable
                  ? reply
                  : { ...reply, profile: undefined, profileUnavailable: true };
                this.apply(normalizedReply);
                if (ownsAction()) {
                  this.authorityTouched = false;
                  this.pendingAction = null; this.busy = false;
                  this.publish({ phase: 'ready', manualPrepared: false, sequence: 0, failureCode: null, error: failureMessage(error),
                    ...(!reply.profile || reply.profileUnavailable ? { profile: null, profileObservedAt: null } : {}) });
                }
              }
            }
          } catch (recoveryError) {
            const preemptedOnSameConnection = !ownsAction()
              && this.verifiedConnection === connection
              && (this.pendingForceStopConnection === connection || this.interruptOpSeq > startRecoveryInterruptSeq);
            const escalated = !interruptProvedRelease ? { code: 'stop_unconfirmed' } : recoveryError;
            if (!interruptProvedRelease && !preemptedOnSameConnection && this.valid(epoch)) {
              this.recordStopFailure(connection, targetKey, cleanupStopSeq);
            }
            failure = escalated;
            await this.fail(epoch, escalated);
          }
        } else await this.fail(epoch, error);
        const code = failure && typeof failure === 'object' && 'code' in failure
          && typeof failure.code === 'string' && failureCodes.has(failure.code) ? failure.code : 'unknown';
        throw Object.assign(new Error(failureMessage(failure)), { code });
      }
      if (heldOwnLease && this.valid(epoch) && this.sessionId === id && this.pendingAction === request) {
        const releaseOutcome = await this.releaseHeldLeaseOrFail(epoch, id, request, connection, targetKey);
        if (releaseOutcome.outcome === 'stop_unconfirmed') {
          throw Object.assign(new Error(STOP_UNCONFIRMED_MESSAGE), { code: 'stop_unconfirmed' });
        }
        if (releaseOutcome.outcome === 'released') {
          this.applyVerifiedLeaseRelease(epoch, id, request, releaseOutcome.reply, true);
        }
      }
      throw error;
    } finally {
      if (this.pendingAction === request) {
        this.pendingAction = null;
        if (this.valid(epoch)) { this.busy = false; this.publish({ phase: this.state.leaseActive ? 'armed' : 'ready' }); }
      }
    }
  }

  private yieldToPhysicalRemote(epoch: number, id: string) {
    if (!this.valid(epoch) || this.sessionId !== id) return;
    this.resetInput();
    this.authorityTouched = false;
    if (this.pendingAction === null) {
      this.busy = false;
    }
    this.acquiring = false;
    this.inputBusy = false;
    const nextStatus = this.state.status
      ? { ...this.state.status, owner: 'yunzhuo' as const, grpcLeaseActive: false }
      : null;
    this.publish({
      phase: this.pendingAction ? 'operating' : 'ready',
      leaseActive: false,
      leaseOwnerMatched: false,
      manualPrepared: false,
      sequence: 0,
      status: nextStatus,
      error: null,
      failureCode: null,
    });
    queueMicrotask(() => {
      if (this.valid(epoch) && this.sessionId === id && this.pendingAction === null) {
        void this.refresh();
      }
    });
  }

  async acquire(): Promise<void> {
    if (this.busy || this.pendingAction !== null || this.acquirePending !== null) return;
    const epoch = this.epoch; const id = this.sessionId;
    const pendingToken = {};
    this.acquirePending = pendingToken;
    try {
      while (this.readDone || this.inputDone || this.auxPending.size > 0) {
        if (this.readDone) await this.readDone;
        if (this.inputDone) await this.inputDone;
        if (this.auxPending.size > 0) await this.waitForAuxReads();
        if (!id || !this.valid(epoch) || this.sessionId !== id || this.busy || this.pendingAction !== null) return;
      }
    } finally {
      if (this.acquirePending === pendingToken) this.acquirePending = null;
    }
    if (!id || !this.valid(epoch) || this.sessionId !== id || this.busy || this.pendingAction !== null || !this.canAcquire) return;
    this.busy = true; this.acquiring = true;
    this.publish({ phase: 'operating' });
    try {
      // If a synchronous subscriber preempted this acquire (e.g. emergencyStop/disconnect),
      // never overwrite the newer operation's busy flag or publish stale ready state.
      if (!this.valid(epoch) || this.sessionId !== id || !this.acquiring) {
        return;
      }
      // Re-verify fatal/session gates after synchronous publish subscribers run.
      if (!this.allowed() || !this.fresh()
        || this.state.status?.criticalMotorFault || this.isExternalFatalMotorFault()) {
        this.busy = false;
        this.acquiring = false;
        this.publish({ phase: 'ready', manualPrepared: false });
        return;
      }
      this.authorityTouched = true;
      const reply = await this.transport.acquire(id);
      if (!this.valid(epoch)) return;
      if (!reply.leaseActive || !(reply.leaseOwnerMatched ?? reply.principalVerified) || this.state.transport !== 'grpc-lan' && !reply.principalVerified || !Number.isSafeInteger(reply.sequence) || (reply.sequence ?? 0) <= 0) throw new Error('Missing zero ACK');
      this.busy = false; this.acquiring = false; this.apply(reply);
      this.watchdog = setInterval(() => {
        const at = this.now();
        const ages = [at - this.inputAt, ...(nonzero(this.driveVector) ? [at - this.driveAt] : []),
          ...(this.turnVector.x !== 0 ? [at - this.turnAt] : [])];
        if (!this.allowed() || this.moving && (!this.canUseManualControl
          || ages.some(age => !Number.isFinite(age) || age < 0 || age > INPUT_FRESH_MS))) {
          void this.interrupt().catch(() => undefined); // Failure is published; automatic cleanup has no awaiting UI caller.
        } else if (this.moving || this.pendingInput) {
          void this.flushInput().catch(() => undefined);
        } else if (this.idleTouchLease && this.canUseManualControl) {
          if (at - this.idleLeaseSinceAt >= IDLE_LEASE_RELEASE_MS) {
            // Release idle lease cleanly so the robot arbiter returns to None and stays ready for the physical remote.
            void this.interrupt().catch(() => undefined);
          } else if (at - this.idleZeroAt >= IDLE_ZERO_PERIOD_MS) {
            // Only fresh zero commands keep an idle touch lease alive; never replay a released target.
            this.idleZeroAt = at;
            void this.sticks(neutral(), neutral()).catch(() => undefined);
          }
        }
      }, INPUT_PERIOD_MS);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
      if (code === 'preempted' && this.valid(epoch)) {
        this.yieldToPhysicalRemote(epoch, id);
      } else {
        await this.fail(epoch, error);
      }
    }
  }

  drive(vector: ControlVector) { return this.sample('drive', vector); }
  turn(vector: ControlVector) { return this.sample('turn', vector); }
  sticks(drive: ControlVector, turn: ControlVector, sampledAtMonotonicMs?: number) { return this.sample('both', drive, turn, sampledAtMonotonicMs); }
  private async sample(side: 'drive' | 'turn' | 'both', vector: ControlVector, turn?: ControlVector, sampledAtMonotonicMs?: number): Promise<void> {
    const coordinates = [vector.x, vector.y, ...(side === 'both' ? [turn?.x, turn?.y] : [])];
    if (!coordinates.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1)) { await this.interrupt(); return; }
    if (sampledAtMonotonicMs !== undefined && (!Number.isSafeInteger(sampledAtMonotonicMs) || sampledAtMonotonicMs < 0)) { await this.interrupt(); return; }
    if (this.state.manualPrepared && !this.state.leaseActive && this.canAcquire
      && (nonzero(vector) || side === 'both' && !!turn && turn.x !== 0)) {
      // Acquire only after explicit intent and a live gesture. Discard this sample:
      // the next live sample must drive, never the vector captured before the ACK.
      await this.acquire(); return;
    }
    if (!this.sessionId || !this.canUseManualControl) return;
    const at = this.now();
    const wasMoving = this.moving;
    if (side === 'both') { this.driveVector = { ...vector }; this.turnVector = { ...turn! }; this.driveAt = at; this.turnAt = at; }
    else if (side === 'drive') { this.driveVector = { ...vector }; this.driveAt = at; }
    else { this.turnVector = { ...vector }; this.turnAt = at; }
    // Never retain motion from an inactive/stale second touch channel.
    const driveAge = at - this.driveAt, turnAge = at - this.turnAt;
    if (!Number.isFinite(at) || nonzero(this.driveVector) && (driveAge < 0 || driveAge > INPUT_FRESH_MS)
      || this.turnVector.x !== 0 && (turnAge < 0 || turnAge > INPUT_FRESH_MS)) { await this.interrupt(); return; }
    this.inputAt = at;
    this.moving = nonzero(this.driveVector) || this.turnVector.x !== 0;
    if (this.moving) this.idleTouchLease = false;
    if (wasMoving && !this.moving && (this.inputBusy || this.reading)) { this.pendingInput = null; await this.interrupt(); return; }
    if (wasMoving && !this.moving) this.lastInputSentAt = null;
    // Keep only the latest target; the in-flight snapshot still requires its own ACK.
    this.pendingInput = { id: this.sessionId, epoch: this.epoch, drive: { ...this.driveVector }, turn: { ...this.turnVector },
      driveAt: this.driveAt, turnAt: this.turnAt, observedAt: at, sampledAtMonotonicMs };
    // First touch and neutral are immediate; subsequent motion belongs to the 20ms clock.
    if (this.lastInputSentAt === null || !this.moving) await this.flushInput();
  }

  private async flushInput(): Promise<void> {
    if (!this.inputBusy && !this.reading && !this.busy && !this.pendingAction && this.auxPending.size === 0) {
      const input = this.pendingInput;
      if (!input || !this.valid(input.epoch) || this.sessionId !== input.id || !this.canUseManualControl) return;
      const at = this.now();
      const ages = [at - input.observedAt, ...(nonzero(input.drive) ? [at - input.driveAt] : []),
        ...(input.turn.x !== 0 ? [at - input.turnAt] : [])];
      if (!Number.isFinite(at) || ages.some(age => !Number.isFinite(age) || age < 0 || age > INPUT_FRESH_MS)) {
        await this.interrupt(); return;
      }
      if (this.lastInputSentAt !== null && at - this.lastInputSentAt < INPUT_PERIOD_MS) return;
      const { id, epoch } = input;
      this.inputBusy = true;
      let finishInput: () => void = () => {};
      const done = new Promise<void>(resolve => { finishInput = resolve; });
      this.inputDone = done;
      this.lastInputSentAt = at;
      const previousSequence = this.state.sequence;
      try {
        // Operator/screen +X points right; Brainstem body +Y is left and +Z is CCW.
        // When Brainstem reports active policy limits + robot-wide speed_scale, map full unscaled stick
        // to the active mode's policy limit so ControlScreen's speedLimitPercent scales linearly with zero double-scaling.
        const activeProfile = this.currentProfile();
        const activeTerrain = activeProfile ? terrainModeFromProfile(activeProfile).current : null;
        const sl = this.currentSpeedLimit;
        const serverAware = Boolean(sl && sl.serverScaleSupported && sl.scale > 0);
        const scaleDenom = serverAware ? sl!.scale : 1;
        const rawLinearScale = serverAware
          ? (this.currentSpeedMode === 'high' ? sl!.highVxMax : sl!.normalVxMax)
          : (this.currentSpeedMode === 'high' ? 2.5 : 1);
        const normalStairsOrHeight = this.currentSpeedMode !== 'high'
          && (activeTerrain === 'stairs' || this.bodyHeight.active);
        const linearScale = normalStairsOrHeight
          ? Math.min(rawLinearScale, 1.0)
          : rawLinearScale;
        const highReverseMax = typeof sl?.highVxReverseMax === 'number' && Number.isFinite(sl.highVxReverseMax) && sl.highVxReverseMax > 0
          ? sl.highVxReverseMax
          : null;
        const reverseScale = this.currentSpeedMode === 'high' && highReverseMax !== null
          ? Math.min(linearScale, highReverseMax)
          : (this.currentSpeedMode !== 'high' && activeTerrain === 'stairs'
            ? Math.min(linearScale, 0.75)
            : linearScale);
        const lateralScale = serverAware
          ? (sl!.effectiveVyMax / scaleDenom)
          : linearScale;
        const yawScale = activeTerrain === 'spin'
          ? 9.5
          : (serverAware ? (sl!.effectiveYawMax / scaleDenom) : 1);
        const forward = clampLinearMps(-input.drive.y * (input.drive.y > 0 ? reverseScale : linearScale));
        const lateral = clampLinearMps(-input.drive.x * lateralScale);
        const yawRate = -input.turn.x * yawScale;
        this.authorityTouched = true;
        const inputStartedAt = this.now();
        const reply = await this.transport.input(id, forward === 0 ? 0 : forward, lateral === 0 ? 0 : lateral,
          yawRate === 0 ? 0 : yawRate, input.sampledAtMonotonicMs);
        if (!this.valid(epoch)) return;
        this.recordLatency(inputStartedAt);
        if (!reply.leaseActive || !(reply.leaseOwnerMatched ?? reply.principalVerified) || this.state.transport !== 'grpc-lan' && !reply.principalVerified || reply.sequence !== previousSequence + 1) throw { code: 'ack_mismatch' };
        this.commandSpeed = { linearMps: forward === 0 ? 0 : forward, lateralMps: lateral === 0 ? 0 : lateral, yawRps: yawRate === 0 ? 0 : yawRate };
        this.apply(reply);
        if (this.pendingInput === input && !this.moving) {
          this.pendingInput = null; this.lastInputSentAt = null;
        }
      } catch (error) {
        // Input busy is a bridge rejection before dispatch; retain only the latest target until its original expiry.
        const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
        if (code === 'preempted' && this.valid(epoch)) {
          // Hardware remote preempted the robot arbiter; quietly yield local lease while keeping session alive.
          this.yieldToPhysicalRemote(epoch, id);
        } else if (code === 'timeout' && this.valid(epoch)) {
          // A confirmed release retires this gesture without discarding the status connection.
          // interrupt fails closed itself if the robot cannot confirm stopping.
          await this.interrupt();
          if (this.sessionId === id && this.state.connected) {
            this.publish({ error: '网络波动，请重试', failureCode: 'timeout' });
          }
        } else if (code !== 'busy') await this.fail(epoch, error);
      }
      finally {
        if (this.valid(epoch)) this.inputBusy = false;
        if (this.inputDone === done) this.inputDone = null;
        finishInput();
      }
    }
  }

  emergencyStop(): Promise<void> {
    return this.interrupt(true);
  }

  interrupt(force = false): Promise<void> {
    const pending = this.interrupting;
    if (
      pending
      && pending.active
      && pending.id === this.sessionId
      && pending.epoch === this.epoch
      && pending.connection === this.verifiedConnection
    ) {
      if (!force) return pending.promise;
      if (pending.force) {
        // Bind a follow-up emergency-stop press strictly to the original (id, epoch, connection)
        // so it executes before retiring a failed attempt on the same session and can NEVER fire
        // on a replacement session after disconnect/reconnect.
        if (pending.retry) return pending.retry.promise;
        let resolveRetry: () => void = () => {};
        let rejectRetry: (error: unknown) => void = () => {};
        const retryPromise = new Promise<void>((resolve, reject) => {
          resolveRetry = resolve;
          rejectRetry = reject;
        });
        pending.retry = { promise: retryPromise, resolve: resolveRetry, reject: rejectRetry };
        return retryPromise;
      }
    }
    let resolveOuter: () => void = () => {};
    let rejectOuter: (error: unknown) => void = () => {};
    const outerPromise = new Promise<void>((resolve, reject) => {
      resolveOuter = resolve;
      rejectOuter = reject;
    });
    const request: NonNullable<BrainstemControlSession['interrupting']> = {
      id: this.sessionId,
      epoch: this.epoch,
      connection: this.verifiedConnection,
      force,
      active: false,
      promise: outerPromise,
      retry: null,
    };
    const promise = this.performInterrupt(force, request);
    void promise.then(resolveOuter, rejectOuter);
    if (request.active) {
      this.interrupting = request;
      const clear = () => { if (this.interrupting === request) this.interrupting = null; };
      void outerPromise.then(clear, clear);
    } else if (this.interrupting === request) {
      this.interrupting = null;
    }
    return outerPromise;
  }

  private async performInterrupt(
    force = false,
    request?: NonNullable<BrainstemControlSession['interrupting']>,
  ): Promise<void> {
    const id = this.sessionId;
    if (this.retired) return;
    if (!id) {
      if (this.state.error) throw new Error(this.state.error);
      return;
    }
    const hadConfirmedLocalLease = this.state.leaseActive && this.state.leaseOwnerMatched
      && (this.state.status?.owner === 'grpc' || this.state.status?.grpcLeaseActive === true);
    const hadLocalHold = hadConfirmedLocalLease || this.state.leaseActive || this.state.leaseOwnerMatched
      || this.acquiring || this.inputBusy || this.moving;
    const nativeMayHoldLease = force || hadLocalHold || this.pendingAction !== null;
    if (!nativeMayHoldLease && !this.state.manualPrepared) return;
    const connection = this.verifiedConnection;
    const targetKey = this.currentTargetKey;
    // Rotate before cancellation so a late Acquire/ACK or queued recovery command can never re-arm UI.
    const epoch = ++this.epoch; this.recoveryGeneration += 1; this.busy = true; this.pendingAction = null; this.reading = false; this.inputBusy = false;
    this.resetInput(); this.acquiring = false;
    const myInterruptSeq = ++this.interruptOpSeq;
    const preAllocatedStopSeq = ++this.stopEventSeq;
    if (nativeMayHoldLease && request) {
      request.id = id;
      request.epoch = epoch;
      request.connection = connection;
      request.active = true;
      this.interrupting = request;
    }
    if (force) {
      // Register in-flight forced E-Stop BEFORE publish('operating') so a re-entrant synchronous
      // subscriber calling disconnect() latches stop_unconfirmed and dispatches stop before close().
      this.pendingForceStopConnection = connection;
      this.pendingForceStopSeq = preAllocatedStopSeq;
      this.pendingForceStopDispatched = false;
      this.pendingForceStopHadConfirmedLease = hadConfirmedLocalLease;
    }
    const closeRegistration = () => {
      if (request) {
        request.active = false;
        if (this.interrupting === request) this.interrupting = null;
      }
    };
    this.publish({ leaseActive: false, manualPrepared: false, phase: 'operating' });
    if (!nativeMayHoldLease) {
      if (this.valid(epoch) && this.sessionId === id && this.verifiedConnection === connection) {
        this.busy = false;
        this.publish({ phase: 'ready' });
      }
      return;
    }
    if (!this.valid(epoch) || this.sessionId !== id || this.verifiedConnection !== connection) {
      if (force && this.pendingForceStopConnection === connection && this.pendingForceStopSeq === preAllocatedStopSeq) {
        this.pendingForceStopConnection = null;
        this.pendingForceStopSeq = null;
        this.pendingForceStopDispatched = false;
        this.pendingForceStopHadConfirmedLease = false;
      }
      closeRegistration();
      const abortErr = new Error(failureMessage({ code: 'stop_unconfirmed' }));
      if (request?.retry) {
        const staleRetry = request.retry;
        request.retry = null;
        staleRetry.reject(abortErr);
      }
      if (force) {
        this.recordStopFailure(connection, targetKey, preAllocatedStopSeq);
        throw abortErr;
      }
      return;
    }

    let attemptNumber = 0;
    let activeDeferred: { resolve: () => void; reject: (error: unknown) => void } | null = null;
    let firstAttemptError: Error | null = null;
    let finalUnconfirmed = false;
    let finalReply: BrainstemControlReply | null | undefined;
    let lastAttemptError: unknown = null;
    let lastAttemptStopSeq = 0;

    try {
      while (true) {
        attemptNumber += 1;
        const attemptStopSeq = attemptNumber === 1 && preAllocatedStopSeq > 0 ? preAllocatedStopSeq : ++this.stopEventSeq;
        lastAttemptStopSeq = attemptStopSeq;
        let attemptConfirmed = false;
        let attemptReply: BrainstemControlReply | null | undefined;
        let attemptError: unknown = null;
        let transportThrew = false;
        if (force) {
          this.pendingForceStopConnection = connection;
          this.pendingForceStopSeq = attemptStopSeq;
          this.pendingForceStopDispatched = true;
          this.pendingForceStopHadConfirmedLease = hadConfirmedLocalLease;
        }
        try {
          const reply = await (force && this.transport.emergencyStop
            ? this.transport.emergencyStop(id)
            : this.transport.interrupt(id));
          attemptReply = reply;
          if (force) {
            const forceReplyConfirmed = this.isForceStopReplyConfirmed(reply, hadConfirmedLocalLease);
            if (!forceReplyConfirmed) {
              attemptError = { code: 'stop_unconfirmed' };
            } else {
              attemptConfirmed = true;
            }
          } else {
            // Normal interrupt on a potentially-leased session requires positive release proof;
            // a null (status-less) reply must re-read live status to prove release.
            let released = this.isLeaseReleasedReply(reply);
            if (!released && reply == null) {
              if (this.valid(epoch) && this.sessionId === id && this.verifiedConnection === connection) {
                const verified = await this.transport.read(id);
                attemptReply = verified;
                released = this.isLeaseReleasedReply(verified);
              }
            }
            if (!released) {
              attemptError = { code: 'stop_unconfirmed' };
            } else {
              attemptConfirmed = true;
            }
          }
        } catch (error) {
          transportThrew = true;
          attemptError = error;
        } finally {
          if (force && this.pendingForceStopConnection === connection && this.pendingForceStopSeq === attemptStopSeq) {
            this.pendingForceStopConnection = null;
            this.pendingForceStopSeq = null;
            this.pendingForceStopDispatched = false;
            this.pendingForceStopHadConfirmedLease = false;
          }
        }

        const stillSameConnection = this.valid(epoch) && this.sessionId === id && this.verifiedConnection === connection;
        if (!stillSameConnection) {
          closeRegistration();
          if (!force) {
            // A normal release superseded by a newer emergencyStop() or interrupt() on the same
            // connection must NEVER overwrite the newer stop's state or poison stop_unconfirmed.
            const supersededOnSameConnection = this.verifiedConnection === connection && this.interruptOpSeq > myInterruptSeq;
            if (!supersededOnSameConnection && !attemptConfirmed && (hadLocalHold || this.authorityTouched)) {
              this.recordStopFailure(connection, targetKey, attemptStopSeq);
            }
            if (transportThrew) throw new Error(failureMessage(attemptError));
            return;
          }
          if (!attemptConfirmed) {
            this.recordStopFailure(connection, targetKey, attemptStopSeq);
          } else if (targetKey) {
            this.clearUnconfirmedStopTarget(targetKey, attemptStopSeq);
          } else {
            this.clearCurrentStopUnconfirmedIfCovered(null, attemptStopSeq);
          }
          const abortErr = new Error(failureMessage({ code: 'stop_unconfirmed' }));
          if (activeDeferred) {
            const pendingDef = activeDeferred;
            activeDeferred = null;
            pendingDef.reject(abortErr);
          }
          if (request?.retry) {
            const staleRetry = request.retry;
            request.retry = null;
            staleRetry.reject(abortErr);
          }
          if (attemptNumber === 1) {
            if (!attemptConfirmed) throw abortErr;
            return;
          }
          if (firstAttemptError) throw firstAttemptError;
          return;
        }

        if (attemptConfirmed) {
          finalUnconfirmed = false;
          finalReply = attemptReply;
          lastAttemptError = null;
          if (force) {
            if (targetKey) {
              this.clearUnconfirmedStopTarget(targetKey, attemptStopSeq);
            } else {
              this.clearCurrentStopUnconfirmedIfCovered(null, attemptStopSeq);
            }
          }
          if (activeDeferred) {
            const pendingDef = activeDeferred;
            activeDeferred = null;
            pendingDef.resolve();
          }
        } else {
          finalUnconfirmed = true;
          finalReply = undefined;
          lastAttemptError = attemptError;
          const errObj = force
            ? new Error(failureMessage({ code: 'stop_unconfirmed' }))
            : new Error(failureMessage(attemptError));
          if (attemptNumber === 1) firstAttemptError = errObj;
          if (activeDeferred) {
            const pendingDef = activeDeferred;
            activeDeferred = null;
            pendingDef.reject(errObj);
          }
        }

        // If another explicit emergencyStop() arrived while this RPC was in-flight on the SAME
        // session/connection, execute it independently BEFORE failing/retiring this session.
        if (force && request?.retry) {
          const nextRetry = request.retry;
          request.retry = null;
          activeDeferred = nextRetry;
          continue;
        }

        // Synchronously close the retry entry BEFORE apply()/publish()/fail() notifies subscribers
        // so re-entrant emergencyStop() calls start a fresh request instead of hanging as orphans.
        closeRegistration();

        if (!finalUnconfirmed) {
          this.authorityTouched = false;
          this.busy = false;
          if (finalReply) this.apply({ ...finalReply, leaseActive: false });
          else if (this.fresh() && this.state.status && !this.state.status.grpcLeaseActive) {
            this.publish({ phase: 'ready', leaseActive: false, leaseOwnerMatched: false, manualPrepared: false });
          } else {
            this.publish({ phase: 'ready', status: null, observedAt: null });
          }
          if (firstAttemptError) throw firstAttemptError;
          return;
        }

        if (force || (lastAttemptError && typeof lastAttemptError === 'object' && 'code' in lastAttemptError && lastAttemptError.code === 'stop_unconfirmed')) {
          // Any failed/unconfirmed stop or unverified release leaves stop_unconfirmed latched.
          this.recordStopFailure(connection, targetKey, lastAttemptStopSeq);
          await this.fail(epoch, { code: 'stop_unconfirmed' });
          throw firstAttemptError ?? new Error(failureMessage({ code: 'stop_unconfirmed' }));
        }
        await this.fail(epoch, lastAttemptError);
        throw firstAttemptError ?? new Error(failureMessage(lastAttemptError));
      }
    } finally {
      closeRegistration();
      const orphanErr = new Error(failureMessage({ code: 'stop_unconfirmed' }));
      if (activeDeferred) {
        const pendingDef = activeDeferred;
        activeDeferred = null;
        pendingDef.reject(orphanErr);
      }
      if (request?.retry) {
        const staleRetry = request.retry;
        request.retry = null;
        staleRetry.reject(orphanErr);
      }
    }
  }

  async disconnect(): Promise<void> {
    const id = this.sessionId; const connection = this.verifiedConnection;
    const targetKey = this.currentTargetKey;
    const forceStopInFlight = this.pendingForceStopConnection === connection;
    const forceStopSeq = forceStopInFlight ? this.pendingForceStopSeq : null;
    const forceStopNeedsDispatch = forceStopInFlight && !this.pendingForceStopDispatched;
    const forceStopHadConfirmedLease = forceStopInFlight && this.pendingForceStopHadConfirmedLease;
    if (forceStopInFlight) {
      this.pendingForceStopConnection = null;
      this.pendingForceStopSeq = null;
      this.pendingForceStopDispatched = false;
      this.pendingForceStopHadConfirmedLease = false;
    }
    if (this.interrupting && this.interrupting.connection === connection) {
      this.interrupting.active = false;
      if (this.interrupting.retry) {
        const staleRetry = this.interrupting.retry;
        this.interrupting.retry = null;
        staleRetry.reject(new Error(failureMessage({ code: 'stop_unconfirmed' })));
      }
      this.interrupting = null;
    }
    this.stopRecoveryHeartbeat();
    this.measuredLatencyMs = null;
    this.currentSpeedMode = null;
    this.currentSpeedLimit = null;
    this.speedModeReading = null;
    this.bodyHeightStatus = null;
    this.bodyHeightUnsupported = false;
    this.bodyHeightReading = null;
    this.auxPending = new Set();
    this.acquirePending = null;
    this.delegatedAvoid = false;
    this.sessionId = null; this.epoch++;
    this.releaseImu();
    this.releaseHistory();
    const authorityTouched = this.authorityTouched;
    const cleanupStopSeq = id && authorityTouched && !forceStopInFlight ? ++this.stopEventSeq : 0;
    const forceStopSeqForCleanup = forceStopInFlight ? (forceStopSeq ?? ++this.stopEventSeq) : 0;
    if (forceStopInFlight) {
      this.latchCurrentStopUnconfirmed(connection, targetKey, forceStopSeqForCleanup);
      this.markUnconfirmedStopTarget(targetKey, forceStopSeqForCleanup);
    }
    this.busy = false; this.pendingAction = null; this.reading = false; this.inputBusy = false; this.acquiring = false; this.resetInput();
    this.settling++;
    this.publish({ ...initial(), ...(this.stopUnconfirmed ? { phase: 'error' as const, failureCode: 'stop_unconfirmed', error: STOP_UNCONFIRMED_MESSAGE } : {}) });
    try {
      if (id) {
        // Registered forced stop that had not yet hit the wire gets dispatched BEFORE close(id);
        // otherwise retire touched sessions with positive release verification before close(id).
        if (forceStopNeedsDispatch) {
          const stopReply = await (this.transport.emergencyStop
            ? this.transport.emergencyStop(id)
            : this.transport.interrupt(id)).catch(() => undefined);
          if (this.isForceStopReplyConfirmed(stopReply, forceStopHadConfirmedLease)) {
            if (targetKey) {
              this.clearUnconfirmedStopTarget(targetKey, forceStopSeqForCleanup);
            } else {
              this.clearCurrentStopUnconfirmedIfCovered(null, forceStopSeqForCleanup);
            }
          }
        } else if (authorityTouched && !forceStopInFlight) {
          await this.interruptAndVerifyCleanup(id, connection, targetKey, cleanupStopSeq);
        }
        await this.transport.close(id).catch(() => undefined);
      }
    } finally {
      this.finishSettling();
    }
  }
  dispose() { this.retired = true; this.listeners.clear(); void this.disconnect(); }

  get runtimeState(): ControlRuntimeState {
    const s = this.fresh() ? this.state.status : null;
    const profile = s ? this.currentProfile() : null;
    const terrain = profile ? terrainModeFromProfile(profile) : null;
    // An in-flight native action or stop/interrupt can outlast telemetry freshness without losing its channel.
    const awaitingAction = this.state.connected && (this.pendingAction !== null || this.interrupting !== null);
    const controlOwner = !s ? 'unknown' : s.owner === 'yunzhuo' && !s.grpcLeaseActive ? 'robot-remote'
      : s.owner === 'none' && !s.grpcLeaseActive && !this.state.leaseActive ? 'none'
      : s.owner === 'grpc' && s.grpcLeaseActive
        ? this.state.leaseActive ? this.state.leaseOwnerMatched ? 'this-device' : 'unknown'
          : this.delegatedAvoid ? 'robot-remote-avoid' : 'remote'
        : 'unknown';
    return { controlLink: s || awaitingAction ? 'connected' : 'disconnected', controlAuthority: this.canUseManualControl ? 'held' : 'not-held', controlOwner,
      fsmState: s ? s.fsmKind : 'unknown',
      // A private CA/client principal is separate from cloud ownership/binding.
      deviceIdentity: 'unbound', motorState: s ? s.motorOutputEnabled ? 'enabled' : 'disabled' : 'unknown',
      // Walking is not confirmation that a fixed-pose StandUp has completed.
      posture: s?.fsmKind === 'standing' ? 'standing' : s?.fsmKind === 'grounded' ? 'sitting' : 'unknown',
      faultStatus: s ? s.criticalMotorFault ? 'active' : 'clear' : 'unknown',
      ...(this.imu && this.now() - this.imuObservedAt >= 0 && this.now() - this.imuObservedAt < 1000 ? { imu: this.imu } : {}),
      currentPolicy: profile ? currentPolicyFromProfile(profile) : null,
      policyCatalogStatus: profile ? 'synced' : 'unknown', policyOptions: profile ? profileOptions(profile) : [],
      recoveryMode: recoveryModeFromProfile(profile),
      ...(terrain ? { terrainMode: { ...terrain, catalogStatus: 'synced' as const, source: 'device' as const } } : {}),
      speed: s && this.historySpeed && this.now() - this.historyObservedAt >= 0 && this.now() - this.historyObservedAt < 1000
        ? {
          linearMps: this.historySpeed.linearMps,
          lateralMps: this.historySpeed.lateralMps,
          yawRps: this.historySpeed.yawRps,
          source: 'device',
        }
        : s && (s.owner === 'none' && !s.grpcLeaseActive || this.canUseManualControl)
          ? { ...this.commandSpeed, source: 'command' }
          : { linearMps: null, lateralMps: null, yawRps: null, source: 'unknown' }, inputSource: 'touch' };
  }
}
