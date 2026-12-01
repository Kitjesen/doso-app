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
