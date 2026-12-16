export type G20Axis = 'leftX' | 'leftY' | 'rightX' | 'rightY';
export type G20ButtonAction = 'stand' | 'sit' | 'stop' | 'enableMotor' | 'disableMotor' | 'switchPolicy' | 'toggleJointParams';
export type G20ChannelSetting = Readonly<{
  channelIndex: number; index: number; mapping: number;
  min: number; middle: number; max: number; reverse: boolean;
}>;
export type G20Sample = Readonly<{
  requestId: string; generation: number; sequence: number; receivedAtMonotonicMs: number; requestStartedAtMonotonicMs: number;
  channels: readonly number[]; channelSettings: readonly G20ChannelSetting[] | null;
  controlMode: string | null; configurationReady: boolean;
}>;
export type G20AxisMapping = Readonly<{ channel: number; sign: 1 | -1; center: number; min: number; max: number }>;
export type G20ButtonMapping = Readonly<{ channel: number; rest: number; pressed: number; tolerance: number }>;
export type G20Calibration = Readonly<{
  generation: number; requestId: string; configuration: string; baseline: readonly number[];
  axes: Readonly<Partial<Record<G20Axis, G20AxisMapping>>>;
  buttons: Readonly<Partial<Record<G20ButtonAction, G20ButtonMapping>>>;
}>;
export type G20Vector = Readonly<Record<G20Axis, number>>;
export const G20_AXES: readonly G20Axis[] = ['leftX', 'leftY', 'rightX', 'rightY'];
export const G20_BUTTON_ACTIONS: readonly G20ButtonAction[] = ['stand', 'sit', 'stop', 'enableMotor', 'disableMotor', 'switchPolicy', 'toggleJointParams'];
export const G20_INPUT_MAX_AGE_MS = 150;

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object';
const integer = (value: unknown): value is number => Number.isSafeInteger(value);
const bounded = (value: unknown): value is number => integer(value) && value >= 0 && value <= 65535;

/** Reject malformed bridge messages; an invalid configuration may never authorize input. */
export function parseG20Sample(value: unknown): G20Sample | null {
  if (!record(value) || typeof value.requestId !== 'string' || value.requestId.length < 1 || value.requestId.length > 128
    || !integer(value.generation) || value.generation < 1 || !integer(value.sequence) || value.sequence < 1
    || typeof value.receivedAtMonotonicMs !== 'number' || !Number.isFinite(value.receivedAtMonotonicMs) || value.receivedAtMonotonicMs < 0
    || !integer(value.requestStartedAtMonotonicMs) || value.requestStartedAtMonotonicMs < 0 || value.requestStartedAtMonotonicMs > value.receivedAtMonotonicMs
    || !Array.isArray(value.channels) || value.channels.length !== 16 || !value.channels.every(bounded)
    || typeof value.configurationReady !== 'boolean'
    || !(value.controlMode === null || typeof value.controlMode === 'string' && value.controlMode.length <= 64)) return null;
  let settings: G20ChannelSetting[] | null = null;
  if (value.channelSettings !== null) {
    if (!Array.isArray(value.channelSettings) || value.channelSettings.length !== 16) return null;
    const seen = new Set<number>();
    settings = [];
    for (const item of value.channelSettings) {
      if (!record(item) || !integer(item.channelIndex) || item.channelIndex < 0 || item.channelIndex > 15 || seen.has(item.channelIndex)
        || !integer(item.index) || !integer(item.mapping) || !bounded(item.min) || !bounded(item.middle) || !bounded(item.max)
        || !(item.min < item.middle && item.middle < item.max) || typeof item.reverse !== 'boolean') return null;
      seen.add(item.channelIndex);
      settings.push({
        channelIndex: item.channelIndex, index: item.index, mapping: item.mapping,
        min: item.min, middle: item.middle, max: item.max, reverse: item.reverse
      });
    }
  }
  if (value.configurationReady && (!settings || !value.controlMode)) return null;
  return {
    requestId: value.requestId, generation: value.generation, sequence: value.sequence,
    receivedAtMonotonicMs: value.receivedAtMonotonicMs, requestStartedAtMonotonicMs: value.requestStartedAtMonotonicMs,
    channels: [...value.channels], channelSettings: settings,
    controlMode: value.controlMode, configurationReady: value.configurationReady
  };
}

let cachedSignatureMode: string | null | undefined;
let cachedSignatureSettings: readonly G20ChannelSetting[] | null = null;
let cachedSignatureValue = '';

function sameChannelSettings(a: readonly G20ChannelSetting[], b: readonly G20ChannelSetting[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.channelIndex !== y.channelIndex
      || x.index !== y.index
      || x.mapping !== y.mapping
      || x.min !== y.min
      || x.middle !== y.middle
      || x.max !== y.max
      || x.reverse !== y.reverse
    ) {
      return false;
    }
  }
  return true;
}

function signature(sample: G20Sample) {
  const settings = sample.channelSettings ?? [];
  if (
    cachedSignatureSettings !== null
    && cachedSignatureMode === sample.controlMode
    && sameChannelSettings(cachedSignatureSettings, settings)
  ) {
    return cachedSignatureValue;
  }
  const sorted = [...settings].sort((a, b) => a.channelIndex - b.channelIndex);
  const computed = JSON.stringify([sample.controlMode, sorted]);
  cachedSignatureMode = sample.controlMode;
  cachedSignatureSettings = settings.map(item => ({ ...item }));
  cachedSignatureValue = computed;
  return computed;
}
function assertConfiguration(sample: G20Sample) {
  if (!sample.configurationReady || !sample.channelSettings) throw Error('通道配置未读取');
  for (const setting of sample.channelSettings) {
    const value = sample.channels[setting.channelIndex];
    if (value < setting.min || value > setting.max) throw Error('通道值超出配置范围');
  }
}
function assertSame(calibration: G20Calibration, sample: G20Sample) {
  assertConfiguration(sample);
  if (calibration.generation !== sample.generation || calibration.requestId !== sample.requestId
    || calibration.configuration !== signature(sample)) throw Error('遥控器配置已变化，请重新校验');
}
export function beginG20Calibration(sample: G20Sample): G20Calibration {
  assertConfiguration(sample);
  return {
    generation: sample.generation, requestId: sample.requestId, configuration: signature(sample),
    baseline: [...sample.channels], axes: {}, buttons: {}
  };
}

function changedChannel(calibration: G20Calibration, sample: G20Sample) {
  assertSame(calibration, sample);
  const changes = sample.channelSettings!.map(setting => ({
    setting,
    change: Math.abs(sample.channels[setting.channelIndex] - calibration.baseline[setting.channelIndex]) / (setting.max - setting.min)
  }));
  const changed = changes.filter(item => item.change >= 0.22);
  if (changed.length !== 1 || changes.some(item => item !== changed[0] && item.change > 0.08)) throw Error('请只操作当前摇杆轴或按键');
  return changed[0].setting;
}
function channelUsed(calibration: G20Calibration, channel: number, except: G20Axis | G20ButtonAction) {
  return [...Object.entries(calibration.axes), ...Object.entries(calibration.buttons)]
    .some(([name, mapping]) => name !== except && mapping.channel === channel);
}
export function learnG20Axis(calibration: G20Calibration, axis: G20Axis, sample: G20Sample): G20Calibration {
  const setting = changedChannel(calibration, sample);
  const channel = setting.channelIndex;
  const center = calibration.baseline[channel];
  if (channelUsed(calibration, channel, axis)) throw Error('此通道已用于其他操作');
  if (!Number.isFinite(center) || !(setting.min < center && center < setting.max)) throw Error('摇杆未回中：中心必须位于两端之间，请重新校验');
  if (Math.abs(center - setting.middle) > (setting.max - setting.min) * 0.1) throw Error('摇杆未回中，请重新开始校验');
  const direction = axis === 'leftY' || axis === 'rightY' ? -1 : 1;
  const sign = Math.sign(sample.channels[channel] - center) * direction as 1 | -1;
  return { ...calibration, axes: { ...calibration.axes, [axis]: { channel, center, sign, min: setting.min, max: setting.max } } };
}
export function learnG20Button(calibration: G20Calibration, action: G20ButtonAction, sample: G20Sample): G20Calibration {
  const setting = changedChannel(calibration, sample);
  const channel = setting.channelIndex;
  if (channelUsed(calibration, channel, action)) throw Error('此通道已用于其他操作');
  return {
    ...calibration, buttons: {
      ...calibration.buttons, [action]: {
        channel, rest: calibration.baseline[channel], pressed: sample.channels[channel], tolerance: (setting.max - setting.min) * 0.08,
      }
    }
  };
}
export function isG20AxisMappingValid(mapping: G20AxisMapping | null | undefined): mapping is G20AxisMapping {
  if (!mapping || typeof mapping !== 'object') return false;
  if (!integer(mapping.channel) || mapping.channel < 0 || mapping.channel > 15) return false;
  if (![mapping.min, mapping.center, mapping.max].every(integer)) return false;
  if (!(mapping.min < mapping.center && mapping.center < mapping.max)) return false;
  return mapping.sign === 1 || mapping.sign === -1;
}
function hasReachableIntegerInRange(center: number, tolerance: number, min: number, max: number): boolean {
  const low = Math.ceil(Math.max(min, center - tolerance));
  const high = Math.floor(Math.min(max, center + tolerance));
  return low <= high;
}
export function isG20AxisMappingReachable(
  mapping: G20AxisMapping | null | undefined,
  setting: G20ChannelSetting | null | undefined,
): mapping is G20AxisMapping {
  if (!isG20AxisMappingValid(mapping) || !setting) return false;
  if (!(setting.max > setting.min)) return false;
  if (!integer(mapping.min) || !integer(mapping.center) || !integer(mapping.max)) return false;
  if (!(mapping.min >= setting.min && mapping.max <= setting.max
    && setting.min < mapping.center && mapping.center < setting.max)) return false;
  // Hardware channels are IntArray values: require reachable discrete samples on both sides of center.
  const minLowInt = Math.ceil(mapping.min);
  const maxLowInt = Math.floor(mapping.center - 1);
  const minHighInt = Math.ceil(mapping.center + 1);
  const maxHighInt = Math.floor(mapping.max);
  return minLowInt <= maxLowInt && minHighInt <= maxHighInt
    && (mapping.center - mapping.min) >= 1 && (mapping.max - mapping.center) >= 1;
}
export function isG20ButtonMappingValid(mapping: G20ButtonMapping | null | undefined): mapping is G20ButtonMapping {
  if (!mapping || typeof mapping !== 'object') return false;
  if (!integer(mapping.channel) || mapping.channel < 0 || mapping.channel > 15) return false;
  if (![mapping.rest, mapping.pressed].every(integer)) return false;
  if (!Number.isFinite(mapping.tolerance) || !(mapping.tolerance > 0)) return false;
  return Math.abs(mapping.pressed - mapping.rest) > mapping.tolerance * 2;
}
export function isG20ButtonMappingReachable(
  mapping: G20ButtonMapping | null | undefined,
  setting: G20ChannelSetting | null | undefined,
): mapping is G20ButtonMapping {
  if (!isG20ButtonMappingValid(mapping) || !setting) return false;
  const span = setting.max - setting.min;
  if (!(span > 0)) return false;
  if (!integer(mapping.rest) || !integer(mapping.pressed)) return false;
  if (!(mapping.tolerance >= 1 && mapping.tolerance <= span * 0.35)) return false;
  return mapping.rest >= setting.min && mapping.rest <= setting.max
    && mapping.pressed >= setting.min && mapping.pressed <= setting.max
    && hasReachableIntegerInRange(mapping.rest, mapping.tolerance, setting.min, setting.max)
    && hasReachableIntegerInRange(mapping.pressed, mapping.tolerance, setting.min, setting.max);
}
export function isG20Calibrated(calibration: G20Calibration | null): boolean {
  if (!calibration) return false;
  const usedChannels = new Set<number>();
  for (const axis of G20_AXES) {
    const mapping = calibration.axes[axis];
    if (!isG20AxisMappingValid(mapping) || usedChannels.has(mapping.channel)) return false;
    usedChannels.add(mapping.channel);
  }
  for (const action of G20_BUTTON_ACTIONS) {
    const mapping = calibration.buttons[action];
    if (mapping === undefined) continue;
    if (!isG20ButtonMappingValid(mapping) || usedChannels.has(mapping.channel)) return false;
    usedChannels.add(mapping.channel);
  }
  return true;
}

/** Verifies every mapped axis and button is physically reachable within live hardware channel bounds. */
export function isG20CalibrationCompatibleWithSample(
  calibration: G20Calibration | null,
  sample: G20Sample | null | undefined,
): boolean {
  if (!calibration || !isG20Calibrated(calibration)) return false;
  if (!sample || !sample.configurationReady || !sample.channelSettings || sample.channelSettings.length !== 16) return false;
  const byChannel = new Map(sample.channelSettings.map(item => [item.channelIndex, item]));
  for (const axis of G20_AXES) {
    const mapping = calibration.axes[axis];
    if (!mapping || !isG20AxisMappingReachable(mapping, byChannel.get(mapping.channel))) return false;
  }
  for (const action of G20_BUTTON_ACTIONS) {
    const mapping = calibration.buttons[action];
    if (mapping === undefined) continue;
    if (!isG20ButtonMappingReachable(mapping, byChannel.get(mapping.channel))) return false;
  }
  return true;
}

/** Auto-switching into physical control requires all 4 axes AND a verified reachable STOP button mapping. */
export function isG20AutoControllable(calibration: G20Calibration | null, sample?: G20Sample | null): boolean {
  if (!isG20Calibrated(calibration) || !isG20ButtonMappingValid(calibration?.buttons.stop)) return false;
  if (sample !== undefined) return isG20CalibrationCompatibleWithSample(calibration, sample);
  return true;
}

/**
 * Standard YunZhuo G20 USA channel layout matching both BrainStem `hal/src/yunzhuo.rs`
 * and DeepRobotics `G20DefaultChannelSettings.kt`:
 * - CH1(0)=rightX, CH2(1)=rightY, CH3(2)=leftY, CH4(3)=leftX
 * - CH7(6)=L2(sit), CH11(10)=L1(stand), CH13(12)=STOP(stop), CH15(14)=R1(switchPolicy), CH16(15)=R2(toggleJointParams)
 * - CH6(5)=HOME/H-switch is intentionally omitted so physical SBUS H-switch stays conflict-free.
 */
export const STANDARD_G20_USA_PRESET: Readonly<{
  axes: Readonly<Record<G20Axis, Readonly<{ channel: number; baseSign: 1 | -1 }>>>;
  buttons: Readonly<Partial<Record<G20ButtonAction, Readonly<{ channel: number }>>>>;
}> = Object.freeze({
  axes: Object.freeze({
    rightX: Object.freeze({ channel: 0, baseSign: 1 as const }),
    rightY: Object.freeze({ channel: 1, baseSign: -1 as const }),
    leftY: Object.freeze({ channel: 2, baseSign: -1 as const }),
    leftX: Object.freeze({ channel: 3, baseSign: 1 as const }),
  }),
  buttons: Object.freeze({
    sit: Object.freeze({ channel: 6 }),
    stand: Object.freeze({ channel: 10 }),
    stop: Object.freeze({ channel: 12 }),
    switchPolicy: Object.freeze({ channel: 14 }),
    toggleJointParams: Object.freeze({ channel: 15 }),
  }),
});

export type G20PresetHazardCheck = Readonly<{
  ok: boolean;
  reason: string | null;
  offCenterAxes: readonly G20Axis[];
  lockedButtonChannels: readonly number[];
}>;

/**
 * Validates that a live G20 USA sample is centered and has no buttons latched/self-locked
 * before activating the plug-and-play standard preset.
 */
export function detectG20PresetHazards(sample: G20Sample): G20PresetHazardCheck {
  if (!sample.configurationReady || !sample.channelSettings) {
    return { ok: false, reason: '通道配置未读取', offCenterAxes: [], lockedButtonChannels: [] };
  }
  if (sample.controlMode !== 'USA') {
    return { ok: false, reason: '当前非美国手模式，请手动校准', offCenterAxes: [], lockedButtonChannels: [] };
  }
  if (sample.channelSettings.length !== 16) {
    return { ok: false, reason: '通道配置不完整，请手动校准', offCenterAxes: [], lockedButtonChannels: [] };
  }
  const byChannel = new Map(sample.channelSettings.map(item => [item.channelIndex, item]));
  for (let channelIndex = 0; channelIndex < 16; channelIndex += 1) {
    const item = byChannel.get(channelIndex);
    if (!item || item.index !== channelIndex + 1 || item.mapping !== channelIndex + 1) {
      return { ok: false, reason: '通道映射已自定义，请手动校准', offCenterAxes: [], lockedButtonChannels: [] };
    }
  }
  const offCenterAxes: G20Axis[] = [];
  for (const axis of G20_AXES) {
    const { channel } = STANDARD_G20_USA_PRESET.axes[axis];
    const setting = byChannel.get(channel);
    if (!setting) {
      return { ok: false, reason: '摇杆通道缺失', offCenterAxes: [], lockedButtonChannels: [] };
    }
    if (setting.index !== channel + 1 || setting.mapping !== channel + 1) {
      return { ok: false, reason: '通道映射已自定义，请手动校准', offCenterAxes: [], lockedButtonChannels: [] };
    }
    const raw = sample.channels[channel];
    const span = setting.max - setting.min;
    if (raw < setting.min || raw > setting.max || Math.abs(raw - setting.middle) > span * 0.1) {
      offCenterAxes.push(axis);
    }
  }
  const lockedButtonChannels: number[] = [];
  for (const action of Object.keys(STANDARD_G20_USA_PRESET.buttons) as G20ButtonAction[]) {
    const spec = STANDARD_G20_USA_PRESET.buttons[action];
    if (!spec) continue;
    const setting = byChannel.get(spec.channel);
    if (!setting) {
      return { ok: false, reason: '按键通道缺失，请手动校准', offCenterAxes: [], lockedButtonChannels: [] };
    }
    if (setting.index !== spec.channel + 1 || setting.mapping !== spec.channel + 1) {
      return { ok: false, reason: '通道映射已自定义，请手动校准', offCenterAxes: [], lockedButtonChannels: [] };
    }
    const raw = sample.channels[spec.channel];
    const span = setting.max - setting.min;
    const rest = setting.reverse ? setting.max : setting.min;
    if (Math.abs(raw - rest) > span * 0.12) {
      lockedButtonChannels.push(spec.channel);
    }
  }
  if (offCenterAxes.length > 0) {
    return { ok: false, reason: '请松开全部摇杆回中', offCenterAxes, lockedButtonChannels };
  }
  if (lockedButtonChannels.length > 0) {
    return { ok: false, reason: '按键未复位或开启了自锁', offCenterAxes, lockedButtonChannels };
  }
  return { ok: true, reason: null, offCenterAxes: [], lockedButtonChannels: [] };
}

/**
 * Builds a safety-verified plug-and-play G20 calibration directly from live hardware channelSettings
 * (real min/middle/max + ±8% button tolerance; never hardcodes fragile `== 1950` equality).
 */
export function createStandardG20Calibration(sample: G20Sample): G20Calibration {
  assertConfiguration(sample);
  const hazard = detectG20PresetHazards(sample);
  if (!hazard.ok) throw Error(hazard.reason ?? '无法应用默认 G20 映射');

  const byChannel = new Map(sample.channelSettings!.map(item => [item.channelIndex, item]));
  const axes: Partial<Record<G20Axis, G20AxisMapping>> = {};
  for (const axis of G20_AXES) {
    const { channel, baseSign } = STANDARD_G20_USA_PRESET.axes[axis];
    const setting = byChannel.get(channel)!;
    const sign = (setting.reverse ? -baseSign : baseSign) as 1 | -1;
    axes[axis] = {
      channel,
      center: setting.middle,
      sign,
      min: setting.min,
      max: setting.max,
    };
  }
  const buttons: Partial<Record<G20ButtonAction, G20ButtonMapping>> = {};
  for (const action of Object.keys(STANDARD_G20_USA_PRESET.buttons) as G20ButtonAction[]) {
    const spec = STANDARD_G20_USA_PRESET.buttons[action];
    if (!spec) continue;
    const setting = byChannel.get(spec.channel);
    if (!setting) continue;
    const rest = setting.reverse ? setting.max : setting.min;
    const pressed = setting.reverse ? setting.min : setting.max;
    buttons[action] = {
      channel: spec.channel,
      rest,
      pressed,
      tolerance: (setting.max - setting.min) * 0.08,
    };
  }
  return {
    generation: sample.generation,
    requestId: sample.requestId,
    configuration: signature(sample),
    baseline: [...sample.channels],
    axes,
    buttons,
  };
}
export class G20AmbiguousButtonError extends Error {
  readonly ambiguousButton = true;
  constructor(message = '按键状态不明确，请松开按键') {
    super(message);
    this.name = 'G20AmbiguousButtonError';
  }
}

export function isG20StopButtonPressed(calibration: G20Calibration | null, sample: G20Sample): boolean {
  if (!calibration || !isG20Calibrated(calibration)) return false;
  const mapping = calibration.buttons.stop;
  if (!isG20ButtonMappingValid(mapping)) return false;
  try {
    assertSame(calibration, sample);
  } catch {
    return false;
  }
  const setting = sample.channelSettings?.find(item => item.channelIndex === mapping.channel);
  if (!isG20ButtonMappingReachable(mapping, setting)) return false;
  const raw = sample.channels[mapping.channel];
  return Number.isFinite(raw) && Math.abs(raw - mapping.pressed) <= mapping.tolerance;
}

export function projectG20Input(calibration: G20Calibration, sample: G20Sample) {
  assertSame(calibration, sample);
  if (!isG20Calibrated(calibration)) throw Error('摇杆尚未完成校验');
  const byChannel = new Map(sample.channelSettings!.map(item => [item.channelIndex, item]));
  const vector = {} as Record<G20Axis, number>;
  for (const axis of G20_AXES) {
    const mapping = calibration.axes[axis]!;
    if (!isG20AxisMappingReachable(mapping, byChannel.get(mapping.channel))) throw Error('摇杆校验数据无效，请重新校验');
    const delta = sample.channels[mapping.channel] - mapping.center;
    const travel = delta >= 0 ? mapping.max - mapping.center : mapping.center - mapping.min;
    const raw = Math.max(-1, Math.min(1, delta / travel)) * mapping.sign;
    if (!Number.isFinite(raw)) throw Error('摇杆输入无效，请重新校验');
    vector[axis] = Math.abs(raw) <= 0.1 ? 0 : Math.sign(raw) * (Math.abs(raw) - 0.1) / 0.9;
  }
  // Only the drive stick is two-dimensional. Right Y currently has no robot action.
  for (const [x, y] of [['leftX', 'leftY']] as const) {
    const magnitude = Math.hypot(vector[x], vector[y]);
    if (magnitude > 1) { vector[x] /= magnitude; vector[y] /= magnitude; }
  }
  const pressed: G20ButtonAction[] = [];
  for (const action of G20_BUTTON_ACTIONS) {
    const mapping = calibration.buttons[action];
    if (!mapping) continue;
    if (!isG20ButtonMappingReachable(mapping, byChannel.get(mapping.channel))) throw Error('按键校验数据无效，请重新校验');
    const raw = sample.channels[mapping.channel];
    if (!Number.isFinite(raw)) throw Error('按键输入无效，请重新校验');
    if (Math.abs(raw - mapping.pressed) <= mapping.tolerance) pressed.push(action);
    else if (Math.abs(raw - mapping.rest) > mapping.tolerance) throw new G20AmbiguousButtonError();
  }
  return { vector, pressed, neutral: Object.values(vector).every(value => value === 0) && pressed.length === 0 };
}

export type G20Frame = ReturnType<typeof projectG20Input>;

/** A new source/permission always needs a fresh neutral frame before any intent. */
export class G20IntentGate {
  private enabled = false;
  private neutralSeen = false;
  private previous = new Set<G20ButtonAction>();
  private sequence = 0;
  private generation = -1;
  private fenceAt: number | null = null;
  reset(enabled = false) {
    // Internal stale/replay resets keep the current authority's fence.
    if (!enabled || !this.enabled) this.fenceAt = null;
    this.enabled = enabled; this.neutralSeen = false; this.previous.clear(); this.sequence = 0; this.generation = -1;
  }
  setEnabled(enabled: boolean, captureFence?: () => number | null) {
    if (enabled === this.enabled) return;
    this.reset(enabled);
    if (enabled) {
      let at: number | null = null;
      try { at = captureFence?.() ?? null; } catch { /* No authoritative clock: stop only. */ }
      this.fenceAt = typeof at === 'number' && Number.isSafeInteger(at) && at >= 0 ? at : null;
    }
  }
  accept(sample: G20Sample, frame: G20Frame, nativeFresh: boolean): { send: boolean; action: G20ButtonAction | null } {
    if (!this.enabled || !nativeFresh) { this.reset(this.enabled); return { send: false, action: null }; }
    if (this.generation !== -1 && sample.generation !== this.generation || sample.sequence <= this.sequence) {
      this.reset(this.enabled); return { send: false, action: null };
    }
    this.generation = sample.generation; this.sequence = sample.sequence;
    // Revocation stays reachable while another control is held or neutral is pending.
    if (frame.pressed.includes('stop') && !this.previous.has('stop')) {
      this.previous = new Set(frame.pressed); this.neutralSeen = false;
      return { send: false, action: 'stop' };
    }
    // Both clocks are Android elapsedRealtime. A same-ms request is ambiguous,
    // so require a request started in a later tick before accepting a new neutral.
    if (this.fenceAt === null || !Number.isSafeInteger(sample.requestStartedAtMonotonicMs)
      || sample.requestStartedAtMonotonicMs <= this.fenceAt) {
      this.neutralSeen = false; this.previous = new Set(frame.pressed);
      return { send: false, action: null };
    }
    if (!this.neutralSeen) { this.neutralSeen = frame.neutral; this.previous = new Set(frame.pressed); return { send: false, action: null }; }
    const newlyPressed = frame.pressed.filter(action => !this.previous.has(action));
    this.previous = new Set(frame.pressed);
    // Stop wins. Multiple other commands are ambiguous and never dispatched together.
    const sticksNeutral = Object.values(frame.vector).every(value => value === 0);
    const action = newlyPressed.length === 1 && sticksNeutral ? newlyPressed[0] : null;
    if (frame.pressed.length) {
      // Releasing every control is required after an action; holding cannot repeat it.
      this.neutralSeen = false;
      return { send: false, action };
    }
    return { send: true, action: null };
  }
}
