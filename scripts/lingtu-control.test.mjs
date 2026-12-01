import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serviceSource = readFileSync(resolve(rootDir, 'src/services/lingtuControl.ts'), 'utf8');
const compiled = ts.transpileModule(serviceSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const mod = { exports: {} };
vm.runInNewContext(compiled, {
  module: mod,
  exports: mod.exports,
  URL,
  Date,
  AbortController,
  setTimeout,
  clearTimeout,
});

const {
  DEFAULT_LINGTU_PORT,
  LINGTU_MODE_LABELS,
  formatLingtuModeLabel,
  isAutonomousLingtuMode,
  resolveLingtuOrigin,
  readLingtuControlState,
  readLingtuMapNames,
  switchLingtuMode,
  stopLingtuMode,
  triggerLingtuEstop,
  resetLingtuEstop,
} = mod.exports;

test('resolveLingtuOrigin derives :5050 from robot host or uses explicit endpoint', () => {
  assert.equal(DEFAULT_LINGTU_PORT, 5050);
  assert.equal(resolveLingtuOrigin({ host: '192.168.66.13' }), 'http://192.168.66.13:5050');
  assert.equal(resolveLingtuOrigin({ host: '192.168.66.13:13145' }), 'http://192.168.66.13:5050');
  assert.equal(resolveLingtuOrigin({ host: 'http://192.168.66.13:13145/' }), 'http://192.168.66.13:5050');
  assert.equal(
    resolveLingtuOrigin({ endpoint: 'https://robot.local:8443/api', host: '192.168.66.13' }),
    'https://robot.local:8443',
  );
  assert.equal(resolveLingtuOrigin({ endpoint: 'ftp://bad.local' }), null);
  assert.equal(resolveLingtuOrigin({ host: '  ' }), null);
});

test('readLingtuControlState merges /api/v1/mode and /api/v1/safety/modes/estop', async () => {
  const transport = async (method, url) => {
    assert.equal(method, 'GET');
    if (url.endsWith('/api/v1/mode')) {
      return {
        status: 200,
        body: JSON.stringify({
          available: true,
          mode: 'nav',
          active_map: 'office_2f',
          teleop_avoid: false,
          map_save_allowed: false,
          switching: false,
          available_modes: ['teleop', 'teleop_avoid', 'map', 'nav', 'explore'],
        }),
      };
    }
    if (url.endsWith('/api/v1/safety/modes/estop')) {
      return {
        status: 200,
        body: JSON.stringify({ active: true, enabled: true }),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const state = await readLingtuControlState('http://192.168.66.13:5050', transport);
  assert.ok(state);
  assert.equal(state.mode, 'nav');
  assert.equal(state.activeMap, 'office_2f');
  assert.equal(state.estopActive, true);
  assert.equal(formatLingtuModeLabel(state.mode, state.estopActive), '已急停');
  assert.equal(formatLingtuModeLabel(state.mode, false), '导航');
  assert.equal(isAutonomousLingtuMode('nav'), true);
  assert.equal(isAutonomousLingtuMode('explore'), true);
  assert.equal(isAutonomousLingtuMode('teleop_avoid'), false);
  assert.equal(isAutonomousLingtuMode('map'), false);
});

test('readLingtuControlState returns null when gateway is unavailable', async () => {
  const unavailable = await readLingtuControlState('http://192.168.66.13:5050', async () => ({
    status: 503,
    body: JSON.stringify({ available: false }),
  }));
  assert.equal(unavailable, null);
});

test('readLingtuMapNames parses and deduplicates saved map names', async () => {
  const names = await readLingtuMapNames('http://192.168.66.13:5050', async () => ({
    status: 200,
    body: JSON.stringify({
      active: 'hall',
      maps: [{ name: 'hall' }, { name: 'lab_1' }, { name: 'hall' }, { name: '' }],
    }),
  }));
  assert.deepEqual([...names], ['hall', 'lab_1']);
});

test('switchLingtuMode posts JSON and maps conflict/lease errors concisely', async () => {
  const requests = [];
  const okResult = await switchLingtuMode(
    'http://192.168.66.13:5050',
    'nav',
    { mapName: 'hall' },
    async (method, url, body) => {
      requests.push({ method, url, body: JSON.parse(body) });
      return {
        status: 200,
        body: JSON.stringify({ ok: true, mode: 'nav', active_map: 'hall' }),
      };
    },
  );
  assert.equal(okResult.ok, true);
  assert.equal(okResult.state?.mode, 'nav');
  assert.equal(okResult.state?.activeMap, 'hall');
  assert.deepEqual(requests, [
    {
      method: 'POST',
      url: 'http://192.168.66.13:5050/api/v1/mode/switch',
      body: { mode: 'nav', map_name: 'hall' },
    },
  ]);

  const estopErr = await switchLingtuMode(
    'http://192.168.66.13:5050',
    'nav',
    {},
    async () => ({ status: 409, body: JSON.stringify({ detail: 'estop_latched' }) }),
  );
  assert.deepEqual({ ...estopErr }, { ok: false, message: '请先解除急停' });

  const saveErr = await switchLingtuMode(
    'http://192.168.66.13:5050',
    'teleop_avoid',
    {},
    async () => ({ status: 409, body: JSON.stringify({ error: 'save_map in progress' }) }),
  );
  assert.deepEqual({ ...saveErr }, { ok: false, message: '保存地图中' });

  const leaseErr = await switchLingtuMode(
    'http://192.168.66.13:5050',
    'explore',
    {},
    async () => ({ status: 403, body: JSON.stringify({ detail: 'control_lease denied' }) }),
  );
  assert.deepEqual({ ...leaseErr }, { ok: false, message: '控权被占用' });
});

test('stopLingtuMode, triggerLingtuEstop, and resetLingtuEstop call exact endpoints', async () => {
  const seen = [];
  const transport = async (method, url, body) => {
    seen.push({ method, url, body: body ? JSON.parse(body) : null });
    return { status: 200, body: JSON.stringify({ ok: true, mode: 'teleop_avoid' }) };
  };

  const stopped = await stopLingtuMode('http://192.168.66.13:5050', 'operator_takeover', transport);
  assert.equal(stopped.ok, true);
  assert.equal(stopped.state?.mode, 'teleop_avoid');

  const estopped = await triggerLingtuEstop('http://192.168.66.13:5050', transport);
  assert.equal(estopped, true);

  const reset = await resetLingtuEstop('http://192.168.66.13:5050', transport);
  assert.equal(reset.ok, true);

  assert.equal(seen[0].url, 'http://192.168.66.13:5050/api/v1/mode/stop');
  assert.deepEqual(seen[0].body, { reason: 'operator_takeover' });
  assert.equal(seen[1].url, 'http://192.168.66.13:5050/api/v1/safety/modes/estop');
  assert.equal(seen[1].body.enabled, true);
  assert.equal(seen[1].body.client_id, 'doso-app');
  assert.equal(seen[2].url, 'http://192.168.66.13:5050/api/v1/estop/reset');
  assert.equal(seen[2].body.reason, 'operator_reset');
});

test('ControlScreen wires dual estop, manual takeover, and clean UI copy', () => {
  const screenSource = readFileSync(resolve(rootDir, 'src/screens/ControlScreen.tsx'), 'utf8');
  const panelSource = readFileSync(resolve(rootDir, 'src/components/LingtuModePanel.tsx'), 'utf8');

  // Dual E-Stop wired across software stop, fallback emergency stop, and G20 stop.
  const estopCalls = screenSource.match(/lingtuEstopRef\.current\?\.\(\)/g) ?? [];
  assert.ok(estopCalls.length >= 3, `Expected >= 3 lingtuEstopRef calls, found ${estopCalls.length}`);

  // Manual takeover wired for both touch stick begin and physical stick movement.
  const takeoverCalls = screenSource.match(/lingtuTakeoverRef\.current\?\.\(\)/g) ?? [];
  assert.ok(takeoverCalls.length >= 2, `Expected >= 2 lingtuTakeoverRef calls, found ${takeoverCalls.length}`);

  // UI labels stay concise and never leak internal protocol/service names.
  const uiCopy = [...Object.values(LINGTU_MODE_LABELS), panelSource].join(' ');
  assert.doesNotMatch(uiCopy, /\b(?:DDS|5050|SSE|SLAM|mapd)\b|暂不可用|暂未接入/);
});
