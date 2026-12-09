import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);

function load(path, stubs = {}, globals = {}) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    fileName: path,
    compilerOptions: {
      ...(path.endsWith('.tsx') ? { jsx: ts.JsxEmit.ReactJSX } : {}),
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    setTimeout,
    clearTimeout,
    Promise,
    Date,
    Object,
    Array,
    Map,
    Set,
    Number,
    String,
    Boolean,
    Math,
    JSON,
    Error,
    RegExp,
    ...globals,
    require: name => {
      if (!(name in stubs)) throw new Error(`unexpected dependency ${name} in ${path}`);
      return stubs[name];
    },
  }, { filename: path });
  return module.exports;
}

const rules = load('src/features/robot-lifecycle/robotHotspotRules.ts');
const session = load('src/features/robot-lifecycle/wifiDiscoverySession.ts', {
  './robotHotspotRules': rules,
});
const copy = load('src/features/robot-lifecycle/wifiDiscoveryCopy.ts', {
  './robotHotspotRules': rules,
  './wifiDiscoverySession': session,
});
const recentStoreMod = load('src/features/robot-lifecycle/recentRobotsStore.ts', {
  'expo-secure-store': {
    getItemAsync: async () => null,
    setItemAsync: async () => {},
    deleteItemAsync: async () => {},
  },
  './robotHotspotRules': rules,
  './wifiDiscoverySession': session,
});

function createMemoryRecentStore(initial = []) {
  let raw = initial.length > 0 ? JSON.stringify({ version: 1, robots: initial }) : null;
  const store = recentStoreMod.createRecentRobotsStore({
    async getItem() { return raw; },
    async setItem(_k, value) { raw = value; },
    async removeItem() { raw = null; },
  });
  return {
    store,
    peekRaw: () => {
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : (parsed.robots ?? []);
    },
  };
}

function depsChanged(prev, next) {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function mount({
  adapter,
  host = '',
  port = '13145',
  autoScan = true,
  scanTrigger = 0,
  connectedRobot = null,
  disabled = false,
  variant = 'settings',
  initialRecent = [],
  onQuickConnect,
  onDisconnect,
} = {}) {
  const slots = [];
  const effectSlots = [];
  let cursor = 0;
  let unmounted = false;
  const listeners = new Set();
  const applied = [];
  const quickConnects = [];
  const releaseRef = { current() {} };
  const mem = createMemoryRecentStore(initialRecent);

  const appState = {
    currentState: 'active',
    addEventListener(_event, callback) {
      listeners.add(callback);
      return { remove: () => listeners.delete(callback) };
    },
  };

  let pendingEffects = [];
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => {
        if (unmounted) return;
        slots[i] = typeof value === 'function' ? value(slots[i]) : value;
      }];
    },
    useRef(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: initial };
      return slots[i];
    },
    useMemo(factory, deps) {
      const i = cursor++;
      if (!(i in slots) || depsChanged(slots[i].deps, deps)) {
        slots[i] = { value: factory(), deps };
      }
      return slots[i].value;
    },
    useCallback(fn, deps) {
      const i = cursor++;
      if (!(i in slots) || depsChanged(slots[i].deps, deps)) {
        slots[i] = { fn, deps };
      }
      return slots[i].fn;
    },
    useEffect(effect, deps) {
      const i = cursor++;
      const prev = effectSlots[i];
      if (!prev || deps === undefined || depsChanged(prev.deps, deps)) {
        pendingEffects.push({ index: i, effect, deps });
      }
    },
  };

  const rnStub = {
    Animated: { View: 'View' },
    Easing: {},
    AppState: appState,
    Linking: { openSettings: async () => { applied.push('settings'); } },
    Pressable: 'Pressable',
    View: 'View',
    StyleSheet: { create: value => value },
  };

  const hookMod = load('src/features/robot-lifecycle/useRobotDiscovery.ts', {
    react,
    'react-native': rnStub,
    './recentRobotsStore': recentStoreMod,
    './robotHotspotRules': rules,
    './wifiDiscoveryAdapter': { wifiDiscoveryAdapter: adapter },
    './wifiDiscoveryCopy': copy,
    './wifiDiscoverySession': session,
  });

  const panel = load('src/screens/WifiDiscoveryPanel.tsx', {
    react,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'react-native': rnStub,
    '../components/AppText': { Text: 'Text', TextInput: 'TextInput' },
    '../appearance': {
      getProductAppearance: () => ({
        surface: '#242423', border: '#343432', ink: '#E8E8E6', secondary: '#A0A09B',
        blue: '#98D1FF', blueSoft: '#292F33', blueInk: '#A3B7C5',
        action: '#F0F4FE', actionInk: '#1C1C1B',
      }),
    },
    '../theme': { useAppTheme: () => ({ colors: { background: '#1C1C1B', surface: '#242423', line: '#343432' }, isDark: true }) },
    '../typography': { typography: { label: {}, supporting: {} } },
    '../features/robot-lifecycle/recentRobotsStore': recentStoreMod,
    '../features/robot-lifecycle/useRobotDiscovery': hookMod,
    '../features/robot-lifecycle/wifiDiscoveryCopy': copy,
    '../features/robot-lifecycle/robotHotspotRules': rules,
    '../features/robot-lifecycle/wifiDiscoveryAdapter': { wifiDiscoveryAdapter: adapter },
    '../features/robot-lifecycle/wifiDiscoverySession': session,
  });

  let nodes = [];
  let currentProps = {
    host,
    port,
    autoScan,
    scanTrigger,
    connectedRobot,
    disabled,
    variant,
  };

  function flushEffects() {
    const queue = pendingEffects;
    pendingEffects = [];
    for (const item of queue) {
      const prev = effectSlots[item.index];
      if (prev?.cleanup) prev.cleanup();
      const cleanup = item.effect();
      effectSlots[item.index] = {
        deps: item.deps,
        cleanup: typeof cleanup === 'function' ? cleanup : null,
      };
    }
  }

  function render(patch = {}) {
    currentProps = { ...currentProps, ...patch };
    cursor = 0;
    nodes = [];
    pendingEffects = [];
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
    walk(panel.WifiDiscoveryPanel({
      adapter,
      recentStore: mem.store,
      autoScan: currentProps.autoScan,
      scanTrigger: currentProps.scanTrigger,
      connectedRobot: currentProps.connectedRobot,
      disabled: currentProps.disabled,
      variant: currentProps.variant,
      currentHost: currentProps.host,
      currentPort: currentProps.port,
      onApplyAddress: (nextHost, nextPort) => applied.push([nextHost, nextPort]),
      onQuickConnect: async (nextHost, nextPort, meta) => {
        quickConnects.push([nextHost, nextPort, meta]);
        if (onQuickConnect) return await onQuickConnect(nextHost, nextPort, meta);
        return true;
      },
      onDisconnect,
      releaseRef,
    }));
    flushEffects();
  }

  async function settle(delayMs = 10) {
    await new Promise(resolve => setTimeout(resolve, delayMs));
    render();
    await new Promise(resolve => setTimeout(resolve, 0));
    render();
  }

  render();
  return {
    panel,
    applied,
    quickConnects,
    releaseRef,
    recentStore: mem.store,
    peekRecent: mem.peekRaw,
    render,
    settle,
    setAppState(next) {
      appState.currentState = next;
      for (const callback of listeners) callback(next);
    },
    unmount() {
      unmounted = true;
      for (const slot of effectSlots) slot?.cleanup?.();
    },
    get copy() { return nodes.filter(node => node.type === 'copy').map(node => node.value).join(' '); },
    element: id => nodes.find(node => node.props?.testID === id),
    elementsByPrefix: prefix => nodes.filter(node => typeof node.props?.testID === 'string' && node.props.testID.startsWith(prefix)),
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const FORBIDDEN_UI_JARGON = /gRPC|mDNS|Avahi|NsdManager|UDP|\bLAN\b|SSID|13145|13147|只读|控制权|租约|mTLS|\bTLS\b|rssi|信号格|局域网|RFC1918/i;

const lanRobotA = {
  host: '192.168.66.64',
  port: 13145,
  serviceName: 'DOSO-THUNDER-001',
  robotId: 'THUNDER-01',
  displayName: 'THUNDER-01',
  model: 'THUNDER 01',
  apSsid: 'DOSO-AB12CD',
  videoPort: 5050,
  transport: 'lan-dev',
  brainstemReachable: true,
  otaReachable: true,
};

test('exports RobotDiscoveryPanel alias, auto-scans on mount, streams live robots over 0ms recents without fake signal bars or jargon', async () => {
  const lanDeferred = deferred();
  let streamCb = null;
  const view = mount({
    initialRecent: [{
      id: 'THUNDER-01',
      name: 'THUNDER-01',
      model: 'THUNDER 01',
      host: '192.168.66.64',
      port: 13145,
      channel: 'wifi',
      lastConnectedAt: 1_700_000_000_000,
    }],
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      async scan() { return { ssids: ['TopSpeed5GCPE-5525'], throttled: false }; },
      async currentSsid() { return 'TopSpeed5GCPE-5525'; },
      async joinedHotspotSsid() { return null; },
      onLanRobotFound(cb) {
        streamCb = cb;
        return { remove() { streamCb = null; } };
      },
      discoverLanRobots: () => lanDeferred.promise,
      async stopLanDiscovery() {},
      async joinKnownHotspot() { return 'joined'; },
      async releaseJoinedNetwork() {},
    },
  });

  assert.equal(view.panel.RobotDiscoveryPanel, view.panel.WifiDiscoveryPanel);
  await view.settle();

  // At 0ms while scanning, recent robot appears immediately in "检测中…" state.
  assert.ok(view.element('wifi-discovery-item-THUNDER-01'));
  assert.match(view.copy, /检测中…/);
  assert.equal(view.elementsByPrefix('wifi-discovery-signal-').length, 0, 'no fake signal bars');
  assert.doesNotMatch(view.copy, FORBIDDEN_UI_JARGON);

  // Live streaming callback promotes the recent robot to online in-place with zero duplication.
  streamCb(lanRobotA);
  view.render();
  assert.equal(view.elementsByPrefix('wifi-discovery-item-').length, 1);
  assert.equal(view.element('wifi-discovery-title-THUNDER-01').props.children, 'THUNDER-01');
  assert.match(view.element('wifi-discovery-meta-THUNDER-01').props.children, /192\.168\.66\.64/);
  assert.doesNotMatch(view.copy, /检测中…|离线/);
  assert.ok(view.element('wifi-discovery-connect-THUNDER-01'));

  lanDeferred.resolve({ robots: [lanRobotA], timedOut: false });
  await view.settle();
  assert.doesNotMatch(view.copy, FORBIDDEN_UI_JARGON);
  assert.doesNotMatch(view.copy, /TopSpeed5GCPE-5525/);
  view.unmount();
});

test('1-tap hotspot connect auto-joins hotspot, connects 192.168.50.1, exposes restore button, and saves recent robot', async () => {
  const events = [];
  let heldSsid = null;
  const view = mount({
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: false,
      async scan() { return { ssids: ['DOSO-AB12CD'], throttled: false }; },
      async currentSsid() { return 'HomeWiFi'; },
      async joinedHotspotSsid() { return heldSsid; },
      async joinKnownHotspot(ssid) {
        events.push(['join', ssid]);
        heldSsid = ssid;
        return 'joined';
      },
      async releaseJoinedNetwork() {
        events.push(['release']);
        heldSsid = null;
      },
    },
    onQuickConnect: async (host, port, meta) => {
      events.push(['connect', host, port, meta.channel, meta.hotspotSsid]);
      return true;
    },
  });

  await view.settle();
  const btn = view.element('wifi-discovery-connect-hotspot:DOSO-AB12CD');
  assert.ok(btn);

  await btn.props.onPress();
  await view.settle(600);

  assert.deepEqual(events, [
    ['join', 'DOSO-AB12CD'],
    ['connect', '192.168.50.1', 13145, 'hotspot', 'DOSO-AB12CD'],
  ]);
  assert.ok(view.element('wifi-discovery-release'), 'shows 恢复原网络 pill while hotspot is held');
  assert.equal(view.peekRecent().length, 1);
  assert.equal(view.peekRecent()[0].channel, 'hotspot');
  assert.equal(view.peekRecent()[0].hotspotSsid, 'DOSO-AB12CD');

  // Tapping 恢复原网络 releases temporary hotspot binding cleanly.
  await view.element('wifi-discovery-release').props.onPress();
  await view.settle();
  assert.deepEqual(events.at(-1), ['release']);
  assert.equal(view.element('wifi-discovery-release'), undefined);
  view.unmount();
});

test('switching from a held hotspot to a same-Wi-Fi robot releases hotspot before connecting', async () => {
  const order = [];
  let heldSsid = 'DOSO-AB12CD';
  const view = mount({
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      async scan() { return { ssids: [], throttled: false }; },
      async currentSsid() { return 'LabWiFi'; },
      async joinedHotspotSsid() { return heldSsid; },
      async discoverLanRobots() { return { robots: [lanRobotA], timedOut: false }; },
      async stopLanDiscovery() {},
      async joinKnownHotspot() { return 'joined'; },
      async releaseJoinedNetwork() {
        order.push('release');
        heldSsid = null;
      },
    },
    onQuickConnect: async (host) => {
      order.push(`connect:${host}`);
      return true;
    },
  });

  await view.settle();
  await view.element('wifi-discovery-connect-THUNDER-01').props.onPress();
  await view.settle();

  assert.deepEqual(order, ['release', 'connect:192.168.66.64']);
  view.unmount();
});

test('pinned connected banner deduplicates the active robot from the list and invokes onDisconnect', async () => {
  let disconnects = 0;
  const view = mount({
    connectedRobot: {
      id: 'THUNDER-01',
      name: 'THUNDER-01',
      model: 'THUNDER 01',
      host: '192.168.66.64',
      port: 13145,
      channel: 'wifi',
    },
    onDisconnect: async () => { disconnects += 1; },
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      async scan() { return { ssids: [], throttled: false }; },
      async currentSsid() { return 'LabWiFi'; },
      async joinedHotspotSsid() { return null; },
      async discoverLanRobots() { return { robots: [lanRobotA], timedOut: false }; },
      async stopLanDiscovery() {},
      async joinKnownHotspot() { return 'joined'; },
      async releaseJoinedNetwork() {},
    },
  });

  await view.settle();
  assert.ok(view.element('wifi-discovery-connected-banner'));
  assert.match(view.copy, /已连接 · 192\.168\.66\.64 · 同一 Wi-Fi/);
  assert.equal(view.element('wifi-discovery-item-THUNDER-01'), undefined, 'connected robot must not duplicate in list');

  await view.element('wifi-discovery-disconnect').props.onPress();
  await view.settle();
  assert.equal(disconnects, 1);
  view.unmount();
});

test('manual IP entry is collapsed by default, omits port box, enforces Android non-clipping input style, and validates private IP', async () => {
  const view = mount({
    autoScan: false,
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      async scan() { return { ssids: [], throttled: false }; },
      async currentSsid() { return null; },
      async discoverLanRobots() { return { robots: [], timedOut: false }; },
      async stopLanDiscovery() {},
      async joinKnownHotspot() { return 'joined'; },
      async releaseJoinedNetwork() {},
    },
  });

  assert.equal(view.element('wifi-discovery-manual-input'), undefined, 'manual IP folded by default');
  assert.doesNotMatch(view.copy, /192\.168\.66\.64|192\.168\.66\.13|192\.168\.66\.190|192\.168\.66\.1/);

  // Expand manual IP disclosure.
  view.element('wifi-discovery-manual-toggle').props.onPress();
  view.render();
  const input = view.element('wifi-discovery-manual-input');
  assert.ok(input);
  assert.equal(input.props.value, '', 'no hardcoded IP prefilled');
  const flatStyle = Object.assign({}, ...[input.props.style].flat(Infinity).filter(Boolean));
  assert.equal(flatStyle.height, 38);
  assert.equal(flatStyle.paddingVertical, 0);
  assert.equal(flatStyle.textAlignVertical, 'center');
  assert.equal(flatStyle.includeFontPadding, false);

  // Public IP rejected cleanly.
  input.props.onChangeText('8.8.8.8');
  view.render();
  view.element('wifi-discovery-manual-connect').props.onPress();
  await view.settle();
  assert.equal(view.quickConnects.length, 0);
  assert.ok(view.element('wifi-discovery-error'));
  assert.match(view.copy, /地址无效/);

  // Private IP connects with implicit default port (no exposed port box).
  view.element('wifi-discovery-manual-input').props.onChangeText('192.168.66.77');
  view.render();
  view.element('wifi-discovery-manual-connect').props.onPress();
  await view.settle();
  assert.equal(view.quickConnects.length, 1);
  assert.equal(view.quickConnects[0][0], '192.168.66.77');
  assert.equal(view.quickConnects[0][1], 13145);
  assert.doesNotMatch(view.copy, FORBIDDEN_UI_JARGON);
  view.unmount();
});

test('offline recent robots show 重连 and support removing from recent list', async () => {
  const view = mount({
    initialRecent: [{
      id: 'THUNDER-02',
      name: 'THUNDER-02',
      host: '192.168.66.99',
      port: 13145,
      channel: 'wifi',
      lastConnectedAt: 1_700_000_000_000,
    }],
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      async scan() { return { ssids: [], throttled: false }; },
      async currentSsid() { return null; },
      async discoverLanRobots() { return { robots: [], timedOut: false }; },
      async stopLanDiscovery() {},
      async joinKnownHotspot() { return 'joined'; },
      async releaseJoinedNetwork() {},
    },
  });

  await view.settle();
  assert.ok(view.element('wifi-discovery-item-THUNDER-02'));
  assert.match(view.copy, /离线/);
  assert.match(view.copy, /重连/);

  const removeBtn = view.element('wifi-discovery-remove-THUNDER-02');
  assert.ok(removeBtn);
  await removeBtn.props.onPress();
  await view.settle();
  assert.equal(view.element('wifi-discovery-item-THUNDER-02'), undefined);
  assert.equal(view.peekRecent().length, 0);
  view.unmount();
});

test('Android missing hotspot permission does not block LAN robots and exposes non-blocking 搜索热点 & 去设置 actions', async () => {
  let permState = 'permission_denied';
  let lanAvailable = true;
  const view = mount({
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      async hasHotspotScanPermission() { return false; },
      async scan() {
        if (permState === 'permission_blocked') throw Object.assign(new Error('blocked'), { code: 'permission_blocked' });
        return { ssids: ['DOSOrobotics'], throttled: false };
      },
      async currentSsid() { return null; },
      async discoverLanRobots() { return { robots: lanAvailable ? [lanRobotA] : [], timedOut: false }; },
      async stopLanDiscovery() {},
      async joinKnownHotspot() { return 'joined'; },
      async releaseJoinedNetwork() {},
    },
  });

  await view.settle();
  // LAN robot still surfaced despite missing hotspot permission!
  assert.ok(view.element('wifi-discovery-item-THUNDER-01'));
  const requestBtn = view.element('wifi-discovery-allow-hotspot');
  assert.ok(requestBtn, 'non-blocking 搜索热点 action shown');

  permState = 'permission_blocked';
  lanAvailable = false;
  requestBtn.props.onPress();
  await view.settle();
  const settingsBtn = view.element('wifi-discovery-settings');
  assert.ok(settingsBtn, '去设置 shown when permission permanently blocked');
  settingsBtn.props.onPress();
  await view.settle();
  assert.deepEqual(view.applied, ['settings']);
  view.unmount();
});

test('iOS exposes 机器狗热点 quick connect without preachy disclaimers and scanTrigger refreshes without remount', async () => {
  let lanCalls = 0;
  const joined = [];
  const view = mount({
    adapter: {
      platform: 'ios-current',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      async scan() { throw new Error('ios cannot scan'); },
      async currentSsid() { return null; },
      async discoverLanRobots() { lanCalls += 1; return { robots: [], timedOut: false }; },
      async stopLanDiscovery() {},
      async joinKnownHotspot(ssid) { joined.push(ssid); return 'cancelled'; },
      async releaseJoinedNetwork() {},
    },
  });

  await view.settle();
  assert.equal(lanCalls, 1);
  assert.ok(view.element('wifi-discovery-ios-hotspot-connect'));
  assert.doesNotMatch(view.copy, FORBIDDEN_UI_JARGON);

  view.element('wifi-discovery-ios-hotspot-connect').props.onPress();
  await view.settle();
  assert.deepEqual(joined, ['DOSOrobotics']);
  assert.equal(view.quickConnects.length, 0, 'cancelled hotspot join does not connect');

  // Incrementing scanTrigger triggers a fresh scan on the same mounted instance.
  view.render({ scanTrigger: 1 });
  await view.settle();
  assert.equal(lanCalls, 2);
  view.unmount();
});

test('stopping, backgrounding, and unmounting cancel active discovery and ignore stale results', async () => {
  for (const mode of ['stop', 'background', 'unmount']) {
    const lan = deferred();
    let stopLanCalls = 0;
    const view = mount({
      adapter: {
        platform: 'android-scan',
        canJoinKnownHotspot: true,
        canDiscoverLan: true,
        async scan() { return { ssids: [], throttled: false }; },
        async currentSsid() { return null; },
        discoverLanRobots: () => lan.promise,
        async stopLanDiscovery() { stopLanCalls += 1; },
        async joinKnownHotspot() { return 'joined'; },
        async releaseJoinedNetwork() {},
      },
    });

    await view.settle(2);
    assert.ok(view.element('wifi-discovery-search'));

    if (mode === 'stop') {
      view.element('wifi-discovery-search').props.onPress();
      view.render();
    } else if (mode === 'background') {
      view.setAppState('background');
      view.render();
    } else {
      view.unmount();
    }

    assert.ok(stopLanCalls >= 1, `stopLanDiscovery invoked on ${mode}`);
    lan.resolve({ robots: [lanRobotA], timedOut: false });
    await Promise.resolve();
    await Promise.resolve();
    if (mode !== 'unmount') {
      view.render();
      assert.equal(view.element('wifi-discovery-item-THUNDER-01'), undefined, `stale result ignored on ${mode}`);
      view.unmount();
    }
  }
});

test('Android hotspot join sheet background pause keeps hotspot join alive without releasing network', async () => {
  const join = deferred();
  const releases = [];
  const view = mount({
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: false,
      async scan() { return { ssids: ['DOSOrobotics'], throttled: false }; },
      async currentSsid() { return null; },
      async joinedHotspotSsid() { return null; },
      joinKnownHotspot: () => join.promise,
      async releaseJoinedNetwork() { releases.push('release'); },
    },
  });

  await view.settle();
  const pending = view.element('wifi-discovery-connect-hotspot:DOSOrobotics').props.onPress();
  view.render();
  view.setAppState('background');
  view.render();
  assert.deepEqual(releases, []);

  join.resolve('joined');
  await pending;
  await view.settle(600);
  assert.deepEqual(releases, []);
  assert.equal(view.quickConnects.length, 1);
  assert.equal(view.quickConnects[0][0], '192.168.50.1');
  view.unmount();
});

test('secured WPA2 hotspot auto-passes default passphrase, reveals inline custom password + system Wi-Fi on failure, and retries with custom passphrase', async () => {
  const joinCalls = [];
  let wifiSettingsOpened = 0;
  const view = mount({
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: false,
      async scan() {
        return {
          ssids: ['DOSO-03'],
          securedSsids: ['DOSO-03'],
          throttled: false,
        };
      },
      async currentSsid() { return 'OfficeWiFi'; },
      async joinedHotspotSsid() { return null; },
      async joinKnownHotspot(ssid, passphrase) {
        joinCalls.push([ssid, passphrase]);
        if (passphrase === 'custom10ch') return 'joined';
        return 'cancelled';
      },
      async openWifiSettings() {
        wifiSettingsOpened += 1;
        return true;
      },
      async releaseJoinedNetwork() {},
    },
  });

  await view.settle();
  const btn = view.element('wifi-discovery-connect-hotspot:DOSO-03');
  assert.ok(btn);

  // First click tries default WPA2 passphrase 'dosorobotics'; cancelled opens inline password prompt + system Wi-Fi fallback.
  await btn.props.onPress();
  await view.settle();
  assert.deepEqual(joinCalls, [['DOSO-03', 'dosorobotics']]);
  assert.ok(view.element('wifi-discovery-pass-prompt-hotspot:DOSO-03'));
  assert.ok(view.element('wifi-discovery-hotspot-open-wifi'));
  assert.doesNotMatch(view.copy, FORBIDDEN_UI_JARGON);

  // Tapping 系统 Wi-Fi invokes native openWifiSettings.
  await view.element('wifi-discovery-hotspot-open-wifi').props.onPress();
  assert.equal(wifiSettingsOpened, 1);

  // Typing custom 10-char password and submitting succeeds and connects 192.168.50.1.
  view.element('wifi-discovery-hotspot-pass-input').props.onChangeText('custom10ch');
  view.render();
  await view.element('wifi-discovery-hotspot-pass-submit').props.onPress();
  await view.settle(600);
  assert.deepEqual(joinCalls, [['DOSO-03', 'dosorobotics'], ['DOSO-03', 'custom10ch']]);
  assert.equal(view.quickConnects.length, 1);
  assert.equal(view.quickConnects[0][0], '192.168.50.1');
  view.unmount();
});

test('returning from background auto-rescans to discover newly joined Wi-Fi robots without flashing away online items on refresh', async () => {
  let lanCalls = 0;
  let secondScan = deferred();
  const view = mount({
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      async scan() { return { ssids: [], throttled: false }; },
      async currentSsid() { return 'OfficeWiFi'; },
      async joinedHotspotSsid() { return null; },
      discoverLanRobots() {
        lanCalls += 1;
        if (lanCalls === 1) return Promise.resolve({ robots: [lanRobotA], timedOut: false });
        return secondScan.promise;
      },
      async stopLanDiscovery() {},
      async joinKnownHotspot() { return 'joined'; },
      async releaseJoinedNetwork() {},
    },
  });

  await view.settle();
  assert.equal(lanCalls, 1);
  assert.ok(view.element('wifi-discovery-item-THUNDER-01'));

  // Background -> Active triggers auto-rescan while keeping previously discovered robot visible (no empty flash).
  view.setAppState('background');
  view.render();
  view.setAppState('active');
  await view.settle();
  assert.equal(lanCalls, 2);
  assert.ok(view.element('wifi-discovery-item-THUNDER-01'), 'keeps online robot visible during refresh');

  secondScan.resolve({ robots: [lanRobotA], timedOut: false });
  await view.settle();
  assert.ok(view.element('wifi-discovery-item-THUNDER-01'));
  view.unmount();
});

test('QR scan button joins DOSO hotspot in 1 step and surfaces camera permission settings on denial', async () => {
  const joined = [];
  let scanOutcome = { status: 'scanned', payload: 'WIFI:T:WPA;S:DOSO-QR01;P:CustomQr88;;' };
  const view = mount({
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      canScanQr: true,
      async scan() { return { ssids: [], throttled: false }; },
      async currentSsid() { return null; },
      async joinedHotspotSsid() { return null; },
      async discoverLanRobots() { return { robots: [], timedOut: false }; },
      async stopLanDiscovery() {},
      async scanRobotQrCode() { return scanOutcome; },
      async joinKnownHotspot(ssid, passphrase) {
        joined.push({ ssid, passphrase });
        return 'joined';
      },
      async releaseJoinedNetwork() {},
    },
  });

  await view.settle();
  const qrBtn = view.element('wifi-discovery-scan-qr');
  assert.ok(qrBtn, 'QR scan button rendered when adapter supports scanning');
  await qrBtn.props.onPress();
  await view.settle(600);
  assert.deepEqual(joined, [{ ssid: 'DOSO-QR01', passphrase: 'CustomQr88' }]);
  assert.equal(view.quickConnects[0][0], '192.168.50.1');
  assert.equal(view.quickConnects[0][2].hotspotSsid, 'DOSO-QR01');

  // Blocked camera permission surfaces concise copy and opens Settings CTA
  scanOutcome = { status: 'permission_blocked' };
  await view.element('wifi-discovery-scan-qr').props.onPress();
  await view.settle();
  assert.match(view.copy, /无相机权限/);
  assert.ok(view.element('wifi-discovery-settings'));
  view.unmount();
});

test('QR scan returns false when hotspot join is cancelled or fails, Kotlin rules match JS corpus, and iOS adapter checks native module', async () => {
  // 1. Cancelled or failed hotspot join after valid QR scan must NOT connect host or claim success.
  let joinOutcome = 'cancelled';
  const view = mount({
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      canScanQr: true,
      async scan() { return { ssids: [], throttled: false }; },
      async currentSsid() { return null; },
      async joinedHotspotSsid() { return null; },
      async discoverLanRobots() { return { robots: [], timedOut: false }; },
      async stopLanDiscovery() {},
      async scanRobotQrCode() { return { status: 'scanned', payload: 'WIFI:T:WPA;S:DOSO-QR02;P:CustomQr88;;' }; },
      async joinKnownHotspot() {
        if (joinOutcome === 'throw') throw new Error('join_failed');
        return joinOutcome;
      },
      async releaseJoinedNetwork() {},
    },
  });
  await view.settle();
  await view.element('wifi-discovery-scan-qr').props.onPress();
  await view.settle();
  assert.equal(view.quickConnects.length, 0, 'cancelled hotspot join must not invoke quickConnect');
  assert.match(view.copy, /连接失败|已取消/, 'cancelled hotspot join must surface honest failure/cancel status');

  joinOutcome = 'throw';
  await view.element('wifi-discovery-scan-qr').props.onPress();
  await view.settle();
  assert.equal(view.quickConnects.length, 0, 'failed hotspot join must not invoke quickConnect');
  assert.match(view.copy, /连接失败/, 'failed hotspot join must surface honest failure status');
  view.unmount();

  // 2. Kotlin QrScannerActivity SSID/buffer rules align with robotHotspotRules.ts.
  const qrKt = readFileSync(new URL('../modules/robot-wifi/android/src/main/java/expo/modules/robotwifi/QrScannerActivity.kt', import.meta.url), 'utf8');
  assert.match(qrKt, /HOTSPOT_PREFIX_REGEX = Regex\("\^DOSO\[-_\]\[A-Za-z0-9_-\]\{2,24\}\$", RegexOption\.IGNORE_CASE\)/);
  assert.match(qrKt, /private var reusableYBuffer = ByteArray\(0\)/);
  assert.match(qrKt, /isStrictPrivateIpv4/);

  // 3. iOS adapter reports canJoinKnownHotspot honestly based on native module availability and podspec exists.
  const iosSrc = readFileSync(new URL('../src/features/robot-lifecycle/wifiDiscoveryAdapter.ios.ts', import.meta.url), 'utf8');
  assert.match(iosSrc, /const hasJoinHotspot = typeof module\?\.joinKnownSsid === 'function'/);
  assert.match(iosSrc, /canJoinKnownHotspot: hasJoinHotspot/);
  const podspec = readFileSync(new URL('../modules/robot-wifi/ios/DosoRobotWifi.podspec', import.meta.url), 'utf8');
  assert.match(podspec, /s\.name\s*=\s*'DosoRobotWifi'/);
});

test('distinct LAN robots sharing legacy DOSOrobotics SSID stay visible and manual input accepts WIFI:, doso://, and http:// links', async () => {
  const lanLegacyA = {
    host: '192.168.66.64',
    port: 13145,
    serviceName: 'DOSO-A',
    robotId: 'THUNDER-A',
    displayName: 'THUNDER-A',
    model: 'THUNDER 01',
    hotspotSsid: 'DOSOrobotics',
    brainstemReachable: true,
    otaReachable: true,
  };
  const lanLegacyB = {
    host: '192.168.66.65',
    port: 13145,
    serviceName: 'DOSO-B',
    robotId: 'THUNDER-B',
    displayName: 'THUNDER-B',
    model: 'THUNDER 01',
    hotspotSsid: 'DOSOrobotics',
    brainstemReachable: true,
    otaReachable: true,
  };

  const joined = [];
  const view = mount({
    connectedRobot: {
      id: 'THUNDER-A',
      name: 'THUNDER-A',
      model: 'THUNDER 01',
      host: '192.168.66.64',
      port: 13145,
      channel: 'wifi',
      hotspotSsid: 'DOSOrobotics',
    },
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      async scan() { return { ssids: [], throttled: false }; },
      async currentSsid() { return 'LabWiFi'; },
      async joinedHotspotSsid() { return null; },
      async discoverLanRobots() { return { robots: [lanLegacyA, lanLegacyB], timedOut: false }; },
      async stopLanDiscovery() {},
      async joinKnownHotspot(ssid, passphrase) { joined.push([ssid, passphrase]); return 'joined'; },
      async releaseJoinedNetwork() {},
    },
  });

  await view.settle();
  assert.equal(view.element('wifi-discovery-item-THUNDER-A'), undefined, 'connected robot A stays folded into banner');
  assert.ok(view.element('wifi-discovery-item-THUNDER-B'), 'distinct LAN robot B sharing legacy DOSOrobotics SSID must stay visible');

  // Expand manual input and test doso://connect, private http://, and WIFI: payloads.
  view.element('wifi-discovery-manual-toggle').props.onPress();
  view.render();

  view.element('wifi-discovery-manual-input').props.onChangeText('doso://connect?host=192.168.66.77&port=13145');
  view.render();
  await view.element('wifi-discovery-manual-connect').props.onPress();
  await view.settle();
  assert.equal(view.quickConnects.length, 1);
  assert.equal(view.quickConnects[0][0], '192.168.66.77');
  assert.equal(view.quickConnects[0][1], 13145);

  view.element('wifi-discovery-manual-input').props.onChangeText('http://192.168.66.78:13145/');
  view.render();
  await view.element('wifi-discovery-manual-connect').props.onPress();
  await view.settle();
  assert.equal(view.quickConnects.length, 2);
  assert.equal(view.quickConnects[1][0], '192.168.66.78');

  view.element('wifi-discovery-manual-input').props.onChangeText('WIFI:T:WPA;S:DOSO-QR88;P:FactoryPass88;;');
  view.render();
  await view.element('wifi-discovery-manual-connect').props.onPress();
  await view.settle(600);
  assert.deepEqual(joined, [['DOSO-QR88', 'FactoryPass88']]);
  assert.equal(view.quickConnects.length, 3);
  assert.equal(view.quickConnects[2][0], '192.168.50.1');
  view.unmount();
});

test('legacy DOSOrobotics hotspot strips unverified recent robot ID and probes live 192.168.50.1 after joining', async () => {
  // Case 1: Recent list has THUNDER-A on DOSOrobotics; live post-join probe identifies THUNDER-B.
  {
    const lanProbeCalls = [];
    const view = mount({
      initialRecent: [{
        id: 'THUNDER-A',
        name: 'THUNDER-A',
        model: 'THUNDER 01',
        host: '192.168.50.1',
        port: 13145,
        channel: 'hotspot',
        hotspotSsid: 'DOSOrobotics',
        lastConnectedAt: 1_700_000_000_000,
      }],
      adapter: {
        platform: 'android-scan',
        canJoinKnownHotspot: true,
        canDiscoverLan: true,
        async scan() { return { ssids: ['DOSOrobotics'], throttled: false }; },
        async currentSsid() { return 'OfficeWiFi'; },
        async joinedHotspotSsid() { return null; },
        async discoverLanRobots(timeoutMs, hintHosts) {
          lanProbeCalls.push([timeoutMs, hintHosts ?? []]);
          if (hintHosts?.includes('192.168.50.1') && timeoutMs === 2000) {
            return {
              robots: [{
                host: '192.168.50.1',
                port: 13145,
                robotId: 'THUNDER-B',
                displayName: 'THUNDER-B',
                model: 'THUNDER 01',
                hotspotSsid: 'DOSOrobotics',
                brainstemReachable: true,
                otaReachable: true,
              }],
              timedOut: false,
            };
          }
          return { robots: [], timedOut: false };
        },
        async stopLanDiscovery() {},
        async joinKnownHotspot() { return 'joined'; },
        async releaseJoinedNetwork() {},
      },
    });

    await view.settle();
    const connectBtn = view.elementsByPrefix('wifi-discovery-connect-')[0];
    assert.ok(connectBtn, 'expected DOSOrobotics hotspot connect button');
    await connectBtn.props.onPress();
    await view.settle(600);
    assert.equal(view.quickConnects.length, 1);
    const [host, port, meta] = view.quickConnects[0];
    assert.equal(host, '192.168.50.1');
    assert.equal(port, 13145);
    assert.equal(meta.id, 'THUNDER-B', 'must replace stale recent robot A ID with live probed robot B ID');
    assert.equal(meta.idVerified, true, 'live post-join probe marks idVerified=true');
    assert.ok(
      lanProbeCalls.some(([ms, hosts]) => ms === 2000 && hosts.includes('192.168.50.1')),
      'must probe 192.168.50.1 after joining unverified hotspot',
    );
    view.unmount();
  }

  // Case 2: Post-join probe yields no robotId -> must strip stale recent THUNDER-A ID and pass idVerified=false.
  {
    const view = mount({
      initialRecent: [{
        id: 'THUNDER-A',
        name: 'THUNDER-A',
        model: 'THUNDER 01',
        host: '192.168.50.1',
        port: 13145,
        channel: 'hotspot',
        hotspotSsid: 'DOSOrobotics',
        lastConnectedAt: 1_700_000_000_000,
      }],
      adapter: {
        platform: 'android-scan',
        canJoinKnownHotspot: true,
        canDiscoverLan: true,
        async scan() { return { ssids: ['DOSOrobotics'], throttled: false }; },
        async currentSsid() { return 'OfficeWiFi'; },
        async joinedHotspotSsid() { return null; },
        async discoverLanRobots() { return { robots: [], timedOut: false }; },
        async stopLanDiscovery() {},
        async joinKnownHotspot() { return 'joined'; },
        async releaseJoinedNetwork() {},
      },
    });

    await view.settle();
    const connectBtn = view.elementsByPrefix('wifi-discovery-connect-')[0];
    assert.ok(connectBtn, 'expected DOSOrobotics hotspot connect button');
    await connectBtn.props.onPress();
    await view.settle(600);
    assert.equal(view.quickConnects.length, 1);
    const [, , meta] = view.quickConnects[0];
    assert.equal(meta.id, undefined, 'unverified cached recent robot A ID must be stripped when live probe yields nothing');
    assert.equal(meta.idVerified, false, 'unverified hotspot connect must mark idVerified=false');
    view.unmount();
  }
});

test('nearby robot hotspot remains visible and switchable with SSID subtitle even while connected to the same robot over Wi-Fi', async () => {
  const lanDog3 = {
    host: '192.168.1.237',
    port: 13145,
    serviceName: 'DOSO-Z4CBPA',
    robotId: '13131313-1313-4131-8131-131313131313',
    displayName: 'THUNDER 01-1313',
    model: 'THUNDER 01',
    hotspotSsid: 'DOSO-Z4CBPA',
    brainstemReachable: true,
    otaReachable: true,
  };
  const view = mount({
    connectedRobot: {
      id: '13131313-1313-4131-8131-131313131313',
      name: 'THUNDER 01-1313',
      model: 'THUNDER 01',
      host: '192.168.1.237',
      port: 13145,
      channel: 'wifi',
      hotspotSsid: 'DOSO-Z4CBPA',
    },
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      async scan() { return { ssids: ['DOSO-Z4CBPA'], securedSsids: ['DOSO-Z4CBPA'], throttled: false }; },
      async currentSsid() { return 'CPE-001678-5G'; },
      async joinedHotspotSsid() { return null; },
      async discoverLanRobots() { return { robots: [lanDog3], timedOut: false }; },
      async stopLanDiscovery() {},
      async joinKnownHotspot() { return 'joined'; },
      async releaseJoinedNetwork() {},
    },
  });

  await view.settle();
  assert.ok(view.element('wifi-discovery-connected-banner'));
  assert.equal(view.element('wifi-discovery-item-13131313-1313-4131-8131-131313131313'), undefined, 'same-channel Wi-Fi entry stays folded in banner');
  const hotspotRow = view.element('wifi-discovery-item-hotspot:DOSO-Z4CBPA');
  assert.ok(hotspotRow, 'direct hotspot entry for the same robot stays visible for channel switching');
  const hotspotMeta = view.element('wifi-discovery-meta-hotspot:DOSO-Z4CBPA');
  assert.ok(hotspotMeta);
  assert.match(hotspotMeta.props.children, /DOSO-Z4CBPA/);
  assert.match(hotspotMeta.props.children, /192\.168\.50\.1/);
  assert.doesNotMatch(view.copy, FORBIDDEN_UI_JARGON);
  view.unmount();
});

test('hotspot connect prefers fast single-host probeRobotHost over full LAN subnet scan', async () => {
  const probeCalls = [];
  let discoverCalls = 0;
  const view = mount({
    adapter: {
      platform: 'android-scan',
      canJoinKnownHotspot: true,
      canDiscoverLan: true,
      async scan() { return { ssids: ['DOSO-Z4CBPA'], securedSsids: ['DOSO-Z4CBPA'], throttled: false }; },
      async currentSsid() { return 'CPE-001678-5G'; },
      async joinedHotspotSsid() { return null; },
      async discoverLanRobots() {
        discoverCalls += 1;
        return { robots: [], timedOut: false };
      },
      async probeRobotHost(host, timeoutMs) {
        probeCalls.push([host, timeoutMs]);
        return {
          host: '192.168.50.1',
          port: 13145,
          robotId: '13131313-1313-4131-8131-131313131313',
          displayName: 'THUNDER 01-1313',
          model: 'THUNDER 01',
          hotspotSsid: 'DOSO-Z4CBPA',
          brainstemReachable: true,
          otaReachable: true,
        };
      },
      async stopLanDiscovery() {},
      async joinKnownHotspot() { return 'joined'; },
      async releaseJoinedNetwork() {},
    },
  });

  await view.settle();
  const callsBeforeConnect = discoverCalls;
  await view.element('wifi-discovery-connect-hotspot:DOSO-Z4CBPA').props.onPress();
  await view.settle(600);
  assert.deepEqual(probeCalls, [['192.168.50.1', 1000]]);
  assert.equal(discoverCalls, callsBeforeConnect, 'must not trigger slow full subnet scan when probeRobotHost is available');
  assert.equal(view.quickConnects.length, 1);
  assert.equal(view.quickConnects[0][0], '192.168.50.1');
  assert.equal(view.quickConnects[0][2].id, '13131313-1313-4131-8131-131313131313');
  assert.equal(view.quickConnects[0][2].idVerified, true);
  view.unmount();
});
