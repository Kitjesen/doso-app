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

  // 7. Remembered hotspot auto-connect verification requires matching robot identity for shared DOSOrobotics / unavailable SSID.
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSOrobotics',
      expectedDeviceId: 'robot-A',
      expectedHotspotSsid: 'DOSOrobotics',
    }),
    'needs-probe',
    'shared legacy DOSOrobotics SSID must never auto-verify without probing gateway identity',
  );
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSOrobotics',
      expectedDeviceId: 'robot-A',
      expectedHotspotSsid: 'DOSOrobotics',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, robotId: 'robot-B', brainstemReachable: true }],
    }),
    'rejected',
  );
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSOrobotics',
      expectedDeviceId: 'robot-A',
      expectedHotspotSsid: 'DOSOrobotics',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, robotId: null, brainstemReachable: true }],
    }),
    'rejected',
  );
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSOrobotics',
      expectedDeviceId: 'robot-A',
      expectedHotspotSsid: 'DOSOrobotics',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, robotId: 'robot-A', brainstemReachable: true }],
    }),
    'verified',
  );
  // Unavailable SSID must not blindly accept any robot at 192.168.50.1.
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: null,
      expectedDeviceId: 'robot-A',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, robotId: 'robot-B', brainstemReachable: true }],
    }),
    'rejected',
  );
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: null,
      expectedDeviceId: 'robot-A',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, robotId: 'robot-A', brainstemReachable: true }],
    }),
    'verified',
  );
  // Unique per-robot DOSO-XXXXXX SSID rejects non-matching robotId when probed and rejects wrong SSID immediately.
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSO-BBBBBB',
      expectedDeviceId: 'robot-A',
      expectedHotspotSsid: 'DOSO-AAAAAA',
    }),
    'rejected',
  );
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSO-AAAAAA',
      expectedDeviceId: 'robot-A',
      expectedHotspotSsid: 'DOSO-AAAAAA',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, robotId: 'robot-B', brainstemReachable: true }],
    }),
    'rejected',
  );
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSO-AAAAAA',
      expectedDeviceId: 'robot-A',
      expectedHotspotSsid: 'DOSO-AAAAAA',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, robotId: 'robot-A', brainstemReachable: true }],
    }),
    'verified',
  );

  // 8. Identity-bearing hotspot SSIDs MUST match case-sensitively (DOSO-Lab !== DOSO-lab)
  // and NEVER verify or migrate solely by SSID without a remembered deviceId (since provisioning
  // allows multiple robots to share the same custom SSID such as DOSO-01 or DOSO-Lab).
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSO-lab',
      expectedDeviceId: 'robot-A',
      expectedHotspotSsid: 'DOSO-Lab',
    }),
    'rejected',
    'case-different DOSO-lab must not verify DOSO-Lab',
  );
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSO-Lab',
      expectedHotspotSsid: 'DOSO-Lab',
    }),
    'rejected',
    'renamable custom SSID without remembered deviceId must require user confirmation instead of auto-verifying',
  );
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSO-01',
      expectedHotspotSsid: 'DOSO-01',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, robotId: 'robot-B', hotspotSsid: 'DOSO-01', brainstemReachable: true }],
    }),
    'rejected',
    'even after probing, missing remembered deviceId must not auto-verify a shared custom SSID',
  );
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: null,
      expectedHotspotSsid: 'DOSO-Lab',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, hotspotSsid: 'DOSO-Lab', brainstemReachable: true }],
    }),
    'rejected',
    'unavailable SSID without remembered deviceId must not verify by hotspotSsid alone',
  );
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSO-Lab',
      expectedDeviceId: 'robot-A',
      expectedHotspotSsid: 'DOSO-Lab',
    }),
    'needs-probe',
    'matching custom SSID with remembered deviceId must still probe gateway robotId before verifying',
  );
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'DOSO-lab',
      previousHost: '192.168.1.21',
      previousRobotId: 'robot-A',
      previousHotspotSsid: 'DOSO-Lab',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, robotId: 'robot-A', brainstemReachable: true }],
    }),
    null,
    'hotspot migration must reject case-different SSID',
  );
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'Office-5G',
      previousHost: '192.168.50.1',
      previousHotspotSsid: 'DOSO-Lab',
      discoveredRobots: [
        { host: '192.168.1.30', port: 13145, hotspotSsid: 'DOSO-Lab', brainstemReachable: true },
      ],
    }),
    null,
    'LAN migration without previousRobotId must never match solely by renamable hotspotSsid',
  );

  // 9. LAN fallback must reject shared legacy DOSOrobotics SSID and SSID-only matches without deviceId.
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'Office-5G',
      previousHost: '192.168.50.1',
      previousHotspotSsid: 'DOSOrobotics',
      discoveredRobots: [
        { host: '192.168.1.31', port: 13145, hotspotSsid: 'DOSOrobotics', brainstemReachable: true },
      ],
    }),
    null,
    'shared legacy DOSOrobotics SSID must never act as identity evidence for LAN migration',
  );
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'Office-5G',
      previousHost: '192.168.50.1',
      previousHotspotSsid: 'DOSO-AAAAAA',
      discoveredRobots: [
        { host: '192.168.1.31', port: 13145, hotspotSsid: 'DOSO-AAAAAA', brainstemReachable: true },
        { host: '192.168.1.32', port: 13145, hotspotSsid: 'DOSO-BBBBBB', brainstemReachable: true },
      ],
    }),
    null,
    'custom hotspotSsid without previousRobotId must not auto-migrate on LAN',
  );
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'Office-5G',
      previousHost: '192.168.50.1',
      previousRobotId: 'robot-A',
      previousHotspotSsid: 'DOSO-AAAAAA',
      discoveredRobots: [
        { host: '192.168.1.31', port: 13145, robotId: 'robot-A', hotspotSsid: 'DOSO-AAAAAA', brainstemReachable: true },
        { host: '192.168.1.32', port: 13145, robotId: 'robot-B', hotspotSsid: 'DOSO-AAAAAA', brainstemReachable: true },
      ],
    })?.host,
    '192.168.1.31',
    'unique previousRobotId migrates cleanly even when two robots share the same custom SSID',
  );

  // 10. App.tsx hotspot verification skips probes without remembered identity, uses gateway-only probeRobotHost,
  // re-probes on picker close, allows verified manual reconnect migration, and persists hotspot renames from BOTH screens.
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: '',
      previousHost: '192.168.1.20',
      discoveredRobots: [{ host: '192.168.1.99', port: 13145, robotId: 'robot-B', brainstemReachable: true }],
    }),
    null,
    'manual reconnect with neither deviceId nor hotspotSsid must never auto-migrate onto sole discovered robot',
  );
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'DOSO-BBBBBB',
      previousHost: '192.168.1.20',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, robotId: 'robot-B', brainstemReachable: true }],
    }),
    null,
    'unidentified remembered endpoint must never auto-migrate onto an arbitrary hotspot robot',
  );
  // When a device ID is remembered, matching hotspot SSID alone MUST NOT verify or migrate if gateway probe returned no robotId.
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSO-01',
      expectedDeviceId: 'robot-A',
      expectedHotspotSsid: 'DOSO-01',
      discoveredRobots: [],
    }),
    'rejected',
    'timed-out probe must not verify a remembered deviceId by SSID alone',
  );
  assert.equal(
    auto.verifyRememberedHotspotTarget({
      currentSsid: 'DOSO-01',
      expectedDeviceId: 'robot-A',
      expectedHotspotSsid: 'DOSO-01',
      discoveredRobots: [{ host: '192.168.50.1', port: 13145, robotId: null, brainstemReachable: true }],
    }),
    'rejected',
    'missing robotId in gateway probe must not verify a remembered deviceId by SSID alone',
  );
  assert.equal(
    auto.pickAutoReacquireTarget({
      currentSsid: 'DOSO-01',
      previousHost: '192.168.1.20',
      previousRobotId: 'robot-A',
      previousHotspotSsid: 'DOSO-01',
      discoveredRobots: [],
    }),
    null,
    'pickAutoReacquireTarget must require observed robotId when previousRobotId is remembered',
  );
  const appSrc = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const controlSrc = readFileSync(new URL('../src/screens/ControlScreen.tsx', import.meta.url), 'utf8');
  const connSrc = readFileSync(new URL('../src/screens/RobotConnectionScreen.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(
    appSrc,
    /metaId \?\? connectedRobotMeta\?\.id \?\? robotOtaProfile\?\.deviceId/,
    'firmware quick-connect must never attach previous robot A deviceId to a newly connected robot B',
  );
  assert.doesNotMatch(
    appSrc,
    /otaMeta\?\.id \?\? connectedRobotMeta\?\.id/,
    'firmware quick-connect remember() must only persist deviceId verified for the new target host',
  );
  assert.match(appSrc, /const hasHotspotIdentity = Boolean\(conn\?\.deviceId\?\.trim\(\)\);/);
  assert.match(appSrc, /const hasCapturedIdentity = Boolean\(capturedRobotId\?\.trim\(\)\);/);
  assert.match(appSrc, /wifiDiscoveryAdapter\.probeRobotHost\(ROBOT_HOTSPOT_HOST, 1200\)/);
  assert.match(appSrc, /missingIdentityEvidence[\s\S]*?discoverLanRobots!\(1500, \[ROBOT_HOTSPOT_HOST\]\)/, 'gateway probe lacking mDNS/OTA identity must fall back to bounded discovery before rejecting');
  assert.match(appSrc, /const ssidChanged = ssid !== lastCheckedSsid;\s*if \(ssidChanged\) \{\s*lastDiscoveryFallbackAt = 0;/, 'hotspot verification must clear discovery rate limit immediately when Wi-Fi SSID changes');
  assert.match(appSrc, /finalVerdict !== 'verified'\s*&& !positiveIdMismatch\s*&& missingIdentityEvidence\s*&& !ssidChanged\s*&& verifiedState/, 'rate-limited poll on already-verified same SSID must preserve verification state instead of cancelling auto-connect');
  assert.match(appSrc, /const resolvedRobotFirmwareVersion = robotOtaProfile\?\.currentVersion\?\.trim\(\)\s*\|\| sameHostRobotMeta\?\.firmwareVersion\?\.trim\(\)\s*\|\| undefined;/, 'resolvedRobotFirmwareVersion must prefer live OTA profile, fall back to same-host discovery firmwareVersion, and never use policy ID');
  assert.doesNotMatch(appSrc, /const resolvedRobotFirmwareVersion =[\s\S]*?profile\?\.current/, 'resolvedRobotFirmwareVersion must never fall back to locomotion policy ID (profile.current)');
  assert.match(appSrc, /const rememberedIsHotspotAlias = Boolean\([\s\S]*?matchRobotHotspot\(rememberedDeviceId\) !== null[\s\S]*?\);[\s\S]*?if \(learnedDeviceId && rememberedDeviceId && rememberedDeviceId !== learnedDeviceId && !rememberedIsHotspotAlias\) \{[\s\S]*?hotspotAutoConnectVerifiedRef\.current = false;[\s\S]*?void brainstemControlRef\.current\.disconnect\(\);\s*return;\s*\}/, 'conflicting canonical OTA deviceId on shared gateway must NEVER overwrite remembered deviceId and must stop automatic control, while allowing hotspot-SSID aliases to upgrade cleanly');
  assert.match(appSrc, /if \(host === ROBOT_HOTSPOT_HOST && !isConnectedControlTarget\) \{[\s\S]*?return;\s*\}/, 'read-only telemetry on shared 192.168.50.1 gateway must not populate metadata or backfill remembered control records');
  assert.match(appSrc, /if \(\s*learnedDeviceId\s*&& sameRememberedTarget\s*&& \(!rememberedDeviceId \|\| rememberedIsHotspotAlias\)\s*&& isConnectedControlTarget\s*\) \{[\s\S]*?rememberedControlRef\.current\.remember\(remembered!\.endpoint, remembered!\.principal, \{\s*deviceId: learnedDeviceId,/, 'OTA deviceId backfill must only fill missing or hotspot-alias IDs for an active connected control session');
  assert.match(appSrc, /const isExplicitReconnectStillCurrent = \(\) => \([\s\S]*?!brainstemControlRef\.current\.state\.connected\s*\);[\s\S]*?const isAutoMigrationAllowed = \(\) => \(\s*isExplicitReconnectStillCurrent\(\)\s*&& brainstemControlRef\.current\.canReconnectAfterFailure\s*\);/, 'explicit hotspot reconnect must remain reachable after stop_unconfirmed while keeping automatic migration locked');
  assert.match(appSrc, /if \(Platform\.OS === 'android' && capturedEndpoint\.host === ROBOT_HOTSPOT_HOST\)[\s\S]*?if \(!hotspotVerified\) \{\s*notify\('设备未确认', '请从连接页选择设备', 'info'\);\s*setRobotConnectionVisible\(true\);\s*return;\s*\}[\s\S]*?brainstemControl\.manualReconnect\(/, 'Android HUD manualReconnect must verify shared 192.168.50.1 hotspot robot identity before opening control or video');
  assert.match(appSrc, /let verifyGen = 0;/);
  assert.match(appSrc, /let activeVerifyGen: number \| null = null;/);
  assert.match(appSrc, /const isProbeCurrent = \(gen: number\) => !cancelled && verifyGen === gen && AppState\.currentState === 'active';/);
  assert.match(appSrc, /\[rememberedControl\.connection, hotspotVerifyPulse, robotConnectionVisible\]/);
  assert.match(appSrc, /brainstemControl\.autoConnect\(resolved\.endpoint, resolved\.principal, \{\s*allowWhileAutoPaused: true,\s*verifiedTarget: true,/);
  assert.match(appSrc, /const handleHotspotSsidRenamed = useCallback\(/);
  assert.match(appSrc, /<RobotConnectionScreen[\s\S]*?onHotspotSsidRenamed=\{handleHotspotSsidRenamed\}/);
  assert.match(appSrc, /onHotspotSsidRenamed: handleHotspotSsidRenamed,/);
  assert.match(controlSrc, /workspaceSettings\?\.connection\?\.onHotspotSsidRenamed\?\.\(info\.ssid, activeHost\);/);
  assert.match(controlSrc, /const handoverGen = \+\+wifiHandoverGenRef\.current;[\s\S]*?if \(!mountedRef\.current \|\| wifiHandoverGenRef\.current !== handoverGen\) return false;/, 'delayed HUD Wi-Fi handover must abort if target changes or user disconnects during delay');
  assert.match(controlSrc, /const prevHandoverTargetRef = useRef<\{\s*host: string \| null;\s*robotHost: string \| null;\s*robotId: string \| null;\s*\}>/, 'HUD handover guard must only cancel when switching to a different non-null target, not when releasing hotspot drops connectedRobot to null');
  assert.match(connSrc, /onHotspotSsidRenamed\?\.\(info\.ssid, connectedRobot\.host\);/);
  assert.match(connSrc, /const handoverOp = \+\+operationRef\.current;[\s\S]*?if \(!mountedRef\.current \|\| !activeRef\.current \|\| operationRef\.current !== handoverOp\) return;/, 'delayed connection-screen Wi-Fi handover must abort if interrupted during delay');
  const provisionCardSrc = readFileSync(new URL('../src/components/RobotWifiProvisionCard.tsx', import.meta.url), 'utf8');
  assert.match(provisionCardSrc, /res\.usingDefaultPassword \|\| Platform\.OS === 'web'\s*\? hotspotPasswordStore\.remove\(targetHotspotSsid\)/, 'rotated hotspot passwords must never be written to browser localStorage on web');
  // Round 12/13 P1: App.tsx never persists unverified cached hotspot IDs and never overwrites remembered deviceId on shared-gateway OTA mismatch.
  assert.match(appSrc, /endpoint\.host !== ROBOT_HOTSPOT_HOST \|\| connectMeta\.idVerified !== false/, 'onOpenControl must not persist unverified cached recent IDs on shared hotspot gateway');
  assert.match(appSrc, /cleanNextHost !== ROBOT_HOTSPOT_HOST \|\| meta\.idVerified !== false/, 'onQuickConnectRobot and onConnectControl must not persist unverified cached IDs on shared hotspot gateway');
});
