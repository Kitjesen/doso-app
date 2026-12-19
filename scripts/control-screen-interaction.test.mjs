import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { BrainstemControlSession } from '../src/features/control/brainstemControlSession.ts';
import { beginRobotRecovery, presentRobotRecovery } from '../src/features/control/robotRecovery.ts';

function validateLingtuOriginForTest(value, allowLocalHttp = false) {
  const url = new URL(String(value).trim());
  if (url.protocol === 'https:') return url.origin;
  if (allowLocalHttp && url.protocol === 'http:') return url.origin;
  throw new Error('config');
}

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/screens/ControlScreen.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const layoutModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/screens/controlLayout.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: layoutModule, exports: layoutModule.exports });
const operationsModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/control/controlOperations.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: operationsModule, exports: operationsModule.exports });
const joystickLayoutModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/control/joystickLayoutPreferences.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: joystickLayoutModule, exports: joystickLayoutModule.exports });
const g20Module = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/control/g20InputModel.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: g20Module, exports: g20Module.exports });
const controlThemeModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/control/controlTheme.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: controlThemeModule,
  exports: controlThemeModule.exports,
});
const controlPrefsModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/control/controlPreferences.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: controlPrefsModule,
  exports: controlPrefsModule.exports,
  setTimeout,
  clearTimeout,
});
const robotFaultDictionaryModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/control/robotFaultDictionary.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: robotFaultDictionaryModule, exports: robotFaultDictionaryModule.exports });
const robotHotspotRulesModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/robot-lifecycle/robotHotspotRules.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: robotHotspotRulesModule, exports: robotHotspotRulesModule.exports });
const robotControlReadinessModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/control/robotControlReadiness.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: robotControlReadinessModule,
  exports: robotControlReadinessModule.exports,
  require(name) {
    if (name === './controlOperations.ts' || name === './controlOperations') return operationsModule.exports;
    if (name === './robotFaultDictionary.ts' || name === './robotFaultDictionary') return robotFaultDictionaryModule.exports;
    throw new Error(`Unexpected robotControlReadiness dependency: ${name}`);
  },
});
const controlHudModelModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/controlHudModel.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: controlHudModelModule,
  exports: controlHudModelModule.exports,
  require(name) {
    if (name === '../features/control/robotFaultDictionary') return robotFaultDictionaryModule.exports;
    throw new Error(`Unexpected controlHudModel dependency: ${name}`);
  },
});
const gestureAssetsStub = {
  gesturePreviews: new Proxy({}, {
    get: (_target, prop) => (typeof prop === 'string' ? { uri: `asset://gestures/${prop}.gif` } : undefined),
  }),
};
const gesturePreviewAssetsStub = {
  GESTURE_PREVIEW_ASSETS: gestureAssetsStub.gesturePreviews,
  getGesturePreviewAsset: key => (typeof key === 'string' ? { uri: `asset://gestures/${key}.gif` } : undefined),
};
const standbyScenesStub = {
  DEFAULT_STANDBY_SCENE: 'gallery',
  STANDBY_SCENES: [
    { id: 'forest', label: '迷雾森林', shortLabel: '森林', source: { uri: 'asset://scene/cockpit-standby-forest.jpg' } },
    { id: 'charcoal', label: '炭灰影棚', shortLabel: '影棚', source: { uri: 'asset://scene/cockpit-standby-charcoal.jpg' } },
    { id: 'gallery', label: '建筑展厅', shortLabel: '展厅', source: { uri: 'asset://scene/cockpit-standby-gallery.jpg' } },
    { id: 'hangar', label: '星际舱室', shortLabel: '舱室', source: { uri: 'asset://scene/cockpit-standby-hangar.jpg' } },
  ],
  normalizeStandbyScene: v => (v === 'charcoal' || v === 'gallery' || v === 'hangar' || v === 'forest' ? v : 'gallery'),
  getStandbySceneSpec: v => standbyScenesStub.STANDBY_SCENES.find(s => s.id === (v === 'charcoal' || v === 'gallery' || v === 'hangar' || v === 'forest' ? v : 'gallery')),
  getStandbySceneAsset: v => ({ uri: `asset://scene/cockpit-standby-${v === 'charcoal' || v === 'gallery' || v === 'hangar' || v === 'forest' ? v : 'gallery'}.jpg` }),
};
const hudAnimatedStub = {
  Value: class { setValue() { } interpolate() { return 0; } },
  View: 'AnimatedView',
  timing: () => ({ start(cb) { cb?.({ finished: true }); }, stop() { } }),
  spring: () => ({ start(cb) { cb?.({ finished: true }); }, stop() { } }),
  loop: () => ({ start() { }, stop() { } }),
  sequence: () => ({ start() { }, stop() { } }),
  delay: () => ({ start() { }, stop() { } }),
};
const hudComponentDependencies = {
  react: { useEffect() { }, useRef: v => ({ current: v }), useState: v => [typeof v === 'function' ? v() : v, () => { }] },
  'react/jsx-runtime': require('react/jsx-runtime'),
  'react-native': { Animated: hudAnimatedStub, Image: 'Image', Pressable: 'Pressable', ScrollView: 'ScrollView', StyleSheet: { create: value => value, absoluteFill: { position: 'absolute' }, hairlineWidth: 1 }, View: 'View' },
  '@expo/vector-icons': { Ionicons: 'Ionicons' },
  '../assets': gestureAssetsStub,
  './gesturePreviewAssets': gesturePreviewAssetsStub,
  './standbyScenes': standbyScenesStub,
  './StandbyScene3D': { StandbyScene3D: 'StandbyScene3D' },
  './AppText': { Text: 'Text' },
  './ControlSlider': { ControlSlider: 'ControlSlider' },
  './controlHudModel': controlHudModelModule.exports,
  '../officialPalette': { officialDark: { cta: '#F0F4FE', ctaInk: '#1C1C1B', ink: '#E8E8E6', muted: '#A0A09B' } },
};
const controlHudDashboardModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/ControlHudDashboard.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: controlHudDashboardModule,
  exports: controlHudDashboardModule.exports,
  require: name => {
    if (name in hudComponentDependencies) return hudComponentDependencies[name];
    throw new Error(`Unexpected ControlHudDashboard dependency: ${name}`);
  },
});
const controlHudPanelsModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/ControlHudPanels.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: controlHudPanelsModule,
  exports: controlHudPanelsModule.exports,
  require: name => {
    if (name in hudComponentDependencies) return hudComponentDependencies[name];
    throw new Error(`Unexpected ControlHudPanels dependency: ${name}`);
  },
});
const landscapeHudModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/controlLandscapeHud.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: landscapeHudModule,
  exports: landscapeHudModule.exports,
  require(name) {
    if (name in hudComponentDependencies) return hudComponentDependencies[name];
    if (name === 'expo-linear-gradient') return { LinearGradient: 'LinearGradient' };
    if (name === '../features/control/controlTheme') return controlThemeModule.exports;
    if (name === './ControlHudDashboard') return controlHudDashboardModule.exports;
    if (name === './ControlHudPanels') return controlHudPanelsModule.exports;
    throw new Error(`Unexpected landscape HUD dependency: ${name}`);
  },
});

const controlMediaModelModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/video/controlMediaModel.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: controlMediaModelModule, exports: controlMediaModelModule.exports });

const controlMediaCaptureWebModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/video/controlMediaCapture.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: controlMediaCaptureWebModule,
  exports: controlMediaCaptureWebModule.exports,
  Blob: globalThis.Blob,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  require(name) {
    if (name === './controlMediaModel.ts' || name === './controlMediaModel') return controlMediaModelModule.exports;
    throw new Error(`Unexpected controlMediaCapture dependency: ${name}`);
  },
});

const recoveryPanelModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/RobotRecoveryControls.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: recoveryPanelModule,
  exports: recoveryPanelModule.exports,
  require(name) {
    if (name === 'react/jsx-runtime') return require('react/jsx-runtime');
    if (name === 'react-native') return { Pressable: 'Pressable', StyleSheet: { create: value => value }, View: 'View' };
    if (name === './AppText') return { Text: 'Text' };
    throw new Error(`Unexpected recovery panel dependency: ${name}`);
  },
});

const colors = {
  authFocus: '#0066FF', authPrimary: '#0066FF', background: '#FFFFFF', ink: '#111827',
  inkSoft: '#344054', line: '#D0D5DD', muted: '#667085', surfaceStrong: '#EAECF0',
  surface: '#F4F7FA', successText: '#2F6AA3',
};

const compiledReferenceUi = ts.transpileModule(readFileSync(new URL('../src/components/ControlReferenceUi.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const compiledMediaCaptureHook = ts.transpileModule(readFileSync(new URL('../src/features/video/useControlMediaCapture.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const compiledLingtuVoiceService = ts.transpileModule(readFileSync(new URL('../src/services/lingtuVoiceChat.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const compiledVoiceHook = ts.transpileModule(readFileSync(new URL('../src/features/control/useRobotVoiceChat.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const compiledVoicePanel = ts.transpileModule(readFileSync(new URL('../src/components/ControlVoiceChatPanel.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const compiledStatusBento = ts.transpileModule(readFileSync(new URL('../src/components/StatusBentoCard.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const compiledHardwareCore = ts.transpileModule(readFileSync(new URL('../src/services/robotHardwareStatusCore.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const batteryAlertCueModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/control/batteryAlertCue.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: batteryAlertCueModule,
  exports: batteryAlertCueModule.exports,
  setTimeout,
  clearTimeout,
});

// Executes the real ControlScreen state, handlers and lifecycle effects. The joystick
// responder math and native layout have their own focused tests; this harness invokes
// the real child props that ControlScreen supplies to the joystick pair.
function mount({ dev = true, initialAppState = 'active', skipInitialLayout = false, dimensions = { fontScale: 1, height: 844, width: 390 }, layoutLoad = async () => joystickLayoutModule.exports.createDefaultJoystickLayoutPreferences(), layoutSave = async () => { }, navigationInset = async () => 0, voiceFetch = async () => ({ status: 503, json: async () => ({ error: 'unavailable' }) }), ...overrides } = {}) {
  const slots = [];
  const effects = [];
  const pendingEffects = [];
  const appStateListeners = new Set();
  const navigationCalls = [];
  const timers = new Map();
  const intervals = new Set();
  const keepAwakeCalls = [];
  const hapticCalls = [];
  const audioCalls = [];
  let timerId = 0, now = 0, unmounted = false, lateUpdates = 0;
  let cursor = 0;
  let dirty = false;
  let nodes = [];
  let backCalls = 0;
  const viewport = { ...dimensions };
  const changed = (previous, next) => !previous || !next
    || previous.length !== next.length
    || next.some((value, index) => !Object.is(value, previous[index]));
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => {
        if (unmounted) lateUpdates++;
        const next = typeof value === 'function' ? value(slots[index]) : value;
        if (!Object.is(next, slots[index])) {
          slots[index] = next;
          dirty = true;
        }
      }];
    },
    useRef(initial) {
      const index = cursor++;
      return slots[index] ??= { current: initial };
    },
    useMemo(factory, deps) {
      const index = cursor++;
      if (changed(slots[index]?.deps, deps)) slots[index] = { deps, value: factory() };
      return slots[index].value;
    },
    useCallback(callback, deps) {
      const index = cursor++;
      if (changed(slots[index]?.deps, deps)) slots[index] = { deps, value: callback };
      return slots[index].value;
    },
    useEffect(effect, deps) {
      const index = cursor++;
      if (changed(slots[index]?.deps, deps)) {
        pendingEffects.push(() => {
          slots[index]?.cleanup?.();
          const cleanup = effect();
          slots[index] = { cleanup, deps };
          effects[index] = slots[index];
        });
      }
    },
  };
  const ControlJoystickPair = function ControlJoystickPair() { };
  const ControlVideoSurface = function ControlVideoSurface() { };
  const JoystickLayoutSettings = function JoystickLayoutSettings() { };
  const host = {
    AccessibilityInfo: { isReduceMotionEnabled: async () => true },
    Animated: {
      Value: class { setValue() { } interpolate() { return 0; } }, View: 'AnimatedView',
      timing: () => ({ start() { }, stop() { } })
    },
    Easing: { quad: value => value, out: value => value },
    AppState: {
      currentState: initialAppState,
      addEventListener(_event, listener) {
        appStateListeners.add(listener);
        return { remove: () => appStateListeners.delete(listener) };
      },
    },
    Image: 'Image', Pressable: 'Pressable', ScrollView: 'ScrollView', TextInput: 'TextInput', View: 'View',
    Platform: { OS: 'ios' },
    StyleSheet: { create: value => value, absoluteFill: { position: 'absolute' }, hairlineWidth: 1 },
    useWindowDimensions: () => viewport,
  };
  const standbyDriveEvents = [];
  let standbyDriveCurrent = { driveX: 0, driveY: 0, turnX: 0 };
  const standbyDriveBusStub = {
    publishStandbyDriveInput: (driveX, driveY, turnX) => {
      standbyDriveCurrent = { driveX, driveY, turnX };
      standbyDriveEvents.push(standbyDriveCurrent);
    },
    resetStandbyDriveInput: () => {
      standbyDriveCurrent = { driveX: 0, driveY: 0, turnX: 0 };
      standbyDriveEvents.push(standbyDriveCurrent);
    },
    getStandbyDriveInput: () => standbyDriveCurrent,
    subscribeStandbyDriveInput: () => () => { },
  };
  let storedControlPrefs = controlPrefsModule.exports.createDefaultControlPreferences();
  const dependencies = {
    '../components/standby3d/standbyDriveBus': standbyDriveBusStub,
    '../features/control/useControlRobotVideo': { useControlRobotVideo: () => ({}) },
    '../features/control/batteryAlertCue': batteryAlertCueModule.exports,
    '../features/app-update/androidApkUpdater': {
      checkAndroidApkUpdate: async () => null,
      formatAppUpdateStatus: () => ({ statusLabel: '已是最新', actionLabel: '下载更新' }),
    },
    '../features/app-update/appVersion': {
      formatInstalledAppVersionLabel: () => 'v0.1.0',
    },
    '../features/app-update/promptAppUpdate': {
      checkAndPromptAppUpdate: async () => { },
      formatAppUpdateCheckError: () => '检查更新失败',
      formatAppUpdateDownloadError: () => '下载更新失败',
      getInstalledAppVersionLabel: () => '0.0.24 (24)',
      openApkDownload: async () => { },
    },
    '../features/control/useKeepScreenAwake': { useKeepScreenAwake: active => { keepAwakeCalls.push(Boolean(active)); } },
    '../utils/haptics': { triggerControlHaptic: kind => { hapticCalls.push(kind); } },
    '../features/video/controlMediaModel': controlMediaModelModule.exports,
    '../components/DepthSnapshotView': { DepthSnapshotView: 'DepthSnapshotView' },
    react,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../components/ControlSetupSurface': { ControlSetupBackground: 'ControlSetupBackground', ControlSetupPage: 'ControlSetupPage', controlSetupColors: {}, controlSetupAppearance: {} },
    'react-native': host,
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    '../components/ControlPanelMotion': { ControlPanelMotion: 'ControlPanelMotion' },
    './ControlPanelMotion': { ControlPanelMotion: 'ControlPanelMotion' },
    './FirmwareUpdateScreen': { FirmwareUpdateScreen: 'FirmwareUpdateScreen', FirmwareHeaderSteps: 'FirmwareHeaderSteps' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }), SafeAreaView: 'SafeAreaView' },
    '../components/ControlJoystick': { ControlJoystickPair },
    '../components/standby3d/standbyDriveBus': standbyDriveBusStub,
    '../components/ControlHudPanels': controlHudPanelsModule.exports,
    '../components/controlLandscapeHud': landscapeHudModule.exports,
    '../components/controlHudModel': controlHudModelModule.exports,
    '../features/control/robotFaultDictionary': robotFaultDictionaryModule.exports,
    '../features/robot-lifecycle/robotHotspotRules': robotHotspotRulesModule.exports,
    '../assets': gestureAssetsStub,
    '../components/RobotRecoveryControls': recoveryPanelModule.exports,
    '../features/control/robotRecovery': { beginRobotRecovery, presentRobotRecovery },
    '../components/ControlVideoSurface': { ControlVideoSurface },
    '../components/ControlGlass': {
      ControlGlassTarget: 'GlassTarget', useControlGlass: () => ({
        target: { current: null }, canvas: '#F9F9FB', surface: 'rgba(255,255,255,0.86)', ink: '#1C2024', muted: '#60646C',
        border: 'rgba(255,255,255,0.78)', backdrop: () => ({ type: 'BlurBackdrop', props: { pointerEvents: 'none' } }),
      })
    },
    '../components/JoystickLayoutSettings': { JoystickLayoutSettings },
    '../features/control/joystickLayoutPreferences': {
      ...joystickLayoutModule.exports,
      loadJoystickLayoutPreferences: layoutLoad, saveJoystickLayoutPreferences: layoutSave
    },
    '../components/G20InputPanel': { G20InputPanel: 'G20InputPanel' },
    '../features/control/g20InputModel': g20Module.exports,
    '../features/control/controlTheme': controlThemeModule.exports,
    '../features/control/controlPreferences': {
      ...controlPrefsModule.exports,
      loadControlPreferences: async () => storedControlPrefs,
      saveControlPreferences: async (next) => { storedControlPrefs = controlPrefsModule.exports.normalizeControlPreferences(next); },
      patchControlPreferences: async (patch) => {
        storedControlPrefs = controlPrefsModule.exports.normalizeControlPreferences({ ...storedControlPrefs, ...patch, version: 1 });
        return storedControlPrefs;
      },
      estimateClientStorageGb: async () => ({ usedGb: 1.2, totalGb: 32 }),
    },
    '../components/AppText': { Text: 'Text', TextInput: 'TextInput' },
    '../appearance': { getProductAppearance: () => ({ canvas: '#FFFFFF', ink: '#111827', secondary: '#667085', raised: '#FFFFFF', surface: colors.surface, action: '#98D1FF', actionInk: '#17354D', blueInk: '#214F71' }) },
    '../typography': { typography: { compactTitle: {}, label: {}, caption: {} } },
    '../theme': { useAppTheme: () => ({ colors, isDark: false }) },
    './controlLayout': layoutModule.exports,
    '../features/control/controlOperations': operationsModule.exports,
    '../features/control/robotControlReadiness': robotControlReadinessModule.exports,
    '../services/brainstemIntegrationReadiness': {
      getBrainstemIntegrationReadiness: () => ({
        gates: [], readOnlyReady: false, controlReady: false,
        readOnlyLabel: '只读状态未就绪', controlLabel: '真实控制保持锁定',
        controlBlockedReason: '测试夹具：控制门禁保持锁定。',
      })
    },
    '../services/brainstemGrpc': {
      setControlNavigationHidden: hidden => {
        navigationCalls.push(hidden); return Promise.resolve(navigationInset(hidden));
      },
      isNativeVoiceInputAvailable: async () => false,
      recognizeNativeVoiceOnce: async () => '',
      speakNativeVoiceText: async (text, volume) => { audioCalls.push({ kind: 'speak', text, volume }); return false; },
      playNativeFeedbackTone: async volume => { audioCalls.push({ kind: 'tone', volume }); return true; },
      stopNativeVoiceSpeech: () => { },
    },
  };
  const referenceUi = { exports: {} };
  vm.runInNewContext(compiledReferenceUi, {
    module: referenceUi,
    exports: referenceUi.exports,
    require: name => name === './AppText'
      ? { Text: 'Text', TextInput: 'TextInput' }
      : name === './ControlHudPanels'
        ? controlHudPanelsModule.exports
        : name === './controlHudModel'
          ? controlHudModelModule.exports
          : name === './standbyScenes'
            ? standbyScenesStub
            : name === './FsdMotionPrimitives'
              ? { FsdSegmentedControl: 'FsdSegmentedControl', FsdSwitch: 'FsdSwitch', FsdDetentSlider: 'FsdDetentSlider', FsdSheetMotion: 'FsdSheetMotion', FsdTabReveal: 'FsdTabReveal', FsdRadarPulse: 'FsdRadarPulse', triggerFsdLayoutSpring() { } }
              : name === '../screens/WifiDiscoveryPanel'
                ? { WifiDiscoveryPanel: 'WifiDiscoveryPanel' }
                : name === './RobotWifiProvisionCard'
                  ? { RobotWifiProvisionCard: 'RobotWifiProvisionCard' }
                : name === '../../assets/robot/thunder-v4-zero-sit-line.png'
                  ? { uri: 'asset://robot/thunder-v4-zero-sit-line.png' }
                  : dependencies[name],
  });
  dependencies['../components/ControlReferenceUi'] = referenceUi.exports;

  const mediaCaptureHookModule = { exports: {} };
  vm.runInNewContext(compiledMediaCaptureHook, {
    module: mediaCaptureHookModule,
    exports: mediaCaptureHookModule.exports,
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, due: now + delay }); return id; },
    clearTimeout: id => timers.delete(id),
    setInterval(callback, delay) {
      const id = ++timerId;
      intervals.add(id);
      const step = () => {
        if (!intervals.has(id) || unmounted) return;
        callback();
        if (intervals.has(id) && !unmounted) timers.set(id, { callback: step, due: now + delay });
      };
      timers.set(id, { callback: step, due: now + delay });
      return id;
    },
    clearInterval: id => { intervals.delete(id); timers.delete(id); },
    require(name) {
      if (name === 'react') return react;
      if (name === './controlMediaModel.ts' || name === './controlMediaModel') return controlMediaModelModule.exports;
      if (name === './controlMediaCapture.ts' || name === './controlMediaCapture') return controlMediaCaptureWebModule.exports;
      throw new Error(`Unexpected useControlMediaCapture dependency: ${name}`);
    },
  });
  dependencies['../features/video/useControlMediaCapture'] = mediaCaptureHookModule.exports;

  const schedSetTimeout = (callback, delay) => { const id = ++timerId; timers.set(id, { callback, due: now + delay }); return id; };
  const schedClearTimeout = id => timers.delete(id);
  const schedSetInterval = (callback, delay) => {
    const id = ++timerId;
    intervals.add(id);
    const step = () => {
      if (!intervals.has(id) || unmounted) return;
      callback();
      if (intervals.has(id) && !unmounted) timers.set(id, { callback: step, due: now + delay });
    };
    timers.set(id, { callback: step, due: now + delay });
    return id;
  };
  const schedClearInterval = id => { intervals.delete(id); timers.delete(id); };

  const lingtuVoiceServiceModule = { exports: {} };
  vm.runInNewContext(compiledLingtuVoiceService, {
    module: lingtuVoiceServiceModule,
    exports: lingtuVoiceServiceModule.exports,
    __DEV__: dev,
    URL,
    AbortController,
    fetch: voiceFetch,
    setTimeout: schedSetTimeout,
    clearTimeout: schedClearTimeout,
    require(name) {
      if (name === 'react-native') return host;
      if (name === './brainstemGrpc') return dependencies['../services/brainstemGrpc'];
      if (name === './brainstemWebDevBridge') return { resolveWebDevBridgeOrigin: () => 'http://127.0.0.1:8121' };
      if (name === './lingtuReadOnly') return { validateLingtuOrigin: validateLingtuOriginForTest };
      throw new Error(`Unexpected lingtuVoiceChat dependency: ${name}`);
    },
  });

  const voiceHookModule = { exports: {} };
  vm.runInNewContext(compiledVoiceHook, {
    module: voiceHookModule,
    exports: voiceHookModule.exports,
    AbortController,
    setTimeout: schedSetTimeout,
    clearTimeout: schedClearTimeout,
    setInterval: schedSetInterval,
    clearInterval: schedClearInterval,
    require(name) {
      if (name === 'react') return react;
      if (name === '../../services/lingtuVoiceChat') return lingtuVoiceServiceModule.exports;
      throw new Error(`Unexpected useRobotVoiceChat dependency: ${name}`);
    },
  });
  dependencies['../features/control/useRobotVoiceChat'] = voiceHookModule.exports;

  const voicePanelModule = { exports: {} };
  vm.runInNewContext(compiledVoicePanel, {
    module: voicePanelModule,
    exports: voicePanelModule.exports,
    setTimeout: schedSetTimeout,
    clearTimeout: schedClearTimeout,
    require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return require('react/jsx-runtime');
      if (name === 'react-native') return host;
      if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
      if (name === './AppText') return { Text: 'Text', TextInput: 'TextInput' };
      throw new Error(`Unexpected ControlVoiceChatPanel dependency: ${name}`);
    },
  });
  dependencies['../components/ControlVoiceChatPanel'] = voicePanelModule.exports;

  const bentoSlots = [];
  let bentoCursor = 0;
  const bentoReact = {
    useState(initial) {
      const index = bentoCursor++;
      if (!(index in bentoSlots)) bentoSlots[index] = typeof initial === 'function' ? initial() : initial;
      return [bentoSlots[index], value => {
        const next = typeof value === 'function' ? value(bentoSlots[index]) : value;
        if (!Object.is(next, bentoSlots[index])) {
          bentoSlots[index] = next;
          dirty = true;
        }
      }];
    },
  };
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
      throw new Error(`Unexpected robotHardwareStatusCore dependency: ${name}`);
    },
  });
  dependencies['../services/robotHardwareStatusCore'] = hardwareCoreModule.exports;
  dependencies['../features/control/useRobotHardwareStatus'] = {
    useRobotHardwareStatus: () => overrides.hardwareStatus ?? null,
  };
  dependencies['../features/control/useLingtuControl'] = {
    useLingtuControl: () => overrides.lingtuControl ?? {
      available: false,
      origin: null,
      state: null,
      controlState: null,
      controlBadge: null,
      controlCue: null,
      modeLabel: '避障遥控',
      modeTone: 'normal',
      panelOpen: false,
      setPanelOpen() { },
      busy: false,
      maps: [],
      mapsLoading: false,
      pickingMap: false,
      localization: null,
      mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
      setPickingMap() { },
      refreshMaps: async () => [],
      switchMode: async () => { },
      toggleAvoid: async () => { },
      stopMode: async () => { },
      saveMap: async () => false,
      cancelMapSave: async () => { },
      clearMapSave() { },
      onEstop() { },
      resetEstop: async () => { },
      onManualTakeover() { },
    },
  };
  dependencies['../features/control/useLingtuNavigation'] = {
    useLingtuNavigation: () => overrides.lingtuNavigation ?? {
      navStatus: null,
      taskActive: false,
      activePath: { points: [], localPoints: [], goal: null },
      avoidSnapshot: null,
      avoidanceCue: null,
      speedPreset: 'normal',
      previewTarget: null,
      previewResult: null,
      previewLoading: false,
      multiPlanPreview: null,
      multiPlanLoading: false,
      noGoZones: [],
      pois: [],
      poisLoading: false,
      inspectionRoutes: [],
      inspectionStatus: null,
      inspectionActive: false,
      waypointMission: null,
      waypointMissionActive: false,
      explorationStatus: null,
      exploring: false,
      directedExploreTarget: null,
      busy: false,
      relocalizing: false,
      navError: null,
      refreshMapAssets: async () => { },
      clearPreview() { },
      pickNavigationPoint: async () => null,
      confirmGoToPreview: async () => false,
      goToPoi: async () => false,
      saveCurrentAsPoi: async () => false,
      savePointAsPoi: async () => false,
      removePoi: async () => false,
      saveNoGoZone: async () => ({ ok: false, message: '' }),
      removeNoGoZone: async () => ({ ok: false, message: '' }),
      pauseTask: async () => false,
      resumeTask: async () => false,
      cancelTask: async () => false,
      setSpeedPreset: async () => false,
      previewMultiPlan: async () => null,
      clearMultiPlanPreview() { },
      optimizeRouteOrder: pts => [...pts],
      startWaypointMission: async () => ({ ok: false, supported: true, message: '' }),
      appendWaypoint: async () => ({ ok: false, supported: true, message: '' }),
      skipWaypoint: async () => { },
      jumpToWaypoint: async () => { },
      pauseWaypointMission: async () => { },
      resumeWaypointMission: async () => { },
      cancelWaypointMission: async () => { },
      saveInspectionRoute: async () => ({ ok: false, message: '' }),
      saveAndStartInspectionRoute: async () => ({ ok: false, message: '' }),
      startInspectionRoute: async () => ({ ok: false, message: '' }),
      removeInspectionRoute: async () => ({ ok: false, message: '' }),
      pauseInspection: async () => { },
      resumeInspection: async () => { },
      cancelInspection: async () => { },
      startExploration: async () => ({ ok: false, message: '' }),
      stopExploration: async () => ({ ok: false, message: '' }),
      steerExploration: async () => ({ ok: false, message: '' }),
      clearDirectedExploration: async () => ({ ok: false, message: '' }),
      runGlobalRelocalize: async () => false,
      submitManualInitialPose: async () => false,
      emergencyStopNav: async () => false,
    },
  };
  dependencies['../components/LingtuModePanel'] = {
    LingtuModePanel: 'LingtuModePanel',
  };
  dependencies['../components/LingtuMapPickerModal'] = {
    LingtuMapPickerModal: 'LingtuMapPickerModal',
  };
  dependencies['../components/PointCloudMapView'] = {
    PointCloudMapView: 'PointCloudMapView',
  };
  dependencies['../components/MediaGalleryModal'] = {
    MediaGalleryModal: 'MediaGalleryModal',
  };
  dependencies['../services/controlMediaGallery'] = {
    isMediaGalleryAvailable: () => false,
  };

  const statusBentoModule = { exports: {} };
  vm.runInNewContext(compiledStatusBento, {
    module: statusBentoModule,
    exports: statusBentoModule.exports,
    require(name) {
      if (name === 'react') return bentoReact;
      if (name === 'react/jsx-runtime') return require('react/jsx-runtime');
      if (name === 'react-native') return { ...host, Modal: 'Modal' };
      if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
      if (name === './AppText') return { Text: 'Text', TextInput: 'TextInput' };
      if (name === '../../assets/scene/thunder-r44-top.png') return { uri: 'asset://scene/thunder-r44-top.png' };
      if (name in dependencies) return dependencies[name];
      throw new Error(`Unexpected StatusBentoCard dependency: ${name}`);
    },
  });
  dependencies['../components/StatusBentoCard'] = statusBentoModule.exports;

  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module,
    exports: module.exports,
    __DEV__: dev,
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, due: now + delay }); return id; },
    clearTimeout: id => timers.delete(id),
    require(name) {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
      return dependencies[name];
    },
  }, { filename: 'src/screens/ControlScreen.tsx' });

  const props = {
    allowInteractionPreview: false,
    batteryPercent: null,
    canUseManualControl: false,
    canUseRouteMode: false,
    canUseTaskMode: false,
    connected: false,
    diagnosticsDeviceClass: 'unknown',
    diagnosticsGateway: {},
    onBack: () => { backCalls += 1; },
    robotImage: { uri: 'fixture://robot' },
    robotName: 'THUNDER 01',
    robotType: '室外四足机器人',
    ...overrides,
  };

  function render(nextProps = {}) {
    Object.assign(props, nextProps);
    let passes = 0;
    do {
      assert.ok(++passes < 30, 'ControlScreen effects must settle');
      cursor = 0;
      bentoCursor = 0;
      dirty = false;
      nodes = [];
      const root = module.exports.ControlScreen(props);
      function walk(node) {
        if (node == null || typeof node === 'boolean') return;
        if (Array.isArray(node)) return node.forEach(walk);
        if (typeof node !== 'object') {
          nodes.push({ type: 'copy', value: String(node) });
          return;
        }
        if (node.type === statusBentoModule.exports.StatusBentoCard) {
          walk(statusBentoModule.exports.StatusBentoCard(node.props ?? {}));
          return;
        }
        nodes.push(node);
        walk(node.props?.header);
        walk(node.props?.children);
      }
      walk(root);
      while (pendingEffects.length) pendingEffects.shift()();
    } while (dirty);
  }

  render();
  if (!skipInitialLayout) {
    nodes.find(node => node.props?.testID === 'control-surface').props.onLayout({ nativeEvent: { layout: dimensions } });
    render();
  }
  const find = testID => nodes.find(node => node.props?.testID === testID);
  return {
    ControlJoystickPair,
    find,
    get inputPanel() { return nodes.find(node => node.type === 'G20InputPanel')?.props; },
    get mapPickerModal() { return nodes.find(node => node.type === 'LingtuMapPickerModal')?.props; },
    render,
    get backCalls() { return backCalls; },
    get navigationCalls() { return navigationCalls; },
    get keepAwakeCalls() { return keepAwakeCalls; },
    get hapticCalls() { return hapticCalls; },
    get audioCalls() { return audioCalls; },
    get standbyDrive() { return standbyDriveCurrent; },
    get copy() {
      return nodes.filter(node => node.type === 'copy').map(node => node.value).join(' ').replace(/\s+/g, ' ').trim();
    },
    get pair() { return nodes.find(node => node.type === ControlJoystickPair)?.props; },
    get pairKey() { return nodes.find(node => node.type === ControlJoystickPair)?.key; },
    get videoStage() { return nodes.find(node => node.type === ControlVideoSurface)?.props; },
    get joystickSettings() { return nodes.find(node => node.type === JoystickLayoutSettings)?.props; },
    async settle() { await new Promise(resolve => setImmediate(resolve)); render(); },
    advance(ms) {
      const target = now + ms;
      while (true) {
        let nextEntry = null;
        for (const entry of timers) {
          if (entry[1].due <= target && (!nextEntry || entry[1].due < nextEntry[1].due)) nextEntry = entry;
        }
        if (!nextEntry) break;
        const [id, timer] = nextEntry;
        now = Math.max(now, timer.due);
        timers.delete(id);
        timer.callback();
      }
      now = target;
      if (!unmounted) render();
    },
    get timerCount() { return timers.size; },
    get lateUpdates() { return lateUpdates; },
    get scroll() { return nodes.find(node => node.type === 'ScrollView' && !node.props.horizontal)?.props; },
    get safeArea() { return nodes.find(node => node.type === 'SafeAreaView')?.props; },
    background(state = 'background') {
      for (const listener of appStateListeners) listener(state);
      render();
    },
    rotate() {
      [viewport.width, viewport.height] = [viewport.height, viewport.width];
      render();
    },
    layout(width, height) {
      find('control-surface').props.onLayout({ nativeEvent: { layout: { width, height } } });
      render();
    },
    back() {
      const node = nodes.find(candidate => candidate.props?.accessibilityLabel === '返回');
      assert.ok(node, 'Missing back action');
      node.props.onPress();
      render();
    },
    unmount() {
      unmounted = true;
      for (const effect of effects) effect?.cleanup?.();
    },
  };
}

function capableProps() {
  return {
    batteryPercent: 88,
    canUseManualControl: true,
    canUseRouteMode: true,
    canUseTaskMode: true,
    connected: true,
  };
}

test('landscape shows the current control owner without guessing', () => {
  const screen = mount({ dev: false, dimensions: { fontScale: 1, width: 800, height: 480 } });
  for (const [owner, label] of [['none', '就绪'], ['this-device', '本机操控'],
  ['remote', '远程操控中'], ['robot-remote', '遥控器使用中'], ['unknown', '状态未知']]) {
    screen.render({ connected: true, runtimeState: { controlLink: 'connected', controlOwner: owner } });
    assert.equal(screen.find('control-owner').props.accessibilityLabel, label);
    assert.ok(screen.find('control-open-connection').props.accessibilityLabel.includes(label));
  }
  screen.unmount();
});

function openSettings(screen, id) {
  if (id === 'control-open-policy' && screen.find('control-mode-menu')) {
    screen.find('control-mode-dismiss').props.onPress(); screen.render(); return;
  }
  const more = screen.find('control-open-more');
  if (more && !screen.find(id)) { more.props.onPress(); screen.render(); }
  for (const tab of ['操控', '机器狗维护', '连接与设备', '图传与音频', '关于与隐私']) {
    if (!screen.find(id) && screen.find(`control-settings-tab-${tab}`)) {
      screen.find(`control-settings-tab-${tab}`).props.onPress();
      screen.render();
    }
  }
  assert.ok(screen.find(id), `missing settings action ${id}`);
  screen.find(id).props.onPress();
}

function motorToggle(screen) {
  if (!screen.find('control-motor-toggle')) { openSettings(screen, 'control-open-gestures'); screen.render(); }
  return screen.find('control-motor-toggle');
}

function physicalFixture() {
  const subscribers = new Set();
  let sequence = 0;
  let fresh = true;
  let fenceAt = 0;
  const controller = {
    state: {
      reading: true, calibrated: true, calibrating: false, available: true, status: 'reading',
      message: null, sample: { channels: Array(16).fill(1500), configurationReady: true }, axes: {}, buttons: {}, vector: null
    },
    subscribe(listener) { subscribers.add(listener); return () => subscribers.delete(listener); },
    isFresh() { return fresh; }, start() { }, observe() { }, stop() { }, beginCalibration() { }, learnAxis() { }, learnButton() { },
    captureFence() { return fenceAt; },
    finishCalibration() { }, clearCalibration() { },
  };
  return {
    controller, setFresh(value) { fresh = value; }, setFence(value) { fenceAt = value; }, invalidate() { for (const listener of subscribers) listener({ sample: null, frame: null }); },
    sample({ moving = false, pressed = [], requestedAt = 1000 } = {}) {
      const sample = { generation: 1, sequence: ++sequence, requestStartedAtMonotonicMs: requestedAt };
      const frame = {
        vector: { leftX: moving ? .5 : 0, leftY: moving ? -.5 : 0, rightX: moving ? -.2 : 0, rightY: 0 },
        pressed, neutral: !moving && pressed.length === 0
      };
      for (const listener of subscribers) listener({ sample, frame });
    }
  };
}

test('offline touch preview never dispatches and is retired before live control', () => {
  const calls = [];
  const input = {
    ready: true, touchReady: true, onTouchBegin() { calls.push('begin'); },
    onTouchEnd() { calls.push('end'); }, onDrive() { calls.push('drive'); },
    onTurn() { calls.push('turn'); }, onInterrupt() { calls.push('interrupt'); }
  };
  const screen = mount({ dev: false, connected: false, runtimeState: { controlLink: 'disconnected' }, productionInput: input });
  const preview = screen.pair, previewKey = screen.pairKey;
  assert.equal(preview.disabled, false);
  assert.equal(preview.left.onSample, undefined); assert.equal(preview.right.onSample, undefined);
  preview.left.onActiveChange(true); preview.left.onChange({ x: 1, y: 1 });
  preview.right.onActiveChange(true); preview.right.onChange({ x: 1, y: 0 });
  preview.left.onActiveChange(false); preview.right.onActiveChange(false); preview.onCancel();
  assert.deepEqual(calls, []);
  screen.render({ connected: true, runtimeState: { controlLink: 'connected' } });
  assert.notEqual(screen.pairKey, previewKey, 'a held preview must not survive connection');
  preview.left.onChange({ x: 1, y: 1 }); preview.left.onActiveChange(true); preview.onCancel();
  assert.deepEqual(calls, []);
  const live = screen.pair;
  live.left.onActiveChange(true); live.left.onSample({ x: .2, y: 0 });
  assert.deepEqual(calls, ['begin', 'drive']);
  screen.render({ connected: false, runtimeState: { controlLink: 'disconnected' } });
  live.left.onSample({ x: 1, y: 0 }); live.left.onActiveChange(true);
  assert.deepEqual(calls, ['begin', 'drive'], 'stale live input must not resume offline');
  screen.unmount();
});

test('disconnected preview cannot choose a real executor when a debug simulator is also present', () => {
  let sent = 0;
  const input = {
    ready: true, touchReady: true, onTouchBegin() { sent++; }, onDrive() { sent++; },
    onTurn() { sent++; }, onInterrupt() { }
  };
  const simulation = { ready: true, onDrive() { sent++; }, onTurn() { sent++; }, onInterrupt() { } };
  const screen = mount({
    dev: true, connected: false, runtimeState: { controlLink: 'disconnected' },
    productionInput: input, developmentInput: simulation
  });
  assert.equal(screen.pair.disabled, false);
  assert.equal(screen.pair.left.onSample, undefined);
  screen.pair.left.onActiveChange(true); screen.pair.left.onChange({ x: 1, y: 1 });
  assert.equal(sent, 0);
  screen.unmount();
});

test('contradictory connection states cannot grant movement', () => {
  let sent = 0;
  const input = {
    ready: true, touchReady: true, onTouchBegin() { sent++; },
    onDrive() { sent++; }, onTurn() { sent++; }, onInterrupt() { }
  };
  for (const state of [{ connected: false, controlLink: 'connected' }, { connected: true, controlLink: 'disconnected' }]) {
    const screen = mount({ dev: false, connected: state.connected, runtimeState: { controlLink: state.controlLink }, productionInput: input });
    assert.equal(screen.pair.disabled, true);
    screen.pair.left.onActiveChange(true); screen.pair.left.onChange({ x: 1, y: 1 });
    assert.equal(sent, 0);
    screen.unmount();
  }
});

test('settings menu cancels touch, blocks old input and keeps the stop action available', async () => {
  let sent = 0, interrupted = 0, stops = 0, sits = 0;
  const screen = mount({
    dev: false, dimensions: { width: 844, height: 390, fontScale: 1 }, ...capableProps(),
    productionInput: { ready: true, onDrive() { sent++; }, onTurn() { }, onInterrupt() { interrupted++; } },
    runtimeState: { controlLink: 'connected', controlAuthority: 'held', posture: 'standing' },
    operationReadiness: { stop: { ready: true }, sit: { ready: true } },
    operationCallbacks: { stop: async () => { stops++; }, sit: async () => { sits++; } },
  });
  const oldInput = screen.pair.left.onSample;
  oldInput({ x: .2, y: 0 }); assert.equal(sent, 1);
  screen.find('control-open-more').props.onPress();
  oldInput({ x: 1, y: 0 }); assert.equal(sent, 1);
  screen.render();
  assert.ok(screen.find('control-settings-menu')); assert.equal(screen.pair.disabled, true);
  assert.ok(screen.find('control-immersive-surface').props.children.includes(screen.find('control-settings-menu')));
  assert.ok(interrupted > 0); assert.equal(screen.find('control-action-sit'), undefined);
  assert.equal(screen.find('control-action-stop').props.disabled, false);
  screen.find('control-action-stop').props.onPress(); await screen.settle();
  assert.equal(stops, 1); assert.equal(sits, 0); assert.equal(screen.find('control-settings-menu'), undefined);
  screen.unmount();
});

test('layout editor keeps the shared stop action operational', async () => {
  let stops = 0;
  const screen = mount({
    dev: false, dimensions: { width: 844, height: 390, fontScale: 1 },
    runtimeState: { controlLink: 'connected' }, operationReadiness: { stop: { ready: true } },
    operationCallbacks: { stop: async () => { stops++; } }
  });
  openSettings(screen, 'control-open-joystick-layout'); screen.render();
  assert.equal(screen.find('control-action-stop').props.disabled, false);
  screen.find('control-action-stop').props.onPress(); await screen.settle();
  assert.equal(stops, 1);
  assert.ok(screen.joystickSettings);
  screen.unmount();
});

test('stop cancels a mode picker or its confirmation without dispatching the old choice', async () => {
  for (const confirm of [false, true]) {
    let stops = 0, switches = 0;
    const screen = mount({
      dev: false, dimensions: { width: 1280, height: 720, fontScale: 1 }, connected: true,
      runtimeState: {
        controlLink: 'connected', policyCatalogStatus: 'synced',
        currentPolicy: { id: 'flat', label: '平地' }, policyOptions: [{ id: 'flat', label: '平地' }, { id: 'stairs', label: '楼梯' }]
      },
      operationReadiness: { stop: { ready: true }, switchPolicy: { ready: true } },
      operationCallbacks: { stop: async () => { stops++; }, switchPolicy: async () => { switches++; } }
    });
    openSettings(screen, 'control-open-policy'); screen.render();
    const oldChoice = screen.find('control-mode-stairs').props.onPress;
    let oldConfirm;
    if (confirm) { oldChoice(); screen.render(); oldConfirm = screen.find('control-immersive-confirm').props.onPress; }
    assert.equal(screen.find('control-action-stop').props.disabled, false);
    screen.find('control-action-stop').props.onPress(); await screen.settle();
    assert.equal(stops, 1); assert.equal(switches, 0);
    assert.equal(screen.find('control-mode-menu'), undefined);
    assert.equal(screen.find('control-immersive-confirm'), undefined);
    oldChoice(); oldConfirm?.(); await screen.settle();
    assert.equal(switches, 0);
    assert.equal(screen.find('control-immersive-confirm'), undefined);
    screen.unmount();
  }
});

test('physical stop remains available immediately while opening settings', () => {
  const hardware = physicalFixture(); let sent = 0, interrupted = 0;
  const screen = mount({
    dev: false, dimensions: { width: 844, height: 390, fontScale: 1 }, ...capableProps(),
    g20Controller: hardware.controller, inputSource: 'physical',
    productionInput: { ready: true, onDrive() { }, onTurn() { }, onSticks() { sent++; }, onInterrupt() { interrupted++; } },
  });
  hardware.sample(); hardware.sample({ moving: true }); assert.equal(sent, 1);
  screen.find('control-open-more').props.onPress();
  const afterOpen = interrupted;
  hardware.sample({ moving: true, pressed: ['stop'] });
  assert.ok(interrupted > afterOpen); assert.equal(sent, 1);
  screen.render(); assert.equal(screen.find('control-settings-menu'), undefined);
  screen.unmount();
});

test('physical stop remains available while opening posture menu', () => {
  const hardware = physicalFixture(); let sent = 0, interrupted = 0;
  const screen = mount({
    dev: false, dimensions: { width: 844, height: 390, fontScale: 1 }, ...capableProps(),
    g20Controller: hardware.controller, inputSource: 'physical',
    productionInput: { ready: true, onDrive() { }, onTurn() { }, onSticks() { sent++; }, onInterrupt() { interrupted++; } },
  });
  hardware.sample(); hardware.sample({ moving: true }); assert.equal(sent, 1);
  openSettings(screen, 'control-open-gestures');
  const afterOpen = interrupted;
  hardware.sample({ moving: true, pressed: ['stop'] });
  assert.ok(interrupted > afterOpen); assert.equal(sent, 1);
  screen.render(); assert.equal(screen.find('control-posture-menu'), undefined);
  screen.unmount();
});

test('settings links open real connection and diagnostics handlers', () => {
  let connections = 0, diagnostics = 0;
  const screen = mount({
    dev: false, dimensions: { width: 844, height: 390, fontScale: 1 },
    onOpenConnection: () => { connections++; }, onOpenJointStatus: () => { diagnostics++; }
  });
  screen.find('control-open-more').props.onPress(); screen.render();
  screen.find('control-settings-tab-连接与设备').props.onPress(); screen.render();
  screen.find('control-settings-connection').props.onPress(); screen.render();
  assert.equal(connections, 1);
  screen.find('control-open-more').props.onPress(); screen.render();
  screen.find('control-settings-tab-机器狗维护').props.onPress(); screen.render();
  screen.find('control-open-diagnostics').props.onPress();
  assert.equal(diagnostics, 1);
  screen.unmount();
});

test('reference settings hide unimplemented placeholders cleanly and overlay visibility grants no motion', () => {
  let sent = 0;
  const screen = mount({
    dev: false, dimensions: { width: 753, height: 447, fontScale: 1 },
    productionInput: { ready: false, onDrive() { sent++; }, onTurn() { }, onInterrupt() { } }
  });
  assert.equal(screen.find('control-action-prone'), undefined);
  assert.equal(screen.find('control-action-recovery'), undefined);
  screen.find('control-open-more').props.onPress(); screen.render();
  assert.equal(screen.find('control-setting-mirror'), undefined);
  screen.find('control-settings-tab-图传与音频').props.onPress(); screen.render();
  assert.equal(screen.find('control-setting-recording'), undefined);
  assert.equal(screen.find('control-setting-volume'), undefined);
  screen.find('control-setting-overlay').props.onPress(); screen.render();
  screen.find('control-settings-tab-机器狗维护').props.onPress(); screen.render();
  assert.equal(screen.find('control-setting-stop-confirm'), undefined);
  screen.find('control-close-settings').props.onPress(); screen.render();
  assert.equal(screen.find('control-telemetry-speed'), undefined);
  assert.equal(screen.find('control-telemetry-battery'), undefined);
  assert.ok(screen.find('control-action-stop'));
  assert.equal(sent, 0);
  screen.unmount();
});

test('all five FSD settings pages show distinct content without granting control or sending motion', () => {
  let sent = 0, acquired = 0, released = 0;
  const screen = mount({
    dev: false, dimensions: { width: 753, height: 447, fontScale: 1.25 },
    inputSource: 'physical',
    productionInput: { ready: false, onDrive() { sent++; }, onTurn() { sent++; }, onInterrupt() { } },
    controlSession: {
      label: '无人控制', canAcquire: true, leaseActive: false, busy: false,
      onAcquire() { acquired++; }, onRelease() { released++; }
    }
  });
  screen.find('control-open-more').props.onPress(); screen.render();
  const pages = [
    ['操控', '摇杆设置'], ['图传与音频', '待机场景'],
    ['连接与设备', '附近机器狗'], ['机器狗维护', '机器人状态'], ['关于与隐私', '应用与版本'],
  ];
  for (const [page, heading] of pages) {
    screen.find(`control-settings-tab-${page}`).props.onPress(); screen.render();
    assert.ok(screen.find(`control-settings-page-${page}`));
    assert.ok(screen.copy.includes(heading));
    for (const [other] of pages) if (other !== page) assert.equal(screen.find(`control-settings-page-${other}`), undefined);
    assert.ok(screen.find('control-action-stop'));
    assert.ok(screen.find('control-close-settings'));
    assert.equal(screen.find(`control-settings-tab-${page}`).props.accessibilityState.selected, true);
    assert.equal(Boolean(screen.find('control-settings-hotspot-radar')), page === '连接与设备');
    assert.equal(screen.find('control-lease'), undefined);
    assert.equal(screen.pair.disabled, true);
  }
  assert.equal(sent, 0); assert.equal(acquired, 0); assert.equal(released, 0);
  screen.unmount();
});

test('settings keep robot authority separate from input source and retire disconnected observations', () => {
  const runtimeState = {
    controlLink: 'connected', controlOwner: 'robot-remote', posture: 'standing', motorState: 'enabled',
    currentPolicy: { id: 'stairs', label: '楼梯' }
  };
  const screen = mount({
    dev: false, dimensions: { width: 1280, height: 720, fontScale: 1 },
    connected: true, inputSource: 'physical', runtimeState
  });
  screen.find('control-open-more').props.onPress(); screen.render();
  assert.match(screen.copy, /G20 实体摇杆/);
  screen.find('control-settings-tab-连接与设备').props.onPress(); screen.render();
  assert.doesNotMatch(screen.copy, /控制权与终端/);
  screen.find('control-settings-tab-机器狗维护').props.onPress(); screen.render();
  assert.match(screen.copy, /已使能/); assert.match(screen.copy, /楼梯/);
  screen.render({ connected: false, runtimeState: { ...runtimeState, controlLink: 'disconnected' } });
  const panel = screen.find('control-settings-page-机器狗维护');
  const panelText = JSON.stringify(panel);
  assert.doesNotMatch(panelText, /已使能|楼梯|本设备控制/);
  assert.match(panelText, /未读取/);
  screen.unmount();
});

test('physical input needs neutral after motion permission and sends a coherent pair; stale input interrupts', () => {
  const hardware = physicalFixture(); const sent = []; let stopped = 0;
  const productionInput = {
    ready: false, onDrive() { throw Error('physical must use combined snapshot'); }, onTurn() { },
    onSticks(drive, turn, sampledAt) { sent.push([drive, turn, sampledAt]); }, onInterrupt() { stopped++; }
  };
  const screen = mount({ dev: false, ...capableProps(), g20Controller: hardware.controller, inputSource: 'physical', productionInput });
  hardware.sample(); hardware.sample({ moving: true }); assert.equal(sent.length, 0);
  screen.render({ productionInput: { ...productionInput, ready: true } });
  hardware.sample({ moving: true }); assert.equal(sent.length, 0, 'held input must not cross a permission grant');
  hardware.sample(); hardware.sample({ moving: true });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0].x, .5); assert.equal(sent[0][1].x, -.2);
  assert.equal(sent[0][2], 1000, 'the physical capture timestamp reaches the control callback unchanged');
  hardware.setFresh(false); const before = stopped; hardware.sample({ moving: true });
  assert.equal(sent.length, 1); assert.ok(stopped > before);
  screen.unmount();
});
test('unverified observation cannot use stale calibration to send physical input', () => {
  const hardware = physicalFixture(), sent = [];
  hardware.controller.state.sample.configurationReady = false;
  const screen = mount({
    dev: false, ...capableProps(), g20Controller: hardware.controller,
    inputSource: 'physical', productionInput: {
      ready: true, onDrive() { }, onTurn() { },
      onSticks(...values) { sent.push(values); }, onInterrupt() { }
    }
  });
  hardware.sample(); hardware.sample({ moving: true });
  assert.deepEqual(sent, []); screen.unmount();
});

test('physical source and motion grants reject neutral frames whose requests predate the Android fence', () => {
  for (const boundary of ['source', 'motion']) {
    const hardware = physicalFixture(); let sent = 0;
    const productionInput = { ready: boundary === 'source', onDrive() { }, onTurn() { }, onSticks() { sent++; }, onInterrupt() { } };
    const screen = mount({
      dev: false, ...capableProps(), g20Controller: hardware.controller,
      inputSource: boundary === 'motion' ? 'physical' : undefined, productionInput
    });
    hardware.setFence(1050);
    if (boundary === 'source') { screen.find('control-input-source-physical').props.onPress(); screen.render(); }
    else screen.render({ productionInput: { ...productionInput, ready: true } });
    // Request began before the grant, but its callback arrives afterwards and is still native-fresh.
    hardware.sample({ requestedAt: 1000 }); hardware.sample({ moving: true, requestedAt: 1100 });
    assert.equal(sent, 0, boundary);
    hardware.sample({ requestedAt: 1050 }); hardware.sample({ moving: true, requestedAt: 1101 });
    assert.equal(sent, 0, `${boundary}: same-ms neutral is ambiguous`);
    hardware.sample({ requestedAt: 1102 }); hardware.sample({ moving: true, requestedAt: 1103 });
    assert.equal(sent, 1, boundary);
    screen.unmount();
  }
});

test('missing native fence cannot arm movement and does not swallow a fresh physical stop', () => {
  const hardware = physicalFixture(); hardware.controller.captureFence = () => null;
  let sent = 0, stopped = 0;
  const screen = mount({
    dev: false, ...capableProps(), g20Controller: hardware.controller, inputSource: 'physical',
    productionInput: { ready: true, onDrive() { }, onTurn() { }, onSticks() { sent++; }, onInterrupt() { stopped++; } }
  });
  hardware.sample(); hardware.sample({ moving: true }); assert.equal(sent, 0);
  const before = stopped; hardware.sample({ moving: true, pressed: ['stop'] });
  assert.ok(stopped > before); assert.equal(sent, 0); screen.unmount();
});

test('input settings interrupts control and never routes physical frames or keys', () => {
  const hardware = physicalFixture(); let sent = 0, stopped = 0;
  const screen = mount({
    dev: false, ...capableProps(), g20Controller: hardware.controller, inputSource: 'physical',
    productionInput: { ready: true, onDrive() { }, onTurn() { }, onSticks() { sent++; }, onInterrupt() { stopped++; } }
  });
  hardware.sample(); hardware.sample({ moving: true }); assert.equal(sent, 1);
  openSettings(screen, 'control-open-input'); screen.render();
  assert.ok(screen.inputPanel); const before = sent; const interrupts = stopped;
  hardware.sample(); hardware.sample({ moving: true, pressed: ['stand'] });
  assert.equal(sent, before); assert.ok(stopped > 0);
  screen.inputPanel.onClose(); screen.render();
  hardware.sample({ moving: true }); assert.equal(sent, before);
  assert.ok(stopped > interrupts);
  screen.unmount();
});

test('physical source is exclusive and loss of calibration cannot retain drive authority', () => {
  const hardware = physicalFixture(); let sent = 0;
  const screen = mount({
    dev: false, ...capableProps(), g20Controller: hardware.controller,
    productionInput: { ready: true, onDrive() { }, onTurn() { }, onSticks() { sent++; }, onInterrupt() { } }
  });
  hardware.sample(); hardware.sample({ moving: true }); assert.equal(sent, 0, 'touch source ignores hardware');
  screen.find('control-input-source-physical').props.onPress(); screen.render();
  assert.equal(screen.pair.disabled, true);
  hardware.sample(); hardware.sample({ moving: true }); assert.equal(sent, 1);
  hardware.controller.state = { ...hardware.controller.state, calibrated: false };
  screen.render(); hardware.sample({ moving: true });
  assert.equal(sent, 1); assert.equal(screen.find('control-input-source-physical').props.disabled, true);
  screen.unmount();
});

test('retired touch callbacks cannot cross source switches or a touch-physical-touch ABA', () => {
  const hardware = physicalFixture(); const sent = [];
  const screen = mount({
    dev: false, ...capableProps(), g20Controller: hardware.controller,
    productionInput: { ready: true, onDrive(value) { sent.push(['drive', value]); }, onTurn(value) { sent.push(['turn', value]); }, onInterrupt() { } }
  });
  const oldDrive = screen.pair.left.onSample, oldTurn = screen.pair.right.onSample;
  screen.find('control-input-source-physical').props.onPress();
  oldDrive({ x: .3, y: -.4 }); oldTurn({ x: .2, y: 0 });
  assert.equal(sent.length, 0, 'source switch must retire callbacks before React renders');
  screen.render(); oldDrive({ x: .3, y: -.4 }); oldTurn({ x: .2, y: 0 });
  assert.equal(sent.length, 0);
  screen.find('control-input-source-touch').props.onPress(); screen.render();
  oldDrive({ x: .3, y: -.4 }); oldTurn({ x: .2, y: 0 });
  assert.equal(sent.length, 0, 'returning to touch must not resurrect the previous touch context');
  screen.pair.left.onSample({ x: .3, y: -.4 }); screen.pair.right.onSample({ x: .2, y: 0 });
  assert.equal(sent.length, 2, 'the newly rendered context can receive fresh touch samples');
  screen.unmount();
});

test('both settings surfaces permanently retire saved touch callbacks even after closing', () => {
  for (const kind of ['input', 'layout']) {
    const hardware = physicalFixture(); let sent = 0;
    const screen = mount({
      dev: false, ...capableProps(), g20Controller: hardware.controller,
      productionInput: { ready: true, onDrive() { sent++; }, onTurn() { sent++; }, onInterrupt() { } }
    });
    const oldDrive = screen.pair.left.onSample, oldTurn = screen.pair.right.onSample;
    openSettings(screen, kind === 'input' ? 'control-open-input' : 'control-open-joystick-layout');
    oldDrive({ x: 1, y: 0 }); oldTurn({ x: 1, y: 0 });
    assert.equal(sent, 0, `${kind} settings must synchronously reject previous input`);
    screen.render();
    (kind === 'input' ? screen.inputPanel : screen.joystickSettings).onClose(); screen.render();
    oldDrive({ x: 1, y: 0 }); oldTurn({ x: 1, y: 0 });
    assert.equal(sent, 0, `${kind} closing must not revalidate old callbacks`);
    screen.pair.left.onSample({ x: .2, y: 0 }); assert.equal(sent, 1);
    screen.unmount();
  }
});

test('touch callbacks cannot survive permission revoke and regrant with identical callback identities', () => {
  let sent = 0;
  const productionInput = { ready: true, onDrive() { sent++; }, onTurn() { sent++; }, onInterrupt() { } };
  const screen = mount({ dev: false, ...capableProps(), productionInput });
  const previous = screen.pair.left.onSample;
  screen.render({ productionInput: { ...productionInput, ready: false } }); previous({ x: 1, y: 0 });
  assert.equal(sent, 0);
  screen.render({ productionInput }); previous({ x: 1, y: 0 });
  assert.equal(sent, 0, 'a prior permission generation must never be revived');
  screen.pair.left.onSample({ x: .2, y: 0 }); assert.equal(sent, 1);
  screen.unmount();
});

test('ordinary rerenders retain live touch ownership, while a replacement executor retires it', () => {
  const sent = [];
  const productionInput = { ready: true, onDrive() { sent.push('original'); }, onTurn() { }, onInterrupt() { } };
  const screen = mount({ dev: false, ...capableProps(), productionInput });
  const previous = screen.pair.left.onSample;
  screen.render({ productionInput: { ...productionInput } }); previous({ x: .2, y: 0 });
  assert.deepEqual(sent, ['original'], 'equivalent render props must not cancel a live gesture');
  screen.render({ productionInput: { ...productionInput, onDrive() { sent.push('replacement'); } } });
  previous({ x: .2, y: 0 }); assert.deepEqual(sent, ['original']);
  screen.pair.left.onSample({ x: .2, y: 0 }); assert.deepEqual(sent, ['original', 'replacement']);
  screen.unmount();
});

test('touch callbacks from before lifecycle, geometry, or cancellation boundaries remain retired', () => {
  for (const boundary of ['background', 'resize', 'rotation', 'cancel']) {
    let sent = 0;
    const screen = mount({
      dev: false, ...capableProps(),
      productionInput: { ready: true, onDrive() { sent++; }, onTurn() { sent++; }, onInterrupt() { } }
    });
    const previous = screen.pair.left.onSample;
    if (boundary === 'background') { screen.background(); screen.background('active'); }
    if (boundary === 'resize') screen.layout(391, 844);
    if (boundary === 'rotation') screen.rotate();
    if (boundary === 'cancel') { screen.pair.onCancel(); screen.render(); }
    previous({ x: 1, y: 0 });
    assert.equal(sent, 0, `${boundary} must retire old callback ownership`);
    screen.pair.left.onSample({ x: .2, y: 0 }); assert.equal(sent, 1);
    screen.unmount(); previous({ x: 1, y: 0 }); assert.equal(sent, 1);
  }
});

test('physical stop cancels a pending confirmation while another key remains held', () => {
  const hardware = physicalFixture(); let interrupted = 0, enabled = 0;
  const screen = mount({
    dev: false, ...capableProps(), g20Controller: hardware.controller, inputSource: 'physical',
    productionInput: { ready: true, onDrive() { }, onTurn() { }, onSticks() { }, onInterrupt() { interrupted++; } },
    operationReadiness: { enableMotor: { ready: true } }, operationCallbacks: { enableMotor() { enabled++; } }
  });
  hardware.sample(); hardware.sample({ pressed: ['enableMotor'] }); screen.render();
  assert.ok(screen.find('control-confirmation')); assert.equal(enabled, 0);
  const before = interrupted;
  hardware.sample({ pressed: ['enableMotor', 'stop'] }); screen.render();
  assert.ok(interrupted > before); assert.equal(enabled, 0);
  assert.equal(screen.find('control-confirmation'), undefined);
  const after = interrupted;
  hardware.sample({ pressed: ['enableMotor', 'stop'] }); screen.render();
  assert.equal(interrupted, after, 'held stop must not repeatedly dispatch');
  screen.unmount();
});

test('direct IP status is labelled as one read and cannot be mistaken for cloud-online control', () => {
  let opened = 0;
  const screen = mount({
    dev: false, robotName: 'IP 直连设备', robotType: '只读状态 · 设备归属未核验',
    directConnection: { endpointLabel: 'robot.example.test:13145', fresh: true, summary: '状态已读取 · 设备归属未核验' },
    runtimeState: { controlLink: 'unknown', controlAuthority: 'not-held', posture: 'standing', motorState: 'enabled' },
    onOpenConnection: () => opened++
  });
  assert.ok(screen.find('control-direct-connection'));
  assert.match(screen.copy, /状态已读取/); assert.match(screen.copy, /当前站立/); assert.match(screen.copy, /电机已使能/);
  assert.doesNotMatch(screen.copy, /设备在线|已取得控制权/);
  assert.equal(screen.pair.disabled, false);
  assert.equal(screen.pair.left.onSample, undefined);
  screen.find('control-open-connection').props.onPress(); assert.equal(opened, 1);
  screen.render({
    directConnection: { endpointLabel: 'robot.example.test:13145', fresh: false, summary: '状态已过期 · 请重新检查' },
    runtimeState: { controlLink: 'unknown', controlAuthority: 'not-held', posture: 'unknown', motorState: 'unknown' }
  });
  assert.match(screen.copy, /未连接/); assert.match(screen.copy, /状态已过期/); assert.doesNotMatch(screen.copy, /当前站立|电机已使能/);
});

test('production control center exposes truthful status and offline preview sticks', () => {
  const screen = mount({ dev: false });
  for (const copy of ['THUNDER 01', '室外四足机器人', '未连接', '电量未知', '本地试用', '地图未接入']) {
    assert.ok(screen.copy.includes(copy), copy);
  }
  assert.equal(screen.pair.disabled, false);
  assert.equal(screen.pair.left.onSample, undefined);
  assert.equal(screen.pair.showLabels, true);
  assert.equal(screen.pair.showVisuals, true);
  assert.equal(screen.pair.left.testID, 'control-drive-stick');
  assert.equal(screen.pair.right.testID, 'control-turn-stick');
  assert.ok(screen.find('control-back'));
  for (const entry of ['map', 'tasks', 'routes', 'connection']) assert.ok(screen.find(`control-open-${entry}`));
  assert.equal(screen.find('control-recall').props.disabled, true);
  assert.ok(screen.find('control-terrain-mode'));
  for (const mode of ['flat', 'stairs', 'platform', 'spin', 'jump', 'runjump']) assert.equal(screen.find(`control-terrain-mode-${mode}`).props.disabled, true);
  assert.equal(typeof screen.find('control-terrain-mode-recovery').props.onPress, 'function');
  assert.equal(screen.find('control-preview-toggle'), undefined);
  assert.equal(screen.find('control-stop-disabled'), undefined);
  assert.equal(screen.find('control-developer-toggle'), undefined);
  screen.unmount();
});

test('complete action surface keeps stop visible, supports collapse, and reports per-action states', () => {
  const screen = mount({
    dev: false,
    runtimeState: {
      controlLink: 'disconnected', controlAuthority: 'not-held', posture: 'unknown', motorState: 'unknown',
      deviceIdentity: 'bound-unverified', faultStatus: 'unknown',
      speed: { linearMps: null, lateralMps: null, yawRps: null, source: 'unknown' },
      policyCatalogStatus: 'unknown', policyOptions: [],
    },
    operationStates: {
      stop: { status: 'timeout', detail: '失联清零尚未验收' },
      stand: { status: 'executing', detail: '等待设备终态' },
    },
  });
  assert.ok(screen.find('control-action-stop'));
  assert.match(screen.find('control-action-status-stop').props.children.join(''), /超时/);
  assert.match(screen.find('control-action-status-stand').props.children.join(''), /执行中/);
  assert.ok(screen.find('control-action-collapse'));
  screen.find('control-action-collapse').props.onPress();
  screen.render();
  assert.equal(screen.find('control-action-collapse').props.accessibilityLabel, '展开动作区');
  assert.doesNotMatch(screen.copy, /动作区已折叠/);
  screen.find('control-action-collapse').props.onPress(); screen.render();
  assert.ok(screen.find('control-action-stop'));
  screen.unmount();
});

test('portrait hides repeated readiness details but keeps them available on demand', () => {
  const screen = mount({ dev: false });
  assert.equal(screen.find('control-status-grid'), undefined);
  assert.equal(screen.find('control-action-status-stand'), undefined);
  assert.equal(screen.find('control-action-stand').props.disabled, true);
  assert.ok(screen.find('control-action-stand').props.accessibilityHint);
  screen.find('control-status-details').props.onPress(); screen.render();
  assert.ok(screen.find('control-status-grid'));
  screen.find('control-action-reasons').props.onPress(); screen.render();
  assert.ok(screen.find('control-action-status-stand'));
  screen.unmount();
});

test('ordinary G20 landscape keeps the status in one row and room for both discs', () => {
  for (const dimensions of [{ width: 753, height: 447, fontScale: 1 }, { width: 844, height: 390, fontScale: 1 }]) {
    const screen = mount({ dev: false, dimensions });
    assert.equal(screen.find('control-compact-telemetry'), undefined);
    for (const side of ['left', 'right']) assert.ok(screen.pair.layout[side].size >= 110 && screen.pair.layout[side].size <= 140);
    screen.unmount();
  }
});

test('landscape keeps the four real action controls on the glass video surface', () => {
  const screen = mount({ dev: false, dimensions: { width: 844, height: 390, fontScale: 1 } });
  assert.ok(screen.find('control-back'));
  assert.ok(screen.find('control-immersive-surface'));
  assert.ok(screen.find('control-action-dock'));
  assert.ok(screen.find('control-action-stand'));
  assert.ok(screen.find('control-action-sit'));
  assert.ok(screen.find('control-action-stop'));
  assert.equal(screen.find('control-action-status-stand'), undefined);
  assert.equal(screen.find('control-secondary-navigation'), undefined);
  assert.equal(screen.find('control-speed-zone'), undefined);
  assert.equal(screen.find('control-input-source'), undefined);
  assert.equal(screen.find('control-map-content'), undefined);
  assert.equal(screen.find('control-brainstem-details'), undefined);
  assert.equal(screen.find('control-secondary-actions-toggle'), undefined);
  assert.ok(screen.find('control-telemetry'));
  assert.equal(screen.find('control-telemetry-speed'), undefined);
  assert.ok(screen.find('control-telemetry-signal'));
  assert.ok(screen.find('control-telemetry-battery'));
  assert.ok(screen.pair);
  assert.equal(screen.pair.variant, 'glass');
  assert.equal(screen.pair.showLabels, false);
  assert.equal(screen.pair.showVisuals, true);
  assert.equal(screen.pair.disabled, false);
  assert.equal(screen.pair.left.onSample, undefined);
  assert.match(screen.copy, /THUNDER-01/);
  assert.match(screen.find('control-telemetry-battery').props.accessibilityLabel, /电量/);
  assert.doesNotMatch(screen.copy, /手动控制|输入来源|任务|路线|Brainstem|更多/);
  screen.unmount();
});

test('G20 landscape hides joystick visuals while retaining the touch pair', () => {
  const hardware = physicalFixture();
  const screen = mount({ dev: false, dimensions: { width: 844, height: 390, fontScale: 1 }, g20Controller: hardware.controller });
  assert.equal(screen.pair.showVisuals, false);
  assert.equal(screen.pair.floating, true);
  assert.equal(screen.pair.disabled, false);
  screen.unmount();
});

test('landscape canvas remains measured and bounded across system bars and input-panel return', async () => {
  const hardware = physicalFixture();
  const screen = mount({
    dev: false, dimensions: { width: 753, height: 400, fontScale: 1 },
    g20Controller: hardware.controller, navigationInset: async () => 48
  });
  const canvasHeight = () => Object.assign({}, ...screen.find('control-immersive-surface').props.style).height;
  await screen.settle();
  assert.equal(screen.scroll, undefined, 'the control surface cannot grow inside a percentage-height ScrollView');
  assert.equal(screen.navigationCalls.at(-1), true);
  assert.equal(canvasHeight(), 400, 'SafeAreaView has already excluded any visible system bar');
  screen.layout(753, 448);
  assert.equal(canvasHeight(), 448, 'use reclaimed space when the measured safe viewport expands');
  openSettings(screen, 'control-open-input'); screen.render(); await screen.settle();
  assert.ok(screen.inputPanel);
  assert.equal(screen.navigationCalls.at(-1), false);
  screen.inputPanel.onClose(); screen.render(); await screen.settle();
  assert.equal(screen.navigationCalls.at(-1), true);
  screen.layout(753, 400);
  assert.equal(canvasHeight(), 400);
  assert.equal(screen.pair.disabled, false);
  assert.equal(screen.pair.left.onSample, undefined, 'window changes must not acquire input authority');
  screen.background(); await screen.settle();
  assert.equal(screen.navigationCalls.at(-1), false);
  screen.background('active'); await screen.settle();
  assert.equal(screen.navigationCalls.at(-1), true);
  screen.unmount();
  assert.equal(screen.navigationCalls.at(-1), false);
});

test('large text keeps its scrollable layout and a retired navigation reply cannot resize the screen', async () => {
  const large = mount({ dev: false, dimensions: { width: 753, height: 400, fontScale: 1.6 } });
  await large.settle();
  assert.ok(large.scroll);
  assert.equal(large.find('control-immersive-surface'), undefined);
  assert.equal(large.navigationCalls.at(-1), false);
  large.unmount();

  let resolveHidden;
  const screen = mount({
    dev: false, dimensions: { width: 753, height: 400, fontScale: 1 },
    navigationInset: hidden => hidden ? new Promise(resolve => { resolveHidden = resolve; }) : 0
  });
  screen.unmount();
  resolveHidden(48);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(screen.lateUpdates, 0);
  assert.equal(screen.navigationCalls.at(-1), false);
});

test('landscape diagnostics retires held touch before navigation', () => {
  const order = []; let sent = 0;
  const screen = mount({
    dev: false, dimensions: { width: 800, height: 480, fontScale: 1 }, ...capableProps(), connected: true,
    productionInput: { ready: true, onDrive() { sent++; }, onTurn() { }, onInterrupt() { order.push('interrupt'); } },
    onOpenJointStatus() { order.push('diagnostics'); }
  });
  const oldInput = screen.pair.left.onSample;
  oldInput({ x: .2, y: .2 });
  const before = sent;
  openSettings(screen, 'control-open-diagnostics');
  assert.deepEqual(order.slice(-2), ['interrupt', 'diagnostics']);
  oldInput({ x: .3, y: .3 });
  assert.equal(sent, before);
  screen.unmount();
});

test('posture menu retires old touch and keeps recovery unavailable', () => {
  let sent = 0, interrupted = 0;
  const screen = mount({
    dev: false, dimensions: { width: 800, height: 480, fontScale: 1 }, ...capableProps(), connected: true,
    productionInput: { ready: true, onDrive() { sent++; }, onTurn() { }, onInterrupt() { interrupted++; } }
  });
  const oldInput = screen.pair.left.onSample;
  oldInput({ x: .2, y: .2 });
  const sentBefore = sent, interruptedBefore = interrupted;
  openSettings(screen, 'control-open-gestures'); screen.render();
  assert.ok(screen.find('control-posture-menu'));
  assert.equal(screen.find('control-posture-recovery'), undefined);
  assert.equal(screen.find('control-action-stand').props.disabled, true);
  assert.ok(screen.find('control-action-stop'));
  assert.ok(interrupted > interruptedBefore);
  oldInput({ x: .4, y: .4 }); assert.equal(sent, sentBefore);
  screen.find('control-posture-dismiss').props.onPress(); screen.render();
  assert.equal(screen.find('control-posture-menu'), undefined);
  assert.ok(screen.find('control-open-more'));
  oldInput({ x: .4, y: .4 }); assert.equal(sent, sentBefore);
  screen.unmount();
});

test('posture menu sends the chosen operation once and waits for observed state', async () => {
  let stands = 0;
  const screen = mount({
    dev: false, dimensions: { width: 800, height: 480, fontScale: 1 }, ...capableProps(),
    runtimeState: { controlLink: 'connected', posture: 'sitting' },
    operationReadiness: { stand: { ready: true }, sit: { ready: true } },
    operationCallbacks: { stand: async () => { stands++; }, sit: async () => { } }
  });
  openSettings(screen, 'control-open-gestures'); screen.render();
  assert.equal(screen.find('control-posture-sit').props.accessibilityState.selected, true);
  assert.equal(screen.find('control-posture-sit').props.disabled, true);
  const stand = screen.find('control-posture-stand');
  assert.equal(stand.props.disabled, false);
  stand.props.onPress(); stand.props.onPress(); await screen.settle();
  assert.equal(stands, 1);
  openSettings(screen, 'control-open-gestures'); screen.render();
  assert.equal(screen.find('control-posture-stand').props.accessibilityState.selected, false);
  screen.render({ runtimeState: { controlLink: 'connected', posture: 'standing' } });
  assert.equal(screen.find('control-posture-stand').props.accessibilityState.selected, true);
  screen.render({ runtimeState: { controlLink: 'disconnected', posture: 'standing' } });
  assert.equal(screen.find('control-posture-stand').props.accessibilityState.selected, false);
  screen.unmount();
});

test('stop stays available while posture menu is open', async () => {
  let stops = 0;
  const screen = mount({
    dev: false, dimensions: { width: 800, height: 480, fontScale: 1 }, ...capableProps(),
    runtimeState: { controlLink: 'connected', posture: 'standing' },
    operationReadiness: { stop: { ready: true } }, operationCallbacks: { stop: async () => { stops++; } }
  });
  openSettings(screen, 'control-open-gestures'); screen.render();
  assert.equal(screen.find('control-action-stop').props.disabled, false);
  screen.find('control-action-stop').props.onPress(); await screen.settle();
  assert.equal(stops, 1);
  assert.equal(screen.find('control-posture-menu'), undefined);
  screen.unmount();
});

test('landscape exposes actual robot policy IDs without guessing terrain names or dispatching on open', () => {
  let called = 0;
  const screen = mount({
    dev: false, dimensions: { width: 800, height: 480, fontScale: 1 }, ...capableProps(), connected: false,
    runtimeState: {
      controlLink: 'connected', motorState: 'disabled', posture: 'sitting', policyCatalogStatus: 'synced',
      currentPolicy: { id: 'w5_current', label: 'W5' }, policyOptions: [{ id: 'w5_current', label: 'W5' }, { id: 'robot_candidate', label: '候选策略' }]
    },
    operationReadiness: { switchPolicy: { ready: true } },
    operationCallbacks: { switchPolicy() { called++; } }
  });
  openSettings(screen, 'control-open-policy'); screen.render();
  assert.equal(screen.find('control-mode-w5_current').props.accessibilityState.selected, true);
  assert.equal(screen.find('control-mode-w5_current').props.disabled, true);
  assert.equal(screen.find('control-mode-robot_candidate').props.disabled, false);
  assert.equal(screen.find('control-mode-flat'), undefined);
  assert.equal(called, 0);
  screen.find('control-mode-robot_candidate').props.onPress(); screen.render();
  assert.match(screen.copy, /确认.*候选策略/);
  assert.equal(called, 0);
  screen.unmount();
});

test('real control session feeds slot buttons and dispatches the advertised ID in portrait and landscape', async () => {
  for (const landscape of [false, true]) {
    const calls = [];
    const status = {
      fsmKind: 'standing', transition: 'none', motorOutputEnabled: true,
      owner: 'none', criticalMotorFault: false, grpcLeaseActive: false, readyForWalk: false
    };
    let profile = {
      current: 'w5_89999', currentDescription: 'flat: W5',
      available: ['w5_89999', 'cts_v39_61128'], descriptions: ['flat: W5', 'stairs: CTS']
    };
    const reply = () => ({ status, profile, leaseActive: false, principalVerified: false });
    const session = new BrainstemControlSession({
      async open() { return { ...reply(), sessionId: 'screen-fixture', transport: 'grpc-mtls', mutualTlsVerified: true }; },
      async action(_sessionId, action, id) {
        assert.equal(action, 'switch-profile'); calls.push(id);
        profile = { ...profile, current: id, currentDescription: profile.descriptions[profile.available.indexOf(id)] };
        return reply();
      },
      async interrupt() { return reply(); }, async close() { },
    }, () => true, () => 1000);
    assert.equal(await session.connect({ host: 'robot.example', port: 13145, clientIdentityAlias: 'fixture' }, 'screen-fixture'), true);
    const screen = mount({
      dev: false, dimensions: { width: landscape ? 800 : 430, height: landscape ? 480 : 900, fontScale: 1 },
      runtimeState: session.runtimeState,
      operationReadiness: session.operationReadiness,
      operationCallbacks: { switchPolicy: id => session.action('switch-profile', id) }
    });
    if (landscape) { openSettings(screen, 'control-open-policy'); screen.render(); }
    const prefix = landscape ? 'control-mode-' : 'control-terrain-mode-';
    assert.equal(screen.find(`${prefix}flat`).props.disabled, true);
    if (landscape) {
      assert.equal(screen.find('control-mode-platform').props.disabled, true);
    } else {
      assert.equal(screen.find('control-terrain-mode-platform'), undefined);
    }
    assert.equal(screen.find(`${prefix}stairs`).props.disabled, false);
    screen.find(`${prefix}stairs`).props.onPress(); screen.render();
    assert.equal(calls.length, 0);
    screen.find(landscape ? 'control-immersive-confirm' : 'control-confirm-action').props.onPress();
    await screen.settle();
    assert.deepEqual(calls, ['cts_v39_61128']);
    screen.unmount();
    session.dispose();
  }
});

test('landscape mode entry explains unavailable capability and never sends an action', () => {
  let called = 0;
  const screen = mount({
    dev: false, dimensions: { width: 800, height: 480, fontScale: 1 },
    operationReadiness: { switchPolicy: { ready: false, blockedReason: '先连接机器人' } },
    operationCallbacks: { switchPolicy() { called++; } }
  });
  openSettings(screen, 'control-open-policy'); screen.render();
  assert.doesNotMatch(screen.copy, /先连接机器人|待同步|未配置/);
  assert.equal(screen.find('control-mode-flat').props.accessibilityHint, '先连接机器人');
  assert.equal(called, 0);
  assert.equal(screen.pair.disabled, true);
  screen.unmount();
});

test('landscape mode entry opens real policy selection without executing a policy', () => {
  let called = 0;
  const screen = mount({
    dev: false, dimensions: { width: 800, height: 480, fontScale: 1 }, ...capableProps(), connected: false,
    runtimeState: { policyCatalogStatus: 'synced', policyOptions: [{ id: 'flat', label: '标准行走' }] },
    operationReadiness: { switchPolicy: { ready: true } }, operationCallbacks: { switchPolicy() { called++; } }
  });
  openSettings(screen, 'control-open-policy'); screen.render();
  assert.match(screen.copy, /平地/);
  assert.doesNotMatch(screen.copy, /待同步|未配置/);
  assert.equal(screen.find('control-mode-flat').props.disabled, false);
  assert.equal(screen.find('control-mode-stairs').props.disabled, true);
  assert.equal(screen.find('control-mode-platform').props.disabled, true);
  assert.equal(screen.find('control-mode-spin').props.disabled, true);
  assert.equal(screen.find('control-mode-jump').props.disabled, true);
  assert.equal(screen.find('control-mode-recovery'), undefined);
  assert.equal(called, 0);
  assert.equal(screen.pair.disabled, true);
  assert.ok(screen.find('control-mode-menu'));
  screen.find('control-mode-dismiss').props.onPress(); screen.render();
  assert.equal(screen.find('control-mode-menu'), undefined);
  openSettings(screen, 'control-open-policy'); screen.render();
  assert.ok(screen.find('control-mode-menu'));
  openSettings(screen, 'control-open-policy'); screen.render();
  assert.equal(screen.find('control-mode-menu'), undefined);
  assert.equal(called, 0);
  screen.unmount();
});

test('landscape removes the crossed joint shortcut without changing the controller gate', () => {
  let opened = 0;
  const screen = mount({ dev: false, dimensions: { width: 844, height: 390, fontScale: 1 }, onOpenJointStatus: () => { opened += 1; } });
  assert.equal(screen.find('control-open-joints'), undefined);
  assert.equal(opened, 0);
  assert.equal(screen.pair.disabled, false);
  assert.equal(screen.pair.left.onSample, undefined);
  screen.unmount();
});

test('speed and input-source surfaces stay truthful when no device telemetry or physical axis adapter exists', () => {
  const screen = mount({
    dev: false, runtimeState: {
      controlLink: 'unknown', controlAuthority: 'not-held', posture: 'unknown', motorState: 'unknown',
      deviceIdentity: 'unbound', faultStatus: 'unknown',
      speed: { linearMps: null, lateralMps: null, yawRps: null, source: 'unknown' },
      policyCatalogStatus: 'unknown', policyOptions: [],
    }
  });
  assert.ok(screen.find('control-speed-zone'));
  assert.match(screen.copy, /线速度 未知/);
  assert.ok(screen.find('control-input-source-touch'));
  assert.equal(screen.find('control-input-source-physical').props.disabled, true);
  assert.ok(screen.find('control-physical-input-reason') === undefined);
  screen.unmount();
});

test('return action retains a 48 point touch target alongside robot identity', () => {
  const screen = mount();
  const styles = screen.find('control-back').props.style({ pressed: false });
  const target = Object.assign({}, ...styles.filter(Boolean));
  assert.ok(target.width >= 48 && target.height >= 48);
  assert.ok(screen.copy.includes('THUNDER 01'));
  screen.unmount();
});

test('production hard gate defeats preview and every legacy capability prop', () => {
  const screen = mount({ dev: false, ...capableProps(), allowInteractionPreview: true });
  assert.equal(screen.pair.disabled, true);
  assert.ok(screen.copy.includes('已连接'));
  assert.ok(screen.copy.includes('88%'));
  assert.ok(screen.copy.includes('手动控制未开放'));
  assert.equal(screen.copy.includes('本地操作演示'), false);
  screen.pair.left.onChange({ x: 1, y: 1 });
  screen.pair.right.onChange({ x: 1, y: 0 });
  screen.render();
  assert.equal(screen.scroll.scrollEnabled, true, 'NOOP inputs cannot enter an active command state');
  screen.unmount();
});

test('development preview is direct, local-only, and never exposes a transport callback', () => {
  const screen = mount({ ...capableProps(), allowInteractionPreview: true });
  assert.equal(screen.pair.disabled, false);
  const resetKey = screen.pair.resetKey;
  screen.pair.left.onChange({ x: -0.42, y: 0.76 });
  screen.pair.right.onChange({ x: -0.31, y: 0 });
  screen.render();
  assert.equal(screen.pair.resetKey, resetKey);
  assert.ok(screen.copy.includes('本地操作演示'));
  assert.equal(screen.find('control-preview-toggle'), undefined);
  screen.unmount();
});

test('active touch pauses scrolling while component-local feedback is active', () => {
  const screen = mount({ ...capableProps(), allowInteractionPreview: true });
  assert.equal(screen.scroll.scrollEnabled, true);
  screen.pair.left.onActiveChange(true);
  screen.render();
  assert.equal(screen.scroll.scrollEnabled, false);
  screen.pair.left.onActiveChange(false);
  screen.render();
  assert.equal(screen.scroll.scrollEnabled, true);
  screen.unmount();
});

test('background resets and disables; foreground resumes only the development preview', () => {
  const screen = mount({ ...capableProps(), allowInteractionPreview: true });
  const activeResetKey = screen.pair.resetKey;
  screen.background();
  assert.equal(screen.pair.disabled, true);
  assert.ok(screen.pair.resetKey > activeResetKey);
  screen.background('active');
  assert.equal(screen.pair.disabled, false);
  screen.unmount();
});

test('rotation and return invalidate all prior touch ownership', () => {
  const screen = mount({ ...capableProps(), allowInteractionPreview: true });
  let resetKey = screen.pair.resetKey;
  screen.rotate();
  assert.ok(screen.pair.resetKey > resetKey);
  resetKey = screen.pair.resetKey;
  screen.back();
  assert.equal(screen.backCalls, 1);
  assert.equal(screen.pair.disabled, true);
  assert.ok(screen.pair.resetKey > resetKey);
  screen.unmount();
});

test('same-orientation window resize interrupts held local input inside the fixed landscape canvas', () => {
  let interrupts = 0;
  const screen = mount({
    dimensions: { width: 753, height: 471, fontScale: 1 },
    developmentInput: { ready: true, onDrive() { }, onTurn() { }, onInterrupt() { interrupts++; } },
  });
  screen.layout(753, 471);
  const baselineInterrupts = interrupts;
  const baselineReset = screen.pair.resetKey;
  screen.pair.left.onActiveChange(true);
  screen.render();
  assert.equal(screen.scroll, undefined);
  screen.layout(675, 390);
  assert.equal(interrupts, baselineInterrupts + 1);
  assert.ok(screen.pair.resetKey > baselineReset);
  assert.equal(screen.scroll, undefined);
  screen.layout(675, 390);
  assert.equal(interrupts, baselineInterrupts + 1, 'identical measurements do not repeatedly interrupt');
  screen.layout(675.5, 390);
  assert.equal(interrupts, baselineInterrupts + 2, 'fractional layout movement also invalidates the touch baseline');
  screen.unmount();
});

test('insufficient or invalid viewport removes undersized pads while keeping return available', () => {
  const screen = mount({ allowInteractionPreview: true, dimensions: { width: 753, height: 471, fontScale: 1 } });
  assert.ok(screen.pair);
  for (const [width, height] of [[80, 390], [753, 110], [NaN, 390], [753, Infinity]]) {
    screen.layout(width, height);
    assert.equal(screen.pair, undefined, 'no active or overflowing zero-sized pad');
    assert.ok(screen.find('control-back'));
    if (screen.scroll) assert.equal(screen.scroll.scrollEnabled, true);
  }
  screen.layout(675, 390);
  assert.equal(screen.pair.disabled, false);
  assert.ok(screen.pair.size >= 48 && screen.pair.size <= 250);
  for (const side of ['left', 'right']) {
    const disc = screen.pair.layout[side];
    assert.ok(disc.size <= screen.pair.touchAreaHeight && disc.left >= 0);
    assert.ok(disc.left + disc.size <= screen.pair.touchAreaWidth);
  }
  screen.unmount();
});

test('development session must be ready before input reaches its callbacks', () => {
  const drive = [], turn = [];
  const input = { ready: false, onDrive: value => drive.push(value), onTurn: value => turn.push(value), onInterrupt() { } };
  const screen = mount({ developmentInput: input, allowInteractionPreview: true });
  assert.equal(screen.pair.disabled, false);
  assert.equal(screen.pair.left.onSample, undefined);
  screen.pair.left.onChange({ x: 1, y: -1 });
  assert.equal(drive.length, 0);
  screen.render({ developmentInput: { ...input, ready: true } });
  assert.equal(screen.pair.disabled, false);
  screen.pair.left.onChange({ x: .5, y: -.5 });
  screen.pair.right.onChange({ x: .3, y: 0 });
  assert.equal(drive.length, 1); assert.equal(turn.length, 1);
  screen.unmount();
});

test('production never invokes an injected development control session', () => {
  let inputs = 0, interrupts = 0;
  const input = { ready: true, onDrive() { inputs++; }, onTurn() { inputs++; }, onInterrupt() { interrupts++; } };
  const screen = mount({ dev: false, developmentInput: input, allowInteractionPreview: true });
  assert.equal(screen.pair.disabled, false);
  assert.equal(screen.pair.left.onSample, undefined);
  screen.pair.left.onChange({ x: 1, y: 1 }); screen.pair.right.onChange({ x: 1, y: 0 });
  screen.background(); screen.rotate(); screen.back(); screen.unmount();
  assert.equal(inputs, 0); assert.equal(interrupts, 0);
});

test('production input uses the explicit real channel and cancels on lifecycle changes', () => {
  let samples = 0, interrupts = 0;
  const input = { ready: true, onDrive() { samples++; }, onTurn() { samples++; }, onInterrupt() { interrupts++; } };
  const screen = mount({ dev: false, connected: true, canUseManualControl: true, productionInput: input });
  assert.equal(screen.pair.disabled, false);
  screen.pair.left.onSample({ x: .2, y: -.2 });
  screen.pair.right.onSample({ x: .2, y: 0 });
  assert.equal(samples, 2);
  screen.background(); assert.equal(interrupts, 1); assert.equal(screen.pair.disabled, true);
  screen.pair.left.onSample({ x: 1, y: 1 }); assert.equal(samples, 2);
  screen.unmount(); assert.equal(interrupts, 2);
});

test('a production posture action delegates its zero/release transaction without racing an external interrupt', async () => {
  let actions = 0, interrupts = 0;
  const screen = mount({
    dev: false, canUseManualControl: true,
    productionInput: { ready: true, onDrive() { }, onTurn() { }, onInterrupt() { interrupts++; } },
    runtimeState: { controlLink: 'connected', controlAuthority: 'held', motorState: 'enabled', posture: 'standing' },
    operationReadiness: { sit: { ready: true } }, operationCallbacks: { sit: async () => { actions++; } }
  });
  screen.find('control-action-sit').props.onPress();
  await Promise.resolve(); screen.render();
  assert.equal(actions, 1); assert.equal(interrupts, 0);
  screen.unmount();
});

test('a rejected stop is displayed as unconfirmed instead of accepted or completed', async () => {
  const screen = mount({
    dev: false,
    runtimeState: { controlLink: 'connected', controlAuthority: 'held', motorState: 'enabled', posture: 'standing' },
    operationReadiness: { stop: { ready: true } },
    operationCallbacks: { stop: async () => { throw new Error('停止请求未确认'); } },
  });
  screen.find('control-action-stop').props.onPress();
  await new Promise(resolve => setImmediate(resolve)); screen.render();
  assert.match(screen.copy, /操作未确认/);
  assert.doesNotMatch(screen.copy, /请先读取设备状态/);
  assert.match(screen.find('control-action-status-stop').props.children.join(''), /失败/);
  assert.doesNotMatch(screen.copy, /请求已接受|设备状态已确认/);
  screen.unmount();
});

test('a successful stop reports control revocation without claiming measured physical standstill', async () => {
  const screen = mount({
    dev: false,
    runtimeState: { controlLink: 'connected', controlAuthority: 'held' },
    operationReadiness: { stop: { ready: true } }, operationCallbacks: { stop: async () => { } },
  });
  screen.find('control-action-stop').props.onPress();
  await new Promise(resolve => setImmediate(resolve)); screen.render();
  screen.render({ runtimeState: { controlLink: 'connected', controlAuthority: 'not-held' } });
  assert.match(screen.copy, /已停止操控/);
  assert.doesNotMatch(screen.copy, /机器人已停止|机身已静止/);
  screen.unmount();
});

test('posture dispatch ACK stays pending until observed posture, then does not permanently lock the action', async () => {
  const screen = mount({
    dev: false,
    runtimeState: { controlLink: 'connected', posture: 'standing' },
    operationReadiness: { sit: { ready: true } }, operationCallbacks: { sit: async () => { } }
  });
  screen.find('control-action-sit').props.onPress(); await new Promise(resolve => setImmediate(resolve)); screen.render();
  assert.doesNotMatch(screen.copy, /设备状态已确认/);
  screen.render({ runtimeState: { controlLink: 'connected', posture: 'unknown' } });
  assert.doesNotMatch(screen.copy, /设备状态已确认/);
  screen.render({ runtimeState: { controlLink: 'connected', posture: 'sitting' } });
  assert.match(screen.copy, /设备状态已确认/);
  assert.equal(screen.timerCount, 0, 'confirmed results release their deadline');
  screen.advance(10_000);
  assert.match(screen.copy, /设备状态已确认/);
  screen.render({ runtimeState: { controlLink: 'connected', posture: 'standing' } });
  assert.equal(screen.find('control-action-sit').props.disabled, false);
  screen.unmount();
});

test('accepted action expires after ten seconds without replay or a fabricated terminal result', async () => {
  let actions = 0;
  const screen = mount({
    dev: false, runtimeState: { controlLink: 'connected', posture: 'standing' },
    operationReadiness: { sit: { ready: true } }, operationCallbacks: { sit: async () => { actions++; } }
  });
  screen.find('control-action-sit').props.onPress(); await screen.settle();
  assert.match(screen.copy, /已接受/); assert.doesNotMatch(screen.copy, /设备状态已确认/);
  screen.advance(5_000); screen.render(); screen.advance(4_999);
  assert.match(screen.copy, /已接受/);
  screen.advance(1);
  assert.match(screen.copy, /结果未确认/); assert.match(screen.copy, /超时/);
  assert.doesNotMatch(screen.copy, /请求已接受|设备状态已确认/);
  assert.equal(actions, 1); assert.equal(screen.timerCount, 0);
  screen.render({ runtimeState: { controlLink: 'connected', posture: 'sitting' } });
  assert.doesNotMatch(screen.copy, /设备状态已确认/, 'late state cannot promote an expired request');
  screen.unmount();
});

test('a missing ACK also expires and cannot overwrite a newer request when it arrives late', async () => {
  let finish, actions = 0;
  const screen = mount({
    dev: false, runtimeState: { controlLink: 'connected', posture: 'standing' },
    operationReadiness: { sit: { ready: true } },
    operationCallbacks: { sit: () => { actions++; return actions === 1 ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(); } }
  });
  screen.find('control-action-sit').props.onPress(); screen.render(); screen.advance(10_000);
  assert.match(screen.copy, /结果未确认/);
  screen.find('control-action-sit').props.onPress(); await screen.settle();
  screen.advance(5_000); finish(); await screen.settle();
  assert.match(screen.copy, /已接受/); assert.equal(actions, 2);
  screen.advance(5_000); assert.match(screen.copy, /结果未确认/);
  screen.unmount();
});

test('disconnect or stale control state retires a pending result even when posture matches', async () => {
  for (const controlLink of ['disconnected', 'unknown', undefined]) {
    const screen = mount({
      dev: false, runtimeState: { controlLink: 'connected', posture: 'standing' },
      operationReadiness: { sit: { ready: true } }, operationCallbacks: { sit: async () => { } }
    });
    screen.find('control-action-sit').props.onPress(); await screen.settle();
    screen.render({ runtimeState: { controlLink, posture: 'sitting' } });
    assert.match(screen.copy, /结果未确认/); assert.doesNotMatch(screen.copy, /设备状态已确认/);
    assert.equal(screen.timerCount, 0); screen.unmount();
  }
});

test('independent read-only telemetry freshness does not invalidate an action control result', async () => {
  const screen = mount({
    dev: false, runtimeState: { controlLink: 'connected', posture: 'standing' },
    directConnection: { endpointLabel: 'robot.test:13145', fresh: false, summary: '遥测待刷新' },
    operationReadiness: { sit: { ready: true } }, operationCallbacks: { sit: async () => { } }
  });
  screen.find('control-action-sit').props.onPress(); await screen.settle();
  assert.match(screen.copy, /已接受/);
  screen.render({ runtimeState: { controlLink: 'connected', posture: 'sitting' } });
  assert.match(screen.copy, /设备状态已确认/); screen.unmount();
});

test('target and input-source changes retire old callbacks before another action can complete', async () => {
  for (const boundary of ['target', 'source-prop', 'source-press']) {
    let finish, actions = 0;
    const screen = mount({
      dev: false, operationTargetKey: 'robot-a', inputSource: 'touch', physicalInputAvailable: true,
      runtimeState: { controlLink: 'connected', posture: 'standing' },
      operationReadiness: { sit: { ready: true } }, operationCallbacks: {
        sit: () => { actions++; return actions === 1 ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(); },
      }
    });
    screen.find('control-action-sit').props.onPress(); screen.render();
    if (boundary === 'target') screen.render({ operationTargetKey: 'robot-b' });
    if (boundary === 'source-prop') screen.render({ inputSource: 'physical' });
    if (boundary === 'source-press') {
      screen.find('control-input-source-physical').props.onPress();
      finish(); await screen.settle();
    }
    assert.match(screen.copy, /结果未确认/, boundary);
    screen.render({ operationTargetKey: 'robot-a', inputSource: 'touch' });
    screen.find('control-action-sit').props.onPress(); await screen.settle();
    finish(); await screen.settle(); assert.equal(actions, 2);
    assert.match(screen.copy, /已接受/);
    screen.render({ runtimeState: { controlLink: 'connected', posture: 'sitting' } });
    assert.match(screen.copy, /设备状态已确认/); assert.equal(screen.timerCount, 0);
    screen.unmount();
  }
});

test('unmount clears the result deadline and ignores a late action callback', async () => {
  let finish;
  const screen = mount({
    dev: false, runtimeState: { controlLink: 'connected', posture: 'standing' },
    operationReadiness: { sit: { ready: true } }, operationCallbacks: { sit: () => new Promise(resolve => { finish = resolve; }) }
  });
  screen.find('control-action-sit').props.onPress(); screen.render();
  screen.unmount(); finish(); await Promise.resolve(); await Promise.resolve(); screen.advance(10_000);
  assert.equal(screen.timerCount, 0); assert.equal(screen.lateUpdates, 0);
});

test('a delayed ACK does not restart the original result deadline', async () => {
  let finish;
  const screen = mount({
    dev: false, runtimeState: { controlLink: 'connected', posture: 'standing' },
    operationReadiness: { sit: { ready: true } }, operationCallbacks: { sit: () => new Promise(resolve => { finish = resolve; }) }
  });
  screen.find('control-action-sit').props.onPress(); screen.render(); screen.advance(9_000);
  finish(); await screen.settle(); assert.match(screen.copy, /已接受/);
  screen.advance(1_000); assert.match(screen.copy, /结果未确认/); screen.unmount();
});

test('an explicit newer dispatch of the same action replaces the old result deadline', async () => {
  let actions = 0;
  const screen = mount({
    dev: false, runtimeState: { controlLink: 'connected', posture: 'standing' },
    operationReadiness: { sit: { ready: true } }, operationCallbacks: { sit: async () => { actions++; } }
  });
  screen.find('control-action-sit').props.onPress(); await screen.settle(); screen.advance(5_000);
  screen.find('control-action-sit').props.onPress(); await screen.settle();
  assert.equal(actions, 2); assert.equal(screen.timerCount, 1);
  screen.advance(5_000); assert.match(screen.copy, /已接受/); assert.doesNotMatch(screen.copy, /结果未确认/);
  screen.advance(5_000); assert.match(screen.copy, /结果未确认/); screen.unmount();
});

test('disconnect before ACK releases the old request and recovery does not revive its callback', async () => {
  let finish, actions = 0;
  const screen = mount({
    dev: false, runtimeState: { controlLink: 'connected', posture: 'standing' },
    operationReadiness: { sit: { ready: true } },
    operationCallbacks: { sit: () => { actions++; return actions === 1 ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(); } }
  });
  screen.find('control-action-sit').props.onPress(); screen.render();
  screen.render({ runtimeState: { controlLink: 'disconnected', posture: 'unknown' } });
  assert.match(screen.copy, /结果未确认/); assert.equal(screen.timerCount, 0);
  screen.render({ runtimeState: { controlLink: 'connected', posture: 'standing' } });
  screen.find('control-action-sit').props.onPress(); await screen.settle(); finish(); await screen.settle();
  assert.equal(actions, 2); assert.match(screen.copy, /已接受/);
  screen.unmount();
});

test('a new target or controlled input source also retires saved presses and motor confirmations', () => {
  for (const boundary of [{ operationTargetKey: 'robot-b' }, { inputSource: 'physical' }]) {
    let actions = 0;
    const screen = mount({
      dev: false, operationTargetKey: 'robot-a', inputSource: 'touch', physicalInputAvailable: true,
      runtimeState: { controlLink: 'connected', motorState: 'disabled', posture: 'standing' },
      operationReadiness: { sit: { ready: true }, enableMotor: { ready: true } },
      operationCallbacks: { sit() { actions++; }, enableMotor() { actions++; } }
    });
    const oldPress = screen.find('control-action-sit').props.onPress;
    screen.find('control-action-enableMotor').props.onPress(); screen.render();
    const oldConfirm = screen.find('control-confirm-action').props.onPress;
    screen.render(boundary);
    assert.equal(screen.find('control-confirmation'), undefined);
    oldPress(); oldConfirm(); screen.render(); assert.equal(actions, 0);
    screen.unmount();
  }
});

test('background, rotation, return and unmount interrupt a development control session', () => {
  let interrupted = 0;
  const input = { ready: true, onDrive() { }, onTurn() { }, onInterrupt() { interrupted++; } };
  const screen = mount({ developmentInput: input });
  screen.background(); assert.equal(interrupted, 1); assert.equal(screen.pair.disabled, true);
  screen.render({ developmentInput: { ...input, ready: false } }); screen.background('active');
  assert.equal(screen.pair.disabled, false);
  assert.equal(screen.pair.left.onSample, undefined, 'foreground only offers local preview');
  screen.rotate(); assert.equal(interrupted, 2);
  screen.back(); assert.equal(interrupted, 3);
  screen.unmount(); assert.equal(interrupted, 4);
});

test('unknown initial AppState fails closed until an active lifecycle event', () => {
  const screen = mount({ initialAppState: null, developmentInput: { ready: true, onDrive() { }, onTurn() { }, onInterrupt() { } } });
  assert.equal(screen.pair.disabled, true);
  screen.background('active'); assert.equal(screen.pair.disabled, false); screen.unmount();
});

test('pair cancellation interrupts the session before visual reset', () => {
  let interrupts = 0;
  const screen = mount({ developmentInput: { ready: true, onDrive() { }, onTurn() { }, onInterrupt() { interrupts++; } } });
  const reset = screen.pair.resetKey;
  screen.pair.onCancel(); assert.equal(interrupts, 1); screen.render(); assert.ok(screen.pair.resetKey > reset); screen.unmount();
});

test('surface cancellation interrupts even when Android routes cancel to the scroll ancestor', () => {
  let interrupts = 0;
  const screen = mount({ developmentInput: { ready: true, onDrive() { }, onTurn() { }, onInterrupt() { interrupts++; } } });
  screen.find('control-surface').props.onTouchCancel(); assert.equal(interrupts, 1); screen.unmount();
});

test('only the development wrapper owns vertical insets; standalone and production retain all safe-area edges', () => {
  const input = { ready: true, onDrive() { }, onTurn() { }, onInterrupt() { } };
  for (const options of [{}, { dev: false, developmentInput: input }, { developmentInput: input }]) {
    const screen = mount(options);
    assert.deepEqual([...screen.safeArea.edges], options.developmentInput && options.dev !== false ? ['left', 'right'] : ['top', 'left', 'right', 'bottom']);
    screen.unmount();
  }
});

test('joystick layout is editable offline, persists per side and orientation, and resets only that orientation', async () => {
  const saved = [];
  const screen = mount({
    dev: false, dimensions: { width: 1100, height: 600, fontScale: 1 },
    layoutSave: async value => { saved.push(JSON.parse(JSON.stringify(value))); }
  });
  await screen.settle();
  const original = JSON.parse(JSON.stringify(screen.pair.layout));
  openSettings(screen, 'control-open-joystick-layout'); screen.render();
  assert.equal(screen.pair, undefined, 'editing surface must not mount motion responders');
  screen.joystickSettings.onChange('left', { sizeScale: 1.5, x: .3, y: .8 }); screen.render();
  assert.equal(screen.joystickSettings.layout.left.sizeScale, 1.5);
  screen.joystickSettings.onClose(); screen.render();
  assert.ok(screen.pair.layout.left.size > original.left.size);
  assert.equal(screen.pair.layout.right.size, original.right.size);
  await screen.settle();
  assert.equal(saved.at(-1).landscape.left.x, .3);
  assert.equal(saved.at(-1).portrait.left.sizeScale, 1);
  openSettings(screen, 'control-open-joystick-layout'); screen.render();
  screen.joystickSettings.onReset(); screen.render();
  assert.equal(screen.joystickSettings.layout.left.sizeScale, 1.35);
  screen.unmount();
});

test('opening layout editing synchronously cancels input and rejects an old touch callback', () => {
  let sent = 0, interrupted = 0;
  const input = { ready: true, onDrive() { sent++; }, onTurn() { sent++; }, onInterrupt() { interrupted++; } };
  const screen = mount({ dev: false, ...capableProps(), productionInput: input });
  const oldSample = screen.pair.left.onSample;
  oldSample({ x: .2, y: -.2 }); assert.equal(sent, 1);
  openSettings(screen, 'control-open-joystick-layout');
  assert.equal(interrupted, 1, 'transport is interrupted before the editor renders');
  oldSample({ x: 1, y: -1 }); assert.equal(sent, 1);
  screen.render(); assert.ok(screen.joystickSettings); assert.equal(screen.pair, undefined);
  screen.unmount();
});

test('slider previews update the layout without storage or motion, then commit once on release', async () => {
  const saved = []; let sent = 0;
  const screen = mount({
    dev: false, ...capableProps(), connected: true, dimensions: { width: 1100, height: 600, fontScale: 1 },
    productionInput: { ready: true, onDrive() { sent++; }, onTurn() { sent++; }, onInterrupt() { } },
    layoutSave: async value => { saved.push(JSON.parse(JSON.stringify(value))); }
  });
  await screen.settle();
  const oldSample = screen.pair.left.onSample;
  openSettings(screen, 'control-open-joystick-layout'); screen.render();
  for (const sizeScale of [1.1, 1.2, 1.3]) {
    screen.joystickSettings.onPreview('left', { sizeScale }); screen.render();
    assert.equal(screen.joystickSettings.layout.left.sizeScale, sizeScale);
    assert.equal(saved.length, 0, 'continuous moves must not write storage');
    oldSample({ x: 1, y: -1 });
  }
  assert.equal(sent, 0, 'editing must block held control callbacks');
  screen.joystickSettings.onChange('left', { sizeScale: 1.3 }); await screen.settle();
  assert.equal(saved.length, 1); assert.equal(saved[0].landscape.left.sizeScale, 1.3);
  screen.joystickSettings.onClose(); await screen.settle();
  assert.equal(saved.length, 1, 'closing after release must not duplicate the commit');
  screen.unmount();
});

test('shared header closes the layout editor and flushes its preview without leaving control', async () => {
  const saved = [];
  const screen = mount({
    dev: false, dimensions: { width: 1000, height: 600, fontScale: 1 },
    layoutSave: async value => { saved.push(JSON.parse(JSON.stringify(value))); }
  });
  await screen.settle(); openSettings(screen, 'control-open-joystick-layout'); screen.render();
  screen.joystickSettings.onPreview('left', { sizeScale: 1.2 }); screen.render();
  screen.find('control-back').props.onPress(); await screen.settle();
  assert.equal(screen.backCalls, 0); assert.equal(screen.joystickSettings, undefined);
  assert.equal(saved.length, 1); assert.equal(saved[0].landscape.left.sizeScale, 1.2);
  assert.ok(screen.find('control-immersive-surface')); screen.unmount();
});

test('workspace Back closes control settings without leaving and saves a pending layout edit', async () => {
  const dismissWorkspaceOverlayRef = { current: null };
  const saved = [];
  const screen = mount({
    dev: false, dimensions: { width: 1000, height: 600, fontScale: 1 }, dismissWorkspaceOverlayRef,
    layoutSave: async value => { saved.push(value.landscape.left.sizeScale); }
  });
  await screen.settle();
  assert.equal(dismissWorkspaceOverlayRef.current(), false);
  screen.find('control-open-more').props.onPress(); screen.render();
  assert.ok(screen.find('control-settings-background'));
  assert.equal(dismissWorkspaceOverlayRef.current(), true);
  screen.render();
  assert.equal(screen.find('control-settings-background'), undefined);
  openSettings(screen, 'control-open-joystick-layout'); screen.render();
  screen.joystickSettings.onPreview('left', { sizeScale: 1.2 }); screen.render();
  assert.equal(dismissWorkspaceOverlayRef.current(), true);
  await screen.settle();
  assert.deepEqual(saved, [1.2]);
  assert.equal(screen.joystickSettings, undefined);
  assert.equal(dismissWorkspaceOverlayRef.current(), false);
  assert.equal(screen.backCalls, 0);
  screen.unmount();
  assert.equal(dismissWorkspaceOverlayRef.current, null);
});

test('closing flushes the latest slider preview and rejects late editor callbacks', async () => {
  const saved = [];
  const screen = mount({
    dev: false, dimensions: { width: 1100, height: 600, fontScale: 1 },
    layoutSave: async value => { saved.push(JSON.parse(JSON.stringify(value))); }
  });
  await screen.settle();
  openSettings(screen, 'control-open-joystick-layout'); screen.render();
  const oldEditor = screen.joystickSettings;
  oldEditor.onPreview('right', { x: .4, y: .8 }); screen.render();
  assert.equal(saved.length, 0);
  screen.joystickSettings.onClose(); await screen.settle();
  assert.equal(saved.length, 1); assert.equal(saved[0].landscape.right.x, .4);
  oldEditor.onPreview('right', { x: .9 }); oldEditor.onChange('right', { y: .1 });
  oldEditor.onReset(); await screen.settle();
  assert.equal(saved.length, 1, 'a retired editor cannot overwrite persisted placement');
  openSettings(screen, 'control-open-joystick-layout'); screen.render();
  assert.equal(screen.joystickSettings.layout.right.x, .4);
  assert.equal(screen.joystickSettings.layout.right.y, .8);
  screen.unmount();
});

test('reset retires slider callbacks before they can overwrite the defaults', async () => {
  const saved = [];
  const screen = mount({
    dev: false, dimensions: { width: 1100, height: 600, fontScale: 1 },
    layoutSave: async value => { saved.push(JSON.parse(JSON.stringify(value))); }
  });
  await screen.settle();
  openSettings(screen, 'control-open-joystick-layout'); screen.render();
  const heldEditor = screen.joystickSettings;
  heldEditor.onPreview('left', { sizeScale: 1.4, x: .3 }); screen.render();
  heldEditor.onReset();
  // A held finger's queued event can arrive before the reset has rendered.
  heldEditor.onPreview('left', { sizeScale: 1.7, x: .9 });
  heldEditor.onChange('left', { sizeScale: 1.7, x: .9 });
  await screen.settle();
  assert.equal(screen.joystickSettings.layout.left.sizeScale, 1.35);
  assert.equal(screen.joystickSettings.layout.left.x, .08);
  assert.equal(saved.length, 1, 'only the reset is persisted');
  const freshEditor = screen.joystickSettings;
  freshEditor.onPreview('left', { x: .2 }); screen.render();
  assert.equal(screen.joystickSettings.layout.left.x, .2, 'a new gesture may edit the reset layout');
  screen.unmount();
});

test('layout editing blocks physical frames and keys and requires neutral after closing', () => {
  const hardware = physicalFixture(); let sent = 0, interrupted = 0;
  const screen = mount({
    dev: false, ...capableProps(), g20Controller: hardware.controller, inputSource: 'physical',
    productionInput: { ready: true, onDrive() { }, onTurn() { }, onSticks() { sent++; }, onInterrupt() { interrupted++; } }
  });
  hardware.sample(); hardware.sample({ moving: true }); assert.equal(sent, 1);
  openSettings(screen, 'control-open-joystick-layout');
  hardware.sample({ moving: true, pressed: ['stand'] }); assert.equal(sent, 1);
  screen.render(); hardware.sample(); hardware.sample({ moving: true }); assert.equal(sent, 1);
  screen.joystickSettings.onClose(); screen.render();
  hardware.sample({ moving: true }); assert.equal(sent, 1, 'held physical input cannot cross the edit boundary');
  hardware.sample(); hardware.sample({ moving: true }); assert.equal(sent, 2);
  assert.ok(interrupted >= 2); screen.unmount();
});

test('a late preferences read cannot overwrite a layout already edited locally', async () => {
  let finishLoad;
  const pending = new Promise(resolve => { finishLoad = resolve; });
  const screen = mount({ dev: false, layoutLoad: () => pending });
  openSettings(screen, 'control-open-joystick-layout'); screen.render();
  screen.joystickSettings.onChange('left', { sizeScale: 1.5 }); screen.render();
  const old = joystickLayoutModule.exports.createDefaultJoystickLayoutPreferences();
  old.portrait.left.sizeScale = .75;
  finishLoad(old); await screen.settle();
  assert.equal(screen.joystickSettings.layout.left.sizeScale, 1.5);
  screen.unmount();
});

test('layout save failure stays visible and a retry preserves the edited value', async () => {
  let attempts = 0;
  const screen = mount({ dev: false, layoutSave: async () => { if (++attempts === 1) throw Error('fixture storage unavailable'); } });
  openSettings(screen, 'control-open-joystick-layout'); screen.render();
  screen.joystickSettings.onChange('right', { y: .75 }); screen.render(); await screen.settle();
  assert.match(screen.joystickSettings.storageError, /暂未保存/);
  screen.find('joystick-layout-retry').props.onPress(); await screen.settle();
  assert.equal(screen.joystickSettings.storageError, null);
  assert.equal(screen.joystickSettings.layout.right.y, .75);
  screen.unmount();
});

test('landscape removes the crossed policy row and only shows actionable feedback', () => {
  const screen = mount({
    dev: false, dimensions: { width: 1100, height: 600, fontScale: 1 },
    controlSession: { label: '未连接', canAcquire: false, leaseActive: false, busy: false, onAcquire() { }, onRelease() { } }
  });
  assert.equal(screen.find('control-policy-strip'), undefined);
  assert.equal(screen.find('control-action-switchPolicy'), undefined);
  assert.equal(screen.find('control-terrain-mode'), undefined);
  assert.equal(screen.find('control-operation-feedback'), undefined);
  assert.doesNotMatch(screen.copy, /策略未同步|控制链未连接/);
  screen.render({ controlSession: { label: '未连接', error: '停止请求未确认', canAcquire: false, leaseActive: false, busy: false, onAcquire() { }, onRelease() { } } });
  assert.ok(screen.find('control-operation-feedback'));
  assert.match(screen.copy, /停止请求未确认/);
  screen.unmount();
});

test('portrait bottom placement reserves the complete scaled label below the disc', () => {
  for (const fontScale of [1, 1.5, 2]) {
    const screen = mount({ dev: false, dimensions: { width: 430, height: 900, fontScale } });
    openSettings(screen, 'control-open-joystick-layout'); screen.render();
    screen.joystickSettings.onChange('left', { y: 1 }); screen.render();
    screen.joystickSettings.onClose(); screen.render();
    const disc = screen.pair.layout.left;
    assert.ok(disc.top + disc.size + 10 + 24 * fontScale <= screen.pair.touchAreaHeight,
      `disc label must stay inside the touch area at fontScale=${fontScale}`);
    screen.unmount();
  }
});

test('one motor switch follows observed state through confirmation, ACK and the reverse action', async () => {
  let enables = 0, disables = 0;
  const screen = mount({
    dev: false, dimensions: { width: 1100, height: 600, fontScale: 1 },
    runtimeState: { controlLink: 'connected', motorState: 'disabled' },
    operationReadiness: { enableMotor: { ready: true }, disableMotor: { ready: true } },
    operationCallbacks: { enableMotor: async () => { enables++; }, disableMotor: async () => { disables++; } }
  });
  assert.equal(screen.find('control-action-enableMotor'), undefined);
  assert.equal(screen.find('control-action-disableMotor'), undefined);
  const original = motorToggle(screen);
  assert.equal(original.props.accessibilityState.checked, false);
  assert.equal(original.props.disabled, false, 'observed off does not mean the action is unavailable');
  const motorSurface = () => Object.assign({}, ...screen.find('control-motor-toggle-circle').props.style).backgroundColor;
  const disabledSurface = motorSurface();
  original.props.onPress(); original.props.onPress(); screen.render();
  assert.equal(enables, 0, 'opening a confirmation must not operate the device');
  assert.equal(motorToggle(screen).props.accessibilityState.checked, false);
  const enableConfirm = screen.find('control-immersive-confirm').props.onPress;
  enableConfirm(); enableConfirm(); await screen.settle();
  assert.equal(enables, 1); assert.equal(disables, 0);
  assert.equal(motorToggle(screen).props.accessibilityState.checked, false, 'ACK is not observed enabled state');
  assert.equal(motorToggle(screen).props.disabled, true);
  assert.ok(screen.find('control-operation-feedback'));
  screen.render({ runtimeState: { controlLink: 'connected', motorState: 'enabled' } });
  assert.equal(motorToggle(screen).props.accessibilityState.checked, true);
  assert.notEqual(motorSurface(), disabledSurface, 'observed enable changes the motor surface');
  assert.equal(screen.find('control-operation-feedback'), undefined, 'an observed terminal state ends pending feedback');
  original.props.onPress(); enableConfirm(); screen.render();
  assert.equal(enables, 1, 'old press and confirmation cannot cross the observed state change');
  motorToggle(screen).props.onPress(); screen.render();
  assert.match(screen.copy, /确认\s*失能电机/);
  screen.find('control-immersive-confirm').props.onPress(); await screen.settle();
  assert.equal(disables, 1);
  assert.equal(motorToggle(screen).props.accessibilityState.checked, true, 'disable ACK alone cannot paint off');
  screen.render({ runtimeState: { controlLink: 'connected', motorState: 'disabled' } });
  assert.equal(motorToggle(screen).props.accessibilityState.checked, false);
  assert.equal(motorToggle(screen).props.disabled, false);
  screen.unmount();
});

test('motor feedback preserves the measured stick area while a real session waits for its status read', async () => {
  let enabled = false, finishRead, screen;
  const calls = [];
  const reply = () => ({
    transport: 'grpc-lan', leaseActive: false, principalVerified: false, leaseOwnerMatched: false,
    status: {
      fsmKind: 'grounded', transition: 'none', motorOutputEnabled: enabled, owner: 'none',
      criticalMotorFault: false, grpcLeaseActive: false, readyForWalk: false
    }
  });
  const session = new BrainstemControlSession({
    async open() {
      return {
        ...reply(), sessionId: 'motor-layout', mutualTlsVerified: false, clientIdentitySelected: false,
        profile: { current: 'flat', available: ['flat'], descriptions: [], currentDescription: '' }
      };
    },
    async read() { return new Promise(resolve => { finishRead = () => resolve(reply()); }); },
    async action(_id, action) { calls.push(action); enabled = true; return reply(); },
    async interrupt() { calls.push('interrupt'); return reply(); }, async close() { },
  });
  const callbacks = { enableMotor: () => session.action('enable') };
  const props = () => ({
    runtimeState: session.runtimeState, operationReadiness: session.operationReadiness,
    operationCallbacks: callbacks, productionInput: {
      ready: false, onDrive() { }, onTurn() { },
      onInterrupt: () => { void session.interrupt().catch(() => undefined); }
    }
  });
  const unsubscribe = session.subscribe(() => queueMicrotask(() => { if (screen) screen.render(props()); }));
  const reportStickArea = () => {
    const node = screen.find('control-immersive-sticks');
    const style = Object.assign({}, ...node.props.style);
    const area = { width: 1100 - style.left - style.right, height: 600 - style.top - style.bottom };
    // Deliver the layout event Fabric emits when the actual absolute bounds change.
    node.props.onLayout({ nativeEvent: { layout: area } }); screen.render();
    return area;
  };
  try {
    assert.equal(await session.connect({ host: '127.0.0.1', port: 12345, transport: 'lan-dev' }, ''), true);
    screen = mount({ dev: false, dimensions: { width: 1100, height: 600, fontScale: 1 }, ...props() });
    await screen.settle();
    const before = reportStickArea();
    const reading = session.refresh();
    motorToggle(screen).props.onPress(); screen.render();
    screen.find('control-immersive-confirm').props.onPress(); await screen.settle();
    assert.ok(screen.find('control-operation-feedback'));
    const submitted = reportStickArea();
    finishRead(); await reading; await screen.settle();
    assert.deepEqual(submitted, before, 'operation feedback must not resize the active input surface');
    assert.deepEqual(calls, ['enable'], 'a feedback layout must not interrupt the queued protected action');
    assert.equal(motorToggle(screen).props.accessibilityState.checked, true);
    assert.equal(screen.find('control-operation-feedback'), undefined);
    assert.deepEqual(reportStickArea(), before, 'removing confirmed feedback must not resize the surface either');
    assert.doesNotMatch(screen.copy, /操作结果未确认/);
  } finally {
    finishRead?.(); unsubscribe(); screen?.unmount(); screen = null; await session.disconnect();
  }
});

test('motor switch remains unknown for missing/disconnected state and respects the target permission', () => {
  let actions = 0;
  const screen = mount({
    dev: false, dimensions: { width: 1100, height: 600, fontScale: 1 },
    operationReadiness: { enableMotor: { ready: true }, disableMotor: { ready: true } },
    operationCallbacks: { enableMotor() { actions++; }, disableMotor() { actions++; } }
  });
  for (const runtimeState of [undefined, { controlLink: 'connected', motorState: 'unknown' }, { controlLink: 'disconnected', motorState: 'enabled' }]) {
    screen.render({ runtimeState });
    const toggle = motorToggle(screen);
    assert.equal(toggle.props.disabled, true); assert.equal(toggle.props.accessibilityState.checked, undefined);
    assert.equal(toggle.props.accessibilityValue.text, '状态未知'); toggle.props.onPress();
  }
  assert.equal(actions, 0);
  screen.render({
    runtimeState: { controlLink: 'connected', motorState: 'enabled' },
    operationReadiness: { enableMotor: { ready: true }, disableMotor: { ready: false, blockedReason: '执行器未就绪' } }
  });
  const toggle = motorToggle(screen);
  assert.equal(toggle.props.disabled, true); assert.equal(toggle.props.accessibilityState.checked, true);
  toggle.props.onPress(); assert.equal(actions, 0, 'enabled state cannot bypass disable readiness');
  screen.unmount();
});

test('observed motor change cancels an open confirmation without dispatching the opposite action', () => {
  let actions = 0;
  const screen = mount({
    dev: false, dimensions: { width: 1100, height: 600, fontScale: 1 },
    runtimeState: { controlLink: 'connected', motorState: 'disabled' },
    operationReadiness: { enableMotor: { ready: true }, disableMotor: { ready: true } },
    operationCallbacks: { enableMotor() { actions++; }, disableMotor() { actions++; } }
  });
  motorToggle(screen).props.onPress(); screen.render();
  const previousConfirm = screen.find('control-immersive-confirm').props.onPress;
  screen.render({ runtimeState: { controlLink: 'connected', motorState: 'enabled' } });
  assert.equal(screen.find('control-immersive-confirm'), undefined);
  previousConfirm(); screen.render(); assert.equal(actions, 0);
  assert.equal(motorToggle(screen).props.accessibilityState.checked, true);
  screen.unmount();
});

test('a rejected motor operation keeps observed off and exposes failure after removing the policy strip', async () => {
  const screen = mount({
    dev: false, dimensions: { width: 1100, height: 600, fontScale: 1 },
    runtimeState: { controlLink: 'connected', motorState: 'disabled' },
    operationReadiness: { enableMotor: { ready: true } },
    operationCallbacks: { enableMotor: async () => { throw Error('fixture denied'); } }
  });
  motorToggle(screen).props.onPress(); screen.render();
  screen.find('control-immersive-confirm').props.onPress(); await screen.settle();
  assert.equal(screen.find('control-policy-strip'), undefined);
  assert.equal(motorToggle(screen).props.accessibilityState.checked, false);
  assert.ok(screen.find('control-operation-feedback'));
  assert.match(screen.copy, /操作未确认/);
  assert.doesNotMatch(screen.copy, /fixture denied|已使能|请先读取设备状态/);
  screen.unmount();
});

test('explicit motor refusals show fixed rejection copy without exposing server text', async () => {
  for (const [code, message] of [['precondition', '机器人当前状态不允许此操作。'], ['unimplemented', '机器人服务未开放此操作。']]) {
    const screen = mount({
      dev: false, dimensions: { width: 1100, height: 600, fontScale: 1 },
      runtimeState: { controlLink: 'connected', motorState: 'disabled' },
      operationReadiness: { enableMotor: { ready: true } },
      operationCallbacks: { enableMotor: async () => { throw { code, message: 'private server details' }; } }
    });
    motorToggle(screen).props.onPress(); screen.render();
    screen.find('control-immersive-confirm').props.onPress(); await screen.settle();
    assert.equal(motorToggle(screen).props.accessibilityState.checked, false);
    assert.ok(screen.copy.includes(message));
    assert.doesNotMatch(screen.copy, /private server details|执行器未确认本次请求|请求已接受|已使能/);
    screen.unmount();
  }
});

test('other motor errors keep generic failure copy even when their text claims a business refusal', async () => {
  const screen = mount({
    dev: false, dimensions: { width: 1100, height: 600, fontScale: 1 },
    runtimeState: { controlLink: 'connected', motorState: 'disabled' },
    operationReadiness: { enableMotor: { ready: true } },
    operationCallbacks: { enableMotor: async () => { throw { code: 'unavailable', message: '机器人当前状态不允许此操作。 private server details' }; } }
  });
  motorToggle(screen).props.onPress(); screen.render();
  screen.find('control-immersive-confirm').props.onPress(); await screen.settle();
  assert.match(screen.copy, /操作未确认/);
  assert.doesNotMatch(screen.copy, /private server details|机器人当前状态不允许此操作|请先读取设备状态/);
  screen.unmount();
});

test('a late business refusal cannot overwrite the result of a replacement target', async () => {
  let reject;
  let calls = 0;
  const screen = mount({
    dev: false, operationTargetKey: 'robot-a',
    runtimeState: { controlLink: 'connected', posture: 'standing' },
    operationReadiness: { sit: { ready: true } },
    operationCallbacks: { sit: () => ++calls === 1 ? new Promise((_, fail) => { reject = fail; }) : Promise.resolve() }
  });
  screen.find('control-action-sit').props.onPress(); screen.render();
  screen.render({ operationTargetKey: 'robot-b' });
  screen.find('control-action-sit').props.onPress(); await screen.settle();
  reject({ code: 'precondition', message: 'private server details' }); await screen.settle();
  assert.match(screen.copy, /已接受/);
  assert.doesNotMatch(screen.copy, /机器人当前状态不允许此操作|private server details/);
  screen.unmount();
});

test('video HUD forwards the actual media surface without granting motion or inventing telemetry', () => {
  let sent = 0, acquired = 0, interrupted = 0;
  const video = { phase: 'connecting', id: 'fixture-camera' };
  const videoSurface = { type: 'FixtureVideo', props: {} };
  const screen = mount({
    dev: false, dimensions: { width: 753, height: 471, fontScale: 1 }, video, videoSurface,
    productionInput: { ready: false, onDrive() { sent++; }, onTurn() { sent++; }, onInterrupt() { interrupted++; } },
    controlSession: {
      label: '未连接', canAcquire: false, leaseActive: false, busy: false,
      onAcquire() { acquired++; }, onRelease() { }
    }
  });
  assert.ok(screen.videoStage);
  assert.equal(screen.videoStage.presentation, video);
  assert.equal(screen.videoStage.surface, videoSurface);
  assert.equal(screen.videoStage.active, true);
  assert.equal(screen.pair.variant, 'glass');
  assert.equal(screen.pair.right.label, '转向');
  assert.equal(screen.pair.disabled, false);
  assert.equal(screen.pair.left.onSample, undefined); assert.equal(screen.pair.right.onSample, undefined);
  screen.pair.left.onChange({ x: 1, y: -1 }); screen.pair.right.onChange({ x: 1, y: 0 });
  assert.equal(sent, 0); assert.equal(acquired, 0);
  assert.doesNotMatch(screen.copy, /0\.8\s*m\/s|78%|信号强|图传已连接/);
  const before = interrupted;
  screen.videoStage.onInterrupted();
  assert.equal(interrupted, before + 1);
  screen.background();
  assert.equal(screen.videoStage.active, false);
  screen.background('active');
  assert.equal(screen.videoStage.active, true);
  assert.equal(screen.pair.disabled, false);
  assert.equal(sent, 0); assert.equal(acquired, 0);
  screen.unmount();
});

test('landscape keeps one full media surface without an unavailable point cloud panel', () => {
  const screen = mount({ dev: false, dimensions: { width: 753, height: 471, fontScale: 1 } });
  const background = node => Object.assign({}, ...node.props.style).backgroundColor;
  assert.equal(background(screen.find('control-video-pane')), '#F9F9FB');
  assert.equal(screen.find('control-pointcloud-unavailable'), undefined);
  assert.doesNotMatch(screen.copy, /点云未接入/);
  screen.render({ video: { phase: 'receiving', id: 'camera' } });
  assert.equal(screen.find('control-pointcloud-unavailable'), undefined);
  assert.equal(screen.videoStage.surface, undefined);
  screen.render({ videoSurface: { type: 'FixtureVideo', props: {} } });
  assert.equal(screen.find('control-pointcloud-unavailable'), undefined);
  screen.render({ video: { phase: 'stalled', id: 'camera' } });
  assert.equal(screen.find('control-pointcloud-unavailable'), undefined);
  screen.unmount();
});

test('compact landscape keeps the stop visible and moves lease management into settings', () => {
  for (const dimensions of [{ width: 660, height: 430, fontScale: 1 }, { width: 753, height: 471, fontScale: 1.25 }]) {
    const screen = mount({ dev: false, dimensions });
    assert.ok(screen.find('control-action-stop'));
    assert.ok(screen.find('control-telemetry-battery'));
    assert.equal(screen.find('control-compact-telemetry'), undefined);
    screen.unmount();
  }
  const hardware = physicalFixture();
  const screen = mount({
    dev: false, dimensions: { width: 753, height: 471, fontScale: 1 },
    inputSource: 'physical', g20Controller: hardware.controller,
    controlSession: { label: '未连接', canAcquire: false, leaseActive: false, busy: false, onAcquire() { }, onRelease() { } }
  });
  screen.find('control-open-more').props.onPress(); screen.render();
  screen.find('control-settings-tab-连接与设备').props.onPress(); screen.render();
  assert.ok(screen.find('control-settings-hotspot-radar'));
  assert.equal(screen.find('control-lease'), undefined);
  assert.ok(screen.find('control-action-stop'));
  screen.unmount();
});

test('video HUD loss retires the old touch context and recovery does not replay it', () => {
  let sent = 0;
  const screen = mount({
    dev: false, dimensions: { width: 1250, height: 650, fontScale: 1 },
    ...capableProps(), connected: true, video: { phase: 'receiving', id: 'fixture-camera' },
    productionInput: { ready: true, onDrive() { sent++; }, onTurn() { sent++; }, onInterrupt() { } }
  });
  const held = screen.pair.left.onSample;
  held({ x: .2, y: -.2 }); assert.equal(sent, 1);
  screen.videoStage.onInterrupted();
  held({ x: .3, y: -.3 }); assert.equal(sent, 1);
  screen.render({ video: { phase: 'receiving', id: 'fixture-camera-reconnected' } });
  held({ x: .3, y: -.3 }); assert.equal(sent, 1);
  assert.equal(screen.pair.right.label, '转向');
  screen.unmount();
});

test('video HUD keeps an offline connection entry and three unknown metrics at narrow and wide sizes', () => {
  for (const dimensions of [{ width: 753, height: 471, fontScale: 1 }, { width: 1250, height: 650, fontScale: 1 }]) {
    let opened = 0;
    const screen = mount({ dev: false, dimensions, onOpenConnection() { opened++; } });
    assert.ok(screen.videoStage);
    assert.equal(screen.videoStage.presentation, undefined);
    for (const id of ['battery', 'signal']) assert.ok(screen.find(`control-telemetry-${id}`));
    assert.match(screen.copy, /未连接/);
    assert.match(screen.copy, /—/);
    assert.ok(screen.find('control-action-stop'));
    assert.ok(screen.find('control-action-stand'));
    assert.ok(screen.find('control-action-sit'));
    assert.equal(screen.find('control-motor-toggle'), undefined);
    screen.find('control-open-connection').props.onPress(); assert.equal(opened, 1);
    assert.equal(screen.pair.disabled, false);
    assert.equal(screen.pair.left.onSample, undefined);
    screen.unmount();
  }
});

test('video HUD omits speed and keeps only identified signal and battery sources', () => {
  const screen = mount({
    dev: false, dimensions: { width: 1250, height: 650, fontScale: 1 },
    runtimeState: {
      speed: { linearMps: .8, lateralMps: 0, yawRps: 0, source: 'command' },
      signal: { qualityPercent: 78, source: 'unknown' }, battery: { percent: null, voltageV: 48.1, source: 'unknown' },
    }
  });
  assert.equal(screen.find('control-telemetry-speed'), undefined);
  assert.doesNotMatch(screen.copy, /78%|48\.1\s*V/);
  screen.render({
    runtimeState: {
      speed: { linearMps: .2, lateralMps: 0, yawRps: 0, source: 'device' },
      signal: { qualityPercent: 71, source: 'controller' }, battery: { percent: null, voltageV: 48.1, source: 'device' },
    }
  });
  assert.equal(screen.find('control-telemetry-speed'), undefined);
  assert.match(screen.find('control-telemetry-signal').props.accessibilityLabel, /71%/); assert.doesNotMatch(screen.copy, /48\.1\s*V/);
  assert.equal(screen.pair.left.onSample, undefined, 'receiving telemetry is not an actuator permission');
  screen.unmount();
});

test('touch starts permission from a new press and stops only after both discs release', () => {
  let begins = 0, stops = 0;
  const screen = mount({
    dev: false, connected: true, canUseManualControl: false,
    productionInput: { ready: false, touchReady: true, onTouchBegin() { begins++; }, onDrive() { }, onTurn() { }, onInterrupt() { stops++; } },
    controlSession: { canAcquire: true, leaseActive: false, busy: false, onAcquire() { }, onRelease() { } }
  });
  assert.equal(screen.pair.disabled, false);
  assert.doesNotMatch(screen.copy, /启用控制/);
  const before = stops;
  screen.pair.left.onActiveChange(true); screen.render();
  screen.pair.right.onActiveChange(true); screen.render();
  assert.equal(begins, 1);
  screen.pair.left.onActiveChange(false); screen.render();
  assert.equal(stops, before);
  screen.pair.right.onActiveChange(false); screen.render();
  assert.equal(stops, before + 1);
  screen.pair.left.onActiveChange(true);
  assert.equal(begins, 2);
  screen.unmount();
});

test('touch release uses the neutral callback and blocked posture has a visible reason', () => {
  let ends = 0;
  const input = { ready: false, touchReady: true, onTouchBegin() { }, onTouchEnd() { ends++; }, onDrive() { }, onTurn() { }, onInterrupt() { } };
  const screen = mount({ dev: false, connected: true, canUseManualControl: false, productionInput: input });
  screen.pair.left.onActiveChange(true); screen.render();
  screen.pair.left.onActiveChange(false); screen.render();
  assert.equal(ends, 1);
  screen.render({ productionInput: { ...input, touchReady: false }, manualControlBlockedReason: '请先站立' });
  assert.equal(screen.pair.disabled, true);
  assert.match(screen.copy, /请先站立/);
  screen.unmount();
});

function expandHudModes(screen) {
  const toggle = screen.find('control-hud-mode-drawer-toggle');
  if (toggle && !toggle.props.accessibilityState?.expanded) {
    toggle.props.onPress();
    screen.render();
  }
}

function expandPrimaryDock(screen) {
  const toggle = screen.find('control-hud-primary-dock-toggle');
  if (toggle && toggle.props.accessibilityState?.expanded === false) {
    toggle.props.onPress();
    screen.render();
  }
}

function expandCameraDock(screen) {
  const toggle = screen.find('control-hud-camera-dock-toggle');
  if (toggle && toggle.props.accessibilityState?.expanded === false) {
    toggle.props.onPress();
    screen.render();
  }
}

function expandBottomDocks(screen) {
  expandPrimaryDock(screen);
  expandCameraDock(screen);
}

function selectLeftCategory(screen, category) {
  if (category === 'policy') {
    if (screen.find('control-hud-action-dock')) {
      screen.find('control-hud-category-action').props.onPress();
      screen.render();
    }
    return;
  }
  const dockId = category === 'posture'
    ? 'control-hud-posture-dock'
    : 'control-hud-action-dock';
  if (!screen.find(dockId) && screen.find(`control-hud-category-${category}`)) {
    screen.find(`control-hud-category-${category}`).props.onPress();
    screen.render();
  }
}

test('receiving landscape video renders G20 HUD controls and confirms eligible terrain changes', async () => {
  const terrainRuntime = {
    controlLink: 'connected', controlAuthority: 'held', posture: 'standing', motorState: 'enabled',
    deviceIdentity: 'bound-unverified', faultStatus: 'clear', inputSource: 'touch',
    speed: { linearMps: 0, lateralMps: 0, yawRps: 0, source: 'device' },
    signal: { qualityPercent: 72, latencyMs: 18, source: 'controller' },
    cellular: { connected: true, networkLabel: '5G', bars: 4, source: 'controller' },
    robotLinkLatencyMs: 24,
    currentPolicy: { id: 'flat', label: '平地模式', terrainModeId: 'flat' },
    policyCatalogStatus: 'synced',
    policyOptions: [
      { id: 'flat', label: '平地模式', terrainModeId: 'flat' },
      { id: 'stairs', label: '楼梯模式', terrainModeId: 'stairs' },
      { id: 'platform', label: '高台模式', terrainModeId: 'platform' },
    ],
    terrainMode: {
      current: 'flat', catalogStatus: 'synced', source: 'device',
      options: [
        { id: 'flat', label: '平地模式' },
        { id: 'stairs', label: '楼梯模式' },
        { id: 'platform', label: '高台模式' },
      ],
    },
  };
  const policies = [];
  const screen = mount({
    landscapeDocksExpanded: true,
    dev: true, dimensions: { width: 844, height: 390, fontScale: 1 }, allowInteractionPreview: true,
    connected: true, batteryPercent: 80, safetyLock: false,
    runtimeState: terrainRuntime,
    operationReadiness: { stand: { ready: true }, sit: { ready: true }, stop: { ready: true }, switchPolicy: { ready: true } },
    operationCallbacks: { stand() { }, sit() { }, stop() { }, switchPolicy(id) { policies.push(id); } },
  });
  const flat = style => Object.assign({}, ...(Array.isArray(style) ? style : [style]));
  const officialSize = Math.min(240, Math.floor(Math.min(844 * .18, 390 * .30) / 1.42));
  assert.ok(screen.find('control-landscape-hud'));
  assert.equal(screen.find('control-action-dock'), undefined);
  assert.equal(screen.videoStage, undefined);
  assert.ok(screen.find('control-hud-video-empty'));
  assert.match(screen.copy, /等待画面/);
  assert.ok(screen.find('control-hud-status-bar'));
  assert.ok(screen.find('control-hud-stop'));
  assert.ok(screen.find('control-hud-mode-header'));
  assert.ok(screen.find('control-hud-open-status'));
  assert.equal(screen.find('control-hud-fault-badge'), undefined);
  assert.ok(screen.find('control-hud-cellular'));
  assert.ok(screen.find('control-hud-robot-signal'));
  assert.ok(screen.find('control-hud-wifi-signal'));
  assert.match(screen.copy, /5G/);
  assert.match(screen.copy, /24ms/);
  assert.match(screen.copy, /72%/);
  assert.equal(flat(screen.find('control-video-backdrop').props.style).backgroundColor, 'transparent');
  assert.equal(screen.pair.variant, 'glass');
  assert.equal(screen.pair.floating, true);
  assert.equal(screen.pair.size, officialSize);
  assert.ok(screen.pair.layout);
  const stickFrame = flat(screen.find('control-immersive-sticks').props.style);
  assert.ok(stickFrame.top > 0 && stickFrame.bottom > 0 && stickFrame.top + stickFrame.bottom < 390);
  assert.equal(stickFrame.left, 16); assert.equal(stickFrame.right, 16);
  assert.equal(screen.pair.right.axis, 'x');
  assert.equal(screen.pair.left.axis, 'xy');
  assert.match(screen.copy, /THUNDER-01/); assert.match(screen.copy, /已连接/);
  assert.equal(screen.find('control-hud-local-control'), undefined, 'Redundant local-control tag is removed from driving HUD');
  assert.equal(screen.find('control-hud-unlocked'), undefined, 'Redundant unlocked tag is removed from driving HUD');
  assert.match(screen.find('control-hud-battery-bar').props.children ? screen.copy : '', /80%/);
  expandHudModes(screen);
  assert.ok(screen.find('control-hud-terrain-capsule-flat'));
  assert.match(screen.copy, /平地/);
  assert.match(screen.copy, /楼梯/);
  assert.match(screen.copy, /高台/);
  assert.equal(screen.find('control-hud-terrain-capsule-stairs').props.disabled, false);

  assert.equal(screen.find('control-hud-quick-stand').props.accessibilityState.selected, true);
  assert.match(screen.copy, /坐下/);
  assert.equal(screen.find('control-hud-posture-recover'), undefined);

  selectLeftCategory(screen, 'action');
  assert.equal(screen.find('control-hud-hero-speed'), undefined, 'Action Studio hides top-left telemetry for clean focus');
  assert.ok(screen.find('control-hud-basic-action-walk'));
  assert.equal(screen.find('control-hud-basic-action-step'), undefined);
  assert.equal(screen.find('control-hud-basic-action-wave'), undefined);
  selectLeftCategory(screen, 'policy');
  assert.ok(screen.find('control-hud-hero-speed'));

  assert.equal(screen.find('control-hud-lidar'), undefined);
  assert.equal(screen.find('control-hud-map'), undefined);
  assert.doesNotMatch(screen.copy, /点云未接入/);
  assert.match(screen.find('control-hud-settings').props.accessibilityLabel, /设置/);
  assert.doesNotMatch(screen.copy, /躺下|跤下|蹬下|趾下|无画面|机身高度|抬腿高度|机身温度|电机温度|握手|伸懒腰/);

  screen.render({ video: { id: 'preview-camera', phase: 'receiving' }, videoSurface: 'plate' });
  assert.ok(screen.videoStage);
  assert.equal(screen.find('control-hud-video-empty'), undefined);
  assert.equal(screen.videoStage.presentation.phase, 'receiving');
  assert.equal(screen.pair.size, officialSize);
  assert.equal(flat(screen.find('control-immersive-sticks').props.style).bottom, stickFrame.bottom);
  const beforeFold = flat(screen.find('control-immersive-sticks').props.style);

  // Redundant bottom-right dashboard chevron & legacy joint popovers are removed (unified inside 设备状态).
  assert.equal(screen.find('control-hud-dashboard-expanded'), undefined);
  assert.equal(screen.find('control-hud-dashboard-collapsed'), undefined);
  assert.equal(screen.find('control-hud-dashboard-toggle'), undefined);
  assert.ok(screen.find('control-hud-stop'));
  assert.ok(screen.find('control-hud-settings'));
  assert.ok(screen.videoStage);
  assert.equal(screen.pair.size, officialSize);
  assert.deepEqual(flat(screen.find('control-immersive-sticks').props.style), beforeFold);

  screen.render({ video: undefined, videoSurface: undefined, runtimeState: { ...terrainRuntime, speed: { linearMps: 0.4, lateralMps: 0, yawRps: 0, source: 'device' } } });
  selectLeftCategory(screen, 'policy');
  assert.equal(screen.find('control-hud-terrain-capsule-stairs').props.disabled, true);
  assert.match(screen.find('control-hud-terrain-capsule-stairs').props.accessibilityHint, /行走中不可切换/);
  assert.deepEqual(policies, []);
  screen.render({ safetyLock: true, runtimeState: { ...terrainRuntime, controlAuthority: 'not-held' } });
  assert.equal(screen.find('control-hud-unlocked'), undefined);
  assert.equal(screen.find('control-hud-local-control'), undefined);
  screen.render({ safetyLock: false, runtimeState: terrainRuntime });
  selectLeftCategory(screen, 'policy');
  expandHudModes(screen);
  screen.find('control-hud-terrain-capsule-stairs').props.onPress();
  await screen.settle();
  assert.deepEqual(policies, ['stairs'], 'Row 3 HUD terrain capsules switch immediately on 1 tap without modal confirmation');
  assert.equal(screen.find('control-immersive-confirm'), undefined);
  screen.unmount();
});

test('landscape settings stay open when the hidden joystick frame reports a new size', () => {
  const screen = mount({ dev: false, dimensions: { width: 844, height: 390, fontScale: 1 }, landscapeDocksExpanded: true });
  const reportStickArea = (width, height) => {
    screen.find('control-immersive-sticks').props.onLayout({ nativeEvent: { layout: { width, height } } });
    screen.render();
  };
  reportStickArea(828, 180);
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  assert.ok(screen.find('control-settings-page-操控'));
  reportStickArea(844, 220);
  assert.ok(screen.find('control-settings-page-操控'));
  assert.equal(screen.pair.disabled, true);
  screen.find('control-close-settings').props.onPress();
  screen.render();
  assert.ok(screen.find('control-landscape-hud'));
  screen.unmount();
});

test('connected landscape stand, sit, and stop call the live operation callbacks', async () => {
  const calls = [];
  const runtime = { controlLink: 'connected', controlAuthority: 'held', motorState: 'enabled', posture: 'sitting' };
  const screen = mount({
    landscapeDocksExpanded: true,
    dev: false, dimensions: { width: 844, height: 390, fontScale: 1 }, connected: true,
    runtimeState: runtime,
    operationReadiness: {
      stand: { ready: true },
      sit: { ready: false, blockedReason: '电机须已使能，且机器狗当前已站立' },
      stop: { ready: true },
    },
    operationCallbacks: {
      stand: async () => { calls.push('stand'); },
      sit: async () => { calls.push('sit'); },
      stop: async () => { calls.push('stop'); },
    },
  });
  screen.find('control-hud-stop').props.onPress();
  await screen.settle();
  assert.deepEqual(calls, ['stop']);
  assert.match(screen.copy, /请求已接受/);
  screen.find('control-hud-quick-stand').props.onPress();
  await screen.settle();
  assert.deepEqual(calls, ['stop', 'stand']);
  screen.render({
    runtimeState: { ...runtime, posture: 'standing' },
    operationReadiness: {
      stand: { ready: false, blockedReason: '电机须已使能，行走后请先停止并释放控制；站立或切换中不可起立' },
      sit: { ready: true },
      stop: { ready: true },
    },
  });
  screen.find('control-hud-quick-sit').props.onPress();
  await screen.settle();
  assert.deepEqual(calls, ['stop', 'stand', 'sit']);
  assert.equal(screen.find('control-hud-posture-recover'), undefined);
  assert.equal([...screen.copy].some(ch => ch.codePointAt(0) === 0x8DBA), false);
  assert.doesNotMatch(screen.copy, /躺下|蹬下|趿下/);
  screen.render({ operationReadiness: { stand: { ready: false, blockedReason: '尚未取得控制权' }, sit: { ready: false, blockedReason: '尚未取得控制权' }, stop: { ready: false, blockedReason: '尚未取得控制权' } } });
  assert.equal(screen.find('control-hud-stop').props.disabled, true);
  assert.equal(calls.length, 3);
  screen.unmount();
});

test('landscape emergency stop still sends while a posture command is in flight', async () => {
  const calls = [];
  let finishSit;
  const screen = mount({
    landscapeDocksExpanded: true,
    dev: false, dimensions: { width: 844, height: 390, fontScale: 1 }, connected: true,
    runtimeState: { controlLink: 'connected', controlAuthority: 'held', motorState: 'enabled', posture: 'standing' },
    operationReadiness: { sit: { ready: true }, stop: { ready: true } },
    operationCallbacks: {
      sit: () => { calls.push('sit'); return new Promise(resolve => { finishSit = resolve; }); },
      stop: async () => { calls.push('stop'); },
    },
  });
  screen.find('control-hud-quick-sit').props.onPress();
  screen.render();
  assert.deepEqual(calls, ['sit']);
  assert.equal(screen.find('control-hud-stop').props.disabled, false);
  screen.find('control-hud-stop').props.onPress();
  await screen.settle();
  assert.deepEqual(calls, ['sit', 'stop']);
  finishSit();
  await screen.settle();
  assert.equal(calls.length, 2);
  screen.unmount();
});

const recoveryProfile = {
  current: 'flat', available: ['flat'], descriptions: [''], currentDescription: '',
  modeCapabilities: [{ id: 'recovery', kind: 'recovery-action', label: '摔倒恢复', available: true, unavailableReason: '' }],
};
function recoveryStatus(patch = {}) {
  return {
    service: 'ready', phase: 'absent', sessionSelected: false, modelConfigured: true, enableSequenceVerified: true,
    stableStand: false, locomotionAvailable: false, activeModeId: null, reason: 'none', detail: '',
    heartbeatFresh: null, heartbeatError: null, ...patch,
  };
}

test('two-step inline confirmation starts recovery without separate modal/panel and requires explicit exit on stable stand', async () => {
  const commands = [];
  const policies = [];
  const standing = { controlLink: 'connected', controlAuthority: 'held', posture: 'standing', motorState: 'enabled', speed: { linearMps: 0, lateralMps: 0, yawRps: 0, source: 'device' } };
  const onCommand = async command => {
    commands.push(command);
    if (command === 'enter') return recoveryStatus({ phase: 'selected', sessionSelected: true, heartbeatFresh: true });
    if (command === 'enable') return recoveryStatus({ phase: 'enabled', sessionSelected: true, heartbeatFresh: true });
    if (command === 'start') return recoveryStatus({ phase: 'getting-up', sessionSelected: true, heartbeatFresh: true });
    if (command === 'cancel') return recoveryStatus();
    if (command === 'exit') return recoveryStatus({ stableStand: true, locomotionAvailable: true });
    throw new Error(command);
  };
  const recovery = { status: recoveryStatus(), profile: recoveryProfile, onCommand };
  const screen = mount({
    dev: false, dimensions: { width: 844, height: 390, fontScale: 1 }, connected: true,
    runtimeState: standing,
    operationCallbacks: { stand() { }, sit() { }, stop() { }, switchPolicy(id) { policies.push(id); } },
    recovery,
  });
  assert.deepEqual(commands, [], 'opening the control screen must not enter recovery');
  const dock = () => screen.find('control-hud-posture-recover');
  assert.equal(dock().props.disabled, false);
  assert.equal(dock().props.accessibilityLabel, '摔倒恢复');
  assert.equal(screen.find('control-recovery-panel'), undefined, 'no separate floating recovery panel');
  assert.doesNotMatch(screen.copy, /进入恢复|使能恢复|摔倒起立|退出并回到运动/);
  // P0-02: First tap arms in-place 2-step confirmation (0 wire commands, no separate modal/panel); 3s timeout resets.
  dock().props.onPress();
  await screen.settle();
  assert.equal(screen.find('control-recovery-confirm-submit'), undefined, 'no separate confirmation modal');
  assert.equal(screen.find('control-recovery-panel'), undefined, 'no separate recovery overlay');
  assert.equal(dock().props.accessibilityLabel, '确认恢复');
  assert.deepEqual(commands, [], 'first tap must only arm two-step confirmation');
  screen.advance(3_100);
  await screen.settle();
  assert.equal(dock().props.accessibilityLabel, '摔倒恢复', '3s timeout must disarm recovery confirmation');
  // Re-arm and confirm within 3s -> dispatches enter -> enable -> start.
  dock().props.onPress();
  await screen.settle();
  assert.equal(dock().props.accessibilityLabel, '确认恢复');
  dock().props.onPress();
  await screen.settle();
  assert.deepEqual(commands, ['enter', 'enable', 'start']);
  assert.deepEqual(policies, []);
  screen.render({ recovery: { ...recovery, status: recoveryStatus({ phase: 'getting-up', sessionSelected: true, heartbeatFresh: true }) } });
  assert.equal(dock().props.accessibilityLabel, '取消恢复');
  assert.equal(dock().props.disabled, false);
  dock().props.onPress();
  await screen.settle();
  assert.deepEqual(commands, ['enter', 'enable', 'start', 'cancel']);
  // P0-02: Reaching stable-stand MUST NOT auto-call Exit (prevents power-cut drop on older firmware); operator taps explicitly.
  screen.render({ recovery: { ...recovery, status: recoveryStatus({ phase: 'stable-stand', sessionSelected: true, stableStand: true, locomotionAvailable: true, heartbeatFresh: true }) } });
  await screen.settle();
  assert.deepEqual(commands, ['enter', 'enable', 'start', 'cancel'], 'stable-stand must never auto-dispatch exit');
  assert.equal(dock().props.disabled, false);
  dock().props.onPress();
  await screen.settle();
  assert.deepEqual(commands.at(-1), 'exit');
  assert.deepEqual(policies, []);
  screen.render({ recovery: { ...recovery, status: recoveryStatus({ modelConfigured: false }) }, runtimeState: standing });
  assert.equal(dock().props.disabled, true);
  assert.match(dock().props.accessibilityHint, /模型尚未配置/);
  assert.doesNotMatch(screen.copy, /模型尚未配置/, 'blocked reasons stay in the hint, not as a floating card');
  screen.render({ recovery: { ...recovery, status: recoveryStatus() }, runtimeState: { ...standing, speed: { linearMps: 0.4, lateralMps: 0, yawRps: 0, source: 'device' } } });
  assert.equal(dock().props.disabled, true);
  assert.match(dock().props.accessibilityHint, /行走中不可切换/);
  screen.render({ recovery: { ...recovery, status: recoveryStatus({ enableSequenceVerified: false }) }, runtimeState: standing });
  assert.equal(dock().props.disabled, true);
  assert.match(dock().props.accessibilityHint, /使能顺序尚未核验/);
  assert.equal([...screen.copy].some(char => char.codePointAt(0) === 0x8DBA), false);
  screen.unmount();
});

test('portrait recovery triggers inline with two-step confirmation without opening a separate page or card', async () => {
  const standing = { controlLink: 'connected', controlAuthority: 'held', posture: 'sitting', motorState: 'disabled', speed: { linearMps: 0, lateralMps: 0, yawRps: 0, source: 'device' } };
  const calls = [];
  const screen = mount({
    landscapeDocksExpanded: true,
    dev: false, connected: true, runtimeState: standing,
    recovery: {
      status: recoveryStatus(),
      profile: recoveryProfile,
      onCommand: async command => {
        calls.push(command);
        if (command === 'enter') return recoveryStatus({ phase: 'selected', sessionSelected: true, heartbeatFresh: true });
        if (command === 'enable') return recoveryStatus({ phase: 'enabled', sessionSelected: true, heartbeatFresh: true });
        return recoveryStatus({ phase: 'getting-up', sessionSelected: true, heartbeatFresh: true });
      },
    },
  });
  assert.equal(screen.find('control-recovery-panel'), undefined, 'portrait must not show separate recovery card');
  assert.equal(screen.find('control-gesture-library'), undefined);
  const inlineBtn = () => screen.find('control-terrain-mode-recovery');
  assert.equal(inlineBtn().props.disabled, false);
  assert.equal(inlineBtn().props.accessibilityLabel, '摔倒恢复');
  inlineBtn().props.onPress();
  await screen.settle();
  assert.equal(inlineBtn().props.accessibilityLabel, '确认恢复');
  assert.deepEqual(calls, [], 'first tap in portrait must only arm confirmation');
  inlineBtn().props.onPress();
  await screen.settle();
  assert.equal(screen.find('control-gesture-library'), undefined, 'tapping must not open a separate recovery page');
  assert.deepEqual(calls, ['enter', 'enable', 'start']);
  screen.unmount();
  const closed = mount({ landscapeDocksExpanded: true, dev: false, dimensions: { width: 844, height: 390, fontScale: 1 }, connected: true, runtimeState: standing });
  assert.equal(closed.find('control-hud-posture-recover'), undefined);
  closed.unmount();
});

test('HUD status badges stay conditional and truthful across fault, cellular, robot link, and WiFi', () => {
  const jointsWithFault = [
    { id: '3', label: '前左髋', online: true, positionDeg: 80, temperatureC: 84, fault: 'active', errors: [7], source: 'device' },
    { id: '4', label: '前左大腿', online: true, positionDeg: 120, temperatureC: 68, fault: 'clear', errors: [], source: 'device' },
  ];
  const screen = mount({ landscapeDocksExpanded: true, dev: false, dimensions: { width: 844, height: 390, fontScale: 1 } });
  // Disconnected: fault badge, cellular, robot link, and WiFi badges remain hidden.
  assert.equal(screen.find('control-hud-fault-badge'), undefined);
  assert.equal(screen.find('control-hud-cellular'), undefined);
  assert.equal(screen.find('control-hud-robot-signal'), undefined);
  assert.equal(screen.find('control-hud-wifi-signal'), undefined);
  assert.doesNotMatch(screen.copy, /67%|18\.08 KM|900ms/);

  screen.render({
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      faultStatus: 'active',
      faultSummary: '前左髋电机过温',
      cellular: { connected: true, networkLabel: '5G', bars: 3, source: 'controller' },
      signal: { qualityPercent: 86, latencyMs: 14, source: 'controller' },
      robotLinkLatencyMs: 14,
      joints: jointsWithFault,
    },
  });
  assert.ok(screen.find('control-hud-fault-badge'));
  assert.ok(screen.find('control-hud-cellular'));
  assert.ok(screen.find('control-hud-robot-signal'));
  assert.ok(screen.find('control-hud-wifi-signal'));
  screen.find('control-hud-fault-badge').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-fault-panel'));
  assert.match(screen.copy, /异常列表/);
  assert.match(screen.copy, /电机过温保护/);
  assert.match(screen.copy, /驱动过流/);
  assert.match(screen.copy, /前左髋/);
  screen.find('control-hud-fault-panel-close').props.onPress();
  screen.render();
  assert.equal(screen.find('control-hud-fault-panel'), undefined);
  screen.unmount();
});

test('HUD speed limiter scales manual drive and turn proportionally and L1 toggles joint panels', () => {
  const sent = [];
  const hardware = physicalFixture();
  const joints = [
    { id: '3', label: '前左髋', online: true, positionDeg: 80, temperatureC: 38, fault: 'clear', errors: [], source: 'device' },
    { id: '4', label: '前左大腿', online: true, positionDeg: 120, temperatureC: 71, fault: 'clear', errors: [], source: 'device' },
    { id: '5', label: '前左小腿', online: true, positionDeg: 117, temperatureC: 88, fault: 'active', errors: [2], source: 'device' },
    { id: '13', label: '前左足轮', online: true, velocityRps: 3.01, temperatureC: 44, fault: 'clear', errors: [], source: 'device' },
    { id: '0', label: '前右髋', online: true, positionDeg: 45, temperatureC: 40, fault: 'clear', errors: [], source: 'device' },
  ];
  const screen = mount({
    landscapeDocksExpanded: true,
    dev: false,
    dimensions: { width: 844, height: 390, fontScale: 1 },
    ...capableProps(),
    g20Controller: hardware.controller,
    runtimeState: { controlLink: 'connected', controlAuthority: 'held', posture: 'standing', motorState: 'enabled', joints },
    productionInput: {
      ready: true,
      onDrive(value) { sent.push(['drive', value]); },
      onTurn(value) { sent.push(['turn', value]); },
      onSticks(drive, turn) { sent.push(['sticks', drive, turn]); },
      onInterrupt() { },
    },
  });

  // Expand speed limit slider (⑱) and decrease from 100% to 80%.
  screen.find('control-hud-speed-limit-toggle').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-speed-limit-bar'));
  screen.find('control-hud-speed-limit-dec').props.onPress();
  screen.render();
  screen.find('control-hud-speed-limit-dec').props.onPress();
  screen.render();
  assert.match(screen.copy, /80%/);
  screen.pair.left.onSample({ x: 0.5, y: -1 });
  screen.pair.right.onSample({ x: 0.5, y: 0 });
  assert.ok(Math.abs(sent[0][1].y + 0.8) < 1e-6);
  assert.ok(Math.abs(sent[1][1].x - 0.4) < 1e-6);

  // Legacy separate joint temp/params popovers are retired in favor of the unified Status Bento card.
  assert.equal(screen.find('control-hud-joint-params-toggle'), undefined);
  assert.equal(screen.find('control-hud-joint-temp-toggle'), undefined);
  assert.equal(screen.find('control-hud-joint-params-panel'), undefined);
  assert.equal(screen.find('control-hud-joint-temp-panel'), undefined);

  // Toggle dual wide-angle camera + PiP swap (㉑, ㉒, ㉘).
  assert.equal(screen.find('control-hud-pip-window'), undefined);
  screen.find('control-hud-camera-count-toggle').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-pip-window'));
  screen.find('control-hud-pip-window').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-rear-video-empty'));
  screen.find('control-hud-camera-swap').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-video-empty'));

  // Physical G20 L1 shortcut (`toggleJointParams`) toggles the unified Status Bento card cleanly without top-bar overlap.
  screen.render({ inputSource: 'physical' });
  hardware.sample();
  hardware.sample({ pressed: ['toggleJointParams'] });
  screen.render();
  const statusOverlay = screen.find('control-status-overlay');
  assert.ok(statusOverlay, 'G20 L1 should open the unified floating Status Bento overlay');
  const overlayStyle = Object.assign({}, ...[statusOverlay.props.style].flat(Infinity).filter(Boolean));
  assert.ok(overlayStyle.top >= 44, `floating status overlay must clear top bar cleanly, got top=${overlayStyle.top}`);
  assert.equal(overlayStyle.overflow, 'hidden');
  assert.ok(screen.find('status-bento-card'));
  hardware.sample();
  hardware.sample({ pressed: ['toggleJointParams'] });
  screen.render();
  assert.equal(screen.find('control-status-overlay'), undefined);
  screen.unmount();
});

test('landscape HUD motor power button displays explicit label and confirms enable/disable', async () => {
  const calls = [];
  const screen = mount({
    landscapeDocksExpanded: true,
    dev: true,
    dimensions: { width: 844, height: 390, fontScale: 1 },
    connected: true,
    runtimeState: { controlLink: 'connected', controlAuthority: 'not-held', motorState: 'disabled', posture: 'sitting' },
    operationReadiness: {
      enableMotor: { ready: true },
      disableMotor: { ready: true },
      stand: { ready: false, blockedReason: '电机须已使能' },
      stop: { ready: true },
    },
    operationCallbacks: {
      enableMotor: async () => { calls.push('enable'); },
      disableMotor: async () => { calls.push('disable'); },
      stand: async () => { calls.push('stand'); },
      stop: async () => { calls.push('stop'); },
    },
  });
  const powerBtn = () => screen.find('control-hud-motor-power');
  assert.ok(powerBtn());
  assert.equal(powerBtn().props.disabled, false);
  assert.equal(powerBtn().props.accessibilityLabel, '使能电机');
  assert.equal(powerBtn().props.accessibilityState.checked, false);
  assert.match(screen.copy, /使能/);

  powerBtn().props.onPress();
  screen.render();
  assert.deepEqual(calls, [], 'motor power trigger still requires confirmation');
  assert.ok(screen.find('control-immersive-confirm'));
  screen.find('control-immersive-confirm').props.onPress();
  await screen.settle();
  assert.deepEqual(calls, ['enable']);

  screen.render({
    runtimeState: { controlLink: 'connected', controlAuthority: 'not-held', motorState: 'enabled', posture: 'sitting' },
  });
  assert.equal(powerBtn().props.accessibilityLabel, '失能电机');
  assert.equal(powerBtn().props.accessibilityState.checked, true);
  assert.match(screen.copy, /失能/);
  screen.unmount();
});

test('G20 camera HUD settings overlay keeps live video HUD mounted, updates HUD preferences, and preserves emergency stop', async () => {
  let stops = 0;
  const screen = mount({
    landscapeDocksExpanded: true,
    dev: false,
    dimensions: { width: 844, height: 390, fontScale: 1 },
    video: { id: 'sim-front', phase: 'receiving' },
    videoSurface: 'plate',
    connected: true,
    runtimeState: { controlLink: 'connected', controlAuthority: 'held', posture: 'standing', motorState: 'enabled' },
    operationReadiness: { stop: { ready: true } },
    operationCallbacks: { stop: async () => { stops++; } },
  });

  assert.ok(screen.find('control-landscape-hud'));
  assert.equal(screen.videoStage.presentation.phase, 'receiving');

  screen.find('control-hud-settings').props.onPress();
  screen.render();

  // Live video HUD remains mounted underneath the frosted dark console while sticks stay locked.
  assert.ok(screen.find('control-landscape-hud'));
  assert.equal(screen.videoStage.presentation.phase, 'receiving');
  assert.ok(screen.find('control-settings-menu'));
  assert.ok(screen.find('control-settings-page-操控'));
  assert.equal(screen.pair.disabled, true);

  // Speed limit preset updates inside 操控 tab.
  screen.find('control-setting-speed-preset-60').props.onPress();
  screen.render();
  assert.equal(screen.find('control-setting-speed-value').props.children, '60%');

  // Switch to 图传与音频 tab and toggle dual camera + primary swap + standby scene picker.
  screen.find('control-settings-tab-图传与音频').props.onPress();
  screen.render();
  assert.ok(screen.find('control-settings-page-图传与音频'));
  assert.ok(screen.find('control-settings-standby-scene-picker'));
  screen.find('control-setting-scene-gallery').props.onPress();
  screen.render();
  screen.find('control-setting-dual-camera').props.onPress();
  screen.render();
  screen.find('control-setting-camera-swap').props.onPress();
  screen.render();

  // Switch to 连接与设备 tab and verify redundant 控制权与终端 group is omitted.
  screen.find('control-settings-tab-连接与设备').props.onPress();
  screen.render();
  assert.ok(screen.find('control-settings-page-连接与设备'));
  assert.ok(screen.find('control-settings-hotspot-radar'));
  assert.equal(screen.find('control-setting-hud-dashboard'), undefined);

  // Emergency stop in the top HUD bar remains live while settings is open and closes the overlay immediately.
  screen.find('control-hud-stop').props.onPress();
  await screen.settle();
  assert.equal(stops, 1);
  assert.equal(screen.find('control-settings-menu'), undefined);
  assert.ok(screen.find('control-landscape-hud'));
  assert.ok(screen.find('control-hud-pip-window'));
  assert.match(screen.find('control-hud-speed-limit-toggle').props.accessibilityLabel, /60%/);
  screen.unmount();
});

test('landscape HUD capture and recording fail closed without receiving stream and auto-save on backgrounding', async () => {
  const captured = [];
  let recordSeq = 0;
  const stopEvents = [];
  const fakeAdapter = {
    supported: true,
    storageTargetLabel: '系统相册 Pictures/Movies/DOSO',
    async capturePhoto(input) {
      captured.push(input);
      return {
        fileName: `DOSO_SNAP_test_${input.camera}.jpg`,
        width: 1920,
        height: 1080,
        bytes: 4096,
        locationLabel: '系统相册 Pictures/DOSO',
      };
    },
    async startRecording(input) {
      const id = ++recordSeq;
      const fileName = `DOSO_REC_test_${id}_${input.camera}.mp4`;
      return {
        fileName,
        mimeType: 'video/mp4',
        async stop() {
          stopEvents.push(fileName);
          return {
            fileName,
            durationMs: 1200,
            bytes: 8192,
            mimeType: 'video/mp4',
            locationLabel: '系统相册 Movies/DOSO',
          };
        },
        async cancel() {
          stopEvents.push(`cancel:${fileName}`);
        },
      };
    },
  };

  // 1. Disconnected / unconfigured stream fails closed on tap.
  const screen = mount({
    landscapeDocksExpanded: true,
    dev: false,
    dimensions: { width: 844, height: 390, fontScale: 1 },
    mediaCaptureAdapter: fakeAdapter,
  });
  screen.find('control-hud-photo-capture').props.onPress();
  await screen.settle();
  assert.match(screen.find('control-hud-notice').props.children.props.children, /暂无可抓拍/);
  screen.find('control-hud-record-toggle').props.onPress();
  await screen.settle();
  assert.match(screen.find('control-hud-notice').props.children.props.children, /暂无可录制/);
  assert.equal(captured.length, 0);

  // 2. Receiving front stream enables snapshot and recording.
  const frontStream = { id: 'front-live-stream' };
  const rearStream = { id: 'rear-live-stream' };
  screen.render({
    video: { id: 'sim-front', phase: 'receiving' },
    videoSurface: 'front-plate',
    videoStream: frontStream,
    videoRotation: 90,
    rearVideo: { id: 'sim-rear', phase: 'receiving' },
    rearVideoSurface: 'rear-plate',
    rearVideoStream: rearStream,
    rearVideoRotation: 0,
  });

  screen.find('control-hud-photo-capture').props.onPress();
  await screen.settle();
  assert.equal(captured.length, 1);
  assert.equal(captured[0].camera, 'front');
  assert.equal(captured[0].stream, frontStream);
  assert.equal(captured[0].rotation, 90);
  assert.match(screen.find('control-hud-notice').props.children.props.children, /DOSO_SNAP_test_front\.jpg/);

  screen.find('control-hud-record-toggle').props.onPress();
  await screen.settle();
  assert.ok(screen.find('control-hud-recording-badge'));
  assert.equal(screen.find('control-hud-record-toggle').props.accessibilityState.selected, true);

  screen.advance(1000);
  screen.advance(1000);
  assert.match(JSON.stringify(screen.find('control-hud-recording-badge')), /REC 00:02/);

  // Settings -> 图传与音频 tab shows live status, storage location, and quick controls with interactive auto-recording toggle.
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  screen.find('control-settings-tab-图传与音频').props.onPress();
  screen.render();
  assert.ok(screen.find('control-setting-recording'));
  assert.ok(screen.find('control-setting-record-toggle'));
  assert.match(screen.copy, /DOSO_SNAP_test_front\.jpg/);

  screen.find('control-setting-record-toggle').props.onPress();
  await screen.settle();
  assert.deepEqual(stopEvents, ['DOSO_REC_test_1_front.mp4']);
  assert.equal(screen.find('control-hud-recording-badge'), undefined);

  // Switching to rear camera captures rear stream, and app backgrounding auto-saves active recording.
  screen.find('control-close-settings').props.onPress();
  screen.render();
  screen.find('control-hud-camera-swap').props.onPress();
  screen.render();
  screen.find('control-hud-record-toggle').props.onPress();
  await screen.settle();
  assert.ok(screen.find('control-hud-recording-badge'));

  screen.background('background');
  await screen.settle();
  assert.deepEqual(stopEvents, ['DOSO_REC_test_1_front.mp4', 'DOSO_REC_test_2_rear.mp4']);
  assert.equal(screen.find('control-hud-recording-badge'), undefined);
  screen.unmount();
});

test('landscape and settings gesture decks group 35 gestures, toggle single-instance GIF preview, and guard standing-only execution', async () => {
  const gestureIndex = JSON.parse(readFileSync(new URL('../gesture/index.json', import.meta.url), 'utf8'));
  const catalog = gestureIndex.gestures.map(item => ({
    name: item.name,
    description: item.description,
    durationMs: item.duration_ms,
  }));
  assert.equal(catalog.length, 35);

  const played = [];
  const screen = mount({
    landscapeDocksExpanded: true,
    dev: false,
    dimensions: { width: 844, height: 390, fontScale: 1 },
    video: { id: 'sim-front', phase: 'receiving' },
    videoSurface: 'plate',
    connected: true,
    runtimeState: { controlLink: 'connected', controlAuthority: 'not-held', posture: 'sitting', motorState: 'enabled' },
    onListGestures: async () => catalog,
    operationReadiness: {
      playGesture: { ready: false, blockedReason: '请先站立' },
      stop: { ready: true },
    },
    operationCallbacks: {
      playGesture: async name => { played.push(name); },
      stop: async () => { },
    },
  });
  await screen.settle();

  selectLeftCategory(screen, 'action');
  assert.ok(screen.find('control-hud-gesture-deck'));
  assert.ok(screen.find('control-hud-gesture-cat-all'));
  assert.ok(screen.find('control-hud-gesture-cat-social'));
  assert.ok(screen.find('control-hud-gesture-cat-observe'));
  assert.ok(screen.find('control-hud-gesture-cat-rhythm'));
  assert.ok(screen.find('control-hud-gesture-cat-stage'));

  // Only one preview Image is mounted in the inspector at any time.
  assert.ok(screen.find('control-hud-gesture-preview-image'));
  assert.equal(screen.find('control-hud-gesture-execute').props.disabled, true, 'grounded/non-standing blocks execution');
  assert.match(screen.copy, /请先站立/);

  // Filter to social category and select flip_play_bow (no duration seconds shown on Action Studio cards).
  screen.find('control-hud-gesture-cat-social').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-gesture-flip_play_bow'));
  assert.equal(screen.find('control-hud-gesture-stand_idle'), undefined);
  screen.find('control-hud-gesture-flip_play_bow').props.onPress();
  screen.render();
  assert.deepEqual(played, [], 'selecting a gesture previews it without accidental execution');
  assert.deepEqual(screen.find('control-hud-gesture-preview-image').props.source, { uri: 'asset://gestures/flip_play_bow.gif' });
  assert.doesNotMatch(screen.copy, /16\.0s/);
  assert.match(screen.copy, /执行「玩耍深鞠躬（长版）」/);

  // Toggle GIF preview off and back on.
  screen.find('control-hud-gesture-gif-toggle').props.onPress();
  screen.render();
  assert.equal(screen.find('control-hud-gesture-preview-image'), undefined);
  screen.find('control-hud-gesture-gif-toggle').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-gesture-preview-image'));

  // Transition robot to Standing -> execute dispatches PlayGesture('flip_play_bow').
  screen.render({
    runtimeState: { controlLink: 'connected', controlAuthority: 'not-held', posture: 'standing', motorState: 'enabled' },
    operationReadiness: {
      playGesture: { ready: true },
      stop: { ready: true },
    },
  });
  assert.equal(screen.find('control-hud-gesture-execute').props.disabled, false);
  screen.find('control-hud-gesture-execute').props.onPress();
  await screen.settle();
  assert.deepEqual(played, ['flip_play_bow']);

  // Settings -> 机器狗维护 tab shares the same categorized deck and executes cleanly.
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  screen.find('control-settings-tab-机器狗维护').props.onPress();
  screen.render();
  assert.ok(screen.find('control-settings-gesture-list'));
  assert.ok(screen.find('control-settings-gesture-preview-image'));
  screen.find('control-settings-gesture-cat-stage').props.onPress();
  screen.render();
  screen.find('control-settings-gesture-dance').props.onPress();
  screen.render();
  screen.find('control-settings-gesture-execute').props.onPress();
  await screen.settle();
  assert.deepEqual(played, ['flip_play_bow', 'dance']);
  screen.unmount();
});

test('1-click HUD voice dialogue connects to LingTu conversation API, enforces popover mutual exclusion, and handles replies and approvals', async () => {
  const apiCalls = [];
  let turnCompleted = false;
  let approvalState = 'pending';

  const voiceFetch = async (url, init = {}) => {
    const parsed = new URL(url);
    apiCalls.push({ method: init.method ?? 'GET', path: parsed.pathname + parsed.search, body: init.body ? JSON.parse(init.body) : null });

    if (parsed.pathname === '/api/v1/agent/options') {
      return { status: 200, json: async () => ({ available: true, default_model: 'kimi-k2.5' }) };
    }
    if (parsed.pathname === '/api/v1/agent/conversations' && init.method === 'POST') {
      return { status: 201, json: async () => ({ conversation_id: 'conv_dog_01' }) };
    }
    if (parsed.pathname === '/api/v1/agent/conversations/conv_dog_01' && (init.method ?? 'GET') === 'GET') {
      return {
        status: 200,
        json: async () => ({
          conversation_id: 'conv_dog_01',
          messages: turnCompleted
            ? [
              { id: 'm1', seq: 1, role: 'user', text: '查看状态', turn_id: 't1' },
              { id: 'm2', seq: 2, role: 'assistant', text: '当前电量充足，电机温度正常。', turn_id: 't1' },
            ]
            : [],
          turns: turnCompleted ? [{ turn_id: 't1', state: 'completed' }] : [],
          approvals: approvalState === 'pending' && turnCompleted
            ? [{ approval_id: 'ap_nav_1', turn_id: 't1', tool_name: 'start_navigation', arguments: { x: 2.5, y: 1.0 }, state: 'pending' }]
            : [],
        }),
      };
    }
    if (parsed.pathname === '/api/v1/agent/conversations/conv_dog_01/messages' && init.method === 'POST') {
      turnCompleted = true;
      return {
        status: 202,
        json: async () => ({ conversation_id: 'conv_dog_01', message_id: JSON.parse(init.body).message_id, turn_id: 't1', state: 'completed' }),
      };
    }
    if (parsed.pathname === '/api/v1/agent/conversations/conv_dog_01/approvals/ap_nav_1' && init.method === 'POST') {
      approvalState = JSON.parse(init.body).approved ? 'approved' : 'denied';
      return {
        status: 200,
        json: async () => ({ approval_id: 'ap_nav_1', turn_id: 't1', tool_name: 'start_navigation', arguments: { x: 2.5, y: 1.0 }, state: approvalState }),
      };
    }
    return { status: 404, json: async () => ({ error: 'not_found' }) };
  };

  const screen = mount({
    landscapeDocksExpanded: true,
    dev: false,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    video: { id: 'sim-front', phase: 'receiving' },
    videoSurface: 'plate',
    connected: true,
    canUseManualControl: true,
    allowLocalVoiceHttp: true,
    voiceFetch,
    runtimeState: { controlLink: 'connected', controlAuthority: 'held', posture: 'standing', motorState: 'enabled' },
    workspaceSettings: {
      themePreference: 'dark',
      onChangeTheme() { },
      alertsEnabled: true,
      onToggleAlerts() { },
      connection: {
        host: '192.168.66.64',
        port: 13145,
        connected: true,
        readonlyConnected: true,
        async onConnectControl() { return true; },
        async onDisconnect() { },
      },
    },
  });
  await screen.settle();

  // 1. 1-click HUD voice button exists and opens flush-left liquid-glass dialogue wing.
  assert.ok(screen.find('control-hud-voice-toggle'));
  assert.equal(screen.find('control-hud-voice-panel'), undefined);
  screen.find('control-hud-voice-toggle').props.onPress();
  await screen.settle();
  await screen.settle();
  await screen.settle();
  assert.ok(screen.find('control-hud-voice-wing'));
  assert.ok(screen.find('control-hud-voice-panel'));
  assert.equal(screen.find('control-voice-status').props.children, '就绪');

  // 2. Quick prompt in + popover sends message to LingTu :5050 conversation API and renders reply + pending action approval.
  screen.find('control-voice-quick-toggle').props.onPress();
  screen.render();
  screen.find('control-voice-quick-查看状态').props.onPress();
  await screen.settle();
  assert.ok(apiCalls.some(c => c.path === '/api/v1/agent/conversations/conv_dog_01/messages' && c.body?.text === '查看状态'));
  assert.ok(screen.find('control-voice-approval-ap_nav_1'));
  screen.find('control-voice-approve-ap_nav_1').props.onPress();
  await screen.settle();
  assert.equal(approvalState, 'approved');
  assert.equal(screen.find('control-voice-approval-ap_nav_1'), undefined);

  // 3. Popover mutual exclusion: opening 动作 ▾ closes voice panel; Settings -> 图传与音频 -> 打开对话 reopens voice panel.
  screen.find('control-hud-category-action').props.onPress();
  screen.render();
  assert.equal(screen.find('control-hud-voice-panel'), undefined);
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  screen.find('control-settings-tab-图传与音频').props.onPress();
  screen.render();
  screen.find('control-setting-open-voice-chat').props.onPress();
  await screen.settle();
  assert.equal(screen.find('control-settings-menu'), undefined);
  assert.ok(screen.find('control-hud-voice-panel'));

  screen.unmount();
});

test('virtual disc toggle cancels active touch safely, hides discs, syncs with settings, and keeps E-stop + G20 physical sticks working', async () => {
  const defaultPrefs = controlPrefsModule.exports.createDefaultControlPreferences();
  assert.equal(defaultPrefs.showVirtualDiscControls, true);
  assert.equal(controlPrefsModule.exports.normalizeControlPreferences({ showVirtualDiscControls: false }).showVirtualDiscControls, false);
  assert.equal(controlPrefsModule.exports.normalizeControlPreferences({ showVirtualDiscControls: 'bad' }).showVirtualDiscControls, true);

  const sent = [];
  let interrupts = 0;
  let stops = 0;
  const hardware = physicalFixture();
  const screen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    video: { id: 'sim-front', phase: 'receiving' },
    videoSurface: 'plate',
    ...capableProps(),
    g20Controller: hardware.controller,
    runtimeState: { controlLink: 'connected', controlAuthority: 'held', posture: 'standing', motorState: 'enabled' },
    operationReadiness: { stop: { ready: true } },
    operationCallbacks: { stop: async () => { stops += 1; } },
    productionInput: {
      ready: true,
      touchReady: true,
      onDrive(value) { sent.push(['drive', value]); },
      onTurn(value) { sent.push(['turn', value]); },
      onSticks(drive, turn) { sent.push(['sticks', drive, turn]); },
      onInterrupt() { interrupts += 1; },
    },
  });

  // Enabled by default on touch input: left velocity ('速度') & right yaw ('转向') discs visible; bottom-left dock stays clean (single Bot orb only).
  assert.ok(screen.pair);
  assert.equal(screen.pair.showVisuals, true);
  assert.equal(screen.pair.left.label, '速度');
  assert.equal(screen.pair.right.label, '转向');
  assert.equal(screen.find('control-hud-virtual-disc-toggle'), undefined);

  // Active touch emits velocity; toggling OFF via Settings -> 操控 -> 圆盘控制 immediately interrupts & blocks stale touch callbacks.
  const staleSample = screen.pair.left.onSample;
  screen.pair.left.onActiveChange(true);
  staleSample({ x: 0.4, y: -0.8 });
  assert.equal(sent.length, 1);
  const interruptsBeforeHide = interrupts;

  screen.find('control-hud-settings').props.onPress();
  screen.render();
  assert.ok(screen.find('control-settings-page-操控'));
  assert.equal(screen.find('control-setting-virtual-discs').props.accessibilityState.checked, true);
  screen.find('control-setting-virtual-discs').props.onPress();
  screen.render();
  assert.ok(interrupts > interruptsBeforeHide, 'hiding virtual discs must immediately interrupt active touch vector');
  assert.equal(screen.pair, undefined, 'control-joystick-pair must be hidden when showVirtualDiscControls is false');
  assert.equal(screen.find('control-setting-virtual-discs').props.accessibilityState.checked, false);
  screen.find('control-close-settings').props.onPress();
  screen.render();
  staleSample({ x: 0.9, y: -0.9 });
  assert.equal(sent.length, 1, 'stale touch callback cannot send motion after discs are hidden');

  // E-stop stays fully operational while virtual discs are hidden.
  assert.equal(screen.find('control-hud-stop').props.disabled, false);
  screen.find('control-hud-stop').props.onPress();
  await screen.settle();
  assert.equal(stops, 1);

  // G20 physical sticks remain 100% functional while virtual discs are hidden.
  screen.render({ inputSource: 'physical' });
  hardware.sample();
  hardware.sample({ moving: true });
  assert.ok(sent.some(([kind]) => kind === 'sticks'), 'G20 physical sticks must continue driving when virtual discs are hidden');

  // Settings -> 操控 tab shows 「圆盘控制」 toggle synced to false and re-enables the virtual discs cleanly.
  screen.render({ inputSource: 'touch' });
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  assert.ok(screen.find('control-settings-page-操控'));
  assert.equal(screen.find('control-setting-virtual-discs').props.accessibilityState.checked, false);
  assert.match(screen.copy, /圆盘控制/);
  assert.match(screen.copy, /速度与转向/);
  screen.find('control-setting-virtual-discs').props.onPress();
  screen.render();
  assert.equal(screen.find('control-setting-virtual-discs').props.accessibilityState.checked, true);
  screen.find('control-close-settings').props.onPress();
  screen.render();
  assert.ok(screen.pair);
  assert.equal(screen.pair.showVisuals, true);
  screen.unmount();
});

test('body height panel enforces safety guards, dynamic robot range, mutual exclusion, and height mode/slider/fine/preset controls', async () => {
  const modeCalls = [];
  const heightCalls = [];
  let refreshes = 0;

  const screen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    video: { id: 'sim-front', phase: 'receiving' },
    videoSurface: 'plate',
    connected: false,
    runtimeState: { controlLink: 'disconnected', controlAuthority: 'not-held', posture: 'unknown', motorState: 'unknown' },
    onSetBodyHeightMode: async enabled => { modeCalls.push(enabled); },
    onSetBodyHeight: async heightM => { heightCalls.push(heightM); },
    onRefreshBodyHeight: async () => { refreshes += 1; },
  });

  // 1. Disconnected: 升降 sits directly in Row 3 alongside 平地/楼梯/高台; bottom dock starts collapsed cleanly without redundant 趴下 shortcut.
  assert.equal(screen.find('control-hud-height-toggle'), undefined);
  assert.equal(screen.find('control-hud-category-posture'), undefined);
  assert.equal(screen.find('control-hud-posture-height'), undefined);
  assert.equal(screen.find('control-hud-primary-dock-toggle').props.accessibilityState.expanded, false);
  expandPrimaryDock(screen);
  assert.equal(screen.find('control-hud-posture-prone'), undefined, 'redundant 趴下 shortcut is removed from bottom dock');
  expandHudModes(screen);
  assert.ok(screen.find('control-hud-terrain-capsule-height'), '升降 sits at peer level with 平地/楼梯/高台');
  screen.find('control-hud-terrain-capsule-height').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-height-panel'));
  assert.equal(screen.find('control-hud-height-slider').props.orientation, 'vertical');
  assert.equal(screen.find('control-hud-height-current').props.children, '--');
  assert.equal(screen.find('control-hud-height-slider').props.disabled, true);
  assert.equal(screen.find('control-hud-height-range'), undefined, 'card-less minimal height HUD omits range badge');
  assert.equal(screen.find('control-hud-height-mode-toggle'), undefined, 'card-less minimal height HUD omits duplicate mode toggle');
  assert.equal(screen.find('control-hud-height-dec'), undefined, 'card-less minimal height HUD omits +/- buttons');
  assert.equal(screen.find('control-hud-height-inc'), undefined, 'card-less minimal height HUD omits +/- buttons');
  assert.equal(screen.find('control-hud-height-preset-low'), undefined, 'card-less minimal height HUD omits preset buttons');
  assert.equal(screen.find('control-hud-height-hint'), undefined, 'card-less minimal height HUD omits bottom hint text');
  assert.doesNotMatch(screen.copy, /gRPC|SwitchProfile|SetBodyHeight|ONNX|暂未接入/);

  // 2. Connected while grounded (sitting): can switch directly into 升降 mode (same rule as 平地/楼梯/高台), then height adjustment requires standing first.
  screen.render({
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      posture: 'sitting',
      motorState: 'enabled',
      terrainMode: {
        current: 'stairs',
        catalogStatus: 'synced',
        source: 'device',
        options: [
          { id: 'flat', label: '平地模式' },
          { id: 'stairs', label: '楼梯模式' },
          { id: 'platform', label: '高台模式' },
        ],
      },
      policyOptions: [
        { id: 'flat', label: '平地模式', terrainModeId: 'flat' },
        { id: 'stairs', label: '楼梯模式', terrainModeId: 'stairs' },
        { id: 'platform', label: '高台模式', terrainModeId: 'platform' },
      ],
    },
    bodyHeight: {
      available: true,
      modeId: 'height',
      active: false,
      supported: false,
      currentHeightM: 0,
      targetHeightM: 0,
      defaultHeightM: 0.375,
      minHeightM: 0.25,
      maxHeightM: 0.50,
      rateMps: 0.05,
    },
  });
  assert.equal(screen.find('control-hud-height-panel'), undefined, 'connection transition closes stale offline panel');
  // Tapping 升降 while connected & inactive opens the rail AND immediately enters 升降 mode in 1 tap.
  screen.find('control-hud-terrain-capsule-height').props.onPress();
  await screen.settle();
  assert.ok(screen.find('control-hud-height-panel'));
  assert.deepEqual(modeCalls, [true], '1-tap 升降 enters body-height mode immediately without a second tap');

  // 3. Connected with height_v2 bounds (0.25–0.50 m) while mode still inactive (e.g. before ack): slider disabled, readout '--'.
  assert.equal(screen.find('control-hud-height-current').props.children, '--');
  assert.equal(screen.find('control-hud-height-slider').props.disabled, true);

  // Tapping 升降 again while open closes the floating slider cleanly; tapping again re-opens and enters mode.
  screen.find('control-hud-terrain-capsule-height').props.onPress();
  screen.render();
  assert.equal(screen.find('control-hud-height-panel'), undefined);
  screen.find('control-hud-terrain-capsule-height').props.onPress();
  await screen.settle();
  assert.ok(screen.find('control-hud-height-panel'));
  assert.deepEqual(modeCalls, [true, true]);

  // 3b. Active 升降 mode while still grounded (sitting): slider stays locked with accessibilityHint '请先站立' until robot stands up.
  screen.render({
    bodyHeight: {
      available: true,
      modeId: 'height',
      active: true,
      supported: true,
      currentHeightM: 0.375,
      targetHeightM: 0.375,
      defaultHeightM: 0.375,
      minHeightM: 0.25,
      maxHeightM: 0.50,
      rateMps: 0.05,
    },
  });
  assert.equal(screen.find('control-hud-height-slider').props.disabled, true);
  assert.equal(screen.find('control-hud-height-panel').props.accessibilityHint, '请先站立');

  // 4. Stand up in active 升降 mode: minimal live height readout + vertical slider drag preview & clamped commit unlock.
  screen.render({
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      posture: 'standing',
      motorState: 'enabled',
      terrainMode: {
        current: 'flat',
        catalogStatus: 'synced',
        source: 'device',
        options: [
          { id: 'flat', label: '平地模式' },
          { id: 'stairs', label: '楼梯模式' },
          { id: 'platform', label: '高台模式' },
        ],
      },
      policyOptions: [
        { id: 'flat', label: '平地模式', terrainModeId: 'flat' },
        { id: 'stairs', label: '楼梯模式', terrainModeId: 'stairs' },
        { id: 'platform', label: '高台模式', terrainModeId: 'platform' },
      ],
    },
  });
  assert.equal(screen.find('control-hud-terrain-capsule-height').props.accessibilityState.selected, true);
  assert.equal(screen.find('control-hud-terrain-capsule-flat').props.accessibilityState.selected, false, '升降 mode is mutually exclusive with 平地');
  assert.equal(screen.find('control-hud-height-current').props.children, '0.38');
  assert.equal(screen.find('control-hud-height-slider').props.minimumValue, 0.25);
  assert.equal(screen.find('control-hud-height-slider').props.maximumValue, 0.50);
  assert.equal(screen.find('control-hud-height-slider').props.disabled, false);

  // Slider drag preview updates minimal readout live without committing; sliding complete clamps out-of-bounds input to [0.25, 0.50].
  screen.find('control-hud-height-slider').props.onValueChange(0.31);
  screen.render();
  assert.equal(screen.find('control-hud-height-current').props.children, '0.31');
  assert.equal(heightCalls.length, 0);
  screen.find('control-hud-height-slider').props.onSlidingComplete(0.15);
  await screen.settle();
  assert.equal(heightCalls.at(-1), 0.25, 'height command must clamp to live robot minHeightM');

  // Tapping 升降 while active exits body-height mode in 1 tap and closes the floating slider.
  screen.find('control-hud-terrain-capsule-height').props.onPress();
  await screen.settle();
  assert.equal(screen.find('control-hud-height-panel'), undefined);
  assert.equal(modeCalls.at(-1), false, '1-tap 升降 while active exits body-height mode cleanly');

  // Re-open rail (still active in fixture) to verify policy switch & guards.
  screen.find('control-hud-terrain-capsule-height').props.onPress();
  screen.render();

  // 5. Own idle lease & stationary walking keep height + 平地 switch unlocked; remote controller, other device & fault still block cleanly.
  const switchedPolicies = [];
  screen.render({
    operationReadiness: { switchPolicy: { ready: true } },
    operationCallbacks: { switchPolicy: async id => { switchedPolicies.push(id); } },
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'held',
      controlOwner: 'this-device',
      fsmState: 'walking',
      posture: 'unknown',
      motorState: 'enabled',
      policyCatalogStatus: 'synced',
      terrainMode: {
        current: 'flat',
        catalogStatus: 'synced',
        source: 'device',
        options: [
          { id: 'flat', label: '平地模式' },
          { id: 'stairs', label: '楼梯模式' },
          { id: 'platform', label: '高台模式' },
        ],
      },
      policyOptions: [
        { id: 'flat', label: '平地模式', terrainModeId: 'flat' },
        { id: 'stairs', label: '楼梯模式', terrainModeId: 'stairs' },
        { id: 'platform', label: '高台模式', terrainModeId: 'platform' },
      ],
    },
  });
  assert.equal(screen.find('control-hud-height-slider').props.disabled, false, 'own idle lease in stationary walking does not lock height');
  assert.equal(screen.find('control-hud-terrain-capsule-flat').props.disabled, false, 'switching from 升降 to 平地 stays enabled under own idle lease');
  screen.find('control-hud-terrain-capsule-flat').props.onPress();
  await screen.settle();
  assert.deepEqual(switchedPolicies, ['flat'], '1-tap 平地 from 升降 switches immediately without modal confirmation');
  assert.equal(screen.find('control-hud-height-panel'), undefined, 'switching to 平地 closes height rail');
  assert.equal(screen.find('control-immersive-confirm'), undefined);

  // Re-open rail to verify external-remote, other-device, and fault guards still block cleanly.
  screen.find('control-hud-terrain-capsule-height').props.onPress();
  screen.render();

  screen.render({ runtimeState: { controlLink: 'connected', controlAuthority: 'not-held', controlOwner: 'remote', posture: 'standing', motorState: 'enabled' } });
  assert.equal(screen.find('control-hud-height-slider').props.disabled, true);
  assert.equal(screen.find('control-hud-height-panel').props.accessibilityHint, '其他设备操控中');

  screen.render({ runtimeState: { controlLink: 'connected', controlAuthority: 'not-held', controlOwner: 'robot-remote', posture: 'standing', motorState: 'enabled' } });
  assert.equal(screen.find('control-hud-height-slider').props.disabled, true);
  assert.equal(screen.find('control-hud-height-panel').props.accessibilityHint, '遥控器使用中');

  screen.render({ runtimeState: { controlLink: 'connected', controlAuthority: 'not-held', posture: 'standing', motorState: 'enabled', faultStatus: 'active' } });
  assert.equal(screen.find('control-hud-height-slider').props.disabled, true);
  assert.equal(screen.find('control-hud-height-panel').props.accessibilityHint, '存在本体故障');

  screen.unmount();
});

test('gesture deck retries onListGestures when initial fetch failed transiently and skips retry on unimplemented', async () => {
  let attempts = 0;
  const screen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    video: { id: 'sim-front', phase: 'receiving' },
    videoSurface: 'plate',
    connected: true,
    runtimeState: { controlLink: 'connected', controlAuthority: 'not-held', posture: 'standing', motorState: 'enabled' },
    operationReadiness: { playGesture: { ready: true }, stop: { ready: true } },
    operationCallbacks: { playGesture: async () => {}, stop: async () => {} },
    onListGestures: async () => {
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error('busy'), { code: 'busy' });
      return [{ name: 'nod_yes', description: '点头同意', durationMs: 4020 }];
    },
  });
  await screen.settle();
  assert.equal(attempts, 1);

  // Opening the action deck triggers a retry and enables execution once synced.
  expandPrimaryDock(screen);
  screen.find('control-hud-category-action').props.onPress();
  screen.render();
  await screen.settle();
  assert.equal(attempts, 2);
  screen.find('control-hud-gesture-nod_yes').props.onPress();
  screen.render();
  assert.equal(screen.find('control-hud-gesture-execute').props.disabled, false);
  screen.unmount();

  // When backend reports unimplemented, opening the deck must NOT retry.
  let unimplAttempts = 0;
  const unimplScreen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    video: { id: 'sim-front', phase: 'receiving' },
    videoSurface: 'plate',
    connected: true,
    runtimeState: { controlLink: 'connected', controlAuthority: 'not-held', posture: 'standing', motorState: 'enabled' },
    onListGestures: async () => {
      unimplAttempts += 1;
      throw Object.assign(new Error('unimplemented'), { code: 'unimplemented' });
    },
  });
  await unimplScreen.settle();
  assert.equal(unimplAttempts, 1);
  expandPrimaryDock(unimplScreen);
  unimplScreen.find('control-hud-category-action').props.onPress();
  unimplScreen.render();
  await unimplScreen.settle();
  assert.equal(unimplAttempts, 1, 'unimplemented gesture catalog must not keep retrying on deck open');
  unimplScreen.unmount();
});

test('floating Status Bento B card stays on ControlScreen, toggles IMU callback, keeps E-Stop live, and standby yields only when live video receives frames', async () => {
  const statusCardEvents = [];
  let pageJumpCalls = 0;
  let stopCalls = 0;
  const dismissRef = { current: null };
  const flat = style => Object.assign({}, ...(Array.isArray(style) ? style.filter(Boolean) : [style]));
  const screen = mount({
    dev: false,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    landscapeDocksExpanded: false,
    connected: true,
    dismissWorkspaceOverlayRef: dismissRef,
    onOpenJointStatus: () => { pageJumpCalls += 1; },
    onStatusCardOpenChange: open => { statusCardEvents.push(open); },
    operationReadiness: { stop: { ready: true } },
    operationCallbacks: { stop: () => { stopCalls += 1; } },
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'held',
      controlOwner: 'this-device',
      posture: 'standing',
      motorState: 'enabled',
      faultStatus: 'clear',
      battery: { voltageV: 53.4 },
      imu: { source: 'device', quaternion: { w: 1, x: 0, y: 0, z: 0 }, gyroscope: { x: 0.01, y: -0.02, z: 0 } },
      joints: [
        { id: '3', label: '前左髋', source: 'device', online: true, statusCode: 2, temperatureC: 35, positionDeg: 2.4 },
        { id: '4', label: '前左大腿', source: 'device', online: true, statusCode: 2, temperatureC: 38, positionDeg: 42.1 },
      ],
    },
  });
  await screen.settle();

  // Tapping top-right telemetry opens the centered floating Bento B overlay WITHOUT jumping away.
  assert.equal(screen.find('status-bento-card'), undefined);
  screen.find('control-hud-open-status').props.onPress();
  screen.render();
  assert.equal(pageJumpCalls, 0);
  assert.ok(screen.find('status-bento-card'));
  assert.ok(screen.find('control-status-overlay'));
  assert.ok(screen.find('joint-status-horizon'));
  assert.equal(statusCardEvents.at(-1), true);

  // E-Stop remains live and unobstructed while floating Status Bento card is open.
  assert.ok(screen.find('control-hud-stop'));
  assert.equal(screen.find('control-hud-stop').props.disabled, false);

  // Tapping a joint opens inline detail overlay inside the card (no fullscreen modal blocking E-Stop).
  screen.find('joint-status-overview-4').props.onPress();
  screen.render();
  assert.ok(screen.find('joint-status-detail-overlay'));
  assert.ok(screen.find('joint-status-detail'));
  screen.find('joint-status-detail-close').props.onPress();
  screen.render();
  assert.equal(screen.find('joint-status-detail'), undefined);

  // Opening Settings closes floating Status Bento card cleanly (mutually exclusive).
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  assert.equal(screen.find('status-bento-card'), undefined);
  assert.equal(statusCardEvents.at(-1), false);
  screen.find('control-close-settings').props.onPress();
  screen.render();

  // Reopen and verify hardware back dismisses it cleanly, then reopen and verify E-Stop fires & closes it.
  screen.find('control-hud-open-status').props.onPress();
  screen.render();
  assert.ok(screen.find('status-bento-card'));
  assert.equal(dismissRef.current(), true);
  screen.render();
  assert.equal(screen.find('status-bento-card'), undefined);

  screen.find('control-hud-open-status').props.onPress();
  screen.render();
  screen.find('control-hud-stop').props.onPress();
  screen.render();
  assert.equal(stopCalls, 1);
  assert.equal(screen.find('status-bento-card'), undefined);

  // Seamless standby-to-live-video handoff: connecting keeps 3D standby visible underneath with buffering media hidden (opacity 0).
  screen.render({ video: { id: 'cam-1', phase: 'connecting' }, videoSurface: 'plate' });
  assert.ok(screen.find('control-hud-standby-scene-gallery'));
  assert.ok(screen.find('control-media-stage'));
  assert.equal(flat(screen.find('control-media-stage').props.style).opacity, 0);
  assert.ok(screen.find('control-hud-video-empty'));
  assert.match(screen.copy, /连接画面中/);

  // The moment first live frame arrives (phase === 'receiving'), standby yields cleanly and live video reveals.
  screen.render({ video: { id: 'cam-1', phase: 'receiving' }, videoSurface: 'plate' });
  assert.equal(screen.find('control-hud-standby-scene-gallery'), undefined);
  assert.ok(screen.find('control-media-stage'));
  assert.notEqual(flat(screen.find('control-media-stage').props.style).opacity, 0);
  assert.equal(screen.find('control-hud-video-empty'), undefined);

  screen.unmount();
});

test('proactive alert banner, physical auto-hide discs, unified openSettingsSignal, keep-awake and tactile haptics work together safely', async () => {
  let cleared = 0;
  let stood = 0;
  let stopped = 0;
  const committedHeights = [];
  const screen = mount({
    dev: false,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    landscapeDocksExpanded: false,
    connected: true,
    physicalInputAvailable: true,
    inputSource: 'touch',
    video: { id: 'live-cam', phase: 'receiving' },
    videoSurface: 'plate',
    bodyHeight: { supported: true, active: true, minHeightM: 0.2, maxHeightM: 0.45, defaultHeightM: 0.32, currentHeightM: 0.32, targetHeightM: 0.32 },
    onSetBodyHeight: async h => { committedHeights.push(h); },
    operationReadiness: {
      stop: { ready: true },
      stand: { ready: true },
      clearMotorFault: { ready: true },
    },
    operationCallbacks: {
      stop: () => { stopped += 1; },
      stand: () => { stood += 1; },
      clearMotorFault: () => { cleared += 1; },
    },
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'held',
      controlOwner: 'this-device',
      posture: 'sitting',
      motorState: 'enabled',
      faultStatus: 'clear',
      battery: { voltageV: 53.0 },
      joints: [
        { id: '12', label: '前右足轮', source: 'device', online: true, statusCode: 2, temperatureC: 42 },
      ],
    },
  });
  await screen.settle();

  // 1. Keep screen awake active in foreground; no alert banner when healthy.
  assert.equal(screen.keepAwakeCalls.at(-1), true);
  assert.equal(screen.find('control-hud-alert-banner'), undefined);
  assert.equal(screen.hapticCalls.includes('alert'), false);

  // 2. Priority 3: Low voltage (<44V) displays proactive banner, triggers edge haptic once, and tapping opens floating Status card.
  screen.render({
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'held',
      controlOwner: 'this-device',
      posture: 'sitting',
      motorState: 'enabled',
      faultStatus: 'clear',
      battery: { voltageV: 43.2 },
      joints: [
        { id: '12', label: '前右足轮', source: 'device', online: true, statusCode: 2, temperatureC: 42 },
      ],
    },
  });
  assert.ok(screen.find('control-hud-alert-banner'));
  assert.match(screen.copy, /电量偏低 43\.2V/);
  assert.equal(screen.hapticCalls.filter(k => k === 'alert').length, 1);
  // Rerendering same alert key does not re-trigger alert haptic.
  screen.render();
  assert.equal(screen.hapticCalls.filter(k => k === 'alert').length, 1);
  // Tapping alert opens floating Status Bento card (and hides the banner while card is open).
  screen.find('control-hud-alert-open-status').props.onPress();
  screen.render();
  assert.ok(screen.find('status-bento-card'));
  assert.equal(screen.find('control-hud-alert-banner'), undefined);
  screen.find('status-bento-close').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-alert-banner'));

  // 3. Priority 2: Motor overheat (>=65°C) overrides low battery and names hottest joint cleanly.
  screen.render({
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'held',
      controlOwner: 'this-device',
      posture: 'sitting',
      motorState: 'enabled',
      faultStatus: 'clear',
      battery: { voltageV: 43.2 },
      joints: [
        { id: '12', label: '前右足轮', source: 'device', online: true, statusCode: 2, temperatureC: 68 },
      ],
    },
  });
  assert.match(screen.copy, /右前轮 68°C/);
  assert.equal(screen.hapticCalls.filter(k => k === 'alert').length, 2);

  // 4. Priority 1: Active fault overrides overheat and offers inline 清除 action.
  screen.render({
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'held',
      controlOwner: 'this-device',
      posture: 'sitting',
      motorState: 'enabled',
      faultStatus: 'active',
      battery: { voltageV: 43.2 },
      joints: [
        { id: '12', label: '前右足轮', source: 'device', online: true, statusCode: 2, temperatureC: 68 },
      ],
    },
  });
  assert.ok(screen.find('control-hud-alert-clear'));
  screen.find('control-hud-alert-clear').props.onPress();
  screen.render();
  assert.equal(cleared, 0, 'first tap on HUD alert clear arms 2-step confirmation');
  assert.match(screen.copy, /确认清除/);
  screen.find('control-hud-alert-clear').props.onPress();
  screen.render();
  assert.equal(cleared, 1);
  // Restore healthy runtime state after clearing fault so stand & height controls are ready.
  screen.render({
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'none',
      posture: 'sitting',
      motorState: 'enabled',
      faultStatus: 'clear',
      battery: { voltageV: 53.0 },
      joints: [
        { id: '12', label: '前右足轮', source: 'device', online: true, statusCode: 2, temperatureC: 42 },
      ],
    },
  });
  await screen.settle();

  // 5. Tactile haptics: confirm on stand, step on speed limit & body height, estop on 急停.
  expandPrimaryDock(screen);
  screen.find('control-hud-quick-stand').props.onPress();
  screen.render();
  assert.equal(stood, 1);
  assert.ok(screen.hapticCalls.includes('confirm'));
  // Robot reports standing after stand-up completes, unlocking body height adjustments.
  screen.render({
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'none',
      posture: 'standing',
      motorState: 'enabled',
      faultStatus: 'clear',
      battery: { voltageV: 53.0 },
      joints: [
        { id: '12', label: '前右足轮', source: 'device', online: true, statusCode: 2, temperatureC: 42 },
      ],
    },
  });

  screen.find('control-hud-speed-limit-toggle').props.onPress();
  screen.render();
  screen.find('control-hud-speed-limit-dec').props.onPress();
  screen.render();
  assert.equal(screen.hapticCalls.filter(k => k === 'step').length, 1);

  expandHudModes(screen);
  screen.find('control-hud-terrain-capsule-height').props.onPress();
  screen.render();
  screen.find('control-hud-height-slider').props.onSlidingComplete(0.40);
  screen.render();
  assert.equal(committedHeights.length, 1);
  assert.equal(screen.hapticCalls.filter(k => k === 'step').length, 2);

  screen.find('control-hud-stop').props.onPress();
  screen.render();
  assert.equal(stopped, 1);
  assert.ok(screen.hapticCalls.includes('estop'));

  // 6. Physical input transition auto-hides virtual discs, shows 实体摇杆 micro-tag, and restores on touch.
  assert.ok(screen.pair);
  assert.equal(screen.find('control-hud-physical-mode'), undefined);
  screen.render({ inputSource: 'physical' });
  assert.equal(screen.pair, undefined);
  assert.ok(screen.find('control-hud-physical-mode'));
  assert.match(screen.copy, /实体摇杆/);
  screen.render({ inputSource: 'touch' });
  assert.ok(screen.pair);
  assert.equal(screen.find('control-hud-physical-mode'), undefined);

  // 7. Unified openSettingsSignal opens the 5-tab Settings Center and dismisses competing Status overlay.
  screen.find('control-hud-open-status').props.onPress();
  screen.render();
  assert.ok(screen.find('status-bento-card'));
  screen.render({ openSettingsSignal: 1 });
  assert.equal(screen.find('status-bento-card'), undefined);
  assert.ok(screen.find('control-settings-menu'));

  // 7b. Settings polish contracts (#187): unified 摇杆布局 title, embedded layout editor, clean 机器狗维护 copy (no L1 badge, no 未读取 · 未读取).
  screen.find('control-open-joystick-layout').props.onPress();
  screen.render();
  assert.ok(screen.find('joystick-layout-canvas'));
  assert.equal(screen.joystickSettings.embedded, true);
  assert.match(screen.copy, /摇杆布局/);
  assert.doesNotMatch(screen.copy, /圆盘布局/);
  screen.find('control-settings-subview-back').props.onPress();
  screen.render();
  screen.render({ connected: false, runtimeState: { controlLink: 'disconnected' } });
  screen.find('control-settings-tab-机器狗维护').props.onPress();
  screen.render();
  assert.match(screen.copy, /四腿电机矩阵/);
  assert.match(screen.copy, /左前/);
  assert.doesNotMatch(screen.copy, /未读取 · 未读取/);
  assert.equal(screen.find('control-settings-open-joint-params'), undefined);
  assert.equal(screen.find('control-settings-open-joint-temp'), undefined);

  // 8. Backgrounding turns off keep-screen-awake cleanly.
  screen.background('background');
  assert.equal(screen.keepAwakeCalls.at(-1), false);
  screen.unmount();
});

test('FSD matte charcoal 4-scene standby backdrop (gallery default), 5-tab settings, hotspot radar, and 2-column Action Studio exclude fall recovery & jargon', async () => {
  const defaults = controlPrefsModule.exports.createDefaultControlPreferences();
  assert.equal(defaults.standbyScene, 'gallery');
  assert.equal(defaults.accentTone, 'graphite');
  assert.equal(controlPrefsModule.exports.normalizeControlPreferences({ standbyScene: 'charcoal' }).standbyScene, 'charcoal');
  assert.equal(controlPrefsModule.exports.normalizeControlPreferences({ standbyScene: 'gallery' }).standbyScene, 'gallery');
  assert.equal(controlPrefsModule.exports.normalizeControlPreferences({ standbyScene: 'hangar' }).standbyScene, 'hangar');
  assert.equal(controlPrefsModule.exports.normalizeControlPreferences({ standbyScene: 'aurora' }).standbyScene, 'gallery');
  assert.equal(controlPrefsModule.exports.normalizeControlPreferences({ accentTone: 'fsdBlue' }).accentTone, 'fsdBlue');
  assert.equal(controlPrefsModule.exports.normalizeControlPreferences({ accentTone: 'neon' }).accentTone, 'graphite');

  const screen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    runtimeState: { controlLink: 'connected', controlAuthority: 'held', posture: 'standing', motorState: 'enabled', battery: { voltageV: 55.4, source: 'device' } },
    speedMode: 'unsupported',
    onChangeSpeedMode: async () => { },
    onListGestures: async () => [
      { name: 'hello', description: '你好问候', durationMs: 8420 },
      { name: 'fall_recovery', description: '摔倒恢复', durationMs: 5000 },
    ],
    recovery: { status: recoveryStatus(), profile: recoveryProfile, onCommand: async () => recoveryStatus() },
    workspaceSettings: {
      themePreference: 'dark',
      onChangeTheme() { },
      alertsEnabled: true,
      onToggleAlerts() { },
      connection: {
        host: '192.168.66.64',
        port: 13145,
        connected: true,
        readonlyConnected: false,
        onConnectControl: async () => true,
        onDisconnect: async () => { },
      },
    },
  });
  await screen.settle();

  // Default gallery standby backdrop renders when live video is absent, bottom docks start collapsed, and 摔倒恢复 is promoted directly onto center dock.
  assert.ok(screen.find('control-hud-standby-scene-gallery'));
  assert.equal(screen.find('control-hud-primary-dock-toggle').props.accessibilityState.expanded, false);
  assert.equal(screen.find('control-hud-camera-dock-toggle').props.accessibilityState.expanded, false);
  expandPrimaryDock(screen);
  assert.ok(screen.find('control-hud-posture-recover'));

  // Action Studio excludes 摔倒恢复 and hides duration seconds + left telemetry.
  screen.find('control-hud-category-action').props.onPress();
  screen.render();
  assert.equal(screen.find('control-hud-hero-speed'), undefined);
  assert.ok(screen.find('control-hud-gesture-hello'));
  assert.equal(screen.find('control-hud-gesture-fall_recovery'), undefined);
  assert.doesNotMatch(screen.copy, /8\.4s/);
  screen.find('control-hud-gesture-close').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-hero-speed'));

  // Top-right 机器狗 Wi-Fi opens Settings directly to 连接与设备 with flattened embedded WifiDiscoveryPanel.
  screen.find('control-open-connection').props.onPress();
  screen.render();
  assert.ok(screen.find('control-settings-page-连接与设备'));
  assert.ok(screen.find('control-settings-hotspot-radar'));
  assert.ok(screen.find('control-settings-wifi-discovery'));
  assert.equal(screen.find('control-settings-wifi-discovery').props.embedded, true);

  // 图传与音频 -> 待机场景 switches live HUD backdrop to 星际舱室, and 操控 hides unsupported 高速 2.5.
  screen.find('control-settings-tab-操控').props.onPress();
  screen.render();
  assert.equal(screen.find('control-setting-speed-mode-high'), undefined);
  screen.find('control-setting-accent-blue').props.onPress();
  screen.render();

  screen.find('control-settings-tab-图传与音频').props.onPress();
  screen.render();
  assert.ok(screen.find('control-setting-scene-forest'));
  assert.ok(screen.find('control-setting-scene-charcoal'));
  assert.ok(screen.find('control-setting-scene-gallery'));
  assert.ok(screen.find('control-setting-scene-hangar'));
  assert.equal(screen.find('control-setting-scene-aurora'), undefined);
  screen.find('control-setting-scene-hangar').props.onPress();
  screen.render();

  // Check zero jargon / zero lecturing across all 5 tabs.
  for (const tab of ['操控', '图传与音频', '连接与设备', '机器狗维护', '关于与隐私']) {
    screen.find(`control-settings-tab-${tab}`).props.onPress();
    screen.render();
    assert.doesNotMatch(screen.copy, /gRPC|WebRTC|WHEP|mDNS|Avahi|NsdManager|RFC1918|暂未接入|仅作预览/);
  }
  screen.find('control-close-settings').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-standby-scene-hangar'));
  screen.unmount();
});

test('Android scroll onTouchCancel and child backdrop events do not close Settings or Status overlays while preserving onInterrupt safety', async () => {
  let interrupts = 0;
  const screen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    canUseManualControl: true,
    runtimeState: { controlLink: 'connected', controlAuthority: 'held', posture: 'standing', motorState: 'enabled' },
    productionInput: {
      ready: true,
      onDrive() { },
      onTurn() { },
      onInterrupt() { interrupts++; },
    },
  });
  await screen.settle();

  // Open Settings center.
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  assert.ok(screen.find('control-settings-menu'));

  // Settings card stops touch propagation so root onTouchCancel isn't triggered unnecessarily.
  let stopped = 0;
  screen.find('control-settings-menu').props.onTouchStart({ stopPropagation() { stopped++; } });
  screen.find('control-settings-menu').props.onTouchCancel({ stopPropagation() { stopped++; } });
  assert.equal(stopped, 2);

  // Even when Android ScrollView intercepts a vertical swipe and fires ACTION_CANCEL on control-surface,
  // Settings stays mounted while productionInput.onInterrupt() STILL fires for motion safety.
  const beforeSettingsCancel = interrupts;
  screen.find('control-surface').props.onTouchCancel();
  screen.render();
  assert.ok(screen.find('control-settings-menu'), 'Settings must remain open on Android ScrollView ACTION_CANCEL');
  assert.equal(interrupts, beforeSettingsCancel + 1, 'onInterrupt must still fire on root touch cancel');

  // Backdrop ignores bubbled press events where target !== currentTarget, and closes on direct backdrop tap.
  screen.find('control-settings-background').props.onPress({ target: 'child-node', currentTarget: 'backdrop-node' });
  screen.render();
  assert.ok(screen.find('control-settings-menu'), 'child press event must not close Settings via backdrop');
  screen.find('control-settings-background').props.onPress({ target: 'backdrop-node', currentTarget: 'backdrop-node' });
  screen.render();
  assert.equal(screen.find('control-settings-menu'), undefined);

  // Floating Status card is equally protected against Android ScrollView ACTION_CANCEL and child backdrop events.
  screen.find('control-hud-open-status').props.onPress();
  screen.render();
  assert.ok(screen.find('status-bento-card'));
  const beforeStatusCancel = interrupts;
  screen.find('control-surface').props.onTouchCancel();
  screen.render();
  assert.ok(screen.find('status-bento-card'), 'Status card must remain open on Android ScrollView ACTION_CANCEL');
  assert.equal(interrupts, beforeStatusCancel + 1);
  screen.find('control-status-backdrop').props.onPress({ target: 'child-node', currentTarget: 'backdrop-node' });
  screen.render();
  assert.ok(screen.find('status-bento-card'));
  screen.find('control-status-backdrop').props.onPress({ target: 'backdrop-node', currentTarget: 'backdrop-node' });
  screen.render();
  assert.equal(screen.find('status-bento-card'), undefined);
  screen.unmount();
});

test('Android soft-keyboard height-only layout change keeps Settings open while width resize still revokes overlays', async () => {
  let interrupts = 0;
  const screen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    canUseManualControl: true,
    runtimeState: { controlLink: 'connected', controlAuthority: 'held', posture: 'standing', motorState: 'enabled' },
    productionInput: {
      ready: true,
      onDrive() { },
      onTurn() { },
      onInterrupt() { interrupts++; },
    },
    workspaceSettings: {
      themePreference: 'dark',
      onChangeTheme() { },
      alertsEnabled: true,
      onToggleAlerts() { },
      connection: {
        host: '192.168.66.64',
        port: 13145,
        connected: true,
        readonlyConnected: false,
        onConnectControl: async () => true,
        onDisconnect: async () => { },
      },
    },
  });
  await screen.settle();

  // Open Settings -> 连接与设备 tab (where IP/Port TextInputs trigger Android soft keyboard).
  screen.find('control-open-connection').props.onPress();
  screen.render();
  assert.ok(screen.find('control-settings-menu'));
  assert.ok(screen.find('control-settings-page-连接与设备'));

  // Height-only resize (960x540 -> 960x300 -> 960x540) keeps Settings open while safely interrupting stick input.
  const beforeIme = interrupts;
  screen.layout(960, 300);
  assert.ok(screen.find('control-settings-menu'), 'Android IME height shrink must not close Settings');
  assert.ok(screen.find('control-settings-page-连接与设备'));
  assert.equal(interrupts, beforeIme + 1);

  screen.layout(960, 540);
  assert.ok(screen.find('control-settings-menu'), 'Android IME height restore must not close Settings');
  assert.equal(interrupts, beforeIme + 2);

  // Substantial width change (split-screen / rotation geometry change) still revokes overlays cleanly.
  screen.layout(720, 540);
  assert.equal(screen.find('control-settings-menu'), undefined);
  assert.equal(interrupts, beforeIme + 3);
  screen.unmount();
});

test('real FsdDetentSlider yields vertical scroll swipes to Android ScrollView without mutating value, and handles taps and horizontal drags', () => {
  const fsdModule = { exports: {} };
  const slots = [];
  let cursor = 0;
  const sliderReact = {
    useState(initial) {
      const idx = cursor++;
      if (!(idx in slots)) slots[idx] = typeof initial === 'function' ? initial() : initial;
      return [slots[idx], v => { slots[idx] = typeof v === 'function' ? v(slots[idx]) : v; }];
    },
    useRef(initial) {
      const idx = cursor++;
      return slots[idx] ??= { current: initial };
    },
    useMemo(factory, deps) {
      const idx = cursor++;
      const prev = slots[idx];
      if (!prev || prev.deps.length !== deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]))) {
        slots[idx] = { deps, value: factory() };
      }
      return slots[idx].value;
    },
    useEffect() { },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/FsdMotionPrimitives.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: fsdModule,
    exports: fsdModule.exports,
    require(name) {
      if (name === 'react') return sliderReact;
      if (name === 'react/jsx-runtime') return require('react/jsx-runtime');
      if (name === './AppText') return { Text: 'Text' };
      if (name === 'react-native') {
        return {
          AccessibilityInfo: { isReduceMotionEnabled: async () => true },
          Animated: hudAnimatedStub,
          Easing: { cubic: v => v, out: v => v },
          LayoutAnimation: { configureNext() { }, Types: { easeInEaseOut: 'easeInEaseOut', spring: 'spring' }, Properties: { opacity: 'opacity' } },
          PanResponder: { create: cfg => ({ panHandlers: cfg }) },
          Platform: { OS: 'android' },
          Pressable: 'Pressable',
          StyleSheet: { create: v => v },
          UIManager: { setLayoutAnimationEnabledExperimental() { } },
          View: 'View',
        };
      }
      throw new Error(`Unexpected FsdMotionPrimitives dependency: ${name}`);
    },
  });

  const changes = [];
  const completes = [];
  cursor = 0;
  const tree = fsdModule.exports.FsdDetentSlider({
    value: 50,
    min: 0,
    max: 100,
    step: 10,
    onChange: v => changes.push(v),
    onComplete: v => completes.push(v),
    accessibilityLabel: '速度上限',
    testID: 'fsd-detent-slider-test',
  });
  const props = tree.props;
  props.onLayout({ nativeEvent: { layout: { width: 200 } } });

  // Must never block Android native ScrollView responder.
  assert.equal(props.onShouldBlockNativeResponder(), false);
  assert.equal(props.onStartShouldSetPanResponderCapture(), false);
  assert.equal(props.onMoveShouldSetPanResponderCapture(), false);

  // Directional thresholds: vertical swipe yields immediately, horizontal drag claims.
  assert.equal(props.onMoveShouldSetPanResponder({}, { dx: 2, dy: 20 }), false);
  assert.equal(props.onMoveShouldSetPanResponder({}, { dx: 20, dy: 2 }), true);
  assert.equal(props.onPanResponderTerminationRequest({}, { dx: 2, dy: 20 }), true);
  assert.equal(props.onPanResponderTerminationRequest({}, { dx: 20, dy: 2 }), false);

  // Vertical scroll gesture starting on top of the slider must NOT mutate or commit slider value.
  props.onPanResponderGrant({ nativeEvent: { locationX: 160 } }, { dx: 0, dy: 0 });
  props.onPanResponderMove({ nativeEvent: { locationX: 160 } }, { dx: 2, dy: 24 });
  props.onPanResponderTerminate({}, { dx: 2, dy: 24 });
  assert.deepEqual(changes, []);
  assert.deepEqual(completes, []);

  // Stationary tap commits quantized value cleanly.
  props.onPanResponderGrant({ nativeEvent: { locationX: 160 } }, { dx: 0, dy: 0 });
  props.onPanResponderRelease({ nativeEvent: { locationX: 160 } }, { dx: 1, dy: 1 });
  assert.deepEqual(changes, [80]);
  assert.deepEqual(completes, [80]);

  // Horizontal drag emits continuously and completes on release.
  props.onPanResponderGrant({ nativeEvent: { locationX: 100 } }, { dx: 0, dy: 0 });
  props.onPanResponderMove({ nativeEvent: { locationX: 40 } }, { dx: -60, dy: 2 });
  props.onPanResponderRelease({ nativeEvent: { locationX: 40 } }, { dx: -60, dy: 2 });
  assert.deepEqual(changes, [80, 20, 20]);
  assert.deepEqual(completes, [80, 20]);
});

test('Settings ScrollView exposes Android scroll props, unified discovery panel without hardcoded IP presets, and E-Stop elevation precedence', async () => {
  const screen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: false,
    workspaceSettings: {
      themePreference: 'dark',
      onChangeTheme() { },
      alertsEnabled: true,
      onToggleAlerts() { },
      connection: {
        host: '',
        port: 13145,
        connected: false,
        readonlyConnected: false,
        onConnectControl: async () => true,
        onDisconnect: async () => { },
      },
    },
  });
  await screen.settle();

  // Disconnected HUD CTA displays concise 连接机器狗 pill.
  assert.match(screen.copy, /连接机器狗/);

  screen.find('control-open-connection').props.onPress();
  screen.render();

  const scroll = screen.find('control-settings-scroll');
  assert.ok(scroll);
  assert.equal(scroll.props.nestedScrollEnabled, true);
  assert.equal(scroll.props.keyboardShouldPersistTaps, 'handled');
  assert.equal(scroll.props.overScrollMode, 'never');
  assert.equal(scroll.props.style.minHeight, 0);
  assert.equal(scroll.props.contentContainerStyle.flexGrow, undefined);

  // Unified discovery panel replaces legacy dual-card manual IP / hardcoded .13 presets / port inputs.
  const discovery = screen.find('control-settings-wifi-discovery');
  assert.ok(discovery);
  assert.equal(discovery.props.embedded, true);
  assert.equal(discovery.props.variant, 'settings');
  assert.equal(discovery.props.autoScan, true);
  assert.equal(typeof discovery.props.scanTrigger, 'number');
  assert.equal(typeof discovery.props.onQuickConnect, 'function');
  assert.equal(typeof discovery.props.onDisconnect, 'function');
  assert.equal(discovery.key, null, 'WifiDiscoveryPanel must refresh via scanTrigger without remounting');

  for (const legacyId of [
    'control-settings-host-dog3',
    'control-settings-host-lab',
    'control-settings-host-local',
    'control-settings-host-input',
    'control-settings-port-input',
    'control-settings-probe-readonly',
    'control-settings-open-ble',
  ]) {
    assert.equal(screen.find(legacyId), undefined, `legacy control ${legacyId} must be removed`);
  }

  // E-Stop remains mounted & unobstructed above Settings layer.
  assert.ok(screen.find('control-hud-stop'));
  screen.unmount();
});

test('Multi-size phone screens adapt cleanly without overflow and enforce monotonic Android elevation + zIndex layers', async () => {
  const flat = style => Object.assign({}, ...(Array.isArray(style) ? style.flat(Infinity) : [style]));
  const viewports = [
    { name: 'small-phone-600x340', width: 600, height: 340, insets: { top: 0, right: 16, bottom: 12, left: 28 } },
    { name: 'se-phone-667x375', width: 667, height: 375, insets: { top: 0, right: 0, bottom: 16, left: 0 } },
    { name: 'android-20-9-780x360', width: 780, height: 360, insets: { top: 24, right: 20, bottom: 16, left: 44 } },
    { name: 'iphone-844x390', width: 844, height: 390, insets: { top: 0, right: 47, bottom: 21, left: 47 } },
    { name: 'g20-960x540', width: 960, height: 540, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
    { name: 'tablet-1280x720', width: 1280, height: 720, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
  ];

  for (const vp of viewports) {
    const effW = vp.width - vp.insets.left - vp.insets.right;
    const effH = vp.height - vp.insets.top - vp.insets.bottom;
    const screen = mount({
      landscapeDocksExpanded: false,
      dev: false,
      dimensions: { width: vp.width, height: vp.height, fontScale: 1 },
      previewSafeInsets: vp.insets,
      connected: true,
      speedMode: 'normal',
      onChangeSpeedMode: async () => {},
      runtimeState: {
        controlLink: 'connected',
        controlAuthority: 'held',
        controlOwner: 'this-device',
        motorState: 'enabled',
        posture: 'standing',
        faultStatus: 'clear',
        battery: { voltageV: 53.2 },
      },
      operationReadiness: {
        stand: { ready: true },
        sit: { ready: true },
        stop: { ready: true },
        enableMotor: { ready: true },
        disableMotor: { ready: true },
        playGesture: { ready: true },
      },
      operationCallbacks: {
        stand() {},
        sit() {},
        stop() {},
        enableMotor() {},
        disableMotor() {},
        playGesture() {},
      },
      onListGestures: async () => [{ name: 'wave', description: '挥手', durationMs: 2000 }],
      workspaceSettings: {
        themePreference: 'dark',
        onChangeTheme() {},
        alertsEnabled: true,
        onToggleAlerts() {},
        connection: {
          host: '192.168.66.13',
          port: 13145,
          connected: true,
          readonlyConnected: false,
          onConnectControl: async () => true,
          onDisconnect: async () => {},
        },
      },
    });
    await screen.settle();

    // 1. Top status bar band is height-bounded (not full-screen) and keeps E-Stop isolated at zIndex 24 / elevation 24.
    const statusBar = screen.find('control-hud-status-bar');
    const statusBarStyle = flat(statusBar.props.style);
    assert.equal(statusBarStyle.zIndex, 24, `${vp.name}: status bar zIndex`);
    assert.equal(statusBarStyle.elevation, 24, `${vp.name}: status bar elevation`);
    assert.equal(statusBarStyle.bottom, undefined, `${vp.name}: status bar must NOT span bottom: 0`);
    assert.ok(statusBarStyle.height > 0 && statusBarStyle.height < effH * 0.35, `${vp.name}: status bar height bounded`);
    const collectTestIds = node => {
      if (!node || typeof node !== 'object') return [];
      const own = node.props?.testID ? [node.props.testID] : [];
      const kids = node.props?.children;
      if (Array.isArray(kids)) return own.concat(...kids.flat(Infinity).map(collectTestIds));
      return kids ? own.concat(collectTestIds(kids)) : own;
    };
    const topBarIds = collectTestIds(statusBar);
    const utilityIds = collectTestIds(screen.find('control-hud-utility-card'));
    assert.ok(topBarIds.includes('control-hud-stop'), `${vp.name}: E-Stop stays inside top status bar`);
    assert.ok(!topBarIds.includes('control-hud-settings'), `${vp.name}: Settings must NOT sit beside E-Stop in top status bar`);
    assert.ok(utilityIds.includes('control-hud-settings'), `${vp.name}: Settings sits in bottom-left utility dock opposite E-Stop`);
    const stopStyleProp = screen.find('control-hud-stop').props.style;
    const stopStyle = flat(typeof stopStyleProp === 'function' ? stopStyleProp({ pressed: false }) : stopStyleProp);
    assert.ok(stopStyle.marginLeft >= 6, `${vp.name}: E-Stop keeps separation margin from status pill`);

    // 2. Bottom docks stay mounted (collapsed initially with landscapeDocksExpanded=false, then expandable) and compact camera rail hides text only on ultra-narrow (<640dp).
    assert.ok(screen.find('control-hud-primary-card'), `${vp.name}: primary dock`);
    assert.ok(screen.find('control-hud-camera-rail'), `${vp.name}: camera rail`);
    assert.equal(screen.find('control-hud-primary-dock-toggle').props.accessibilityState.expanded, false, `${vp.name}: primary dock starts collapsed`);
    assert.equal(screen.find('control-hud-camera-dock-toggle').props.accessibilityState.expanded, false, `${vp.name}: camera dock starts collapsed`);
    expandBottomDocks(screen);
    assert.ok(screen.find('control-hud-photo-capture'), `${vp.name}: capture button`);
    assert.ok(screen.find('control-hud-voice-toggle'), `${vp.name}: voice bot orb`);

    // 3. Flush-left voice wing fits inside viewport, hides/disables sticks behind it, and never collides with Row 4 speed sign on short/compact phones.
    screen.find('control-hud-voice-toggle').props.onPress();
    screen.render();
    const wingStyle = flat(screen.find('control-hud-voice-wing').props.style);
    assert.equal(wingStyle.zIndex, 10, `${vp.name}: voice wing zIndex`);
    assert.equal(wingStyle.elevation, 10, `${vp.name}: voice wing elevation`);
    assert.ok(wingStyle.width <= effW, `${vp.name}: voice wing width ${wingStyle.width} <= ${effW}`);
    assert.ok(wingStyle.top + wingStyle.bottom < effH - 80, `${vp.name}: voice wing keeps >=80dp vertical room`);
    assert.equal(screen.find('control-immersive-sticks').props.pointerEvents, 'none', `${vp.name}: sticks yield pointerEvents behind voice wing`);
    assert.equal(flat(screen.find('control-immersive-sticks').props.style).opacity, 0, `${vp.name}: sticks hide visually behind translucent voice wing`);
    if (effW < 900 || effH < 460) {
      assert.equal(screen.find('control-hud-speed-limit-toggle'), undefined, `${vp.name}: speed sign folds cleanly while voice wing is open`);
    }
    screen.find('control-hud-voice-toggle').props.onPress();
    screen.render();

    // 4. Action Studio modal fits inside viewport width, hides dual-camera PiP, & elevates above voice wing.
    screen.find('control-hud-camera-count-toggle').props.onPress();
    screen.render();
    assert.ok(screen.find('control-hud-pip-window'), `${vp.name}: PiP mounts in normal driving mode`);
    screen.find('control-hud-category-action').props.onPress();
    screen.render();
    const actionDockStyle = flat(screen.find('control-hud-action-dock').props.style);
    assert.ok(actionDockStyle.width <= effW, `${vp.name}: action modal width ${actionDockStyle.width} <= ${effW}`);
    assert.equal(screen.find('control-hud-pip-window'), undefined, `${vp.name}: PiP yields cleanly while action studio is open`);
    screen.find('control-hud-category-action').props.onPress();
    screen.find('control-hud-camera-count-toggle').props.onPress();
    screen.render();

    // 5. Status Bento Card fits inside viewport and elevates cleanly above action modal (13 > 11).
    screen.find('control-hud-open-status').props.onPress();
    screen.render();
    const statusOverlayStyle = flat(screen.find('control-status-overlay').props.style);
    const bentoStyle = flat(screen.find('status-bento-card').props.style);
    assert.equal(statusOverlayStyle.zIndex, 13, `${vp.name}: status overlay zIndex`);
    assert.equal(statusOverlayStyle.elevation, 13, `${vp.name}: status overlay elevation`);
    assert.ok(bentoStyle.width <= effW, `${vp.name}: status bento width ${bentoStyle.width} <= ${effW}`);
    assert.ok(bentoStyle.maxHeight <= effH, `${vp.name}: status bento maxHeight ${bentoStyle.maxHeight} <= ${effH}`);
    screen.find('control-hud-open-status').props.onPress();
    screen.render();

    // 6. Settings modal never overflows narrow phone width and elevates above Status (15/16 > 13).
    screen.find('control-hud-settings').props.onPress();
    screen.render();
    const settingsStyle = flat(screen.find('control-settings-menu').props.style);
    assert.equal(settingsStyle.zIndex, 16, `${vp.name}: settings zIndex`);
    assert.equal(settingsStyle.elevation, 16, `${vp.name}: settings elevation`);
    assert.ok(settingsStyle.top >= 36, `${vp.name}: settings sits below top-right E-Stop band`);
    const settingsShell = screen.find('control-settings-menu').props.children;
    const shellStyle = flat(settingsShell.props.style);
    assert.ok(shellStyle.maxWidth <= effW, `${vp.name}: settings shell maxWidth ${shellStyle.maxWidth} <= ${effW}`);
    screen.find('control-close-settings').props.onPress();
    screen.render();

    // 7. Confirmation modal elevates above Settings & Toast (20 > 18 > 16) yet stays below E-Stop (24).
    screen.find('control-hud-motor-power').props.onPress();
    screen.render();
    const confirmOverlay = screen.find('control-immersive-confirm-overlay');
    assert.ok(confirmOverlay, `${vp.name}: confirmation overlay mounts`);
    const confirmOverlayStyle = flat(confirmOverlay.props.style);
    assert.equal(confirmOverlayStyle.zIndex, 20, `${vp.name}: confirm overlay zIndex`);
    assert.equal(confirmOverlayStyle.elevation, 20, `${vp.name}: confirm overlay elevation`);
    assert.ok(confirmOverlayStyle.zIndex < statusBarStyle.zIndex, `${vp.name}: E-Stop remains above confirmation`);

    // 8. JSX child order inside control-landscape-safe matches monotonic zIndex/elevation
    //    (sticks first, topStatusBarLayer with E-Stop very last so Android/Web touch hit-testing never drops E-Stop or HUD taps).
    const safeChildren = screen.find('control-landscape-safe').props.children.flat(Infinity).filter(n => n && typeof n === 'object');
    const safeIds = safeChildren.map(n => n.props?.testID).filter(Boolean);
    const sticksIdx = safeIds.indexOf('control-immersive-sticks');
    const docksIdx = safeIds.indexOf('control-hud-left-controls');
    const statusBarIdx = safeIds.indexOf('control-hud-status-bar');
    assert.ok(sticksIdx >= 0 && docksIdx > sticksIdx, `${vp.name}: sticks render before bottom docks`);
    assert.equal(statusBarIdx, safeIds.length - 1, `${vp.name}: top status bar / E-Stop renders LAST in JSX`);
    assert.equal(screen.find('control-immersive-sticks').props.pointerEvents, 'none', `${vp.name}: sticks yield pointerEvents during confirmation`);
    screen.unmount();
  }
});

test('E-Stop remains re-triggerable after accepted status and triggers immediate voice/local stop while voice walk is active', async () => {
  let stopCalls = 0;
  let resolveFirstStop;
  const screen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 780, height: 360, fontScale: 1 },
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      motorState: 'enabled',
      posture: 'standing',
    },
    operationReadiness: {
      stop: { ready: true },
    },
    operationCallbacks: {
      stop: () => {
        stopCalls += 1;
        if (stopCalls === 1) return new Promise(resolve => { resolveFirstStop = resolve; });
        return Promise.resolve();
      },
    },
  });
  await screen.settle();

  // First tap dispatches E-Stop even when controlAuthority is not-held.
  assert.equal(screen.find('control-hud-stop').props.disabled, false);
  screen.find('control-hud-stop').props.onPress();
  screen.render();
  assert.equal(stopCalls, 1);

  // Once accepted (awaiting telemetry poll), E-Stop MUST remain enabled and re-triggerable.
  resolveFirstStop();
  await screen.settle();
  assert.equal(screen.find('control-hud-stop').props.disabled, false);
  screen.find('control-hud-stop').props.onPress();
  await screen.settle();
  assert.equal(stopCalls, 2);
  screen.unmount();
});

test('compact connected HUD folds secondary top-bar signal badges and hides expanded dashboard while voice wing is open', async () => {
  const flat = style => Object.assign({}, ...(Array.isArray(style) ? style : [style]));
  const screen = mount({
    landscapeDocksExpanded: true,
    dev: false,
    dimensions: { width: 600, height: 340, fontScale: 1 },
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      motorState: 'enabled',
      posture: 'standing',
      cellular: { connected: true, networkLabel: '5G', bars: 3, source: 'controller' },
      signal: { qualityPercent: 86, latencyMs: 14, source: 'controller' },
      robotLinkLatencyMs: 14,
    },
  });
  await screen.settle();

  // Ultra-narrow (<640dp) hides secondary signal badges so top-right never collides with top-left gear/battery row.
  assert.equal(screen.find('control-hud-cellular'), undefined);
  assert.equal(screen.find('control-hud-wifi-signal'), undefined);
  assert.equal(screen.find('control-hud-robot-signal'), undefined);
  assert.ok(screen.find('control-hud-open-status'));
  assert.ok(screen.find('control-hud-settings'));
  assert.ok(screen.find('control-hud-stop'));

  // Opening Voice Wing keeps bottom-right redundant dashboard retired and yields stick pointerEvents cleanly.
  assert.equal(screen.find('control-hud-dashboard-expanded'), undefined);
  screen.find('control-hud-voice-toggle').props.onPress();
  screen.render();
  assert.ok(screen.find('control-hud-voice-wing'));
  assert.equal(screen.find('control-immersive-sticks').props.pointerEvents, 'none');
  screen.unmount();
});

test('interactive 3D standby scene accepts open-stage drag while reserving joystick disc zones and yields to modals and live video', async () => {
  const screen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 844, height: 390, fontScale: 1 },
    connected: false,
  });
  await screen.settle();

  const standbyWrapper = screen.find('control-hud-standby-scene-gallery');
  assert.ok(standbyWrapper, 'renders standby scene layer when disconnected');
  assert.equal(standbyWrapper.props.pointerEvents, 'auto');
  const scene3d = standbyWrapper.props.children;
  assert.equal(scene3d.type, 'StandbyScene3D');
  assert.equal(scene3d.props.interactive, true);
  assert.equal(scene3d.props.scene, 'gallery');

  // Trigger stick-frame layout so configuredJoystickLayout becomes usable, then verify center pass-through prop.
  screen.find('control-immersive-sticks').props.onLayout({ nativeEvent: { layout: { width: 812, height: 240 } } });
  screen.render();
  const pairNode = screen.find('control-immersive-sticks').props.children;
  assert.ok(pairNode, 'mounts ControlJoystickPair inside stickFrame');
  assert.equal(pairNode.props.reserveCenterForBackdrop, true);

  // Offline virtual joysticks drive the local 3D standby robot via the zero-re-render bus and brake to zero on release!
  pairNode.props.left.onActiveChange(true);
  pairNode.props.left.onChange({ x: 0.4, y: -0.8 });
  assert.deepEqual(screen.standbyDrive, { driveX: 0.4, driveY: -0.8, turnX: 0 });
  pairNode.props.right.onActiveChange(true);
  pairNode.props.right.onChange({ x: 0.55, y: 0 });
  assert.deepEqual(screen.standbyDrive, { driveX: 0.4, driveY: -0.8, turnX: 0.55 });
  pairNode.props.left.onActiveChange(false);
  assert.deepEqual(screen.standbyDrive, { driveX: 0, driveY: 0, turnX: 0.55 });
  pairNode.props.right.onActiveChange(false);
  assert.deepEqual(screen.standbyDrive, { driveX: 0, driveY: 0, turnX: 0 });

  // Opening Settings disables 3D drag capture behind the modal without unmounting theme preview.
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  const standbyUnderModal = screen.find('control-hud-standby-scene-gallery');
  assert.ok(standbyUnderModal);
  assert.equal(standbyUnderModal.props.pointerEvents, 'none');
  assert.equal(standbyUnderModal.props.children.props.interactive, false);

  // Closing Settings restores 3D interactivity.
  screen.find('control-settings-background').props.onPress({ target: 'backdrop', currentTarget: 'backdrop' });
  screen.render();
  assert.equal(screen.find('control-hud-standby-scene-gallery').props.pointerEvents, 'auto');
  assert.equal(screen.find('control-hud-standby-scene-gallery').props.children.props.interactive, true);

  // Once live video receives frames, standby 3D unmounts completely and joystick claims full floating zones.
  screen.render({ connected: true, video: { id: 'cam-1', phase: 'receiving' }, videoSurface: 'plate' });
  assert.equal(screen.find('control-hud-standby-scene-gallery'), undefined);
  assert.equal(screen.find('control-immersive-sticks').props.children.props.reserveCenterForBackdrop, false);
  screen.unmount();
});

test('G20 and landscape HUD keep notifications strictly below top bar, clear of side overlays, deduplicated, and modal-safe', async () => {
  const flat = style => {
    const resolved = typeof style === 'function' ? style({ pressed: false }) : style;
    return Object.assign({}, ...(Array.isArray(resolved) ? resolved : [resolved]));
  };
  const hasDescendant = (node, targetTestId) => {
    if (!node || typeof node !== 'object') return false;
    if (node.props?.testID === targetTestId) return true;
    const children = Array.isArray(node.props?.children) ? node.props.children.flat(Infinity) : [node.props?.children];
    return children.some(child => hasDescendant(child, targetTestId));
  };

  const viewports = [
    { name: 'G20-1920x1200@408dpi', width: 753, height: 447, navInset: 48 },
    { name: 'narrow-640x360', width: 640, height: 360, navInset: 0 },
    { name: 'wide-1024x576', width: 1024, height: 576, navInset: 0 },
  ];

  for (const vp of viewports) {
    const effW = vp.width;
    const clampedBottom = vp.navInset > 0 ? Math.min(4, vp.navInset) : 0;
    const effH = vp.height - clampedBottom;
    const fakeMediaAdapter = {
      supported: true,
      storageTargetLabel: '系统相册',
      async capturePhoto() { throw new Error('no stream'); },
      async startRecording() { throw new Error('no stream'); },
    };
    const screen = mount({
      landscapeDocksExpanded: false,
      dev: false,
      dimensions: { width: vp.width, height: vp.height, fontScale: 1 },
      navigationInset: async () => vp.navInset,
      connected: true,
      video: { id: 'front-live', phase: 'connecting' },
      videoSurface: 'front-surface',
      mediaCaptureAdapter: fakeMediaAdapter,
      manualControlBlockedReason: '请先使能电机',
      productionInput: {
        ready: false,
        touchReady: false,
        onDrive() {},
        onTurn() {},
        onInterrupt() {},
      },
      runtimeState: {
        controlLink: 'connected',
        controlAuthority: 'not-held',
        controlOwner: 'none',
        motorState: 'disabled',
        posture: 'sitting',
        faultStatus: 'clear',
        battery: { voltageV: 56.1 },
        signal: { qualityPercent: 100, latencyMs: 12, source: 'controller' },
        joints: [
          { id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 29 },
        ],
      },
      operationReadiness: {
        enableMotor: { ready: true },
        disableMotor: { ready: false },
        stop: { ready: true },
        clearMotorFault: { ready: true },
      },
      operationCallbacks: {
        enableMotor() {},
        stop() {},
        clearMotorFault() {},
      },
      onListGestures: async () => [{ name: 'wave', description: '挥手', durationMs: 2000 }],
      workspaceSettings: {
        themePreference: 'dark',
        onChangeTheme() {},
        alertsEnabled: true,
        onToggleAlerts() {},
        connection: {
          host: '192.168.66.64',
          port: 13145,
          connected: true,
          readonlyConnected: false,
          onConnectControl: async () => true,
          onDisconnect: async () => {},
        },
      },
    });
    await screen.settle();

    // 1. Driving HUD: true fullscreen (SafeAreaView edges=[]), no 48dp bottom dead gap,
    //    notice stack sits strictly below topStatusBarLayer, passive "请先使能电机" does NOT linger,
    //    and redundant video empty text stays hidden over 3D standby.
    const statusBarStyle = flat(screen.find('control-hud-status-bar').props.style);
    const telemetryStyle = flat(screen.find('control-telemetry').props.style);
    const noticeStack = screen.find('control-hud-notice-stack');
    assert.ok(noticeStack, `${vp.name}: notice stack mounts in driving mode`);
    const noticeStyle = flat(noticeStack.props.style);
    assert.ok(noticeStyle.top >= statusBarStyle.height, `${vp.name}: notice stack top ${noticeStyle.top} >= statusBar height ${statusBarStyle.height}`);
    assert.ok(noticeStyle.gap > 0, `${vp.name}: notice stack vertically separates stacked pills`);
    assert.ok(noticeStyle.left >= Math.min(228, Math.round(effW * 0.30)) - 1, `${vp.name}: notice stack clears left telemetry column`);
    assert.ok(telemetryStyle.maxWidth <= effW - 140, `${vp.name}: top-right cluster reserves left Row 1 width`);
    assert.equal(screen.find('control-operation-feedback'), undefined, `${vp.name}: passive "请先使能电机" does not linger permanently on idle HUD`);
    assert.ok(hasDescendant(noticeStack, 'control-hud-video-empty'), `${vp.name}: video empty marker remains mounted in notice stack`);
    assert.equal(flat(screen.find('control-hud-video-empty').props.style).opacity, 0, `${vp.name}: redundant buffering pill stays hidden on 3D standby`);

    // Touching a disabled joystick disc triggers a brief toast instead of permanent text.
    assert.equal(typeof screen.pair.onBlockedPress, 'function', `${vp.name}: blocked joystick wires onBlockedPress`);
    screen.pair.onBlockedPress();
    screen.render();
    assert.match(screen.find('control-hud-notice').props.children.props.children, /请先使能电机/);
    screen.advance(3000);
    assert.equal(screen.find('control-hud-notice'), undefined, `${vp.name}: blocked joystick notice auto-dismisses`);

    // 2. Dual-camera PiP open: notice stack right corridor shifts clear of PiP window.
    expandBottomDocks(screen);
    screen.find('control-hud-camera-count-toggle').props.onPress();
    screen.render();
    const pipStyle = flat(screen.find('control-hud-pip-window').props.style);
    const noticeWithPipStyle = flat(screen.find('control-hud-notice-stack').props.style);
    assert.ok(noticeWithPipStyle.right >= pipStyle.width + pipStyle.right, `${vp.name}: notice stack right ${noticeWithPipStyle.right} clears PiP ${pipStyle.width + pipStyle.right}`);
    screen.find('control-hud-camera-count-toggle').props.onPress();
    screen.render();

    // 3. Speed limit popover clears Row 4 on G20/short stages.
    screen.find('control-hud-speed-limit-toggle').props.onPress();
    screen.render();
    const speedBarStyle = flat(screen.find('control-hud-speed-limit-bar').props.style);
    if (effH < 410) {
      assert.ok(speedBarStyle.top >= 88, `${vp.name}: speed limit bar top ${speedBarStyle.top} clears Row 2/3`);
    }
    screen.find('control-hud-speed-limit-toggle').props.onPress();
    screen.render();

    // 4. Fault active: alertBanner replaces duplicate generic fault feedback and keeps empty video hidden.
    screen.render({
      runtimeState: {
        controlLink: 'connected',
        controlAuthority: 'not-held',
        controlOwner: 'none',
        motorState: 'disabled',
        posture: 'sitting',
        faultStatus: 'active',
        faultSummary: '设备故障，请检查设备状态',
        battery: { voltageV: 56.1 },
      },
    });
    assert.ok(screen.find('control-hud-alert-banner'), `${vp.name}: fault alert banner mounts`);
    assert.equal(screen.find('control-operation-feedback'), undefined, `${vp.name}: duplicate generic fault feedback is deduplicated`);
    assert.equal(flat(screen.find('control-hud-video-empty').props.style).opacity, 0, `${vp.name}: buffering chip collapses under active alert`);
    screen.render({
      runtimeState: {
        controlLink: 'connected',
        controlAuthority: 'not-held',
        controlOwner: 'none',
        motorState: 'disabled',
        posture: 'sitting',
        faultStatus: 'clear',
        battery: { voltageV: 56.1 },
      },
    });

    // 5. Opening Settings, Status Bento, or Action Studio keeps HUD overlays cleanly separated.
    screen.find('control-hud-settings').props.onPress();
    screen.render();
    assert.equal(screen.find('control-operation-feedback'), undefined, `${vp.name}: passive prompt suppressed under Settings`);
    assert.ok(flat(screen.find('control-settings-menu').props.style).top >= 40, `${vp.name}: Settings clears top E-Stop`);
    assert.equal(flat(screen.find('control-hud-video-empty').props.style).opacity, 0, `${vp.name}: buffering chip hidden under Settings`);
    screen.find('control-close-settings').props.onPress();
    screen.render();

    screen.find('control-hud-open-status').props.onPress();
    screen.render();
    assert.equal(screen.find('control-operation-feedback'), undefined, `${vp.name}: passive prompt suppressed under Status Bento`);
    screen.find('status-bento-close').props.onPress();
    screen.render();

    screen.find('control-hud-category-action').props.onPress();
    screen.render();
    assert.equal(screen.find('control-operation-feedback'), undefined, `${vp.name}: passive prompt suppressed under Action Studio`);
    screen.find('control-hud-category-action').props.onPress();
    screen.render();

    // 6. Voice Wing: suppresses passive prompt, clears Row 3 on short stages, and shifts active hudNotice horizontally right.
    screen.find('control-hud-voice-toggle').props.onPress();
    screen.render();
    const wingStyle = flat(screen.find('control-hud-voice-wing').props.style);
    assert.equal(screen.find('control-operation-feedback'), undefined, `${vp.name}: passive prompt suppressed under Voice Wing`);
    if (effH < 410) {
      assert.ok(wingStyle.top >= 92, `${vp.name}: Voice Wing top ${wingStyle.top} clears Row 3`);
    }
    screen.find('control-hud-photo-capture').props.onPress();
    await screen.settle();
    const noticeDuringVoice = flat(screen.find('control-hud-notice-stack').props.style);
    assert.ok(noticeDuringVoice.left >= wingStyle.width, `${vp.name}: active notice left ${noticeDuringVoice.left} clears Voice Wing ${wingStyle.width}`);
    screen.advance(4500);
    screen.find('control-hud-voice-toggle').props.onPress();
    screen.render();

    // 7. Vertical left-edge 升降 rail: opens via Row 3 升降 mode capsule, suppresses passive prompt, anchors active hudNotice at bottom-center, and never shifts rail top.
    expandHudModes(screen);
    screen.find('control-hud-terrain-capsule-height').props.onPress();
    screen.render();
    const overlayStackBefore = flat(screen.find('control-hud-overlay-stack').props.style);
    assert.equal(screen.find('control-operation-feedback'), undefined, `${vp.name}: passive prompt suppressed under BodyHeightPanel`);
    screen.find('control-hud-photo-capture').props.onPress();
    await screen.settle();
    const noticeDuringPanel = flat(screen.find('control-hud-notice-stack').props.style);
    const overlayStackAfter = flat(screen.find('control-hud-overlay-stack').props.style);
    assert.equal(noticeDuringPanel.top, undefined, `${vp.name}: modal/panel notice does not anchor at top`);
    assert.ok(noticeDuringPanel.bottom > 0, `${vp.name}: modal/panel notice anchors cleanly at bottom-center`);
    assert.equal(overlayStackAfter.top, overlayStackBefore.top, `${vp.name}: floating panel top never jumps when hudNotice fires`);
    screen.unmount();
  }
});

test('G20 fullscreen, prominent status pill, zeroing tutorial, G20 switch, Android audio test, and quick-connect work end to end', async () => {
  let g20Starts = 0;
  const quickConnectCalls = [];
  const sitCalls = [];
  const disableMotorCalls = [];
  const setZeroCalls = [];
  const hardware = physicalFixture();
  hardware.controller.state = {
    ...hardware.controller.state,
    status: 'stopped',
    reading: false,
    calibrated: false,
    sample: null,
  };
  const originalStart = hardware.controller.start;
  hardware.controller.start = () => { g20Starts += 1; originalStart(); };

  const screen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 753, height: 471, fontScale: 1 },
    navigationInset: async () => 48,
    connected: true,
    video: { id: 'front-live', phase: 'connecting' },
    videoSurface: 'front-surface',
    g20Controller: hardware.controller,
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'none',
      motorState: 'disabled',
      posture: 'standing',
      faultStatus: 'clear',
      battery: { voltageV: 56.1 },
      joints: [{ id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 29 }],
    },
    operationReadiness: {
      sit: { ready: true },
      disableMotor: { ready: true },
      setZero: { ready: true },
      stop: { ready: true },
    },
    operationCallbacks: {
      sit() { sitCalls.push('sit'); },
      disableMotor() { disableMotorCalls.push('disableMotor'); },
      setZero() { setZeroCalls.push('setZero'); },
      stop() {},
    },
    workspaceSettings: {
      themePreference: 'dark',
      onChangeTheme() {},
      alertsEnabled: true,
      onToggleAlerts() {},
      connection: {
        host: '192.168.66.64',
        port: 13145,
        connected: true,
        readonlyConnected: false,
        onConnectControl: async (host, port) => { quickConnectCalls.push([host, port]); return true; },
        onDisconnect: async () => {},
      },
    },
  });
  await screen.settle();

  // 1. True fullscreen SafeAreaView (no top/bottom inset bars on landscape cameraHud) & prominent Status pill.
  assert.deepEqual([...screen.safeArea.edges], []);
  const statusPill = screen.find('control-hud-open-status');
  assert.ok(statusPill, 'prominent status pill renders');
  assert.match(screen.copy, /状态/);

  // 2. Settings -> 操控: uncalibrated G20 button is tappable, opens 手柄校准, and auto-starts G20 reading via start().
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  const physicalBtn = screen.find('control-setting-source-physical');
  assert.equal(physicalBtn.props.disabled, false, 'G20 button must not silently dead-click when uncalibrated');
  physicalBtn.props.onPress();
  screen.render();
  assert.equal(g20Starts, 1, 'opening G20 calibration auto-starts real reading via start()');
  assert.ok(screen.inputPanel, 'embedded G20InputPanel renders inside settings');
  screen.inputPanel.onStart();
  assert.equal(g20Starts, 2, 'G20InputPanel start button calls start() instead of read-only observe()');
  screen.find('control-settings-subview-back').props.onPress();
  screen.render();

  // 3. Settings -> 图传与音频 -> 声音测试 invokes native TTS/tone + haptic + toast notice.
  screen.find('control-settings-tab-图传与音频').props.onPress();
  screen.render();
  screen.find('control-setting-test-audio').props.onPress();
  await screen.settle();
  assert.ok(screen.audioCalls.length > 0, 'sound test invokes native audio bridge');
  assert.ok(screen.hapticCalls.length > 0, 'sound test triggers haptic feedback');
  assert.ok(screen.find('control-hud-notice'), 'sound test shows toast confirmation');

  // 4. Settings -> 机器狗维护: elevated 电机标零 card + 3-step interactive 标零教程.
  screen.find('control-settings-tab-机器狗维护').props.onPress();
  screen.render();
  assert.ok(screen.find('control-settings-zeroing-card'), 'elevated zeroing card renders in 机器狗维护');
  screen.find('control-settings-zeroing-guide').props.onPress();
  screen.render();
  assert.ok(screen.find('control-settings-subview-zeroing'), 'zeroing tutorial subview opens');
  assert.ok(screen.find('control-zeroing-quick-sit'), 'standing robot exposes quick-sit button inside zeroing guide');
  screen.find('control-zeroing-quick-sit').props.onPress();
  screen.render();
  assert.equal(sitCalls.length, 1, 'quick-sit inside zeroing tutorial dispatches sit');
  assert.ok(screen.find('control-settings-subview-zeroing'), 'quick-sit keeps zeroing tutorial open');

  // Standing -> sitting (with motors enabled) keeps zeroing tutorial open and exposes quick disable-motor CTA.
  screen.render({
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'none',
      motorState: 'enabled',
      posture: 'sitting',
      faultStatus: 'clear',
      battery: { voltageV: 56.1 },
      joints: [{ id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 29 }],
    },
  });
  await screen.settle();
  const quickDisableBtn = screen.find('control-zeroing-quick-disable-motor');
  assert.ok(quickDisableBtn, 'sitting enabled robot exposes quick disable-motor button inside zeroing guide');
  quickDisableBtn.props.onPress();
  screen.render();
  assert.equal(disableMotorCalls.length, 0, 'quick disable-motor inside zeroing tutorial requires confirmation first');
  assert.ok(screen.find('control-immersive-confirm'), 'quick disable-motor opens safety confirmation dialog');
  screen.find('control-immersive-confirm').props.onPress();
  await screen.settle();
  assert.equal(disableMotorCalls.length, 1, 'confirming quick disable-motor inside zeroing tutorial dispatches disableMotor');
  assert.ok(screen.find('control-settings-subview-zeroing'), 'quick disable-motor keeps zeroing tutorial open');

  // Once robot settles into sitting + disabled posture, submit directly inside open zeroing tutorial -> safety confirmation dialog.
  screen.render({
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'none',
      motorState: 'disabled',
      posture: 'sitting',
      faultStatus: 'clear',
      battery: { voltageV: 56.1 },
      joints: [{ id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 29 }],
    },
  });
  await screen.settle();
  screen.find('control-zeroing-guide-submit').props.onPress();
  screen.render();
  assert.ok(screen.find('control-immersive-confirm'), 'zeroing tutorial submit goes through safety confirmation');

  // 5. Settings -> 连接与设备: embedded WifiDiscoveryPanel receives onQuickConnect.
  screen.find('control-immersive-confirm-overlay').props.children[0].props.onPress();
  screen.render();
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  screen.find('control-settings-tab-连接与设备').props.onPress();
  screen.render();
  const discovery = screen.find('control-settings-wifi-discovery');
  assert.equal(typeof discovery.props.onQuickConnect, 'function', 'embedded WifiDiscoveryPanel wires onQuickConnect');
  discovery.props.onQuickConnect('192.168.66.64', 13145);
  await screen.settle();
  assert.deepEqual(quickConnectCalls, [['192.168.66.64', 13145]]);

  screen.unmount();
});

test('G20 physical sticks auto-prepare via touchReady on live movement, release cleanly via onTouchEnd, and yield when robot-remote owns arbiter', () => {
  const hardware = physicalFixture();
  let begins = 0, ends = 0;
  const sent = [];
  const baseInput = {
    ready: false,
    touchReady: true,
    onTouchBegin() { begins++; },
    onTouchEnd() { ends++; },
    onDrive() { },
    onTurn() { },
    onSticks(drive, turn, sampledAt) { sent.push([drive, turn, sampledAt]); },
    onInterrupt() { },
  };
  const screen = mount({
    dev: false,
    ...capableProps(),
    connected: true,
    canUseManualControl: false,
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'none',
      motorState: 'enabled',
      posture: 'standing',
      faultStatus: 'clear',
    },
    g20Controller: hardware.controller,
    inputSource: 'physical',
    productionInput: baseInput,
  });

  // 1. Neutral frames pass neutral fence without auto-preparing or squatting on lease.
  hardware.sample();
  hardware.sample();
  assert.equal(begins, 0);
  assert.equal(sent.length, 0);

  // 2. First live deflection past fence auto-prepares and sends stick sample (no hidden acquire button required).
  hardware.sample({ moving: true });
  assert.equal(begins, 1);
  assert.equal(sent.length, 1);

  // 3. Armed motion continues forwarding, and releasing stick back to neutral calls onTouchEnd cleanly without spamming idle zeros.
  screen.render({ productionInput: { ...baseInput, ready: true } });
  hardware.sample({ moving: true });
  assert.equal(sent.length, 2);
  hardware.sample();
  assert.equal(ends, 1);
  hardware.sample();
  assert.equal(ends, 1);
  assert.equal(sent.length, 2, 'idle neutral G20 frames must not spam 50Hz zeros');

  // 4. When hardware YunZhuo RF or another gRPC client owns robot, G20 SDK forwarding pauses silently.
  for (const owner of ['robot-remote', 'remote']) {
    screen.render({
      runtimeState: {
        controlLink: 'connected',
        controlAuthority: 'not-held',
        controlOwner: owner,
        motorState: 'enabled',
        posture: 'standing',
        faultStatus: 'clear',
      },
      productionInput: { ...baseInput, ready: true },
    });
    const beforeRemote = sent.length;
    hardware.sample({ moving: true });
    assert.equal(sent.length, beforeRemote, `G20 SDK sticks yield silently while ${owner} drives the robot`);
  }

  screen.unmount();
});

test('gestures, policy switches in stationary walking, clearMotorFault, and normal UI cancels never trigger false 10s unconfirmed timeouts; real HUD errors auto-dismiss', async () => {
  const calls = [];
  const baseRuntime = {
    controlLink: 'connected',
    controlAuthority: 'not-held',
    controlOwner: 'none',
    motorState: 'enabled',
    posture: 'standing',
    fsmState: 'standing',
    faultStatus: 'clear',
    policyCatalogStatus: 'synced',
    currentPolicy: { id: 'flat', label: '平地模式' },
    policyOptions: [
      { id: 'flat', label: '平地模式', terrainModeId: 'flat' },
      { id: 'stairs', label: '楼梯模式', terrainModeId: 'stairs' },
    ],
    terrainMode: {
      current: 'flat',
      catalogStatus: 'synced',
      source: 'device',
      options: [
        { id: 'flat', label: '平地模式' },
        { id: 'stairs', label: '楼梯模式' },
      ],
    },
  };
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: true,
    dimensions: { width: 844, height: 390, fontScale: 1 },
    connected: true,
    runtimeState: baseRuntime,
    operationReadiness: {
      stand: { ready: true },
      sit: { ready: true },
      switchPolicy: { ready: true },
      playGesture: { ready: true },
      clearMotorFault: { ready: true },
      stop: { ready: true },
    },
    operationCallbacks: {
      stand: async () => { calls.push('stand'); },
      sit: async () => { calls.push('sit'); },
      switchPolicy: async id => { calls.push(`switch:${id}`); },
      playGesture: async name => { calls.push(`gesture:${name}`); },
      clearMotorFault: async () => { calls.push('clearFault'); },
      stop: async () => { calls.push('stop'); },
    },
    onListGestures: async () => [{ name: 'lie_down', description: '趴下', durationMs: 2000 }],
  });
  await screen.settle();

  // 1. playGesture (趴下 via 动作库) completes cleanly on ACK — advancing past 10s never fires a false timeout banner.
  screen.find('control-hud-category-action').props.onPress();
  await screen.settle();
  screen.find('control-hud-gesture-lie_down').props.onPress();
  screen.render();
  screen.find('control-hud-gesture-execute').props.onPress();
  await screen.settle();
  screen.find('control-hud-gesture-close').props.onPress();
  screen.render();
  assert.deepEqual(calls, ['gesture:lie_down']);
  screen.advance(11_000);
  assert.equal(screen.find('control-operation-feedback'), undefined, 'completed gesture must not expire after 10s');
  assert.doesNotMatch(screen.copy, /结果未确认|请先读取设备状态/);

  // 2. switchPolicy while stationary in walking (posture='unknown', fsmState='walking') confirms cleanly.
  screen.render({
    runtimeState: {
      ...baseRuntime,
      posture: 'unknown',
      fsmState: 'walking',
      speed: { linearMps: 0, lateralMps: 0, yawRps: 0, source: 'device' },
    },
  });
  expandHudModes(screen);
  screen.find('control-hud-terrain-capsule-stairs').props.onPress();
  await screen.settle();
  screen.render({
    runtimeState: {
      ...baseRuntime,
      posture: 'unknown',
      fsmState: 'walking',
      currentPolicy: { id: 'stairs', label: '楼梯模式' },
      terrainMode: { ...baseRuntime.terrainMode, current: 'stairs' },
      speed: { linearMps: 0, lateralMps: 0, yawRps: 0, source: 'device' },
    },
  });
  screen.advance(11_000);
  assert.equal(screen.find('control-operation-feedback'), undefined, 'policy switch in stationary walking confirms cleanly');

  // 3. Normal UI cancellations (onTouchCancel, opening/closing Settings, video stutter) while stand is transitioning do NOT explode into timeout.
  screen.render({ runtimeState: { ...baseRuntime, posture: 'sitting', fsmState: 'grounded' } });
  screen.find('control-hud-quick-stand').props.onPress();
  await screen.settle();
  screen.find('control-surface').props.onTouchCancel();
  screen.render();
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  screen.find('control-close-settings').props.onPress();
  screen.render();
  assert.doesNotMatch(screen.copy, /结果未确认/, 'normal UI cancellation must not fabricate timeout');
  // Standing from grounded followed directly by walking confirms stand cleanly.
  screen.render({ runtimeState: { ...baseRuntime, posture: 'unknown', fsmState: 'walking' } });
  screen.advance(11_000);
  assert.equal(screen.find('control-operation-feedback'), undefined, 'standing into walking confirms without false 10s timeout');

  // 4. clearMotorFault confirms when faultStatus becomes 'clear' (after 2-step confirmation).
  screen.render({ runtimeState: { ...baseRuntime, faultStatus: 'active', faultSummary: '电机告警' } });
  screen.find('control-hud-alert-clear').props.onPress();
  screen.render();
  screen.find('control-hud-alert-clear').props.onPress();
  await screen.settle();
  screen.render({ runtimeState: { ...baseRuntime, faultStatus: 'clear' } });
  screen.advance(11_000);
  assert.equal(screen.find('control-operation-feedback'), undefined, 'clearMotorFault confirms on faultStatus=clear');

  // 5. A real timeout in landscape HUD shows crisp 5-char copy and auto-dismisses after 3.5s instead of sticking forever.
  screen.render({ runtimeState: { ...baseRuntime, posture: 'standing', fsmState: 'standing' } });
  screen.find('control-hud-quick-sit').props.onPress();
  await screen.settle();
  screen.advance(10_000);
  assert.ok(screen.find('control-operation-feedback'), 'real timeout still surfaces briefly on HUD');
  assert.match(screen.copy, /结果未确认/);
  assert.doesNotMatch(screen.copy, /请先读取设备状态/);
  screen.advance(3_500);
  assert.equal(screen.find('control-operation-feedback'), undefined, 'HUD timeout pill auto-dismisses instead of lingering forever');

  screen.unmount();
});

test('landscape HUD displays live walking speed and illuminates 行 gear while fsmState is walking', async () => {
  const flat = style => Object.assign({}, ...(Array.isArray(style) ? style : [style]));
  const screen = mount({
    landscapeDocksExpanded: false,
    dev: false,
    dimensions: { width: 960, height: 600, fontScale: 1 },
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'robot-remote',
      motorState: 'enabled',
      posture: 'unknown',
      fsmState: 'walking',
      faultStatus: 'clear',
      speed: { linearMps: 1.42, lateralMps: 0, yawRps: 0, source: 'device' },
    },
  });
  await screen.settle();

  const speedNode = screen.find('control-hud-hero-speed');
  assert.ok(speedNode);
  assert.equal(speedNode.props.children[0].props.children, '1.4');

  const railItems = screen.find('control-hud-posture-rail').props.children;
  const activeLabels = Array.from(railItems)
    .filter(item => flat(item.props.style).fontWeight === '700')
    .map(item => item.props.children);
  assert.deepEqual(activeLabels, ['行'], 'walking with live speed > 0.04 m/s highlights 行 instead of 停');

  // Stationary walking highlights 站 rather than 停.
  screen.render({
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'robot-remote',
      motorState: 'enabled',
      posture: 'unknown',
      fsmState: 'walking',
      faultStatus: 'clear',
      speed: { linearMps: 0, lateralMps: 0, yawRps: 0, source: 'device' },
    },
  });
  assert.equal(screen.find('control-hud-hero-speed').props.children[0].props.children, '0.0');
  const stationaryLabels = Array.from(screen.find('control-hud-posture-rail').props.children)
    .filter(item => flat(item.props.style).fontWeight === '700')
    .map(item => item.props.children);
  assert.deepEqual(stationaryLabels, ['站'], 'stationary walking highlights 站 instead of 停');

  screen.unmount();
});

test('G20 physical stop triggers Brainstem emergency stop without local lease, dual-camera off clears depth, and alertsEnabled=false suppresses alert banner', async () => {
  const hardware = physicalFixture();
  let interrupted = 0, stops = 0, sent = 0;
  const screen = mount({
    dev: false,
    dimensions: { width: 960, height: 600, fontScale: 1 },
    connected: true,
    g20Controller: hardware.controller,
    inputSource: 'physical',
    workspaceSettings: { alertsEnabled: false },
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'robot-remote',
      motorState: 'enabled',
      posture: 'standing',
      fsmState: 'walking',
      faultStatus: 'active',
      faultSummary: '电机告警',
    },
    operationCallbacks: {
      stop: async () => { stops++; },
      stand: async () => { },
      sit: async () => { },
    },
    productionInput: {
      ready: true,
      onDrive() { sent++; },
      onTurn() { sent++; },
      onSticks() { sent++; },
      onInterrupt() { interrupted++; },
    },
  });
  await screen.settle();

  // alertsEnabled=false suppresses proactive alert banner even with active motor fault.
  assert.equal(screen.find('control-hud-alert'), undefined, 'alertsEnabled=false must hide HUD alert banner');

  // Physical G20 E-Stop button must invoke operationCallbacks.stop even when App holds no local lease.
  hardware.sample({ pressed: ['stop'] });
  await screen.settle();
  assert.ok(interrupted >= 1, 'physical stop still interrupts local input');
  assert.equal(stops, 1, 'physical stop must invoke Brainstem emergency stop even without local lease');

  // Dual-camera off automatically turns off depth mode.
  const depthToggle = screen.find('control-hud-depth-toggle');
  const dualToggle = screen.find('control-hud-dual-camera-toggle');
  if (depthToggle && dualToggle) {
    depthToggle.props.onPress();
    screen.render();
    assert.equal(screen.find('control-hud-depth-toggle').props.accessibilityState?.selected, true);
    dualToggle.props.onPress();
    screen.render();
    assert.equal(screen.find('control-hud-depth-toggle').props.accessibilityState?.selected, false);
  }

  screen.unmount();
});

test('HUD hides misleading avoid toggle, shows control_state badge/cue, and maps yunzhuo_avoid to 遥控避障中', async () => {
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: false,
    dimensions: { width: 960, height: 600, fontScale: 1 },
    connected: true,
    manualControlBlockedReason: '其他设备操控中',
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'remote',
      motorState: 'enabled',
      posture: 'standing',
      faultStatus: 'clear',
    },
    bodyHeight: {
      available: true,
      modeId: 'height',
      active: false,
      supported: true,
      currentHeightM: 0.375,
      targetHeightM: 0.375,
      defaultHeightM: 0.375,
      minHeightM: 0.15,
      maxHeightM: 0.50,
      rateMps: 0.1,
    },
    onSetBodyHeightMode: async () => { },
    onSetBodyHeight: async () => { },
    lingtuControl: {
      available: true,
      origin: 'http://192.168.66.13:5050',
      state: {
        mode: 'teleop_avoid',
        activeMap: null,
        teleopAvoid: true,
        mapSaveAllowed: false,
        switching: false,
        estopActive: false,
        availableModes: ['teleop', 'teleop_avoid', 'map', 'nav', 'explore'],
        controlState: {
          owner: 'yunzhuo_avoid',
          delegated: true,
          awaitCenterUnlock: true,
          delegationDegraded: false,
        },
      },
      controlState: {
        owner: 'yunzhuo_avoid',
        delegated: true,
        awaitCenterUnlock: true,
        delegationDegraded: false,
      },
      controlBadge: { label: '遥控避障', tone: 'ok' },
      controlCue: { label: '摇杆回中解锁', tone: 'warn' },
      localization: null,
      mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
      modeLabel: '避障遥控',
      modeTone: 'normal',
      panelOpen: false,
      setPanelOpen() { },
      busy: false,
      maps: [],
      mapsLoading: false,
      pickingMap: false,
      setPickingMap() { },
      refreshMaps: async () => [],
      switchMode: async () => { },
      toggleAvoid: async () => { },
      stopMode: async () => { },
      saveMap: async () => false,
      cancelMapSave: async () => { },
      clearMapSave() { },
      onEstop() { },
      resetEstop: async () => { },
      onManualTakeover() { },
    },
  });
  await screen.settle();

  // User-selected layout: unified LingTu left tick rail (modes + inline 避障) mounts inside left telemetry.
  const leftTelemetry = screen.find('control-hud-left-telemetry');
  assert.ok(leftTelemetry);
  const lingtuOverlay = screen.find('control-lingtu-overlay');
  assert.ok(lingtuOverlay);
  assert.equal(lingtuOverlay.props.children?.props?.controller?.state?.mode, 'teleop_avoid');
  assert.equal(typeof lingtuOverlay.props.children?.props?.controller?.toggleAvoid, 'function');

  // Routine control-owner badges stay hidden; actionable unlock cue remains visible.
  assert.equal(screen.find('control-hud-lingtu-owner'), undefined);
  assert.equal(screen.find('control-hud-owner-badge'), undefined);
  assert.doesNotMatch(screen.copy, /遥控器控权中|遥控直控|手机手控|网页手控|其他设备控权中/);
  assert.ok(screen.find('control-hud-lingtu-cue'));
  assert.match(screen.copy, /摇杆回中解锁/);

  // Body height rail reports 遥控避障中 instead of misleading 其他设备操控中.
  expandHudModes(screen);
  screen.find('control-hud-terrain-capsule-height').props.onPress();
  screen.render();
  assert.equal(screen.find('control-hud-height-panel').props.accessibilityHint, '遥控避障中');
  assert.match(screen.copy, /遥控避障中/);
  assert.doesNotMatch(screen.copy, /其他设备操控中|需自动充电桩/);

  screen.unmount();
});

test('P0-A/P0-D: G20 physical stop works in touch mode, overlays block sticks, and autonomous nav takeover gates motion', async () => {
  const hardware = physicalFixture();
  let stops = 0;
  let lingtuEstops = 0;
  let takeovers = 0;
  let stickSends = 0;
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: false,
    dimensions: { width: 960, height: 600, fontScale: 1 },
    connected: true,
    inputSource: 'touch',
    g20Controller: hardware.controller,
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'remote',
      motorState: 'enabled',
      fsmState: 'walking',
      posture: 'standing',
      faultStatus: 'clear',
    },
    operationReadiness: {
      stop: { ready: true },
    },
    operationCallbacks: {
      stop: async () => { stops += 1; },
    },
    productionInput: {
      ready: false,
      touchReady: false,
      onDrive() {},
      onTurn() {},
      onSticks() { stickSends += 1; },
      onInterrupt() {},
    },
    lingtuControl: {
      available: true,
      origin: 'http://192.168.50.1:5050',
      state: {
        mode: 'nav',
        activeMap: 'lab_floor_1',
        teleopAvoid: false,
        mapSaveAllowed: false,
        switching: false,
        estopActive: false,
        availableModes: ['teleop', 'nav', 'explore'],
        controlState: { owner: 'autonomy', delegated: false, awaitCenterUnlock: false, delegationDegraded: false },
      },
      controlState: { owner: 'autonomy', delegated: false, awaitCenterUnlock: false, delegationDegraded: false },
      controlBadge: { label: '自主运行', tone: 'ok' },
      controlCue: null,
      localization: null,
      mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
      modeLabel: '导航',
      modeTone: 'active',
      panelOpen: false,
      setPanelOpen() {},
      busy: false,
      maps: ['lab_floor_1'],
      mapsLoading: false,
      pickingMap: false,
      setPickingMap() {},
      refreshMaps: async () => ['lab_floor_1'],
      switchMode: async () => true,
      toggleAvoid: async () => {},
      stopMode: async () => true,
      saveMap: async () => false,
      cancelMapSave: async () => {},
      clearMapSave() {},
      onEstop: async () => { lingtuEstops += 1; return 'unconfirmed'; },
      resetEstop: async () => {},
      onManualTakeover: async () => { takeovers += 1; return false; },
    },
  });
  await screen.settle();

  // 1. Calibrated fresh G20 physical stop key MUST trigger BOTH Brainstem & LingTu E-STOP even in touch input mode!
  hardware.sample({ pressed: ['stop'] });
  await screen.settle();
  assert.equal(stops, 1, 'G20 physical stop must trigger Brainstem stop in touch mode');
  assert.equal(lingtuEstops, 1, 'G20 physical stop must trigger LingTu E-STOP in touch mode');

  // 2. Switch to physical mode while LingTu is in autonomous nav & Brainstem controlOwner='remote':
  //    deflecting stick MUST invoke onManualTakeover without sending non-zero stick commands in the same tick!
  screen.render({ inputSource: 'physical' });
  hardware.sample({ neutral: true });
  hardware.sample({ moving: true });
  await screen.settle();
  assert.equal(takeovers, 1, 'physical stick deflection during autonomous nav must trigger takeover even when controlOwner=remote');
  assert.equal(stickSends, 0, 'non-zero stick samples must not be sent while autonomous exit is unconfirmed');

  // 3. When 3D map picker is open (pickingMap=true), physical sticks are blocked even in teleop!
  screen.render({
    inputSource: 'physical',
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'held',
      controlOwner: 'this-device',
      motorState: 'enabled',
      fsmState: 'standing',
      posture: 'standing',
      faultStatus: 'clear',
    },
    lingtuControl: {
      available: true,
      origin: 'http://192.168.50.1:5050',
      state: { mode: 'teleop_avoid', activeMap: null, teleopAvoid: true, mapSaveAllowed: false, switching: false, estopActive: false, availableModes: ['teleop', 'nav'], controlState: null },
      controlState: null, controlBadge: null, controlCue: null, localization: null,
      mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
      modeLabel: '避障', modeTone: 'normal', panelOpen: false, setPanelOpen() {}, busy: false, maps: [], mapsLoading: false,
      pickingMap: true, setPickingMap() {}, refreshMaps: async () => [], switchMode: async () => true, toggleAvoid: async () => {},
      stopMode: async () => true, saveMap: async () => false, cancelMapSave: async () => {}, clearMapSave() {},
      onEstop: async () => 'confirmed', resetEstop: async () => {}, onManualTakeover: async () => true,
    },
  });
  hardware.sample({ neutral: true });
  hardware.sample({ moving: true });
  await screen.settle();
  assert.equal(stickSends, 0, 'physical sticks must be blocked while 3D map picker overlay is open');
  screen.unmount();
});

test('dual-path E-STOP waits for dispatched LingTu stop even when available=false and portrait stop stays enabled while submitted', async () => {
  let resolveBrainstemStop;
  let resolveLingtuStop;
  const screen = mount({
    dev: false,
    dimensions: { width: 390, height: 844, fontScale: 1 },
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'held',
      controlOwner: 'this-device',
      motorState: 'enabled',
      fsmState: 'standing',
      posture: 'standing',
      faultStatus: 'clear',
    },
    operationReadiness: {
      stop: { ready: true },
    },
    operationCallbacks: {
      stop: () => new Promise(resolve => { resolveBrainstemStop = resolve; }),
    },
    lingtuControl: {
      available: false,
      origin: 'http://192.168.50.1:5050',
      state: null,
      controlState: null, controlBadge: null, controlCue: null, localization: null,
      mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
      modeLabel: '避障', modeTone: 'normal', panelOpen: false, setPanelOpen() {}, busy: false, maps: [], mapsLoading: false,
      pickingMap: false, setPickingMap() {}, refreshMaps: async () => [], switchMode: async () => true, toggleAvoid: async () => {},
      stopMode: async () => true, saveMap: async () => false, cancelMapSave: async () => {}, clearMapSave() {},
      onEstop: () => new Promise(resolve => { resolveLingtuStop = resolve; }),
      resetEstop: async () => {}, onManualTakeover: async () => true,
    },
  });
  await screen.settle();

  // Trigger E-STOP in portrait layout.
  const stopBtn = screen.find('control-action-stop');
  assert.ok(stopBtn);
  stopBtn.props.onPress();
  await screen.settle();
  // While submitted, portrait stop button MUST remain enabled so operator can re-press E-STOP!
  assert.equal(screen.find('control-action-stop')?.props?.disabled, false, 'portrait E-STOP must remain repeatable while submitted');

  // Brainstem stop resolves and robot reports stopped, while LingTu E-STOP is still pending!
  resolveBrainstemStop();
  screen.render({
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'none',
      motorState: 'disabled',
      fsmState: 'grounded',
      posture: 'sitting',
      faultStatus: 'clear',
    },
  });
  await screen.settle();
  const statusPendingNode = screen.find('control-action-status-stop');
  const statusPending = Array.isArray(statusPendingNode?.props?.children)
    ? statusPendingNode.props.children.join('')
    : String(statusPendingNode?.props?.children ?? '');
  assert.ok(!statusPending.includes('已完成'), `must not report 已完成 while LingTu E-STOP is still pending, got: ${statusPending}`);

  // LingTu E-STOP resolves unconfirmed -> must surface 停止未确认 (failed).
  resolveLingtuStop('unconfirmed');
  await screen.settle();
  const statusFailedNode = screen.find('control-action-status-stop');
  const statusFailed = Array.isArray(statusFailedNode?.props?.children)
    ? statusFailedNode.props.children.join('')
    : String(statusFailedNode?.props?.children ?? '');
  assert.ok(statusFailed.includes('停止未确认'), `expected 停止未确认 after LingTu unconfirmed, got: ${statusFailed}`);
  screen.unmount();
});

test('landscape HUD and portrait mode list support all 5 slots (flat, stairs, platform, spin/handstand, jump)', async () => {
  const switched = [];
  const runtimeWithAll5 = {
    controlLink: 'connected',
    controlAuthority: 'held',
    controlOwner: 'this-device',
    posture: 'standing',
    fsmState: 'standing',
    motorState: 'enabled',
    faultStatus: 'clear',
    currentPolicy: { id: 'flat', label: '平地模式', terrainModeId: 'flat' },
    policyCatalogStatus: 'synced',
    policyOptions: [
      { id: 'flat', label: '平地模式', terrainModeId: 'flat' },
      { id: 'stairs', label: '楼梯模式', terrainModeId: 'stairs' },
      { id: 'platform', label: '高台模式', terrainModeId: 'platform' },
      { id: 'handstand', label: '陀螺模式', terrainModeId: 'spin' },
      { id: 'jump', label: '跳跃模式', terrainModeId: 'jump' },
    ],
    terrainMode: {
      current: 'flat',
      catalogStatus: 'synced',
      source: 'device',
      options: [
        { id: 'flat', label: '平地模式' },
        { id: 'stairs', label: '楼梯模式' },
        { id: 'platform', label: '高台模式' },
        { id: 'spin', label: '陀螺模式' },
        { id: 'jump', label: '跳跃模式' },
      ],
    },
  };
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: true,
    dimensions: { width: 844, height: 390, fontScale: 1 },
    connected: true,
    runtimeState: runtimeWithAll5,
    operationReadiness: { switchPolicy: { ready: true } },
    operationCallbacks: { switchPolicy: async id => { switched.push(id); } },
  });
  await screen.settle();
  expandHudModes(screen);
  assert.ok(screen.find('control-hud-terrain-row-0'));
  assert.ok(screen.find('control-hud-terrain-capsule-flat'));
  assert.ok(screen.find('control-hud-terrain-capsule-stairs'));
  assert.ok(screen.find('control-hud-terrain-capsule-platform'));
  assert.ok(screen.find('control-hud-terrain-capsule-spin'));
  assert.ok(screen.find('control-hud-terrain-capsule-jump'));
  assert.match(screen.copy, /陀螺/);
  assert.match(screen.copy, /跳跃/);

  screen.find('control-hud-terrain-capsule-spin').props.onPress();
  await screen.settle();
  screen.find('control-hud-terrain-capsule-jump').props.onPress();
  await screen.settle();
  assert.deepEqual(switched, ['handstand', 'jump']);
  screen.unmount();
});

test('dual-stance X and elbow UI shows only activated modes, hides unactivated height, and switches stance cleanly', async () => {
  const switched = [];
  const policyOptions = [
    { id: 'flat', label: '平地模式', terrainModeId: 'flat' },
    { id: 'stairs', label: '楼梯模式', terrainModeId: 'stairs' },
    { id: 'elbow_flat', label: '全肘平地', terrainModeId: 'flat', stance: 'elbow' },
    { id: 'elbow_jump', label: '全肘跳跃', terrainModeId: 'jump', stance: 'elbow' },
  ];
  const baseRuntime = {
    controlLink: 'connected',
    controlAuthority: 'held',
    controlOwner: 'this-device',
    posture: 'standing',
    fsmState: 'standing',
    motorState: 'enabled',
    faultStatus: 'clear',
    policyCatalogStatus: 'synced',
    policyOptions,
  };
  const xRuntime = {
    ...baseRuntime,
    currentPolicy: { id: 'flat', label: '平地模式', terrainModeId: 'flat' },
    terrainMode: {
      current: 'flat',
      catalogStatus: 'synced',
      source: 'device',
      options: [
        { id: 'flat', label: '平地模式' },
        { id: 'stairs', label: '楼梯模式' },
      ],
    },
  };
  const hiddenHeight = {
    available: false,
    modeId: null,
    active: false,
    supported: false,
    currentHeightM: null,
    targetHeightM: null,
    defaultHeightM: 0.375,
    minHeightM: 0.25,
    maxHeightM: 0.50,
    rateMps: 0.05,
  };
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: true,
    dimensions: { width: 844, height: 390, fontScale: 1 },
    connected: true,
    runtimeState: xRuntime,
    bodyHeight: hiddenHeight,
    operationReadiness: { switchPolicy: { ready: true } },
    operationCallbacks: { switchPolicy: async id => { switched.push(id); } },
  });
  await screen.settle();

  // Starts folded as inline horizontal pill: [ X式 ▸ | 平地 ▸ ].
  assert.equal(screen.find('control-hud-stance-menu'), undefined);
  assert.equal(screen.find('control-hud-terrain-row-0'), undefined);
  assert.equal(screen.find('control-hud-mode-header').props.children.props.children, 'X式 ▸');
  assert.equal(screen.find('control-hud-mode-drawer-toggle').props.children.props.children, '平地 ▸');

  // Tap [ X式 ▸ ] -> fans out [ X式 全肘 ‹ ] inline; tap 全肘 -> switches policy AND fans out modes inline.
  screen.find('control-hud-mode-header').props.onPress();
  await screen.settle();
  assert.ok(screen.find('control-hud-stance-menu'));
  assert.ok(screen.find('control-hud-stance-x'));
  assert.ok(screen.find('control-hud-stance-elbow'));
  assert.equal(screen.find('control-hud-stance-x').props.disabled, false);
  assert.equal(screen.find('control-hud-stance-x').props.accessibilityState.selected, true);
  assert.equal(screen.find('control-hud-stance-elbow').props.disabled, false);
  assert.equal(screen.find('control-hud-stance-elbow').props.accessibilityState.selected, false);

  screen.find('control-hud-stance-elbow').props.onPress();
  await screen.settle();
  assert.deepEqual(switched, ['elbow_flat']);

  screen.render({
    runtimeState: {
      ...baseRuntime,
      currentPolicy: { id: 'elbow_flat', label: '全肘平地', terrainModeId: 'flat', stance: 'elbow' },
      terrainMode: {
        current: 'flat',
        catalogStatus: 'synced',
        source: 'device',
        options: [
          { id: 'flat', label: '全肘平地' },
          { id: 'jump', label: '全肘跳跃' },
        ],
      },
    },
    bodyHeight: {
      ...hiddenHeight,
      available: true,
      modeId: 'elbow_height',
    },
  });
  await screen.settle();
  assert.equal(screen.find('control-hud-stance-menu'), undefined, 'picking stance closes stance menu');
  assert.equal(screen.find('control-hud-mode-header').props.children.props.children, '全肘 ▸');
  assert.equal(screen.find('control-hud-mode-drawer-toggle').props.children.props.children, '‹');
  assert.ok(screen.find('control-hud-terrain-row-0'), 'switching stance auto-expands mode options inline');
  assert.ok(screen.find('control-hud-terrain-capsule-flat'));
  assert.ok(screen.find('control-hud-terrain-capsule-jump'));
  assert.ok(screen.find('control-hud-terrain-capsule-height'));
  assert.equal(screen.find('control-hud-terrain-capsule-stairs'), undefined);
  assert.equal(screen.find('control-hud-terrain-capsule-platform'), undefined);
  assert.equal(screen.find('control-hud-terrain-capsule-spin'), undefined);

  screen.find('control-hud-terrain-capsule-jump').props.onPress();
  await screen.settle();
  assert.deepEqual(switched, ['elbow_flat', 'elbow_jump']);

  // Tapping ‹ folds back to [ 全肘 ▸ | 跳跃 ▸ ]; tapping again re-expands inline.
  screen.find('control-hud-mode-drawer-toggle').props.onPress();
  await screen.settle();
  assert.equal(screen.find('control-hud-terrain-row-0'), undefined);
  screen.find('control-hud-mode-drawer-toggle').props.onPress();
  await screen.settle();
  assert.ok(screen.find('control-hud-terrain-row-0'));

  // Bottom primary dock & camera dock fold into compact pills and expand cleanly without mutating motor state.
  assert.ok(screen.find('control-hud-motor-power'));
  assert.ok(screen.find('control-hud-quick-stand'));
  screen.find('control-hud-primary-dock-toggle').props.onPress();
  await screen.settle();
  assert.equal(screen.find('control-hud-motor-power'), undefined);
  assert.equal(screen.find('control-hud-quick-stand'), undefined);
  assert.ok(screen.find('control-hud-primary-dock-toggle'));
  screen.find('control-hud-primary-dock-toggle').props.onPress();
  await screen.settle();
  assert.ok(screen.find('control-hud-motor-power'));
  assert.ok(screen.find('control-hud-quick-stand'));

  assert.ok(screen.find('control-hud-photo-capture'));
  assert.ok(screen.find('control-hud-camera-count-toggle'));
  screen.find('control-hud-camera-dock-toggle').props.onPress();
  await screen.settle();
  assert.equal(screen.find('control-hud-photo-capture'), undefined);
  assert.equal(screen.find('control-hud-camera-count-toggle'), undefined);
  assert.ok(screen.find('control-hud-camera-dock-toggle'));
  screen.find('control-hud-camera-dock-toggle').props.onPress();
  await screen.settle();
  assert.ok(screen.find('control-hud-photo-capture'));
  assert.ok(screen.find('control-hud-camera-count-toggle'));

  // Re-open stance dropdown from [ 全肘 ▸ ] and switch back to X式.
  screen.find('control-hud-mode-header').props.onPress();
  await screen.settle();
  assert.ok(screen.find('control-hud-stance-menu'));
  screen.find('control-hud-stance-x').props.onPress();
  await screen.settle();
  assert.deepEqual(switched, ['elbow_flat', 'elbow_jump', 'flat']);

  screen.render({
    runtimeState: {
      ...xRuntime,
      policyOptions: [
        { id: 'flat', label: '平地模式', terrainModeId: 'flat' },
        { id: 'stairs', label: '楼梯模式', terrainModeId: 'stairs' },
      ],
    },
    bodyHeight: hiddenHeight,
  });
  await screen.settle();
  assert.equal(screen.find('control-hud-stance-menu'), undefined);
  assert.equal(screen.find('control-hud-stance-x'), undefined);
  assert.equal(screen.find('control-hud-stance-elbow'), undefined);
  assert.equal(screen.find('control-hud-mode-header').props.children.props.children, '常规');
  screen.unmount();

  const portraitSwitched = [];
  const portrait = mount({
    dev: false,
    dimensions: { width: 430, height: 900, fontScale: 1 },
    connected: true,
    runtimeState: xRuntime,
    operationReadiness: { switchPolicy: { ready: true } },
    operationCallbacks: { switchPolicy: async id => { portraitSwitched.push(id); } },
  });
  await portrait.settle();
  assert.ok(portrait.find('control-portrait-stance-x'));
  assert.ok(portrait.find('control-portrait-stance-elbow'));
  assert.equal(portrait.find('control-portrait-stance-x').props.disabled, true);
  assert.equal(portrait.find('control-portrait-stance-elbow').props.disabled, false);
  assert.ok(portrait.find('control-terrain-mode-flat'));
  assert.ok(portrait.find('control-terrain-mode-stairs'));
  assert.equal(portrait.find('control-terrain-mode-platform'), undefined);
  assert.equal(portrait.find('control-terrain-mode-spin'), undefined);
  assert.equal(portrait.find('control-terrain-mode-jump'), undefined);

  portrait.find('control-portrait-stance-elbow').props.onPress();
  await portrait.settle();
  assert.deepEqual(portraitSwitched, ['elbow_flat']);
  portrait.unmount();
});

test('cold-start settling curtain blocks portrait flash before Android orientation settles and app.json keeps dark splash config', () => {
  const appSource = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const curtainIdx = appSource.indexOf('testID="landscape-settling-curtain"');
  const guardIdx = appSource.indexOf('<LandscapeGuard />');
  assert.ok(curtainIdx > 0 && guardIdx > curtainIdx, 'App.tsx must render dark settling curtain before LandscapeGuard');
  assert.match(
    appSource,
    /viewportWidth <= 0 \|\| viewportHeight <= 0 \|\| \(portraitGuardActive && Platform\.OS === 'android' && !androidPortraitSettled\)/,
  );

  const appConfig = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  const splashPlugin = appConfig.expo.plugins.find(entry => Array.isArray(entry) && entry[0] === 'expo-splash-screen');
  assert.ok(splashPlugin, 'app.json must configure expo-splash-screen');
  assert.equal(splashPlugin[1].backgroundColor, '#141414');
  assert.equal(splashPlugin[1].dark?.backgroundColor, '#141414');
});

test('first render on landscape viewport renders immersive HUD immediately before onLayout fires', async () => {
  const screen = mount({
    skipInitialLayout: true,
    dev: false,
    landscapeDocksExpanded: false,
    dimensions: { width: 853, height: 480, fontScale: 1 },
  });
  await screen.settle();
  assert.ok(screen.find('control-landscape-hud'));
  assert.ok(screen.find('control-immersive-surface'));
  assert.equal(screen.scroll, undefined);
  assert.equal(screen.find('control-runtime-summary'), undefined);
  assert.equal(screen.navigationCalls.at(-1), true);
  screen.unmount();
});

test('disconnected landscape HUD displays X式/全肘 stance switcher preview with 全肘 disabled offline', async () => {
  const switched = [];
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: false,
    connected: false,
    dimensions: { width: 853, height: 480, fontScale: 1 },
    operationCallbacks: { switchPolicy: async id => { switched.push(id); } },
  });
  await screen.settle();
  assert.equal(screen.find('control-hud-mode-header').props.children.props.children, 'X式 ▸');
  screen.find('control-hud-mode-header').props.onPress();
  await screen.settle();
  assert.ok(screen.find('control-hud-stance-menu'));
  assert.equal(screen.find('control-hud-stance-x').props.accessibilityState.selected, true);
  assert.equal(screen.find('control-hud-stance-elbow').props.disabled, true);
  screen.find('control-hud-stance-elbow').props.onPress();
  await screen.settle();
  assert.deepEqual(switched, []);
  screen.unmount();
});

test('StandbyScene3D fades directly from #141414 dark curtain into 3D without startup static JPG poster', () => {
  const nativeSource = readFileSync(new URL('../src/components/StandbyScene3D.tsx', import.meta.url), 'utf8');
  const webSource = readFileSync(new URL('../src/components/StandbyScene3D.web.tsx', import.meta.url), 'utf8');

  assert.match(nativeSource, /darkCurtain:\s*\{\s*backgroundColor:\s*'#141414'/);
  assert.match(nativeSource, /canRender3d\s*\?\s*\(\s*!curtainHidden\s*\?/);
  assert.match(nativeSource, /testID="control-standby-3d-curtain"/);
  assert.doesNotMatch(nativeSource, /!posterHidden\s*\|\|\s*!canRender3d/);

  assert.match(webSource, /darkCurtain:\s*\{\s*backgroundColor:\s*'#141414'/);
  assert.match(webSource, /failed\s*\?\s*\(\s*<StaticPosterLayer/);
  assert.match(webSource, /testID="control-standby-3d-curtain"/);
  assert.doesNotMatch(webSource, /!posterHidden\s*\|\|\s*failed/);
});

test('zeroing guide disable-motor shortcut enforces grounded posture and keeps confirmation modal', async () => {
  let disables = 0;
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: true,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    runtimeState: {
      controlLink: 'connected',
      posture: 'standing',
      fsmState: 'standing',
      motorState: 'enabled',
      controlAuthority: 'not-held',
    },
    operationReadiness: {
      sit: { ready: true },
      disableMotor: { ready: true },
      setZero: { ready: false, blockedReason: '请先失能电机' },
    },
    operationCallbacks: {
      sit: async () => { },
      disableMotor: async () => { disables += 1; },
      setZero: async () => { },
    },
  });
  await screen.settle();
  screen.find('control-hud-settings').props.onPress();
  await screen.settle();
  screen.find('control-settings-tab-机器狗维护').props.onPress();
  await screen.settle();
  screen.find('control-settings-zeroing-guide').props.onPress();
  await screen.settle();

  // While standing, zeroing disable-motor shortcut MUST NOT be exposed so one tap cannot drop the robot.
  assert.equal(screen.find('control-zeroing-quick-disable-motor'), undefined);
  assert.equal(disables, 0);

  // Once grounded/sitting, tapping the shortcut MUST open confirmation instead of skipping confirmation.
  screen.render({
    runtimeState: {
      controlLink: 'connected',
      posture: 'sitting',
      fsmState: 'grounded',
      motorState: 'enabled',
      controlAuthority: 'not-held',
    },
  });
  await screen.settle();
  const groundedBtn = screen.find('control-zeroing-quick-disable-motor');
  assert.ok(groundedBtn, 'grounded enabled robot exposes quick disable-motor button');
  groundedBtn.props.onPress();
  await screen.settle();
  assert.equal(disables, 0, 'disableMotor in zeroing guide must require explicit confirmation');
  const confirmBtn = screen.find('control-immersive-confirm');
  assert.ok(confirmBtn, 'confirmation modal must render above open zeroing guide');
  confirmBtn.props.onPress();
  await screen.settle();
  assert.equal(disables, 1, 'confirming inside zeroing guide must execute disableMotor');
  screen.unmount();
});

test('HUD emergency stop stays reachable via known LingTu origin after Brainstem gRPC link drops', async () => {
  let estopCalls = 0;
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: true,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: false,
    runtimeState: { controlLink: 'disconnected' },
    operationReadiness: { stop: { ready: false, blockedReason: '控制链未连接' } },
    operationCallbacks: {},
    lingtuControl: {
      available: false,
      origin: 'http://192.168.1.94:8080',
      state: null,
      controlState: null,
      controlBadge: null,
      controlCue: null,
      modeLabel: '避障遥控',
      modeTone: 'normal',
      panelOpen: false,
      setPanelOpen() { },
      busy: false,
      maps: [],
      mapsLoading: false,
      pickingMap: false,
      localization: null,
      mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
      setPickingMap() { },
      refreshMaps: async () => [],
      switchMode: async () => { },
      toggleAvoid: async () => { },
      stopMode: async () => { },
      saveMap: async () => false,
      cancelMapSave: async () => { },
      clearMapSave() { },
      onEstop: async () => { estopCalls += 1; return 'confirmed'; },
      resetEstop: async () => { },
      onManualTakeover() { },
    },
  });
  await screen.settle();
  const stopBtn = screen.find('control-hud-stop');
  assert.ok(stopBtn);
  assert.equal(stopBtn.props.disabled, false, 'HUD E-STOP must stay enabled whenever LingTu origin is known');
  stopBtn.props.onPress();
  await screen.settle();
  assert.equal(estopCalls, 1, 'HUD E-STOP must dispatch LingTu HTTP safety stop after gRPC link loss');
  screen.unmount();
});

test('recovery cancel stays reachable and dispatches immediately while recovery start is still in flight', async () => {
  const sent = [];
  let releaseStart;
  const idleStatus = {
    service: 'ready', phase: 'absent', sessionSelected: false, modelConfigured: true,
    enableSequenceVerified: true, stableStand: false, locomotionAvailable: true,
    activeModeId: 'flat', reason: 'none', detail: '', heartbeatFresh: null, heartbeatError: null,
  };
  const recoveryProfile = {
    current: 'flat', available: ['flat'], descriptions: [], currentDescription: '',
    modeCapabilities: [{ id: 'recovery', kind: 'recovery-action', label: '摔倒恢复', available: true, availability: 'available', profileId: 'recovery', unavailableReason: '' }],
  };
  const onCommand = async (cmd) => {
    sent.push(cmd);
    if (cmd === 'enter') return { ...idleStatus, phase: 'selected', sessionSelected: true };
    if (cmd === 'enable') return { ...idleStatus, phase: 'enabled', sessionSelected: true };
    if (cmd === 'start') {
      return new Promise(resolve => {
        releaseStart = () => resolve({ ...idleStatus, phase: 'getting-up', sessionSelected: true });
      });
    }
    return idleStatus;
  };

  // Landscape HUD path — two-step confirmation starts recovery!
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: true,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    runtimeState: { controlLink: 'connected', posture: 'sitting', fsmState: 'grounded', motorState: 'enabled' },
    recovery: { status: idleStatus, profile: recoveryProfile, onCommand },
  });
  await screen.settle();
  screen.find('control-hud-posture-recover').props.onPress();
  await screen.settle();
  screen.find('control-hud-posture-recover').props.onPress();
  await screen.settle();
  assert.deepEqual(sent, ['enter', 'enable', 'start']);

  // While start is still pending (status still idle), landscape posture recover chip must offer enabled Cancel.
  const cancelChip = screen.find('control-hud-posture-recover');
  assert.ok(cancelChip);
  assert.equal(cancelChip.props.disabled, false, 'Cancel must remain clickable while recovery Start is in flight');
  assert.equal(cancelChip.props.accessibilityLabel, '取消恢复');
  cancelChip.props.onPress();
  await screen.settle();
  assert.deepEqual(sent, ['enter', 'enable', 'start', 'cancel']);
  releaseStart?.();
  await screen.settle();
  screen.unmount();

  // Portrait path — two-step inline confirmation starts and flips to Cancel in place!
  sent.length = 0;
  const portrait = mount({
    dev: false,
    dimensions: { width: 430, height: 900, fontScale: 1 },
    connected: true,
    runtimeState: { controlLink: 'connected', posture: 'sitting', fsmState: 'grounded', motorState: 'enabled' },
    recovery: { status: idleStatus, profile: recoveryProfile, onCommand },
  });
  await portrait.settle();
  portrait.find('control-terrain-mode-recovery').props.onPress();
  await portrait.settle();
  portrait.find('control-terrain-mode-recovery').props.onPress();
  await portrait.settle();
  const portraitCancel = portrait.find('control-terrain-mode-recovery');
  assert.ok(portraitCancel);
  assert.equal(portraitCancel.props.disabled, false);
  assert.equal(portraitCancel.props.accessibilityLabel, '取消恢复');
  portraitCancel.props.onPress();
  await portrait.settle();
  assert.deepEqual(sent, ['enter', 'enable', 'start', 'cancel']);
  releaseStart?.();
  await portrait.settle();
  portrait.unmount();
});

test('swapping primary camera assigns zOrder 0 surface to full-screen slot and zOrder 1 surface to PiP slot', async () => {
  const frontMain = { type: 'VideoPlayer', props: { camera: 'front', zOrder: 0 } };
  const frontPip = { type: 'VideoPlayer', props: { camera: 'front', zOrder: 1 } };
  const rearMain = { type: 'VideoPlayer', props: { camera: 'rear', zOrder: 0 } };
  const rearPip = { type: 'VideoPlayer', props: { camera: 'rear', zOrder: 1 } };
  const findVideoPlayers = (node, acc = []) => {
    if (!node || typeof node !== 'object') return acc;
    if (Array.isArray(node)) {
      for (const item of node) findVideoPlayers(item, acc);
      return acc;
    }
    if (node.type === 'VideoPlayer') acc.push(node.props);
    if (node.props?.surface) findVideoPlayers(node.props.surface, acc);
    if (node.props?.children) findVideoPlayers(node.props.children, acc);
    return acc;
  };
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: true,
    defaultDualCameraEnabled: true,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    video: { id: 'front', phase: 'receiving', error: null },
    videoSurface: frontMain,
    videoPipSurface: frontPip,
    rearVideo: { id: 'rear', phase: 'receiving', error: null },
    rearVideoSurface: rearPip,
    rearVideoMainSurface: rearMain,
  });
  await screen.settle();
  const pipBefore = findVideoPlayers(screen.find('control-hud-pip-window'));
  assert.deepEqual(pipBefore, [{ camera: 'rear', zOrder: 1 }]);
  const allBefore = findVideoPlayers(screen.find('control-immersive-surface'));
  assert.ok(allBefore.some(p => p.camera === 'front' && p.zOrder === 0));

  // Swap primary camera to rear -> rear becomes zOrder 0 main feed, front becomes zOrder 1 PiP feed.
  screen.find('control-hud-camera-swap').props.onPress();
  await screen.settle();
  const pipAfter = findVideoPlayers(screen.find('control-hud-pip-window'));
  assert.deepEqual(pipAfter, [{ camera: 'front', zOrder: 1 }]);
  const allAfter = findVideoPlayers(screen.find('control-immersive-surface'));
  assert.ok(allAfter.some(p => p.camera === 'rear' && p.zOrder === 0));
  assert.equal(allAfter.some(p => p.camera === 'rear' && p.zOrder === 1), false);
  screen.unmount();
});

test('patchControlPreferences serializes concurrent alert and HUD preference writes without clobbering fields', async () => {
  const storage = new Map();
  const realPrefsMod = { exports: {} };
  const localStorageStub = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, val) => { storage.set(key, String(val)); },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/features/control/controlPreferences.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: realPrefsMod,
    exports: realPrefsMod.exports,
    require(name) {
      if (name === 'react-native') return { Platform: { OS: 'web' } };
      throw new Error(`Unexpected controlPreferences dep: ${name}`);
    },
    localStorage: localStorageStub,
    Promise,
    JSON,
    Math,
    Number,
    Object,
    Array,
    setTimeout,
    clearTimeout,
  });
  const [afterAlerts, afterSensitivity] = await Promise.all([
    realPrefsMod.exports.patchControlPreferences({ alertsEnabled: false }),
    realPrefsMod.exports.patchControlPreferences({ sensitivityPercent: 130 }),
  ]);
  assert.equal(afterAlerts.alertsEnabled, false);
  assert.equal(afterSensitivity.alertsEnabled, false, 'HUD sensitivity patch must preserve alertsEnabled toggled concurrently');
  assert.equal(afterSensitivity.sensitivityPercent, 130);
  const reloaded = await realPrefsMod.exports.loadControlPreferences();
  assert.equal(reloaded.alertsEnabled, false);
  assert.equal(reloaded.sensitivityPercent, 130);
});

test('leaveFirmwareSubview uses web confirm instead of no-op react-native-web Alert.alert when firmware update is busy', () => {
  const controlSrc = readFileSync(new URL('../src/screens/ControlScreen.tsx', import.meta.url), 'utf8');
  const fwSrc = readFileSync(new URL('../src/screens/FirmwareUpdateScreen.tsx', import.meta.url), 'utf8');
  assert.match(
    controlSrc,
    /const leaveFirmwareSubview = \(onLeave: \(\) => void\) => \{[\s\S]*?if \(Platform\.OS === 'web'\)[\s\S]*?confirmFn/,
    'ControlScreen leaveFirmwareSubview must use a web-capable confirmation on Platform.OS === web',
  );
  assert.match(
    fwSrc,
    /const handleBackPress = useCallback\(\(\) => \{[\s\S]*?if \(Platform\.OS === 'web'\)[\s\S]*?confirmFn/,
    'FirmwareUpdateScreen handleBackPress must use a web-capable confirmation on Platform.OS === web',
  );
});

test('explicit stop of G20 input is respected across background and foreground even with saved calibration', () => {
  // 1. User starts with physical G20 active and hasSavedCalibration: true, then explicitly taps 停止读取.
  {
    const hardware = physicalFixture();
    let starts = 0;
    let stops = 0;
    const sources = [];
    hardware.controller.state = {
      ...hardware.controller.state,
      hasSavedCalibration: true,
    };
    hardware.controller.start = () => {
      starts += 1;
      hardware.controller.state = { ...hardware.controller.state, reading: true, status: 'reading' };
    };
    hardware.controller.stop = () => {
      stops += 1;
      hardware.controller.state = { ...hardware.controller.state, reading: false, status: 'stopped', sample: null };
    };
    const screen = mount({
      dev: false,
      ...capableProps(),
      g20Controller: hardware.controller,
      onInputSourceChange: next => sources.push(next),
    });
    screen.find('control-input-source-physical').props.onPress();
    screen.render();
    assert.equal(sources.at(-1), 'physical');

    openSettings(screen, 'control-open-input');
    screen.render();
    assert.ok(screen.inputPanel, 'expected G20InputPanel to open');
    screen.inputPanel.onStop();
    screen.render();
    assert.equal(stops, 1);
    assert.equal(sources.at(-1), 'touch', 'explicit G20 stop must fall back to touch input');

    // Background and return to foreground: must NOT auto-restart G20 or re-arm physical restore.
    screen.background();
    screen.render();
    screen.background('active');
    screen.render();
    assert.equal(starts, 0, 'explicitly stopped G20 must not restart on foreground even with hasSavedCalibration: true');
    assert.equal(sources.at(-1), 'touch');

    // Reopening input settings after an explicit stop must also wait for an explicit 开始读取 tap.
    screen.inputPanel.onClose();
    screen.render();
    openSettings(screen, 'control-open-input');
    screen.render();
    assert.equal(starts, 0, 'reopening input settings must not undo an explicit stop');

    // Explicitly tapping 开始读取 resumes normally.
    screen.inputPanel.onStart();
    screen.render();
    assert.equal(starts, 1);
    screen.unmount();
  }

  // 2. Active G20 reading (without explicit stop) DOES resume on foreground after OS background suspension.
  {
    const hardware = physicalFixture();
    let starts = 0;
    hardware.controller.state = {
      ...hardware.controller.state,
      hasSavedCalibration: true,
    };
    hardware.controller.start = () => {
      starts += 1;
      hardware.controller.state = { ...hardware.controller.state, reading: true, status: 'reading' };
    };
    const screen = mount({
      dev: false,
      ...capableProps(),
      g20Controller: hardware.controller,
    });
    // Simulate OS suspension stopping native G20 while app goes background.
    hardware.controller.state = { ...hardware.controller.state, reading: false, status: 'stopped', sample: null };
    screen.background();
    screen.render();
    screen.background('active');
    screen.render();
    assert.equal(starts, 1, 'G20 that was actively reading before suspension should resume on foreground');
    screen.unmount();
  }

  // 3. Saved calibration alone while stopped from the start must NOT trigger auto-start on foreground.
  {
    const hardware = physicalFixture();
    let starts = 0;
    hardware.controller.state = {
      ...hardware.controller.state,
      reading: false,
      status: 'stopped',
      calibrated: false,
      hasSavedCalibration: true,
      sample: null,
    };
    hardware.controller.start = () => { starts += 1; };
    const screen = mount({
      dev: false,
      ...capableProps(),
      g20Controller: hardware.controller,
    });
    screen.background();
    screen.render();
    screen.background('active');
    screen.render();
    assert.equal(starts, 0, 'saved calibration alone is not a request to start G20 on foreground');
    screen.unmount();
  }
});

test('Android back dismisses active motor confirmation inside zeroing guide before exiting the zeroing subview', async () => {
  const dismissRef = { current: null };
  const screen = mount({
    dev: false,
    ...capableProps(),
    dimensions: { fontScale: 1, width: 960, height: 540 },
    landscapeDocksExpanded: true,
    video: { id: 'front', phase: 'receiving', error: null },
    dismissWorkspaceOverlayRef: dismissRef,
    runtimeState: {
      controlLink: 'connected',
      controlOwner: 'none',
      controlAuthority: 'not-held',
      motorState: 'enabled',
      posture: 'sitting',
      fsmState: 'grounded',
      motionState: 'standing',
      faultStatus: 'none',
      policyCatalogStatus: 'synced',
      currentPolicy: { id: 'flat', label: '平地模式' },
    },
    operationReadiness: {
      sit: { ready: true },
      disableMotor: { ready: true },
      setZero: { ready: false, blockedReason: '请先失能电机' },
    },
    operationCallbacks: {
      stand: () => Promise.resolve(),
      sit: () => Promise.resolve(),
      stop: () => Promise.resolve(),
      enableMotor: () => Promise.resolve(),
      disableMotor: () => Promise.resolve(),
      setZero: () => Promise.resolve(),
      clearMotorFault: () => Promise.resolve(),
      switchPolicy: () => Promise.resolve(),
    },
  });
  await screen.settle();

  // Open settings in camera HUD -> 机器狗维护 -> zeroing guide -> trigger motor disable (opens confirmation overlay inside settings).
  screen.find('control-hud-settings').props.onPress();
  await screen.settle();
  screen.find('control-settings-tab-机器狗维护').props.onPress();
  await screen.settle();
  const guideBtn = screen.find('control-settings-zeroing-guide');
  assert.ok(guideBtn, 'expected zeroing guide button on 机器狗维护 settings tab');
  guideBtn.props.onPress();
  await screen.settle();
  assert.match(screen.copy, /电机标零教程/, 'expected zeroing guide subview to open');
  const disableBtn = screen.find('control-zeroing-quick-disable-motor');
  assert.ok(disableBtn, 'expected quick disable-motor button inside zeroing guide');
  disableBtn.props.onPress();
  await screen.settle();
  assert.ok(screen.find('control-immersive-confirm'), 'expected motor confirmation overlay');

  // First Back dismisses the motor confirmation while keeping the zeroing guide open.
  assert.equal(dismissRef.current?.(), true);
  await screen.settle();
  assert.equal(screen.find('control-immersive-confirm'), undefined, 'first Back must dismiss motor confirmation');
  assert.match(screen.copy, /电机标零教程/, 'first Back must keep zeroing guide open');

  // Second Back exits the zeroing guide subview.
  assert.equal(dismissRef.current?.(), true);
  await screen.settle();
  assert.doesNotMatch(screen.copy, /电机标零教程/, 'second Back exits zeroing guide');
  screen.unmount();
});

test('landscape HUD displays active stairs Normal/High speed caps and pushes global speedLimitScale to Brainstem', async () => {
  const pushedScales = [];
  const pushedModes = [];
  let failFirstBusy = true;
  const screen = mount({
    dev: false,
    ...capableProps(),
    dimensions: { fontScale: 1, width: 960, height: 540 },
    landscapeDocksExpanded: true,
    connected: true,
    speedMode: 'normal',
    speedLimit: {
      mode: 'normal',
      scale: 1.0,
      serverScaleSupported: true,
      normalVxMax: 1.0,
      highVxMax: 3.8,
      effectiveVxMax: 1.0,
      effectiveVyMax: 0.6,
      effectiveYawMax: 1.0,
    },
    onChangeSpeedMode: async (mode, scale) => {
      pushedModes.push([mode, scale]);
    },
    onChangeSpeedLimitScale: async scale => {
      if (failFirstBusy) {
        failFirstBusy = false;
        throw Object.assign(new Error('busy'), { code: 'busy' });
      }
      pushedScales.push(scale);
    },
    runtimeState: {
      controlLink: 'connected',
      controlOwner: 'robot-remote',
      controlAuthority: 'not-held',
      motorState: 'enabled',
      posture: 'standing',
      fsmState: 'walking',
      faultStatus: 'clear',
      policyCatalogStatus: 'synced',
      currentPolicy: { id: 'stairs', label: '楼梯模式' },
    },
  });
  await screen.settle();

  screen.find('control-hud-speed-limit-toggle').props.onPress();
  await screen.settle();
  assert.match(screen.copy, /标准 1\.0/, 'expected stairs Normal label 1.0');
  assert.match(screen.copy, /高速 3\.8/, 'expected stairs High label 3.8');

  // Decrease speed limit twice (100% -> 80%): first attempt hits transient busy and retries after 250ms.
  screen.find('control-hud-speed-limit-dec').props.onPress();
  await screen.settle();
  screen.find('control-hud-speed-limit-dec').props.onPress();
  await screen.settle();
  screen.advance(100);
  await screen.settle();
  assert.equal(pushedScales.length, 0, 'first busy rejection must schedule retry');
  screen.advance(260);
  await screen.settle();
  assert.equal(pushedScales.at(-1), 0.8, 'expected global speed scale 0.8 pushed to Brainstem after busy retry');
  assert.match(screen.copy, /0\.8/, 'expected speed sign badge to show effective 0.8 m/s');

  // Switching to High mode passes current slider scale (0.8) atomically.
  screen.find('control-hud-speed-mode-high').props.onPress();
  await screen.settle();
  screen.find('control-high-speed-confirm').props.onPress();
  await screen.settle();
  assert.deepEqual(pushedModes.at(-1), ['high', 0.8], 'high mode confirmation must send current slider scale atomically');
  screen.unmount();
});

test('Astra Round-2 regressions: superseded STOP, no-STOP auto-restore block, fatal body-height/dropout latch, safe mixed-fault clear, and targeted clear completion', async () => {
  // 1. Superseded STOP edge triggers E-Stop and resets motion gates so the next stick push cannot drive until re-neutral.
  let listener = null;
  let stopCalls = 0;
  const driveCalls = [];
  const g20Mock = {
    state: {
      available: true, reading: true, status: 'reading', calibrated: true, calibrating: false,
      sample: { generation: 1, sequence: 1, configurationReady: true, requestStartedAtMonotonicMs: 10 },
      buttons: { stop: { channel: 12, rest: 1050, pressed: 1950, tolerance: 72 } },
      axes: { leftX: { channel: 3 }, leftY: { channel: 2 }, rightX: { channel: 0 }, rightY: { channel: 1 } },
      message: null, vector: null, pressed: [],
    },
    start() {}, stop() {}, setLiveUiSync() {},
    beginCalibration() {}, applyDefaultPreset() {}, learnAxis() {}, learnButton() {}, finishCalibration() {}, clearCalibration() {},
    subscribe(fn) { listener = fn; return () => { listener = null; }; },
    isFresh(_g, seq) { return seq !== 3; },
    captureFence() { return 5; },
  };
  const baseRuntime = {
    controlLink: 'connected',
    controlAuthority: 'held',
    controlOwner: 'this-device',
    motorState: 'enabled',
    posture: 'standing',
    fsmState: 'standing',
    faultStatus: 'clear',
    policyCatalogStatus: 'synced',
    currentPolicy: { id: 'stairs', label: '楼梯模式' },
    joints: [{ id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 38 }],
  };
  const bodyHeightModeCalls = [];
  const bodyHeightSetCalls = [];
  const clearFaultPayloads = [];
  const screen = mount({
    dev: false,
    dimensions: { fontScale: 1, width: 960, height: 540 },
    landscapeDocksExpanded: true,
    connected: true,
    autoSelectPhysical: true,
    g20Controller: g20Mock,
    canUseManualControl: true,
    bodyHeight: { supported: true, available: true, active: false, minHeightM: 0.2, maxHeightM: 0.45, defaultHeightM: 0.32, currentHeightM: 0.32, targetHeightM: 0.32 },
    onSetBodyHeightMode: async enabled => { bodyHeightModeCalls.push(enabled); },
    onSetBodyHeight: async h => { bodyHeightSetCalls.push(h); },
    productionInput: {
      ready: true, touchReady: true,
      onDrive: v => driveCalls.push(v),
      onTurn: () => {},
      onSticks: d => driveCalls.push(d),
      onInterrupt: () => {},
    },
    runtimeState: baseRuntime,
    operationReadiness: { stop: { ready: true }, clearMotorFault: { ready: true }, stand: { ready: true } },
    operationCallbacks: {
      stop: async () => { stopCalls += 1; },
      clearMotorFault: async ids => { clearFaultPayloads.push(ids); },
      stand: async () => {},
    },
  });
  await screen.settle();
  // Seed neutral frame (seq 2, fresh=true) -> physical sticks armed.
  listener({
    sample: { generation: 1, sequence: 2, configurationReady: true, requestStartedAtMonotonicMs: 20 },
    frame: { vector: { leftX: 0, leftY: 0, rightX: 0, rightY: 0 }, pressed: [], neutral: true },
  });
  // Frame 3: superseded STOP press!
  listener({
    sample: { generation: 1, sequence: 3, configurationReady: true, requestStartedAtMonotonicMs: 30 },
    frame: { vector: { leftX: 0, leftY: 0, rightX: 0, rightY: 0 }, pressed: ['stop'], neutral: false },
    supersededStop: true,
  });
  assert.equal(stopCalls, 1, 'superseded STOP edge must trigger physical E-Stop');
  // Frame 4: STOP released + stick pushed forward immediately without re-neutral -> MUST BE BLOCKED!
  driveCalls.length = 0;
  listener({
    sample: { generation: 1, sequence: 4, configurationReady: true, requestStartedAtMonotonicMs: 40 },
    frame: { vector: { leftX: 0, leftY: -0.9, rightX: 0, rightY: 0 }, pressed: [], neutral: false },
  });
  assert.equal(driveCalls.length, 0, 'stick motion right after superseded STOP must stay blocked until re-neutral');

  // 2. Auto-restore physical path MUST refuse restoring physical mode if re-calibrated without a valid STOP button.
  g20Mock.state = { ...g20Mock.state, calibrating: true, calibrated: false, buttons: {} };
  screen.render({ g20Controller: { ...g20Mock } });
  g20Mock.state = { ...g20Mock.state, calibrating: false, calibrated: true, buttons: {} };
  screen.render({ g20Controller: { ...g20Mock } });
  assert.equal(screen.find('control-hud-alert-banner'), undefined);
  // Sticks must remain ignored because source dropped to touch and did NOT auto-restore physical without STOP.
  driveCalls.length = 0;
  listener({
    sample: { generation: 1, sequence: 5, configurationReady: true, requestStartedAtMonotonicMs: 50 },
    frame: { vector: { leftX: 0, leftY: 0, rightX: 0, rightY: 0 }, pressed: [], neutral: true },
  });
  listener({
    sample: { generation: 1, sequence: 6, configurationReady: true, requestStartedAtMonotonicMs: 60 },
    frame: { vector: { leftX: 0, leftY: -0.8, rightX: 0, rightY: 0 }, pressed: [], neutral: false },
  });
  assert.equal(driveCalls.length, 0, 'auto-restore without STOP must not re-enable physical stick forwarding');

  // 3. Decoded fatal joint fault (0x08 with faultStatus='clear') blocks body-height and stays latched on motor telemetry dropout.
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: [{ id: '0', label: '右前髋', source: 'device', online: true, fault: 'active', errors: [0x08], temperatureC: 40 }],
    },
  });
  const heightToggle = screen.find('control-hud-body-height-toggle');
  if (heightToggle) {
    heightToggle.props.onPress();
    screen.render();
  }
  assert.equal(bodyHeightModeCalls.length, 0, 'decoded fatal joint fault must block entering body-height mode');
  // Transient motor telemetry dropout (joints: undefined) while still connected MUST preserve the fatal latch!
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: undefined,
    },
  });
  if (screen.find('control-hud-body-height-toggle')) {
    screen.find('control-hud-body-height-toggle').props.onPress();
    screen.render();
  }
  assert.equal(bodyHeightModeCalls.length, 0, 'transient motor telemetry dropout must not unlock a latched fatal joint fault');

  // 4. Mixed fault (J0: 0x40 clearable + 70°C non-clearable warn + faultStatus='active') must NOT degrade to Clear-All.
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'active',
      joints: [{ id: '0', label: '右前髋', source: 'device', online: true, fault: 'active', errors: [0x40], temperatureC: 70 }],
    },
  });
  assert.equal(screen.find('control-hud-alert-clear'), undefined, 'blocked per-joint clear must NEVER degrade to Clear-All');

  // 5. Targeted clear (J1: 0x40 with faultStatus='clear') sends [1] and does NOT falsely confirm while J1 still has 0x40.
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x40], temperatureC: 40 },
      ],
    },
  });
  assert.ok(screen.find('control-hud-alert-clear'));
  screen.find('control-hud-alert-clear').props.onPress();
  screen.render();
  screen.find('control-hud-alert-clear').props.onPress();
  await screen.settle();
  assert.deepEqual([...clearFaultPayloads.at(-1)], [1], 'targeted clear must pass only clearable joint [1]');
  // Still reporting 0x40 on J1 after 10s -> must NOT have prematurely confirmed!
  screen.advance(10_500);
  assert.match(screen.copy, /结果未确认/, 'targeted clear must not falsely confirm while J1 still reports 0x40');

  // 6. Secondary fault replacement (A+B -> A+C) triggers a fresh alert haptic.
  const hapticsBefore = screen.hapticCalls.filter(k => k === 'alert').length;
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'active',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'active', errors: [0x01], temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40 },
      ],
    },
  });
  const hapticsAB = screen.hapticCalls.filter(k => k === 'alert').length;
  assert.equal(hapticsAB, hapticsBefore + 1);
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'active',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'active', errors: [0x01], temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x10], temperatureC: 40 },
      ],
    },
  });
  assert.equal(screen.hapticCalls.filter(k => k === 'alert').length, hapticsAB + 1, 'secondary fault replacement must fire a new alert haptic');
  screen.unmount();
});

test('Astra Round-3 regressions: hook-fresh->screen-superseded STOP, press/release/press retry, unreachable STOP=3000, offline/partial/backfill fatal latch, recovery fatal block, clear-fault confirmation freeze, targeted clear proof, dismiss banner sync, settings 2-step clear, and pre-AppState native background restore', async () => {
  const standardChannelSettings = Array.from({ length: 16 }, (_, channelIndex) => ({
    channelIndex, index: channelIndex + 1, mapping: channelIndex + 1, min: 1050, middle: 1500, max: 1950, reverse: false,
  }));
  let listener = null;
  let freshnessMode = 'fresh';
  let stopCalls = 0;
  let recoveryCommands = [];
  const clearFaultPayloads = [];
  const driveCalls = [];
  let g20StartCalls = 0;
  const g20Mock = {
    state: {
      status: 'reading', reading: true, available: true, calibrated: true, calibrating: false,
      autoControllable: true, backgroundPaused: false,
      sample: { configurationReady: true, channelSettings: standardChannelSettings },
      axes: { leftX: { channel: 3, sign: 1, center: 1500, min: 1050, max: 1950 }, leftY: { channel: 2, sign: -1, center: 1500, min: 1050, max: 1950 }, rightX: { channel: 0, sign: 1, center: 1500, min: 1050, max: 1950 }, rightY: { channel: 1, sign: -1, center: 1500, min: 1050, max: 1950 } },
      buttons: { stop: { channel: 12, rest: 1050, pressed: 1950, tolerance: 72 } },
      vector: null, pressed: [], message: null, hasSavedCalibration: true,
    },
    start: () => { g20StartCalls += 1; },
    stop: () => {},
    observe: () => {},
    setLiveUiSync: () => {},
    subscribe: fn => { listener = fn; return () => { listener = null; }; },
    isFresh: () => freshnessMode === 'fresh',
    checkFreshness: () => freshnessMode,
    captureFence: () => 10,
  };
  const baseRuntime = {
    controlLink: 'connected',
    controlAuthority: 'not-held',
    controlOwner: 'none',
    fsmState: 'standing',
    posture: 'standing',
    motorState: 'enabled',
    faultStatus: 'clear',
    policyCatalogStatus: 'synced',
    currentPolicy: { id: 'flat', label: '平地' },
    availablePolicies: [{ id: 'flat', label: '平地' }, { id: 'stairs', label: '楼梯' }],
    joints: [
      { id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 40 },
      { id: '1', label: '右前大', source: 'device', online: true, temperatureC: 40 },
    ],
  };
  const readinessAll = {
    stop: { ready: true }, stand: { ready: true }, sit: { ready: true },
    enableMotor: { ready: true }, disableMotor: { ready: true },
    clearMotorFault: { ready: true }, switchPolicy: { ready: true },
    setZero: { ready: true }, playGesture: { ready: true },
  };
  const callbacks = {
    stop: async () => { stopCalls += 1; },
    stand: async () => {},
    sit: async () => {},
    enableMotor: async () => {},
    disableMotor: async () => {},
    clearMotorFault: async jointIds => { clearFaultPayloads.push(jointIds); },
    switchPolicy: async () => {},
    setZero: async () => {},
    playGesture: async () => {},
  };
  let resolveEnterRecovery = null;
  const screen = mount({
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    inputSource: 'physical',
    autoSelectPhysical: true,
    g20Controller: g20Mock,
    operationTargetKey: 'target-r3',
    faultDeviceKey: 'DOSO-THUNDER-1111',
    runtimeState: baseRuntime,
    operationReadiness: readinessAll,
    operationCallbacks: callbacks,
    recovery: {
      status: {
        service: 'ready', phase: 'absent', sessionSelected: false, modelConfigured: true,
        enableSequenceVerified: true, stableStand: false, locomotionAvailable: true,
        activeModeId: 'flat', reason: 'none', detail: '', heartbeatFresh: true, heartbeatError: null,
      },
      profile: {
        available: ['flat', 'recovery'], current: 'flat', descriptions: [], currentDescription: '',
        modeCapabilities: [
          { id: 'flat', label: '平地', kind: 'locomotion', available: true, active: true, requiresGroundedAndIdle: false },
          { id: 'recovery', label: '摔倒恢复', kind: 'recovery-action', available: true, active: false, requiresGroundedAndIdle: false },
        ],
      },
      onCommand: async cmd => {
        recoveryCommands.push(cmd);
        if (cmd === 'enter') {
          await new Promise(resolve => { resolveEnterRecovery = resolve; });
        }
        return {
          service: 'ready', phase: cmd === 'enter' ? 'selected' : 'enabled', sessionSelected: true,
          modelConfigured: true, enableSequenceVerified: true, stableStand: false, locomotionAvailable: true,
          activeModeId: 'recovery', reason: 'none', detail: '', heartbeatFresh: true, heartbeatError: null,
        };
      },
    },
    productionInput: {
      ready: true, touchReady: true,
      onDrive: v => driveCalls.push(v), onTurn: () => {}, onInterrupt: () => {},
      onSticks: d => driveCalls.push(d),
    },
  });
  await screen.settle();

  // 1. R3-P0-01: Frame 3 STOP pressed was fresh at hook (no supersededStop), then became superseded
  // before ControlScreen ran -> MUST still trigger STOP! Then superseded release (seq 4) + seq 5 press -> 2nd STOP!
  freshnessMode = 'superseded';
  listener({
    sample: { generation: 1, sequence: 3, configurationReady: true, requestStartedAtMonotonicMs: 20 },
    frame: { vector: { leftX: 0, leftY: -0.9, rightX: 0, rightY: 0 }, pressed: ['stop'], neutral: false },
  });
  assert.equal(stopCalls, 1, 'R3-P0-01: hook-fresh -> screen-superseded STOP must still fire');
  assert.equal(driveCalls.length, 0, 'superseded STOP must never forward stick motion');
  listener({
    sample: { generation: 1, sequence: 4, configurationReady: true, requestStartedAtMonotonicMs: 30 },
    frame: { vector: { leftX: 0, leftY: 0, rightX: 0, rightY: 0 }, pressed: [], neutral: false },
    supersededStop: true,
  });
  listener({
    sample: { generation: 1, sequence: 5, configurationReady: true, requestStartedAtMonotonicMs: 40 },
    frame: { vector: { leftX: 0, leftY: 0, rightX: 0, rightY: 0 }, pressed: ['stop'], neutral: false },
    supersededStop: true,
  });
  assert.equal(stopCalls, 2, 'R3-P0-01: superseded release (seq 4) must re-arm retry STOP (seq 5)');
  freshnessMode = 'fresh';

  // 2. R3-P1-10: Native backgroundPaused fires BEFORE RN appActive becomes false -> switches to touch
  // while preserving physical auto-restore on resume!
  let reportedSource = 'physical';
  screen.render({ onInputSourceChange: next => { reportedSource = next; } });
  g20Mock.state = { ...g20Mock.state, status: 'stopped', reading: false, backgroundPaused: true };
  screen.render({ g20Controller: { ...g20Mock }, inputSource: undefined, onInputSourceChange: next => { reportedSource = next; } });
  assert.equal(reportedSource, 'touch', 'backgroundPaused must temporarily switch source to touch');
  screen.background('background');
  screen.background('active');
  assert.ok(g20StartCalls >= 1, 'R3-P1-10: returning to foreground after native pre-AppState background must restart G20');
  g20Mock.state = { ...g20Mock.state, status: 'reading', reading: true, backgroundPaused: false };
  screen.render({ g20Controller: { ...g20Mock }, inputSource: undefined, onInputSourceChange: next => { reportedSource = next; } });
  assert.equal(reportedSource, 'physical', 'R3-P1-10: physical mode must auto-restore after native pre-AppState background');

  // 3. R3-P0-02: Unreachable STOP button (pressed=3000 > channel max=1950) refuses auto-switch into physical mode.
  const unreachableScreen = mount({
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    autoSelectPhysical: true,
    g20Controller: {
      ...g20Mock,
      state: {
        ...g20Mock.state,
        autoControllable: undefined,
        buttons: { stop: { channel: 12, rest: 1050, pressed: 3000, tolerance: 72 } },
      },
    },
    onInputSourceChange: next => { unreachableSource = next; },
    runtimeState: baseRuntime,
    operationReadiness: readinessAll,
    operationCallbacks: callbacks,
  });
  let unreachableSource = 'touch';
  await unreachableScreen.settle();
  assert.equal(unreachableSource, 'touch', 'R3-P0-02: unreachable STOP pressed=3000 must block physical auto-select');
  unreachableScreen.unmount();

  // 4. R3-P0-03 & R3-P0-04: Offline J1 with 0x08 latches fatal across partial telemetry ([J0 only]) and
  // identity backfill during empty dropout, AND blocks recovery begin AND aborts mid-sequence recovery!
  const fallenRuntime = {
    ...baseRuntime,
    fsmState: 'grounded',
    posture: 'sitting',
    motorState: 'disabled',
    faultStatus: 'clear',
    joints: [
      { id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 40 },
      { id: '1', label: '右前大', source: 'device', online: false, fault: 'active', errors: [0x08], temperatureC: 40 },
    ],
  };
  screen.render({ runtimeState: fallenRuntime, faultDeviceKey: 'DOSO-THUNDER-1111' });
  const recoverBtnFatal = screen.find('control-hud-posture-recover');
  assert.equal(recoverBtnFatal?.props?.disabled, true, 'R3-P0-04: decoded fatal fault on offline J1 must disable recovery begin');
  recoverBtnFatal?.props?.onPress?.();
  await screen.settle();
  assert.equal(recoveryCommands.length, 0, 'R3-P0-04: recovery must not send enter/enable/start while fatal fault is active');
  // Partial telemetry reporting only healthy J0 + subsequent identity backfill during empty dropout keeps fatal latched!
  screen.render({
    runtimeState: { ...fallenRuntime, joints: [{ id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 40 }] },
    faultDeviceKey: 'DOSO-THUNDER-1111',
  });
  screen.render({
    runtimeState: { ...fallenRuntime, joints: [] },
    faultDeviceKey: 'robot-a-confirmed',
  });
  assert.equal(screen.find('control-hud-posture-recover')?.props?.disabled, true, 'R3-P0-03: partial telemetry + identity backfill must NOT unlock J1 fatal latch');
  // Explicitly bring J1 back online & error-free -> unlocks cleanly!
  screen.render({
    runtimeState: {
      ...fallenRuntime,
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
      ],
    },
    faultDeviceKey: 'robot-a-confirmed',
  });
  assert.equal(screen.find('control-hud-posture-recover')?.props?.disabled, false);
  // Start recovery while healthy (2-step confirm) -> mid-sequence fatal arrives before `enter` finishes -> MUST abort before `enable`!
  screen.find('control-hud-posture-recover').props.onPress();
  screen.render();
  screen.find('control-hud-posture-recover').props.onPress();
  screen.render();
  screen.render({ runtimeState: fallenRuntime, faultDeviceKey: 'robot-a-confirmed' });
  resolveEnterRecovery?.();
  await screen.settle();
  assert.deepEqual(recoveryCommands, ['enter'], 'R3-P0-04: mid-sequence fatal fault must abort recovery before enable/start');

  // Clear fatal by bringing J1 back online & explicitly healthy first, then inject clearable 0x02.
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
      ],
    },
    faultDeviceKey: 'robot-a-confirmed',
  });
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'active',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40 },
      ],
    },
    faultDeviceKey: 'robot-a-confirmed',
  });

  // 5. R3-P0-05: 1st tap arms targeted [1]; motor telemetry dropout before 2nd tap auto-resets confirmation
  // and NEVER dispatches Clear-All (`undefined`).
  const clearBtn1 = screen.find('control-hud-alert-clear');
  assert.ok(clearBtn1);
  clearBtn1.props.onPress(); // 1st tap -> confirming for [1]
  screen.render();
  screen.render({
    runtimeState: { ...baseRuntime, faultStatus: 'active', joints: [] },
    faultDeviceKey: 'robot-a-confirmed',
  });
  const afterDropoutClear = screen.find('control-hud-alert-clear');
  afterDropoutClear?.props?.onPress?.(); // Must only start a new confirmation or be blocked, NEVER immediately dispatch Clear-All!
  await screen.settle();
  assert.equal(clearFaultPayloads.length, 0, 'R3-P0-05: dropout between 1st and 2nd clear tap must reset confirmation and never degrade to Clear-All');

  // Non-clearable fault (0x04 overtemp) followed by empty motor dropout MUST keep clearFaultAllowed=false!
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'active',
      joints: [{ id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x04], temperatureC: 80 }],
    },
    faultDeviceKey: 'robot-a-confirmed',
  });
  screen.render({
    runtimeState: { ...baseRuntime, faultStatus: 'active', joints: [] },
    faultDeviceKey: 'robot-a-confirmed',
  });
  assert.equal(screen.find('control-hud-alert-clear'), undefined, 'R3-P0-05: non-clearable joint fault followed by motor dropout must never enable Clear-All');

  // 6. R3-P1-11: Targeted clearMotorFault([1]) rejects pre-clear, missing J1, offline J1, escalated J1,
  // and confirms ONLY when a fresh post-clear motor snapshot shows J1 online & error-free.
  screen.advance(5_100); // expire prior recovery error toast cleanly
  const j1ClearableJoints = [
    { id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 40 },
    { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40 },
  ];
  screen.render({
    runtimeState: { ...baseRuntime, faultStatus: 'clear', joints: j1ClearableJoints },
    faultDeviceKey: 'robot-a-confirmed',
  });
  screen.find('control-hud-alert-clear').props.onPress();
  screen.render();
  screen.find('control-hud-alert-clear').props.onPress();
  await screen.settle();
  assert.deepEqual([...clearFaultPayloads.at(-1)], [1]);
  // Missing J1 (partial telemetry), offline J1, and escalated J1 (0x04) must ALL fail to confirm!
  screen.render({
    runtimeState: { ...baseRuntime, faultStatus: 'clear', joints: [{ id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 40 }] },
    faultDeviceKey: 'robot-a-confirmed',
  });
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: false, temperatureC: 40 },
      ],
    },
    faultDeviceKey: 'robot-a-confirmed',
  });
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x04], temperatureC: 80 },
      ],
    },
    faultDeviceKey: 'robot-a-confirmed',
  });
  screen.advance(10_500);
  assert.match(screen.copy, /结果未确认/, 'R3-P1-11: missing/offline/escalated J1 must NOT confirm targeted clear');

  // Now dispatch targeted clear again and supply a FRESH online healthy J1 snapshot -> confirms cleanly (no 10s timeout)!
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40 },
      ],
    },
    faultDeviceKey: 'robot-a-confirmed',
  });
  screen.find('control-hud-alert-clear').props.onPress();
  screen.render();
  screen.find('control-hud-alert-clear').props.onPress();
  await screen.settle();
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
      ],
    },
    faultDeviceKey: 'robot-a-confirmed',
  });
  screen.advance(10_500);
  assert.doesNotMatch(screen.copy, /结果未确认/, 'R3-P1-11: fresh online healthy J1 snapshot must confirm targeted clear and cancel 10s timeout');

  // 7. R3-P2-01 & R3-P2-02: Closing FaultListPanel dismisses under effectiveFaultDeviceKey and mutes HUD alert banner!
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'active',
      joints: [{ id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40 }],
    },
    faultDeviceKey: 'robot-a-confirmed',
  });
  assert.ok(screen.find('control-hud-alert-banner'), 'active undismissed fault shows HUD alert banner');
  screen.find('control-hud-fault-badge').props.onPress(); // opens FaultListPanel
  screen.render();
  screen.find('control-hud-fault-badge').props.onPress(); // closes FaultListPanel -> calls dismissAll(aggregatedHudFaults, effectiveFaultDeviceKey)
  screen.render();
  assert.equal(screen.find('control-hud-alert-banner'), undefined, 'R3-P2-01/02: closing FaultListPanel must mute HUD alert banner under effectiveFaultDeviceKey');

  // 8. R3-P2-03: Maintenance Settings clearMotorFault chip uses 2-step target-bound confirmation!
  const beforeSettingsClear = clearFaultPayloads.length;
  screen.find('control-hud-settings').props.onPress();
  screen.render();
  screen.find('control-settings-tab-机器狗维护')?.props?.onPress?.();
  screen.render();
  const settingsClear = screen.find('control-settings-clear-fault');
  assert.ok(settingsClear);
  settingsClear.props.onPress(); // 1st tap -> arms confirmation, does NOT dispatch yet!
  screen.render();
  assert.equal(clearFaultPayloads.length, beforeSettingsClear, 'R3-P2-03: 1st tap in Maintenance Settings must only arm confirmation');
  screen.find('control-settings-clear-fault').props.onPress(); // 2nd tap -> dispatches targeted [1]!
  await screen.settle();
  assert.equal(clearFaultPayloads.length, beforeSettingsClear + 1);
  assert.deepEqual([...clearFaultPayloads.at(-1)], [1]);
  screen.unmount();
});

test('Astra Round-4 regressions: 1500ms stale controlLink preserves fatal latch, J31 major/generic and epoch change block Clear-All/reuse, ambiguous frame keeps G20 STOP gate enabled, targeted clear rejects device-B/unknown/pre-dispatch, overtemp dismiss hides banner, and portrait recovery exit disables under fatal', async () => {
  const clearFaultPayloads = [];
  const recoveryCalls = [];
  let stopCalls = 0;
  let clearFaultResolver = null;
  let g20Subscriber = null;
  const g20Controller = {
    state: {
      available: true, status: 'reading', reading: true, calibrated: true, calibrating: false,
      autoControllable: true, backgroundPaused: false, message: null,
      sample: {
        requestId: 'r4', generation: 1, sequence: 1, receivedAtMonotonicMs: 100, requestStartedAtMonotonicMs: 100,
        channels: Array(16).fill(1500),
        channelSettings: Array.from({ length: 16 }, (_, channelIndex) => ({
          channelIndex, index: channelIndex + 1, mapping: channelIndex + 1, min: 1050, middle: 1500, max: 1950, reverse: false,
        })),
        controlMode: 'USA', configurationReady: true,
      },
      axes: { leftX: { channel: 0, min: 1050, center: 1500, max: 1950, sign: 1 } },
      buttons: { stop: { channel: 12, rest: 1050, pressed: 1950, tolerance: 72 } },
    },
    isFresh: () => true,
    checkFreshness: () => 'fresh',
    captureFence: () => 50,
    subscribe(cb) { g20Subscriber = cb; return () => { g20Subscriber = null; }; },
    start() {}, observe() {}, stop() {}, setLiveUiSync() {},
  };
  const baseRuntime = {
    controlLink: 'connected', controlAuthority: 'not-held', controlOwner: 'none',
    posture: 'standing', fsmState: 'standing', motorState: 'enabled', faultStatus: 'clear',
    policyCatalogStatus: 'synced', currentPolicy: { id: 'flat', label: '平地' },
    availablePolicies: [{ id: 'flat', label: '平地' }, { id: 'stairs', label: '楼梯' }],
    joints: [
      { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', temperatureC: 40 },
      { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', temperatureC: 40 },
    ],
  };
  const readyRecovery = {
    status: {
      service: 'ready', phase: 'absent', sessionSelected: false,
      modelConfigured: true, enableSequenceVerified: true, stableStand: false,
      locomotionAvailable: false, activeModeId: null, reason: 'none', detail: null,
      heartbeatFresh: false, heartbeatError: null,
    },
    profile: {
      current: 'flat', available: ['flat'], descriptions: ['flat'], currentDescription: 'flat',
      modeCapabilities: [{ id: 'recovery', kind: 'recovery-action', label: '摔倒恢复', available: true, availability: 'available', unavailableReason: '' }],
    },
    onCommand: async cmd => {
      recoveryCalls.push(cmd);
      return {
        service: 'ready', phase: cmd === 'cancel' ? 'absent' : 'running', sessionSelected: cmd !== 'cancel',
        modelConfigured: true, enableSequenceVerified: true, stableStand: false,
        locomotionAvailable: false, activeModeId: cmd === 'cancel' ? null : 'recovery', reason: 'none', detail: null,
        heartbeatFresh: cmd !== 'cancel', heartbeatError: null,
      };
    },
  };
  const screen = mount({
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    inputSource: 'physical',
    canUseManualControl: true,
    autoSelectPhysical: true,
    g20Controller,
    operationTargetKey: 'target-epoch-1',
    faultDeviceKey: 'robot-a',
    runtimeState: baseRuntime,
    recovery: readyRecovery,
    operationReadiness: {
      stop: { ready: true }, clearMotorFault: { ready: true }, stand: { ready: true },
    },
    operationCallbacks: {
      stop: async () => { stopCalls += 1; },
      clearMotorFault: ids => {
        clearFaultPayloads.push(ids);
        if (clearFaultResolver) {
          return new Promise(resolve => {
            const r = clearFaultResolver;
            clearFaultResolver = null;
            r(resolve);
          });
        }
        return Promise.resolve();
      },
      stand: async () => {},
    },
  });

  // 1. R4-P0-02: Same open connection (`connected: true`) suffers 1500ms staleness (`controlLink: 'disconnected'`)
  // during motor dropout -> refreshes with healthy J0 only -> J1 fatal latch MUST STAY LOCKED!
  screen.render({
    connected: true,
    runtimeState: {
      ...baseRuntime,
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x08], temperatureC: 40 },
      ],
    },
  });
  screen.render({ connected: true, runtimeState: { ...baseRuntime, controlLink: 'disconnected', joints: undefined } });
  screen.render({
    connected: true,
    runtimeState: {
      ...baseRuntime,
      controlLink: 'connected',
      joints: [{ id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', temperatureC: 40 }],
    },
  });
  const recoverBtn = screen.find('control-hud-posture-recover');
  assert.equal(recoverBtn.props.disabled, true, 'R4-P0-02: 1500ms stale controlLink must NOT unlock J1 fatal latch on same connected session');
  recoverBtn.props.onPress();
  await screen.settle();
  assert.deepEqual(recoveryCalls, []);

  // Unlock J1 cleanly so subsequent tests start fresh.
  screen.render({ connected: true, runtimeState: baseRuntime });

  // 2. R4-P0-03: J31 major (0x40) + active, J31 generic fault -> dropout, and connection epoch change!
  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'active',
      joints: [{ id: '31', label: 'J31', source: 'device', online: true, fault: 'active', errors: [0x40], temperatureC: 40 }],
    },
  });
  assert.equal(screen.find('control-hud-alert-clear'), undefined, 'R4-P0-03: J31 major 0x40 + faultStatus=active must NOT expose Clear-All');

  screen.render({
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'active',
      joints: [{ id: '31', label: 'J31', source: 'device', online: true, fault: 'active', errors: [], temperatureC: 40 }],
    },
  });
  screen.render({ runtimeState: { ...baseRuntime, faultStatus: 'active', joints: undefined } });
  assert.equal(screen.find('control-hud-alert-clear'), undefined, 'R4-P0-03: J31 generic fault followed by dropout must NOT expose Clear-All');

  // Switch epoch cleanly and verify 1st-tap clear confirmation invalidates on epoch change even for same faultDeviceKey!
  screen.render({
    operationTargetKey: 'target-epoch-2',
    faultDeviceKey: 'robot-a',
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40 },
      ],
    },
  });
  const clearsBeforeEpoch = clearFaultPayloads.length;
  screen.find('control-hud-alert-clear').props.onPress(); // 1st tap on epoch-2
  screen.render({ operationTargetKey: 'target-epoch-3', faultDeviceKey: 'robot-a' }); // epoch changes while same robot-a!
  screen.find('control-hud-alert-clear').props.onPress(); // must arm epoch-3, NOT dispatch epoch-2!
  await screen.settle();
  assert.equal(clearFaultPayloads.length, clearsBeforeEpoch, 'R4-P0-03: connection epoch change must revoke 1st-tap clear confirmation');

  // 3. R4-P0-04 ③: Ambiguous non-stop button frame (`sample` present, `frame: null`) keeps STOP gate armed!
  screen.render({ operationTargetKey: 'target-epoch-3', faultDeviceKey: 'robot-a', runtimeState: baseRuntime });
  const stopBeforeAmbig = stopCalls;
  const sampleAt = seq => ({
    ...g20Controller.state.sample, sequence: seq, receivedAtMonotonicMs: 100 + seq * 20, requestStartedAtMonotonicMs: 100 + seq * 20,
  });
  g20Subscriber({ sample: sampleAt(10), frame: null }); // ambiguous non-stop button frame (no re-render!)
  g20Subscriber({ sample: sampleAt(11), frame: { vector: { leftX: 0, leftY: 0, rightX: 0, rightY: 0 }, pressed: ['stop'], neutral: false } });
  assert.equal(stopCalls, stopBeforeAmbig + 1, 'R4-P0-04 ③: ambiguous button frame must keep g20StopGate enabled for immediate STOP');
  g20Subscriber({ sample: sampleAt(12), frame: null }); // ambiguous release (no re-render!)
  g20Subscriber({ sample: sampleAt(13), frame: { vector: { leftX: 0, leftY: 0, rightX: 0, rightY: 0 }, pressed: ['stop'], neutral: false } });
  assert.equal(stopCalls, stopBeforeAmbig + 2, 'R4-P0-04 ③: press -> ambiguous release -> press must fire 2nd STOP');

  // 4. R4-P1-11: Targeted clearMotorFault([1]) rejects fault='unknown' and Device B healthy snapshot!
  const j1Overcurrent = {
    ...baseRuntime,
    faultStatus: 'clear',
    joints: [
      { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', temperatureC: 40 },
      { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40 },
    ],
  };
  screen.render({ operationTargetKey: 'target-epoch-4', faultDeviceKey: 'robot-a', runtimeState: j1Overcurrent });
  screen.find('control-hud-alert-clear').props.onPress();
  screen.render();
  screen.find('control-hud-alert-clear').props.onPress();
  await screen.settle();
  // Supply J1 with fault='unknown' -> MUST NOT confirm!
  screen.render({
    operationTargetKey: 'target-epoch-4',
    faultDeviceKey: 'robot-a',
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'unknown', errors: [], temperatureC: 40 },
      ],
    },
  });
  // Supply healthy J1 from DIFFERENT device 'robot-b' -> MUST NOT confirm robot-a's clear!
  screen.render({
    operationTargetKey: 'target-epoch-4',
    faultDeviceKey: 'robot-b',
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
      ],
    },
  });
  screen.advance(10_500);
  assert.match(screen.copy, /结果未确认/, 'R4-P1-11: fault=unknown and Device-B healthy snapshots must NOT confirm targeted clear');

  // 5. R4-P2-01: 80°C overtemp fault (and mixed normal+80°C) dismissed via FaultListPanel mutes HUD banner!
  screen.render({
    operationTargetKey: 'target-epoch-5',
    faultDeviceKey: 'robot-a',
    runtimeState: {
      ...baseRuntime,
      faultStatus: 'clear',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 80 },
      ],
    },
  });
  assert.ok(screen.find('control-hud-alert-banner'), '80°C overtemp shows HUD banner before dismiss');
  assert.ok(screen.find('control-hud-fault-badge'), '80°C overtemp shows fault badge');
  screen.find('control-hud-fault-badge').props.onPress(); // open FaultListPanel
  screen.render();
  screen.find('control-hud-fault-badge').props.onPress(); // close FaultListPanel -> dismisses overtemp
  screen.render();
  assert.equal(screen.find('control-hud-alert-banner'), undefined, 'R4-P2-01: dismissed 80°C overtemp must NOT re-spawn HUD alert banner');
  assert.ok(screen.find('control-hud-fault-badge'), 'fault badge stays visible while overtemp persists');

  // 6. R4-P2-05: Portrait recovery exit button MUST be disabled (and auto-exit suppressed) under fatal motor fault,
  //    using REAL `service='ready'` & `kind='recovery-action'`, while in-progress recovery cancel remains clickable!
  const callsBeforeFatalStable = recoveryCalls.length;
  screen.render({
    stageDimensions: { width: 412, height: 915 },
    operationTargetKey: 'target-epoch-6',
    faultDeviceKey: 'robot-a',
    recovery: {
      status: {
        ...readyRecovery.status,
        phase: 'stable-stand', sessionSelected: true, stableStand: true, locomotionAvailable: true,
        activeModeId: 'recovery', heartbeatFresh: true,
      },
      profile: readyRecovery.profile,
      onCommand: readyRecovery.onCommand,
    },
    runtimeState: {
      ...baseRuntime,
      recoveryMode: { status: 'available', selected: true },
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'active', errors: [0x08], temperatureC: 40 },
      ],
    },
  });
  await screen.settle();
  const portraitRecoveryFatal = screen.find('control-terrain-mode-recovery');
  assert.ok(portraitRecoveryFatal, 'portrait recovery button must render');
  assert.equal(portraitRecoveryFatal.props.disabled, true, 'R4-P2-05: portrait recovery exit must be disabled under fatal fault');
  portraitRecoveryFatal.props.onPress?.();
  await screen.settle();
  assert.equal(recoveryCalls.length, callsBeforeFatalStable, 'fatal portrait recovery exit must suppress auto-exit and dispatch 0 commands');
  // Once fatal fault clears on J0, stable-stand recovery exit becomes enabled without auto-exiting; explicit tap dispatches exit!
  screen.render({
    stageDimensions: { width: 412, height: 915 },
    operationTargetKey: 'target-epoch-6',
    faultDeviceKey: 'robot-a',
    runtimeState: {
      ...baseRuntime,
      recoveryMode: { status: 'available', selected: true },
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
      ],
    },
  });
  await screen.settle();
  const portraitRecoveryHealthy = screen.find('control-terrain-mode-recovery');
  assert.equal(portraitRecoveryHealthy.props.disabled, false, 'healthy stable-stand portrait recovery exit must unlock');
  assert.equal(recoveryCalls.length, callsBeforeFatalStable, 'healthy stable-stand must wait for explicit operator exit tap');
  portraitRecoveryHealthy.props.onPress?.();
  await screen.settle();
  assert.equal(recoveryCalls.at(-1), 'exit', 'healthy stable-stand portrait recovery must permit explicit exit');
  // In-progress recovery (phase='running') under fatal fault MUST still allow cancel!
  screen.render({
    stageDimensions: { width: 412, height: 915 },
    operationTargetKey: 'target-epoch-6',
    faultDeviceKey: 'robot-a',
    recovery: {
      status: {
        ...readyRecovery.status,
        phase: 'running', sessionSelected: true, stableStand: false, locomotionAvailable: false,
        activeModeId: 'recovery', heartbeatFresh: true,
      },
      profile: readyRecovery.profile,
      onCommand: readyRecovery.onCommand,
    },
    runtimeState: {
      ...baseRuntime,
      recoveryMode: { status: 'available', selected: true },
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'active', errors: [0x08], temperatureC: 40 },
      ],
    },
  });
  const portraitRecoveryCancel = screen.find('control-terrain-mode-recovery');
  assert.equal(portraitRecoveryCancel.props.disabled, false, 'in-progress recovery cancel must remain clickable under fatal fault');
  portraitRecoveryCancel.props.onPress?.();
  await screen.settle();
  assert.equal(recoveryCalls.at(-1), 'cancel', 'in-progress recovery under fatal fault must dispatch cancel');
  screen.unmount();
});

test('Astra Round-5 real ControlScreen + BrainstemControlSession integration: readDone J31 Clear-All block, fault=unknown latch persistence, pre-transport healthy snapshot rejection, and observedAt/seq dedup', async () => {
  let clock = 1000;
  let currentStatus = {
    fsmKind: 'grounded', transition: 'none', motorOutputEnabled: false,
    owner: 'none', criticalMotorFault: true, grpcLeaseActive: false, readyForWalk: false,
  };
  const currentProfile = {
    current: 'flat', available: ['flat', 'stairs'], descriptions: ['平地', '楼梯'], currentDescription: '平地',
    activeModeId: 'flat',
    modeCapabilities: [
      { id: 'flat', kind: 'locomotion', label: '平地', available: true, availability: 'available', unavailableReason: '' },
      { id: 'recovery', kind: 'recovery-action', label: '摔倒恢复', available: true, availability: 'available', unavailableReason: '' },
    ],
  };
  let releaseRead = null;
  const dispatchedActions = [];
  const transport = {
    async open() {
      return {
        sessionId: 's-r5', transport: 'grpc-mtls', mutualTlsVerified: true,
        leaseActive: false, principalVerified: false, leaseOwnerMatched: false,
        status: { ...currentStatus }, profile: currentProfile,
      };
    },
    async read() {
      if (releaseRead) {
        return await new Promise(resolve => {
          const done = releaseRead;
          releaseRead = null;
          done(() => resolve({ status: { ...currentStatus }, profile: currentProfile, leaseActive: false, principalVerified: false }));
        });
      }
      return { status: { ...currentStatus }, profile: currentProfile, leaseActive: false, principalVerified: false };
    },
    async action(_id, act, _profile, joints) {
      dispatchedActions.push([act, joints ?? null]);
      return { status: { ...currentStatus }, profile: currentProfile, leaseActive: false, principalVerified: true };
    },
    async acquire() { return { status: { ...currentStatus }, profile: currentProfile, leaseActive: true, principalVerified: true, leaseOwnerMatched: true, sequence: 1 }; },
    async input() { return { status: { ...currentStatus }, profile: currentProfile, leaseActive: true, principalVerified: true, leaseOwnerMatched: true, sequence: 2 }; },
    async interrupt() { return { status: { ...currentStatus }, profile: currentProfile, leaseActive: false, principalVerified: true, leaseOwnerMatched: false }; },
    async close() {},
  };

  const session = new BrainstemControlSession(transport, () => true, () => clock);
  await session.connect({ host: '192.168.50.1', port: 13145, clientIdentityAlias: 'r5' }, 'r5');
  const recoveryCalls = [];
  const readyRecovery = {
    status: {
      service: 'ready', phase: 'absent', sessionSelected: false,
      modelConfigured: true, enableSequenceVerified: true, stableStand: false,
      locomotionAvailable: false, activeModeId: null, reason: 'none', detail: null,
      heartbeatFresh: false, heartbeatError: null,
    },
    profile: currentProfile,
    onCommand: async cmd => {
      recoveryCalls.push(cmd);
      return { ...readyRecovery.status, phase: 'running', sessionSelected: true, heartbeatFresh: true };
    },
  };
  const makeRuntime = (joints, extras = {}) => ({
    ...session.runtimeState,
    faultStatus: extras.faultStatus ?? 'active',
    joints,
    ...extras,
  });

  const screen = mount({
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    operationTargetKey: 'r5-target-1',
    faultDeviceKey: 'robot-a',
    runtimeState: makeRuntime(undefined, { faultStatus: 'active' }),
    recovery: readyRecovery,
    operationReadiness: session.operationReadiness,
    operationCallbacks: {
      stop: () => session.emergencyStop(),
      clearMotorFault: (jointIds, opts) => session.action('clear-motor-fault', undefined, jointIds, opts),
    },
  });

  try {
    // 1. R5-P0-02: Generic Clear-All confirmed while session.refresh() is hung -> J31 0x40 arrives during readDone -> 0 transport calls!
    let finishPendingRead = null;
    releaseRead = fn => { finishPendingRead = fn; };
    const pendingRefresh = session.refresh();
    assert.equal(typeof finishPendingRead, 'function');
    // Double-tap clear on generic fault (Clear-All)
    screen.find('control-hud-alert-clear').props.onPress();
    screen.render();
    screen.find('control-hud-alert-clear').props.onPress();
    assert.equal(dispatchedActions.length, 0, 'clear command must wait behind active readDone');
    // Inject J31 0x40 before readDone resolves!
    screen.render({
      runtimeState: makeRuntime([
        { id: '31', label: 'J31', source: 'device', online: true, fault: 'active', errors: [0x40], temperatureC: 40, updatedAt: '2026-12-14T00:00:01Z' },
      ], { faultStatus: 'active', motorTelemetryObservedAt: '2026-12-14T00:00:01Z', motorTelemetrySeq: 1 }),
    });
    finishPendingRead();
    await pendingRefresh;
    await screen.settle();
    assert.deepEqual(dispatchedActions, [], 'R5-P0-02: Clear-All queued during readDone must NOT dispatch once J31 0x40 arrives');

    // 2. R5-P0-03: Fatal J1 0x08 -> J1 fault='unknown' keeps recovery disabled (0 calls); only fault='clear' unlocks!
    currentStatus = { ...currentStatus, criticalMotorFault: false };
    await session.refresh();
    screen.render({
      operationTargetKey: 'r5-target-2',
      faultDeviceKey: 'robot-a',
      runtimeState: makeRuntime([
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:02Z' },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x08], temperatureC: 40, updatedAt: '2026-12-14T00:00:02Z' },
      ], { faultStatus: 'clear', motorTelemetryObservedAt: '2026-12-14T00:00:02Z', motorTelemetrySeq: 2 }),
      operationReadiness: session.operationReadiness,
    });
    assert.equal(screen.find('control-hud-posture-recover').props.disabled, true);
    // J1 transitions to online=true, statusCode=3, errors=[], fault='unknown' -> MUST STAY DISABLED!
    screen.render({
      runtimeState: makeRuntime([
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:03Z' },
        { id: '1', label: '右前大', source: 'device', online: true, statusCode: 3, fault: 'unknown', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:03Z' },
      ], { faultStatus: 'clear', motorTelemetryObservedAt: '2026-12-14T00:00:03Z', motorTelemetrySeq: 3 }),
    });
    assert.equal(screen.find('control-hud-posture-recover').props.disabled, true, 'R5-P0-03: J1 fault=unknown must NOT unlock fatal latch');
    screen.find('control-hud-posture-recover').props.onPress?.();
    await screen.settle();
    assert.deepEqual(recoveryCalls, [], 'R5-P0-03: recovery must remain blocked while J1 is unknown');
    // J1 transitions to explicit fault='clear' -> unlocks cleanly!
    screen.render({
      runtimeState: makeRuntime([
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:04Z' },
        { id: '1', label: '右前大', source: 'device', online: true, statusCode: 0, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:04Z' },
      ], { faultStatus: 'clear', motorTelemetryObservedAt: '2026-12-14T00:00:04Z', motorTelemetrySeq: 4 }),
    });
    assert.equal(screen.find('control-hud-posture-recover').props.disabled, false, 'explicit fault=clear must unlock recovery');

    // 3. R5-P1-03: Targeted clearMotorFault([1]) queued behind readDone:
    //    - A healthy J1 frame arriving BEFORE transport.action dispatches must NOT confirm!
    //    - Remapping the same joints array with the same motorTelemetrySeq/ObservedAt must NOT confirm!
    //    - Only a genuinely new post-transport sample (motorTelemetrySeq=7) confirms!
    screen.render({
      operationTargetKey: 'r5-target-3',
      faultDeviceKey: 'robot-a',
      runtimeState: makeRuntime([
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:05Z' },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40, updatedAt: '2026-12-14T00:00:05Z' },
      ], { faultStatus: 'clear', motorTelemetryObservedAt: '2026-12-14T00:00:05Z', motorTelemetrySeq: 5 }),
      operationReadiness: session.operationReadiness,
    });
    let finishReadForClear = null;
    releaseRead = fn => { finishReadForClear = fn; };
    const pendingRead2 = session.refresh();
    screen.find('control-hud-alert-clear').props.onPress();
    screen.render();
    screen.find('control-hud-alert-clear').props.onPress();
    assert.equal(dispatchedActions.length, 0, 'targeted clear must still be queued behind readDone');
    // Healthy J1 snapshot arrives BEFORE transport.action is dispatched (motorTelemetrySeq=6)!
    const preTransportHealthyJoints = [
      { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:06Z' },
      { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:06Z' },
    ];
    // Wait: keep J1 fault active until transport dispatches vs test pre-transport healthy?
    // Notice: if J1 became healthy before transport, authorizeBeforeDispatch rejects stale clear (even safer!)
    // What if J1 stays active until right before onBeforeDispatch OR we test via a custom transport hook where a healthy frame arrives right BEFORE onBeforeDispatch?
    // Let's test BOTH! First: release readDone while J1 still has 0x02 so transport.action([1]) DOES dispatch,
    // and verify that a remapped array with the SAME seq=5 (even if mutated in a remapped render? No, same seq=5) does NOT confirm,
    // AND ALSO test a pre-transport healthy snapshot when clearFault is still authorized!
    finishReadForClear();
    await pendingRead2;
    await screen.settle();
    assert.deepEqual(
      dispatchedActions.map(([a, j]) => [a, j ? Array.from(j) : null]),
      [['clear-motor-fault', [1]]],
      'targeted clear [1] must dispatch after readDone',
    );
    // Re-render with a BRAND-NEW joints array reference carrying the SAME motorTelemetrySeq=5 (simulating useBrainstemTelemetry remap without a new hardware poll)!
    screen.render({
      runtimeState: makeRuntime(
        preTransportHealthyJoints.map(j => ({ ...j, updatedAt: '2026-12-14T00:00:05Z' })),
        { faultStatus: 'clear', motorTelemetryObservedAt: '2026-12-14T00:00:05Z', motorTelemetrySeq: 5 },
      ),
    });
    screen.advance(10_500);
    assert.match(screen.copy, /结果未确认/, 'R5-P1-03: remapped joints array with unchanged motorTelemetrySeq must NOT falsely confirm');

    // Also test exact Codex R5-P1-03 sequence: hang readDone, double-tap Clear J1, deliver J1 healthy frame
    // BEFORE transport.action runs -> MUST NOT enter completed and must NOT send stale clear over transport!
    const dispatchedBeforePreHealthy = dispatchedActions.length;
    screen.render({
      operationTargetKey: 'r5-target-3b',
      faultDeviceKey: 'robot-a',
      runtimeState: makeRuntime([
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:06aZ' },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40, updatedAt: '2026-12-14T00:00:06aZ' },
      ], { faultStatus: 'clear', motorTelemetryObservedAt: '2026-12-14T00:00:06aZ', motorTelemetrySeq: 60 }),
      operationReadiness: session.operationReadiness,
    });
    let finishRead3b = null;
    releaseRead = fn => { finishRead3b = fn; };
    const pendingRead3b = session.refresh();
    screen.find('control-hud-alert-clear').props.onPress();
    screen.render();
    screen.find('control-hud-alert-clear').props.onPress();
    // Pre-transport healthy J1 arrives while still queued behind readDone!
    screen.render({
      runtimeState: makeRuntime([
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:06bZ' },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:06bZ' },
      ], { faultStatus: 'clear', motorTelemetryObservedAt: '2026-12-14T00:00:06bZ', motorTelemetrySeq: 61 }),
    });
    finishRead3b();
    await pendingRead3b;
    await screen.settle();
    assert.equal(dispatchedActions.length, dispatchedBeforePreHealthy, 'R5-P1-03: pre-transport healthy frame during readDone must NOT falsely confirm or dispatch stale clear');
    assert.doesNotMatch(screen.copy, /设备状态已确认/);

    // Now test a genuine post-transport healthy sample (motorTelemetrySeq=7 -> seq=8) -> confirms cleanly!
    screen.render({
      operationTargetKey: 'r5-target-4',
      faultDeviceKey: 'robot-a',
      runtimeState: makeRuntime([
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:07Z' },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40, updatedAt: '2026-12-14T00:00:07Z' },
      ], { faultStatus: 'clear', motorTelemetryObservedAt: '2026-12-14T00:00:07Z', motorTelemetrySeq: 7 }),
      operationReadiness: session.operationReadiness,
    });
    screen.find('control-hud-alert-clear').props.onPress();
    screen.render();
    screen.find('control-hud-alert-clear').props.onPress();
    await screen.settle();
    screen.render({
      runtimeState: makeRuntime([
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:08Z' },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:08Z' },
      ], { faultStatus: 'clear', motorTelemetryObservedAt: '2026-12-14T00:00:08Z', motorTelemetrySeq: 8 }),
    });
    screen.advance(10_500);
    assert.doesNotMatch(screen.copy, /结果未确认/, 'post-transport healthy sample with incremented motorTelemetrySeq must confirm cleanly');
  } finally {
    screen.unmount();
    session.dispose();
  }
});

test('R6-P0-01 / R6-P0-03 (B,C) / R6-P1-01 / R6-P1-02 / R6-P2-02: pre-commit synchronous latch blocks all queued commands with ZERO React render, mid-readDone clearMotorFault does not self-reject, same-render E-Stop double-click dispatches twice, yunzhuo walking never confirms stop, and pre-dispatch/regressed/malformed motor telemetry cannot confirm targeted clear', async () => {
  const { BrainstemControlSession } = await import('../src/features/control/brainstemControlSession.ts');
  const { JointFaultLatch } = await import('../src/features/control/robotFaultDictionary.ts');

  let clock = 1000;
  let currentStatus = {
    fsmKind: 'standing', transition: 'none', motorOutputEnabled: true,
    owner: 'none', criticalMotorFault: true, grpcLeaseActive: false, readyForWalk: true,
  };
  const currentProfile = {
    current: 'flat_v1', available: ['flat_v1'], descriptions: [''], currentDescription: '', activeModeId: 'flat',
    modeCapabilities: [
      { id: 'flat', kind: 'locomotion', available: true, availability: 'available', label: '平地', unavailableReason: '', profileId: 'flat_v1' },
      { id: 'recovery', kind: 'recovery-action', available: true, availability: 'available', label: '摔倒恢复', unavailableReason: '', profileId: '' },
    ],
  };
  let releaseRead = null;
  const dispatched = [];
  const stopWire = [];
  let stopResponseStatus = null;
  const transport = {
    async open() {
      return {
        sessionId: 's-r6', transport: 'grpc-mtls', mutualTlsVerified: true,
        leaseActive: false, principalVerified: false, leaseOwnerMatched: false,
        status: { ...currentStatus }, profile: currentProfile,
      };
    },
    async read() {
      if (releaseRead) {
        return await new Promise(resolve => {
          const done = releaseRead;
          releaseRead = null;
          done(() => resolve({ status: { ...currentStatus }, profile: currentProfile, leaseActive: false, principalVerified: false }));
        });
      }
      return { status: { ...currentStatus }, profile: currentProfile, leaseActive: false, principalVerified: false };
    },
    async action(_id, act, _profile, joints) {
      dispatched.push(['action', act, joints ? Array.from(joints) : null]);
      return { status: { ...currentStatus }, profile: currentProfile, leaseActive: false, principalVerified: true };
    },
    async acquire() {
      dispatched.push(['acquire']);
      return { status: { ...currentStatus, owner: 'grpc', grpcLeaseActive: true }, profile: currentProfile, leaseActive: true, principalVerified: true, leaseOwnerMatched: true, sequence: 1 };
    },
    async setSpeedMode(_id, mode) {
      dispatched.push(['speed', mode]);
      return { status: { ...currentStatus }, profile: currentProfile, leaseActive: false, principalVerified: true, speedMode: mode, speedScale: 1, serverScaleSupported: true };
    },
    async input() { return { status: { ...currentStatus }, profile: currentProfile, leaseActive: true, principalVerified: true, leaseOwnerMatched: true, sequence: 2 }; },
    async interrupt() { return { status: { ...currentStatus }, profile: currentProfile, leaseActive: false, principalVerified: true, leaseOwnerMatched: false }; },
    async emergencyStop(id) {
      stopWire.push(id);
      const nextSt = stopResponseStatus ?? { ...currentStatus, fsmKind: 'damping', motorOutputEnabled: false, owner: 'none', grpcLeaseActive: false };
      return { status: nextSt, profile: currentProfile, leaseActive: false, principalVerified: true, leaseOwnerMatched: false };
    },
    async recoveryCommand(_id, cmd) {
      dispatched.push(['recovery', cmd]);
      return { service: 'ready', phase: 'selected', sessionSelected: true, modelConfigured: true, enableSequenceVerified: true, stableStand: false, locomotionAvailable: false, activeModeId: null, reason: 'none', detail: null, heartbeatFresh: true, heartbeatError: null };
    },
    async close() {},
  };

  const session = new BrainstemControlSession(transport, () => true, () => clock);
  await session.connect({ host: '192.168.50.1', port: 13145, clientIdentityAlias: 'r6' }, 'r6');

  const latch = new JointFaultLatch();
  latch.syncSession(true, { baseKey: 'r6-precommit', deviceIdentity: 'robot-a', isAliasOrEmpty: false });
  let liveMotorState = { startSeq: 1, commitSeq: 1, eventSeq: 1, motorObservedAt: '2026-12-14T00:00:01.000Z', joints: undefined };
  session.setExternalFatalMotorFaultGate(() => latch.snapshot().hasFatal);
  session.setExternalClearFaultGate((jointIds) => {
    const snap = latch.snapshot();
    if (!jointIds || jointIds.length === 0) return !snap.hasFatal && !snap.hasNonClearable;
    const blocked = new Set([...snap.fatalJointIds, ...snap.nonClearableJointIds]);
    return jointIds.every(id => Number.isInteger(id) && id >= 0 && id <= 15 && !blocked.has(String(id)));
  });

  const makeRuntime = (joints, extras = {}) => ({
    ...session.runtimeState,
    faultStatus: extras.faultStatus ?? 'active',
    joints,
    ...extras,
  });

  const screen = mount({
    dimensions: { width: 960, height: 540, fontScale: 1 },
    landscapeDocksExpanded: true,
    connected: true,
    operationTargetKey: 'r6-precommit',
    faultDeviceKey: 'robot-a',
    jointFaultLatch: latch,
    getLiveMotorTelemetryState: () => liveMotorState,
    runtimeState: makeRuntime(undefined, { faultStatus: 'active' }),
    operationReadiness: session.operationReadiness,
    operationCallbacks: {
      stop: () => session.emergencyStop(),
      stand: () => session.action('stand-up'),
      clearMotorFault: (jointIds, opts) => session.action('clear-motor-fault', undefined, jointIds, opts),
    },
  });

  try {
    // 1. R6-P0-01: Pre-commit synchronous onMotorSnapshot injects J31 0x40 + J1 0x08 WITHOUT React re-rendering ->
    //    queued Clear-All, acquire, setSpeedMode('high'), stand-up, AND recovery MUST ALL dispatch 0 calls!
    let finishRead = null;
    releaseRead = fn => { finishRead = fn; };
    const pendingRefresh = session.refresh();
    screen.find('control-hud-alert-clear').props.onPress();
    screen.render();
    screen.find('control-hud-alert-clear').props.onPress();
    const acqP = session.acquire();
    const recP = session.recoveryCommand('enter').catch(() => 'blocked');
    // Synchronous onMotorSnapshot updates latch & liveMotorState BEFORE React commits! (NO screen.render()!)
    const preCommitFatalJoints = [
      { id: '31', label: 'J31', source: 'device', online: true, fault: 'active', errors: [0x40], temperatureC: 40, updatedAt: '2026-12-14T00:00:02.000Z' },
      { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x08], temperatureC: 40, updatedAt: '2026-12-14T00:00:02.000Z' },
    ];
    liveMotorState = { startSeq: 2, commitSeq: 2, eventSeq: 2, motorObservedAt: '2026-12-14T00:00:02.000Z', joints: preCommitFatalJoints };
    latch.observe(preCommitFatalJoints, 2);
    // Release readDone BEFORE React commits!
    finishRead();
    await pendingRefresh;
    await acqP;
    assert.equal(await recP, 'blocked');
    await screen.settle();
    assert.deepEqual(dispatched, [], 'R6-P0-01: synchronous pre-commit latch MUST block Clear-All, acquire, and recovery with 0 wire calls');

    // 2. R6-P1-01: Queued Clear-All AND targeted clear [1] MUST NOT self-reject when React renders operationInFlight='clearMotorFault' mid-readDone!
    latch.syncSession(true, { baseKey: 'r6-p1-01', deviceIdentity: 'robot-a', isAliasOrEmpty: false });
    liveMotorState = { startSeq: 1, commitSeq: 1, eventSeq: 1, motorObservedAt: '2026-12-14T00:00:10.000Z', joints: undefined };
    screen.render({
      operationTargetKey: 'r6-p1-01',
      runtimeState: makeRuntime(undefined, { faultStatus: 'active' }),
      operationReadiness: session.operationReadiness,
    });
    let finishMidRenderRead = null;
    releaseRead = fn => { finishMidRenderRead = fn; };
    const midReadP = session.refresh();
    screen.find('control-hud-alert-clear').props.onPress();
    screen.render();
    screen.find('control-hud-alert-clear').props.onPress();
    // Force real React re-render while operationInFlight === 'clearMotorFault' is active behind readDone!
    screen.render();
    finishMidRenderRead();
    await midReadP;
    await screen.settle();
    assert.deepEqual(dispatched, [['action', 'clear-motor-fault', null]], 'R6-P1-01: mid-readDone render with operationInFlight=clearMotorFault must NOT self-reject Clear-All');

    // 3. R6-P1-02 & R6-P2-02: Targeted clear [1] MUST reject:
    //    (a) in-flight pre-dispatch motor read (startSeq === dispatchedStartSeq)
    //    (b) regressed motorTelemetrySeq (5 -> 4)
    //    (c) advanced seq (5 -> 6) with EARLIER motorTelemetryObservedAt
    //    (d) malformed errors: undefined, [0], [-1], [1.5]
    //    and confirm ONLY on genuinely post-dispatch startSeq > dispatchedStartSeq, seq > dispatchedCommitSeq, observedAt >= dispatchedObservedAt, errors: []!
    dispatched.length = 0;
    currentStatus = { ...currentStatus, criticalMotorFault: false };
    await session.refresh();
    const faultyJ1 = [
      { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:00:20.000Z' },
      { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40, updatedAt: '2026-12-14T00:00:20.000Z' },
    ];
    latch.syncSession(true, { baseKey: 'r6-p1-02', deviceIdentity: 'robot-a', isAliasOrEmpty: false });
    latch.observe(faultyJ1, 5);
    // Simulate a second GetMotorStatus ALREADY IN FLIGHT (startSeq=6, commitSeq=5) BEFORE ClearMotorFault dispatches!
    liveMotorState = { startSeq: 6, commitSeq: 5, eventSeq: 5, motorObservedAt: '2026-12-14T00:00:20.000Z', joints: faultyJ1 };
    screen.render({
      operationTargetKey: 'r6-p1-02',
      runtimeState: makeRuntime(faultyJ1, { faultStatus: 'clear', motorTelemetryStartSeq: 5, motorTelemetrySeq: 5, motorTelemetryObservedAt: '2026-12-14T00:00:20.000Z' }),
      operationReadiness: session.operationReadiness,
    });
    screen.find('control-hud-alert-clear').props.onPress();
    screen.render();
    screen.find('control-hud-alert-clear').props.onPress();
    await screen.settle();
    assert.deepEqual(dispatched, [['action', 'clear-motor-fault', [1]]]);

    const healthyJ1 = (errors, updatedAt) => [
      { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt },
      { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors, temperatureC: 40, updatedAt },
    ];
    // (a) Pre-dispatch in-flight motor read (startSeq=6 === dispatchedStartSeq=6) finishes healthy -> MUST NOT confirm!
    screen.render({
      runtimeState: makeRuntime(healthyJ1([], '2026-12-14T00:00:21.000Z'), {
        faultStatus: 'clear', motorTelemetryStartSeq: 6, motorTelemetrySeq: 6, motorTelemetryObservedAt: '2026-12-14T00:00:21.000Z',
      }),
    });
    // (b) Regressed seq=4 -> MUST NOT confirm!
    screen.render({
      runtimeState: makeRuntime(healthyJ1([], '2026-12-14T00:00:22.000Z'), {
        faultStatus: 'clear', motorTelemetryStartSeq: 7, motorTelemetrySeq: 4, motorTelemetryObservedAt: '2026-12-14T00:00:22.000Z',
      }),
    });
    // (c) Earlier observedAt with higher seq -> MUST NOT confirm!
    screen.render({
      runtimeState: makeRuntime(healthyJ1([], '2026-12-14T00:00:19.000Z'), {
        faultStatus: 'clear', motorTelemetryStartSeq: 8, motorTelemetrySeq: 8, motorTelemetryObservedAt: '2026-12-14T00:00:19.000Z',
      }),
    });
    // (d) Malformed errors on post-dispatch seq=9 -> MUST NOT confirm!
    for (const [idx, badErrs] of [undefined, [0], [-1], [1.5]].entries()) {
      screen.render({
        runtimeState: makeRuntime(healthyJ1(badErrs, `2026-12-14T00:00:2${3 + idx}.000Z`), {
          faultStatus: 'clear', motorTelemetryStartSeq: 9 + idx, motorTelemetrySeq: 9 + idx, motorTelemetryObservedAt: `2026-12-14T00:00:2${3 + idx}.000Z`,
        }),
      });
    }
    screen.advance(10_500);
    assert.match(screen.copy, /结果未确认/, 'R6-P1-02 / R6-P2-02: pre-dispatch startSeq, regressed seq, earlier timestamp, and malformed errors must ALL fail to confirm targeted clear');

    // 4. R6-P0-03 Variant B: HUD same-render E-Stop double-click dispatches TWICE without re-rendering!
    stopWire.length = 0;
    stopResponseStatus = { fsmKind: 'damping', transition: 'none', motorOutputEnabled: false, owner: 'none', criticalMotorFault: false, grpcLeaseActive: false, readyForWalk: false };
    screen.render({
      operationTargetKey: 'r6-p0-03b',
      runtimeState: makeRuntime(undefined, { faultStatus: 'clear', controlAuthority: 'not-held', controlOwner: 'none', fsmState: 'standing', motorState: 'enabled' }),
      operationReadiness: session.operationReadiness,
    });
    const stopBtn = screen.find('control-hud-stop') ?? screen.find('control-action-stop');
    assert.ok(stopBtn, 'HUD stop button must exist');
    // Call the EXACT SAME render handler twice synchronously without re-rendering!
    stopBtn.props.onPress();
    stopBtn.props.onPress();
    await screen.settle();
    assert.deepEqual(stopWire, ['s-r6', 's-r6'], 'R6-P0-03 B: same-render HUD E-Stop double-click must dispatch both stops');

    // 5. R6-P0-03 Variant C: Held local lease + stop leaving yunzhuo walking MUST NOT mark stop completed!
    screen.render({
      operationTargetKey: 'r6-p0-03c',
      runtimeState: {
        controlLink: 'connected', controlAuthority: 'held', controlOwner: 'this-device',
        fsmState: 'walking', motorState: 'enabled', posture: 'unknown', faultStatus: 'clear',
      },
      operationCallbacks: {
        stop: async () => {},
      },
    });
    const stopBtnC = screen.find('control-hud-stop') ?? screen.find('control-action-stop');
    stopBtnC.props.onPress();
    await screen.settle();
    screen.render({
      runtimeState: {
        controlLink: 'connected', controlAuthority: 'not-held', controlOwner: 'robot-remote',
        fsmState: 'walking', motorState: 'enabled', posture: 'unknown', faultStatus: 'clear',
      },
    });
    screen.advance(10_500);
    assert.match(screen.copy, /结果未确认/, 'R6-P0-03 C: held local lease released while yunzhuo is still walking must NOT confirm stop');

    // 6. R7-P0-05: Contradictory { walking/transitioning + motorState='disabled' } MUST NEVER confirm HUD stop!
    for (const badFsm of ['walking', 'transitioning']) {
      screen.render({
        operationTargetKey: `r7-p0-05-${badFsm}`,
        runtimeState: {
          controlLink: 'connected', controlAuthority: 'held', controlOwner: 'this-device',
          fsmState: badFsm, motorState: 'enabled', posture: 'unknown', faultStatus: 'clear',
        },
        operationCallbacks: { stop: async () => {} },
      });
      const btn = screen.find('control-hud-stop') ?? screen.find('control-action-stop');
      btn.props.onPress();
      await screen.settle();
      screen.render({
        runtimeState: {
          controlLink: 'connected', controlAuthority: 'not-held', controlOwner: 'robot-remote',
          fsmState: badFsm, motorState: 'disabled', posture: 'unknown', faultStatus: 'clear',
        },
      });
      screen.advance(10_500);
      assert.match(screen.copy, /结果未确认/, `R7-P0-05: contradictory ${badFsm}+disabled must NOT confirm HUD stop`);
    }

    // 7. R7-P1-01: Pre-commit targeted clearMotorFault([1]) queued behind readDone MUST reject when liveMotor
    //    (with ZERO React commit) shows (a) J1 healed, (b) fault moved to J2, (c) J1 dropped/offline, (d) only J31 fault!
    for (const [label, mutatedJoints] of [
      ['healed', [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
      ]],
      ['moved-to-j2', [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
        { id: '2', label: '右前小', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40 },
      ]],
      ['dropped-j1', [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
      ]],
      ['only-j31', [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40 },
        { id: '31', label: 'J31', source: 'device', online: true, fault: 'active', errors: [0x40], temperatureC: 40 },
      ]],
    ]) {
      const targetKey = `r7-p1-01-${label}`;
      const j1Clearable = [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: '2026-12-14T00:01:00.000Z' },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40, updatedAt: '2026-12-14T00:01:00.000Z' },
      ];
      latch.syncSession(true, { baseKey: targetKey, deviceIdentity: 'robot-a', isAliasOrEmpty: false });
      latch.observe(j1Clearable, 100);
      liveMotorState = { startSeq: 100, commitSeq: 100, eventSeq: 100, motorObservedAt: '2026-12-14T00:01:00.000Z', motorObservedAtMs: Date.parse('2026-12-14T00:01:00.000Z'), motorFresh: true, joints: j1Clearable };
      currentStatus = { ...currentStatus, criticalMotorFault: true };
      await session.refresh();
      screen.render({
        operationTargetKey: targetKey,
        faultDeviceKey: 'robot-a',
        runtimeState: makeRuntime(j1Clearable, { faultStatus: 'clear', motorTelemetryStartSeq: 100, motorTelemetrySeq: 100, motorTelemetryObservedAt: '2026-12-14T00:01:00.000Z' }),
        operationReadiness: session.operationReadiness,
        operationCallbacks: {
          clearMotorFault: (jointIds, options) => session.action('clear-motor-fault', undefined, jointIds, options),
          stop: () => session.emergencyStop(),
        },
      });
      dispatched.length = 0;
      let finishReadP1 = null;
      releaseRead = fn => { finishReadP1 = fn; };
      const pendingP1 = session.refresh();
      screen.find('control-hud-alert-clear').props.onPress();
      screen.render();
      screen.find('control-hud-alert-clear').props.onPress();
      // Mutate liveMotorState BEFORE readDone resolves, with ZERO React commit!
      liveMotorState = { startSeq: 101, commitSeq: 101, eventSeq: 101, motorObservedAt: '2026-12-14T00:01:02.000Z', motorObservedAtMs: Date.parse('2026-12-14T00:01:02.000Z'), motorFresh: true, joints: mutatedJoints };
      latch.observe(mutatedJoints, 101);
      finishReadP1();
      await pendingP1;
      await screen.settle();
      assert.deepEqual(dispatched, [], `R7-P1-01 (${label}): stale targeted clear [1] must NOT dispatch when liveMotor already changed`);
    }

    // 8. R7-P1-02: Cross-frame targeted clearMotorFault([1]) false confirmation:
    //    post-dispatch faulty seq=9 increments version, then (a) same seq=9 healthy,
    //    (b) regressed seq=8 healthy (still > dispatched seq=7), and (c) earlier timestamp seq=10 healthy
    //    MUST ALL fail to confirm; only genuinely monotonic seq=11 healthy confirms!
    {
      const targetKey = 'r7-p1-02-cross-frame';
      const j1FaultyAt = (ts) => [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40, updatedAt: ts },
      ];
      const j1HealthyAt = (ts) => [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
      ];
      latch.syncSession(true, { baseKey: targetKey, deviceIdentity: 'robot-a', isAliasOrEmpty: false });
      const initialFaulty = j1FaultyAt('2026-12-14T00:02:20.000Z');
      latch.observe(initialFaulty, 7);
      liveMotorState = { startSeq: 7, commitSeq: 7, eventSeq: 7, motorObservedAt: '2026-12-14T00:02:20.000Z', motorObservedAtMs: Date.parse('2026-12-14T00:02:20.000Z'), motorFresh: true, joints: initialFaulty };
      currentStatus = { ...currentStatus, criticalMotorFault: true };
      await session.refresh();
      screen.render({
        operationTargetKey: targetKey,
        faultDeviceKey: 'robot-a',
        runtimeState: makeRuntime(initialFaulty, { faultStatus: 'clear', motorTelemetryStartSeq: 7, motorTelemetrySeq: 7, motorTelemetryObservedAt: '2026-12-14T00:02:20.000Z' }),
        operationReadiness: session.operationReadiness,
        operationCallbacks: {
          clearMotorFault: (jointIds, options) => session.action('clear-motor-fault', undefined, jointIds, options),
          stop: () => session.emergencyStop(),
        },
      });
      screen.find('control-hud-alert-clear').props.onPress();
      screen.render();
      screen.find('control-hud-alert-clear').props.onPress();
      await screen.settle();
      // Post-dispatch STILL-FAULTY seq=9 at 21.0s increments motorTelemetryVersionRef!
      screen.render({
        runtimeState: makeRuntime(j1FaultyAt('2026-12-14T00:02:21.000Z'), {
          faultStatus: 'clear', motorTelemetryStartSeq: 9, motorTelemetrySeq: 9, motorTelemetryObservedAt: '2026-12-14T00:02:21.000Z',
        }),
      });
      // (a) Same seq=9 healthy -> unaccepted, MUST NOT confirm!
      screen.render({
        runtimeState: makeRuntime(j1HealthyAt('2026-12-14T00:02:21.000Z'), {
          faultStatus: 'clear', motorTelemetryStartSeq: 9, motorTelemetrySeq: 9, motorTelemetryObservedAt: '2026-12-14T00:02:21.000Z',
        }),
      });
      // (b) Regressed seq=8 (> dispatched 7, < accepted 9) healthy -> unaccepted, MUST NOT confirm!
      screen.render({
        runtimeState: makeRuntime(j1HealthyAt('2026-12-14T00:02:22.000Z'), {
          faultStatus: 'clear', motorTelemetryStartSeq: 10, motorTelemetrySeq: 8, motorTelemetryObservedAt: '2026-12-14T00:02:22.000Z',
        }),
      });
      // (c) Earlier timestamp 20.5s (< accepted 21.0s, >= dispatched 20.0s) with seq=10 healthy -> unaccepted, MUST NOT confirm!
      screen.render({
        runtimeState: makeRuntime(j1HealthyAt('2026-12-14T00:02:20.500Z'), {
          faultStatus: 'clear', motorTelemetryStartSeq: 10, motorTelemetrySeq: 10, motorTelemetryObservedAt: '2026-12-14T00:02:20.500Z',
        }),
      });
      screen.advance(10_500);
      assert.match(screen.copy, /结果未确认/, 'R7-P1-02: unaccepted same-seq, regressed-seq, and earlier-timestamp healthy frames after post-dispatch faulty frame must NOT falsely confirm');
    }

    // 9. R8-P1-01: Queued targeted clearMotorFault([1]) behind readDone -> fresh healthy J1 (t=22s) followed by
    //    TIME-REGRESSED clearable J1 (t=21s, within 15s window, motorAccepted=false) MUST NOT re-authorize dispatch!
    {
      const targetKey = 'r8-p1-01-regressed-reauth';
      const t20 = Date.parse('2026-12-14T00:03:20.000Z');
      const t21 = Date.parse('2026-12-14T00:03:21.000Z');
      const t22 = Date.parse('2026-12-14T00:03:22.000Z');
      const j1Clearable = (ts) => [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40, updatedAt: ts },
      ];
      const j1Healthy = (ts) => [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
      ];
      latch.syncSession(true, { baseKey: targetKey, deviceIdentity: 'robot-a', isAliasOrEmpty: false });
      const initJoints = j1Clearable('2026-12-14T00:03:20.000Z');
      latch.observe(initJoints, 200, { observedAtMs: t20, allowHealthyClear: true, allowCurrentOnline: true });
      liveMotorState = {
        startSeq: 200, commitSeq: 200, eventSeq: 200,
        motorObservedAt: '2026-12-14T00:03:20.000Z', motorObservedAtMs: t20, maxAcceptedObservedAtMs: t20,
        motorFresh: true, motorAccepted: true, joints: initJoints,
      };
      currentStatus = { ...currentStatus, criticalMotorFault: true };
      await session.refresh();
      screen.render({
        operationTargetKey: targetKey,
        faultDeviceKey: 'robot-a',
        runtimeState: makeRuntime(initJoints, {
          faultStatus: 'clear', motorTelemetryStartSeq: 200, motorTelemetrySeq: 200, motorTelemetryEventSeq: 200,
          motorTelemetryObservedAt: '2026-12-14T00:03:20.000Z', motorTelemetryFresh: true, motorTelemetryAccepted: true,
        }),
        operationReadiness: session.operationReadiness,
        operationCallbacks: {
          clearMotorFault: (jointIds, options) => session.action('clear-motor-fault', undefined, jointIds, options),
          stop: () => session.emergencyStop(),
        },
      });
      dispatched.length = 0;
      let finishReadR8 = null;
      releaseRead = fn => { finishReadR8 = fn; };
      const pendingR8 = session.refresh();
      screen.find('control-hud-alert-clear').props.onPress();
      screen.render();
      screen.find('control-hud-alert-clear').props.onPress();
      // Step 1: Fresh healthy J1 at t=22s heals J1!
      const healthy22 = j1Healthy('2026-12-14T00:03:22.000Z');
      latch.observe(healthy22, 201, { observedAtMs: t22, allowHealthyClear: true, allowCurrentOnline: true });
      liveMotorState = {
        startSeq: 201, commitSeq: 201, eventSeq: 201,
        motorObservedAt: '2026-12-14T00:03:22.000Z', motorObservedAtMs: t22, maxAcceptedObservedAtMs: t22,
        motorFresh: true, motorAccepted: true, joints: healthy22,
      };
      // Step 2: Time-regressed clearable J1 at t=21s (< t22, still within 15s window!) arrives with motorAccepted=false!
      const regressed21 = j1Clearable('2026-12-14T00:03:21.000Z');
      latch.observe(regressed21, 202, { observedAtMs: t21, allowHealthyClear: false, allowCurrentOnline: false });
      liveMotorState = {
        startSeq: 202, commitSeq: 202, eventSeq: 202,
        motorObservedAt: '2026-12-14T00:03:21.000Z', motorObservedAtMs: t21, maxAcceptedObservedAtMs: t22,
        motorFresh: true, motorAccepted: false, joints: regressed21,
      };
      finishReadR8();
      await pendingR8;
      await screen.settle();
      assert.deepEqual(dispatched, [], 'R8-P1-01: time-regressed clearable J1 after fresh healthy J1 must NOT re-authorize targeted clear dispatch');
    }

    // 10. R8-P1-02: Post-dispatch targeted clear confirmation MUST reject:
    //     (a) future motorFresh=false / motorAccepted=false healthy frame
    //     (b) React-batched/skipped higher-timestamp faulty seq=9 (t=21s) followed by regressed healthy seq=10 (t=20.5s)!
    for (const variant of ['future-unfresh', 'skipped-seq9-regressed-seq10']) {
      const targetKey = `r8-p1-02-${variant}`;
      const t20 = Date.parse('2026-12-14T00:04:20.000Z');
      const t20_5 = Date.parse('2026-12-14T00:04:20.500Z');
      const t21 = Date.parse('2026-12-14T00:04:21.000Z');
      const t25 = Date.parse('2026-12-14T00:04:25.000Z');
      const j1FaultyAt = (ts) => [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40, updatedAt: ts },
      ];
      const j1HealthyAt = (ts) => [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
      ];
      latch.syncSession(true, { baseKey: targetKey, deviceIdentity: 'robot-a', isAliasOrEmpty: false });
      const initFaulty = j1FaultyAt('2026-12-14T00:04:20.000Z');
      latch.observe(initFaulty, 7, { observedAtMs: t20, allowHealthyClear: true, allowCurrentOnline: true });
      liveMotorState = {
        startSeq: 7, commitSeq: 7, eventSeq: 7,
        motorObservedAt: '2026-12-14T00:04:20.000Z', motorObservedAtMs: t20, maxAcceptedObservedAtMs: t20,
        motorFresh: true, motorAccepted: true, joints: initFaulty,
      };
      currentStatus = { ...currentStatus, criticalMotorFault: true };
      await session.refresh();
      screen.render({
        operationTargetKey: targetKey,
        faultDeviceKey: 'robot-a',
        runtimeState: makeRuntime(initFaulty, {
          faultStatus: 'clear', motorTelemetryStartSeq: 7, motorTelemetrySeq: 7, motorTelemetryEventSeq: 7,
          motorTelemetryObservedAt: '2026-12-14T00:04:20.000Z', motorTelemetryFresh: true, motorTelemetryAccepted: true,
        }),
        operationReadiness: session.operationReadiness,
        operationCallbacks: {
          clearMotorFault: (jointIds, options) => session.action('clear-motor-fault', undefined, jointIds, options),
          stop: () => session.emergencyStop(),
        },
      });
      screen.find('control-hud-alert-clear').props.onPress();
      screen.render();
      screen.find('control-hud-alert-clear').props.onPress();
      await screen.settle();

      if (variant === 'future-unfresh') {
        const futHealthy = j1HealthyAt('2026-12-14T00:04:25.000Z');
        latch.observe(futHealthy, 8, { observedAtMs: t25, allowHealthyClear: false, allowCurrentOnline: false });
        liveMotorState = {
          startSeq: 8, commitSeq: 8, eventSeq: 8,
          motorObservedAt: '2026-12-14T00:04:25.000Z', motorObservedAtMs: t25, maxAcceptedObservedAtMs: t20,
          motorFresh: false, motorAccepted: false, joints: futHealthy,
        };
        screen.render({
          runtimeState: makeRuntime(futHealthy, {
            faultStatus: 'clear', motorTelemetryStartSeq: 8, motorTelemetrySeq: 8, motorTelemetryEventSeq: 8,
            motorTelemetryObservedAt: '2026-12-14T00:04:25.000Z', motorTelemetryFresh: false, motorTelemetryAccepted: false,
          }),
        });
      } else {
        // React skips rendering seq=9 (t=21s, faulty), which only hit sync latch & liveMotorState!
        const skippedFaulty9 = j1FaultyAt('2026-12-14T00:04:21.000Z');
        latch.observe(skippedFaulty9, 9, { observedAtMs: t21, allowHealthyClear: true, allowCurrentOnline: true });
        liveMotorState = {
          startSeq: 9, commitSeq: 9, eventSeq: 9,
          motorObservedAt: '2026-12-14T00:04:21.000Z', motorObservedAtMs: t21, maxAcceptedObservedAtMs: t21,
          motorFresh: true, motorAccepted: true, joints: skippedFaulty9,
        };
        // Now seq=10 arrives healthy with regressed t=20.5s (< skipped t=21s, >= dispatched t=20s)!
        const regressedHealthy10 = j1HealthyAt('2026-12-14T00:04:20.500Z');
        latch.observe(regressedHealthy10, 10, { observedAtMs: t20_5, allowHealthyClear: false, allowCurrentOnline: false });
        liveMotorState = {
          startSeq: 10, commitSeq: 10, eventSeq: 10,
          motorObservedAt: '2026-12-14T00:04:20.500Z', motorObservedAtMs: t20_5, maxAcceptedObservedAtMs: t21,
          motorFresh: true, motorAccepted: false, joints: regressedHealthy10,
        };
        screen.render({
          runtimeState: makeRuntime(regressedHealthy10, {
            faultStatus: 'clear', motorTelemetryStartSeq: 10, motorTelemetrySeq: 10, motorTelemetryEventSeq: 10,
            motorTelemetryObservedAt: '2026-12-14T00:04:20.500Z', motorTelemetryFresh: true, motorTelemetryAccepted: false,
          }),
        });
      }
      screen.advance(10_500);
      assert.match(screen.copy, /结果未确认/, `R8-P1-02 (${variant}): must NOT falsely confirm targeted clear`);
    }

    // 11. R9-A2: Targeted clearMotorFault MUST:
    //     (a) NOT confirm from healthy telemetry arriving BEFORE transport.action settles ('healthy-before-native')
    //     (b) NOT confirm when J1 clears 0x02 while entering 85C overtemp ('thermal')
    //     (c) STILL confirm cleanly on genuine post-settlement healthy recovery ('normal-healthy')
    //     (d) ABORT dispatch if J1's clearable fault code changed (0x02 -> 0x10) while queued behind readDone ('other-clearable')
    //     (e) ABORT dispatch if the 10s deadline expired while queued behind readDone ('expired')
    for (const variant of ['healthy-before-native', 'thermal', 'normal-healthy']) {
      const targetKey = `r9-a2-confirm-${variant}`;
      const t20 = Date.parse('2026-12-14T00:05:20.000Z');
      const t21 = Date.parse('2026-12-14T00:05:21.000Z');
      const j1FaultyAt = (ts) => [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [0x02], temperatureC: 40, updatedAt: ts },
      ];
      const j1HealthyAt = (ts, tempC = 40) => [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: tempC, updatedAt: ts },
      ];
      let releaseActionRpc = null;
      const origAction = transport.action;
      transport.action = async (_id, act, _profile, joints) => {
        await new Promise(resolve => { releaseActionRpc = resolve; });
        dispatched.push(['action', act, joints]);
        return { status: { ...currentStatus }, profile: currentProfile, leaseActive: false, principalVerified: true };
      };
      try {
        latch.syncSession(true, { baseKey: targetKey, deviceIdentity: 'robot-a', isAliasOrEmpty: false });
        const initFaulty = j1FaultyAt('2026-12-14T00:05:20.000Z');
        latch.observe(initFaulty, 300, { observedAtMs: t20, allowHealthyClear: true, allowCurrentOnline: true });
        liveMotorState = {
          startSeq: 300, commitSeq: 300, eventSeq: 300,
          motorObservedAt: '2026-12-14T00:05:20.000Z', motorObservedAtMs: t20, maxAcceptedObservedAtMs: t20,
          motorFresh: true, motorAccepted: true, joints: initFaulty,
        };
        currentStatus = { ...currentStatus, criticalMotorFault: true };
        await session.refresh();
        screen.render({
          operationTargetKey: targetKey,
          faultDeviceKey: 'robot-a',
          runtimeState: makeRuntime(initFaulty, {
            faultStatus: 'clear', motorTelemetryStartSeq: 300, motorTelemetrySeq: 300, motorTelemetryEventSeq: 300,
            motorTelemetryObservedAt: '2026-12-14T00:05:20.000Z', motorTelemetryFresh: true, motorTelemetryAccepted: true,
          }),
          operationReadiness: session.operationReadiness,
          operationCallbacks: {
            clearMotorFault: (jointIds, options) => session.action('clear-motor-fault', undefined, jointIds, options),
            stop: () => session.emergencyStop(),
          },
        });
        screen.find('control-hud-alert-clear').props.onPress();
        screen.render();
        screen.find('control-hud-alert-clear').props.onPress();
        await screen.settle();
        assert.equal(typeof releaseActionRpc, 'function', `R9-A2 (${variant}): action RPC must be paused in flight`);
        const showHealthy = () => {
          const hs = j1HealthyAt('2026-12-14T00:05:21.000Z', variant === 'thermal' ? 85 : 40);
          latch.observe(hs, 301, { observedAtMs: t21, allowHealthyClear: true, allowCurrentOnline: true });
          liveMotorState = {
            startSeq: 301, commitSeq: 301, eventSeq: 301,
            motorObservedAt: '2026-12-14T00:05:21.000Z', motorObservedAtMs: t21, maxAcceptedObservedAtMs: t21,
            motorFresh: true, motorAccepted: true, joints: hs,
          };
          screen.render({
            runtimeState: makeRuntime(hs, {
              faultStatus: 'clear', motorTelemetryStartSeq: 301, motorTelemetrySeq: 301, motorTelemetryEventSeq: 301,
              motorTelemetryObservedAt: '2026-12-14T00:05:21.000Z', motorTelemetryFresh: true, motorTelemetryAccepted: true,
            }),
          });
        };
        if (variant === 'healthy-before-native') showHealthy();
        releaseActionRpc();
        await screen.settle();
        if (variant !== 'healthy-before-native') showHealthy();
        await screen.settle();
        screen.advance(10_500);
        if (variant === 'normal-healthy') {
          assert.doesNotMatch(screen.copy, /结果未确认/, 'R9-A2 (normal-healthy): genuine post-settlement healthy J1 must confirm');
        } else {
          assert.match(screen.copy, /结果未确认/, `R9-A2 (${variant}): must NOT falsely confirm targeted clear`);
        }
      } finally {
        transport.action = origAction;
      }
    }

    for (const variant of ['other-clearable', 'expired']) {
      const targetKey = `r9-a2-queued-${variant}`;
      const t20 = Date.parse('2026-12-14T00:06:20.000Z');
      const t21 = Date.parse('2026-12-14T00:06:21.000Z');
      const j1FaultyAt = (ts, errCode = 0x02) => [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [errCode], temperatureC: 40, updatedAt: ts },
      ];
      latch.syncSession(true, { baseKey: targetKey, deviceIdentity: 'robot-a', isAliasOrEmpty: false });
      const initFaulty = j1FaultyAt('2026-12-14T00:06:20.000Z', 0x02);
      latch.observe(initFaulty, 400, { observedAtMs: t20, allowHealthyClear: true, allowCurrentOnline: true });
      liveMotorState = {
        startSeq: 400, commitSeq: 400, eventSeq: 400,
        motorObservedAt: '2026-12-14T00:06:20.000Z', motorObservedAtMs: t20, maxAcceptedObservedAtMs: t20,
        motorFresh: true, motorAccepted: true, joints: initFaulty,
      };
      currentStatus = { ...currentStatus, criticalMotorFault: true };
      await session.refresh();
      screen.render({
        operationTargetKey: targetKey,
        faultDeviceKey: 'robot-a',
        runtimeState: makeRuntime(initFaulty, {
          faultStatus: 'clear', motorTelemetryStartSeq: 400, motorTelemetrySeq: 400, motorTelemetryEventSeq: 400,
          motorTelemetryObservedAt: '2026-12-14T00:06:20.000Z', motorTelemetryFresh: true, motorTelemetryAccepted: true,
        }),
        operationReadiness: session.operationReadiness,
        operationCallbacks: {
          clearMotorFault: (jointIds, options) => session.action('clear-motor-fault', undefined, jointIds, options),
          stop: () => session.emergencyStop(),
        },
      });
      dispatched.length = 0;
      let finishReadQ = null;
      releaseRead = fn => { finishReadQ = fn; };
      const pendingQ = session.refresh();
      screen.find('control-hud-alert-clear').props.onPress();
      screen.render();
      screen.find('control-hud-alert-clear').props.onPress();
      if (variant === 'other-clearable') {
        const swappedFault = j1FaultyAt('2026-12-14T00:06:21.000Z', 0x10);
        latch.observe(swappedFault, 401, { observedAtMs: t21, allowHealthyClear: true, allowCurrentOnline: true });
        liveMotorState = {
          startSeq: 401, commitSeq: 401, eventSeq: 401,
          motorObservedAt: '2026-12-14T00:06:21.000Z', motorObservedAtMs: t21, maxAcceptedObservedAtMs: t21,
          motorFresh: true, motorAccepted: true, joints: swappedFault,
        };
      } else {
        screen.advance(10_500);
      }
      finishReadQ();
      await pendingQ;
      await screen.settle();
      assert.deepEqual(dispatched, [], `R9-A2 (${variant}): queued clearMotorFault MUST NOT dispatch after fault swap or 10s expiry`);
    }

    // R10-P1-01: Error code change between 1st clear tap and 2nd confirmation tap (before React re-renders)
    // MUST abort targeted clear using the 1st-tap frozen per-joint signature (ZERO clear-motor-fault calls).
    {
      const targetKey = 'r10-p1-01-between-taps';
      const t30 = Date.parse('2026-12-14T00:07:00.000Z');
      const t31 = Date.parse('2026-12-14T00:07:01.000Z');
      const j1WithCode = (ts, errCode) => [
        { id: '0', label: '右前髋', source: 'device', online: true, fault: 'clear', errors: [], temperatureC: 40, updatedAt: ts },
        { id: '1', label: '右前大', source: 'device', online: true, fault: 'active', errors: [errCode], temperatureC: 40, updatedAt: ts },
      ];
      latch.syncSession(true, { baseKey: targetKey, deviceIdentity: 'robot-a', isAliasOrEmpty: false });
      const init02 = j1WithCode('2026-12-14T00:07:00.000Z', 0x02);
      latch.observe(init02, 500, { observedAtMs: t30, allowHealthyClear: true, allowCurrentOnline: true });
      liveMotorState = {
        startSeq: 500, commitSeq: 500, eventSeq: 500,
        motorObservedAt: '2026-12-14T00:07:00.000Z', motorObservedAtMs: t30, maxAcceptedObservedAtMs: t30,
        motorFresh: true, motorAccepted: true, joints: init02,
      };
      currentStatus = { ...currentStatus, criticalMotorFault: true };
      await session.refresh();
      screen.render({
        operationTargetKey: targetKey,
        faultDeviceKey: 'robot-a',
        runtimeState: makeRuntime(init02, {
          faultStatus: 'clear', motorTelemetryStartSeq: 500, motorTelemetrySeq: 500, motorTelemetryEventSeq: 500,
          motorTelemetryObservedAt: '2026-12-14T00:07:00.000Z', motorTelemetryFresh: true, motorTelemetryAccepted: true,
        }),
        operationReadiness: session.operationReadiness,
        operationCallbacks: {
          clearMotorFault: (jointIds, options) => session.action('clear-motor-fault', undefined, jointIds, options),
          stop: () => session.emergencyStop(),
        },
      });
      dispatched.length = 0;
      let finishReadP1 = null;
      releaseRead = fn => { finishReadP1 = fn; };
      const pendingP1 = session.refresh();
      // 1st tap: freezes J1=0x02 signature.
      screen.find('control-hud-alert-clear').props.onPress();
      screen.render();
      // Synchronously update live telemetry to J1=0x10 BEFORE 2nd confirmation tap & BEFORE React re-renders!
      const live10 = j1WithCode('2026-12-14T00:07:01.000Z', 0x10);
      latch.observe(live10, 501, { observedAtMs: t31, allowHealthyClear: true, allowCurrentOnline: true });
      liveMotorState = {
        startSeq: 501, commitSeq: 501, eventSeq: 501,
        motorObservedAt: '2026-12-14T00:07:01.000Z', motorObservedAtMs: t31, maxAcceptedObservedAtMs: t31,
        motorFresh: true, motorAccepted: true, joints: live10,
      };
      // 2nd confirmation tap sees stale rendered HUD (0x02), MUST reject against 1st-tap frozen signature!
      screen.find('control-hud-alert-clear').props.onPress();
      finishReadP1();
      await pendingP1;
      await screen.settle();
      assert.deepEqual(dispatched, [], 'R10-P1-01: fault code swap between 1st and 2nd clear tap MUST emit 0 clear-motor-fault calls');
    }
  } finally {
    screen.unmount();
    session.dispose();
  }
});

test('R14-P1-04: speed-limit scale sync retries are strictly target- and intent-bound (zero cross-device write and zero rollback of newer lowered speed)', async () => {
  const makeLimit = scale => ({
    mode: 'normal',
    scale,
    serverScaleSupported: true,
    normalVxMax: 1.0,
    highVxMax: 3.8,
    effectiveVxMax: scale,
    effectiveVyMax: 0.6 * scale,
    effectiveYawMax: scale,
  });
  const baseRuntime = {
    controlLink: 'connected',
    controlOwner: 'none',
    controlAuthority: 'not-held',
    motorState: 'enabled',
    posture: 'standing',
    fsmState: 'standing',
    faultStatus: 'clear',
    policyCatalogStatus: 'synced',
    currentPolicy: { id: 'flat', label: '平地模式' },
  };

  // Scenario A: Robot A's 0.8 request hits precondition -> disconnect A & switch to Robot B (0.3) before 250ms retry ->
  // Robot B MUST receive 0 calls from Robot A's stale retry!
  {
    const callsA = [];
    const callsB = [];
    const screen = mount({
      dev: false,
      ...capableProps(),
      dimensions: { fontScale: 1, width: 960, height: 540 },
      landscapeDocksExpanded: true,
      connected: true,
      operationTargetKey: 'robot-a:1',
      firmwareUpdateHost: '192.168.50.1',
      speedMode: 'normal',
      speedLimit: makeLimit(1.0),
      onChangeSpeedLimitScale: async scale => {
        callsA.push(scale);
        throw Object.assign(new Error('precondition'), { code: 'precondition' });
      },
      runtimeState: baseRuntime,
    });
    try {
      await screen.settle();
      screen.find('control-hud-speed-limit-toggle').props.onPress();
      await screen.settle();
      screen.find('control-hud-speed-limit-dec').props.onPress();
      await screen.settle();
      screen.find('control-hud-speed-limit-dec').props.onPress();
      await screen.settle();
      screen.advance(100);
      await screen.settle();
      assert.deepEqual(callsA, [0.8]);

      // Disconnect A, then switch to Robot B (scale 0.3) before the 250ms retry fires!
      screen.render({
        connected: false,
        operationTargetKey: 'robot-a:1',
        runtimeState: { ...baseRuntime, controlLink: 'disconnected' },
      });
      await screen.settle();
      screen.render({
        connected: true,
        operationTargetKey: 'robot-b:2',
        firmwareUpdateHost: '192.168.50.2',
        speedLimit: makeLimit(0.3),
        onChangeSpeedLimitScale: async scale => { callsB.push(scale); },
        runtimeState: baseRuntime,
      });
      await screen.settle();
      screen.advance(400);
      await screen.settle();
      assert.deepEqual(callsB, [], 'R14-P1-04 (A): Robot A retry must NEVER push 0.8 onto Robot B');
    } finally {
      screen.unmount();
    }
  }

  // Scenario B: 0.8 request is in-flight -> user lowers to 0.7 (80ms debounce) -> 0.8 rejects precondition ->
  // 0.7 MUST dispatch cleanly at 80ms and stale 0.8 MUST NEVER reschedule at 300ms!
  {
    const sent = [];
    let rejectFirst80 = null;
    const screen = mount({
      dev: false,
      ...capableProps(),
      dimensions: { fontScale: 1, width: 960, height: 540 },
      landscapeDocksExpanded: true,
      connected: true,
      operationTargetKey: 'robot-a:1',
      firmwareUpdateHost: '192.168.50.1',
      speedMode: 'normal',
      speedLimit: makeLimit(1.0),
      onChangeSpeedLimitScale: scale => {
        sent.push(scale);
        if (sent.length === 1) {
          return new Promise((_res, rej) => {
            rejectFirst80 = () => rej(Object.assign(new Error('precondition'), { code: 'precondition' }));
          });
        }
        return Promise.resolve();
      },
      runtimeState: baseRuntime,
    });
    try {
      await screen.settle();
      screen.find('control-hud-speed-limit-toggle').props.onPress();
      await screen.settle();
      screen.find('control-hud-speed-limit-dec').props.onPress();
      await screen.settle();
      screen.find('control-hud-speed-limit-dec').props.onPress();
      await screen.settle();
      screen.advance(100);
      await screen.settle();
      assert.deepEqual(sent, [0.8]);
      assert.equal(typeof rejectFirst80, 'function');

      // While 0.8 is in flight, user lowers speed limit to 0.7!
      screen.find('control-hud-speed-limit-dec').props.onPress();
      await screen.settle();
      // Now older 0.8 rejects with precondition BEFORE 0.7's 80ms debounce fires!
      rejectFirst80();
      await screen.settle();

      // Advance 100ms -> 0.7 must fire cleanly; advance another 350ms -> NO stale 0.8 retry!
      screen.advance(100);
      await screen.settle();
      assert.deepEqual(sent, [0.8, 0.7], 'R14-P1-04 (B): newer 0.7 debounce must NOT be cleared by older 0.8 precondition');
      screen.advance(350);
      await screen.settle();
      assert.deepEqual(sent, [0.8, 0.7], 'R14-P1-04 (B): stale 0.8 must NEVER retry after user lowered to 0.7');
    } finally {
      screen.unmount();
    }
  }
});

test('P0-05 / P0-07(UI) / P0-08 / P0-09(UI) / P0-10(UI): PointCloudMapView PICK storm elimination, pointercancel isolation, 3D map safety strip & E-Stop bar, avoidance cue, guards, no-map explore, and draft cache', async () => {
  const pcSource = readFileSync(new URL('../src/components/PointCloudMapView.tsx', import.meta.url), 'utf8');
  const modalSource = readFileSync(new URL('../src/components/LingtuMapPickerModal.tsx', import.meta.url), 'utf8');
  const lingtuControlSrc = readFileSync(new URL('../src/services/lingtuControl.ts', import.meta.url), 'utf8');
  const lcMod = { exports: {} };
  vm.runInNewContext(
    ts.transpileModule(lingtuControlSrc, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { module: lcMod, exports: lcMod.exports, URL, fetch: () => Promise.reject(new Error('unused')), setTimeout, clearTimeout, AbortController },
  );

  // 1. P0-05: PointCloudMapView WebGL inline script MUST NOT re-emit PICK inside setRobotPose,
  //    MUST separate pointercancel from pointerup, and MUST expose clearPicked + monotonic tapId.
  const pcCompiled = ts.transpileModule(pcSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const pcMod = { exports: {} };
  vm.runInNewContext(pcCompiled, {
    module: pcMod,
    exports: pcMod.exports,
    Int16Array, Int32Array, Uint8Array, Float32Array, Float64Array, Math, JSON, Buffer,
    require(name) {
      if (name === 'react') {
        return {
          createElement: (type, props) => ({ type, props }),
          memo: c => c,
          useEffect: () => {},
          useMemo: f => f(),
          useRef: v => ({ current: v }),
          useState: v => [typeof v === 'function' ? v() : v, () => {}],
        };
      }
      if (name === 'react/jsx-runtime') return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }), Fragment: 'Fragment' };
      if (name === 'react-native') return { Platform: { OS: 'android' }, StyleSheet: { create: v => v, absoluteFill: {} }, View: 'View' };
      if (name === 'react-native-webview') return { WebView: 'MockWebView' };
      if (name === '../services/lingtuControl') return lcMod.exports;
      throw new Error(`Unexpected PointCloudMapView dep: ${name}`);
    },
  });
  const pcTree = pcMod.exports.PointCloudMapView({
    pointCloud: {
      mapId: 'lab', count: 2, totalPoints: 2,
      points: [[0, 0, 0], [5, 5, 1]],
      bounds: { minX: 0, maxX: 5, minY: 0, maxY: 5, minZ: 0, maxZ: 1 },
      spanXM: 5, spanYM: 5, spanZM: 1,
    },
  });
  const viewerHtml = pcTree.props.children.props.source.html;
  const scriptBody = viewerHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
  assert.ok(scriptBody.length > 0);
  assert.doesNotThrow(() => new Function(scriptBody), 'PointCloudMapView inline script must compile cleanly');
  const setRobotPoseBody = scriptBody.match(/setRobotPose:\s*function\([^)]*\)\s*\{([\s\S]*?)\},\s*clearPicked:/)?.[1] ?? '';
  assert.ok(setRobotPoseBody.length > 0, 'expected setRobotPose followed by clearPicked');
  assert.equal(setRobotPoseBody.includes("type: 'PICK'"), false, 'P0-05: setRobotPose must NEVER post PICK messages');
  assert.match(scriptBody, /canvas\.addEventListener\('pointercancel',\s*cancelPointer\)/, 'P0-05: pointercancel must use dedicated cancelPointer handler');
  assert.match(scriptBody, /tapId:\s*\+\+pickSeq/, 'P0-05: PICK events must stamp monotonic tapId');
  // Web Canvas2D robot effect must also not re-invoke onPickRef.
  const webRobotEffect = pcSource.match(/useEffect\(\(\)\s*=>\s*\{\s*if\s*\(followRobot\s*&&\s*robot\)[\s\S]*?\},\s*\[followRobot,\s*robot\]\);/)?.[0] ?? '';
  assert.ok(webRobotEffect.length > 0, 'expected WebPointCloudCanvas robot effect');
  assert.equal(webRobotEffect.includes('onPickRef'), false, 'P0-05: Web Canvas2D robot effect must not re-fire onPickPoint');

  // 2. Mount LingtuMapPickerModal with a stateful React stub + fake timer clock.
  const modalCompiled = ts.transpileModule(modalSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const createModalHarness = () => {
    const states = []; const refs = []; const memos = []; const callbacks = []; const effects = [];
    let sIdx = 0; let rIdx = 0; let mIdx = 0; let cIdx = 0; let eIdx = 0;
    const timers = new Map();
    let timerId = 0;
    const fakeSetTimeout = (fn, ms) => { const id = ++timerId; timers.set(id, { fn, ms }); return id; };
    const fakeClearTimeout = id => { timers.delete(id); };
    const reactStub = {
      useState(init) { const i = sIdx++; if (!(i in states)) states[i] = typeof init === 'function' ? init() : init; return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }]; },
      useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useMemo(f, d) { const i = mIdx++; const p = memos[i]; if (!p || !d || d.some((x, k) => !Object.is(x, p.d[k]))) memos[i] = { d, v: f() }; return memos[i].v; },
      useCallback(f, d) { const i = cIdx++; const p = callbacks[i]; if (!p || !d || d.some((x, k) => !Object.is(x, p.d[k]))) callbacks[i] = { d, v: f }; return callbacks[i].value ?? callbacks[i].v; },
      useEffect(f, d) { const i = eIdx++; const p = effects[i]; if (!p || !d || d.some((x, k) => !Object.is(x, p.d[k]))) { p?.c?.(); const c = f(); effects[i] = { d, c: typeof c === 'function' ? c : null }; } },
    };
    const modalMod = { exports: {} };
    vm.runInNewContext(modalCompiled, {
      module: modalMod, exports: modalMod.exports, Set, Map, Promise, Math, Number, Date, setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout,
      require(name) {
        if (name === 'react') return reactStub;
        if (name === 'react/jsx-runtime') return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }), Fragment: 'Fragment' };
        if (name === 'react-native') return { Image: 'Image', Pressable: 'Pressable', ScrollView: 'ScrollView', StyleSheet: { create: v => v, absoluteFill: {}, hairlineWidth: 1 }, View: 'View' };
        if (name === './AppText') return { Text: 'Text', TextInput: 'TextInput' };
        if (name === './PointCloudMapView') return { PointCloudMapView: 'PointCloudMapView', renderPointCloudThumbnailDataUri: () => 'data:image/png;base64,ok' };
        if (name === '../services/lingtuControl') return lcMod.exports;
        throw new Error(`Unexpected LingtuMapPickerModal dep: ${name}`);
      },
    });
    const render = props => {
      sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
      const nodes = [];
      const walk = n => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(walk); return; } nodes.push(n); walk(n.props?.children); };
      walk(modalMod.exports.LingtuMapPickerModal(props));
      return {
        nodes,
        byId: id => nodes.find(n => n.props?.testID === id),
        texts: () => nodes.filter(n => n.type === 'Text' && typeof n.props?.children === 'string').map(n => n.props.children).join(' '),
      };
    };
    const fireTimers = () => {
      const pending = [...timers.values()];
      timers.clear();
      for (const item of pending) item.fn();
    };
    const unmount = () => {
      for (const eff of effects) eff?.c?.();
    };
    const remount = () => {
      unmount();
      states.length = 0; refs.length = 0; memos.length = 0; callbacks.length = 0; effects.length = 0;
      timers.clear();
    };
    return { modalMod, render, fireTimers, unmount, remount };
  };

  const sampleCloud = {
    mapId: 'lab_floor_1', contentEpoch: 5, frameId: 'map', count: 2, totalPoints: 2,
    points: [[0, 0, 0], [10, 10, 1]],
    bounds: { minX: 0, maxX: 10, minY: 0, maxY: 10, minZ: 0, maxZ: 1 },
    spanXM: 10, spanYM: 10, spanZM: 1,
  };
  const baseCtrl = (patch = {}) => ({
    available: true, reconnecting: false, origin: 'http://192.168.50.1:5050',
    state: { mode: 'nav', activeMap: 'lab_floor_1', teleopAvoid: false, mapSaveAllowed: false, switching: false, estopActive: false, availableModes: ['teleop', 'nav', 'explore'], controlState: null },
    controlState: null, controlBadge: null, controlCue: null,
    localization: { state: 'ready', ready: true, poseFresh: true, hasOdometry: true, x: 0, y: 0, z: 0, yaw: 0, label: '已定位', tone: 'ok' },
    mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
    modeLabel: '导航', modeTone: 'active', panelOpen: false, setPanelOpen() {}, busy: false,
    maps: ['lab_floor_1'],
    mapCatalog: [{ name: 'lab_floor_1', contentEpoch: 5, isActive: true, canActivate: true, activationBlockers: [], hasPcd: true, hasOccupancy: true, hasOctomap: true, sizeMb: 10, patchCount: 5, state: 'READY' }],
    mapsLoading: false, pickingMap: true, setPickingMap() {},
    refreshMaps: async () => ['lab_floor_1'],
    loadMapPointCloud: async () => sampleCloud,
    switchMode: async () => true, toggleAvoid: async () => {}, stopMode: async () => true,
    saveMap: async () => false, cancelMapSave: async () => {}, clearMapSave() {},
    onEstop: async () => 'confirmed', resetEstop: async () => {}, onManualTakeover: async () => true,
    estopActive: false, estopUnconfirmed: false, canResetEstop: true,
    ...patch,
  });
  const calls = {
    pickNav: 0, confirmGo: 0, appendWp: 0, jumpWp: [], cancelWp: 0,
    removeRoute: 0, removePoi: 0, removeNoGo: 0, resetEstop: 0, startExplore: 0,
  };
  const baseNav = (patch = {}) => ({
    navStatus: null, taskActive: false, activePath: { points: [], localPoints: [], goal: null },
    avoidSnapshot: null, avoidanceCue: null, speedPreset: 'normal',
    previewTarget: null, previewResult: null, previewLoading: false,
    multiPlanPreview: null, multiPlanLoading: false,
    noGoZones: [{ id: 'ng1', name: '楼梯口', points: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }, { x: 1, y: 2 }] }],
    pois: [{ id: 'p1', name: '充电座', x: 2, y: 3, z: 0 }],
    poisLoading: false,
    inspectionRoutes: [{ id: 'r1', name: '一楼巡检', mapId: 'lab_floor_1', revision: 1, loopCount: 1, failurePolicy: 'stop', points: [{ id: 'rp1', x: 1, y: 1, z: 0, dwell: 0 }, { id: 'rp2', x: 4, y: 1, z: 0, dwell: 3 }] }],
    inspectionStatus: null, inspectionActive: false,
    waypointMission: null, waypointMissionActive: false,
    explorationStatus: null, exploring: false, directedExploreTarget: null,
    busy: false, relocalizing: false, navError: null,
    refreshMapAssets: async () => {}, clearPreview() {},
    pickNavigationPoint: async () => { calls.pickNav += 1; return null; },
    confirmGoToPreview: async () => { calls.confirmGo += 1; return { ok: true, message: '' }; },
    goToPoi: async () => ({ ok: true, message: '' }),
    saveCurrentAsPoi: async () => ({ ok: true, message: '' }),
    savePointAsPoi: async () => ({ ok: true, message: '' }),
    removePoi: async () => { calls.removePoi += 1; return { ok: true, message: '' }; },
    saveNoGoZone: async () => ({ ok: true, message: '' }),
    removeNoGoZone: async () => { calls.removeNoGo += 1; return { ok: true, message: '' }; },
    pauseTask: async () => ({ ok: true, message: '' }),
    resumeTask: async () => ({ ok: true, message: '' }),
    cancelTask: async () => ({ ok: true, message: '' }),
    setSpeedPreset: async () => ({ ok: true, message: '' }),
    previewMultiPlan: async () => null, clearMultiPlanPreview() {},
    optimizeRouteOrder: pts => [...pts],
    startWaypointMission: async () => ({ ok: true, supported: true, message: '' }),
    appendWaypoint: async () => { calls.appendWp += 1; return { ok: true, supported: true, message: '' }; },
    skipWaypoint: async () => ({ ok: true, message: '' }),
    jumpToWaypoint: async idx => { calls.jumpWp.push(idx); return { ok: true, message: '' }; },
    pauseWaypointMission: async () => ({ ok: true, message: '' }),
    resumeWaypointMission: async () => ({ ok: true, message: '' }),
    cancelWaypointMission: async () => { calls.cancelWp += 1; return { ok: true, message: '' }; },
    saveInspectionRoute: async () => ({ ok: true, message: '' }),
    saveAndStartInspectionRoute: async () => ({ ok: true, message: '' }),
    startInspectionRoute: async () => ({ ok: true, message: '' }),
    removeInspectionRoute: async () => { calls.removeRoute += 1; return { ok: true, message: '' }; },
    pauseInspection: async () => ({ ok: true, message: '' }),
    resumeInspection: async () => ({ ok: true, message: '' }),
    cancelInspection: async () => ({ ok: true, message: '' }),
    startExploration: async () => { calls.startExplore += 1; return { ok: true, message: '' }; },
    stopExploration: async () => ({ ok: true, message: '' }),
    steerExploration: async () => ({ ok: true, message: '' }),
    clearDirectedExploration: async () => ({ ok: true, message: '' }),
    runGlobalRelocalize: async () => ({ ok: true, message: '' }),
    submitManualInitialPose: async () => ({ ok: true, message: '' }),
    emergencyStopNav: async () => ({ ok: true, message: '' }),
    ...patch,
  });

  // 2a. P0-05 + P0-08 + P0-09(unreachable)
  const h = createModalHarness();
  const estopCtrl = baseCtrl({
    estopActive: true,
    reconnecting: true,
    resetEstop: async () => { calls.resetEstop += 1; },
  });
  const unreachableNav = baseNav({
    previewTarget: { x: 4, y: 0, z: 0 },
    previewResult: { reachable: false, pathPoints: [], distanceM: null, reason: '目标点不可达' },
  });
  const safety = { batteryPercent: 18, maxMotorTempC: 76, faultCount: 2, postureLabel: '站立' };
  let view = h.render({ controller: estopCtrl, navController: unreachableNav, safetySummary: safety, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  await Promise.resolve(); await Promise.resolve();
  view = h.render({ controller: estopCtrl, navController: unreachableNav, safetySummary: safety, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });

  // P0-08: Safety strip, reconnecting badge & in-map E-Stop two-step reset banner all visible!
  assert.ok(view.byId('lingtu-map-safety-strip'), 'P0-08: 3D map must show safety telemetry strip');
  assert.ok(view.byId('lingtu-map-safety-fault'), 'P0-08: 3D map must show fault red dot');
  assert.ok(view.byId('lingtu-map-reconnecting-badge'), 'P0-10: 3D map must show reconnecting badge');
  assert.ok(view.byId('lingtu-map-estop-banner'), 'P0-08: 3D map must show high-contrast E-Stop banner');
  view.byId('lingtu-map-estop-reset').props.onPress();
  view = h.render({ controller: estopCtrl, navController: unreachableNav, safetySummary: safety, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  assert.equal(calls.resetEstop, 0, 'P0-08: first tap on in-map E-Stop reset must require confirmation');
  view.byId('lingtu-map-estop-reset-confirm').props.onPress();
  assert.equal(calls.resetEstop, 1, 'P0-08: confirming in-map E-Stop reset must invoke controller.resetEstop');

  // P0-09(UI): Unreachable preview disables 出发前往, shows red alert, and suppresses straight fallback path.
  const goBtn = view.byId('lingtu-nav-go');
  assert.equal(goBtn.props.disabled, true, 'P0-09: unreachable goal must disable 出发前往');
  assert.ok(view.byId('lingtu-nav-preview-unreachable'), 'P0-09: unreachable goal must render red error indicator');
  const pcNode = view.nodes.find(n => n.type === 'PointCloudMapView');
  assert.equal(pcNode.props.plannedPath, null, 'P0-09: unreachable preview must NOT draw straight fallback line');

  // P0-05: Duplicate tapId ignored, and moving robotPose 5 times updates live 距本机 distance via useMemo with 0 extra pickNavigationPoint calls!
  const normalCtrl = baseCtrl();
  const pickNav = baseNav();
  view = h.render({ controller: normalCtrl, navController: pickNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  const pcPick = view.nodes.find(n => n.type === 'PointCloudMapView');
  pcPick.props.onPickPoint({ x: 3, y: 4, z: 0, distanceFromRobotM: 5, tapId: 101 });
  view = h.render({ controller: normalCtrl, navController: pickNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  pcPick.props.onPickPoint({ x: 3, y: 4, z: 0, distanceFromRobotM: 5, tapId: 101 }); // duplicate tapId
  for (let step = 1; step <= 5; step += 1) {
    view = h.render({
      controller: baseCtrl({ localization: { state: 'ready', ready: true, poseFresh: true, hasOdometry: true, x: step * 0.5, y: 0, z: 0, yaw: 0, label: '已定位', tone: 'ok' } }),
      navController: pickNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {},
    });
  }
  assert.equal(calls.pickNav, 1, 'P0-05: duplicate tapId and 5 moving robotPose updates must NOT re-trigger pickNavigationPoint');
  assert.match(view.texts(), /距本机 4\.0 m/, 'P0-05: live picked distance must recalculate via useMemo as robotPose moves');

  // 2b. P0-07(UI) + P0-09(UI): Running multi-point avoidanceCue, explicit + 追点, row focus vs 跳至, two-step cancel & delete
  const wpMissionNav = baseNav({
    waypointMissionActive: true,
    avoidanceCue: { label: '前方玻璃停障', tone: 'error' },
    waypointMission: {
      active: true, state: 'EXECUTING', paused: false, currentIndex: 0, completedWaypoints: 0,
      waypointCount: 2, currentLoop: 0, returningHome: false, reverseLeg: false,
      remainingDistanceM: 4.5, dwellRemainingS: 0, skippedWaypoints: 0,
      waypoints: [{ id: 'w1', x: 1, y: 0, z: 0 }, { id: 'w2', x: 5, y: 0, z: 0 }],
    },
  });
  view = h.render({ controller: normalCtrl, navController: wpMissionNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  view = h.render({ controller: normalCtrl, navController: wpMissionNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  assert.ok(view.byId('lingtu-map-avoidance-cue'), 'P0-07: continuous multi-point running bar must display avoidanceCue');
  assert.match(view.texts(), /前方玻璃停障/);

  // Map tap with + 追点 OFF must NOT call appendWaypoint; toggling + 追点 ON enables appendWaypoint!
  view.nodes.find(n => n.type === 'PointCloudMapView').props.onPickPoint({ x: 8, y: 1, z: 0, distanceFromRobotM: 8, tapId: 201 });
  assert.equal(calls.appendWp, 0, 'P0-09: map tap must NOT append waypoint while + 追点 is OFF');
  view.byId('lingtu-nav-route-append-toggle').props.onPress();
  view = h.render({ controller: normalCtrl, navController: wpMissionNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  view.nodes.find(n => n.type === 'PointCloudMapView').props.onPickPoint({ x: 8, y: 1, z: 0, distanceFromRobotM: 8, tapId: 202 });
  assert.equal(calls.appendWp, 1, 'P0-09: map tap must append waypoint once + 追点 is ON');

  // Clicking running waypoint row only focuses camera; clicking explicit 跳至 calls jumpToWaypoint!
  view.byId('lingtu-nav-wp-focus-1').props.onPress();
  assert.deepEqual(calls.jumpWp, [], 'P0-09: clicking running waypoint row must only focus camera, not jump');
  view.byId('lingtu-nav-wp-jump-1').props.onPress();
  assert.deepEqual(calls.jumpWp, [1], 'P0-09: clicking explicit 跳至 button must invoke jumpToWaypoint');

  // Two-step confirmation on cancelling running waypoint mission (1st tap arms, 3s resets, 2nd tap cancels).
  view.byId('lingtu-nav-route-cancel').props.onPress();
  view = h.render({ controller: normalCtrl, navController: wpMissionNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  assert.equal(calls.cancelWp, 0, 'P0-09: first tap on cancel must arm confirmation');
  h.fireTimers();
  view = h.render({ controller: normalCtrl, navController: wpMissionNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  view.byId('lingtu-nav-route-cancel').props.onPress();
  view = h.render({ controller: normalCtrl, navController: wpMissionNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  assert.equal(calls.cancelWp, 0, 'P0-09: expired 3s confirm must re-arm rather than cancel immediately');
  view.byId('lingtu-nav-route-cancel').props.onPress();
  assert.equal(calls.cancelWp, 1, 'P0-09: second tap within 3s must cancel running mission');

  // Two-step confirmation on deleting saved route, POI, and No-Go zone + P0-10 draft persistence across remount.
  const idleRoutesNav = baseNav();
  view = h.render({ controller: normalCtrl, navController: idleRoutesNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  view.byId('lingtu-nav-route-del-r1').props.onPress();
  view = h.render({ controller: normalCtrl, navController: idleRoutesNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  assert.equal(calls.removeRoute, 0, 'P0-09: first tap on route delete must not delete');
  view.byId('lingtu-nav-route-del-r1').props.onPress();
  assert.equal(calls.removeRoute, 1, 'P0-09: second tap on route delete must delete');

  view.byId('lingtu-nav-tab-pois').props.onPress();
  view = h.render({ controller: normalCtrl, navController: idleRoutesNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  view.byId('lingtu-nav-poi-del-p1').props.onPress();
  view = h.render({ controller: normalCtrl, navController: idleRoutesNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  assert.equal(calls.removePoi, 0, 'P0-09: first tap on POI delete must not delete');
  view.byId('lingtu-nav-poi-del-p1').props.onPress();
  assert.equal(calls.removePoi, 1, 'P0-09: second tap on POI delete must delete');

  view.byId('lingtu-nav-tab-nogo').props.onPress();
  view = h.render({ controller: normalCtrl, navController: idleRoutesNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  view.byId('lingtu-nav-nogo-del-ng1').props.onPress();
  view = h.render({ controller: normalCtrl, navController: idleRoutesNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  assert.equal(calls.removeNoGo, 0, 'P0-09: first tap on No-Go delete must not delete');
  view.byId('lingtu-nav-nogo-del-ng1').props.onPress();
  assert.equal(calls.removeNoGo, 1, 'P0-09: second tap on No-Go delete must delete');

  // P0-10: Start a No-Go draft, pick 1 corner, unmount and remount -> corner draft persists!
  view.byId('lingtu-nav-nogo-new').props.onPress();
  view = h.render({ controller: normalCtrl, navController: idleRoutesNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  view.nodes.find(n => n.type === 'PointCloudMapView').props.onPickPoint({ x: 2, y: 2, z: 0, distanceFromRobotM: 2.8, tapId: 301 });
  view = h.render({ controller: normalCtrl, navController: idleRoutesNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  h.remount();
  let remounted = h.render({ controller: normalCtrl, navController: idleRoutesNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  await Promise.resolve(); await Promise.resolve();
  remounted = h.render({ controller: normalCtrl, navController: idleRoutesNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  remounted.byId('lingtu-nav-tab-nogo').props.onPress();
  remounted = h.render({ controller: normalCtrl, navController: idleRoutesNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  assert.ok(remounted.byId('lingtu-nav-nogo-draft-bar'), 'P0-10: unsaved No-Go draft mode must survive remount');
  assert.match(remounted.texts(), /点对角第 2 角/, 'P0-10: unsaved No-Go 1st corner must persist across remount');
  h.modalMod.exports.clearLingtuMapDraftCachesForTest();
  h.unmount();
  const h2 = createModalHarness();
  // Also test P0-10 no-map explore: entries=[] still renders PointCloudMapView reference grid + enabled 开始探索!
  const emptyExploreCtrl = baseCtrl({
    state: { mode: 'explore', activeMap: null, teleopAvoid: false, mapSaveAllowed: false, switching: false, estopActive: false, availableModes: ['teleop', 'explore'], controlState: null },
    maps: [],
    mapCatalog: [],
  });
  const exploreNav = baseNav({ exploring: false });
  const emptyView = h2.render({ controller: emptyExploreCtrl, navController: exploreNav, fullScreen: true, maxWidth: 960, maxHeight: 540, onClose() {} });
  assert.ok(emptyView.nodes.find(n => n.type === 'PointCloudMapView'), 'P0-10: no-map explore must render empty 3D reference grid canvas');
  const startExploreBtn = emptyView.byId('lingtu-explore-start');
  assert.ok(startExploreBtn, 'P0-10: no-map explore must render explore bottom bar with 开始探索');
  assert.equal(startExploreBtn.props.disabled, false);
  startExploreBtn.props.onPress();
  assert.equal(calls.startExplore, 1);
  h2.unmount();
});

test('P0-08: ControlScreen passes live safetySummary to 3D map and unlocks G20 physical stick autonomous takeover while pickingMap=true', async () => {
  const hardware = physicalFixture();
  const events = [];
  let stickSends = 0;
  let pickingClosed = 0;
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: false,
    dimensions: { width: 960, height: 600, fontScale: 1 },
    connected: true,
    batteryPercent: 72,
    inputSource: 'physical',
    g20Controller: hardware.controller,
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'not-held',
      controlOwner: 'remote',
      motorState: 'enabled',
      fsmState: 'walking',
      posture: 'standing',
      faultStatus: 'clear',
      joints: [
        { id: '0', label: '右前髋', source: 'device', online: true, temperatureC: 68 },
      ],
    },
    productionInput: {
      ready: false,
      touchReady: false,
      onDrive() {},
      onTurn() {},
      onSticks() { stickSends += 1; },
      onInterrupt() {},
    },
    lingtuControl: {
      available: true,
      reconnecting: false,
      origin: 'http://192.168.50.1:5050',
      state: {
        mode: 'nav',
        activeMap: 'lab_floor_1',
        teleopAvoid: false,
        mapSaveAllowed: false,
        switching: false,
        estopActive: false,
        availableModes: ['teleop', 'nav', 'explore'],
        controlState: { owner: 'autonomy', delegated: false, awaitCenterUnlock: false, delegationDegraded: false },
      },
      controlState: { owner: 'autonomy', delegated: false, awaitCenterUnlock: false, delegationDegraded: false },
      controlBadge: { label: '自主运行', tone: 'ok' },
      controlCue: null,
      localization: null,
      mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
      modeLabel: '导航',
      modeTone: 'active',
      panelOpen: false,
      setPanelOpen() {},
      busy: false,
      maps: ['lab_floor_1'],
      mapsLoading: false,
      pickingMap: true,
      setPickingMap(open) { if (open === false) pickingClosed += 1; },
      refreshMaps: async () => ['lab_floor_1'],
      switchMode: async () => true,
      toggleAvoid: async () => {},
      stopMode: async () => true,
      saveMap: async () => false,
      cancelMapSave: async () => {},
      clearMapSave() {},
      onEstop: async () => 'confirmed',
      resetEstop: async () => {},
      onManualTakeover: async () => { events.push('takeover'); return true; },
    },
    lingtuNavigation: {
      navStatus: { taskState: 'EXECUTING', remainingDistanceM: 3.2 },
      taskActive: true,
      activePath: { points: [], localPoints: [], goal: null },
      avoidSnapshot: null,
      avoidanceCue: null,
      speedPreset: 'normal',
      previewTarget: null,
      previewResult: null,
      previewLoading: false,
      multiPlanPreview: null,
      multiPlanLoading: false,
      noGoZones: [],
      pois: [],
      poisLoading: false,
      inspectionRoutes: [],
      inspectionStatus: null,
      inspectionActive: false,
      waypointMission: null,
      waypointMissionActive: false,
      explorationStatus: null,
      exploring: false,
      directedExploreTarget: null,
      busy: false,
      relocalizing: false,
      navError: null,
      refreshMapAssets: async () => {},
      clearPreview() {},
      pickNavigationPoint: async () => null,
      confirmGoToPreview: async () => ({ ok: true, message: '' }),
      goToPoi: async () => ({ ok: true, message: '' }),
      saveCurrentAsPoi: async () => ({ ok: true, message: '' }),
      savePointAsPoi: async () => ({ ok: true, message: '' }),
      removePoi: async () => ({ ok: true, message: '' }),
      saveNoGoZone: async () => ({ ok: true, message: '' }),
      removeNoGoZone: async () => ({ ok: true, message: '' }),
      pauseTask: async () => ({ ok: true, message: '' }),
      resumeTask: async () => ({ ok: true, message: '' }),
      cancelTask: async () => { events.push('cancelTask'); return { ok: true, message: '' }; },
      setSpeedPreset: async () => ({ ok: true, message: '' }),
      previewMultiPlan: async () => null,
      clearMultiPlanPreview() {},
      optimizeRouteOrder: pts => [...pts],
      startWaypointMission: async () => ({ ok: true, supported: true, message: '' }),
      appendWaypoint: async () => ({ ok: true, supported: true, message: '' }),
      skipWaypoint: async () => {},
      jumpToWaypoint: async () => {},
      pauseWaypointMission: async () => {},
      resumeWaypointMission: async () => {},
      cancelWaypointMission: async () => {},
      saveInspectionRoute: async () => ({ ok: true, message: '' }),
      saveAndStartInspectionRoute: async () => ({ ok: true, message: '' }),
      startInspectionRoute: async () => ({ ok: true, message: '' }),
      removeInspectionRoute: async () => ({ ok: true, message: '' }),
      pauseInspection: async () => {},
      resumeInspection: async () => {},
      cancelInspection: async () => {},
      startExploration: async () => ({ ok: true, message: '' }),
      stopExploration: async () => ({ ok: true, message: '' }),
      steerExploration: async () => ({ ok: true, message: '' }),
      clearDirectedExploration: async () => ({ ok: true, message: '' }),
      runGlobalRelocalize: async () => false,
      submitManualInitialPose: async () => false,
      emergencyStopNav: async () => false,
    },
  });
  await screen.settle();

  // 1. ControlScreen passes live safetySummary (batteryPercent=72, maxMotorTempC=68, postureLabel='行走') into LingtuMapPickerModal.
  const modalProps = screen.mapPickerModal;
  assert.ok(modalProps, 'LingtuMapPickerModal must be mounted when pickingMap=true');
  assert.equal(modalProps.safetySummary?.batteryPercent, 72);
  assert.equal(modalProps.safetySummary?.maxMotorTempC, 68);
  assert.equal(modalProps.safetySummary?.postureLabel, '行走');

  // 2. Deflecting G20 physical stick beyond deadzone while pickingMap=true in autonomous nav:
  //    MUST cancel nav task FIRST, then invoke onManualTakeover, close 3D map, and send 0 blind stick commands!
  hardware.sample({ neutral: true });
  hardware.sample({ moving: true });
  await screen.settle();
  assert.deepEqual(events, ['cancelTask', 'takeover'], 'P0-08: G20 stick during 3D map autonomous nav must cancel nav BEFORE takeover');
  assert.equal(pickingClosed, 1, 'P0-08: smooth G20 takeover must close 3D map to return to FPV');
  assert.equal(stickSends, 0, 'P0-08: zero blind stick commands sent during takeover transition tick');
  screen.unmount();
});

test('P2-01 / P1-05: daylight high-contrast theme tokens, persistence, top-bar toggle, and 44dp glove hitSlop', async () => {
  // 1. Token & preferences contract
  const {
    CONTROL_THEME_TOKENS,
    getControlThemeTokens,
    normalizeControlVisualTheme,
    toggleControlVisualTheme,
    resolveControlPaletteMode,
  } = controlThemeModule.exports;
  assert.equal(CONTROL_THEME_TOKENS.darkGlass.canvasBg, '#000000');
  assert.equal(CONTROL_THEME_TOKENS.daylightHighContrast.canvasBg, '#EAEEF2');
  assert.equal(CONTROL_THEME_TOKENS.daylightHighContrast.dockBg, '#F8FAFC');
  assert.equal(CONTROL_THEME_TOKENS.daylightHighContrast.borderColor, '#0F172A');
  assert.equal(CONTROL_THEME_TOKENS.daylightHighContrast.borderWidth, 2);
  assert.equal(toggleControlVisualTheme('darkGlass'), 'daylightHighContrast');
  assert.equal(toggleControlVisualTheme('daylightHighContrast'), 'darkGlass');
  assert.equal(resolveControlPaletteMode('daylightHighContrast'), 'daylight');
  assert.equal(resolveControlPaletteMode('darkGlass'), 'dark');
  assert.equal(normalizeControlVisualTheme('invalid'), 'darkGlass');
  assert.equal(getControlThemeTokens('daylightHighContrast').toggleLabel, '夜间');

  const defaultPrefs = controlPrefsModule.exports.createDefaultControlPreferences();
  assert.equal(defaultPrefs.visualTheme, 'darkGlass');
  assert.equal(
    controlPrefsModule.exports.normalizeControlPreferences({ version: 1, sensitivityPercent: 110 }).visualTheme,
    'darkGlass',
    'legacy preferences without visualTheme must default cleanly to darkGlass',
  );
  assert.equal(
    controlPrefsModule.exports.normalizeControlPreferences({ visualTheme: 'daylightHighContrast' }).visualTheme,
    'daylightHighContrast',
  );

  // 2. Mount landscape ControlScreen, verify top-bar theme toggle, daylight styling, and >=44dp hitSlop
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: true,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    batteryPercent: 84,
    runtimeState: {
      controlLink: 'connected',
      controlAuthority: 'held',
      motorState: 'enabled',
      fsmState: 'standing',
      posture: 'standing',
      faultStatus: 'clear',
    },
  });
  await screen.settle();

  const toggleBtn = screen.find('control-hud-theme-toggle');
  assert.ok(toggleBtn, 'landscape HUD top bar must render control-hud-theme-toggle');
  assert.ok(screen.copy.includes('强光'), 'darkGlass theme must show 强光 toggle label');
  assert.ok(toggleBtn.props.hitSlop?.top >= 6 && toggleBtn.props.hitSlop?.bottom >= 6, 'theme toggle must have glove hitSlop');

  // Verify high-frequency primary HUD buttons have >=44dp glove hitSlop
  for (const id of [
    'control-hud-stop',
    'control-hud-settings',
    'control-hud-motor-power',
    'control-hud-quick-stand',
    'control-hud-quick-sit',
    'control-hud-photo-capture',
    'control-hud-record-toggle',
    'control-hud-open-status',
  ]) {
    const node = screen.find(id);
    assert.ok(node, `expected primary button ${id}`);
    assert.ok(node.props.hitSlop, `${id} must expose glove-friendly hitSlop`);
  }

  // Toggle to daylightHighContrast
  toggleBtn.props.onPress();
  screen.render();
  await screen.settle();

  assert.ok(screen.copy.includes('夜间'), 'daylightHighContrast theme must show 夜间 toggle label');
  const primaryDockStyles = [screen.find('control-hud-primary-card')?.props.style].flat(Infinity).filter(Boolean);
  assert.ok(
    primaryDockStyles.some(s => s.backgroundColor === '#F8FAFC' && s.borderColor === '#0F172A' && s.borderWidth === 2),
    'daylight theme must switch dock surface to solid #F8FAFC with 2px #0F172A border',
  );
  const estopBtn = screen.find('control-hud-stop');
  const estopStyles = [typeof estopBtn.props.style === 'function' ? estopBtn.props.style({ pressed: false }) : estopBtn.props.style].flat(Infinity).filter(Boolean);
  assert.ok(
    estopStyles.some(s => s.backgroundColor === '#B91C1C' && s.borderColor === '#FFFFFF' && s.borderWidth === 2),
    'daylight theme must style E-Stop with #B91C1C fill and 2px #FFFFFF border',
  );

  // Toggle back to darkGlass
  screen.find('control-hud-theme-toggle').props.onPress();
  screen.render();
  await screen.settle();
  assert.ok(screen.copy.includes('强光'), 'toggling back must restore 强光 label');
  screen.unmount();
});

test('P2-01: FPV <-> 3D mini-map floating card hides when LingTu unavailable, swaps to full-screen modal, and links visualTheme', async () => {
  // 1. Disconnected / LingTu unavailable -> zero fake placeholder
  const noLingtu = mount({
    dev: false,
    landscapeDocksExpanded: true,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: false,
  });
  await noLingtu.settle();
  assert.equal(noLingtu.find('control-hud-mini-map-card'), undefined, 'mini-map card must stay hidden when LingTu is unavailable');
  noLingtu.unmount();

  // 2. LingTu available with active map + live point cloud preview + theme sync + swap to full-screen & back
  let pickingMap = false;
  const pickHistory = [];
  const sampleCloud = {
    mapId: 'office_2f',
    contentEpoch: 3,
    frameId: 'map',
    count: 2,
    rawCount: 2,
    voxelSizeM: 0.1,
    totalPoints: 2,
    builtAtMs: 1700000000000,
    cleanupState: 'ready',
    points: [[0, 0, 0], [3, 2, 0.8]],
    bounds: { minX: 0, maxX: 3, minY: 0, maxY: 2, minZ: 0, maxZ: 0.8 },
    spanXM: 3,
    spanYM: 2,
    spanZM: 0.8,
  };
  const lingtuCtrl = {
    available: true,
    reconnecting: false,
    origin: 'http://192.168.50.1:5050',
    state: {
      mode: 'nav',
      activeMap: 'office_2f',
      teleopAvoid: false,
      mapSaveAllowed: false,
      switching: false,
      estopActive: false,
      availableModes: ['teleop', 'nav', 'explore'],
      controlState: null,
    },
    controlState: null,
    controlBadge: null,
    controlCue: null,
    localization: { label: '定位优', tone: 'ok', hasOdometry: true, poseFresh: true, x: 1, y: 1, z: 0, yaw: 0.2 },
    mapSave: { phase: 'idle', operationId: null, mapName: null, stageLabel: null, progress: null, error: null },
    modeLabel: '导航',
    modeTone: 'active',
    panelOpen: false,
    setPanelOpen() {},
    busy: false,
    maps: ['office_2f'],
    mapCatalog: [{ name: 'office_2f', contentEpoch: 3, isActive: true, canActivate: true, activationBlockers: [], hasPcd: true, hasOccupancy: true, hasOctomap: true, sizeMb: 2.1, patchCount: 1, state: 'ready' }],
    mapsLoading: false,
    get pickingMap() { return pickingMap; },
    setPickingMap(open) { pickingMap = Boolean(open); pickHistory.push(pickingMap); },
    loadMapPointCloud: async () => sampleCloud,
    refreshMaps: async () => ['office_2f'],
    switchMode: async () => true,
    toggleAvoid: async () => {},
    stopMode: async () => true,
    saveMap: async () => false,
    cancelMapSave: async () => {},
    clearMapSave() {},
    onEstop: async () => 'confirmed',
    resetEstop: async () => {},
    onManualTakeover: async () => true,
  };
  const screen = mount({
    dev: false,
    landscapeDocksExpanded: true,
    dimensions: { width: 960, height: 540, fontScale: 1 },
    connected: true,
    lingtuControl: lingtuCtrl,
    lingtuNavigation: {
      navStatus: { taskState: 'EXECUTING', remainingDistanceM: 4.5 },
      taskActive: true,
      activePath: { points: [{ x: 1, y: 1, z: 0 }, { x: 3, y: 2, z: 0 }], localPoints: [], goal: { x: 3, y: 2, z: 0 } },
      avoidSnapshot: null,
      avoidanceCue: null,
      speedPreset: 'normal',
      previewTarget: null,
      previewResult: null,
      previewLoading: false,
      multiPlanPreview: null,
      multiPlanLoading: false,
      noGoZones: [],
      pois: [],
      poisLoading: false,
      inspectionRoutes: [],
      inspectionStatus: null,
      inspectionActive: false,
      waypointMission: null,
      waypointMissionActive: false,
      explorationStatus: null,
      exploring: false,
      directedExploreTarget: null,
      busy: false,
      relocalizing: false,
      navError: null,
      refreshMapAssets: async () => {},
      clearPreview() {},
      pickNavigationPoint: async () => null,
      confirmGoToPreview: async () => ({ ok: true, message: '' }),
      goToPoi: async () => ({ ok: true, message: '' }),
      saveCurrentAsPoi: async () => ({ ok: true, message: '' }),
      savePointAsPoi: async () => ({ ok: true, message: '' }),
      removePoi: async () => ({ ok: true, message: '' }),
      saveNoGoZone: async () => ({ ok: true, message: '' }),
      removeNoGoZone: async () => ({ ok: true, message: '' }),
      pauseTask: async () => ({ ok: true, message: '' }),
      resumeTask: async () => ({ ok: true, message: '' }),
      cancelTask: async () => ({ ok: true, message: '' }),
      setSpeedPreset: async () => ({ ok: true, message: '' }),
      previewMultiPlan: async () => null,
      clearMultiPlanPreview() {},
      optimizeRouteOrder: pts => [...pts],
      startWaypointMission: async () => ({ ok: true, supported: true, message: '' }),
      appendWaypoint: async () => ({ ok: true, supported: true, message: '' }),
      skipWaypoint: async () => {},
      jumpToWaypoint: async () => {},
      pauseWaypointMission: async () => {},
      resumeWaypointMission: async () => {},
      cancelWaypointMission: async () => {},
      saveInspectionRoute: async () => ({ ok: true, message: '' }),
      saveAndStartInspectionRoute: async () => ({ ok: true, message: '' }),
      startInspectionRoute: async () => ({ ok: true, message: '' }),
      removeInspectionRoute: async () => ({ ok: true, message: '' }),
      pauseInspection: async () => {},
      resumeInspection: async () => {},
      cancelInspection: async () => {},
      startExploration: async () => ({ ok: true, message: '' }),
      stopExploration: async () => ({ ok: true, message: '' }),
      steerExploration: async () => ({ ok: true, message: '' }),
      clearDirectedExploration: async () => ({ ok: true, message: '' }),
      runGlobalRelocalize: async () => false,
      submitManualInitialPose: async () => false,
      emergencyStopNav: async () => false,
    },
  });
  await screen.settle();

  const miniCard = screen.find('control-hud-mini-map-card');
  assert.ok(miniCard, 'mini-map floating card must render when LingTu has activeMap and full map is closed');
  assert.ok(screen.find('control-hud-mini-map-swap-badge'), 'mini-map card must render ⇄ swap badge');
  assert.ok(screen.copy.includes('3D 地图'), 'mini-map card must show 3D 地图 title');
  assert.ok(screen.copy.includes('剩 4.5m'), 'mini-map card must show live remaining distance');
  const previewWrap = screen.find('control-hud-mini-map-preview');
  assert.ok(previewWrap, 'mini-map card must mount live PointCloudMapView preview once cloud loads');
  assert.equal(previewWrap.props.children.props.viewportMode, 'mini');
  assert.equal(previewWrap.props.children.props.paletteMode, 'dark');

  // Switch theme to daylight -> mini-map PointCloudMapView must switch paletteMode to daylight
  screen.find('control-hud-theme-toggle').props.onPress();
  screen.render();
  await screen.settle();
  assert.equal(screen.find('control-hud-mini-map-preview').props.children.props.paletteMode, 'daylight');

  // Tap mini-map card -> expands full-screen 3D map and hides mini-map card
  screen.find('control-hud-mini-map-card').props.onPress();
  screen.render();
  await screen.settle();
  assert.deepEqual(pickHistory, [true]);
  assert.equal(screen.find('control-hud-mini-map-card'), undefined, 'mini-map card must hide while full-screen 3D map is open');
  assert.ok(screen.mapPickerModal, 'full-screen LingtuMapPickerModal must open after tapping mini-map card');
  assert.equal(screen.mapPickerModal.visualTheme, 'daylightHighContrast');
  assert.equal(typeof screen.mapPickerModal.onToggleVisualTheme, 'function');
  assert.equal(typeof screen.mapPickerModal.onSwapToFpv, 'function');

  // Calling onSwapToFpv from full-screen map returns directly to FPV + re-shows mini-map card
  screen.mapPickerModal.onSwapToFpv();
  screen.render();
  await screen.settle();
  assert.deepEqual(pickHistory, [true, false]);
  assert.ok(screen.find('control-hud-mini-map-card'), 'returning to FPV must restore mini-map card');
  screen.unmount();
});

test('P1-05 / P2-01: PointCloudMapView supports top-view single-finger pan, Z-slice filtering, daylight palette, mini viewport, liveScanPoints, and glassWalls', () => {
  const pcSource = readFileSync(new URL('../src/components/PointCloudMapView.tsx', import.meta.url), 'utf8');
  const lingtuControlSrc = readFileSync(new URL('../src/services/lingtuControl.ts', import.meta.url), 'utf8');
  const lcMod = { exports: {} };
  vm.runInNewContext(
    ts.transpileModule(lingtuControlSrc, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { module: lcMod, exports: lcMod.exports, URL, fetch: () => Promise.reject(new Error('unused')), setTimeout, clearTimeout, AbortController },
  );
  const pcCompiled = ts.transpileModule(pcSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const pcMod = { exports: {} };
  vm.runInNewContext(pcCompiled, {
    module: pcMod,
    exports: pcMod.exports,
    Int16Array, Int32Array, Uint8Array, Float32Array, Float64Array, Math, JSON, Buffer,
    require(name) {
      if (name === 'react') {
        return {
          createElement: (type, props) => ({ type, props }),
          memo: c => c,
          useEffect: () => {},
          useMemo: f => f(),
          useRef: v => ({ current: v }),
          useState: v => [typeof v === 'function' ? v() : v, () => {}],
        };
      }
      if (name === 'react/jsx-runtime') return { jsx: (t, p) => ({ type: t, props: p }), jsxs: (t, p) => ({ type: t, props: p }), Fragment: 'Fragment' };
      if (name === 'react-native') return { Platform: { OS: 'android' }, StyleSheet: { create: v => v, absoluteFill: {} }, View: 'View' };
      if (name === 'react-native-webview') return { WebView: 'MockWebView' };
      if (name === '../services/lingtuControl') return lcMod.exports;
      throw new Error(`Unexpected PointCloudMapView dep: ${name}`);
    },
  });

  // 1. P1-05 top-view single-finger pan helper
  assert.equal(pcMod.exports.resolveSinglePointerDragMode('top'), 'pan');
  assert.equal(pcMod.exports.resolveSinglePointerDragMode('iso'), 'orbit');
  assert.equal(pcMod.exports.resolveSinglePointerDragMode('iso', { shiftKey: true }), 'pan');
  assert.equal(pcMod.exports.resolveSinglePointerDragMode('iso', { secondaryButton: true }), 'pan');
  assert.equal(pcMod.exports.resolveSinglePointerDragMode('top', { interactionMode: 'relocalize' }), 'relocalize');

  // 2. Z-slice helper & daylight palette helpers
  assert.deepEqual(Array.from(pcMod.exports.normalizeZSliceRange([2.5, 0.2])), [0.2, 2.5]);
  assert.equal(pcMod.exports.normalizeZSliceRange(null), null);
  assert.equal(pcMod.exports.isPointInZSlice(1.0, [0.2, 2.0]), true);
  assert.equal(pcMod.exports.isPointInZSlice(2.4, [0.2, 2.0]), false);
  assert.equal(pcMod.exports.isPointInZSlice(-5.0, null), true);
  assert.equal(pcMod.exports.resolvePointCloudBackgroundColor('daylight'), '#EAEEF2');
  assert.equal(pcMod.exports.resolvePointCloudBackgroundColor('dark'), '#000000');
  const darkMid = pcMod.exports.sampleElevationRgb(0.36, 'dark');
  const dayMid = pcMod.exports.sampleElevationRgb(0.36, 'daylight');
  assert.ok(dayMid[1] < darkMid[1], 'daylight mid elevation green must be darker high-contrast emerald than dark mode');

  // 3. Render with all new shared optional props & verify inline WebGL script compiles and exposes new bridge APIs
  const pcTree = pcMod.exports.PointCloudMapView({
    pointCloud: {
      mapId: 'lab',
      count: 3,
      totalPoints: 3,
      points: [[0, 0, 0], [2, 2, 1.0], [4, 4, 2.8]],
      bounds: { minX: 0, maxX: 4, minY: 0, maxY: 4, minZ: 0, maxZ: 2.8 },
      spanXM: 4,
      spanYM: 4,
      spanZM: 2.8,
    },
    viewportMode: 'mini',
    paletteMode: 'daylight',
    zSliceRange: [0.0, 1.5],
    liveScanPoints: [{ x: 1.0, y: 1.0, z: 0.3 }, { x: 1.5, y: 1.2 }],
    glassWalls: [{ x1: 0.5, y1: 0.5, x2: 2.5, y2: 0.5 }],
  });
  assert.equal(pcTree.props.pointerEvents, 'none', 'mini viewportMode must let parent mini-map Pressable capture taps');
  assert.equal(pcTree.props.style[1].backgroundColor, '#EAEEF2', 'daylight paletteMode must default background to #EAEEF2');
  const viewerHtml = pcTree.props.children.props.source.html;
  assert.ok(viewerHtml.includes('#EAEEF2'), 'daylight viewer HTML must initialize with #EAEEF2 background');
  const scriptBody = viewerHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
  assert.doesNotThrow(() => new Function(scriptBody), 'upgraded PointCloudMapView inline script must compile cleanly');
  assert.match(scriptBody, /state\.preset === 'top'/, 'P1-05: inline pointermove must pan on single-finger drag in top preset');
  assert.match(scriptBody, /setViewportMode:\s*function/, 'must expose setViewportMode bridge');
  assert.match(scriptBody, /setPaletteMode:\s*function/, 'must expose setPaletteMode bridge');
  assert.match(scriptBody, /setZSliceRange:\s*function/, 'must expose setZSliceRange bridge');
  assert.match(scriptBody, /uniform float uZMin; uniform float uZMax;/, 'WebGL point shader must filter zSliceRange via uniforms');
  assert.match(scriptBody, /ov\.glassWalls/, 'nav overlay must render glassWalls');
  assert.match(scriptBody, /ov\.liveScan/, 'nav overlay must render liveScanPoints');
  assert.match(scriptBody, /67/, 'mini viewportMode must enforce ~15Hz frame throttle');
});

test('P2-01: ControlScreen blocks empty Clear-All when any device joint carries an active hardware fault bit', () => {
  const screenSrc = readFileSync(new URL('../src/screens/ControlScreen.tsx', import.meta.url), 'utf8');
  assert.match(screenSrc, /const hasActiveHardwareJointFault = Boolean\(runtimeState\?\.joints\?\.some/);
  assert.match(screenSrc, /&& !hasActiveUnencodableJointFault\s*&& !hasActiveHardwareJointFault;/);
});
