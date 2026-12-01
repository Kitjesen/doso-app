export const BATTERY_WARN_VOLTAGE_V = 44.5;
export const BATTERY_WARN_CLEAR_V = 45.2;
export const BATTERY_CRITICAL_VOLTAGE_V = 43.0;
export const BATTERY_CRITICAL_CLEAR_V = 44.2;

export const BATTERY_WARN_DEBOUNCE_MS = 2_000;
export const BATTERY_CRITICAL_DEBOUNCE_MS = 1_000;
export const BATTERY_WARN_COOLDOWN_ACTIVE_MS = 25_000;
export const BATTERY_WARN_COOLDOWN_IDLE_MS = 60_000;
export const BATTERY_CRITICAL_COOLDOWN_ACTIVE_MS = 8_000;
export const BATTERY_CRITICAL_COOLDOWN_IDLE_MS = 25_000;

export type BatteryAlertTier = 'normal' | 'low' | 'critical';

export type BatteryAlertObservation = Readonly<{
  tier: BatteryAlertTier;
  shouldCue: boolean;
  enteredLow: boolean;
  enteredCritical: boolean;
}>;

export function resolveBatteryAlertTier(voltageV: number | null | undefined): BatteryAlertTier {
  if (typeof voltageV !== 'number' || !Number.isFinite(voltageV) || voltageV <= 0) {
    return 'normal';
  }
  if (voltageV < BATTERY_CRITICAL_VOLTAGE_V) return 'critical';
  if (voltageV < BATTERY_WARN_VOLTAGE_V) return 'low';
  return 'normal';
}

export class BatteryAlertMonitor {
  private tier: BatteryAlertTier = 'normal';
  private warnBelowSinceMs: number | null = null;
  private criticalBelowSinceMs: number | null = null;
  private lastCueMs: number | null = null;
  private lastCueTier: BatteryAlertTier = 'normal';

  reset(): void {
    this.tier = 'normal';
    this.warnBelowSinceMs = null;
    this.criticalBelowSinceMs = null;
    this.lastCueMs = null;
    this.lastCueTier = 'normal';
  }

  getTier(): BatteryAlertTier {
    return this.tier;
  }

  observe(
    voltageV: number | null | undefined,
    active: boolean,
    nowMs = Date.now(),
  ): BatteryAlertObservation {
    if (typeof voltageV !== 'number' || !Number.isFinite(voltageV) || voltageV <= 0) {
      return {
        tier: this.tier,
        shouldCue: false,
        enteredLow: false,
        enteredCritical: false,
      };
    }

    const prevTier = this.tier;

    if (voltageV < BATTERY_CRITICAL_VOLTAGE_V) {
      if (this.criticalBelowSinceMs === null) this.criticalBelowSinceMs = nowMs;
      if (nowMs - this.criticalBelowSinceMs >= BATTERY_CRITICAL_DEBOUNCE_MS) {
        this.tier = 'critical';
      }
    } else {
      this.criticalBelowSinceMs = null;
      if (this.tier === 'critical' && voltageV >= BATTERY_CRITICAL_CLEAR_V) {
        this.tier = voltageV < BATTERY_WARN_VOLTAGE_V ? 'low' : 'normal';
      }
    }

    if (this.tier !== 'critical') {
      if (voltageV < BATTERY_WARN_VOLTAGE_V) {
        if (this.warnBelowSinceMs === null) this.warnBelowSinceMs = nowMs;
        if (nowMs - this.warnBelowSinceMs >= BATTERY_WARN_DEBOUNCE_MS) {
          this.tier = 'low';
        }
      } else {
        this.warnBelowSinceMs = null;
        if (this.tier === 'low' && voltageV >= BATTERY_WARN_CLEAR_V) {
          this.tier = 'normal';
        }
      }
    }

    if (this.tier === 'normal') {
      if (prevTier !== 'normal') {
        this.lastCueMs = null;
        this.lastCueTier = 'normal';
      }
      return {
        tier: 'normal',
        shouldCue: false,
        enteredLow: false,
        enteredCritical: false,
      };
    }

    const enteredCritical = this.tier === 'critical' && prevTier !== 'critical';
    const enteredLow = this.tier === 'low' && prevTier === 'normal';
    const cooldownMs = this.tier === 'critical'
      ? (active ? BATTERY_CRITICAL_COOLDOWN_ACTIVE_MS : BATTERY_CRITICAL_COOLDOWN_IDLE_MS)
      : (active ? BATTERY_WARN_COOLDOWN_ACTIVE_MS : BATTERY_WARN_COOLDOWN_IDLE_MS);

    const tierEscalated = this.tier === 'critical' && this.lastCueTier !== 'critical';
    const cooldownElapsed = this.lastCueMs === null || nowMs - this.lastCueMs >= cooldownMs;
    const shouldCue = enteredCritical || enteredLow || tierEscalated || cooldownElapsed;

    if (shouldCue) {
      this.lastCueMs = nowMs;
      this.lastCueTier = this.tier;
    }

    return {
      tier: this.tier,
      shouldCue,
      enteredLow,
      enteredCritical,
    };
  }
}

export type PureBatteryTonePlayer = (volume01: number) => Promise<boolean>;

type WebAudioOscillator = {
  type: string;
  frequency: { setValueAtTime?: (v: number, t: number) => void; value: number };
  connect: (node: unknown) => void;
  start: (when?: number) => void;
  stop: (when: number) => void;
};

type WebAudioGain = {
  gain: {
    setValueAtTime?: (v: number, t: number) => void;
    linearRampToValueAtTime?: (v: number, t: number) => void;
    value: number;
  };
  connect: (node: unknown) => void;
};

type WebAudioContextLike = {
  createOscillator: () => WebAudioOscillator;
  createGain: () => WebAudioGain;
  destination: unknown;
  currentTime: number;
  close?: () => Promise<void>;
};

function clampVolume01(volumePercent: number): number {
  if (!Number.isFinite(volumePercent)) return 0.8;
  return Math.max(0, Math.min(1, volumePercent / 100));
}

function playWebAudioBatteryChime(tier: 'low' | 'critical', vol01: number): boolean {
  try {
    const g = globalThis as { AudioContext?: new () => WebAudioContextLike };
    if (typeof g.AudioContext !== 'function') return false;
    const ctx = new g.AudioContext();
    const notes: readonly Readonly<{ freq: number; start: number; dur: number; peak: number }>[] =
      tier === 'critical'
        ? [
            { freq: 880.0, start: 0.0, dur: 0.11, peak: 0.28 },
            { freq: 659.25, start: 0.15, dur: 0.11, peak: 0.28 },
            { freq: 440.0, start: 0.30, dur: 0.18, peak: 0.30 },
          ]
        : [
            { freq: 659.25, start: 0.0, dur: 0.11, peak: 0.22 },
            { freq: 493.88, start: 0.16, dur: 0.15, peak: 0.19 },
          ];
    const base = ctx.currentTime;
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      if (typeof osc.frequency.setValueAtTime === 'function') {
        osc.frequency.setValueAtTime(note.freq, base + note.start);
      } else {
        osc.frequency.value = note.freq;
      }
      const peak = Math.min(0.32, Math.max(0.04, vol01 * note.peak));
      if (
        typeof gain.gain.setValueAtTime === 'function' &&
        typeof gain.gain.linearRampToValueAtTime === 'function'
      ) {
        gain.gain.setValueAtTime(0.001, base + note.start);
        gain.gain.linearRampToValueAtTime(peak, base + note.start + 0.015);
        gain.gain.linearRampToValueAtTime(0.001, base + note.start + note.dur);
      } else {
        gain.gain.value = peak;
      }
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(base + note.start);
      osc.stop(base + note.start + note.dur + 0.01);
    }
    setTimeout(() => {
      void ctx.close?.().catch(() => undefined);
    }, 650);
    return true;
  } catch {
    return false;
  }
}

/**
 * Pure sound-effect low-battery cue (NEVER invokes TTS speech).
 * - low: gentle 2-pulse descending tone
 * - critical: urgent 3-pulse alert tone
 */
export function playBatteryPureTone(
  tier: 'low' | 'critical',
  volumePercent: number,
  nativeTone?: PureBatteryTonePlayer,
  schedule: (fn: () => void, ms: number) => unknown = setTimeout,
): void {
  const baseVol = clampVolume01(volumePercent);
  if (baseVol <= 0) return;
  const vol = tier === 'critical' ? Math.max(0.55, baseVol) : baseVol;

  if (typeof nativeTone === 'function') {
    const pulses: readonly Readonly<{ delayMs: number; gain: number }>[] =
      tier === 'critical'
        ? [
            { delayMs: 0, gain: vol },
            { delayMs: 210, gain: vol },
            { delayMs: 420, gain: vol },
          ]
        : [
            { delayMs: 0, gain: vol },
            { delayMs: 240, gain: Math.max(0.15, vol * 0.85) },
          ];
    void Promise.resolve(nativeTone(pulses[0].gain))
      .then(played => {
        if (played) {
          for (let i = 1; i < pulses.length; i++) {
            const p = pulses[i];
            schedule(() => {
              void Promise.resolve(nativeTone(p.gain)).catch(() => undefined);
            }, p.delayMs);
          }
          return;
        }
        playWebAudioBatteryChime(tier, vol);
      })
      .catch(() => {
        playWebAudioBatteryChime(tier, vol);
      });
    return;
  }

  playWebAudioBatteryChime(tier, vol);
}
