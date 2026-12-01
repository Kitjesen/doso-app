import { WifiDiscoveryError, type WifiDiscoveryAdapter } from './wifiDiscoverySession';

export const wifiDiscoveryAdapter: WifiDiscoveryAdapter = {
  platform: 'unsupported',
  canJoinKnownHotspot: false,
  canDiscoverLan: false,
  async scan() {
    throw new WifiDiscoveryError('unsupported');
  },
  async cachedSsids() {
    return { ssids: [], throttled: false };
  },
  async currentSsid() {
    return null;
  },
  async joinedHotspotSsid() {
    return null;
  },
  async hasHotspotScanPermission() {
    return false;
  },
  async discoverLanRobots() {
    return { robots: [], timedOut: false };
  },
  async stopLanDiscovery() {},
  onLanRobotFound() {
    return { remove() {} };
  },
  async joinKnownHotspot() {
    throw new WifiDiscoveryError('unsupported');
  },
  async openWifiSettings() {
    return false;
  },
  async releaseJoinedNetwork() {},
};
