import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as modes from '../src/features/control/robotModeCapabilities.ts';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/screens/RobotConnectionScreen.tsx', import.meta.url), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

const grpcModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/services/brainstemGrpc.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: grpcModule,
  exports: grpcModule.exports,
  URL,
  require: name => ({
    expo: { requireOptionalNativeModule: () => null },
    'react-native': { Platform: { OS: 'android' } },
    '../features/control/robotModeCapabilities': modes,
  })[name],
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function mount({
  available = true,
  controlAvailable = true,
  lanAvailable = true,
  localIdentityAvailable = false,
  getBrainstemLocalClientIdentity = async () => null,
  strictEndpoints = true,
  ...props
} = {}) {
  const slots = [];
  const cleanups = [];
  const listeners = new Set();
  let cursor = 0;
  let unmounted = false;
  let lateUpdates = 0;
  let nodes = [];

  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => {
        if (unmounted) lateUpdates += 1;
        slots[i] = typeof value === 'function' ? value(slots[i]) : value;
      }];
    },
    useRef(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: initial };
      return slots[i];
    },
    useEffect(effect) {
      const i = cursor++;
      if (!(i in slots)) {
        slots[i] = true;
        cleanups.push(effect());
      }
    },
  };

  const appState = {
    currentState: 'active',
    addEventListener: (_event, callback) => {
      listeners.add(callback);
      return { remove: () => listeners.delete(callback) };
    },
  };

  class BrainstemGrpcError extends Error {
    constructor(code = 'config', message = 'invalid endpoint fixture') {
      super(message);
      this.code = code;
    }
  }

  const allowed = {
    react,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': {
      AppState: appState,
      KeyboardAvoidingView: 'KeyboardAvoidingView',
      Platform: { OS: 'android' },
      ScrollView: 'ScrollView',
      View: 'View',
      StyleSheet: { create: value => value },
    },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '../components/AppText': { Text: 'Text' },
    '../components/OfficialSheet': { OfficialSheet: 'OfficialSheet' },
    '../components/RobotWifiProvisionCard': { RobotWifiProvisionCard: 'RobotWifiProvisionCard' },
    '../services/brainstemControl': { isBrainstemControlAvailable: () => controlAvailable },
    '../services/brainstemGrpc': {
      BrainstemGrpcError: strictEndpoints ? grpcModule.exports.BrainstemGrpcError : BrainstemGrpcError,
      getBrainstemLocalClientIdentity,
      isBrainstemGrpcAvailable: () => available,
      isBrainstemLanAvailable: () => lanAvailable,
      isBrainstemLocalIdentityAvailable: () => localIdentityAvailable,
      validateBrainstemEndpoint: strictEndpoints
        ? grpcModule.exports.validateBrainstemEndpoint
        : (host, port) => {
          if (!host || !Number(port)) throw new BrainstemGrpcError();
          return { host, port: Number(port) };
        },
    },
    './WifiDiscoveryPanel': {
      RobotDiscoveryPanel: 'RobotDiscoveryPanel',
      WifiDiscoveryPanel: 'WifiDiscoveryPanel',
    },
  };

  const module = { exports: {} };
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    require: name => {
      assert.ok(name in allowed, `unexpected dependency ${name}`);
      return allowed[name];
    },
    AbortController,
    String,
    Boolean,
  });

  let currentProps = { onBack() {}, ...props };
  function render(patch = {}) {
    currentProps = { ...currentProps, ...patch };
    cursor = 0;
    nodes = [];
    const walk = node => {
      if (node == null || typeof node === 'boolean') return;
      if (Array.isArray(node)) return node.forEach(walk);
      if (typeof node !== 'object') {
        nodes.push({ type: 'copy', value: String(node) });
        return;
      }
      nodes.push(node);
      walk(node.props?.children);
    };
    walk(module.exports.RobotConnectionScreen(currentProps));
  }

  render();
  return {
    render,
    get lateUpdates() { return lateUpdates; },
    get copy() { return nodes.filter(n => n.type === 'copy').map(n => n.value).join(' '); },
    element: id => nodes.find(n => n.props?.testID === id),
    sheet: () => nodes.find(n => n.type === 'OfficialSheet'),
    background() {
      appState.currentState = 'background';
      for (const callback of listeners) callback('background');
      render();
    },
    foreground() {
      appState.currentState = 'active';
      for (const callback of listeners) callback('active');
      render();
    },
    unmount() {
      unmounted = true;
      for (const cleanup of cleanups) cleanup?.();
    },
  };
}

test('renders unified single-column sheet reusing RobotDiscoveryPanel without legacy presets, read-only probes, or dev gates', () => {
  const onDisconnect = async () => {};
  const connectedRobot = { id: 'THUNDER-01', name: 'THUNDER-01', host: '192.168.66.64', port: 13145, channel: 'wifi' };
  const host = mount({
    initialEndpoint: { host: '192.168.66.64', port: 13145, transport: 'lan-dev' },
    connectedRobot,
    onDisconnect,
    onOpenControl: async () => true,
  });

  assert.equal(host.sheet().props.title, '连接机器狗');
  const panel = host.element('connection-wifi-discovery');
  assert.ok(panel);
  assert.equal(panel.type, 'RobotDiscoveryPanel');
  assert.equal(panel.props.variant, 'sheet');
  assert.equal(panel.props.surfaceTone, 'dark');
  assert.equal(panel.props.autoScan, true);
  assert.equal(panel.props.disabled, false);
  assert.equal(panel.props.connectedRobot, connectedRobot);
  assert.equal(panel.props.onDisconnect, onDisconnect);
  assert.equal(typeof panel.props.onQuickConnect, 'function');
  const provisionCard = host.element('connection-robot-wifi-provision');
  assert.ok(provisionCard, 'shows robot Wi-Fi provision card when connected');
  assert.equal(provisionCard.props.host, '192.168.66.64');

  for (const legacyId of [
    'robot-preset-lan',
    'robot-preset-hotspot',
    'robot-grpc-host',
    'robot-grpc-port',
    'robot-grpc-read',
    'robot-grpc-certificate',
    'robot-wire-transport',
    'connection-transport-tabs',
    'connection-transport-ble',
    'connection-transport-navigation',
    'brainstem-integration-readiness',
  ]) {
    assert.equal(host.element(legacyId), undefined, `legacy node ${legacyId} must be removed`);
  }

  assert.doesNotMatch(source, /局域网|只读检查|只读状态|控制权|租约|配对证书|doso-g20@robot|192\.168\.66\.64|192\.168\.66\.13/);
  host.unmount();
});

test('validates private IP and opens control with endpoint, AbortSignal, and robot meta without aborting after success', async () => {
  const calls = [];
  const host = mount({
    lanAvailable: true,
    onOpenControl: async (endpoint, principal, signal, meta) => {
      calls.push({ endpoint, principal, signal, meta });
      return true;
    },
  });

  const panel = host.element('connection-wifi-discovery');
  const meta = { id: 'THUNDER-01', name: 'THUNDER-01', channel: 'wifi' };
  const ok = await panel.props.onQuickConnect('192.168.66.82', 13145, meta);
  host.render();

  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.deepEqual({ ...calls[0].endpoint }, { host: '192.168.66.82', port: 13145, transport: 'lan-dev' });
  assert.equal(calls[0].principal, '');
  assert.equal(calls[0].signal.aborted, false);
  assert.deepEqual(calls[0].meta, meta);

  // Unmounting after a committed live session must NOT abort that session.
  host.unmount();
  assert.equal(calls[0].signal.aborted, false);
});

test('rejects invalid or public IP addresses before invoking onOpenControl', async () => {
  let attempts = 0;
  const host = mount({
    lanAvailable: true,
    onOpenControl: async () => { attempts += 1; return true; },
  });

  for (const invalid of ['8.8.8.8', '192.168.66.064', 'robot.example.test', '::1', '']) {
    const ok = await host.element('connection-wifi-discovery').props.onQuickConnect(invalid, 13145);
    host.render();
    assert.equal(ok, false, `${invalid} must be rejected`);
    assert.equal(host.element('robot-connection-feedback').props.children.props.children, '地址无效');
  }
  assert.equal(attempts, 0);
  host.unmount();
});

test('reports concise failure when onOpenControl returns false or rejects and keeps screen usable', async () => {
  let failMode = 'false';
  const host = mount({
    onOpenControl: async () => {
      if (failMode === 'throw') throw new Error('network');
      return false;
    },
  });

  assert.equal(await host.element('connection-wifi-discovery').props.onQuickConnect('192.168.66.82', 13145), false);
  host.render();
  assert.equal(host.element('robot-connection-feedback').props.children.props.children, '连接失败');
  assert.equal(host.element('connection-wifi-discovery').props.disabled, false);

  failMode = 'throw';
  assert.equal(await host.element('connection-wifi-discovery').props.onQuickConnect('192.168.66.82', 13145), false);
  host.render();
  assert.equal(host.element('robot-connection-feedback').props.children.props.children, '连接失败');
  assert.equal(host.element('connection-wifi-discovery').props.disabled, false);
  host.unmount();
});

test('backgrounding, pressing Back, and unmounting abort an in-flight connection without late state updates', async () => {
  for (const mode of ['background', 'back', 'unmount']) {
    const pending = deferred();
    let capturedSignal = null;
    let backed = 0;
    const host = mount({
      onBack: () => { backed += 1; },
      onOpenControl: async (_ep, _principal, signal) => {
        capturedSignal = signal;
        return await pending.promise;
      },
    });

    const connecting = host.element('connection-wifi-discovery').props.onQuickConnect('192.168.66.82', 13145);
    host.render();
    assert.equal(host.element('connection-wifi-discovery').props.disabled, true);
    assert.equal(capturedSignal.aborted, false);

    if (mode === 'background') {
      host.background();
    } else if (mode === 'back') {
      host.sheet().props.onBack();
      assert.equal(backed, 1);
    } else {
      host.unmount();
    }

    assert.equal(capturedSignal.aborted, true, `signal aborted on ${mode}`);
    pending.resolve(true);
    const result = await connecting;
    assert.equal(result, false);
    if (mode === 'unmount') {
      assert.equal(host.lateUpdates, 0, 'no setState after unmount');
    } else {
      host.unmount();
    }
  }
});

test('readOnlyPreview disables discovery and blocks connection attempts cleanly', async () => {
  let attempts = 0;
  const host = mount({
    readOnlyPreview: true,
    onOpenControl: async () => { attempts += 1; return true; },
  });

  assert.equal(host.element('robot-connection-preview').props.children.props.children, '预览模式');
  const panel = host.element('connection-wifi-discovery');
  assert.equal(panel.props.autoScan, false);
  assert.equal(panel.props.disabled, true);

  const ok = await panel.props.onQuickConnect('192.168.66.82', 13145);
  assert.equal(ok, false);
  assert.equal(attempts, 0);
  host.unmount();
});

test('unavailable native transport blocks connection with concise update message', async () => {
  let attempts = 0;
  const host = mount({
    available: false,
    onOpenControl: async () => { attempts += 1; return true; },
  });

  const ok = await host.element('connection-wifi-discovery').props.onQuickConnect('192.168.66.82', 13145);
  host.render();
  assert.equal(ok, false);
  assert.equal(attempts, 0);
  assert.equal(host.element('robot-connection-feedback').props.children.props.children, '请更新应用');
  host.unmount();
});

test('tapping Wi-Fi handover while quick-connect is in flight never strands busyRef or locks the connection screen', async () => {
  const firstOpen = deferred();
  const calls = [];
  const host = mount({
    lanAvailable: true,
    connectedRobot: { id: 'robot-A', name: 'THUNDER-A', host: '192.168.50.1', port: 13145, channel: 'hotspot' },
    onOpenControl: async (endpoint) => {
      calls.push(endpoint.host);
      if (calls.length === 1) return await firstOpen.promise;
      return true;
    },
  });

  // 1. Start a quick-connect handshake (busyRef becomes true).
  const firstConnect = host.element('connection-wifi-discovery').props.onQuickConnect('192.168.66.82', 13145);
  host.render();
  assert.equal(host.element('connection-wifi-discovery').props.disabled, true);

  // 2. Operator taps Wi-Fi handover ("切至此 IP") while firstConnect is still in flight.
  await host.element('connection-robot-wifi-provision').props.onSwitchToRobotIp('192.168.1.94');
  // Handover must reject immediately without invalidating firstConnect or stranding busyRef.
  assert.deepEqual(calls, ['192.168.66.82']);

  // 3. First quick-connect settles -> busyRef MUST clear so the screen remains interactive for new connects!
  firstOpen.resolve(false);
  assert.equal(await firstConnect, false);
  host.render();
  assert.equal(host.element('connection-wifi-discovery').props.disabled, false, 'screen must not be stranded in connecting state');

  // 4. Subsequent quick-connect succeeds cleanly.
  const secondOk = await host.element('connection-wifi-discovery').props.onQuickConnect('192.168.1.94', 13145);
  assert.equal(secondOk, true);
  assert.deepEqual(calls, ['192.168.66.82', '192.168.1.94']);
  host.unmount();
});

test('TLS target switch awaits onPrepareTargetSwitch before requesting native local client identity', async () => {
  const events = [];
  const opened = [];
  const host = mount({
    lanAvailable: false,
    localIdentityAvailable: true,
    connectedRobot: { id: 'robot-A', name: 'THUNDER-A', host: '192.168.66.64', port: 13145, channel: 'wifi' },
    onPrepareTargetSwitch: async () => {
      events.push('prepare-start');
      await new Promise(resolve => setImmediate(resolve));
      events.push('prepare-done');
    },
    getBrainstemLocalClientIdentity: async (req) => {
      events.push(`identity:${req.host}:${req.robotId}`);
      return { status: 'ready', identityAlias: 'local:robot-B', principal: 'doso-local-b' };
    },
    onOpenControl: async (endpoint, principal) => {
      events.push(`open:${endpoint.host}:${endpoint.clientIdentityAlias}:${principal}`);
      opened.push({ endpoint, principal });
      return true;
    },
  });

  const ok = await host.element('connection-wifi-discovery').props.onQuickConnect('192.168.66.65', 13145, {
    id: 'robot-B',
    idVerified: true,
    channel: 'wifi',
  });
  assert.equal(ok, true);
  assert.deepEqual(events, [
    'prepare-start',
    'prepare-done',
    'identity:192.168.66.65:robot-B',
    'open:192.168.66.65:local:robot-B:doso-local-b',
  ]);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].endpoint.transport, 'tls');
  host.unmount();

  // Verify App.tsx wires onPrepareTargetSwitch into RobotConnectionScreen and releases control before TLS identity lookup.
  const appSrc = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  assert.match(appSrc, /<RobotConnectionScreen[\s\S]*?onPrepareTargetSwitch=\{\(\) => brainstemControl\.disconnect\(\)\}/);
  assert.match(
    appSrc,
    /brainstemControlRef\.current\.state\.connected[\s\S]*?await brainstemControlRef\.current\.disconnect\(\);[\s\S]*?getBrainstemLocalClientIdentity\(/,
  );
});
