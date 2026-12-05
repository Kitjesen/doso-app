import { requireOptionalNativeModule } from 'expo';

import { isValidWpa2Passphrase, matchRobotHotspot, normalizeSsid } from './robotHotspotRules';
import {
  clampLanDiscoveryTimeout,
  isWifiJoinResult,
  sanitizeLanDiscoveryPayload,
  sanitizeLanRobot,
  sanitizeSeedHosts,
  WifiDiscoveryError,
  wifiErrorFromUnknown,
  type DiscoveredLanRobot,
  type LanDiscoveryPayload,
  type LanRobotFoundSubscription,
  type NativeLanRobotEvent,
  type WifiDiscoveryAdapter,
  type WifiJoinResult,
} from './wifiDiscoverySession';

type NativeRobotWifi = {
  readCurrentSsid?: () => Promise<unknown>;
  currentSsid?: () => Promise<unknown>;
  joinedHotspotSsid?: () => Promise<unknown>;
  joinKnownSsid(ssid: string, passphrase?: string | null): Promise<unknown>;
  releaseJoinedNetwork(): Promise<void>;
  discoverLanRobots?: (timeoutMs?: number, seedHosts?: string[]) => Promise<unknown>;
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

export function createIosWifiDiscoveryAdapter(module: NativeRobotWifi | null = nativeModule): WifiDiscoveryAdapter {
  const hasJoinHotspot = typeof module?.joinKnownSsid === 'function';
  const hasLanDiscovery = typeof module?.discoverLanRobots === 'function';
  return {
    platform: 'ios-current',
    canJoinKnownHotspot: hasJoinHotspot,
    canDiscoverLan: hasLanDiscovery,
    async hasHotspotScanPermission() {
      return false;
    },
    async scan() {
      // iOS does not provide a public API that lists nearby SSIDs.
      throw new WifiDiscoveryError('unsupported');
    },
    async cachedSsids() {
      return { ssids: [], throttled: false };
    },
    async currentSsid() {
      const native = requireNative(module);
      const reader = typeof native.readCurrentSsid === 'function'
        ? native.readCurrentSsid
        : typeof native.currentSsid === 'function'
          ? native.currentSsid
          : null;
      if (!reader) return null;
      try {
        const value = await reader.call(native);
        return typeof value === 'string' ? value : null;
      } catch (error) {
        throw wifiErrorFromUnknown(error, 'scan_failed');
      }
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
    async releaseJoinedNetwork() {
      if (!module) return;
      try {
        await module.releaseJoinedNetwork();
      } catch {
        /* leaving the hotspot is best-effort */
      }
    },
  };
}

export const wifiDiscoveryAdapter = createIosWifiDiscoveryAdapter();
