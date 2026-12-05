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

function isSharedLegacyHotspotSsid(ssid: string): boolean {
  return ssid.trim().toLowerCase() === 'dosorobotics';
}

/**
 * Resolves an unambiguous replacement endpoint when the phone switches networks
 * (e.g. office Wi-Fi -> robot hotspot, or hotspot -> office Wi-Fi after DHCP shift).
 * Never guesses when multiple unidentified robots exist on the same network.
 */
export function pickAutoReacquireTarget(input: PickAutoReacquireInput): AutoReacquireTarget | null {
  const cleanPrevId = input.previousRobotId?.trim() || null;
  const cleanPrevHotspot = input.previousHotspotSsid?.trim() || null;
  const discoveryAttempted = input.discoveredRobots !== undefined;
  const reachable = (input.discoveredRobots ?? []).filter(
    robot => robot.brainstemReachable !== false,
  );

  const hotspotRule = matchRobotHotspot(input.currentSsid);
  if (hotspotRule) {
    // Reject immediately if we know the previous robot's hotspot SSID and joined a different one.
    if (cleanPrevHotspot && hotspotRule.ssid.toLowerCase() !== cleanPrevHotspot.toLowerCase()) {
      return null;
    }
    const sharedLegacyHotspot = isSharedLegacyHotspotSsid(hotspotRule.ssid);
    const hotspotCandidate = reachable.find(robot => robot.host === ROBOT_HOTSPOT_HOST);
    if (cleanPrevId) {
      // Never auto-switch onto a hotspot gateway belonging to a different robot.
      if (hotspotCandidate) {
        if (!hotspotCandidate.robotId || hotspotCandidate.robotId.trim() !== cleanPrevId) {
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
      // Shared legacy `DOSOrobotics` SSID is ambiguous across multiple robots and MUST be
      // verified via LAN/hotspot discovery before auto-switching. Even for a unique
      // `DOSO-XXXXXX` SSID, require discovery to be attempted first if caller hasn't probed yet.
      if (sharedLegacyHotspot || !discoveryAttempted || !cleanPrevHotspot) {
        return null;
      }
    } else if (hotspotCandidate?.robotId && reachable.length === 1) {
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
    } else if (sharedLegacyHotspot && !discoveryAttempted) {
      // Always probe shared legacy hotspot gateways so identity metadata can be verified first.
      return null;
    }
    return Object.freeze({
      host: ROBOT_HOTSPOT_HOST,
      port: ROBOT_HOTSPOT_PORT,
      channel: 'hotspot',
      ...(cleanPrevId && !sharedLegacyHotspot ? { id: cleanPrevId } : {}),
      name: hotspotRule.label,
      hotspotSsid: hotspotRule.ssid,
    });
  }

  if (reachable.length === 0) return null;

  if (cleanPrevId) {
    // When previous robot identity is known, require an exact ID match.
    // Never fall back to a sole reachable robot with a different or missing robotId.
    const byId = reachable.find(robot => robot.robotId && robot.robotId.trim() === cleanPrevId);
    if (!byId) return null;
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

  // Previous robot identity unknown: only accept an unambiguous match.
  if (cleanPrevHotspot) {
    const byHotspot = reachable.find(
      robot => robot.hotspotSsid && robot.hotspotSsid.trim().toLowerCase() === cleanPrevHotspot.toLowerCase(),
    );
    if (!byHotspot) return null;
    const channel: 'wifi' | 'hotspot' = byHotspot.host === ROBOT_HOTSPOT_HOST ? 'hotspot' : 'wifi';
    return Object.freeze({
      host: byHotspot.host,
      port: byHotspot.port,
      channel,
      ...(byHotspot.robotId ? { id: byHotspot.robotId } : {}),
      ...(byHotspot.displayName ? { name: byHotspot.displayName } : {}),
      ...(byHotspot.model ? { model: byHotspot.model } : {}),
      ...(byHotspot.hotspotSsid ? { hotspotSsid: byHotspot.hotspotSsid } : {}),
      ...(byHotspot.firmwareVersion ? { firmwareVersion: byHotspot.firmwareVersion } : {}),
    });
  }

  const chosen = reachable.length === 1 ? reachable[0] : undefined;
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
