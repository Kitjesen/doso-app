import type { BrainstemGrpcEndpoint } from '../../services/brainstemGrpc';
import type { BrainstemControlSession } from './brainstemControlSession';

type Target = Readonly<{ endpoint: BrainstemGrpcEndpoint; principal: string }>;
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000];
const transient = (code: string | null) => code === 'unavailable' || code === 'timeout';
const lifecycleInterrupted = (code: string | null) => code === 'background' || code === 'cancelled';
const key = (target: Target) => JSON.stringify([target.endpoint.host, target.endpoint.port,
  target.endpoint.transport ?? 'tls', target.endpoint.clientIdentityAlias ?? '', target.principal]);

/** Reopens status channels only; native open cannot enable motors or acquire a lease. */
export class BrainstemConnectionRecovery {
  private target: Target | null = null;
  private lastManualTarget: Target | null = null;
  private active = true;
  private available = true;
  private automaticEnabled = true;
  private paused = false;
  private generation = 0;
  private autoGeneration = 0;
  private attempts = 0;
  private nextAt: number | null = null;
  private initialAttempt = false;
  private running: Promise<boolean> | null = null;
  private connectOp: number | null = null;
  private selectedKey: string | null = null;
  private suppressedKey: string | null = null;
  private blocked = false;
  private retryOpenBusy = false;
  private readonly session: BrainstemControlSession;
  private readonly now: () => number;
  private readonly onConnected: (endpoint: BrainstemGrpcEndpoint, principal: string) => void;
  private readonly canAutomaticConnect: (endpoint: BrainstemGrpcEndpoint) => boolean;

  constructor(session: BrainstemControlSession, now: () => number,
    onConnected: (endpoint: BrainstemGrpcEndpoint, principal: string) => void = () => {},
    canAutomaticConnect: (endpoint: BrainstemGrpcEndpoint) => boolean = () => true) {
    this.session = session; this.now = now; this.onConnected = onConnected; this.canAutomaticConnect = canAutomaticConnect;
  }

  private retryableFailure() {
    const code = this.session.state.failureCode;
    // Native open may briefly share its admission gate with an existing telemetry read.
    return transient(code) || code === 'busy' && this.retryOpenBusy;
  }

  private blocksAutomaticRetry(code: string | null) {
    return !!code && !this.retryableFailure() && !lifecycleInterrupted(code);
  }

  get reconnecting() {
    return !!this.target && this.connectOp === null && this.active && this.available && this.automaticEnabled && this.canAutomaticConnect(this.target.endpoint) && !this.paused && !this.blocked && !this.session.state.connected
      && this.attempts < RETRY_DELAYS_MS.length && this.session.canReconnectAfterFailure
      && (this.initialAttempt || this.retryableFailure());
  }

  restore(endpoint: BrainstemGrpcEndpoint, principal: string) {
    const target = { endpoint: { ...endpoint }, principal };
    const targetKey = key(target);
    if (this.suppressedKey === targetKey) return;
    if (this.target && key(this.target) === targetKey && !this.paused) return;
    this.generation++; this.target = target; this.lastManualTarget = null; this.paused = false;
    if (this.selectedKey !== targetKey) { this.blocked = false; this.retryOpenBusy = false; }
    this.selectedKey = targetKey;
    this.attempts = 0; this.nextAt = this.now(); this.initialAttempt = true;
    void this.session.disconnect();
  }

  private opened(target: Target) {
    this.attempts = 0; this.nextAt = null; this.initialAttempt = false; this.retryOpenBusy = false; this.blocked = false;
    try { this.onConnected({ ...target.endpoint }, target.principal); } catch { /* Persistence cannot break a verified channel. */ }
  }

  async connect(endpoint: BrainstemGrpcEndpoint, principal: string): Promise<boolean> {
    const generation = ++this.generation;
    const target = { endpoint: { ...endpoint }, principal };
    const targetKey = key(target);
    this.connectOp = generation;
    this.paused = false; this.initialAttempt = false;
    if (this.suppressedKey === targetKey) this.suppressedKey = null;
    this.blocked = false; this.retryOpenBusy = false;
    try {
      await this.session.disconnect();
      if (this.running) await this.running;
      if (generation !== this.generation || !this.active || !this.available || this.paused) return false;
      const running = this.session.connect(target.endpoint, principal);
      this.running = running;
      try {
        const connected = await running;
        if (generation !== this.generation || !this.active || !this.available || this.paused) {
          if (connected) void this.session.disconnect();
          return false;
        }
        if (connected) {
          this.target = target;
          this.selectedKey = targetKey;
          this.lastManualTarget = null;
          this.suppressedKey = null;
          this.opened(target);
        } else if (!this.target) {
          // Cold connect failed with no previously active robot: remember only for explicit
          // manualReconnect() with no fallback, never for automatic background tick().
          this.lastManualTarget = target;
        }
        return connected;
      } finally { if (this.running === running) this.running = null; }
    } finally { if (this.connectOp === generation) this.connectOp = null; }
  }

  /**
   * Automatic endpoint reacquire (e.g. SSID/network migration).
   * Strictly obeys `canReconnectAfterFailure` so an unconfirmed stop lock on the previous robot
   * can never be silently bypassed by automatic reconnection.
   */
  async autoConnect(
    endpoint: BrainstemGrpcEndpoint,
    principal: string,
    options?: { allowWhileAutoPaused?: boolean; verifiedTarget?: boolean },
  ): Promise<boolean> {
    const canConnectTarget = (targetEndpoint: BrainstemGrpcEndpoint) => (
      options?.verifiedTarget === true || this.canAutomaticConnect(targetEndpoint)
    );
    const autoAllowed = options?.allowWhileAutoPaused === true
      ? canConnectTarget(endpoint)
      : (this.automaticEnabled && canConnectTarget(endpoint));
    if (!this.active || !this.available || !autoAllowed || this.paused || !this.session.canReconnectAfterFailure) {
      return false;
    }
    const generation = ++this.generation;
    const autoGeneration = this.autoGeneration;
    const target = { endpoint: { ...endpoint }, principal };
    const targetKey = key(target);
    this.connectOp = generation;
    this.initialAttempt = false;
    this.blocked = false; this.retryOpenBusy = false;
    try {
      await this.session.disconnect();
      if (this.running) await this.running;
      const stillAllowed = options?.allowWhileAutoPaused === true
        ? canConnectTarget(target.endpoint)
        : (this.automaticEnabled && autoGeneration === this.autoGeneration && canConnectTarget(target.endpoint));
      if (generation !== this.generation || !this.active || !this.available || !stillAllowed || this.paused
        || !this.session.canReconnectAfterFailure) {
        return false;
      }
      const running = this.session.connect(target.endpoint, principal, true);
      this.running = running;
      try {
        const connected = await running;
        const postAllowed = options?.allowWhileAutoPaused === true
          ? canConnectTarget(target.endpoint)
          : (this.automaticEnabled && autoGeneration === this.autoGeneration && canConnectTarget(target.endpoint));
        if (generation !== this.generation || !this.active || !this.available || !postAllowed || this.paused) {
          if (connected) void this.session.disconnect();
          return false;
        }
        if (connected) {
          this.target = target;
          this.selectedKey = targetKey;
          this.lastManualTarget = null;
          this.suppressedKey = null;
          this.opened(target);
        }
        return connected;
      } finally { if (this.running === running) this.running = null; }
    } finally { if (this.connectOp === generation) this.connectOp = null; }
  }

  async tick(): Promise<void> {
    if (this.connectOp !== null) return;
    if (this.blocksAutomaticRetry(this.session.state.failureCode)) this.blocked = true;
    if (!this.reconnecting || this.running || !this.target) return;
    const at = this.now();
    if (!Number.isFinite(at)) return;
    if (this.nextAt === null) { this.nextAt = at + RETRY_DELAYS_MS[this.attempts]; return; }
    if (at < this.nextAt) return;
    const target = this.target, generation = this.generation, autoGeneration = this.autoGeneration;
    this.attempts++; this.initialAttempt = false;
    this.retryOpenBusy = true;
    const running = this.session.connect(target.endpoint, target.principal, true);
    this.running = running;
    try {
      const connected = await running;
      if (
        generation !== this.generation
        || autoGeneration !== this.autoGeneration
        || !this.active
        || !this.available
        || !this.automaticEnabled
        || !this.canAutomaticConnect(target.endpoint)
        || this.paused
      ) {
        if (connected) void this.session.disconnect();
        return;
      }
      if (connected) this.opened(target);
      else {
        this.retryOpenBusy = this.session.state.failureCode === 'busy';
        if (this.blocksAutomaticRetry(this.session.state.failureCode)) this.blocked = true;
        this.nextAt = this.now() + (RETRY_DELAYS_MS[this.attempts] ?? RETRY_DELAYS_MS.at(-1)!);
      }
    } finally { if (this.running === running) this.running = null; }
  }

  setActive(active: boolean) {
    if (this.active === active) return;
    this.active = active; this.generation++;
    if (!active) {
      if (this.blocksAutomaticRetry(this.session.state.failureCode)) this.blocked = true;
      void this.session.disconnect(); return;
    }
    this.paused = false; this.attempts = 0; this.nextAt = this.now(); this.initialAttempt = true;
  }

  setAvailable(available: boolean) {
    if (this.available === available) return;
    this.available = available; this.generation++;
    if (!available) {
      if (this.blocksAutomaticRetry(this.session.state.failureCode)) this.blocked = true;
      void this.session.disconnect(); return;
    }
    this.paused = false; this.attempts = 0; this.nextAt = this.now(); this.initialAttempt = true;
  }

  setAutomaticEnabled(enabled: boolean) {
    if (this.automaticEnabled === enabled) return;
    this.automaticEnabled = enabled;
    this.autoGeneration++;
    if (!enabled) {
      if (this.blocksAutomaticRetry(this.session.state.failureCode)) this.blocked = true;
      this.nextAt = null;
      this.initialAttempt = false;
      // Only abort an in-flight automatic tick() open; never invalidate or disconnect a live session or explicit manual connect().
      if (!this.session.state.connected && this.connectOp === null && this.running) {
        void this.session.disconnect();
      }
      return;
    }
    this.paused = false; this.attempts = 0;
    if (!this.session.state.connected) {
      this.nextAt = this.now(); this.initialAttempt = true;
    }
  }

  suspend(): Promise<void> {
    this.generation++; this.paused = true;
    if (this.blocksAutomaticRetry(this.session.state.failureCode)) this.blocked = true;
    return this.session.disconnect();
  }

  retryNow() {
    if (!this.target || this.connectOp !== null || !this.active || !this.available || !this.automaticEnabled || !this.canAutomaticConnect(this.target.endpoint) || this.paused
      || this.blocked || this.session.state.connected || !this.session.canReconnectAfterFailure || this.running) {
      return;
    }
    this.attempts = 0;
    this.nextAt = this.now();
    this.initialAttempt = true;
    this.retryOpenBusy = false;
    void this.tick();
  }

  /** Explicit operator-confirmed manual reconnect (permitted after stop_unconfirmed once the operator checks the robot). */
  manualReconnect(fallbackEndpoint?: BrainstemGrpcEndpoint | null, fallbackPrincipal = ''): Promise<boolean> {
    const chosen = this.target
      ?? (fallbackEndpoint ? { endpoint: { ...fallbackEndpoint }, principal: fallbackPrincipal } : this.lastManualTarget);
    if (!chosen || this.connectOp !== null || !this.active || !this.available || this.session.state.connected || this.running) {
      return Promise.resolve(false);
    }
    return this.connect(chosen.endpoint, chosen.principal);
  }

  disconnect(): Promise<void> {
    this.generation++; this.target = null; this.lastManualTarget = null; this.initialAttempt = false; this.nextAt = null;
    this.retryOpenBusy = false;
    this.suppressedKey = this.selectedKey;
    return this.session.disconnect();
  }
}
