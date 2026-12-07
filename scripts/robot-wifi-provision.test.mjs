import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const otaCoreSrc = readFileSync(resolve(rootDir, 'src/services/directFirmwareOtaCore.ts'), 'utf8');
const wifiCoreSrc = readFileSync(resolve(rootDir, 'src/services/robotWifiProvisionCore.ts'), 'utf8');

const otaCoreMod = { exports: {} };
vm.runInNewContext(
  ts.transpileModule(otaCoreSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
  { module: otaCoreMod, exports: otaCoreMod.exports, URL },
);

const wifiCoreMod = { exports: {} };
vm.runInNewContext(
  ts.transpileModule(wifiCoreSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
  {
    module: wifiCoreMod,
    exports: wifiCoreMod.exports,
    require(name) {
      if (name === './directFirmwareOtaCore') return otaCoreMod.exports;
      throw new Error(`Unexpected require: ${name}`);
    },
  },
);

const {
  readRobotWifiStatus,
  scanRobotWifiNetworks,
  connectRobotWifi,
  forgetRobotWifi,
  renameRobotHotspotSsid,
  readRobotHotspotStatus,
  updateRobotHotspotPassword,
  validateRobotHotspotPassword,
  normalizeRobotHotspotSsidInput,
  extractRobotHotspotSuffix,
  resolveProvisionedRobotIp,
  mapRobotWifiErrorMessage,
} = wifiCoreMod.exports;

test('reads dual-NIC status, scans networks, connects, and forgets via LAN transport', async () => {
  const calls = [];
  const transport = async (method, url, jsonBody, timeoutMs) => {
    calls.push({ method, url, jsonBody, timeoutMs });
    if (url.endsWith('/v1/wifi/status')) {
      return {
        status: 200,
        body: JSON.stringify({
          mode: 'dual',
          hotspotSsid: 'DOSO-Dog3',
          connected: true,
          ssid: 'Office-5G',
          ipAddress: '192.168.66.13',
          signalPercent: 84,
          security: 'WPA2',
          savedSsids: ['Office-5G', 'Lab-WiFi'],
        }),
      };
    }
    if (url.endsWith('/v1/wifi/scan')) {
      return {
        status: 200,
        body: JSON.stringify({
          mode: 'dual',
          networks: [
            { ssid: 'Office-5G', signalPercent: 84, security: 'WPA2', secured: true, inUse: true, band: '5G' },
            { ssid: 'Guest-2G', signalPercent: 52, security: '', secured: false, inUse: false, band: '2.4G' },
          ],
        }),
      };
    }
    if (url.endsWith('/v1/wifi/connect')) {
      const parsed = JSON.parse(jsonBody);
      assert.equal(parsed.ssid, 'Guest-2G');
      assert.equal(parsed.password, 'pass1234');
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          rolledBackToHotspot: false,
          status: {
            mode: 'dual',
            hotspotSsid: 'DOSO-Dog3',
            connected: true,
            ssid: 'Guest-2G',
            savedSsids: ['Guest-2G'],
          },
        }),
      };
    }
    if (url.endsWith('/v1/wifi/forget')) {
      return {
        status: 403,
        body: JSON.stringify({
          ok: false,
          errorCode: 'cannot_forget_hotspot',
          message: '不能删除机器狗热点配置',
        }),
      };
    }
    throw new Error(`Unexpected url: ${url}`);
  };

  const st = await readRobotWifiStatus('192.168.50.1', transport);
  assert.equal(st.errorCode, null);
  assert.equal(st.status.mode, 'dual');
  assert.equal(st.status.ssid, 'Office-5G');
  assert.deepEqual([...st.status.savedSsids], ['Office-5G', 'Lab-WiFi']);

  const scan = await scanRobotWifiNetworks('192.168.50.1', transport);
  assert.equal(scan.errorCode, null);
  assert.equal(scan.scan.networks.length, 2);
  assert.equal(scan.scan.networks[0].band, '5G');

  const conn = await connectRobotWifi('192.168.50.1', 'Guest-2G', 'pass1234', transport);
  assert.equal(conn.ok, true);
  assert.equal(conn.status.ssid, 'Guest-2G');

  const forget = await forgetRobotWifi('192.168.50.1', 'DOSO-Dog3', transport);
  assert.equal(forget.ok, false);
  assert.equal(forget.errorCode, 'cannot_forget_hotspot');
  assert.equal(forget.message, '不能移除热点');

  assert.equal(calls.length, 4);
  assert.ok(calls.every(c => c.url.startsWith('http://192.168.50.1:13147/v1/wifi/')));
});

test('rejects public non-LAN hosts and maps older 404 agent cleanly without internal jargon', async () => {
  const blocked = await readRobotWifiStatus('8.8.8.8');
  assert.equal(blocked.status, null);
  assert.equal(blocked.errorCode, 'unreachable');

  const legacy = await readRobotWifiStatus('192.168.50.1', async () => ({
    status: 404,
    body: 'not found',
  }));
  assert.equal(legacy.status, null);
  assert.equal(legacy.errorCode, 'unsupported');
  assert.equal(mapRobotWifiErrorMessage('unsupported'), '当前版本不支持');
  assert.equal(mapRobotWifiErrorMessage('auth_failed'), '密码错误');
  assert.equal(mapRobotWifiErrorMessage('timeout'), '连接超时');
});

test('detects same-SSID conflict between robot hotspot and saved STA Wi-Fi across case variants', async () => {
  const res = await readRobotWifiStatus('192.168.50.1', async () => ({
    status: 200,
    body: JSON.stringify({
      mode: 'dual',
      hotspotSsid: 'DOSOrobotics',
      connected: false,
      savedSsids: ['dosorobotics', 'Office-5G'],
    }),
  }));
  assert.equal(res.errorCode, null);
  assert.equal(res.status.sameSsidConflict, true);
  assert.deepEqual([...res.status.conflictingStaSsids], ['dosorobotics']);

  const clean = await readRobotWifiStatus('192.168.50.1', async () => ({
    status: 200,
    body: JSON.stringify({
      mode: 'dual',
      hotspotSsid: 'DOSO-K8M4X9',
      connected: true,
      ssid: 'Office-5G',
      savedSsids: ['Office-5G'],
    }),
  }));
  assert.equal(clean.status.sameSsidConflict, false);
  assert.deepEqual([...clean.status.conflictingStaSsids], []);
});

test('normalizes and renames robot hotspot SSID via /v1/hotspot/ssid with conflict and validation guards', async () => {
  assert.equal(normalizeRobotHotspotSsidInput('01'), 'DOSO-01');
  assert.equal(normalizeRobotHotspotSsidInput('doso-Field_02'), 'DOSO-Field_02');
  assert.equal(normalizeRobotHotspotSsidInput('DOSO_99'), 'DOSO_99');
  assert.equal(normalizeRobotHotspotSsidInput('1'), null);
  assert.equal(normalizeRobotHotspotSsidInput('DOSO-1'), null);
  assert.equal(normalizeRobotHotspotSsidInput('bad space'), null);
  assert.equal(normalizeRobotHotspotSsidInput('中文狗'), null);
  assert.equal(extractRobotHotspotSuffix('DOSO-K8M4X9'), 'K8M4X9');
  assert.equal(extractRobotHotspotSuffix('DOSOrobotics'), '');

  // Invalid SSID fails locally before hitting network.
  let called = 0;
  const bad = await renameRobotHotspotSsid('192.168.50.1', 'a', async () => {
    called += 1;
    return { status: 200, body: '{}' };
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.errorCode, 'invalid_hotspot_ssid');
  assert.equal(bad.message, '名称格式无效');
  assert.equal(called, 0);

  // Valid rename calls POST /v1/hotspot/ssid with normalized DOSO-* SSID.
  const calls = [];
  const okRes = await renameRobotHotspotSsid('192.168.50.1', 'Alpha01', async (method, url, body) => {
    calls.push({ method, url, body });
    return {
      status: 200,
      body: JSON.stringify({
        ok: true,
        previousSsid: 'DOSOrobotics',
        ssid: 'DOSO-Alpha01',
        reloadScheduled: true,
      }),
    };
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.ssid, 'DOSO-Alpha01');
  assert.equal(okRes.previousSsid, 'DOSOrobotics');
  assert.equal(okRes.reloadScheduled, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://192.168.50.1:13147/v1/hotspot/ssid');
  assert.deepEqual(JSON.parse(calls[0].body), { ssid: 'DOSO-Alpha01' });

  // 409 conflict maps cleanly to concise copy.
  const conflict = await renameRobotHotspotSsid('192.168.50.1', 'Office01', async () => ({
    status: 409,
    body: JSON.stringify({ ok: false, errorCode: 'hotspot_ssid_conflicts_wifi' }),
  }));
  assert.equal(conflict.ok, false);
  assert.equal(conflict.errorCode, 'hotspot_ssid_conflicts_wifi');
  assert.equal(conflict.message, '与已存网络同名');

  // 404 older agent maps to unsupported.
  const legacy = await renameRobotHotspotSsid('192.168.50.1', 'Alpha01', async () => ({
    status: 404,
    body: 'not found',
  }));
  assert.equal(legacy.ok, false);
  assert.equal(legacy.errorCode, 'unsupported');
});

test('reads hotspot status and updates or resets hotspot password via /v1/hotspot/password', async () => {
  assert.equal(validateRobotHotspotPassword('MyDogPass26'), 'MyDogPass26');
  assert.equal(validateRobotHotspotPassword('short77'), null);
  assert.equal(validateRobotHotspotPassword(' leading8'), null);
  assert.equal(validateRobotHotspotPassword('trailing8 '), null);
  assert.equal(validateRobotHotspotPassword('中文密码1234'), null);
  assert.equal(validateRobotHotspotPassword('a'.repeat(64)), null);

  let called = 0;
  const badLocal = await updateRobotHotspotPassword('192.168.50.1', { password: '123' }, async () => {
    called += 1;
    return { status: 200, body: '{}' };
  });
  assert.equal(badLocal.ok, false);
  assert.equal(badLocal.errorCode, 'invalid_hotspot_password');
  assert.equal(badLocal.message, '密码须 8-63 位字符');
  assert.equal(called, 0);

  const calls = [];
  const transport = async (method, url, body) => {
    calls.push({ method, url, body: body ? JSON.parse(body) : null });
    if (url.endsWith('/v1/hotspot/status')) {
      return {
        status: 200,
        body: JSON.stringify({
          available: true,
          active: true,
          mode: 'dual',
          ssid: 'DOSO-K8M4X9',
          ipAddress: '192.168.50.1',
          band: '5G',
          channel: 149,
          secured: true,
          usingDefaultPassword: true,
          minPasswordLength: 8,
          maxPasswordLength: 63,
        }),
      };
    }
    if (url.endsWith('/v1/hotspot/password')) {
      const req = JSON.parse(body);
      const isReset = Boolean(req.resetToDefault);
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          ssid: 'DOSO-K8M4X9',
          usingDefaultPassword: isReset,
          reloadScheduled: true,
          status: {
            available: true,
            active: true,
            mode: 'dual',
            ssid: 'DOSO-K8M4X9',
            secured: true,
            usingDefaultPassword: isReset,
          },
        }),
      };
    }
    throw new Error(`Unexpected url: ${url}`);
  };

  const st = await readRobotHotspotStatus('192.168.50.1', transport);
  assert.equal(st.errorCode, null);
  assert.equal(st.status.usingDefaultPassword, true);
  assert.equal(st.status.channel, 149);

  const changed = await updateRobotHotspotPassword('192.168.50.1', { password: 'MyNewDogPass26' }, transport);
  assert.equal(changed.ok, true);
  assert.equal(changed.usingDefaultPassword, false);
  assert.equal(changed.reloadScheduled, true);
  assert.deepEqual(calls[1].body, { password: 'MyNewDogPass26' });

  const reset = await updateRobotHotspotPassword('192.168.50.1', { resetToDefault: true }, transport);
  assert.equal(reset.ok, true);
  assert.equal(reset.usingDefaultPassword, true);
  assert.deepEqual(calls[2].body, { resetToDefault: true });

  const legacy = await updateRobotHotspotPassword('192.168.50.1', { resetToDefault: true }, async () => ({
    status: 404,
    body: 'not found',
  }));
  assert.equal(legacy.ok, false);
  assert.equal(legacy.errorCode, 'unsupported');
});

test('parseRobotWifiStatus & resolveProvisionedRobotIp normalize IP aliases/CIDR and exclude hotspot AP IP', async () => {
  const aliasRes = await readRobotWifiStatus('192.168.50.1', async () => ({
    status: 200,
    body: JSON.stringify({
      mode: 'dual',
      hotspotSsid: 'DOSO-Dog9',
      connected: true,
      ssid: 'Home-5G',
      sta_ip: '192.168.31.42/24',
      savedSsids: ['Home-5G'],
    }),
  }));
  assert.equal(aliasRes.status.ipAddress, '192.168.31.42');
  assert.equal(resolveProvisionedRobotIp(aliasRes.status, '192.168.50.1'), '192.168.31.42');

  // Dual-NIC hotspot AP IP 192.168.50.1 must NOT be mistaken for router-assigned station IP.
  assert.equal(
    resolveProvisionedRobotIp({ ...aliasRes.status, ipAddress: '192.168.50.1' }, '192.168.50.1'),
    null,
  );
  // Public IP or disconnected status returns null.
  assert.equal(resolveProvisionedRobotIp({ ...aliasRes.status, ipAddress: '8.8.8.8' }, '192.168.50.1'), null);
  assert.equal(resolveProvisionedRobotIp({ ...aliasRes.status, connected: false }, '192.168.50.1'), null);
});

test('RobotWifiProvisionCard preserves provisioned IP banner across post-connect refresh and polls delayed DHCP IP', async () => {
  const cardSrc = readFileSync(resolve(rootDir, 'src/components/RobotWifiProvisionCard.tsx'), 'utf8');
  const cardCompiled = ts.transpileModule(cardSrc, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const states = [];
  const refs = [];
  const callbacks = [];
  const effects = [];
  let sIdx = 0, rIdx = 0, cIdx = 0, eIdx = 0;
  const timers = new Map();
  let timerId = 0;
  let now = 0;

  let statusPollCount = 0;
  let connectMode = 'immediate';
  const notices = [];
  const switchedEvents = [];
  const switchedToIps = [];

  const serviceStub = {
    fetchRobotWifiStatus: async () => {
      statusPollCount += 1;
      if (connectMode === 'delayed') {
        if (statusPollCount < 3) {
          return {
            status: {
              mode: 'dual', hotspotSsid: 'DOSO-Dog7', connected: true, ssid: 'Guest-5G',
              ipAddress: null, signalPercent: 80, security: 'WPA2', savedSsids: ['Guest-5G'],
              sameSsidConflict: false, conflictingStaSsids: [],
            },
            errorCode: null,
          };
        }
        return {
          status: {
            mode: 'dual', hotspotSsid: 'DOSO-Dog7', connected: true, ssid: 'Guest-5G',
            ipAddress: '192.168.66.88', signalPercent: 82, security: 'WPA2', savedSsids: ['Guest-5G'],
            sameSsidConflict: false, conflictingStaSsids: [],
          },
          errorCode: null,
        };
      }
      return {
        status: {
          mode: 'dual', hotspotSsid: 'DOSO-Dog7', connected: statusPollCount > 1, ssid: statusPollCount > 1 ? 'Office-5G' : null,
          ipAddress: statusPollCount > 1 ? '192.168.66.13' : null, signalPercent: 86, security: 'WPA2',
          savedSsids: statusPollCount > 1 ? ['Office-5G'] : [], sameSsidConflict: false, conflictingStaSsids: [],
        },
        errorCode: null,
      };
    },
    fetchRobotHotspotStatus: async () => ({ status: null, errorCode: null }),
    scanRobotWifi: async () => ({
      scan: {
        mode: 'dual',
        networks: [
          { ssid: 'Office-5G', signalPercent: 86, security: 'WPA2', secured: true, inUse: false, band: '5G' },
          { ssid: 'Guest-5G', signalPercent: 78, security: 'WPA2', secured: true, inUse: false, band: '5G' },
        ],
      },
      errorCode: null,
    }),
    connectRobotToWifi: async (_host, ssid) => {
      if (ssid === 'Guest-5G') {
        connectMode = 'delayed';
        statusPollCount = 0;
        return {
          ok: true, errorCode: null, message: null, rolledBackToHotspot: false,
          status: {
            mode: 'dual', hotspotSsid: 'DOSO-Dog7', connected: true, ssid: 'Guest-5G',
            ipAddress: null, signalPercent: 78, security: 'WPA2', savedSsids: ['Guest-5G'],
            sameSsidConflict: false, conflictingStaSsids: [],
          },
        };
      }
      return {
        ok: true, errorCode: null, message: null, rolledBackToHotspot: false,
        status: {
          mode: 'dual', hotspotSsid: 'DOSO-Dog7', connected: true, ssid: 'Office-5G',
          ipAddress: '192.168.66.13', signalPercent: 86, security: 'WPA2', savedSsids: ['Office-5G'],
          sameSsidConflict: false, conflictingStaSsids: [],
        },
      };
    },
    forgetRobotWifiNetwork: async () => ({ ok: true, errorCode: null, message: null, rolledBackToHotspot: false, status: null }),
    renameRobotHotspot: async () => ({ ok: true, errorCode: null, message: null, ssid: null, previousSsid: null, reloadScheduled: false }),
    changeRobotHotspotPassword: async () => ({ ok: true, errorCode: null, message: null, ssid: null, usingDefaultPassword: false, reloadScheduled: false, status: null }),
  };

  const reactStub = {
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
    },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useCallback(f, d) {
      const i = cIdx++;
      const p = callbacks[i];
      if (!p || !d || d.some((x, k) => !Object.is(x, p.d[k]))) callbacks[i] = { d, v: f };
      return callbacks[i].v;
    },
    useEffect(f, d) {
      const i = eIdx++;
      const p = effects[i];
      if (!p || !d || d.some((x, k) => !Object.is(x, p.d[k]))) {
        p?.c?.();
        const c = f();
        effects[i] = { d, c: typeof c === 'function' ? c : null };
      }
    },
  };

  const cardMod = { exports: {} };
  vm.runInNewContext(cardCompiled, {
    module: cardMod,
    exports: cardMod.exports,
    Promise,
    setTimeout(cb, ms) { const id = ++timerId; timers.set(id, { cb, due: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }), Fragment: 'Fragment' };
      if (name === 'react-native') return { ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', StyleSheet: { create: v => v, hairlineWidth: 1 }, View: 'View' };
      if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
      if (name === './AppText') return { Text: 'Text', TextInput: 'TextInput' };
      if (name === '../services/directFirmwareOtaCore') return otaCoreMod.exports;
      if (name === '../services/robotWifiProvision') return serviceStub;
      if (name === '../services/robotWifiProvisionCore') return wifiCoreMod.exports;
      throw new Error(`Unexpected RobotWifiProvisionCard dep: ${name}`);
    },
  });

  const renderCard = () => {
    sIdx = 0; rIdx = 0; cIdx = 0; eIdx = 0;
    const nodes = [];
    const walk = n => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(walk); return; }
      nodes.push(n);
      walk(n.props?.children);
    };
    walk(cardMod.exports.RobotWifiProvisionCard({
      host: '192.168.50.1',
      onNotice: msg => notices.push(msg),
      onRobotNetworkSwitched: info => switchedEvents.push(info),
      onSwitchToRobotIp: ip => switchedToIps.push(ip),
    }));
    return nodes;
  };
  const flush = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setImmediate(r)); };
  const advance = async ms => {
    const end = now + ms;
    while (true) {
      await flush();
      let pick = null;
      for (const entry of timers) {
        if (entry[1].due <= end && (!pick || entry[1].due < pick[1].due)) pick = entry;
      }
      if (!pick) break;
      now = pick[1].due;
      timers.delete(pick[0]);
      pick[1].cb();
      renderCard();
    }
    now = end;
    await flush();
  };

  // 1. Mount & scan over hotspot 192.168.50.1
  renderCard();
  await flush();
  let nodes = renderCard();

  // 2. Provision Office-5G (immediate IP returned) -> IP banner MUST persist after refreshStatusAndScan!
  nodes.find(n => n.props?.testID === 'robot-wifi-item-Office-5G').props.onPress();
  nodes = renderCard();
  nodes.find(n => n.props?.testID === 'robot-wifi-password-input').props.onChangeText('secret1234');
  nodes = renderCard();
  nodes.find(n => n.props?.testID === 'robot-wifi-submit-btn').props.onPress();
  await flush();
  nodes = renderCard();
  assert.equal(nodes.find(n => n.props?.testID === 'robot-wifi-current-ip')?.props?.children, '192.168.66.13');
  assert.match(String(nodes.find(n => n.props?.testID === 'robot-wifi-provisioned-ip')?.props?.children), /192\.168\.66\.13/);
  assert.ok(notices.some(m => m.includes('192.168.66.13')), 'toast notice must show provisioned robot IP');
  nodes.find(n => n.props?.testID === 'robot-wifi-banner-switch-ip-btn').props.onPress();
  assert.deepEqual(switchedToIps, ['192.168.66.13']);

  // 3. Provision Guest-5G (DHCP IP delayed by 3 polls) -> shows pending first, then displays 192.168.66.88 automatically!
  nodes.find(n => n.props?.testID === 'robot-wifi-item-Guest-5G').props.onPress();
  nodes = renderCard();
  nodes.find(n => n.props?.testID === 'robot-wifi-password-input').props.onChangeText('guestpass8');
  nodes = renderCard();
  nodes.find(n => n.props?.testID === 'robot-wifi-submit-btn').props.onPress();
  await flush();
  nodes = renderCard();
  assert.ok(nodes.find(n => n.props?.testID === 'robot-wifi-ip-pending'), 'must display pending DHCP IP state while awaiting IP');

  await advance(3_500);
  nodes = renderCard();
  assert.equal(nodes.find(n => n.props?.testID === 'robot-wifi-current-ip')?.props?.children, '192.168.66.88');
  assert.match(String(nodes.find(n => n.props?.testID === 'robot-wifi-provisioned-ip')?.props?.children), /192\.168\.66\.88/);
  assert.ok(notices.some(m => m.includes('192.168.66.88')), 'delayed DHCP arrival must notify robot IP');
  assert.ok(switchedEvents.some(e => e.ssid === 'Guest-5G' && e.ipAddress === '192.168.66.88'));

  for (const eff of effects) eff?.c?.();
  assert.equal(timers.size, 0, 'unmount must clear any pending DHCP IP poll timer');
});
