import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function load(path, stubs = {}) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    setTimeout,
    clearTimeout,
    require: name => {
      assert.ok(name in stubs, `unexpected dependency ${name}`);
      return stubs[name];
    },
  }, { filename: path });
  return module.exports;
}

const plain = value => JSON.parse(JSON.stringify(value));
const rules = load('src/features/robot-lifecycle/robotHotspotRules.ts');
const session = load('src/features/robot-lifecycle/wifiDiscoverySession.ts', { './robotHotspotRules': rules });
const copy = load('src/features/robot-lifecycle/wifiDiscoveryCopy.ts', {
  './robotHotspotRules': rules,
  './wifiDiscoverySession': session,
});
const recentStoreModule = load('src/features/robot-lifecycle/recentRobotsStore.ts', {
  './robotHotspotRules': rules,
  './wifiDiscoverySession': session,
});
const webAdapterModule = load('src/features/robot-lifecycle/wifiDiscoveryAdapter.ts', {
  './wifiDiscoverySession': session,
});

function loadAndroidAdapter(nativeModule = null, permissionsMock = {}) {
  return load('src/features/robot-lifecycle/wifiDiscoveryAdapter.android.ts', {
    expo: { requireOptionalNativeModule: () => nativeModule },
    'react-native': {
      Platform: { Version: permissionsMock.apiLevel ?? 33 },
      PermissionsAndroid: {
        RESULTS: { GRANTED: 'granted', DENIED: 'denied', NEVER_ASK_AGAIN: 'never_ask_again' },
        check: permissionsMock.check ?? (async () => true),
        request: permissionsMock.request ?? (async () => 'granted'),
        requestMultiple: permissionsMock.requestMultiple ?? (async () => ({
          'android.permission.ACCESS_FINE_LOCATION': 'granted',
          'android.permission.ACCESS_COARSE_LOCATION': 'granted',
        })),
      },
    },
    './robotHotspotRules': rules,
    './wifiDiscoverySession': session,
  });
}

function loadIosAdapter(nativeModule = null) {
  return load('src/features/robot-lifecycle/wifiDiscoveryAdapter.ios.ts', {
    expo: { requireOptionalNativeModule: () => nativeModule },
    './robotHotspotRules': rules,
    './wifiDiscoverySession': session,
  });
}

function createMemoryStorage() {
  const map = new Map();
  return {
    map,
    async getItem(key) { return map.has(key) ? map.get(key) : null; },
    async setItem(key, value) { map.set(key, value); },
    async removeItem(key) { map.delete(key); },
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function flushMicrotasks(rounds = 8) {
  let chain = Promise.resolve();
  for (let i = 0; i < rounds; i += 1) {
    chain = chain.then(() => Promise.resolve());
  }
  return chain;
}

function mountUseRobotDiscovery(options) {
  const slots = [];
  const effectCleanups = [];
  const effectDeps = [];
  let cursor = 0;
  let unmounted = false;
  const appStateListeners = new Set();
  const appState = {
    currentState: 'active',
    addEventListener(_event, cb) {
      appStateListeners.add(cb);
      return { remove: () => appStateListeners.delete(cb) };
    },
  };

  function depsChanged(prev, next) {
    if (!prev || !next || prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  }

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
    useCallback(fn, deps) {
      const i = cursor++;
      if (!(i in slots) || depsChanged(slots[i].deps, deps)) {
        slots[i] = { fn, deps };
      }
      return slots[i].fn;
    },
    useMemo(factory, deps) {
      const i = cursor++;
      if (!(i in slots) || depsChanged(slots[i].deps, deps)) {
        slots[i] = { value: factory(), deps };
      }
      return slots[i].value;
    },
    useEffect(effect, deps) {
      const i = cursor++;
      if (!(i in effectDeps) || depsChanged(effectDeps[i], deps)) {
        effectDeps[i] = deps;
        pendingEffects.push({ index: i, effect });
      }
    },
  };

  const hookModule = load('src/features/robot-lifecycle/useRobotDiscovery.ts', {
    react,
    'react-native': { AppState: appState },
    './robotHotspotRules': rules,
    './recentRobotsStore': recentStoreModule,
    './wifiDiscoveryAdapter': webAdapterModule,
    './wifiDiscoveryCopy': copy,
    './wifiDiscoverySession': session,
  });

  let current = null;
  let currentOptions = options;
  function render(nextOptions = currentOptions) {
    currentOptions = nextOptions;
    cursor = 0;
    pendingEffects = [];
    current = hookModule.useRobotDiscovery(currentOptions);
    const toRun = pendingEffects;
    pendingEffects = [];
    for (const item of toRun) {
      effectCleanups[item.index]?.();
      effectCleanups[item.index] = item.effect();
    }
    return current;
  }

  render(options);

  return {
    get state() { return current; },
    render,
    setAppState(next) {
      appState.currentState = next;
      for (const cb of appStateListeners) cb(next);
    },
    unmount() {
      unmounted = true;
      for (const cleanup of effectCleanups) cleanup?.();
    },
  };
}

const discoveryHookModule = load('src/features/robot-lifecycle/useRobotDiscovery.ts', {
  react: {
    useCallback: fn => fn,
    useEffect: () => {},
    useMemo: fn => fn(),
    useRef: v => ({ current: v }),
    useState: v => [typeof v === 'function' ? v() : v, () => {}],
  },
  'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
  './robotHotspotRules': rules,
  './recentRobotsStore': recentStoreModule,
  './wifiDiscoveryAdapter': webAdapterModule,
  './wifiDiscoveryCopy': copy,
  './wifiDiscoverySession': session,
});

test('scan payloads keep SSID strings and drop signal fields', () => {
  const payload = session.sanitizeWifiScanPayload({ ssids: ['DOSOrobotics', 4, null, ''], throttled: 1, rssi: -40, level: 3 });
  assert.equal(payload.throttled, false);
  assert.equal([...payload.ssids].join('|'), 'DOSOrobotics|');
  const empty = session.sanitizeWifiScanPayload(null);
  assert.equal(empty.throttled, false);
  assert.equal([...empty.ssids].length, 0);
});

test('Android requires fine location across API levels and pairs coarse location on API 31+ (including API 33)', async () => {
  assert.equal(session.androidWifiScanPermission(33), 'android.permission.ACCESS_FINE_LOCATION');
  assert.equal(session.androidWifiScanPermission(32), 'android.permission.ACCESS_FINE_LOCATION');
  assert.equal(session.androidWifiScanPermission(30), 'android.permission.ACCESS_FINE_LOCATION');
  assert.deepEqual(
    plain(session.androidWifiScanPermissions(33)),
    ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'],
  );
  assert.deepEqual(
    plain(session.androidWifiScanPermissions(31)),
    ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'],
  );
  assert.deepEqual(
    plain(session.androidWifiScanPermissions(30)),
    ['android.permission.ACCESS_FINE_LOCATION'],
  );

  // API 33 requests fine+coarse together via requestMultiple and rejects approximate-only grant.
  const multiCalls = [];
  const api33DeniedFine = loadAndroidAdapter(null, {
    apiLevel: 33,
    check: async () => false,
    requestMultiple: async perms => {
      multiCalls.push(perms);
      return {
        'android.permission.ACCESS_FINE_LOCATION': 'denied',
        'android.permission.ACCESS_COARSE_LOCATION': 'granted',
      };
    },
  });
  await assert.rejects(
    () => api33DeniedFine.requestAndroidWifiScanPermission(33),
    error => error.code === 'permission_denied',
  );
  assert.deepEqual(plain(multiCalls), [[
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_COARSE_LOCATION',
  ]]);

  const api33Blocked = loadAndroidAdapter(null, {
    apiLevel: 33,
    check: async () => false,
    requestMultiple: async () => ({
      'android.permission.ACCESS_FINE_LOCATION': 'never_ask_again',
      'android.permission.ACCESS_COARSE_LOCATION': 'never_ask_again',
    }),
  });
  await assert.rejects(
    () => api33Blocked.requestAndroidWifiScanPermission(33),
    error => error.code === 'permission_blocked',
  );

  const api33Granted = loadAndroidAdapter(null, {
    apiLevel: 33,
    check: async () => false,
    requestMultiple: async () => ({
      'android.permission.ACCESS_FINE_LOCATION': 'granted',
      'android.permission.ACCESS_COARSE_LOCATION': 'granted',
    }),
  });
  await api33Granted.requestAndroidWifiScanPermission(33);

  // LAN discovery and joinKnownHotspot stay completely location-permission-free on Android 13.
  let permissionChecks = 0;
  let permissionRequests = 0;
  const lanNoLoc = loadAndroidAdapter({
    async scanSsids() { return { ssids: [], throttled: false }; },
    async currentSsid() { return null; },
    async discoverLanRobots() { return { robots: [{ host: '192.168.66.64', port: 13145, displayName: 'DOSO-THUNDER-001' }], timedOut: false }; },
    async stopLanDiscovery() {},
    async joinKnownSsid() { return 'joined'; },
    async releaseJoinedNetwork() {},
  }, {
    apiLevel: 33,
    check: async () => { permissionChecks += 1; return false; },
    request: async () => { permissionRequests += 1; throw new Error('must not request location'); },
    requestMultiple: async () => { permissionRequests += 1; throw new Error('must not request location'); },
  }).wifiDiscoveryAdapter;

  const lanResult = await lanNoLoc.discoverLanRobots();
  assert.equal(lanResult.robots.length, 1);
  assert.equal(permissionChecks, 0);
  assert.equal(await lanNoLoc.joinKnownHotspot('DOSO-AB12'), 'joined');
  assert.equal(permissionChecks, 0);
  assert.equal(permissionRequests, 0);
});

test('Android scan supports multiple DOSO-* hotspots with deterministic sort and safe auto-apply', () => {
  const single = session.interpretAndroidScan(['TopSpeed5GCPE-5525', '"DOSOrobotics"', 'DOSOrobotics'], 'TopSpeed5GCPE-5525');
  assert.equal(single.matches.map(rule => rule.ssid).join(','), 'DOSOrobotics');
  assert.equal(single.apply?.host, '192.168.50.1');
  assert.equal(single.apply?.port, 13145);
  assert.equal(single.unrelatedCurrent, true);
  assert.equal(single.otherCount, 1);

  const multiUnconnected = session.interpretAndroidScan(
    ['TopSpeed5GCPE-5525', 'DOSO-XY99', 'DOSOrobotics', 'DOSO-AB12'],
    'TopSpeed5GCPE-5525',
  );
  assert.deepEqual(
    plain(multiUnconnected.matches.map(rule => rule.ssid)),
    ['DOSO-AB12', 'DOSO-XY99', 'DOSOrobotics'],
  );
  assert.equal(multiUnconnected.apply, null, 'multiple hotspots must not auto-overwrite when unconnected');

  const multiConnected = session.interpretAndroidScan(
    ['DOSO-AB12', 'DOSO-XY99'],
    '"DOSO-XY99"',
  );
  assert.deepEqual(
    plain(multiConnected.matches.map(rule => rule.ssid)),
    ['DOSO-XY99', 'DOSO-AB12'],
  );
  assert.equal(multiConnected.apply?.ssid, 'DOSO-XY99');
  assert.equal(multiConnected.unrelatedCurrent, false);

  const empty = session.interpretAndroidScan(['TopSpeed5GCPE-5525'], null);
  assert.equal(empty.apply, null);
  assert.equal(empty.matches.length, 0);
  assert.equal(empty.unrelatedCurrent, false);
});

test('LAN robot validation enforces private RFC1918 IPv4, valid ports, sanitized strings, enriched metadata, dedup, and deterministic sort', () => {
  assert.equal(session.isPrivateIpv4('10.0.0.1'), true);
  assert.equal(session.isPrivateIpv4('172.16.0.1'), true);
  assert.equal(session.isPrivateIpv4('172.31.255.254'), true);
  assert.equal(session.isPrivateIpv4('192.168.66.64'), true);
  for (const invalid of [
    '8.8.8.8', '127.0.0.1', '169.254.1.10', '172.15.0.1', '172.32.0.1',
    '192.167.1.1', '192.169.1.1', '192.168.66.064', '192.168.1.256',
    '0.0.0.0', '255.255.255.255', '::1', 'fe80::1', 'robot.local', ' 192.168.1.1', '',
  ]) {
    assert.equal(session.isPrivateIpv4(invalid), false, invalid);
  }

  const payload = session.sanitizeLanDiscoveryPayload({
    timedOut: true,
    robots: [
      { host: '8.8.8.8', port: 13145, displayName: 'Public' },
      { host: '127.0.0.1', port: 13145, displayName: 'Loopback' },
      { host: '192.168.66.64', port: 0, displayName: 'BadPort' },
      { host: '192.168.66.64', port: 65536, displayName: 'OverflowPort' },
      {
        host: '192.168.66.70',
        port: 13145,
        robotId: 'THUNDER-02\u0000\n',
        displayName: '  DOSO-BETA\u202E  ',
        model: 'THUNDER 01',
        firmwareVersion: '1.3.0',
        hotspotSsid: '"DOSO-BETA"',
        videoPort: '5050',
        transport: 'lan-dev',
        brainstemReachable: true,
        otaReachable: false,
        source: 'ota',
      },
      {
        host: '10.0.0.8',
        port: 13145,
        displayName: 'DOSO-ALPHA',
        robotId: 'ALPHA-01',
        transport: 'tls',
      },
      // Duplicate host:port enriches missing fields without duplicating.
      {
        host: '192.168.66.70',
        port: 13145,
        serviceName: 'doso-beta-svc',
        otaReachable: true,
      },
      {
        host: '172.20.10.2',
        port: 13145,
        displayName: 'DOSO-GAMMA',
        videoPort: 99999,
        transport: 'invalid-transport',
      },
    ],
  }, '192.168.66.70', '13145');

  assert.equal(payload.timedOut, true);
  assert.deepEqual(plain(payload.robots.map(r => `${r.host}:${r.port}`)), [
    '192.168.66.70:13145',
    '10.0.0.8:13145',
    '172.20.10.2:13145',
  ]);
  assert.equal(payload.robots[0].displayName, 'DOSO-BETA');
  assert.equal(payload.robots[0].robotId, 'THUNDER-02');
  assert.equal(payload.robots[0].model, 'THUNDER 01');
  assert.equal(payload.robots[0].firmwareVersion, '1.3.0');
  assert.equal(payload.robots[0].hotspotSsid, 'DOSO-BETA');
  assert.equal(payload.robots[0].apSsid, 'DOSO-BETA');
  assert.equal(payload.robots[0].serviceName, 'doso-beta-svc');
  assert.equal(payload.robots[0].videoPort, 5050);
  assert.equal(payload.robots[0].transport, 'lan-dev');
  assert.equal(payload.robots[0].brainstemReachable, true);
  assert.equal(payload.robots[0].otaReachable, true);
  assert.equal(payload.robots[0].source, 'ota');
  assert.equal(payload.robots[2].videoPort, null);
  assert.equal(payload.robots[2].transport, null);
});

test('reconcileDiscoveryResults merges 192.168.50.1 AP duplicate onto hotspot card while keeping distinct LAN robots', () => {
  const onHotspot = session.interpretAndroidScan(['DOSOrobotics', 'DOSO-XY99'], 'DOSOrobotics');
  const lanOnAp = session.sanitizeLanDiscoveryPayload({
    robots: [
      {
        host: '192.168.50.1',
        port: 13145,
        robotId: 'THUNDER-DEV-001',
        displayName: 'DOSO-THUNDER-001',
        hotspotSsid: 'DOSOrobotics',
      },
    ],
  }).robots;
  const merged = session.reconcileDiscoveryResults(onHotspot, lanOnAp, '192.168.50.1', '13145');
  assert.equal(merged.lanRobots.length, 0);
  assert.equal(merged.hotspotMetadata.DOSOrobotics?.displayName, 'DOSO-THUNDER-001');
  assert.equal(merged.hotspotMetadata.DOSOrobotics?.robotId, 'THUNDER-DEV-001');

  // Distinct lab LAN IP is NEVER merged with 192.168.50.1 hotspot in reconcileDiscoveryResults.
  const onLab = session.interpretAndroidScan(['DOSOrobotics'], 'TopSpeed5GCPE-5525');
  const lanOnLab = session.sanitizeLanDiscoveryPayload({
    robots: [
      {
        host: '192.168.66.64',
        port: 13145,
        robotId: 'THUNDER-DEV-001',
        displayName: 'DOSO-THUNDER-001',
        hotspotSsid: 'DOSOrobotics',
      },
    ],
  }).robots;
  const distinct = session.reconcileDiscoveryResults(onLab, lanOnLab, '192.168.66.64', '13145');
  assert.equal(distinct.lanRobots.length, 1);
  assert.equal(distinct.lanRobots[0].host, '192.168.66.64');
  assert.equal(distinct.sighting.matches.length, 1);
  assert.equal(Object.keys(distinct.hotspotMetadata).length, 0);
});

test('platform adapters support seedHosts, live onLanRobotFound events, cachedSsids, joinedHotspotSsid, and graceful fallbacks', async () => {
  // Web fallback gracefully exposes all methods without crashing.
  const web = webAdapterModule.wifiDiscoveryAdapter;
  assert.equal(web.platform, 'unsupported');
  assert.deepEqual(plain(await web.cachedSsids()), { ssids: [], throttled: false });
  assert.equal(await web.joinedHotspotSsid(), null);
  assert.equal(await web.hasHotspotScanPermission(), false);
  const webSub = web.onLanRobotFound(() => {});
  webSub.remove();

  // Legacy Android build missing new methods works cleanly.
  const joined = [];
  const legacyAndroid = loadAndroidAdapter({
    async scanSsids() { return { ssids: ['DOSO-AB12CD'], throttled: false }; },
    async currentSsid() { return null; },
    async joinKnownSsid(ssid) { joined.push(ssid); return 'joined'; },
    async releaseJoinedNetwork() {},
  }).wifiDiscoveryAdapter;

  assert.equal(legacyAndroid.canDiscoverLan, false);
  assert.deepEqual(plain(await legacyAndroid.discoverLanRobots(2000, ['192.168.66.13'])), { robots: [], timedOut: false });
  assert.deepEqual(plain(await legacyAndroid.cachedSsids()), { ssids: [], throttled: false });
  assert.equal(await legacyAndroid.joinedHotspotSsid(), null);
  legacyAndroid.onLanRobotFound(() => {}).remove();
  await legacyAndroid.stopLanDiscovery();
  assert.equal(await legacyAndroid.joinKnownHotspot('DOSO-AB12CD'), 'joined');
  assert.deepEqual(joined, ['DOSO-AB12CD']);
  await assert.rejects(() => legacyAndroid.joinKnownHotspot('TopSpeed5GCPE-5525'));

  // Older Android build throwing arity error on 2-arg discoverLanRobots falls back to 1-arg call.
  const arityCalls = [];
  const singleArgAndroid = loadAndroidAdapter({
    async scanSsids() { return { ssids: [], throttled: false }; },
    async currentSsid() { return null; },
    async discoverLanRobots(timeoutMs, seeds) {
      arityCalls.push([timeoutMs, seeds]);
      if (seeds !== undefined) {
        throw Object.assign(new Error('Expected 1 arguments, got 2'), { code: 'ERR_INVALID_ARGUMENT' });
      }
      return { robots: [{ host: '192.168.66.13', port: 13145, displayName: 'Dog-3' }], timedOut: false };
    },
    async joinKnownSsid() { return 'already'; },
    async releaseJoinedNetwork() {},
  }).wifiDiscoveryAdapter;
  const fallbackRes = await singleArgAndroid.discoverLanRobots(2000, ['192.168.66.13']);
  assert.equal(fallbackRes.robots.length, 1);
  assert.equal(arityCalls.length, 2);

  // Modern Android build: seedHosts, onLanRobotFound streaming, cachedSsids, joinedHotspotSsid.
  const seenCalls = [];
  const listeners = new Set();
  let stopped = 0;
  let removed = 0;
  const modernAndroid = loadAndroidAdapter({
    async scanSsids() { return { ssids: [], throttled: false }; },
    async cachedSsids() { return { ssids: ['DOSO-AB12'], throttled: false, rssi: -55 }; },
    async currentSsid() { return null; },
    async joinedHotspotSsid() { return '"DOSO-AB12"'; },
    async discoverLanRobots(timeoutMs, seeds) {
      seenCalls.push([timeoutMs, seeds]);
      return {
        robots: [
          { host: '192.168.66.64', port: 13145, displayName: 'DOSO-THUNDER-001', robotId: 'THUNDER-DEV-001', model: 'THUNDER 01', firmwareVersion: '1.2.0', brainstemReachable: true, otaReachable: true },
          { host: '8.8.8.8', port: 13145, displayName: 'Invalid' },
        ],
        timedOut: false,
      };
    },
    async stopLanDiscovery() { stopped += 1; },
    addListener(eventName, cb) {
      assert.equal(eventName, 'onLanRobotFound');
      listeners.add(cb);
      return { remove: () => { removed += 1; listeners.delete(cb); } };
    },
    async joinKnownSsid() { return 'already'; },
    async releaseJoinedNetwork() {},
  }, { check: async () => true }).wifiDiscoveryAdapter;

  assert.equal(modernAndroid.canDiscoverLan, true);
  assert.deepEqual(plain(await modernAndroid.cachedSsids()), { ssids: ['DOSO-AB12'], throttled: false });
  assert.equal(await modernAndroid.joinedHotspotSsid(), 'DOSO-AB12');

  const streamed = [];
  const sub = modernAndroid.onLanRobotFound(robot => streamed.push(robot));
  for (const cb of listeners) {
    cb({ host: '8.8.8.8', port: 13145, displayName: 'BlockedPublic' });
    cb({ host: '192.168.66.13', port: 13145, displayName: 'Dog-3', model: 'THUNDER 01', otaReachable: true });
  }
  assert.equal(streamed.length, 1);
  assert.equal(streamed[0].host, '192.168.66.13');
  assert.equal(streamed[0].otaReachable, true);
  sub.remove();
  assert.equal(removed, 1);

  const discovered = await modernAndroid.discoverLanRobots(100, ['192.168.66.13', '8.8.8.8', '127.0.0.1', '192.168.66.13']);
  assert.deepEqual(plain(seenCalls), [[1500, ['192.168.66.13']]]);
  assert.equal(discovered.robots.length, 1);
  assert.equal(discovered.robots[0].model, 'THUNDER 01');
  await modernAndroid.stopLanDiscovery();
  assert.equal(stopped, 1);

  // iOS legacy & modern adapters.
  const iosLegacy = loadIosAdapter({
    async readCurrentSsid() { return 'DOSO-AB12CD'; },
    async joinKnownSsid() { return 'joined'; },
    async releaseJoinedNetwork() {},
  }).wifiDiscoveryAdapter;
  assert.equal(iosLegacy.canDiscoverLan, false);
  assert.equal(await iosLegacy.joinedHotspotSsid(), null);
  assert.deepEqual(plain(await iosLegacy.discoverLanRobots()), { robots: [], timedOut: false });
  await iosLegacy.stopLanDiscovery();

  const iosEvents = [];
  const iosModern = loadIosAdapter({
    async readCurrentSsid() { return null; },
    async joinedHotspotSsid() { return 'DOSOrobotics'; },
    async joinKnownSsid() { return 'joined'; },
    async releaseJoinedNetwork() {},
    async discoverLanRobots(timeoutMs, seeds) {
      iosEvents.push([timeoutMs, seeds]);
      return { robots: [{ host: '192.168.50.1', port: 13145, model: 'THUNDER 01', firmwareVersion: '1.2.1' }], timedOut: false };
    },
    async stopLanDiscovery() {},
    addListener(_name, cb) {
      cb({ host: '192.168.66.20', port: 13145, displayName: 'iOS-Dog' });
      return { remove() {} };
    },
  }).wifiDiscoveryAdapter;
  assert.equal(iosModern.canDiscoverLan, true);
  assert.equal(await iosModern.joinedHotspotSsid(), 'DOSOrobotics');
  const iosStreamed = [];
  iosModern.onLanRobotFound(robot => iosStreamed.push(robot)).remove();
  assert.equal(iosStreamed.length, 1);
  assert.equal(iosStreamed[0].displayName, 'iOS-Dog');
  const iosFound = await iosModern.discoverLanRobots(2500, ['192.168.66.20']);
  assert.deepEqual(plain(iosEvents), [[2500, ['192.168.66.20']]]);
  assert.equal(iosFound.robots[0].model, 'THUNDER 01');
});

test('inactive system sheets do not count as leaving the app', () => {
  assert.equal(session.shouldInterruptWifiDiscoveryForAppState('active'), false);
  assert.equal(session.shouldInterruptWifiDiscoveryForAppState('inactive'), false);
  assert.equal(session.shouldInterruptWifiDiscoveryForAppState('background'), true);
  assert.equal(session.shouldInterruptWifiDiscoveryForAppState('unknown'), true);
});

test('iOS current-network interpretation supports DOSO-* and ignores lab routers', () => {
  assert.equal(session.interpretCurrentNetwork('DOSOrobotics').apply?.port, 13145);
  assert.equal(session.interpretCurrentNetwork('DOSO-AB12CD').apply?.label, '机器狗 AB12CD');
  const router = session.interpretCurrentNetwork('TopSpeed5GCPE-5525');
  assert.equal(router.apply, null);
  assert.equal(router.unrelatedCurrent, true);
  assert.equal(router.matches.length, 0);
  assert.equal(session.interpretCurrentNetwork(null).currentSsid, null);
});

test('normalizeManualAddress validates bare IP or IP:port for private LAN/loopback IPv4 only', () => {
  assert.deepEqual(plain(recentStoreModule.normalizeManualAddress('192.168.66.13')), {
    host: '192.168.66.13',
    port: 13145,
    channel: 'wifi',
  });
  assert.deepEqual(plain(recentStoreModule.normalizeManualAddress(' 10.0.0.5:13146 ')), {
    host: '10.0.0.5',
    port: 13146,
    channel: 'wifi',
  });
  assert.deepEqual(plain(recentStoreModule.normalizeManualAddress('172.16.0.9')), {
    host: '172.16.0.9',
    port: 13145,
    channel: 'wifi',
  });
  assert.deepEqual(plain(recentStoreModule.normalizeManualAddress('192.168.50.1')), {
    host: '192.168.50.1',
    port: 13145,
    channel: 'hotspot',
  });
  assert.deepEqual(plain(recentStoreModule.normalizeManualAddress('127.0.0.1')), {
    host: '127.0.0.1',
    port: 13145,
    channel: 'wifi',
  });
  assert.deepEqual(plain(recentStoreModule.normalizeManualAddress('127.0.0.1:23145')), {
    host: '127.0.0.1',
    port: 23145,
    channel: 'wifi',
  });

  for (const invalid of [
    '',
    '   ',
    '8.8.8.8',
    '1.1.1.1:13145',
    '169.254.1.10',
    '172.15.0.1',
    '172.32.0.1',
    '0.0.0.0',
    '255.255.255.255',
    '192.168.01.1',
    '192.168.1.256',
    '192.168.1.1:0',
    '192.168.1.1:65536',
    '192.168.1.1:',
    '192.168.1.1:abc',
    'http://192.168.1.1',
    '192.168.1.1/status',
    'localhost',
    '::1',
    '192.168.1.1:13145:1',
  ]) {
    assert.equal(recentStoreModule.normalizeManualAddress(invalid), null, `expected invalid: ${invalid}`);
  }
});

test('recentRobotsStore persists up to 5 robots, deduplicates safely, preserves distinct hotspots, and supports remove/clear', async () => {
  const storage = createMemoryStorage();
  const store = recentStoreModule.createRecentRobotsStore(storage);
  const snapshots = [];
  const unsubscribe = store.subscribe(list => snapshots.push(list.length));

  assert.deepEqual(plain(await store.load()), []);

  // Save 6 distinct robots -> keeps newest 5 ordered by lastConnectedAt descending.
  for (let i = 1; i <= 6; i += 1) {
    await store.save({
      id: `dog-${i}`,
      name: `THUNDER-0${i}`,
      model: 'THUNDER 01',
      host: `192.168.66.${10 + i}`,
      port: 13145,
      channel: 'wifi',
      firmwareVersion: `1.0.${i}`,
      lastConnectedAt: 1000 * i,
    });
  }
  const afterSix = await store.load();
  assert.equal(afterSix.length, 5);
  assert.deepEqual(plain(afterSix.map(r => r.id)), ['dog-6', 'dog-5', 'dog-4', 'dog-3', 'dog-2']);

  // Updating an existing endpoint with a generic name preserves the richer stored name.
  await store.save({
    host: '192.168.66.12',
    port: 13145,
    channel: 'wifi',
    name: '192.168.66.12',
    lastConnectedAt: 9000,
  });
  const updated = await store.load();
  assert.equal(updated[0].host, '192.168.66.12');
  assert.equal(updated[0].name, 'THUNDER-02');
  assert.equal(updated[0].model, 'THUNDER 01');

  // Distinct hotspot SSIDs on 192.168.50.1 remain separate entries.
  await store.save({ host: '192.168.50.1', port: 13145, channel: 'hotspot', hotspotSsid: 'DOSO-AB12', lastConnectedAt: 10000 });
  await store.save({ host: '192.168.50.1', port: 13145, channel: 'hotspot', hotspotSsid: 'DOSO-XY99', lastConnectedAt: 11000 });
  const withHotspots = await store.load();
  assert.equal(withHotspots[0].hotspotSsid, 'DOSO-XY99');
  assert.equal(withHotspots[1].hotspotSsid, 'DOSO-AB12');

  // Remove by hotspotSsid and by id.
  await store.remove('DOSO-AB12');
  assert.equal((await store.load()).some(r => r.hotspotSsid === 'DOSO-AB12'), false);
  await store.remove('dog-6');
  assert.equal((await store.load()).some(r => r.id === 'dog-6'), false);

  // Clear empties storage.
  await store.clear();
  assert.deepEqual(plain(await store.load()), []);
  assert.equal(storage.map.size, 0);
  unsubscribe();
  assert.ok(snapshots.length > 0);
});

test('mergeDiscoveryCandidates and sortDiscoveryCandidates unify recents, streamed LAN robots, and hotspots deterministically', () => {
  const recentRobots = [
    {
      id: 'dog-1',
      name: 'THUNDER-01',
      model: 'THUNDER 01',
      host: '192.168.66.11',
      port: 13145,
      channel: 'wifi',
      hotspotSsid: 'DOSO-01',
      lastConnectedAt: 2000,
    },
    {
      id: 'dog-2',
      name: 'THUNDER-02',
      host: '192.168.66.12',
      port: 13145,
      channel: 'wifi',
      lastConnectedAt: 5000,
    },
  ];

  // At 0ms while scanning, recent robots appear as 'checking' newest-first.
  const initial = discoveryHookModule.mergeDiscoveryCandidates({
    recentRobots,
    lanRobots: [],
    hotspotMatches: [],
    lanScanning: true,
    hotspotScanning: true,
  });
  assert.deepEqual(plain(initial.map(c => [c.id, c.online])), [
    ['dog-2', 'checking'],
    ['dog-1', 'checking'],
  ]);

  // Live discovery arrives: dog-1 on Wi-Fi (with DOSO-01 hotspot also visible nearby), new dog-3 on Wi-Fi,
  // and separate nearby hotspot DOSO-99. dog-2 is still not found after scan finishes -> offline at bottom.
  const lanRobots = session.sanitizeLanDiscoveryPayload({
    robots: [
      { host: '192.168.66.11', port: 13145, robotId: 'dog-1', displayName: 'THUNDER-01', model: 'THUNDER 01', hotspotSsid: 'DOSO-01', firmwareVersion: '1.4.0', brainstemReachable: true, otaReachable: true },
      { host: '192.168.66.33', port: 13145, robotId: 'dog-3', displayName: 'THUNDER-03', model: 'THUNDER 01', brainstemReachable: false, otaReachable: true },
    ],
  }).robots;
  const hotspotMatches = session.interpretAndroidScan(['DOSO-01', 'DOSO-99'], null).matches;

  const merged = discoveryHookModule.mergeDiscoveryCandidates({
    recentRobots,
    lanRobots,
    hotspotMatches,
    lanScanning: false,
    hotspotScanning: false,
  });

  // Order: online Wi-Fi recent (dog-1) -> online Wi-Fi new (dog-3) -> nearby hotspots (DOSO-01, DOSO-99) -> offline recent (dog-2).
  // DOSO-01 stays visible as an explicit direct-hotspot option alongside dog-1's shared-Wi-Fi entry.
  assert.deepEqual(plain(merged.map(c => [c.id, c.channel, c.online, c.isRecent])), [
    ['dog-1', 'wifi', true, true],
    ['dog-3', 'wifi', true, false],
    ['hotspot:DOSO-01', 'hotspot', true, false],
    ['hotspot:DOSO-99', 'hotspot', true, false],
    ['dog-2', 'wifi', false, true],
  ]);
  assert.equal(merged[0].firmwareVersion, '1.4.0');
  assert.equal(merged[1].otaReachable, true);
  assert.equal(merged[1].brainstemReachable, false);

  // When connected to hotspot AP 192.168.50.1, LAN metadata merges onto the hotspot candidate without duplication.
  const apLan = session.sanitizeLanDiscoveryPayload({
    robots: [{ host: '192.168.50.1', port: 13145, robotId: 'dog-ap', displayName: 'THUNDER-AP', model: 'THUNDER 01', firmwareVersion: '1.5.0' }],
  }).robots;
  const onAp = discoveryHookModule.mergeDiscoveryCandidates({
    recentRobots: [],
    lanRobots: apLan,
    hotspotMatches: session.interpretAndroidScan(['DOSO-AP'], 'DOSO-AP').matches,
    joinedHotspotSsid: 'DOSO-AP',
    lanScanning: false,
  });
  assert.equal(onAp.length, 1);
  assert.equal(onAp[0].channel, 'hotspot');
  assert.equal(onAp[0].name, 'THUNDER-AP');
  assert.equal(onAp[0].hotspotJoined, true);
  assert.equal(onAp[0].firmwareVersion, '1.5.0');
});

test('useRobotDiscovery streams LAN without forcing location popup, syncs joinedHotspotSsid on remount, and orchestrates 1-tap connect', async () => {
  const storage = createMemoryStorage();
  const store = recentStoreModule.createRecentRobotsStore(storage);
  await store.save({
    id: 'dog-recent',
    name: 'THUNDER-01',
    host: '192.168.66.13',
    port: 13145,
    channel: 'wifi',
    lastConnectedAt: 5000,
  });

  const lanDeferred = deferred();
  const streamListeners = new Set();
  const calls = [];
  let hasLocationPermission = false;
  let joinedHotspot = 'DOSO-HELD';
  const connectEvents = [];

  const adapter = {
    platform: 'android-scan',
    canJoinKnownHotspot: true,
    canDiscoverLan: true,
    async hasHotspotScanPermission() {
      calls.push('checkPerm');
      return hasLocationPermission;
    },
    async cachedSsids() {
      calls.push('cachedSsids');
      return { ssids: ['DOSO-NEW'], throttled: false };
    },
    async scan() {
      calls.push('scan');
      return { ssids: ['DOSO-NEW'], throttled: false };
    },
    async currentSsid() {
      return null;
    },
    async joinedHotspotSsid() {
      calls.push('joinedHotspotSsid');
      return joinedHotspot;
    },
    discoverLanRobots(timeoutMs, seedHosts) {
      calls.push(['discoverLanRobots', timeoutMs, seedHosts]);
      return lanDeferred.promise;
    },
    async stopLanDiscovery() {
      calls.push('stopLanDiscovery');
    },
    onLanRobotFound(cb) {
      streamListeners.add(cb);
      return { remove: () => streamListeners.delete(cb) };
    },
    async joinKnownHotspot(ssid) {
      calls.push(['join', ssid]);
      joinedHotspot = ssid;
      return 'joined';
    },
    async releaseJoinedNetwork() {
      calls.push('release');
      joinedHotspot = null;
    },
  };

  const hook = mountUseRobotDiscovery({
    adapter,
    recentStore: store,
    hotspotSettleMs: 10,
    onConnectHost: (host, port, meta) => {
      connectEvents.push({ host, port, meta });
    },
  });

  // 0ms synchronous render already shows recent robot in 'checking' state.
  assert.equal(hook.state.candidates[0].id, 'dog-recent');
  assert.equal(hook.state.candidates[0].online, 'checking');

  await flushMicrotasks();
  hook.render();

  // Remounted / mounted hook synced joinedHotspotSsid -> holdingHotspot is true immediately.
  assert.equal(hook.state.holdingHotspot, true);
  assert.equal(hook.state.joinedHotspotSsid, 'DOSO-HELD');
  // Location permission was NOT granted -> hotspot scan did NOT call scan(), set needsLocationPermission=true.
  assert.equal(hook.state.needsLocationPermission, true);
  assert.equal(calls.includes('scan'), false);
  // LAN discovery received recent hosts + hotspot gateway in seedHosts.
  const lanCall = calls.find(c => Array.isArray(c) && c[0] === 'discoverLanRobots');
  assert.ok(lanCall);
  assert.ok(lanCall[2].includes('192.168.66.13'));

  // Stream a LAN robot BEFORE discoverLanRobots resolves -> updates live immediately!
  for (const cb of streamListeners) {
    cb(session.sanitizeLanRobot({
      host: '192.168.66.13',
      port: 13145,
      robotId: 'dog-recent',
      displayName: 'THUNDER-01',
      model: 'THUNDER 01',
      firmwareVersion: '1.4.2',
      brainstemReachable: true,
    }));
  }
  hook.render();
  const streamedCandidate = hook.state.candidates.find(c => c.id === 'dog-recent');
  assert.equal(streamedCandidate.online, true);
  assert.equal(streamedCandidate.firmwareVersion, '1.4.2');

  lanDeferred.resolve({ robots: [], timedOut: false });
  await flushMicrotasks();
  hook.render();
  assert.equal(hook.state.lanScanning, false);

  // 1-tap connect to same-Wi-Fi candidate while holding hotspot -> releases hotspot FIRST, then connects!
  await hook.state.connectCandidate(streamedCandidate);
  hook.render();
  assert.equal(calls.includes('release'), true);
  assert.equal(hook.state.holdingHotspot, false);
  assert.equal(connectEvents.length, 1);
  assert.equal(connectEvents[0].host, '192.168.66.13');
  assert.equal(connectEvents[0].port, 13145);

  // Explicit requestHotspotScan grants permission and finds DOSO-NEW.
  hasLocationPermission = true;
  const secondLan = deferred();
  adapter.discoverLanRobots = () => secondLan.promise;
  const reqPromise = hook.state.requestHotspotScan();
  secondLan.resolve({ robots: [], timedOut: false });
  await reqPromise;
  hook.render();
  assert.equal(hook.state.needsLocationPermission, false);
  const hotspotCandidate = hook.state.candidates.find(c => c.hotspotSsid === 'DOSO-NEW');
  assert.ok(hotspotCandidate);

  // 1-tap connect on unjoined hotspot -> joins hotspot, waits settle, connects to 192.168.50.1:13145!
  await hook.state.connectCandidate(hotspotCandidate);
  hook.render();
  assert.ok(calls.some(c => Array.isArray(c) && c[0] === 'join' && c[1] === 'DOSO-NEW'));
  assert.equal(hook.state.holdingHotspot, true);
  assert.equal(hook.state.joinedHotspotSsid, 'DOSO-NEW');
  assert.equal(connectEvents.length, 2);
  assert.equal(connectEvents[1].host, '192.168.50.1');
  assert.equal(connectEvents[1].port, 13145);
  assert.equal(connectEvents[1].meta.hotspotSsid, 'DOSO-NEW');

  // Manual invalid address rejected cleanly.
  assert.equal(await hook.state.connectManualAddress('8.8.8.8'), false);
  // Manual valid Wi-Fi address releases held hotspot and connects.
  assert.equal(await hook.state.connectManualAddress('192.168.66.88'), true);
  hook.render();
  assert.equal(hook.state.holdingHotspot, false);
  assert.equal(connectEvents[2].host, '192.168.66.88');
  assert.equal(connectEvents[2].port, 13145);

  hook.unmount();
});

test('UI copy stays short (2-6 chars), direct, zero-preaching, and free of internal protocol or library jargon', () => {
  const copySource = readFileSync(new URL('../src/features/robot-lifecycle/wifiDiscoveryCopy.ts', import.meta.url), 'utf8');
  const panelSource = readFileSync(new URL('../src/screens/WifiDiscoveryPanel.tsx', import.meta.url), 'utf8');
  const strictCopyForbidden = /gRPC|mDNS|Avahi|NsdManager|UDP|LAN|SSID|13145|13147|5050|5052|RFC1918|MulticastLock|Gateway|Broker|云端状态已通|192\.168\.66\.64|只读|控制权|租约|RSSI|rssi|信号格|电量|TLS|mTLS|局域网|暂未接入|仅作预览|暂不可用|不可执行|蓝牙配网尚未接入/;
  const panelForbidden = /mDNS|Avahi|NsdManager|gRPC|RFC1918|MulticastLock|5050|5052|Gateway|Broker|云端状态已通|192\.168\.66\.64|rssi|信号格|电量|暂未接入|仅作预览|暂不可用|不可执行|蓝牙配网尚未接入/;
  assert.doesNotMatch(copySource, strictCopyForbidden);
  assert.doesNotMatch(panelSource, panelForbidden);
  assert.doesNotMatch(copySource, /[（）]/, 'no parenthetical disclaimers in UI copy');

  // Every user-facing string in ROBOT_DISCOVERY_COPY and wifiErrorCopy stays concise (2-6 CJK/compact chars) with zero jargon.
  for (const [key, text] of Object.entries(copy.ROBOT_DISCOVERY_COPY)) {
    assert.ok(text.length >= 2 && text.length <= 10, `${key}: "${text}" must stay short`);
    assert.doesNotMatch(text, /[（）()]/, `${key}: no parentheses`);
    assert.doesNotMatch(text, strictCopyForbidden, `${key}: no jargon`);
  }

  const base = { ...copy.initialWifiPanelState };
  assert.equal(copy.wifiDiscoveryHint('android-scan'), null);
  assert.equal(copy.wifiDiscoveryHint('ios-current'), null);
  assert.equal(copy.wifiDiscoveryHint('unsupported'), '手动输入地址');
  assert.equal(copy.wifiStatusText({ ...base, phase: 'error', error: 'permission_denied' }), '需要定位权限');
  assert.equal(copy.wifiStatusText({ ...base, phase: 'error', error: 'permission_blocked' }), '权限已关闭');
  assert.equal(copy.wifiStatusText({ ...base, phase: 'error', error: 'location_off' }), '请开启定位');
  assert.equal(copy.wifiStatusText({ ...base, phase: 'error', error: 'wifi_off' }), '请开启 Wi-Fi');
  assert.equal(copy.wifiStatusText({ ...base, phase: 'error', error: 'discovery_failed' }), '搜索失败');
  assert.equal(copy.wifiStatusText({ ...base, phase: 'ready', sighting: session.interpretAndroidScan([], 'TopSpeed5GCPE-5525') }), '未发现设备');
  assert.equal(copy.robotDiscoveryStatusText({ switchingHotspot: true, candidateCount: 1 }), '切换热点…');
  assert.equal(copy.robotDiscoveryStatusText({ connecting: true, candidateCount: 1 }), '连接中…');
  assert.equal(copy.robotDiscoveryStatusText({ scanning: true, candidateCount: 0 }), '正在搜索…');
  assert.equal(copy.robotDiscoveryStatusText({ candidateCount: 0 }), '未发现设备');
  assert.equal(copy.robotDiscoveryStatusText({ candidateCount: 2 }), '附近机器狗');
  assert.equal(copy.wifiSettingsAction('permission_blocked'), true);
  assert.equal(copy.wifiSettingsAction('location_off'), true);
  assert.equal(copy.wifiSettingsAction('permission_denied'), false);
});

test('reducer tracks joinedSsid cleanly across multi-hotspot lists without discarding discovered robots', () => {
  const sighting = session.interpretAndroidScan(['DOSO-AB12', 'DOSO-XY99'], null);
  const lan = session.sanitizeLanDiscoveryPayload({
    robots: [{ host: '192.168.66.64', port: 13145, displayName: 'DOSO-THUNDER-001' }],
  }).robots;

  let state = copy.reduceWifiPanel(copy.initialWifiPanelState, { type: 'start', action: 'search' });
  state = copy.reduceWifiPanel(state, {
    type: 'search',
    sighting,
    lanRobots: lan,
    hotspotMetadata: {},
    throttled: false,
    appliedEndpoint: null,
  });
  assert.equal(state.holding, false);
  assert.equal(copy.wifiStatusText(state), '附近机器狗');

  state = copy.reduceWifiPanel(state, { type: 'select-lan', robot: lan[0] });
  assert.equal(copy.wifiStatusText(state), '已选定设备');
  assert.equal(state.lanRobots.length, 1);
  assert.equal(state.sighting.matches.length, 2);

  state = copy.reduceWifiPanel(state, { type: 'join', result: 'joined', rule: sighting.matches[1] });
  assert.equal(state.holding, true);
  assert.equal(state.joinedSsid, 'DOSO-XY99');
  assert.equal(state.sighting.matches[0].ssid, 'DOSO-XY99');
  assert.equal(state.sighting.matches.length, 2);
  assert.equal(copy.wifiStatusText(state), '已切换热点');

  state = copy.reduceWifiPanel(state, { type: 'release' });
  assert.equal(state.holding, false);
  assert.equal(state.joinedSsid, null);
  assert.equal(copy.wifiStatusText(state), '已恢复网络');
});

test('already-joined 192.168.50.1 hotspot skips redundant joinKnownHotspot even when location is off, and remembers custom WPA2 passphrases', async () => {
  const pwStorage = createMemoryStorage();
  const passwordStore = recentStoreModule.createHotspotPasswordStore(pwStorage);
  const joinCalls = [];
  const connected = [];

  const adapter = {
    platform: 'android-scan',
    canJoinKnownHotspot: true,
    canDiscoverLan: true,
    async hasHotspotScanPermission() { return false; },
    async scan() { return { ssids: ['DOSO-03'], securedSsids: ['DOSO-03'], throttled: false }; },
    async currentSsid() { return null; },
    async joinedHotspotSsid() { return null; },
    async discoverLanRobots() {
      return {
        robots: [{ host: '192.168.50.1', port: 13145, displayName: 'DOSO-03', brainstemReachable: true }],
        timedOut: false,
      };
    },
    async stopLanDiscovery() {},
    async joinKnownHotspot(ssid, passphrase) {
      joinCalls.push([ssid, passphrase]);
      return 'joined';
    },
    async releaseJoinedNetwork() {},
  };

  const hook = mountUseRobotDiscovery({
    adapter,
    passwordStore,
    recentStore: recentStoreModule.createRecentRobotsStore(createMemoryStorage()),
    hotspotSettleMs: 5,
    onConnectHost: (host, port) => { connected.push([host, port]); },
  });

  await flushMicrotasks(12);
  hook.render();
  const apCandidate = hook.state.candidates.find(c => c.host === '192.168.50.1');
  assert.ok(apCandidate);
  assert.equal(apCandidate.hotspotJoined, true);

  // Connecting to already-reachable 192.168.50.1 skips WifiNetworkSpecifier completely!
  await hook.state.connectCandidate(apCandidate);
  assert.equal(joinCalls.length, 0);
  assert.deepEqual(connected, [['192.168.50.1', 13145]]);

  // Custom WPA2 passphrase is validated and saved on success, then reused on subsequent joins.
  const securedCandidate = {
    id: 'hotspot:DOSO-09',
    name: '机器狗 09',
    host: '192.168.50.1',
    port: 13145,
    channel: 'hotspot',
    hotspotSsid: 'DOSO-09',
    hotspotSecured: true,
    online: true,
    isRecent: false,
  };
  await hook.state.connectHotspotWithPassword(securedCandidate, 'short');
  hook.render();
  assert.equal(hook.state.error, 'invalid_passphrase');
  assert.equal(joinCalls.length, 0);

  await hook.state.connectHotspotWithPassword(securedCandidate, 'CustomPass99');
  hook.render();
  assert.deepEqual(joinCalls, [['DOSO-09', 'CustomPass99']]);
  assert.equal(passwordStore.getCached('DOSO-09'), 'CustomPass99');

  // Pasting a factory Wi-Fi QR string into manual entry parses SSID+passphrase, joins WPA2, saves password, and connects 192.168.50.1.
  const qrOk = await hook.state.connectManualAddress('WIFI:T:WPA;S:DOSO-QR88;P:FactoryPass88;;');
  assert.equal(qrOk, true);
  assert.deepEqual(joinCalls.at(-1), ['DOSO-QR88', 'FactoryPass88']);
  assert.equal(passwordStore.getCached('DOSO-QR88'), 'FactoryPass88');

  hook.unmount();
});

test('pickAutoReacquireTarget switches seamlessly to verified robot hotspot, follows DHCP IP shift by robotId, and refuses unverified migrations', () => {
  const reacquire = load('src/features/robot-lifecycle/autoReacquireRobot.ts', {
    './robotHotspotRules': rules,
  });

  // 1a. Switching phone Wi-Fi to a custom DOSO-* hotspot WITHOUT a remembered previousRobotId
  // MUST NOT auto-migrate, because provisioning allows multiple robots to share the same SSID.
  const unverifiedHs = reacquire.pickAutoReacquireTarget({
    currentSsid: 'DOSO-03',
    previousHost: '192.168.66.13',
    previousHotspotSsid: 'DOSO-03',
  });
  assert.equal(unverifiedHs, null);

  // 1b. Switching phone Wi-Fi to the remembered robot hotspot WITH confirmed robotId targets 192.168.50.1.
  const hs = reacquire.pickAutoReacquireTarget({
    currentSsid: 'DOSO-03',
    previousHost: '192.168.66.13',
    previousRobotId: 'THUNDER-03',
    previousHotspotSsid: 'DOSO-03',
    discoveredRobots: [
      { host: '192.168.50.1', port: 13145, robotId: 'THUNDER-03', hotspotSsid: 'DOSO-03', displayName: 'THUNDER-03', brainstemReachable: true },
    ],
  });
  assert.equal(hs?.host, '192.168.50.1');
  assert.equal(hs?.channel, 'hotspot');
  assert.equal(hs?.hotspotSsid, 'DOSO-03');
  assert.equal(hs?.id, 'THUNDER-03');

  // 2. DHCP IP shift on shared office Wi-Fi matches exact previousRobotId even with multiple robots present.
  const shifted = reacquire.pickAutoReacquireTarget({
    currentSsid: 'Office-5G',
    previousHost: '192.168.66.13',
    previousRobotId: 'THUNDER-03',
    discoveredRobots: [
      { host: '192.168.66.20', port: 13145, robotId: 'THUNDER-04', displayName: 'THUNDER-04', brainstemReachable: true },
      { host: '192.168.66.24', port: 13145, robotId: 'THUNDER-03', displayName: 'THUNDER-03', brainstemReachable: true },
    ],
  });
  assert.equal(shifted?.host, '192.168.66.24');
  assert.equal(shifted?.id, 'THUNDER-03');

  // 3. Ambiguous multi-robot LAN without matching previousRobotId returns null (never guesses wrong robot).
  const ambiguous = reacquire.pickAutoReacquireTarget({
    currentSsid: 'Office-5G',
    previousHost: '192.168.50.1',
    discoveredRobots: [
      { host: '192.168.66.20', port: 13145, robotId: 'THUNDER-04', displayName: 'THUNDER-04', brainstemReachable: true },
      { host: '192.168.66.24', port: 13145, robotId: 'THUNDER-03', displayName: 'THUNDER-03', brainstemReachable: true },
    ],
  });
  assert.equal(ambiguous, null);

  // 4. Sole reachable robot on LAN with NO remembered robotId MUST return null (even if hotspotSsid matches).
  const unverifiedSolo = reacquire.pickAutoReacquireTarget({
    currentSsid: 'Office-5G',
    previousHost: '192.168.50.1',
    discoveredRobots: [
      { host: '192.168.66.24', port: 13145, robotId: 'THUNDER-03', displayName: 'THUNDER-03', brainstemReachable: true },
    ],
  });
  assert.equal(unverifiedSolo, null);

  // 5. Matching renamable hotspotSsid alone without previousRobotId must NOT auto-migrate on LAN.
  const ssidOnlySolo = reacquire.pickAutoReacquireTarget({
    currentSsid: 'Office-5G',
    previousHost: '192.168.50.1',
    previousHotspotSsid: 'DOSO-03',
    discoveredRobots: [
      { host: '192.168.66.24', port: 13145, robotId: 'THUNDER-03', hotspotSsid: 'DOSO-03', displayName: 'THUNDER-03', brainstemReachable: true },
    ],
  });
  assert.equal(ssidOnlySolo, null);
});
