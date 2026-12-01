const FINE = 'android.permission.ACCESS_FINE_LOCATION';
const COARSE = 'android.permission.ACCESS_COARSE_LOCATION';
const NEARBY = 'android.permission.NEARBY_WIFI_DEVICES';
const WIFI_STATE = 'android.permission.ACCESS_WIFI_STATE';
const CHANGE_WIFI = 'android.permission.CHANGE_WIFI_STATE';
const NETWORK_STATE = 'android.permission.ACCESS_NETWORK_STATE';

const WIFI_LOCATION_USAGE = '用于确认手机是否已连上机器狗热点。不会记录位置，也不能列出附近的全部网络。';
const LOCAL_NETWORK_USAGE = '用于发现并连接附近的机器狗。';
const BONJOUR_SERVICES = ['_doso-robot._tcp'];

const WIFI_PERMISSIONS = new Set([FINE, COARSE, NEARBY, WIFI_STATE, CHANGE_WIFI, NETWORK_STATE]);
const LOCATION_PERMISSIONS = new Set([FINE, COARSE]);

function permission(name, extra = {}) {
  return { $: { 'android:name': name, ...extra } };
}

function applyRobotWifiManifest(manifest) {
  manifest.$ = manifest.$ ?? {};
  manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] ?? 'http://schemas.android.com/tools';
  const uses = manifest['uses-permission'] ?? [];
  manifest['uses-permission'] = [
    ...uses.filter(entry => !WIFI_PERMISSIONS.has(entry.$?.['android:name'])),
    // Android 12+/13+ WifiManager.startScan()/getScanResults()/WifiInfo.ssid require
    // uncapped ACCESS_FINE_LOCATION paired with ACCESS_COARSE_LOCATION in the manifest.
    permission(COARSE),
    permission(FINE),
    permission(NETWORK_STATE),
    permission(WIFI_STATE),
    permission(CHANGE_WIFI),
    permission(NEARBY, { 'android:usesPermissionFlags': 'neverForLocation', 'tools:targetApi': 'tiramisu' }),
  ];
  manifest['uses-permission-sdk-23'] = (manifest['uses-permission-sdk-23'] ?? [])
    .filter(entry => !LOCATION_PERMISSIONS.has(entry.$?.['android:name']));
  return manifest;
}

function applyRobotWifiPlist(plist) {
  plist.NSLocationWhenInUseUsageDescription = WIFI_LOCATION_USAGE;
  plist.NSLocalNetworkUsageDescription = LOCAL_NETWORK_USAGE;
  const existingBonjour = Array.isArray(plist.NSBonjourServices) ? plist.NSBonjourServices : [];
  plist.NSBonjourServices = [...new Set([...existingBonjour, ...BONJOUR_SERVICES])];
  delete plist.NSLocationAlwaysAndWhenInUseUsageDescription;
  delete plist.NSLocationAlwaysUsageDescription;
  delete plist.NSMotionUsageDescription;
  return plist;
}

function applyRobotWifiEntitlements(entitlements) {
  entitlements['com.apple.developer.networking.wifi-info'] = true;
  entitlements['com.apple.developer.networking.HotspotConfiguration'] = true;
  return entitlements;
}

module.exports = {
  FINE, COARSE, NEARBY, WIFI_STATE, CHANGE_WIFI, NETWORK_STATE,
  WIFI_LOCATION_USAGE, LOCAL_NETWORK_USAGE, BONJOUR_SERVICES,
  applyRobotWifiManifest, applyRobotWifiPlist, applyRobotWifiEntitlements,
};
