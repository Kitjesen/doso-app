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

export type G20StickHandMode = 'USA' | 'JAPAN';

export type G20StandardPreset = Readonly<{
  axes: Readonly<Record<G20Axis, Readonly<{ channel: number; baseSign: 1 | -1 }>>>;
  buttons: Readonly<Partial<Record<G20ButtonAction, Readonly<{ channel: number }>>>>;
}>;

/**
 * Standard YunZhuo G20 USA channel layout matching both BrainStem `hal/src/yunzhuo.rs`
 * and DeepRobotics `G20DefaultChannelSettings.kt`:
 * - CH1(0)=rightX, CH2(1)=rightY, CH3(2)=leftY, CH4(3)=leftX
 * - CH7(6)=L2(sit), CH11(10)=L1(stand), CH13(12)=STOP(stop), CH15(14)=R1(switchPolicy), CH16(15)=R2(toggleJointParams)
 * - CH6(5)=HOME/H-switch is intentionally omitted so physical SBUS H-switch stays conflict-free.
 */
export const STANDARD_G20_USA_PRESET: G20StandardPreset = Object.freeze({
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

/**
 * Standard YunZhuo G20 Mode 1 (JAPAN / 日本手) channel layout:
 * - Swaps vertical channels relative to USA Mode 2: CH1(0)=rightX, CH2(1)=leftY, CH3(2)=rightY, CH4(3)=leftX
 * - Physical buttons remain identical to USA preset; CH6(5) H-switch stays omitted.
 */
export const STANDARD_G20_JAPAN_PRESET: G20StandardPreset = Object.freeze({
  axes: Object.freeze({
    rightX: Object.freeze({ channel: 0, baseSign: 1 as const }),
    rightY: Object.freeze({ channel: 2, baseSign: -1 as const }),
    leftY: Object.freeze({ channel: 1, baseSign: -1 as const }),
    leftX: Object.freeze({ channel: 3, baseSign: 1 as const }),
  }),
  buttons: STANDARD_G20_USA_PRESET.buttons,
});

export function normalizeG20HandMode(controlMode: string | null | undefined): G20StickHandMode | null {
  const normalized = controlMode?.trim().toUpperCase();
  if (normalized === 'USA' || normalized === 'US') return 'USA';
  if (normalized === 'JAPAN' || normalized === 'JP' || normalized === 'JAP') return 'JAPAN';
  return null;
}

export function getStandardG20Preset(controlMode: string | null | undefined): G20StandardPreset | null {
  const mode = normalizeG20HandMode(controlMode);
  if (mode === 'USA') return STANDARD_G20_USA_PRESET;
  if (mode === 'JAPAN') return STANDARD_G20_JAPAN_PRESET;
  return null;
}

export type G20PresetHazardCheck = Readonly<{
  ok: boolean;
  reason: string | null;
  offCenterAxes: readonly G20Axis[];
  lockedButtonChannels: readonly number[];
}>;

/**
 * Validates that a live G20 USA or JAPAN sample is centered and has no buttons latched/self-locked
 * before activating the plug-and-play standard preset.
 */
export function detectG20PresetHazards(sample: G20Sample): G20PresetHazardCheck {
  if (!sample.configurationReady || !sample.channelSettings) {
    return { ok: false, reason: '通道配置未读取', offCenterAxes: [], lockedButtonChannels: [] };
  }
  const preset = getStandardG20Preset(sample.controlMode);
  if (!preset) {
    return { ok: false, reason: '当前摇杆手型不支持预设，请手动校准', offCenterAxes: [], lockedButtonChannels: [] };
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
    const { channel } = preset.axes[axis];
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
  for (const action of Object.keys(preset.buttons) as G20ButtonAction[]) {
    const spec = preset.buttons[action];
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
 * (supports both USA Mode 2 and JAPAN Mode 1; real min/middle/max + ±8% button tolerance).
 */
export function createStandardG20Calibration(sample: G20Sample): G20Calibration {
  assertConfiguration(sample);
  const hazard = detectG20PresetHazards(sample);
  if (!hazard.ok) throw Error(hazard.reason ?? '无法应用默认 G20 映射');

  const preset = getStandardG20Preset(sample.controlMode)!;
  const byChannel = new Map(sample.channelSettings!.map(item => [item.channelIndex, item]));
  const axes: Partial<Record<G20Axis, G20AxisMapping>> = {};
  for (const axis of G20_AXES) {
    const { channel, baseSign } = preset.axes[axis];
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
  for (const action of Object.keys(preset.buttons) as G20ButtonAction[]) {
    const spec = preset.buttons[action];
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

export const G20_LONG_PRESS_THRESHOLD_MS = 550;
export const G20_BODY_HEIGHT_DEADZONE = 0.12;
export const G20_BODY_HEIGHT_STEP_RATE_PER_SEC = 0.35;

export type G20PhysicalShortcutKey = 'R1' | 'R2';

export type G20QuickAction =
  | 'switchPolicy'
  | 'toggleSplitMap'
  | 'capturePhoto'
  | 'toggleHeadlight';

export type G20ExtendedKeyBinding = Readonly<{
  key: G20PhysicalShortcutKey;
  sourceButton: G20ButtonAction;
  channel: number;
  shortAction: G20QuickAction;
  shortLabel: string;
  longAction: G20QuickAction;
  longLabel: string;
  longPressMs: number;
}>;

/**
 * Extended dual-mode bindings for YunZhuo G20 shoulder buttons:
 * - R1 (CH15/idx 14): short press -> switchPolicy (切策略), long press -> toggleSplitMap (同屏切图)
 * - R2 (CH16/idx 15): short press -> capturePhoto (抓拍), long press -> toggleHeadlight (强光)
 */
export const G20_EXTENDED_KEY_BINDINGS: Readonly<Record<G20PhysicalShortcutKey, G20ExtendedKeyBinding>> = Object.freeze({
  R1: Object.freeze({
    key: 'R1',
    sourceButton: 'switchPolicy',
    channel: 14,
    shortAction: 'switchPolicy',
    shortLabel: '切策略',
    longAction: 'toggleSplitMap',
    longLabel: '同屏切图',
    longPressMs: G20_LONG_PRESS_THRESHOLD_MS,
  }),
  R2: Object.freeze({
    key: 'R2',
    sourceButton: 'toggleJointParams',
    channel: 15,
    shortAction: 'capturePhoto',
    shortLabel: '抓拍',
    longAction: 'toggleHeadlight',
    longLabel: '强光',
    longPressMs: G20_LONG_PRESS_THRESHOLD_MS,
  }),
});

export type G20ShortcutTrackState = Readonly<{
  activeKey: G20PhysicalShortcutKey | null;
  pressedAtMs: number | null;
  longFired: boolean;
  suppressed: boolean;
}>;

export const INITIAL_G20_SHORTCUT_STATE: G20ShortcutTrackState = Object.freeze({
  activeKey: null,
  pressedAtMs: null,
  longFired: false,
  suppressed: false,
});

export type G20ShortcutResolution = Readonly<{
  state: G20ShortcutTrackState;
  action: G20QuickAction | null;
  trigger: 'short' | 'long' | null;
  key: G20PhysicalShortcutKey | null;
  heldMs: number;
}>;

/**
 * Pure state-transition resolver for G20 R1/R2 short-press & long-press quick actions.
 * - STOP or multi-button chords immediately cancel pending holds and suppress until release.
 * - Long-press fires once as soon as hold duration reaches `longPressMs` without waiting for release.
 * - Releasing before `longPressMs` fires the short-press action; releasing after long-press fires nothing.
 */
export function resolveG20ShortcutAction(
  prevState: G20ShortcutTrackState,
  input: Readonly<{ pressed: readonly G20ButtonAction[]; vector?: Partial<G20Vector> }>,
  nowMs: number,
  options?: Readonly<{ longPressMs?: number; requireNeutralSticks?: boolean }>,
): G20ShortcutResolution {
  if (!Number.isFinite(nowMs)) {
    return { state: prevState, action: null, trigger: null, key: null, heldMs: 0 };
  }
  const thresholdMs = typeof options?.longPressMs === 'number' && Number.isFinite(options.longPressMs) && options.longPressMs > 0
    ? options.longPressMs
    : G20_LONG_PRESS_THRESHOLD_MS;
  const pressed = input.pressed;

  // STOP always takes precedence and aborts any in-progress quick-action hold.
  if (pressed.includes('stop')) {
    return {
      state: { activeKey: null, pressedAtMs: null, longFired: false, suppressed: true },
      action: null,
      trigger: null,
      key: null,
      heldMs: 0,
    };
  }

  const r1Pressed = pressed.includes(G20_EXTENDED_KEY_BINDINGS.R1.sourceButton);
  const r2Pressed = pressed.includes(G20_EXTENDED_KEY_BINDINGS.R2.sourceButton);
  const hasOtherButton = pressed.some(
    btn => btn !== G20_EXTENDED_KEY_BINDINGS.R1.sourceButton && btn !== G20_EXTENDED_KEY_BINDINGS.R2.sourceButton,
  );
  const sticksNonNeutral = options?.requireNeutralSticks === true
    && input.vector !== undefined
    && Object.values(input.vector).some(v => typeof v === 'number' && v !== 0);

  if ((r1Pressed && r2Pressed) || hasOtherButton || sticksNonNeutral) {
    return {
      state: { activeKey: null, pressedAtMs: null, longFired: false, suppressed: pressed.length > 0 },
      action: null,
      trigger: null,
      key: null,
      heldMs: 0,
    };
  }

  const currentKey: G20PhysicalShortcutKey | null = r1Pressed ? 'R1' : r2Pressed ? 'R2' : null;

  if (prevState.suppressed) {
    return {
      state: currentKey === null ? INITIAL_G20_SHORTCUT_STATE : prevState,
      action: null,
      trigger: null,
      key: null,
      heldMs: 0,
    };
  }

  if (currentKey !== null) {
    if (prevState.activeKey !== currentKey) {
      return {
        state: { activeKey: currentKey, pressedAtMs: nowMs, longFired: false, suppressed: false },
        action: null,
        trigger: null,
        key: currentKey,
        heldMs: 0,
      };
    }
    const pressedAt = prevState.pressedAtMs ?? nowMs;
    const heldMs = Math.max(0, nowMs - pressedAt);
    if (!prevState.longFired && heldMs >= thresholdMs) {
      const binding = G20_EXTENDED_KEY_BINDINGS[currentKey];
      return {
        state: { activeKey: currentKey, pressedAtMs: pressedAt, longFired: true, suppressed: false },
        action: binding.longAction,
        trigger: 'long',
        key: currentKey,
        heldMs,
      };
    }
    return {
      state: prevState,
      action: null,
      trigger: null,
      key: currentKey,
      heldMs,
    };
  }

  // Key released
  if (prevState.activeKey !== null) {
    const releasedKey = prevState.activeKey;
    const binding = G20_EXTENDED_KEY_BINDINGS[releasedKey];
    const heldMs = Math.max(0, nowMs - (prevState.pressedAtMs ?? nowMs));
    if (prevState.longFired) {
      return {
        state: INITIAL_G20_SHORTCUT_STATE,
        action: null,
        trigger: null,
        key: releasedKey,
        heldMs,
      };
    }
    const isLong = heldMs >= thresholdMs;
    return {
      state: INITIAL_G20_SHORTCUT_STATE,
      action: isLong ? binding.longAction : binding.shortAction,
      trigger: isLong ? 'long' : 'short',
      key: releasedKey,
      heldMs,
    };
  }

  return {
    state: INITIAL_G20_SHORTCUT_STATE,
    action: null,
    trigger: null,
    key: null,
    heldMs: 0,
  };
}

export class G20ShortcutResolver {
  private state: G20ShortcutTrackState = INITIAL_G20_SHORTCUT_STATE;

  reset(): void {
    this.state = INITIAL_G20_SHORTCUT_STATE;
  }

  step(
    input: Readonly<{ pressed: readonly G20ButtonAction[]; vector?: Partial<G20Vector> }>,
    nowMs: number,
    options?: Readonly<{ longPressMs?: number; requireNeutralSticks?: boolean }>,
  ): G20ShortcutResolution {
    const res = resolveG20ShortcutAction(this.state, input, nowMs, options);
    this.state = res.state;
    return res;
  }
}

export type G20BodyHeightChannelOutput = Readonly<{
  /** Normalized height adjustment intent in [-1, 1]: +1 raises body (right stick up), -1 lowers body. */
  normalized: number;
  direction: 'raise' | 'lower' | 'hold';
  active: boolean;
  /** Signed height delta when `dtMs` is provided. */
  delta: number;
  /** Clamped target normalized height in [minHeight, maxHeight] when `currentHeight` is provided. */
  nextHeight: number | null;
}>;

/**
 * Pure normalizer for the G20 `rightY` body-height fine-tuning channel.
 * Preserves `rightX` yaw independence while mapping stick-up (`rightY < 0`) to `+raise`
 * and stick-down (`rightY > 0`) to `-lower` with configurable deadzone and rate clamping.
 */
export function resolveG20BodyHeightChannel(
  input: number | Pick<G20Vector, 'rightY'>,
  options?: Readonly<{
    deadzone?: number;
    dtMs?: number;
    ratePerSec?: number;
    currentHeight?: number | null;
    minHeight?: number;
    maxHeight?: number;
  }>,
): G20BodyHeightChannelOutput {
  const rawRightY = typeof input === 'number' ? input : input.rightY;
  const minHeight = typeof options?.minHeight === 'number' && Number.isFinite(options.minHeight) ? options.minHeight : 0;
  const maxHeight = typeof options?.maxHeight === 'number' && Number.isFinite(options.maxHeight) ? options.maxHeight : 1;
  const currentHeight = typeof options?.currentHeight === 'number' && Number.isFinite(options.currentHeight)
    ? Math.max(minHeight, Math.min(maxHeight, options.currentHeight))
    : null;

  if (typeof rawRightY !== 'number' || !Number.isFinite(rawRightY)) {
    return { normalized: 0, direction: 'hold', active: false, delta: 0, nextHeight: currentHeight };
  }

  const rawDeadzone = typeof options?.deadzone === 'number' && Number.isFinite(options.deadzone)
    ? options.deadzone
    : G20_BODY_HEIGHT_DEADZONE;
  const deadzone = Math.max(0, Math.min(0.95, rawDeadzone));
  // Stick up in G20 projection is negative (`rightY = -1`); invert so +1 means raise body height.
  const upward = Math.max(-1, Math.min(1, -rawRightY));
  const abs = Math.abs(upward);
  const normalized = abs <= deadzone ? 0 : Math.sign(upward) * (abs - deadzone) / (1 - deadzone);
  const direction: 'raise' | 'lower' | 'hold' = normalized > 0 ? 'raise' : normalized < 0 ? 'lower' : 'hold';

  const ratePerSec = typeof options?.ratePerSec === 'number' && Number.isFinite(options.ratePerSec) && options.ratePerSec > 0
    ? options.ratePerSec
    : G20_BODY_HEIGHT_STEP_RATE_PER_SEC;
  const dtMs = typeof options?.dtMs === 'number' && Number.isFinite(options.dtMs) && options.dtMs > 0
    ? Math.min(500, options.dtMs)
    : 0;
  const delta = normalized !== 0 && dtMs > 0 ? normalized * ratePerSec * (dtMs / 1000) : 0;
  const nextHeight = currentHeight !== null
    ? Math.max(minHeight, Math.min(maxHeight, currentHeight + delta))
    : null;

  return {
    normalized,
    direction,
    active: normalized !== 0,
    delta,
    nextHeight,
  };
}
