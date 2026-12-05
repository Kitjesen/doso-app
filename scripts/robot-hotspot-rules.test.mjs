import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function load(path, stubs = {}) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: name => {
    assert.ok(name in stubs, `unexpected dependency ${name}`);
    return stubs[name];
  } }, { filename: path });
  return module.exports;
}

const plain = value => JSON.parse(JSON.stringify(value));
const rules = load('src/features/robot-lifecycle/robotHotspotRules.ts');

test('legacy hotspot rule keeps DOSOrobotics mapped to 192.168.50.1:13145 without lab constants', () => {
  assert.equal(rules.ROBOT_HOTSPOT_RULES.map(rule => `${rule.ssid}|${rule.host}|${rule.port}`).join(','), 'DOSOrobotics|192.168.50.1|13145');
  const source = readFileSync(new URL('../src/features/robot-lifecycle/robotHotspotRules.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /192\.168\.66\.64|5050|5052|rssi|RSSI/);
});

test('matches legacy DOSOrobotics (exact case) and multi-robot DOSO-* prefix while preserving exact SSID', () => {
  const match = rules.matchRobotHotspot;

  const legacy = match('"DOSOrobotics"');
  assert.deepEqual(plain(legacy), {
    ssid: 'DOSOrobotics',
    host: '192.168.50.1',
    port: 13145,
    label: '机器狗热点',
  });
  assert.equal(match('  DOSOrobotics  ')?.ssid, 'DOSOrobotics');

  const prod = match('DOSO-AB12CD');
  assert.deepEqual(plain(prod), {
    ssid: 'DOSO-AB12CD',
    host: '192.168.50.1',
    port: 13145,
    label: '机器狗 AB12CD',
  });

  const lowerPrefix = match('"doso-ab12_01"');
  assert.deepEqual(plain(lowerPrefix), {
    ssid: 'doso-ab12_01',
    host: '192.168.50.1',
    port: 13145,
    label: '机器狗 ab12_01',
  });

  assert.equal(match('DOSO-01')?.label, '机器狗 01');
  assert.equal(match('DOSO_03')?.ssid, 'DOSO_03');
  assert.equal(match('DOSO_03')?.label, '机器狗 03');
  assert.equal(match(`DOSO-${'A'.repeat(24)}`)?.ssid, `DOSO-${'A'.repeat(24)}`);
  assert.equal(rules.DEFAULT_ROBOT_HOTSPOT_PASSPHRASE, 'dosorobotics');
  assert.equal(rules.isValidWpa2Passphrase('dosorobotics'), true);
  assert.equal(rules.isValidWpa2Passphrase('1234567'), false);
  assert.equal(rules.isValidWpa2Passphrase('a'.repeat(64)), false);
});

test('rejects shared lab routers, placeholders, wrong legacy case, and invalid DOSO-* suffixes', () => {
  const match = rules.matchRobotHotspot;
  for (const ssid of [
    'dosorobotics',
    'DOSOROBOTICS',
    'DOSOrobotics-guest',
    'TopSpeed5GCPE-5525',
    '<unknown ssid>',
    'unknown ssid',
    '0x',
    '',
    '   ',
    'DOSO-',
    'DOSO-A',
    `DOSO-${'A'.repeat(25)}`,
    'DOSO-AB 12',
    'DOSO-AB.12',
    'DOSO-AB/12',
    'MY-DOSO-AB12',
    null,
    undefined,
  ]) {
    assert.equal(match(ssid), null, String(ssid));
  }
});

test('sortRobotHotspots puts the currently connected SSID first and sorts the rest alphabetically', () => {
  const list = ['DOSOrobotics', 'DOSO-XY99', 'DOSO-AB12'].map(ssid => rules.matchRobotHotspot(ssid));
  assert.deepEqual(
    plain(rules.sortRobotHotspots(list, null).map(item => item.ssid)),
    ['DOSO-AB12', 'DOSO-XY99', 'DOSOrobotics'],
  );
  assert.deepEqual(
    plain(rules.sortRobotHotspots(list, '"DOSO-XY99"').map(item => item.ssid)),
    ['DOSO-XY99', 'DOSO-AB12', 'DOSOrobotics'],
  );
  assert.deepEqual(
    plain(rules.sortRobotHotspots(list, 'TopSpeed5GCPE-5525').map(item => item.ssid)),
    ['DOSO-AB12', 'DOSO-XY99', 'DOSOrobotics'],
  );
});

test('a typed lab address is not replaced, while an empty address is filled', () => {
  const rule = rules.ROBOT_HOTSPOT_RULES[0];
  assert.equal(rules.autoApplyHotspot('', '13145', rule), rule);
  assert.equal(rules.autoApplyHotspot('192.168.66.64', '13145', rule), null);
  assert.equal(rules.autoApplyHotspot('192.168.50.1', '13145', rule), null);
  assert.equal(rules.autoApplyHotspot('192.168.50.1', '80', rule), rule);
  assert.equal(rules.autoApplyHotspot('robot.example.test', '13145', rule), null);
});

test('parseRobotHotspotQrPayload parses factory DOSO Wi-Fi QR strings and rejects non-DOSO or invalid payloads', () => {
  const wpa = rules.parseRobotHotspotQrPayload('WIFI:T:WPA;S:DOSO-AB12CD;P:MyPass1234;;');
  assert.deepEqual(plain(wpa), {
    rule: { ssid: 'DOSO-AB12CD', host: '192.168.50.1', port: 13145, label: '机器狗 AB12CD' },
    ssid: 'DOSO-AB12CD',
    passphrase: 'MyPass1234',
    secured: true,
  });

  const escaped = rules.parseRobotHotspotQrPayload('WIFI:T:WPA;S:DOSO-03;P:ab\\;cd\\:1234;;');
  assert.equal(escaped?.passphrase, 'ab;cd:1234');

  const open = rules.parseRobotHotspotQrPayload('WIFI:T:nopass;S:DOSOrobotics;;');
  assert.equal(open?.ssid, 'DOSOrobotics');
  assert.equal(open?.secured, false);
  assert.equal(open?.passphrase, null);

  for (const bad of [
    'WIFI:T:WPA;S:Office-5G;P:MyPass1234;;',
    'WIFI:T:WPA;S:DOSO-03;P:short;;',
    'WIFI:T:WPA;S:DOSO-03;;',
    '192.168.50.1',
    '',
    null,
  ]) {
    assert.equal(rules.parseRobotHotspotQrPayload(bad), null, String(bad));
  }
});

test('parseRobotQrPayload supports hotspot Wi-Fi QR, doso:// links, and private LAN IPv4 while rejecting public/non-DOSO targets', () => {
  const wifi = rules.parseRobotQrPayload('WIFI:T:WPA;S:DOSO-99AA;P:dosorobotics;;');
  assert.equal(wifi?.kind, 'hotspot');
  assert.equal(wifi?.qr.ssid, 'DOSO-99AA');
  assert.equal(wifi?.qr.passphrase, 'dosorobotics');

  const deepLinkHotspot = rules.parseRobotQrPayload('doso://connect?ssid=DOSO-05&pass=MySecret99');
  assert.equal(deepLinkHotspot?.kind, 'hotspot');
  assert.equal(deepLinkHotspot?.qr.ssid, 'DOSO-05');
  assert.equal(deepLinkHotspot?.qr.passphrase, 'MySecret99');

  const deepLinkIp = rules.parseRobotQrPayload('doso://connect?host=192.168.66.20&port=13145');
  assert.deepEqual(plain(deepLinkIp), { kind: 'endpoint', host: '192.168.66.20', port: 13145 });

  const bareIp = rules.parseRobotQrPayload('192.168.50.1');
  assert.deepEqual(plain(bareIp), { kind: 'endpoint', host: '192.168.50.1', port: 13145 });

  const customPortIp = rules.parseRobotQrPayload('10.0.0.88:13149');
  assert.deepEqual(plain(customPortIp), { kind: 'endpoint', host: '10.0.0.88', port: 13149 });

  for (const bad of [
    '8.8.8.8',
    'https://example.com',
    'doso://connect?host=1.1.1.1',
    'doso://connect?ssid=OfficeWiFi&pass=12345678',
    'WIFI:T:WPA;S:HomeRouter;P:12345678;;',
    '',
  ]) {
    assert.equal(rules.parseRobotQrPayload(bad), null, String(bad));
  }
});

test('SSID auto-reacquire switches immediately from stale indoor IP to outdoor hotspot and ignores transient null flaps', () => {
  const auto = load('src/features/robot-lifecycle/autoReacquireRobot.ts', {
    './robotHotspotRules': rules,
  });

  // 1. Cold start outdoors while remembered indoor IP is still active -> immediate hotspot reacquire.
  let state = auto.INITIAL_SSID_POLL_STATE;
  let step = auto.evaluateSsidPollTransition(state, { ssid: 'DOSO-AB12CD', currentHost: '192.168.66.64', now: 1_000 });
  assert.equal(step.action, 'reacquire');
  assert.equal(step.reason, 'initial-hotspot-mismatch');
  state = step.nextState;

  // Cooldown suppresses repeated mismatch retries within 15s while robot boots.
  step = auto.evaluateSsidPollTransition(state, { ssid: 'DOSO-AB12CD', currentHost: '192.168.66.64', now: 6_000 });
  assert.equal(step.action, 'none');
  step = auto.evaluateSsidPollTransition(state, { ssid: 'DOSO-AB12CD', currentHost: '192.168.66.64', now: 16_500 });
  assert.equal(step.action, 'reacquire');
  assert.equal(step.reason, 'hotspot-mismatch');

  // 2. Already on outdoor hotspot (192.168.50.1): transient null SSID flap MUST NOT trigger reconnect storm.
  let outdoor = auto.INITIAL_SSID_POLL_STATE;
  step = auto.evaluateSsidPollTransition(outdoor, { ssid: 'DOSO-AB12CD', currentHost: '192.168.50.1', now: 1_000 });
  assert.equal(step.action, 'none');
  outdoor = step.nextState;

  step = auto.evaluateSsidPollTransition(outdoor, { ssid: null, currentHost: '192.168.50.1', now: 3_500 });
  assert.equal(step.action, 'none');
  outdoor = step.nextState;
  assert.equal(outdoor.lastStableSsid, 'DOSO-AB12CD');

  step = auto.evaluateSsidPollTransition(outdoor, { ssid: 'DOSO-AB12CD', currentHost: '192.168.50.1', now: 6_000 });
  assert.equal(step.action, 'none');
  outdoor = step.nextState;

  // 3. Real SSID switch (outdoor hotspot -> office Wi-Fi) triggers ssid-changed reacquire.
  step = auto.evaluateSsidPollTransition(outdoor, { ssid: 'Office-5G', currentHost: '192.168.50.1', now: 9_000 });
  assert.equal(step.action, 'reacquire');
  assert.equal(step.reason, 'ssid-changed');
  assert.equal(step.nextState.lastStableSsid, 'Office-5G');
});

test('auto-reacquire refuses wrong robot identity on LAN or mismatched hotspot and catches initial indoor reverse migration', () => {
  const auto = load('src/features/robot-lifecycle/autoReacquireRobot.ts', {
    './robotHotspotRules': rules,
  });

  // 1. Previous robot A, LAN discovers ONLY robot B -> MUST return null (never auto-select robot B).
  const wrongLan = auto.pickAutoReacquireTarget({
    currentSsid: 'Office-5G',
    previousHost: '192.168.50.1',
    previousRobotId: 'robot-A',
    discoveredRobots: [
      { host: '192.168.1.20', port: 13145, robotId: 'robot-B', displayName: 'Robot B', brainstemReachable: true },
    ],
  });
  assert.equal(wrongLan, null);

  // 2. Previous robot A, LAN discovers robot A + robot B -> picks robot A.
  const matchedLan = auto.pickAutoReacquireTarget({
    currentSsid: 'Office-5G',
    previousHost: '192.168.50.1',
    previousRobotId: 'robot-A',
    discoveredRobots: [
      { host: '192.168.1.20', port: 13145, robotId: 'robot-B', displayName: 'Robot B', brainstemReachable: true },
      { host: '192.168.1.21', port: 13145, robotId: 'robot-A', displayName: 'Robot A', brainstemReachable: true },
    ],
  });
  assert.equal(matchedLan?.host, '192.168.1.21');
  assert.equal(matchedLan?.id, 'robot-A');

  // 3. Previous robot A on DOSO-AAAAAA refuses mismatched hotspot DOSO-BBBBBB.
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'DOSO-BBBBBB',
      previousHost: '192.168.1.21',
      previousRobotId: 'robot-A',
      previousHotspotSsid: 'DOSO-AAAAAA',
    }),
    null,
  );

  // 4. Previous robot A with unknown hotspot SSID requires probed hotspot robotId match before taking 192.168.50.1.
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'DOSO-AAAAAA',
      previousHost: '192.168.1.21',
      previousRobotId: 'robot-A',
    }),
    null,
  );
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'DOSO-AAAAAA',
      previousHost: '192.168.1.21',
      previousRobotId: 'robot-A',
      discoveredRobots: [
        { host: '192.168.50.1', port: 13145, robotId: 'robot-B', brainstemReachable: true },
      ],
    }),
    null,
  );
  const verifiedHotspot = auto.pickAutoReacquireTarget({
    currentSsid: 'DOSO-AAAAAA',
    previousHost: '192.168.1.21',
    previousRobotId: 'robot-A',
    discoveredRobots: [
      { host: '192.168.50.1', port: 13145, robotId: 'robot-A', displayName: 'Robot A', brainstemReachable: true },
    ],
  });
  assert.equal(verifiedHotspot?.host, '192.168.50.1');
  assert.equal(verifiedHotspot?.id, 'robot-A');

  // 4b. Shared legacy `DOSOrobotics` SSID MUST NOT skip discovery or stamp robot-A onto an unprobed 192.168.50.1 gateway!
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'DOSOrobotics',
      previousHost: '192.168.1.21',
      previousRobotId: 'robot-A',
      previousHotspotSsid: 'DOSOrobotics',
    }),
    null,
  );
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'DOSOrobotics',
      previousHost: '192.168.1.21',
      previousRobotId: 'robot-A',
      previousHotspotSsid: 'DOSOrobotics',
      discoveredRobots: [],
    }),
    null,
  );
  const verifiedLegacy = auto.pickAutoReacquireTarget({
    currentSsid: 'DOSOrobotics',
    previousHost: '192.168.1.21',
    previousRobotId: 'robot-A',
    previousHotspotSsid: 'DOSOrobotics',
    discoveredRobots: [
      { host: '192.168.50.1', port: 13145, robotId: 'robot-A', displayName: 'Robot A', brainstemReachable: true },
    ],
  });
  assert.equal(verifiedLegacy?.host, '192.168.50.1');
  assert.equal(verifiedLegacy?.id, 'robot-A');

  // 5. Reverse migration: cold start on indoor Wi-Fi while pointing at stale hotspot 192.168.50.1 triggers initial-indoor-mismatch.
  const reverse = auto.evaluateSsidPollTransition(auto.INITIAL_SSID_POLL_STATE, {
    ssid: 'Office-5G',
    currentHost: '192.168.50.1',
    now: 2_000,
  });
  assert.equal(reverse.action, 'reacquire');
  assert.equal(reverse.reason, 'initial-indoor-mismatch');

  // 6. Self-loop prevention scripts only disconnect on confirmed AP BSSID/SSID match, not external router subnet overlap.
  const dispatcher = readFileSync(new URL('../iot/robot-provisioning/configs/99-doso-prevent-self-loop', import.meta.url), 'utf8');
  assert.match(dispatcher, /AP_MAC" = "\$STA_BSSID"/);
  assert.match(dispatcher, /-z "\$STA_BSSID"/);
  assert.match(dispatcher, /keeping external STA connected/);
  const fixScript = readFileSync(new URL('../iot/robot-provisioning/fix-bcm43569-hotspot.sh', import.meta.url), 'utf8');
  assert.match(fixScript, /keeping external STA connected/);
});
