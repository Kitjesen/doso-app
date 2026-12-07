import {
  matchRobotHotspot,
  normalizeSsid,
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
  previousHotspotSsid?: string | null;
}>;

export type SsidPollState = Readonly<{
  initialized: boolean;
  lastStableSsid: string | null;
  lastHotspotSwitchHost: string | null;
  lastHotspotSwitchAt: number;
}>;

export type SsidPollDecision = Readonly<{
  action: 'none' | 'reacquire';
  reason:
    | 'none'
    | 'initial-hotspot-mismatch'
    | 'initial-indoor-mismatch'
    | 'hotspot-mismatch'
    | 'indoor-mismatch'
    | 'ssid-changed';
  nextState: SsidPollState;
}>;

export const INITIAL_SSID_POLL_STATE: SsidPollState = Object.freeze({
  initialized: false,
  lastStableSsid: null,
  lastHotspotSwitchHost: null,
  lastHotspotSwitchAt: 0,
});

const HOTSPOT_MISMATCH_COOLDOWN_MS = 15_000;

/**
 * Decides whether an Android SSID poll should trigger endpoint reacquire/reconnect.
 * - Immediately switches on initial poll if the phone is already on a robot hotspot while
 *   still pointing at a stale indoor IP (indoor -> outdoor cold start).
 * - Ignores transient `null` SSID flaps so outdoor Wi-Fi hiccups never cause reconnect storms.
 * - Triggers reacquire on genuine switches between distinct non-null SSIDs.
 */
export function evaluateSsidPollTransition(
  state: SsidPollState,
  input: Readonly<{
    ssid: string | null;
    currentHost: string;
    now: number;
  }>,
): SsidPollDecision {
  const cleanSsid = input.ssid?.trim() || null;
  const hotspotMatch = matchRobotHotspot(cleanSsid);
  const hotspotMismatch = Boolean(hotspotMatch && input.currentHost !== ROBOT_HOTSPOT_HOST);
  const indoorMismatch = Boolean(cleanSsid && !hotspotMatch && input.currentHost === ROBOT_HOTSPOT_HOST);

  if (!state.initialized) {
    if (hotspotMismatch || indoorMismatch) {
      return Object.freeze({
        action: 'reacquire',
        reason: hotspotMismatch ? 'initial-hotspot-mismatch' : 'initial-indoor-mismatch',
        nextState: Object.freeze({
          initialized: true,
          lastStableSsid: cleanSsid,
          lastHotspotSwitchHost: input.currentHost,
          lastHotspotSwitchAt: input.now,
        }),
      });
    }
    return Object.freeze({
      action: 'none',
      reason: 'none',
      nextState: Object.freeze({
        initialized: true,
        lastStableSsid: cleanSsid,
        lastHotspotSwitchHost: state.lastHotspotSwitchHost,
        lastHotspotSwitchAt: state.lastHotspotSwitchAt,
      }),
    });
  }

  if (!cleanSsid) {
    return Object.freeze({
      action: 'none',
      reason: 'none',
      nextState: state,
    });
  }

  if (state.lastStableSsid !== null && cleanSsid !== state.lastStableSsid) {
    return Object.freeze({
      action: 'reacquire',
      reason: 'ssid-changed',
      nextState: Object.freeze({
        initialized: true,
        lastStableSsid: cleanSsid,
        lastHotspotSwitchHost: hotspotMismatch || indoorMismatch ? input.currentHost : null,
        lastHotspotSwitchAt: hotspotMismatch || indoorMismatch ? input.now : 0,
      }),
    });
  }

  if (hotspotMismatch || indoorMismatch) {
    const cooledDown =
      state.lastHotspotSwitchHost !== input.currentHost
      || input.now - state.lastHotspotSwitchAt >= HOTSPOT_MISMATCH_COOLDOWN_MS;
    if (cooledDown) {
      return Object.freeze({
        action: 'reacquire',
        reason: hotspotMismatch ? 'hotspot-mismatch' : 'indoor-mismatch',
        nextState: Object.freeze({
          initialized: true,
          lastStableSsid: cleanSsid,
          lastHotspotSwitchHost: input.currentHost,
          lastHotspotSwitchAt: input.now,
        }),
      });
    }
  }

  return Object.freeze({
    action: 'none',
    reason: 'none',
    nextState: state.lastStableSsid === cleanSsid
      ? state
      : Object.freeze({
          ...state,
          lastStableSsid: cleanSsid,
        }),
  });
}

export type VerifyRememberedHotspotInput = Readonly<{
  currentSsid?: string | null;
  expectedDeviceId?: string | null;
  expectedHotspotSsid?: string | null;
  discoveredRobots?: readonly DiscoveredLanRobot[] | null;
}>;

export type VerifyRememberedHotspotResult = 'verified' | 'rejected' | 'needs-probe';

/**
 * Verifies whether the current Wi-Fi / hotspot gateway matches a remembered robot at 192.168.50.1.
 * Provisioning allows operators to assign the same SSID (e.g. `DOSO-01` or legacy `DOSOrobotics`)
 * to multiple robots, so SSID alone is never proof of unique device identity: auto-connect always
 * requires a remembered `deviceId` confirmed against the probed gateway's `robotId`.
 */
export function verifyRememberedHotspotTarget(
  input: VerifyRememberedHotspotInput,
): VerifyRememberedHotspotResult {
  const cleanSsid = normalizeSsid(input.currentSsid);
  const expectedId = input.expectedDeviceId?.trim() || null;
  const expectedSsid = normalizeSsid(input.expectedHotspotSsid);
  if (!expectedId) {
    return 'rejected';
  }
  if (cleanSsid) {
    const matchedRule = matchRobotHotspot(cleanSsid);
    if (!matchedRule) return 'rejected';
    // Wi-Fi SSIDs are case-sensitive: reject immediately when connected to a different hotspot name.
    if (expectedSsid && matchedRule.ssid !== expectedSsid) {
      return 'rejected';
    }
  }
  const probed = input.discoveredRobots !== undefined;
  if (!probed) {
    return 'needs-probe';
  }
  const hotspotRobot = (input.discoveredRobots ?? []).find(
    robot => robot.host === ROBOT_HOTSPOT_HOST && robot.brainstemReachable !== false,
  ) ?? null;
  const discoveredId = hotspotRobot?.robotId?.trim() || null;
  return discoveredId !== null && discoveredId === expectedId ? 'verified' : 'rejected';
}

/**
 * Resolves an unambiguous replacement endpoint when the phone switches networks
 * (e.g. office Wi-Fi -> robot hotspot, or hotspot -> office Wi-Fi after DHCP shift).
 * Requires a remembered unique `previousRobotId` matched against observed `robotId`;
 * hotspot SSIDs can be duplicated across robots and never authorize automatic migration alone.
 */
export function pickAutoReacquireTarget(input: PickAutoReacquireInput): AutoReacquireTarget | null {
  const cleanPrevId = input.previousRobotId?.trim() || null;
  const cleanPrevHotspot = normalizeSsid(input.previousHotspotSsid);
  if (!cleanPrevId) {
    return null;
  }
  const reachable = (input.discoveredRobots ?? []).filter(
    robot => robot.brainstemReachable !== false,
  );

  const hotspotRule = matchRobotHotspot(input.currentSsid);
  if (hotspotRule) {
    // Reject immediately if we know the previous robot's hotspot SSID and joined a different one (case-sensitive).
    if (cleanPrevHotspot && hotspotRule.ssid !== cleanPrevHotspot) {
      return null;
    }
    const hotspotCandidate = reachable.find(robot => robot.host === ROBOT_HOTSPOT_HOST);
    // Never auto-switch onto a hotspot gateway without observing the remembered robotId.
    if (!hotspotCandidate || !hotspotCandidate.robotId || hotspotCandidate.robotId.trim() !== cleanPrevId) {
      return null;
    }
    return Object.freeze({
      host: hotspotCandidate.host,
      port: hotspotCandidate.port,
      channel: 'hotspot',
      id: hotspotCandidate.robotId,
      name: hotspotCandidate.displayName || hotspotRule.label,
      ...(hotspotCandidate.model ? { model: hotspotCandidate.model } : {}),
      hotspotSsid: hotspotCandidate.hotspotSsid || hotspotRule.ssid,
      ...(hotspotCandidate.firmwareVersion ? { firmwareVersion: hotspotCandidate.firmwareVersion } : {}),
    });
  }

  if (reachable.length === 0) return null;

  // Require a unique exact ID match on LAN; never fall back to SSID or sole reachable robot.
  const matchedById = reachable.filter(robot => robot.robotId && robot.robotId.trim() === cleanPrevId);
  if (matchedById.length !== 1) return null;
  const byId = matchedById[0];
  const channel: 'wifi' | 'hotspot' = byId.host === ROBOT_HOTSPOT_HOST ? 'hotspot' : 'wifi';
  return Object.freeze({
    host: byId.host,
    port: byId.port,
    channel,
    ...(byId.robotId ? { id: byId.robotId } : {}),
    ...(byId.displayName ? { name: byId.displayName } : {}),
    ...(byId.model ? { model: byId.model } : {}),
    ...(byId.hotspotSsid ? { hotspotSsid: byId.hotspotSsid } : {}),
    ...(byId.firmwareVersion ? { firmwareVersion: byId.firmwareVersion } : {}),
  });
}
