import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { g20Input } from '../../services/g20Input';
import { beginG20Calibration, createStandardG20Calibration, detectG20PresetHazards, G20_INPUT_MAX_AGE_MS, isG20AutoControllable, isG20Calibrated, isG20StopButtonPressed, learnG20Axis, learnG20Button,
  parseG20Sample, projectG20Input, type G20Axis, type G20ButtonAction, type G20Calibration, type G20Frame, type G20Sample } from './g20InputModel';

export type G20InputEvent = Readonly<{ sample: G20Sample | null; frame: G20Frame | null; supersededStop?: boolean }>;
/** Must exceed native CONNECT_TIMEOUT_MS (1500ms) + INITIAL_SETTINGS_TIMEOUT_MS (2300ms) + 4 serial GETs (4 * 300ms) = 5000ms. */
export const G20_STARTUP_TIMEOUT_MS = 5200;
type Snapshot = Readonly<{
  status: string; reading: boolean; available: boolean; message: string | null;
  sample: G20Sample | null; calibration: G20Calibration | null; calibrating: boolean;
  backgroundPaused: boolean;
}>;
const initial = (): Snapshot => ({ status: 'stopped', reading: false, available: g20Input.available,
  message: null, sample: null, calibration: null, calibrating: false, backgroundPaused: false });
let requestSequence = 0;

function inputFailureMessage(reason: unknown): string {
  switch (reason) {
    case 'connect_timeout': return '连接 G20 输入服务超时，请重新读取';
    case 'read_timeout': return '读取 G20 通道超时，请重新读取';
    case 'read_failed': return '读取 G20 输入失败，请重新读取';
    case 'sdk_unavailable': return 'G20 输入 SDK 不可用，请检查安装包';
    case 'unsupported_device': return '当前设备未被识别为 G20';
    case 'unsupported_abi': return '当前设备架构不支持 G20 输入 SDK';
    case 'rc_connect_failed': return '无法连接 G20 输入服务，请重新读取';
    case 'disconnected': return 'G20 输入连接已断开，请重新读取';
    case 'configuration_unavailable': return '无法读取 G20 通道配置，请重新读取';
    case 'configuration_changed': return 'G20 通道配置已变化，请重新校验';
    case 'invalid_channels': return 'G20 通道数据无效，请重新读取';
    case 'background': return 'G20 输入已暂停，请在应用前台重新读取';
    case 'destroyed': return 'G20 输入模块已停止，请重新进入控制页';
    default: return '无法读取 G20 输入，请检查安装包与设备';
  }
}

const G20_CALIBRATION_STORAGE_KEY = 'doso.g20.calibration.v1';

type PersistedG20Calibration = Pick<G20Calibration, 'configuration' | 'baseline' | 'axes' | 'buttons'>;

function sampleSignature(sample: G20Sample): string {
  return JSON.stringify([sample.controlMode, [...(sample.channelSettings ?? [])].sort((a, b) => a.channelIndex - b.channelIndex)]);
}

function normalizePersistedCalibration(raw: unknown): PersistedG20Calibration | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.configuration !== 'string' || !Array.isArray(obj.baseline) || obj.baseline.length !== 16) return null;
  if (!obj.axes || typeof obj.axes !== 'object' || Array.isArray(obj.axes)) return null;
  if (!obj.buttons || typeof obj.buttons !== 'object' || Array.isArray(obj.buttons)) return null;
  const candidate: G20Calibration = {
    generation: 1,
    requestId: 'persisted',
    configuration: obj.configuration,
    baseline: obj.baseline as number[],
    axes: obj.axes as G20Calibration['axes'],
    buttons: obj.buttons as G20Calibration['buttons'],
  };
  return isG20Calibrated(candidate)
    ? { configuration: candidate.configuration, baseline: candidate.baseline, axes: candidate.axes, buttons: candidate.buttons }
    : null;
}

type PersistedCalibrationLoadResult =
  | Readonly<{ status: 'loaded'; calibration: PersistedG20Calibration }>
  | Readonly<{ status: 'absent' }>
  | Readonly<{ status: 'error' }>;

async function loadPersistedG20Calibration(): Promise<PersistedCalibrationLoadResult> {
  let store: typeof import('expo-secure-store');
  try {
    store = await import('expo-secure-store');
  } catch {
    // Fail closed when SecureStore cannot be imported so auto-preset never silently
    // overwrites an unreadable persisted user calibration.
    return { status: 'error' };
  }
  if (typeof store.getItemAsync !== 'function') {
    return { status: 'error' };
  }
  try {
    const raw = await store.getItemAsync(G20_CALIBRATION_STORAGE_KEY);
    if (raw === null || raw === undefined) return { status: 'absent' };
    const normalized = normalizePersistedCalibration(JSON.parse(raw));
    // Treat unparseable/invalid persisted data as error rather than absent so auto-preset never
    // silently overwrites a previously stored user calibration.
    return normalized ? { status: 'loaded', calibration: normalized } : { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

async function savePersistedG20Calibration(calibration: PersistedG20Calibration | null): Promise<void> {
  try {
    const store = await import('expo-secure-store');
    if (!calibration) {
      await store.deleteItemAsync(G20_CALIBRATION_STORAGE_KEY);
    } else {
      await store.setItemAsync(G20_CALIBRATION_STORAGE_KEY, JSON.stringify(calibration));
    }
  } catch {
    /* Non-fatal in headless tests or unsupported runtimes. */
  }
}

/** Local input observation never acquires control or writes remote-controller settings. */
export function useG20Input(active: boolean, options?: {
  autoStart?: boolean;
  autoApplyStandardPreset?: boolean;
  /** Skip 10 Hz React snapshot renders unless live UI inspection (calibration panel) is active. */
  idleUiQuiet?: boolean;
}) {
  const autoStart = options?.autoStart === true;
  const autoApplyStandardPreset = options?.autoApplyStandardPreset === true;
  const idleUiQuiet = options?.idleUiQuiet === true;
  const [snapshot, setSnapshot] = useState<Snapshot>(initial);
  const state = useRef(snapshot);
  const savedCalibrationRef = useRef<PersistedG20Calibration | null>(null);
  const savedCalibrationStatusRef = useRef<'loading' | 'absent' | 'loaded' | 'error'>('loading');
  const calibrationMutationGenRef = useRef(0);
  const autoStartRef = useRef(autoStart);
  autoStartRef.current = autoStart;
  const autoPresetRef = useRef(autoApplyStandardPreset);
  autoPresetRef.current = autoApplyStandardPreset;
  const autoPresetClearedRef = useRef(false);
  const autoStartSuppressedRef = useRef(false);
  const permanentFailureRef = useRef(false);
  const backgroundPausedRef = useRef(false);
  const lastStopPressedRef = useRef(false);
  const liveUiSyncRef = useRef(!idleUiQuiet);
  const [hasSavedCalibration, setHasSavedCalibration] = useState(false);
  const lastUiAt = useRef(-Infinity);
  const live = useRef(active);
  live.current = active;
  const owner = useRef<{ requestId: string; generation: number | null; sequence: number; observedAt: number; observation: boolean; beginCalibration: boolean } | null>(null);
  const listeners = useRef(new Set<(event: G20InputEvent) => void>());
  useEffect(() => {
    let mounted = true;
    const loadGen = calibrationMutationGenRef.current;
    void loadPersistedG20Calibration().then(result => {
      if (!mounted || calibrationMutationGenRef.current !== loadGen) return;
      savedCalibrationStatusRef.current = result.status;
      if (result.status !== 'loaded') return;
      savedCalibrationRef.current = result.calibration;
      setHasSavedCalibration(true);
    });
    return () => { mounted = false; };
  }, []);
  const timing = useRef<{ count: number; first: number; last: number; maxGap: number } | null>(null);
  const foregroundRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const foregroundRetryCountRef = useRef(0);
  const clearForegroundRetry = useCallback((resetCount = false) => {
    if (foregroundRetryTimerRef.current) {
      clearTimeout(foregroundRetryTimerRef.current);
      foregroundRetryTimerRef.current = null;
    }
    if (resetCount) foregroundRetryCountRef.current = 0;
  }, []);
  const reportTiming = useCallback(() => {
    const measured = timing.current; timing.current = null;
    if (!measured) return;
    const span = measured.last - measured.first;
    try { console.info(`DOSO_G20_JS_TIMING samples=${measured.count} spanMs=${span.toFixed(2)} hz=${measured.count > 1 && span > 0 ? ((measured.count - 1) * 1000 / span).toFixed(2) : '-1'} maxGapMs=${measured.maxGap.toFixed(2)}`); }
    catch { /* Timing diagnostics must not delay input revocation. */ }
  }, []);
  const publish = useCallback((next: Snapshot, updateUi = true) => {
    state.current = next;
    if (updateUi) { lastUiAt.current = performance.now(); setSnapshot(next); }
  }, []);
  const emit = useCallback((sample: G20Sample | null, frame: G20Frame | null, supersededStop = false) => {
    for (const listener of listeners.current) {
      listener(supersededStop ? { sample, frame, supersededStop: true } : { sample, frame });
    }
  }, []);
  const stopInternal = useCallback((userInitiated: boolean, clearError = false, backgroundPaused = false) => {
    if (userInitiated) {
      autoStartSuppressedRef.current = true;
      backgroundPausedRef.current = false;
      clearForegroundRetry(true);
    } else if (!backgroundPaused) {
      backgroundPausedRef.current = false;
      clearForegroundRetry(true);
    }
    lastStopPressedRef.current = false;
    reportTiming();
    owner.current = null;
    emit(null, null);
    publish(!clearError && state.current.status === 'error'
      ? { ...initial(), status: 'error', message: state.current.message, backgroundPaused: false }
      : { ...initial(), backgroundPaused });
    void g20Input.stop();
  }, [clearForegroundRetry, emit, publish, reportTiming]);
  const pauseForBackground = useCallback(() => {
    backgroundPausedRef.current = true;
    stopInternal(false, true, true);
  }, [stopInternal]);
  const stop = useCallback(() => stopInternal(true), [stopInternal]);
  const fail = useCallback((message: string, permanent = false) => {
    if (permanent) permanentFailureRef.current = true;
    backgroundPausedRef.current = false;
    clearForegroundRetry(true);
    lastStopPressedRef.current = false;
    reportTiming();
    owner.current = null;
    emit(null, null);
    publish({ ...state.current, reading: false, calibration: null, calibrating: false, status: 'error', message, backgroundPaused: false });
    void g20Input.stop();
  }, [clearForegroundRetry, emit, publish, reportTiming]);
  const freshSample = useCallback(() => {
    if (owner.current?.observation) throw Error('当前仅观察通道，实体控制未开放');
    const sample = state.current.sample;
    if (!live.current || AppState.currentState !== 'active' || !owner.current || !sample
      || sample.requestId !== owner.current.requestId || !g20Input.isFresh(sample.generation, sample.sequence)) throw Error('请先读取最新输入');
    return sample;
  }, []);
  const beginReadingRef = useRef<(observation: boolean, beginCalibration?: boolean) => void>(() => {});
  const scheduleForegroundResumeRetry = useCallback(() => {
    if (!live.current || !autoStartRef.current || autoStartSuppressedRef.current || permanentFailureRef.current) return;
    if (AppState.currentState !== 'active' || owner.current) return;
    if (foregroundRetryTimerRef.current) return;
    const retryDelaysMs = [150, 300, 600, 1000, 1500] as const;
    const attempt = foregroundRetryCountRef.current;
    if (attempt >= retryDelaysMs.length) return;
    foregroundRetryCountRef.current = attempt + 1;
    foregroundRetryTimerRef.current = setTimeout(() => {
      foregroundRetryTimerRef.current = null;
      if (
        !live.current
        || !backgroundPausedRef.current
        || !autoStartRef.current
        || autoStartSuppressedRef.current
        || permanentFailureRef.current
        || owner.current
        || AppState.currentState !== 'active'
        || !g20Input.available
        || state.current.status !== 'stopped'
      ) {
        return;
      }
      beginReadingRef.current(false);
    }, retryDelaysMs[attempt]);
  }, []);
  const beginReading = useCallback((observation: boolean, beginCalibration = false) => {
    if (!live.current || AppState.currentState !== 'active' || owner.current) return;
    clearForegroundRetry(false);
    backgroundPausedRef.current = false;
    lastStopPressedRef.current = false;
    const requestId = `g20-${++requestSequence}`;
    const request = { requestId, generation: null as number | null, sequence: 0, observedAt: performance.now(), observation, beginCalibration };
    owner.current = request;
    emit(null, null);
    publish({ ...initial(), status: 'starting', backgroundPaused: false });
    void (observation ? g20Input.observe(requestId) : g20Input.start(requestId)).then(result => {
      if (owner.current !== request || !live.current) return;
      if (result.status === 'stopped' && result.reason === 'background'
        && (result.requestId === requestId || result.requestId === null || result.requestId === undefined)) {
        pauseForBackground();
        // Reverse foreground race: RN AppState is already 'active' while native OnActivityEntersForeground
        // has not settled yet. Schedule a bounded retry (also accelerated immediately by native foreground event).
        if (!observation && AppState.currentState === 'active') {
          scheduleForegroundResumeRetry();
        }
        return;
      }
      if (result.requestId !== requestId || !Number.isSafeInteger(result.generation) || result.generation < 1) {
        if (result.requestId === requestId && result.status === 'stopped' && result.reason === 'destroyed') {
          fail(inputFailureMessage('destroyed'));
          return;
        }
        fail('输入会话不匹配');
        return;
      }
      if (request.generation !== null && request.generation !== result.generation) { fail('输入会话不匹配'); return; }
      request.generation = result.generation;
      if (result.status === 'error' || result.status === 'unavailable' || result.status === 'stopped') {
        const permanent = result.reason === 'unsupported_device' || result.reason === 'unsupported_abi' || result.reason === 'sdk_unavailable';
        fail(inputFailureMessage(result.reason), permanent);
      } else {
        clearForegroundRetry(true);
      }
    }, () => { if (owner.current === request) fail(observation && !g20Input.observationAvailable
      ? '请升级安装包以读取 G20 通道' : '无法读取 G20 输入，请检查安装包与设备'); });
  }, [clearForegroundRetry, emit, fail, pauseForBackground, publish, scheduleForegroundResumeRetry]);
  beginReadingRef.current = beginReading;
  const start = useCallback(() => {
    autoStartSuppressedRef.current = false;
    permanentFailureRef.current = false;
    beginReading(false);
  }, [beginReading]);
  const observe = useCallback(() => beginReading(true), [beginReading]);
  const setLiveUiSync = useCallback((enabled: boolean) => {
    const next = !idleUiQuiet || enabled;
    if (liveUiSyncRef.current === next) return;
    liveUiSyncRef.current = next;
    if (next) publish(state.current, true);
  }, [idleUiQuiet, publish]);
  useEffect(() => {
    const consumeSample = (value: unknown) => {
      const request = owner.current;
      if (!request || !live.current || AppState.currentState !== 'active') return;
      const useLatestObservation = request.observation && g20Input.latestObservationAvailable;
      const sample = parseG20Sample(useLatestObservation ? g20Input.latestObservation(request.requestId) : value);
      if (!sample || sample.requestId !== request.requestId) return;
      if (request.observation && (sample.configurationReady || sample.channelSettings !== null || sample.controlMode !== null)) {
        fail('通道观察状态无效，请重新读取'); return;
      }
      if (request.generation !== null && sample.generation !== request.generation || sample.sequence <= request.sequence) return;
      if (!useLatestObservation) {
        const freshness = typeof g20Input.checkFreshness === 'function'
          ? g20Input.checkFreshness(sample.generation, sample.sequence)
          : (g20Input.isFresh(sample.generation, sample.sequence) ? 'fresh' : 'stale');
        if (freshness !== 'fresh') {
          if (request.observation) return;
          // Drop motion on frames already superseded by a newer fresh native sample without killing
          // the session — BUT preserve any physical STOP press edge so short STOP presses are never lost.
          // Never advance request.observedAt here so the 150ms stall watchdog remains strict.
          if (freshness === 'superseded') {
            const activeCalibration = state.current.calibration;
            const stopPressed = !state.current.calibrating && Boolean(activeCalibration)
              && isG20StopButtonPressed(activeCalibration, sample);
            if (stopPressed || lastStopPressedRef.current) {
              lastStopPressedRef.current = stopPressed;
              request.generation = sample.generation;
              request.sequence = sample.sequence;
              emit(sample, {
                vector: { leftX: 0, leftY: 0, rightX: 0, rightY: 0 },
                pressed: stopPressed ? ['stop'] : [],
                neutral: false,
              }, true);
            }
            return;
          }
          if (request.sequence === 0 && state.current.status === 'starting' && !state.current.reading) return;
          fail('G20 当前采样已失效，请重新读取'); return;
        }
      }
      request.generation = sample.generation; request.sequence = sample.sequence;
      const at = performance.now();
      const previous = timing.current;
      if (Number.isFinite(at) && at >= 0) timing.current = previous && at >= previous.last
        ? { count: previous.count + 1, first: previous.first, last: at, maxGap: Math.max(previous.maxGap, at - previous.last) }
        : { count: 1, first: at, last: at, maxGap: 0 };
      let calibration = state.current.calibration;
      let message: string | null = request.observation ? '仅观察通道，实体控制未开放' : sample.configurationReady ? null : '通道配置未读取';
      let frame: G20Frame | null = null;
      let beginCalibration = false;
      if (request.beginCalibration) {
        request.beginCalibration = false;
        try { calibration = beginG20Calibration(sample); beginCalibration = true; }
        catch { fail('无法验证通道配置，请重新校验'); return; }
      } else if (!request.observation && !calibration && !state.current.calibrating && sample.configurationReady) {
        if (savedCalibrationRef.current) {
          const saved = savedCalibrationRef.current;
          if (saved.configuration === sampleSignature(sample)) {
            const rebound: G20Calibration = {
              generation: sample.generation,
              requestId: sample.requestId,
              configuration: saved.configuration,
              baseline: saved.baseline,
              axes: saved.axes,
              buttons: saved.buttons,
            };
            try {
              const checkFrame = projectG20Input(rebound, sample);
              if (checkFrame.neutral) {
                calibration = rebound;
                frame = checkFrame;
              }
            } catch { /* Hardware configuration or rest state changed; keep awaiting manual calibration. */ }
          }
        } else if (savedCalibrationStatusRef.current === 'absent' && autoPresetRef.current && !autoPresetClearedRef.current) {
          const hazard = detectG20PresetHazards(sample);
          if (hazard.ok) {
            try {
              const preset = createStandardG20Calibration(sample);
              const checkFrame = projectG20Input(preset, sample);
              if (checkFrame.neutral) {
                calibration = preset;
                frame = checkFrame;
                const saved: PersistedG20Calibration = {
                  configuration: preset.configuration,
                  baseline: preset.baseline,
                  axes: preset.axes,
                  buttons: preset.buttons,
                };
                calibrationMutationGenRef.current += 1;
                savedCalibrationStatusRef.current = 'loaded';
                savedCalibrationRef.current = saved;
                setHasSavedCalibration(true);
                void savePersistedG20Calibration(saved);
              }
            } catch { /* Fall back to explicit calibration when hardware settings differ. */ }
          } else if (hazard.reason) {
            message = hazard.reason;
          }
        }
      }
      if (calibration && isG20Calibrated(calibration)) {
        try {
          frame = projectG20Input(calibration, sample);
        } catch (error) {
          if (error && typeof error === 'object' && 'ambiguousButton' in error) {
            // Do not destroy a valid calibration during a transient non-stop button transition,
            // and keep the mapped stop button independently reachable with zero motion.
            message = '按键状态不明确，请松开按键';
            if (isG20StopButtonPressed(calibration, sample)) {
              frame = {
                vector: { leftX: 0, leftY: 0, rightX: 0, rightY: 0 },
                pressed: ['stop'],
                neutral: false,
              };
            }
          } else {
            calibration = null;
            message = '输入配置已变化，请重新校验';
          }
        }
      }
      const calibrating = calibration ? beginCalibration || state.current.calibrating : false;
      // Control subscribers receive every sample; skip 10 Hz root React renders unless calibration/inspector UI is visible.
      const updateUi = !state.current.reading || calibration !== state.current.calibration
        || message !== state.current.message || calibrating !== state.current.calibrating
        || ((liveUiSyncRef.current || calibrating) && at - lastUiAt.current >= 100);
      lastStopPressedRef.current = !calibrating && Boolean(frame?.pressed.includes('stop'));
      clearForegroundRetry(true);
      publish({ ...state.current, status: 'reading', reading: true, sample, calibration, calibrating, message, backgroundPaused: false }, updateUi);
      emit(sample, calibrating ? null : frame);
      // Only renew the 150ms watchdog if this sample is STILL fresh after dispatching to subscribers
      // (a frame superseded between hook check and ControlScreen check must never extend liveness).
      const stillFreshAfterDispatch = useLatestObservation || (
        typeof g20Input.checkFreshness === 'function'
          ? g20Input.checkFreshness(sample.generation, sample.sequence) === 'fresh'
          : g20Input.isFresh(sample.generation, sample.sequence)
      );
      if (stillFreshAfterDispatch && owner.current === request) {
        request.observedAt = performance.now();
      }
    };
    const sampleSubscription = g20Input.subscribe('onSample', consumeSample);
    const stateSubscription = g20Input.subscribe('onState', value => {
      if (!value || typeof value !== 'object') return;
      const next = value as Record<string, unknown>;
      if (next.status === 'foreground') {
        if (
          backgroundPausedRef.current
          && live.current
          && autoStartRef.current
          && g20Input.available
          && !owner.current
          && !autoStartSuppressedRef.current
          && !permanentFailureRef.current
          && state.current.status === 'stopped'
          && AppState.currentState === 'active'
        ) {
          clearForegroundRetry(true);
          beginReading(false);
        }
        return;
      }
      const request = owner.current;
      if (!request) return;
      if (next.requestId !== request.requestId) return;
      if (next.status === 'stopped' && next.reason === 'background') {
        // Native OnActivityEntersBackground can fire before RN AppState transitions; treat as a
        // normal background pause so returning to foreground resumes reading cleanly instead of error.
        pauseForBackground();
        return;
      }
      if (next.status === 'error' || next.status === 'unavailable' || next.status === 'stopped') {
        const permanent = next.reason === 'unsupported_device' || next.reason === 'unsupported_abi' || next.reason === 'sdk_unavailable';
        fail(inputFailureMessage(next.reason), permanent);
      }
    });
    const lifecycle = AppState.addEventListener('change', next => {
      if (next !== 'active') {
        clearForegroundRetry(true);
        if (owner.current) pauseForBackground();
      } else if (backgroundPausedRef.current && live.current && autoStartRef.current && g20Input.available
        && !owner.current && !autoStartSuppressedRef.current && !permanentFailureRef.current
        && state.current.status === 'stopped') {
        clearForegroundRetry(true);
        beginReading(false);
      }
    });
    const watchdog = setInterval(() => {
      const request = owner.current;
      if (!request) return;
      // Observation liveness comes from the native slot, not delivery order of JS notifications.
      if (request.observation && g20Input.latestObservationAvailable) consumeSample(null);
      const age = performance.now() - request.observedAt;
      if (!live.current) { stopInternal(false); return; }
      if (state.current.reading && (!Number.isFinite(age) || age < 0 || age > G20_INPUT_MAX_AGE_MS)) {
        const ageMs = Number.isFinite(age) && age >= 0 ? Math.floor(age) : -1;
        try { console.info(`DOSO_G20_WATCHDOG sequence=${request.sequence} ageMs=${ageMs}`); } catch { /* Diagnostic must not block stop. */ }
        fail('G20 输入更新中断，请重新读取');
      }
      else if (!state.current.reading && age > G20_STARTUP_TIMEOUT_MS) fail('读取 G20 输入超时');
    }, 25);
    return () => {
      clearForegroundRetry(true);
      reportTiming();
      owner.current = null; emit(null, null);
      sampleSubscription.remove(); stateSubscription.remove(); lifecycle.remove(); clearInterval(watchdog);
      void g20Input.stop();
    };
  }, [beginReading, clearForegroundRetry, emit, fail, pauseForBackground, publish, stopInternal, reportTiming]);
  const prevActiveRef = useRef(active);
  useEffect(() => {
    const reentered = active && !prevActiveRef.current;
    prevActiveRef.current = active;
    if (!active && owner.current) {
      stopInternal(false);
    } else if (active && autoStart && g20Input.available && !owner.current && !autoStartSuppressedRef.current
      && !permanentFailureRef.current && AppState.currentState === 'active'
      && (state.current.status === 'stopped' || (reentered && state.current.status === 'error'))) {
      beginReading(false);
    }
  }, [active, autoStart, beginReading, stopInternal]);
  const changeCalibration = useCallback((change: (sample: G20Sample, calibration: G20Calibration | null) => G20Calibration, calibrating = true) => {
    emit(null, null);
    try {
      const sample = freshSample();
      const calibration = change(sample, state.current.calibration);
      publish({ ...state.current, calibration, calibrating, message: null });
    } catch (error) {
      publish({ ...state.current, message: error instanceof Error ? error.message : '校验失败' });
    }
  }, [emit, freshSample, publish]);
  const beginCalibration = useCallback(() => {
    if (owner.current?.observation) { stop(); beginReading(false, true); return; }
    changeCalibration(sample => beginG20Calibration(sample));
  }, [beginReading, changeCalibration, stop]);
  const learnAxis = useCallback((axis: G20Axis) => changeCalibration((sample, calibration) => {
    if (!calibration) throw Error('请先开始校验');
    return learnG20Axis(calibration, axis, sample);
  }), [changeCalibration]);
  const learnButton = useCallback((action: G20ButtonAction) => changeCalibration((sample, calibration) => {
    if (!calibration) throw Error('请先开始校验');
    return learnG20Button(calibration, action, sample);
  }), [changeCalibration]);
  const finishCalibration = useCallback(() => changeCalibration((sample, calibration) => {
    if (!calibration || !projectG20Input(calibration, sample).neutral) throw Error('请松开摇杆和已设置的按键');
    if (isG20Calibrated(calibration)) {
      const saved: PersistedG20Calibration = {
        configuration: calibration.configuration,
        baseline: calibration.baseline,
        axes: calibration.axes,
        buttons: calibration.buttons,
      };
      calibrationMutationGenRef.current += 1;
      savedCalibrationStatusRef.current = 'loaded';
      savedCalibrationRef.current = saved;
      setHasSavedCalibration(true);
      void savePersistedG20Calibration(saved);
    }
    return calibration;
  }, false), [changeCalibration]);
  const applyDefaultPreset = useCallback(() => changeCalibration(sample => {
    autoPresetClearedRef.current = false;
    const preset = createStandardG20Calibration(sample);
    const saved: PersistedG20Calibration = {
      configuration: preset.configuration,
      baseline: preset.baseline,
      axes: preset.axes,
      buttons: preset.buttons,
    };
    calibrationMutationGenRef.current += 1;
    savedCalibrationStatusRef.current = 'loaded';
    savedCalibrationRef.current = saved;
    setHasSavedCalibration(true);
    void savePersistedG20Calibration(saved);
    return preset;
  }, false), [changeCalibration]);
  const clearCalibration = useCallback(() => {
    autoPresetClearedRef.current = true;
    lastStopPressedRef.current = false;
    calibrationMutationGenRef.current += 1;
    savedCalibrationStatusRef.current = 'absent';
    savedCalibrationRef.current = null;
    setHasSavedCalibration(false);
    void savePersistedG20Calibration(null);
    emit(null, null); publish({ ...state.current, calibration: null, calibrating: false, message: null });
  }, [emit, publish]);
  const subscribe = useCallback((listener: (event: G20InputEvent) => void) => {
    listeners.current.add(listener); return () => { listeners.current.delete(listener); };
  }, []);
  let vector = null;
  let pressed: readonly G20ButtonAction[] = [];
  if ((liveUiSyncRef.current || snapshot.calibrating) && snapshot.calibration && snapshot.sample && isG20Calibrated(snapshot.calibration)) {
    try { const projected = projectG20Input(snapshot.calibration, snapshot.sample); vector = projected.vector; pressed = projected.pressed; } catch { /* Unverified mapping. */ }
  }
  return { state: { ...snapshot, axes: snapshot.calibration?.axes ?? {}, buttons: snapshot.calibration?.buttons ?? {},
    calibrated: isG20Calibrated(snapshot.calibration),
    autoControllable: isG20AutoControllable(snapshot.calibration, snapshot.sample),
    hasSavedCalibration, vector, pressed },
    start, observe, stop, setLiveUiSync, beginCalibration, applyDefaultPreset, learnAxis, learnButton, finishCalibration, clearCalibration, subscribe,
    isFresh: g20Input.isFresh.bind(g20Input), checkFreshness: g20Input.checkFreshness.bind(g20Input), captureFence: g20Input.captureFence.bind(g20Input) };
}
export type G20InputController = ReturnType<typeof useG20Input>;
