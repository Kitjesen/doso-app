import { requireOptionalNativeModule } from 'expo';
import { PermissionsAndroid, Platform } from 'react-native';

import { isValidWpa2Passphrase, matchRobotHotspot, normalizeSsid } from './robotHotspotRules';
import {
  androidWifiScanPermission,
  androidWifiScanPermissions,
  clampLanDiscoveryTimeout,
  isWifiJoinResult,
  sanitizeLanDiscoveryPayload,
  sanitizeLanRobot,
  sanitizeSeedHosts,
  sanitizeWifiScanPayload,
  wifiErrorFromUnknown,
  WifiDiscoveryError,
  type DiscoveredLanRobot,
  type LanDiscoveryPayload,
  type LanRobotFoundSubscription,
  type NativeLanRobotEvent,
  type QrScanResult,
  type WifiDiscoveryAdapter,
  type WifiJoinResult,
  type WifiScanPayload,
} from './wifiDiscoverySession';

type NativeRobotWifi = {
  scanSsids(): Promise<unknown>;
  cachedSsids?: () => Promise<unknown>;
  currentSsid?: () => Promise<unknown>;
  readCurrentSsid?: () => Promise<unknown>;
  joinedHotspotSsid?: () => Promise<unknown>;
  joinKnownSsid(ssid: string, passphrase?: string | null): Promise<unknown>;
  openWifiSettings?: () => Promise<boolean>;
  scanRobotQrCode?: () => Promise<unknown>;
  releaseJoinedNetwork(): Promise<void>;
  discoverLanRobots?: (timeoutMs?: number, seedHosts?: string[]) => Promise<unknown>;
  probeRobotHost?: (host: string, timeoutMs?: number) => Promise<unknown>;
  stopLanDiscovery?: () => Promise<void>;
  addListener?: (
    eventName: 'onLanRobotFound',
    listener: (event: NativeLanRobotEvent) => void,
  ) => { remove: () => void };
};

function loadNative(): NativeRobotWifi | null {
  try {
    return requireOptionalNativeModule<NativeRobotWifi>('RobotWifi');
  } catch {
    return null;
  }
}

const nativeModule = loadNative();

export async function checkAndroidWifiScanPermission(apiLevel = Number(Platform.Version)): Promise<boolean> {
  try {
    return await PermissionsAndroid.check(androidWifiScanPermission(apiLevel));
  } catch {
    return false;
  }
}

export async function requestAndroidWifiScanPermission(apiLevel = Number(Platform.Version)): Promise<void> {
  const primary = androidWifiScanPermission(apiLevel);
  const granted = await PermissionsAndroid.check(primary);
  if (granted) return;
  const requested = androidWifiScanPermissions(apiLevel);
  const result = requested.length > 1
    ? (await PermissionsAndroid.requestMultiple([...requested]))[primary]
    : await PermissionsAndroid.request(primary);
  if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) throw new WifiDiscoveryError('permission_blocked');
  if (result !== PermissionsAndroid.RESULTS.GRANTED) throw new WifiDiscoveryError('permission_denied');
}

function requireNative(module: NativeRobotWifi | null): NativeRobotWifi {
  if (!module) throw new WifiDiscoveryError('unavailable');
  return module;
}

function isLegacyArityError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? String((error as { code: unknown }).code) : '';
  if (code === 'wifi_off' || code === 'permission_denied' || code === 'discovery_failed') return false;
  const message = 'message' in error ? String((error as { message: unknown }).message) : '';
  return /argument|arity|parameter|\bexpected\b/i.test(message) || /ERR_INVALID_ARGUMENT/i.test(code);
}

async function readSsid(module: NativeRobotWifi | null): Promise<string | null> {
  if (!module) return null;
  const reader = typeof module.currentSsid === 'function'
    ? module.currentSsid
    : typeof module.readCurrentSsid === 'function'
      ? module.readCurrentSsid
      : null;
  if (!reader) return null;
  try {
    const value = await reader.call(module);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

export function createAndroidWifiDiscoveryAdapter(options?: {
  checkPermission?: () => Promise<boolean>;
  requestPermission?: () => Promise<void>;
  nativeModule?: NativeRobotWifi | null;
}): WifiDiscoveryAdapter {
  const checkPermission = options?.checkPermission ?? (() => checkAndroidWifiScanPermission());
  const requestPermission = options?.requestPermission ?? (() => requestAndroidWifiScanPermission());
  const module = options && 'nativeModule' in options ? options.nativeModule ?? null : nativeModule;
  const hasLanDiscovery = typeof module?.discoverLanRobots === 'function';
  const hasQrScanner = typeof module?.scanRobotQrCode === 'function';
  return {
    platform: 'android-scan',
    canJoinKnownHotspot: true,
    canDiscoverLan: hasLanDiscovery,
    canScanQr: hasQrScanner,
    hasHotspotScanPermission() {
      return checkPermission();
    },
    async scan(): Promise<WifiScanPayload> {
      await requestPermission();
      const native = requireNative(module);
      try {
        return sanitizeWifiScanPayload(await native.scanSsids());
      } catch (error) {
        throw wifiErrorFromUnknown(error, 'scan_failed');
      }
    },
    async cachedSsids(): Promise<WifiScanPayload> {
      if (!module || typeof module.cachedSsids !== 'function') {
        return { ssids: [], throttled: false };
      }
      const permitted = await checkPermission();
      if (!permitted) return { ssids: [], throttled: false };
      try {
        return sanitizeWifiScanPayload(await module.cachedSsids());
      } catch {
        return { ssids: [], throttled: false };
      }
    },
    currentSsid() {
      return readSsid(module);
    },
    async joinedHotspotSsid(): Promise<string | null> {
      if (!module || typeof module.joinedHotspotSsid !== 'function') return null;
      try {
        const value = await module.joinedHotspotSsid();
        return normalizeSsid(typeof value === 'string' ? value : null);
      } catch {
        return null;
      }
    },
    async discoverLanRobots(timeoutMs?: number, seedHosts?: readonly string[]): Promise<LanDiscoveryPayload> {
      if (!module || typeof module.discoverLanRobots !== 'function') {
        return { robots: [], timedOut: false };
      }
      const clampedTimeout = clampLanDiscoveryTimeout(timeoutMs);
      const cleanedSeeds = sanitizeSeedHosts(seedHosts);
      try {
        let payload: unknown;
        if (cleanedSeeds.length > 0) {
          try {
            payload = await module.discoverLanRobots(clampedTimeout, [...cleanedSeeds]);
          } catch (error) {
            if (isLegacyArityError(error)) {
              payload = await module.discoverLanRobots(clampedTimeout);
            } else {
              throw error;
            }
          }
        } else {
          try {
            payload = await module.discoverLanRobots(clampedTimeout);
          } catch (error) {
            if (isLegacyArityError(error)) {
              payload = await module.discoverLanRobots(clampedTimeout, []);
            } else {
              throw error;
            }
          }
        }
        return sanitizeLanDiscoveryPayload(payload);
      } catch (error) {
        throw wifiErrorFromUnknown(error, 'discovery_failed');
      }
    },
    async probeRobotHost(host: string, timeoutMs?: number): Promise<DiscoveredLanRobot | null> {
      if (!module || typeof module.probeRobotHost !== 'function') {
        return null;
      }
      const cleaned = sanitizeSeedHosts([host])[0];
      if (!cleaned) return null;
      const clampedTimeout = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs)
        ? Math.max(300, Math.min(4000, Math.round(timeoutMs)))
        : 1200;
      try {
        const raw = await module.probeRobotHost(cleaned, clampedTimeout);
        return sanitizeLanRobot(raw);
      } catch {
        return null;
      }
    },
    async stopLanDiscovery() {
      if (!module || typeof module.stopLanDiscovery !== 'function') return;
      try {
        await module.stopLanDiscovery();
      } catch {
        /* stopping LAN discovery is best-effort */
      }
    },
    onLanRobotFound(listener: (robot: DiscoveredLanRobot) => void): LanRobotFoundSubscription {
      if (!module || typeof module.addListener !== 'function') {
        return { remove() {} };
      }
      try {
        const sub = module.addListener('onLanRobotFound', (event: NativeLanRobotEvent) => {
          const robot = sanitizeLanRobot(event);
          if (robot) listener(robot);
        });
        return {
          remove() {
            try {
              sub?.remove?.();
            } catch {
              /* listener cleanup is best-effort */
            }
          },
        };
      } catch {
        return { remove() {} };
      }
    },
    async joinKnownHotspot(ssid: string, passphrase?: string): Promise<WifiJoinResult> {
      const matched = matchRobotHotspot(ssid);
      if (!matched) throw new WifiDiscoveryError('join_failed');
      const cleanPass = typeof passphrase === 'string' ? passphrase.trim() : '';
      if (cleanPass.length > 0 && !isValidWpa2Passphrase(cleanPass)) {
        throw new WifiDiscoveryError('invalid_passphrase');
      }
      // Android Q+ WifiNetworkSpecifier does not require location permission.
      const native = requireNative(module);
      try {
        let result: unknown;
        if (cleanPass.length > 0) {
          try {
            result = await native.joinKnownSsid(matched.ssid, cleanPass);
          } catch (error) {
            if (isLegacyArityError(error)) {
              result = await native.joinKnownSsid(matched.ssid);
            } else {
              throw error;
            }
          }
        } else {
          try {
            result = await native.joinKnownSsid(matched.ssid, null);
          } catch (error) {
            if (isLegacyArityError(error)) {
              result = await native.joinKnownSsid(matched.ssid);
            } else {
              throw error;
            }
          }
        }
        if (!isWifiJoinResult(result)) throw new WifiDiscoveryError('join_failed');
        return result;
      } catch (error) {
        throw wifiErrorFromUnknown(error, 'join_failed');
      }
    },
    async openWifiSettings(): Promise<boolean> {
      if (!module || typeof module.openWifiSettings !== 'function') return false;
      try {
        return Boolean(await module.openWifiSettings());
      } catch {
        return false;
      }
    },
    async scanRobotQrCode(): Promise<QrScanResult> {
      if (!module || typeof module.scanRobotQrCode !== 'function') {
        return { status: 'unavailable' };
      }
      try {
        const cameraPerm = PermissionsAndroid.PERMISSIONS.CAMERA;
        const already = await PermissionsAndroid.check(cameraPerm);
        if (!already) {
          const res = await PermissionsAndroid.request(cameraPerm);
          if (res === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
            return { status: 'permission_blocked' };
          }
          if (res !== PermissionsAndroid.RESULTS.GRANTED) {
            return { status: 'permission_denied' };
          }
        }
        const raw = await module.scanRobotQrCode();
        if (raw && typeof raw === 'object') {
          const obj = raw as { status?: unknown; payload?: unknown };
          if (obj.status === 'scanned' && typeof obj.payload === 'string' && obj.payload.trim()) {
            return { status: 'scanned', payload: obj.payload.trim() };
          }
          if (obj.status === 'permission_denied') return { status: 'permission_denied' };
          if (obj.status === 'unavailable') return { status: 'unavailable' };
        }
        return { status: 'cancelled' };
      } catch {
        return { status: 'unavailable' };
      }
    },
    async releaseJoinedNetwork() {
      if (!module) return;
      try {
        await module.releaseJoinedNetwork();
      } catch {
        /* restoring the previous network is best-effort */
      }
    },
  };
}

export const wifiDiscoveryAdapter = createAndroidWifiDiscoveryAdapter();
