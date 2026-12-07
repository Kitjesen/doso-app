import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(resolve(rootDir, 'src/components/StatusBentoCard.tsx'), 'utf8');
const hardwareCoreSource = readFileSync(resolve(rootDir, 'src/services/robotHardwareStatusCore.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const compiledHardwareCore = ts.transpileModule(hardwareCoreSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const hardwareCoreModule = { exports: {} };
vm.runInNewContext(compiledHardwareCore, {
  module: hardwareCoreModule,
  exports: hardwareCoreModule.exports,
  require(name) {
    if (name === './directFirmwareOtaCore') {
      return {
        DEFAULT_ROBOT_OTA_PORT: 13147,
        buildRobotOtaOrigin: (host, port = 13147) => `http://${host}:${port}`,
      };
    }
    throw new Error(`Unexpected hardwareCore require: ${name}`);
  },
});

function mountBento(props, { isDark = false } = {}) {
  const states = [];
  let sIdx = 0;
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module,
    exports: module.exports,
    require(name) {
      if (name === 'react') {
        return {
          useState(initial) {
            const i = sIdx++;
            if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
            return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
          },
        };
      }
      if (name === 'react/jsx-runtime') {
        return {
          jsx: (type, p, key) => ({ type, props: p ?? {}, key }),
          jsxs: (type, p, key) => ({ type, props: p ?? {}, key }),
        };
      }
      if (name === 'react-native') {
        return {
          Image: 'Image',
          Modal: 'Modal',
          Pressable: 'Pressable',
          ScrollView: 'ScrollView',
          StyleSheet: { create: s => s, absoluteFillObject: {} },
          View: 'View',
        };
      }
      if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
      if (name === './AppText') return { Text: 'Text' };
      if (name === '../appearance') return { getProductAppearance: () => ({ canvas: '#FFFFFF', surface: '#F4F4F4', ink: '#141414', secondary: '#666666' }) };
      if (name === '../services/robotHardwareStatusCore') return hardwareCoreModule.exports;
      if (name === '../theme') return { useAppTheme: () => ({ isDark }) };
      if (name === '../typography') return { typography: { tabular: {} } };
      if (name.endsWith('.png')) return { uri: name };
      throw new Error(`Unexpected require: ${name}`);
    },
  });

  const render = (nextProps = props) => {
    sIdx = 0;
    return module.exports.StatusBentoCard(nextProps);
  };
  return {
    render,
    exports: module.exports,
  };
}

function collectText(node, out = []) {
  if (node == null || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out; }
  if (Array.isArray(node)) { for (const child of node) collectText(child, out); return out; }
  if (node.props?.children !== undefined) collectText(node.props.children, out);
  return out;
}

function findByTestId(node, id) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findByTestId(item, id);
      if (hit) return hit;
    }
    return null;
  }
  if (node.props?.testID === id) return node;
  return node.props?.children ? findByTestId(node.props.children, id) : null;
}

test('STATUS_NEUTRAL keeps pure R==G==B black-gray surfaces and motorHealthLabel covers all motor states', () => {
  const { exports } = mountBento({ deviceName: 'THUNDER' });
  const neutralKeys = ['canvas', 'floatingSolid', 'bayBg', 'cardBg', 'cardElevated', 'recessed', 'activeBg', 'ink', 'muted', 'subtle', 'offlineBg', 'offlineInk'];
  for (const key of neutralKeys) {
    const hex = exports.STATUS_NEUTRAL[key];
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    assert.ok(m, `${key} should be 6-digit hex, got ${hex}`);
    assert.equal(m[1].toLowerCase(), m[2].toLowerCase(), `${key} R==G (${hex})`);
    assert.equal(m[2].toLowerCase(), m[3].toLowerCase(), `${key} G==B (${hex})`);
  }

  const health = exports.motorHealthLabel;
  assert.equal(health({ id: '0', label: '右前髋', source: 'demo' }), '未同步');
  assert.equal(health({ id: '0', label: '右前髋', source: 'device', online: false }), '离线');
  assert.equal(health({ id: '0', label: '右前髋', source: 'device', online: true, fault: 'active' }), '故障');
  assert.equal(health({ id: '0', label: '右前髋', source: 'device', online: true, errors: [12] }), '故障');
  assert.equal(health({ id: '0', label: '右前髋', source: 'device', online: true, statusCode: 0 }), '复位');
  assert.equal(health({ id: '0', label: '右前髋', source: 'device', online: true, statusCode: 1 }), '待机');
  assert.equal(health({ id: '0', label: '右前髋', source: 'device', online: true, statusCode: 2 }), '运行');
  assert.equal(health({ id: '0', label: '右前髋', source: 'device', online: true, statusCode: 99 }), '未知');
});

test('floating StatusBentoCard supports 4-leg switching, 16-joint detail inspection, voltage/IMU readouts, and close callback', () => {
  let closed = 0;
  const joints = [
    { id: '3', label: '左前髋', source: 'device', online: true, statusCode: 2, temperatureC: 36.4, positionDeg: 12.5, voltageV: 54.2, velocityRps: 0.4, torqueNm: 1.8 },
    { id: '13', label: '左前足轮', source: 'device', online: true, statusCode: 2, temperatureC: 41.0, positionDeg: 0, voltageV: 54.1, velocityRps: 2.1, torqueNm: 3.2 },
    { id: '12', label: '右前足轮', source: 'device', online: true, statusCode: 2, temperatureC: 72.5, fault: 'active', errors: [104, 208], positionDeg: -5.2, voltageV: 53.8, velocityRps: 0, torqueNm: 0 },
  ];
  const props = {
    floating: true,
    deviceName: 'DOSO THUNDER',
    connectionLabel: '已连接',
    joints,
    observedAt: '2026-11-26T06:00:00.000Z',
    onClose: () => { closed += 1; },
    body: {
      posture: 'standing',
      motorState: 'enabled',
      controlAuthority: 'held',
      controlOwner: 'this-device',
      leaseActive: true,
      faultStatus: 'active',
      voltageV: 43.2,
    },
    imu: {
      quaternion: { w: 1, x: 0, y: 0, z: 0 },
      gyroscope: { x: 0.01, y: -0.02, z: 0.03 },
    },
  };

  const host = mountBento(props, { isDark: false });
  let tree = host.render(props);
  const initialText = collectText(tree).join(' ');
  assert.match(initialText, /DOSO THUNDER/);
  assert.match(initialText, /43\.2/);
  assert.match(initialText, /偏低/);
  assert.match(initialText, /站立/);
  assert.match(initialText, /已使能/);
  assert.match(initialText, /最高温/);
  assert.match(initialText, /73°C/);
  assert.match(initialText, /42–58\.8V/);
  assert.match(initialText, /有故障/);
  assert.match(initialText, /\+0\.0°/);

  // Close button works in floating mode.
  const closeBtn = findByTestId(tree, 'status-bento-close');
  assert.ok(closeBtn, 'floating mode must expose close button');
  closeBtn.props.onPress();
  assert.equal(closed, 1);

  // Switch selected leg to front-right -> leg chip switches active leg.
  const frChip = findByTestId(tree, 'joint-status-pod-front-right');
  assert.ok(frChip, 'front-right leg chip must exist');
  frChip.props.onPress();
  tree = host.render(props);

  // Tap joint 12 cell in the 16-joint matrix -> opens inline joint detail overlay with error codes 104、208.
  const joint12Cell = findByTestId(tree, 'joint-status-overview-12');
  assert.ok(joint12Cell, 'joint 12 cell must be tappable');
  joint12Cell.props.onPress();
  tree = host.render(props);
  assert.ok(findByTestId(tree, 'joint-status-detail-overlay'), 'floating mode renders inline detail overlay');
  const detailText = collectText(tree).join(' ');
  assert.match(detailText, /ID\s+12/);
  assert.match(detailText, /72\.5 °C/);
  assert.match(detailText, /104、208/);

  // Closing the detail overlay clears the selection cleanly.
  const detailClose = findByTestId(tree, 'joint-status-detail-close');
  assert.ok(detailClose, 'detail close button must exist');
  detailClose.props.onPress();
  tree = host.render(props);
  assert.equal(findByTestId(tree, 'joint-status-detail-overlay'), null);
});

test('16-joint matrix shows live temperature and angle in both enabled (statusCode=2) and disabled (statusCode=0) states', () => {
  const joints = [
    { id: '3', label: '左前髋', source: 'device', online: true, statusCode: 0, temperatureC: 33.2, positionDeg: 4.3 },
    { id: '0', label: '右前髋', source: 'device', online: true, statusCode: 2, temperatureC: 36.4, positionDeg: 12.5 },
    { id: '1', label: '右前大腿', source: 'device', online: false, statusCode: 0, temperatureC: 30.0, positionDeg: 1.0 },
    { id: '2', label: '右前小腿', source: 'device', online: true, statusCode: 0, fault: 'active', errors: [4], temperatureC: 55.0, positionDeg: 2.0 },
  ];
  const host = mountBento({ floating: true, deviceName: 'THUNDER', connectionLabel: '已连接', joints }, { isDark: true });
  const tree = host.render();

  const disabledCell = findByTestId(tree, 'joint-status-overview-3');
  const disabledText = collectText(disabledCell).join(' ');
  assert.match(disabledText, /33°/);
  assert.match(disabledText, /4\.3°/);
  assert.doesNotMatch(disabledText, /复位/);
  assert.match(disabledCell.props.accessibilityLabel, /复位/);
  assert.equal(findByTestId(disabledCell, 'joint-status-running-3'), null);

  const enabledCell = findByTestId(tree, 'joint-status-overview-0');
  const enabledText = collectText(enabledCell).join(' ');
  assert.match(enabledText, /36°/);
  assert.match(enabledText, /12\.5°/);
  assert.ok(findByTestId(enabledCell, 'joint-status-running-0'));

  assert.equal(collectText(findByTestId(tree, 'joint-status-overview-1')).join(' '), '离线');
  assert.equal(collectText(findByTestId(tree, 'joint-status-overview-2')).join(' '), '故障');
});

test('2x3 hardware module grid surfaces voice, camera, depth, lidar, IMU, control owner, and click-to-inspect detail overlay', () => {
  const joints = Array.from({ length: 16 }, (_, idx) => ({
    id: String(idx),
    label: `关节${idx}`,
    source: 'device',
    online: true,
    statusCode: 0,
    temperatureC: 35,
    positionDeg: 0,
  }));
  const hardware = {
    observedAtMs: 1764500000000,
    motors: {
      reachable: true,
      brainstemReady: true,
      onlineCount: 16,
      totalCount: 16,
      canUpCount: 4,
      canTotalCount: 4,
      firmwareVersion: 'v0.0.7',
      motorOutputEnabled: false,
      cmsState: 'grounded',
      vbusMinV: 56.8,
    },
    imu: { online: true, hz: 198.0 },
    voice: {
      serviceOnline: true,
      audioRuntimeOnline: true,
      boardConnected: false,
      micStreaming: false,
      volume: 80,
      liveState: 'idle',
      version: '0.1.2',
      roleName: '默认伙伴',
    },
    camera: {
      frontOnline: true,
      rearOnline: true,
      streaming: true,
      streamCount: 2,
      usbDevicePresent: true,
      depthStatus: 'standby',
      depthFps: null,
      colorFps: null,
    },
    lidar: {
      serviceOnline: true,
      online: true,
      hz: 10.0,
      odomHz: 9.0,
      trackingStatus: 'tracking',
    },
  };

  const props = {
    floating: true,
    deviceName: 'DOSO THUNDER',
    connectionLabel: '已连接',
    joints,
    hardware,
    body: {
      posture: 'sitting',
      motorState: 'disabled',
      controlOwner: 'yunzhuo',
      faultStatus: 'clear',
      voltageV: 56.8,
      leaseActive: false,
    },
    imu: {
      quaternion: { w: 1, x: 0, y: 0, z: 0 },
    },
  };

  const host = mountBento(props, { isDark: true });
  let tree = host.render(props);

  // Summary badge and bottom KPI reflect 1 hardware anomaly (voice board offline) and remote control owner.
  assert.equal(collectText(findByTestId(tree, 'status-hardware-summary')).join(''), '1 项异常');
  const bodyText = collectText(findByTestId(tree, 'joint-status-body')).join(' ');
  assert.match(bodyText, /控权/);
  assert.match(bodyText, /遥控器/);
  assert.match(bodyText, /1 项异常/);

  // Each of the 6 tiles displays crisp status labels.
  assert.match(collectText(findByTestId(tree, 'status-hw-motors')).join(' '), /16\/16/);
  assert.match(collectText(findByTestId(tree, 'status-hw-voice')).join(' '), /板卡离线/);
  assert.match(collectText(findByTestId(tree, 'status-hw-camera')).join(' '), /双摄/);
  assert.match(collectText(findByTestId(tree, 'status-hw-depth')).join(' '), /待机/);
  assert.match(collectText(findByTestId(tree, 'status-hw-lidar')).join(' '), /正常/);
  assert.match(collectText(findByTestId(tree, 'status-hw-imu')).join(' '), /正常/);

  // Tapping the voice tile opens the hardware detail overlay with plain-Chinese diagnostics.
  const voiceTile = findByTestId(tree, 'status-hw-voice');
  voiceTile.props.onPress();
  tree = host.render(props);
  const overlay = findByTestId(tree, 'hardware-module-detail-overlay');
  assert.ok(overlay, 'floating mode opens inline hardware detail overlay');
  const detailText = collectText(findByTestId(tree, 'hardware-module-detail')).join(' ');
  assert.match(detailText, /语音状态/);
  assert.match(detailText, /未连接/);
  assert.match(detailText, /v0\.1\.2/);
  // No internal jargon or sampling frequency strings leak into user-facing UI.
  assert.doesNotMatch(detailText, /Hz|gRPC|go2rtc|USB|CAN|8780|5050/i);

  // Closing hardware detail overlay dismisses cleanly.
  findByTestId(tree, 'hardware-module-detail-close').props.onPress();
  tree = host.render(props);
  assert.equal(findByTestId(tree, 'hardware-module-detail-overlay'), null);
});

test('joint-status-max-temp and joint dot share the same 65°C warn / 75°C critical thermal thresholds', () => {
  const flattenColor = (style) => {
    const items = Array.isArray(style) ? style : [style];
    let color;
    for (const item of items) {
      if (item && typeof item === 'object' && 'color' in item) color = item.color;
    }
    return color;
  };
  const findDotBg = (cell) => {
    const walk = (node) => {
      if (!node || typeof node !== 'object') return null;
      if (Array.isArray(node)) {
        for (const child of node) {
          const hit = walk(child);
          if (hit) return hit;
        }
        return null;
      }
      const styles = Array.isArray(node.props?.style) ? node.props.style : [node.props?.style];
      for (const s of styles) {
        if (s && typeof s === 'object' && 'backgroundColor' in s && node.props?.testID === 'joint-status-running-0') {
          return s.backgroundColor;
        }
      }
      return node.props?.children ? walk(node.props.children) : null;
    };
    return walk(cell);
  };

  const { exports } = mountBento({ deviceName: 'THUNDER' }, { isDark: true });
  assert.equal(exports.classifyJointTempSeverity(50), 'normal');
  assert.equal(exports.classifyJointTempSeverity(65), 'warn');
  assert.equal(exports.classifyJointTempSeverity(74.9), 'warn');
  assert.equal(exports.classifyJointTempSeverity(75), 'critical');
  assert.equal(exports.classifyJointTempSeverity(76), 'critical');
  assert.equal(exports.classifyJointTempSeverity(82), 'critical');

  // 76°C (75–79°C boundary): BOTH max-temp summary and joint dot must use critical red.
  {
    const host = mountBento({
      floating: true,
      deviceName: 'THUNDER',
      connectionLabel: '已连接',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, statusCode: 2, temperatureC: 76.0, positionDeg: 1.0 },
      ],
    }, { isDark: true });
    const tree = host.render();
    assert.equal(flattenColor(findByTestId(tree, 'joint-status-max-temp').props.style), exports.STATUS_NEUTRAL.redInk);
    assert.equal(findDotBg(findByTestId(tree, 'joint-status-overview-0')), exports.STATUS_NEUTRAL.red);
  }

  // 70°C (65–74°C): BOTH max-temp summary and joint dot must use amber warning.
  {
    const host = mountBento({
      floating: true,
      deviceName: 'THUNDER',
      connectionLabel: '已连接',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, statusCode: 2, temperatureC: 70.0, positionDeg: 1.0 },
      ],
    }, { isDark: true });
    const tree = host.render();
    assert.equal(flattenColor(findByTestId(tree, 'joint-status-max-temp').props.style), exports.STATUS_NEUTRAL.amber);
    assert.equal(findDotBg(findByTestId(tree, 'joint-status-overview-0')), exports.STATUS_NEUTRAL.amber);
  }

  // 50°C (<65°C): max-temp summary stays muted, dot stays emerald.
  {
    const host = mountBento({
      floating: true,
      deviceName: 'THUNDER',
      connectionLabel: '已连接',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, statusCode: 2, temperatureC: 50.0, positionDeg: 1.0 },
      ],
    }, { isDark: true });
    const tree = host.render();
    assert.equal(flattenColor(findByTestId(tree, 'joint-status-max-temp').props.style), exports.STATUS_NEUTRAL.muted);
    assert.equal(findDotBg(findByTestId(tree, 'joint-status-overview-0')), exports.STATUS_NEUTRAL.emerald);
  }
});
