import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(resolve(rootDir, 'src/features/control/batteryAlertCue.ts'), 'utf8');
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
  setTimeout,
  clearTimeout,
});

const {
  BATTERY_WARN_VOLTAGE_V,
  BATTERY_CRITICAL_VOLTAGE_V,
  BatteryAlertMonitor,
  playBatteryPureTone,
  resolveBatteryAlertTier,
} = mod.exports;

test('battery alert thresholds align with 44.5V warn and 43.0V critical', () => {
  assert.equal(BATTERY_WARN_VOLTAGE_V, 44.5);
  assert.equal(BATTERY_CRITICAL_VOLTAGE_V, 43.0);
  assert.equal(resolveBatteryAlertTier(50.4), 'normal');
  assert.equal(resolveBatteryAlertTier(44.5), 'normal');
  assert.equal(resolveBatteryAlertTier(44.4), 'low');
  assert.equal(resolveBatteryAlertTier(43.0), 'low');
  assert.equal(resolveBatteryAlertTier(42.9), 'critical');
  assert.equal(resolveBatteryAlertTier(null), 'normal');
});

test('BatteryAlertMonitor debounces low/critical, enforces cooldowns, and uses hysteresis to clear', () => {
  const mon = new BatteryAlertMonitor();

  // Transient dip below 44.5V < 2s does not fire.
  assert.equal(mon.observe(44.1, true, 1000).shouldCue, false);
  assert.equal(mon.observe(44.1, true, 2500).shouldCue, false);
  assert.equal(mon.getTier(), 'normal');

  // Sustained >= 2s fires low tier immediately once.
  const enteredLow = mon.observe(44.1, true, 3100);
  assert.equal(enteredLow.tier, 'low');
  assert.equal(enteredLow.enteredLow, true);
  assert.equal(enteredLow.shouldCue, true);

  // Within 25s active cooldown, stays quiet.
  assert.equal(mon.observe(44.0, true, 15_000).shouldCue, false);
  // After 25s cooldown, repeats low cue.
  assert.equal(mon.observe(44.0, true, 29_000).shouldCue, true);

  // Hysteresis: rising to 44.9V (< 45.2V clear) stays in low tier.
  assert.equal(mon.observe(44.9, true, 30_000).tier, 'low');

  // Drop below 43.0V for 1s immediately escalates to critical and cues despite recent low cue.
  assert.equal(mon.observe(42.7, true, 31_000).tier, 'low');
  const enteredCrit = mon.observe(42.7, true, 32_100);
  assert.equal(enteredCrit.tier, 'critical');
  assert.equal(enteredCrit.enteredCritical, true);
  assert.equal(enteredCrit.shouldCue, true);

  // Recovery above 45.2V clears back to normal.
  const recovered = mon.observe(45.5, false, 40_000);
  assert.equal(recovered.tier, 'normal');
  assert.equal(recovered.shouldCue, false);
});

test('playBatteryPureTone plays 2 pulses for low and 3 pulses for critical without ever invoking TTS', async () => {
  const scheduled = [];
  const tones = [];
  const fakeNativeTone = async vol => {
    tones.push(vol);
    return true;
  };
  const fakeSchedule = (fn, ms) => {
    scheduled.push({ fn, ms });
  };

  const flush = () => new Promise(r => setImmediate(r));

  playBatteryPureTone('low', 80, fakeNativeTone, fakeSchedule);
  await flush();
  assert.equal(tones.length, 1);
  assert.equal(scheduled.length, 1);
  scheduled[0].fn();
  await flush();
  assert.equal(tones.length, 2);
  assert.ok(tones[1] < tones[0]);

  tones.length = 0;
  scheduled.length = 0;
  playBatteryPureTone('critical', 40, fakeNativeTone, fakeSchedule);
  await flush();
  assert.equal(tones.length, 1);
  assert.ok(tones[0] >= 0.55);
  assert.equal(scheduled.length, 2);
  for (const item of scheduled) item.fn();
  await flush();
  assert.equal(tones.length, 3);

  // Muted (0%) plays zero pulses.
  tones.length = 0;
  playBatteryPureTone('critical', 0, fakeNativeTone, fakeSchedule);
  await flush();
  assert.equal(tones.length, 0);
});
