import {
  matchRobotHotspot,
  ROBOT_HOTSPOT_HOST,
  ROBOT_HOTSPOT_PORT,
} from './robotHotspotRules';
import type { DiscoveredLanRobot } from './wifiDiscoverySession';

export type AutoReacquireTarget = Readonly<{
  host: string;
  port: number;
  channel: 'wifi' | 'hotspot';
  id?: string;
  name?: string;
  model?: string;
  hotspotSsid?: string;
  firmwareVersion?: string;
}>;

export type PickAutoReacquireInput = Readonly<{
  currentSsid?: string | null;
  discoveredRobots?: readonly DiscoveredLanRobot[];
  previousHost?: string | null;
  previousRobotId?: string | null;
}>;

/**
 * Resolves an unambiguous replacement endpoint when the phone switches networks
 * (e.g. office Wi-Fi -> robot hotspot, or hotspot -> office Wi-Fi after DHCP shift).
 * Never guesses when multiple unidentified robots exist on the same network.
 */
export function pickAutoReacquireTarget(input: PickAutoReacquireInput): AutoReacquireTarget | null {
  const hotspotRule = matchRobotHotspot(input.currentSsid);
  if (hotspotRule) {
    return Object.freeze({
      host: ROBOT_HOTSPOT_HOST,
      port: ROBOT_HOTSPOT_PORT,
      channel: 'hotspot',
      name: hotspotRule.label,
      hotspotSsid: hotspotRule.ssid,
    });
  }

  const reachable = (input.discoveredRobots ?? []).filter(
    robot => robot.brainstemReachable !== false,
  );
  if (reachable.length === 0) return null;

  const cleanPrevId = input.previousRobotId?.trim() || null;
  const byId = cleanPrevId
    ? reachable.find(robot => robot.robotId && robot.robotId.trim() === cleanPrevId)
    : undefined;

  const chosen = byId ?? (reachable.length === 1 ? reachable[0] : undefined);
  if (!chosen) return null;

  const channel: 'wifi' | 'hotspot' = chosen.host === ROBOT_HOTSPOT_HOST ? 'hotspot' : 'wifi';
  return Object.freeze({
    host: chosen.host,
    port: chosen.port,
    channel,
    ...(chosen.robotId ? { id: chosen.robotId } : {}),
    ...(chosen.displayName ? { name: chosen.displayName } : {}),
    ...(chosen.model ? { model: chosen.model } : {}),
    ...(chosen.hotspotSsid ? { hotspotSsid: chosen.hotspotSsid } : {}),
    ...(chosen.firmwareVersion ? { firmwareVersion: chosen.firmwareVersion } : {}),
  });
}
