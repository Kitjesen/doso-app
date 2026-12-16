import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  readBrainstemGrpcMotorStatus, readBrainstemGrpcProfile, readBrainstemGrpcStatus, readBrainstemGrpcVoltage,
  type BrainstemGrpcEndpoint, type BrainstemGrpcMotorState,
} from '../../services/brainstemGrpc';
import {
  createDirectRobotConnectionSnapshot, describeDirectRobotConnection, isDirectRobotConnectionFresh,
  projectMotorJointStates,
  type DirectRobotConnectionSnapshot,
} from '../../services/directRobotConnection';
import type { ControlJointState } from './controlOperations';

const elapsedNow = () => {
  try {
    return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : NaN;
  } catch {
    return NaN;
  }
};

export type BrainstemMotorTelemetryEvent = Readonly<{
  sessionKey: string | null;
  joints: readonly ControlJointState[] | undefined;
  motorReadStartSeq: number;
  motorReadCommitSeq: number;
  motorEventSeq: number;
  motorObservedAt: string | null;
  motorObservedAtMs: number | null;
  motorFresh: boolean;
  motorAccepted: boolean;
  maxAcceptedObservedAtMs: number | null;
}>;

export type LiveBrainstemMotorTelemetryState = Readonly<{
  startSeq: number;
  commitSeq: number;
  eventSeq: number;
  motorObservedAt: string | null;
  motorObservedAtMs: number | null;
  motorFresh: boolean;
  motorAccepted: boolean;
  maxAcceptedObservedAtMs: number | null;
  joints: readonly ControlJointState[] | undefined;
}>;

type Owner = Readonly<{
  ownerKey: string | null;
  endpoint: BrainstemGrpcEndpoint | null;
  active: boolean;
  sessionKey?: string | null;
  onMotorSnapshot?: (event: BrainstemMotorTelemetryEvent) => void;
}>;
type InternalOwner = Readonly<{
  ownerKey: string | null;
  endpoint: BrainstemGrpcEndpoint | null;
  active: boolean;
  sessionKey: string | null;
}>;
type Reading = Readonly<{
  owner: InternalOwner;
  snapshot: DirectRobotConnectionSnapshot | null;
  motorSampleSeq: number | null;
  motorReadStartSeq: number | null;
  motorEventSeq: number | null;
  snapshotLiveEventSeq: number | null;
  motorObservedAt: string | null;
  motorObservedAtMs: number | null;
  motorFresh: boolean;
  motorAccepted: boolean;
  latencyMs: number | null;
  error: string | null;
  refreshing: boolean;
}>;
const MOTOR_TELEMETRY_FRESH_MS = 15_000;
const isMotorTimestampFreshNow = (observedAtMs: number | null, nowMs = Date.now()): boolean => {
  if (typeof observedAtMs !== 'number' || !Number.isFinite(observedAtMs)) return false;
  const ageMs = nowMs - observedAtMs;
  return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < MOTOR_TELEMETRY_FRESH_MS;
};

let requestSequence = 0;
const requestId = () => `telemetry-${Date.now()}-${++requestSequence}`;

/** Read-only telemetry belongs to the explicitly selected endpoint, session epoch, and foreground account. */
export function useBrainstemTelemetry({ ownerKey, endpoint, active, sessionKey = null, onMotorSnapshot }: Owner) {
  const normalizedSessionKey = sessionKey ?? null;
  const onMotorSnapshotRef = useRef(onMotorSnapshot);
  onMotorSnapshotRef.current = onMotorSnapshot;
  const owner = useRef<InternalOwner>({
    ownerKey,
    endpoint: endpoint && { ...endpoint },
    active,
    sessionKey: normalizedSessionKey,
  });
  const mounted = useRef(true);
  const pending = useRef<{ owner: InternalOwner; controller: AbortController } | null>(null);
  const motorReadStartSeqRef = useRef(0);
  const motorSampleSeqRef = useRef(0);
  const motorEventSeqRef = useRef(0);
  const maxAcceptedMotorAtMsRef = useRef(Number.NEGATIVE_INFINITY);
  const liveCycleObservedAtMsRef = useRef<number | null>(null);
  const liveMotorStateRef = useRef<LiveBrainstemMotorTelemetryState>({
    startSeq: 0,
    commitSeq: 0,
    eventSeq: 0,
    motorObservedAt: null,
    motorObservedAtMs: null,
    motorFresh: false,
    motorAccepted: false,
    maxAcceptedObservedAtMs: null,
    joints: undefined,
  });
  const presentationCacheRef = useRef<{
    snapshot: DirectRobotConnectionSnapshot | null;
    motorSampleSeq: number | null;
    motorReadStartSeq: number | null;
    motorEventSeq: number | null;
    motorObservedAt: string | null;
    motorFresh: boolean;
    motorAccepted: boolean;
    latencyMs: number | null;
    presentation: ReturnType<typeof describeDirectRobotConnection> | null;
  } | null>(null);
  if (owner.current.ownerKey !== ownerKey || owner.current.active !== active
    || owner.current.sessionKey !== normalizedSessionKey
    || owner.current.endpoint?.host !== endpoint?.host || owner.current.endpoint?.port !== endpoint?.port
    || owner.current.endpoint?.transport !== endpoint?.transport
    || owner.current.endpoint?.clientIdentityAlias !== endpoint?.clientIdentityAlias) {
    owner.current = { ownerKey, endpoint: endpoint && { ...endpoint }, active, sessionKey: normalizedSessionKey };
    pending.current?.controller.abort();
    pending.current = null;
    presentationCacheRef.current = null;
    maxAcceptedMotorAtMsRef.current = Number.NEGATIVE_INFINITY;
    liveCycleObservedAtMsRef.current = null;
    const resetEventSeq = ++motorEventSeqRef.current;
    liveMotorStateRef.current = {
      startSeq: motorReadStartSeqRef.current,
      commitSeq: motorSampleSeqRef.current,
      eventSeq: resetEventSeq,
      motorObservedAt: null,
      motorObservedAtMs: null,
      motorFresh: false,
      motorAccepted: false,
      maxAcceptedObservedAtMs: null,
      joints: undefined,
    };
    onMotorSnapshotRef.current?.({
      sessionKey: normalizedSessionKey,
      joints: undefined,
      motorReadStartSeq: motorReadStartSeqRef.current,
      motorReadCommitSeq: motorSampleSeqRef.current,
      motorEventSeq: resetEventSeq,
      motorObservedAt: null,
      motorObservedAtMs: null,
      motorFresh: false,
      motorAccepted: false,
      maxAcceptedObservedAtMs: null,
    });
  }
  const captured = owner.current;
  const [reading, setReading] = useState<Reading | null>(null);
  const [, render] = useState(0);
  const valid = () => mounted.current && owner.current === captured && !!captured.ownerKey
    && !!captured.endpoint && captured.active && AppState.currentState === 'active';
  const refresh = async (silent = false) => {
    if (!valid() || pending.current) return;
    const request = { owner: captured, controller: new AbortController() };
    pending.current = request;
    // Skip the intermediate refreshing:true render on background 5s ticks when a fresh snapshot already exists.
    if (!silent) {
      setReading(value => {
        const keepSnapshot = value?.owner === captured && value.snapshot && isDirectRobotConnectionFresh(value.snapshot);
        return {
          owner: captured,
          snapshot: keepSnapshot ? value.snapshot : null,
          motorSampleSeq: keepSnapshot ? value.motorSampleSeq : null,
          motorReadStartSeq: keepSnapshot ? value.motorReadStartSeq : null,
          motorEventSeq: keepSnapshot ? value.motorEventSeq : null,
          snapshotLiveEventSeq: keepSnapshot ? value.snapshotLiveEventSeq : null,
          motorObservedAt: keepSnapshot ? value.motorObservedAt : null,
          motorObservedAtMs: keepSnapshot ? value.motorObservedAtMs : null,
          motorFresh: keepSnapshot ? value.motorFresh : false,
          motorAccepted: keepSnapshot ? value.motorAccepted : false,
          latencyMs: value?.owner === captured ? value.latencyMs : null,
          error: null, refreshing: true,
        };
      });
    }
    try {
      const options = () => ({ endpoint: captured.endpoint!, requestId: requestId(), signal: request.controller.signal });
      const startedAt = elapsedNow();
      const observation = await readBrainstemGrpcStatus(options());
      const finishedAt = elapsedNow();
      const rawLatency = Number.isFinite(startedAt) && Number.isFinite(finishedAt) ? Math.round(finishedAt - startedAt) : null;
      const latencyMs = rawLatency !== null && Number.isFinite(rawLatency) && rawLatency >= 0 && rawLatency < 15000 ? rawLatency : null;
      if (!valid() || request.controller.signal.aborted) return;
      let enriched = observation;
      let partial = false;
      let cycleMotorStartSeq: number | null = null;
      let cycleMotorCommitSeq: number | null = null;
      let cycleMotorEventSeq: number | null = null;
      let cycleMotorObservedAt: string | null = null;
      let cycleMotorObservedAtMs: number | null = null;
      let cycleMotorFresh = false;
      let cycleMotorAccepted = false;
      // The oldest timestamp bounds the whole cycle, including a clock change between reads.
      for (const read of [readBrainstemGrpcProfile, readBrainstemGrpcVoltage, readBrainstemGrpcMotorStatus]) {
        const isMotorRead = read === readBrainstemGrpcMotorStatus;
        let thisMotorStartSeq = 0;
        if (isMotorRead) {
          thisMotorStartSeq = ++motorReadStartSeqRef.current;
          liveMotorStateRef.current = { ...liveMotorStateRef.current, startSeq: thisMotorStartSeq };
        }
        try {
          const result = await read(options());
          if (!valid() || request.controller.signal.aborted) return;
          if ('profile' in result) enriched = { ...enriched, profile: result.profile };
          if ('voltage' in result) enriched = { ...enriched, voltage: result.voltage };
          if ('motors' in result) {
            enriched = { ...enriched, motors: result.motors };
            // Authoritative single-source motor freshness & monotonic acceptance: missing, null,
            // invalid, expired, future, or backward motor timestamps NEVER earn healthy-clear
            // authority while still allowing danger escalation.
            const hasOwnMotorTs = typeof result.observedAt === 'string' && Number.isFinite(Date.parse(result.observedAt));
            const ownMotorObservedAt = hasOwnMotorTs ? result.observedAt : null;
            const ownMotorObservedAtMs = hasOwnMotorTs ? Date.parse(result.observedAt) : null;
            const nowMs = Date.now();
            const parsedEnrichedMs = Date.parse(enriched.observedAt);
            const enrichedAgeMs = Number.isFinite(parsedEnrichedMs) ? nowMs - parsedEnrichedMs : Number.NaN;
            const ownMotorAgeMs = ownMotorObservedAtMs !== null ? nowMs - ownMotorObservedAtMs : Number.NaN;
            const motorFresh = hasOwnMotorTs
              && Number.isFinite(enrichedAgeMs) && enrichedAgeMs >= 0 && enrichedAgeMs < 15_000
              && Number.isFinite(ownMotorAgeMs) && ownMotorAgeMs >= 0 && ownMotorAgeMs < 15_000;
            const motorMonotonic = motorFresh
              && ownMotorObservedAtMs !== null
              && ownMotorObservedAtMs >= maxAcceptedMotorAtMsRef.current;
            const motorAccepted = motorFresh && motorMonotonic;
            if (motorAccepted && ownMotorObservedAtMs !== null) {
              maxAcceptedMotorAtMsRef.current = ownMotorObservedAtMs;
            }
            const maxAcceptedMs = Number.isFinite(maxAcceptedMotorAtMsRef.current) ? maxAcceptedMotorAtMsRef.current : null;
            const thisMotorCommitSeq = ++motorSampleSeqRef.current;
            const thisMotorEventSeq = ++motorEventSeqRef.current;
            cycleMotorStartSeq = thisMotorStartSeq;
            cycleMotorCommitSeq = thisMotorCommitSeq;
            cycleMotorEventSeq = thisMotorEventSeq;
            cycleMotorObservedAt = ownMotorObservedAt;
            cycleMotorObservedAtMs = ownMotorObservedAtMs;
            cycleMotorFresh = motorFresh;
            cycleMotorAccepted = motorAccepted;
            const projectedJoints = projectMotorJointStates(result.motors, enriched.voltage?.values, ownMotorObservedAt ?? undefined);
            liveCycleObservedAtMsRef.current = hasOwnMotorTs && Number.isFinite(parsedEnrichedMs) && ownMotorObservedAtMs !== null
              ? Math.min(parsedEnrichedMs, ownMotorObservedAtMs)
              : ownMotorObservedAtMs;
            liveMotorStateRef.current = {
              startSeq: thisMotorStartSeq,
              commitSeq: thisMotorCommitSeq,
              eventSeq: thisMotorEventSeq,
              motorObservedAt: ownMotorObservedAt,
              motorObservedAtMs: ownMotorObservedAtMs,
              motorFresh,
              motorAccepted,
              maxAcceptedObservedAtMs: maxAcceptedMs,
              joints: projectedJoints,
            };
            // Synchronously notify safety gates BEFORE React schedules/commits setReading so
            // queued control commands never observe stale pre-commit fault/motor state.
            onMotorSnapshotRef.current?.({
              sessionKey: captured.sessionKey,
              joints: projectedJoints,
              motorReadStartSeq: thisMotorStartSeq,
              motorReadCommitSeq: thisMotorCommitSeq,
              motorEventSeq: thisMotorEventSeq,
              motorObservedAt: ownMotorObservedAt,
              motorObservedAtMs: ownMotorObservedAtMs,
              motorFresh,
              motorAccepted,
              maxAcceptedObservedAtMs: maxAcceptedMs,
            });
          }
          if (Date.parse(result.observedAt) < Date.parse(enriched.observedAt)) enriched = { ...enriched, observedAt: result.observedAt };
        } catch (readError) {
          if (!valid() || request.controller.signal.aborted) return;
          partial = true;
          if (isMotorRead) {
            const errEventSeq = ++motorEventSeqRef.current;
            cycleMotorEventSeq = errEventSeq;
            cycleMotorFresh = false;
            cycleMotorAccepted = false;
            const maxAcceptedMs = Number.isFinite(maxAcceptedMotorAtMsRef.current) ? maxAcceptedMotorAtMsRef.current : null;
            // R8-P0-02: If a malformed motor frame carried danger-only safetyMotors extracted by
            // brainstemGrpc before throwing invalid_response, forward them with motorFresh=false,
            // motorAccepted=false so danger still latches while healthy clearing stays forbidden.
            const rawSafetyMotors = readError && typeof readError === 'object' && 'safetyMotors' in readError
              ? (readError as { safetyMotors?: readonly BrainstemGrpcMotorState[] }).safetyMotors
              : undefined;
            const dangerOnlyJoints = Array.isArray(rawSafetyMotors) && rawSafetyMotors.length > 0
              ? projectMotorJointStates(rawSafetyMotors)
              : undefined;
            liveCycleObservedAtMsRef.current = null;
            liveMotorStateRef.current = {
              ...liveMotorStateRef.current,
              eventSeq: errEventSeq,
              joints: undefined,
              motorObservedAt: null,
              motorObservedAtMs: null,
              motorFresh: false,
              motorAccepted: false,
              maxAcceptedObservedAtMs: maxAcceptedMs,
            };
            onMotorSnapshotRef.current?.({
              sessionKey: captured.sessionKey,
              joints: dangerOnlyJoints,
              motorReadStartSeq: thisMotorStartSeq,
              motorReadCommitSeq: motorSampleSeqRef.current,
              motorEventSeq: errEventSeq,
              motorObservedAt: null,
              motorObservedAtMs: null,
              motorFresh: false,
              motorAccepted: false,
              maxAcceptedObservedAtMs: maxAcceptedMs,
            });
          }
        }
      }
      const snapshot = createDirectRobotConnectionSnapshot(captured.endpoint!, enriched);
      if (valid()) {
        setReading({
          owner: captured,
          snapshot,
          motorSampleSeq: snapshot.observation.motors ? cycleMotorCommitSeq : null,
          motorReadStartSeq: snapshot.observation.motors ? cycleMotorStartSeq : null,
          motorEventSeq: cycleMotorEventSeq,
          snapshotLiveEventSeq: cycleMotorEventSeq ?? motorEventSeqRef.current,
          motorObservedAt: snapshot.observation.motors ? cycleMotorObservedAt : null,
          motorObservedAtMs: snapshot.observation.motors ? cycleMotorObservedAtMs : null,
          motorFresh: snapshot.observation.motors ? cycleMotorFresh : false,
          motorAccepted: snapshot.observation.motors ? cycleMotorAccepted : false,
          latencyMs,
          error: partial ? '部分遥测未读取，请刷新重试。' : null,
          refreshing: false,
        });
      }
    } catch {
      if (valid() && !request.controller.signal.aborted) {
        const failEventSeq = ++motorEventSeqRef.current;
        const maxAcceptedMs = Number.isFinite(maxAcceptedMotorAtMsRef.current) ? maxAcceptedMotorAtMsRef.current : null;
        liveCycleObservedAtMsRef.current = null;
        liveMotorStateRef.current = {
          ...liveMotorStateRef.current,
          eventSeq: failEventSeq,
          joints: undefined,
          motorObservedAt: null,
          motorObservedAtMs: null,
          motorFresh: false,
          motorAccepted: false,
          maxAcceptedObservedAtMs: maxAcceptedMs,
        };
        onMotorSnapshotRef.current?.({
          sessionKey: captured.sessionKey,
          joints: undefined,
          motorReadStartSeq: motorReadStartSeqRef.current,
          motorReadCommitSeq: motorSampleSeqRef.current,
          motorEventSeq: failEventSeq,
          motorObservedAt: null,
          motorObservedAtMs: null,
          motorFresh: false,
          motorAccepted: false,
          maxAcceptedObservedAtMs: maxAcceptedMs,
        });
        setReading({
          owner: captured,
          snapshot: null,
          motorSampleSeq: null,
          motorReadStartSeq: null,
          motorEventSeq: failEventSeq,
          snapshotLiveEventSeq: failEventSeq,
          motorObservedAt: null,
          motorObservedAtMs: null,
          motorFresh: false,
          motorAccepted: false,
          latencyMs: null,
          error: '遥测读取失败，请检查连接后重试。',
          refreshing: false,
        });
      }
    } finally {
      if (pending.current === request) pending.current = null;
    }
  };

  useEffect(() => {
    mounted.current = true;
    const lifecycle = AppState.addEventListener('change', () => {
      owner.current = { ...owner.current };
      pending.current?.controller.abort(); pending.current = null;
      presentationCacheRef.current = null;
      maxAcceptedMotorAtMsRef.current = Number.NEGATIVE_INFINITY;
      liveCycleObservedAtMsRef.current = null;
      const bgEventSeq = ++motorEventSeqRef.current;
      liveMotorStateRef.current = {
        ...liveMotorStateRef.current,
        eventSeq: bgEventSeq,
        joints: undefined,
        motorObservedAt: null,
        motorObservedAtMs: null,
        motorFresh: false,
        motorAccepted: false,
        maxAcceptedObservedAtMs: null,
      };
      onMotorSnapshotRef.current?.({
        sessionKey: owner.current.sessionKey,
        joints: undefined,
        motorReadStartSeq: motorReadStartSeqRef.current,
        motorReadCommitSeq: motorSampleSeqRef.current,
        motorEventSeq: bgEventSeq,
        motorObservedAt: null,
        motorObservedAtMs: null,
        motorFresh: false,
        motorAccepted: false,
        maxAcceptedObservedAtMs: null,
      });
      setReading(null); render(value => value + 1);
    });
    return () => { mounted.current = false; lifecycle.remove(); pending.current?.controller.abort(); pending.current = null; };
  }, []);
  useEffect(() => {
    void refresh(false);
    const timer = valid() ? setInterval(() => { void refresh(true); }, 5000) : null;
    return () => {
      if (timer !== null) clearInterval(timer);
      if (pending.current?.owner === captured) { pending.current.controller.abort(); pending.current = null; }
    };
  }, [captured]);
  const current = valid() && reading?.owner === captured ? reading : null;
  const snapshot = current?.snapshot && isDirectRobotConnectionFresh(current.snapshot) ? current.snapshot : null;
  const snapshotLiveEventSeq = snapshot ? (current?.snapshotLiveEventSeq ?? null) : null;
  useEffect(() => {
    if (!snapshot) return;
    const timer = setTimeout(() => {
      if (!valid()) return;
      // Only expire live motor refs and notify latch when no newer motor event has superseded
      // this snapshot (e.g. fresh sample committed before React flushed this effect cleanup).
      const liveStillSameSample = snapshotLiveEventSeq !== null
        && liveMotorStateRef.current.eventSeq === snapshotLiveEventSeq;
      if (liveStillSameSample) {
        const expEventSeq = ++motorEventSeqRef.current;
        const maxAcceptedMs = Number.isFinite(maxAcceptedMotorAtMsRef.current) ? maxAcceptedMotorAtMsRef.current : null;
        liveCycleObservedAtMsRef.current = null;
        liveMotorStateRef.current = {
          ...liveMotorStateRef.current,
          eventSeq: expEventSeq,
          joints: undefined,
          motorObservedAt: null,
          motorObservedAtMs: null,
          motorFresh: false,
          motorAccepted: false,
          maxAcceptedObservedAtMs: maxAcceptedMs,
        };
        onMotorSnapshotRef.current?.({
          sessionKey: captured.sessionKey,
          joints: undefined,
          motorReadStartSeq: motorReadStartSeqRef.current,
          motorReadCommitSeq: motorSampleSeqRef.current,
          motorEventSeq: expEventSeq,
          motorObservedAt: null,
          motorObservedAtMs: null,
          motorFresh: false,
          motorAccepted: false,
          maxAcceptedObservedAtMs: maxAcceptedMs,
        });
        setReading(value => value?.snapshot === snapshot
          ? {
            ...value,
            snapshot: null,
            motorSampleSeq: null,
            motorReadStartSeq: null,
            motorEventSeq: expEventSeq,
            snapshotLiveEventSeq: expEventSeq,
            motorObservedAt: null,
            motorObservedAtMs: null,
            motorFresh: false,
            motorAccepted: false,
            latencyMs: null,
          }
          : value);
      } else {
        setReading(value => value?.snapshot === snapshot
          ? {
            ...value,
            snapshot: null,
            motorSampleSeq: null,
            motorReadStartSeq: null,
            motorObservedAt: null,
            motorObservedAtMs: null,
            motorFresh: false,
            motorAccepted: false,
            latencyMs: null,
          }
          : value);
      }
    }, Math.max(0, Date.parse(snapshot.observation.observedAt) + 15000 - Date.now()));
    return () => clearTimeout(timer);
  }, [snapshot, snapshotLiveEventSeq, captured]);
  const motorSampleSeq = snapshot ? (current?.motorSampleSeq ?? null) : null;
  const motorReadStartSeq = snapshot ? (current?.motorReadStartSeq ?? null) : null;
  const motorEventSeq = snapshot ? (current?.motorEventSeq ?? null) : (current?.motorEventSeq ?? null);
  const motorObservedAt = snapshot ? (current?.motorObservedAt ?? null) : null;
  const motorObservedAtMs = snapshot ? (current?.motorObservedAtMs ?? null) : null;
  const motorStillFreshNow = isMotorTimestampFreshNow(motorObservedAtMs);
  const motorFresh = snapshot ? Boolean(current?.motorFresh && motorStillFreshNow) : false;
  const motorAccepted = snapshot ? Boolean(current?.motorAccepted && motorStillFreshNow) : false;
  const latencyMs = snapshot && typeof current?.latencyMs === 'number' && Number.isFinite(current.latencyMs) && current.latencyMs >= 0
    ? current.latencyMs
    : null;
  let presentation: ReturnType<typeof describeDirectRobotConnection> | null;
  const cachedPresentation = presentationCacheRef.current;
  if (
    cachedPresentation
    && cachedPresentation.snapshot === snapshot
    && cachedPresentation.motorSampleSeq === motorSampleSeq
    && cachedPresentation.motorReadStartSeq === motorReadStartSeq
    && cachedPresentation.motorEventSeq === motorEventSeq
    && cachedPresentation.motorObservedAt === motorObservedAt
    && cachedPresentation.motorFresh === motorFresh
    && cachedPresentation.motorAccepted === motorAccepted
    && cachedPresentation.latencyMs === latencyMs
  ) {
    presentation = cachedPresentation.presentation;
  } else {
    const basePresentation = snapshot ? describeDirectRobotConnection(snapshot) : null;
    presentation = basePresentation
      ? {
        ...basePresentation,
        runtimeState: {
          ...basePresentation.runtimeState,
          ...(motorObservedAt ? { motorTelemetryObservedAt: motorObservedAt } : {}),
          ...(motorSampleSeq !== null ? { motorTelemetrySeq: motorSampleSeq } : {}),
          ...(motorReadStartSeq !== null ? { motorTelemetryStartSeq: motorReadStartSeq } : {}),
          ...(motorEventSeq !== null ? { motorTelemetryEventSeq: motorEventSeq } : {}),
          ...(snapshot?.observation.motors ? { motorTelemetryFresh: motorFresh, motorTelemetryAccepted: motorAccepted } : {}),
          ...(latencyMs !== null ? { robotLinkLatencyMs: latencyMs } : {}),
        },
      }
      : null;
    presentationCacheRef.current = {
      snapshot, motorSampleSeq, motorReadStartSeq, motorEventSeq, motorObservedAt, motorFresh, motorAccepted, latencyMs, presentation,
    };
  }
  const getLiveMotorTelemetryStateRef = useRef((): LiveBrainstemMotorTelemetryState => {
    const cur = liveMotorStateRef.current;
    if (!cur.motorFresh && !cur.motorAccepted) return cur;
    const nowMs = Date.now();
    const motorFreshNow = isMotorTimestampFreshNow(cur.motorObservedAtMs, nowMs);
    const cycleTs = liveCycleObservedAtMsRef.current;
    const cycleFreshNow = cycleTs === null || isMotorTimestampFreshNow(cycleTs, nowMs);
    if (motorFreshNow && cycleFreshNow) return cur;
    return {
      ...cur,
      motorFresh: false,
      motorAccepted: false,
    };
  });
  return {
    snapshot, presentation,
    motorEventSeq,
    motorObservedAtMs,
    motorFresh,
    motorAccepted,
    error: current?.error ?? null,
    refreshing: Boolean(current?.refreshing || (valid() && pending.current?.owner === captured)),
    refresh,
    getLiveMotorTelemetryState: getLiveMotorTelemetryStateRef.current,
  };
}
