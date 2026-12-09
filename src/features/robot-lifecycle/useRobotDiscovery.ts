import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  DEFAULT_ROBOT_HOTSPOT_PASSPHRASE,
  isValidWpa2Passphrase,
  LEGACY_ROBOT_HOTSPOT_SSID,
  matchRobotHotspot,
  normalizeSsid,
  parseRobotQrPayload,
  ROBOT_HOTSPOT_HOST,
  ROBOT_HOTSPOT_PORT,
  type ParsedRobotHotspotQr,
  type RobotHotspotRule,
} from './robotHotspotRules';
import {
  hotspotPasswordStore as defaultHotspotPasswordStore,
  normalizeManualAddress,
  recentRobotsStore,
  type HotspotPasswordStore,
  type RecentRobotRecord,
  type RecentRobotsStore,
  type RobotDiscoveryChannel,
  type SaveRecentRobotInput,
} from './recentRobotsStore';
import { wifiDiscoveryAdapter } from './wifiDiscoveryAdapter';
import {
  ROBOT_DISCOVERY_COPY,
  robotDiscoveryStatusText,
  wifiDiscoveryHint,
  wifiSettingsAction,
} from './wifiDiscoveryCopy';
import {
  DEFAULT_LAN_DISCOVERY_TIMEOUT_MS,
  interpretAndroidScan,
  mergeLanRobot,
  sanitizeSeedHosts,
  shouldInterruptWifiDiscoveryForAppState,
  wifiErrorFromUnknown,
  type DiscoveredLanRobot,
  type LanRobotFoundSubscription,
  type WifiDiscoveryAdapter,
  type WifiDiscoveryErrorCode,
  type WifiJoinResult,
  type WifiPlatformKind,
} from './wifiDiscoverySession';

export const DEFAULT_HOTSPOT_SETTLE_MS = 250;

export type RobotDiscoveryOnlineState = boolean | 'checking';

export type RobotDiscoveryCandidate = Readonly<{
  id: string;
  idVerified?: boolean;
  name: string;
  model?: string;
  host: string;
  port: number;
  channel: RobotDiscoveryChannel;
  hotspotSsid?: string;
  online: RobotDiscoveryOnlineState;
  isRecent: boolean;
  lastConnectedAt?: number;
  firmwareVersion?: string;
  brainstemReachable?: boolean;
  otaReachable?: boolean;
  hotspotJoined?: boolean;
  hotspotSecured?: boolean;
}>;

export type MergeDiscoveryCandidatesInput = Readonly<{
  recentRobots: readonly RecentRobotRecord[];
  lanRobots: readonly DiscoveredLanRobot[];
  hotspotMatches: readonly RobotHotspotRule[];
  securedHotspotSsids?: readonly string[];
  currentSsid?: string | null;
  joinedHotspotSsid?: string | null;
  lanScanning: boolean;
  hotspotScanning?: boolean;
  connectedHost?: string | null;
  connectedPort?: number | null;
}>;

export type ConnectRobotMeta = Readonly<{
  id?: string;
  idVerified?: boolean;
  name?: string;
  model?: string;
  channel: RobotDiscoveryChannel;
  hotspotSsid?: string;
  firmwareVersion?: string;
  brainstemReachable?: boolean;
  otaReachable?: boolean;
}>;

export type RobotDiscoveryPhase =
  | 'idle'
  | 'scanning'
  | 'switching-hotspot'
  | 'connecting'
  | 'ready'
  | 'error';

export type UseRobotDiscoveryOptions = Readonly<{
  adapter?: WifiDiscoveryAdapter;
  autoScan?: boolean;
  connectedHost?: string | null;
  connectedPort?: number | null;
  onConnectHost: (host: string, port: number, meta: ConnectRobotMeta) => void | boolean | Promise<void | boolean>;
  recentStore?: Pick<RecentRobotsStore, 'load' | 'save' | 'remove' | 'clear'> & Partial<Pick<RecentRobotsStore, 'getCached' | 'subscribe'>>;
  passwordStore?: HotspotPasswordStore;
  hotspotSettleMs?: number;
  lanTimeoutMs?: number;
  disabled?: boolean;
}>;

export type ParsedManualRobotInput =
  | Readonly<{ kind: 'hotspot'; qr: ParsedRobotHotspotQr }>
  | Readonly<{ kind: 'endpoint'; host: string; port: number; channel: RobotDiscoveryChannel }>;

/**
 * Unified parser for the manual connection field and QR handoff:
 * accepts factory `WIFI:` payloads, `doso://connect` links, private HTTP URLs, and raw `host[:port]`.
 */
export function parseManualRobotInput(rawAddress: string | null | undefined): ParsedManualRobotInput | null {
  if (typeof rawAddress !== 'string') return null;
  const qr = parseRobotQrPayload(rawAddress);
  if (qr?.kind === 'hotspot') {
    return Object.freeze({ kind: 'hotspot', qr: qr.qr });
  }
  const normalized = qr?.kind === 'endpoint'
    ? {
        host: qr.host,
        port: qr.port,
        channel: (qr.host === ROBOT_HOTSPOT_HOST ? 'hotspot' : 'wifi') as RobotDiscoveryChannel,
      }
    : normalizeManualAddress(rawAddress);
  if (!normalized) return null;
  return Object.freeze({
    kind: 'endpoint',
    host: normalized.host,
    port: normalized.port,
    channel: normalized.channel,
  });
}

export type UseRobotDiscoveryResult = Readonly<{
  candidates: readonly RobotDiscoveryCandidate[];
  recentRobots: readonly RecentRobotRecord[];
  phase: RobotDiscoveryPhase;
  scanning: boolean;
  lanScanning: boolean;
  hotspotScanning: boolean;
  connectingCandidateId: string | null;
  switchingHotspot: boolean;
  holdingHotspot: boolean;
  joinedHotspotSsid: string | null;
  passwordPromptSsid: string | null;
  needsLocationPermission: boolean;
  canOpenSettings: boolean;
  canOpenWifiSettings: boolean;
  canScanQr: boolean;
  scanningQr: boolean;
  error: WifiDiscoveryErrorCode | null;
  statusText: string | null;
  platformHint: string | null;
  platform: WifiPlatformKind;
  canJoinKnownHotspot: boolean;
  canDiscoverLan: boolean;
  startScan: (opts?: { requestPermission?: boolean }) => Promise<void>;
  stopScan: () => void;
  requestHotspotScan: () => Promise<void>;
  connectCandidate: (candidate: RobotDiscoveryCandidate, opts?: { passphrase?: string }) => Promise<boolean>;
  connectHotspotWithPassword: (candidate: RobotDiscoveryCandidate, passphrase: string) => Promise<void>;
  dismissPasswordPrompt: () => void;
  openWifiSettings: () => Promise<boolean>;
  scanQrAndConnect: () => Promise<{ ok: boolean; message?: string; openSettings?: boolean }>;
  connectManualAddress: (rawAddress: string) => Promise<boolean>;
  connectDefaultHotspot: (ssid?: string) => Promise<void>;
  releaseHotspot: () => Promise<void>;
  removeRecent: (idOrHost: string) => Promise<void>;
  recordRecent: (input: SaveRecentRobotInput) => Promise<void>;
}>;

function compareAscii(a: string, b: string): number {
  const aLower = a.toLowerCase();
  const bLower = b.toLowerCase();
  if (aLower !== bLower) return aLower < bLower ? -1 : 1;
  if (a !== b) return a < b ? -1 : 1;
  return 0;
}

function isUuidLike(text: string | null | undefined): boolean {
  if (typeof text !== 'string') return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text.trim());
}

function isGenericName(name: string | null | undefined, host: string): boolean {
  if (!name) return true;
  const trimmed = name.trim();
  return !trimmed || trimmed === host || trimmed === '机器狗' || trimmed === '机器狗热点';
}

function pickWifiCandidateName(lan: DiscoveredLanRobot, recent: RecentRobotRecord | null): string {
  if (lan.displayName && lan.displayName !== lan.host && !isUuidLike(lan.displayName)) return lan.displayName;
  if (lan.robotId && !isUuidLike(lan.robotId)) return lan.robotId;
  if (recent && !isGenericName(recent.name, recent.host) && !isUuidLike(recent.name)) return recent.name;
  if (lan.model) return lan.model;
  const hotspot = lan.hotspotSsid ?? lan.apSsid;
  if (hotspot) {
    return matchRobotHotspot(hotspot)?.label ?? hotspot;
  }
  if (lan.robotId) return lan.robotId;
  return '机器狗';
}

function pickHotspotCandidateName(
  rule: RobotHotspotRule,
  apLan: DiscoveredLanRobot | null,
  recent: RecentRobotRecord | null,
): string {
  if (apLan && apLan.displayName && apLan.displayName !== apLan.host && !isUuidLike(apLan.displayName)) return apLan.displayName;
  if (apLan?.robotId && !isUuidLike(apLan.robotId)) return apLan.robotId;
  if (recent && !isGenericName(recent.name, recent.host) && !isUuidLike(recent.name)) return recent.name;
  if (apLan?.model) return apLan.model;
  return rule.label;
}

export function collectSeedHosts(
  recentRobots: readonly RecentRobotRecord[],
  connectedHost?: string | null,
  joinedHotspotSsid?: string | null,
): readonly string[] {
  const raw: string[] = [];
  if (connectedHost) raw.push(connectedHost);
  if (joinedHotspotSsid) raw.push(ROBOT_HOTSPOT_HOST);
  for (const recent of recentRobots) {
    raw.push(recent.host);
  }
  return sanitizeSeedHosts(raw);
}

/**
 * Deterministic sort:
 * 0. Currently connected device (when connectedHost is supplied)
 * 1. Online same-Wi-Fi robots (recent first by lastConnectedAt desc, then name)
 * 2. Nearby / online robot hotspots (joined first, then recent, then name/ssid)
 * 3. Checking recent robots (lastConnectedAt desc, wifi before hotspot)
 * 4. Offline recent robots (lastConnectedAt desc)
 */
export function sortDiscoveryCandidates(
  candidates: readonly RobotDiscoveryCandidate[],
  connectedHost?: string | null,
  connectedPort?: number | null,
): readonly RobotDiscoveryCandidate[] {
  const targetHost = typeof connectedHost === 'string' ? connectedHost.trim().toLowerCase() : '';
  const targetPort = typeof connectedPort === 'number' && Number.isFinite(connectedPort) ? connectedPort : null;

  const isConnectedMatch = (item: RobotDiscoveryCandidate): boolean => {
    if (!targetHost || item.host.toLowerCase() !== targetHost) return false;
    if (targetPort !== null && item.port !== targetPort) return false;
    if (item.channel === 'hotspot' && targetHost === ROBOT_HOTSPOT_HOST) {
      return item.hotspotJoined === true || item.online === true;
    }
    return true;
  };

  const tier = (item: RobotDiscoveryCandidate): number => {
    if (isConnectedMatch(item)) return 0;
    if (item.channel === 'wifi' && item.online === true) return 1;
    if (item.channel === 'hotspot' && item.online === true) return 2;
    if (item.online === 'checking') return 3;
    return 4;
  };

  return [...candidates].sort((a, b) => {
    const tierDiff = tier(a) - tier(b);
    if (tierDiff !== 0) return tierDiff;

    if (a.channel === 'hotspot' && b.channel === 'hotspot') {
      const joinedDiff = (a.hotspotJoined ? 0 : 1) - (b.hotspotJoined ? 0 : 1);
      if (joinedDiff !== 0) return joinedDiff;
    }

    const recentDiff = (a.isRecent ? 0 : 1) - (b.isRecent ? 0 : 1);
    if (recentDiff !== 0) return recentDiff;

    const aTime = a.lastConnectedAt ?? 0;
    const bTime = b.lastConnectedAt ?? 0;
    if (aTime !== bTime) return bTime - aTime;

    if (a.channel !== b.channel) return a.channel === 'wifi' ? -1 : 1;

    const nameDiff = compareAscii(a.name, b.name);
    if (nameDiff !== 0) return nameDiff;

    const hostDiff = compareAscii(a.host, b.host);
    if (hostDiff !== 0) return hostDiff;

    if (a.port !== b.port) return a.port - b.port;
    return compareAscii(a.hotspotSsid ?? '', b.hotspotSsid ?? '');
  });
}

/**
 * Pure merge of recent history, streamed/discovered LAN robots, and nearby robot hotspots.
 * Deduplicates AP 192.168.50.1 records onto their hotspot, keeps nearby hotspots visible as an
 * explicit direct-connect option even when the same robot is also reachable over shared Wi-Fi,
 * and preserves checking/offline recents.
 */
export function mergeDiscoveryCandidates(
  input: MergeDiscoveryCandidatesInput,
): readonly RobotDiscoveryCandidate[] {
  const {
    recentRobots,
    lanRobots,
    hotspotMatches,
    securedHotspotSsids = [],
    currentSsid,
    joinedHotspotSsid,
    lanScanning,
    hotspotScanning = false,
    connectedHost,
    connectedPort,
  } = input;

  const securedSsidSet = new Set<string>();
  for (const raw of securedHotspotSsids) {
    const clean = normalizeSsid(raw);
    if (clean) securedSsidSet.add(clean);
  }

  const joinedRule = matchRobotHotspot(joinedHotspotSsid);
  const currentRule = matchRobotHotspot(currentSsid);
  const activeHotspotSsid = joinedRule?.ssid ?? currentRule?.ssid ?? null;

  const liveHotspotRules = new Map<string, RobotHotspotRule>();
  for (const rule of hotspotMatches) {
    liveHotspotRules.set(rule.ssid, rule);
  }
  if (joinedRule) liveHotspotRules.set(joinedRule.ssid, joinedRule);
  if (currentRule) liveHotspotRules.set(currentRule.ssid, currentRule);

  // Deduplicate incoming LAN robots by host:port and separate AP gateway records.
  const wifiByEndpoint = new Map<string, DiscoveredLanRobot>();
  const apLanList: DiscoveredLanRobot[] = [];
  for (const robot of lanRobots) {
    if (robot.host === ROBOT_HOTSPOT_HOST) {
      apLanList.push(robot);
      continue;
    }
    const key = `${robot.host}:${robot.port}`;
    const existing = wifiByEndpoint.get(key);
    wifiByEndpoint.set(key, existing ? mergeLanRobot(existing, robot) : robot);
  }

  // Merge AP 192.168.50.1 LAN metadata onto matching hotspot SSIDs.
  const apMetadataBySsid = new Map<string, DiscoveredLanRobot>();
  let orphanApLan: DiscoveredLanRobot | null = null;
  const recentHotspots = recentRobots.filter(item => item.channel === 'hotspot' && Boolean(item.hotspotSsid));

  for (const apLan of apLanList) {
    const robotHotspot = matchRobotHotspot(apLan.hotspotSsid ?? apLan.apSsid);
    let targetSsid: string | null = robotHotspot?.ssid ?? null;
    if (!targetSsid && activeHotspotSsid) {
      targetSsid = activeHotspotSsid;
    }
    if (!targetSsid && liveHotspotRules.size === 1) {
      targetSsid = liveHotspotRules.keys().next().value ?? null;
    }
    if (!targetSsid && apLan.robotId) {
      const matchedRecent = recentHotspots.find(item => item.id === apLan.robotId);
      targetSsid = matchedRecent?.hotspotSsid ?? null;
    }
    if (!targetSsid && recentHotspots.length === 1) {
      targetSsid = recentHotspots[0].hotspotSsid ?? null;
    }

    if (targetSsid) {
      const rule = liveHotspotRules.get(targetSsid) ?? matchRobotHotspot(targetSsid);
      if (rule) {
        liveHotspotRules.set(rule.ssid, rule);
        const existing = apMetadataBySsid.get(rule.ssid);
        apMetadataBySsid.set(rule.ssid, existing ? mergeLanRobot(existing, apLan) : apLan);
        continue;
      }
    }
    orphanApLan = orphanApLan ? mergeLanRobot(orphanApLan, apLan) : apLan;
  }

  const consumedRecentIds = new Set<string>();
  const candidates: RobotDiscoveryCandidate[] = [];

  // 1. Online same-Wi-Fi robots.
  for (const lan of wifiByEndpoint.values()) {
    const lanHotspot = lan.hotspotSsid ?? lan.apSsid;
    const matchedRecent =
      recentRobots.find(r => !consumedRecentIds.has(r.id) && r.channel === 'wifi' && r.host === lan.host && r.port === lan.port)
      ?? (lan.robotId ? recentRobots.find(r => !consumedRecentIds.has(r.id) && r.id === lan.robotId) : undefined)
      ?? (lanHotspot ? recentRobots.find(r => !consumedRecentIds.has(r.id) && r.hotspotSsid === lanHotspot) : undefined)
      ?? null;

    if (matchedRecent) consumedRecentIds.add(matchedRecent.id);

    // Keep the robot's direct AP hotspot visible alongside its shared-Wi-Fi entry so operators
    // can switch straight to direct hotspot when office/CPE Wi-Fi is unstable.

    const model = lan.model ?? matchedRecent?.model;
    const hotspotSsid = lanHotspot ?? matchedRecent?.hotspotSsid;
    const firmwareVersion = lan.firmwareVersion ?? matchedRecent?.firmwareVersion;
    const id = lan.robotId ?? matchedRecent?.id ?? `${lan.host}:${lan.port}`;

    candidates.push(Object.freeze({
      id,
      idVerified: Boolean(lan.robotId),
      name: pickWifiCandidateName(lan, matchedRecent),
      ...(model ? { model } : {}),
      host: lan.host,
      port: lan.port,
      channel: 'wifi',
      ...(hotspotSsid ? { hotspotSsid } : {}),
      online: true,
      isRecent: Boolean(matchedRecent),
      ...(matchedRecent ? { lastConnectedAt: matchedRecent.lastConnectedAt } : {}),
      ...(firmwareVersion ? { firmwareVersion } : {}),
      ...(lan.brainstemReachable !== null ? { brainstemReachable: lan.brainstemReachable } : {}),
      ...(lan.otaReachable !== null ? { otaReachable: lan.otaReachable } : {}),
    }));
  }

  // 2. Nearby / active robot hotspots.
  for (const [ssid, rule] of liveHotspotRules.entries()) {
    const apLan = apMetadataBySsid.get(ssid) ?? null;
    const matchedRecent =
      recentRobots.find(r => !consumedRecentIds.has(r.id) && r.hotspotSsid === ssid)
      ?? (apLan?.robotId ? recentRobots.find(r => !consumedRecentIds.has(r.id) && r.id === apLan.robotId) : undefined)
      ?? (liveHotspotRules.size === 1
        ? recentRobots.find(r => !consumedRecentIds.has(r.id) && r.channel === 'hotspot' && !r.hotspotSsid)
        : undefined)
      ?? null;

    if (matchedRecent) consumedRecentIds.add(matchedRecent.id);

    const model = apLan?.model ?? matchedRecent?.model;
    const firmwareVersion = apLan?.firmwareVersion ?? matchedRecent?.firmwareVersion;
    const id = apLan?.robotId ?? matchedRecent?.id ?? `hotspot:${ssid}`;
    const isJoined = activeHotspotSsid === ssid;

    candidates.push(Object.freeze({
      id,
      idVerified: Boolean(apLan?.robotId),
      name: pickHotspotCandidateName(rule, apLan, matchedRecent),
      ...(model ? { model } : {}),
      host: rule.host,
      port: rule.port,
      channel: 'hotspot',
      hotspotSsid: ssid,
      online: true,
      isRecent: Boolean(matchedRecent),
      ...(matchedRecent ? { lastConnectedAt: matchedRecent.lastConnectedAt } : {}),
      ...(firmwareVersion ? { firmwareVersion } : {}),
      ...(apLan && apLan.brainstemReachable !== null ? { brainstemReachable: apLan.brainstemReachable } : {}),
      ...(apLan && apLan.otaReachable !== null ? { otaReachable: apLan.otaReachable } : {}),
      hotspotJoined: isJoined,
      ...(securedSsidSet.has(ssid) ? { hotspotSecured: true } : {}),
    }));
  }

  // 2b. Active AP 192.168.50.1 discovered without SSID visibility (e.g. iOS joined via system Settings).
  if (orphanApLan) {
    const matchedRecent =
      (orphanApLan.robotId ? recentRobots.find(r => !consumedRecentIds.has(r.id) && r.id === orphanApLan!.robotId) : undefined)
      ?? recentRobots.find(r => !consumedRecentIds.has(r.id) && r.host === ROBOT_HOTSPOT_HOST)
      ?? null;
    if (matchedRecent) consumedRecentIds.add(matchedRecent.id);

    const fallbackRule: RobotHotspotRule = Object.freeze({
      ssid: matchedRecent?.hotspotSsid ?? LEGACY_ROBOT_HOTSPOT_SSID,
      host: ROBOT_HOTSPOT_HOST,
      port: ROBOT_HOTSPOT_PORT,
      label: '机器狗热点',
    });
    const model = orphanApLan.model ?? matchedRecent?.model;
    const firmwareVersion = orphanApLan.firmwareVersion ?? matchedRecent?.firmwareVersion;
    const hotspotSsid = matchedRecent?.hotspotSsid;

    candidates.push(Object.freeze({
      id: orphanApLan.robotId ?? matchedRecent?.id ?? `${orphanApLan.host}:${orphanApLan.port}`,
      idVerified: Boolean(orphanApLan.robotId),
      name: pickHotspotCandidateName(fallbackRule, orphanApLan, matchedRecent),
      ...(model ? { model } : {}),
      host: orphanApLan.host,
      port: orphanApLan.port,
      channel: 'hotspot',
      ...(hotspotSsid ? { hotspotSsid } : {}),
      online: true,
      isRecent: Boolean(matchedRecent),
      ...(matchedRecent ? { lastConnectedAt: matchedRecent.lastConnectedAt } : {}),
      ...(firmwareVersion ? { firmwareVersion } : {}),
      ...(orphanApLan.brainstemReachable !== null ? { brainstemReachable: orphanApLan.brainstemReachable } : {}),
      ...(orphanApLan.otaReachable !== null ? { otaReachable: orphanApLan.otaReachable } : {}),
      hotspotJoined: true,
    }));
  }

  // 3. Remaining recent robots (probing at 0ms or offline after scan finishes).
  for (const recent of recentRobots) {
    if (consumedRecentIds.has(recent.id)) continue;
    const checking = recent.channel === 'wifi'
      ? lanScanning
      : (lanScanning || hotspotScanning);
    const isJoined = recent.channel === 'hotspot'
      && Boolean(recent.hotspotSsid)
      && activeHotspotSsid === recent.hotspotSsid;

    candidates.push(Object.freeze({
      id: recent.id,
      idVerified: false,
      name: recent.name,
      ...(recent.model ? { model: recent.model } : {}),
      host: recent.host,
      port: recent.port,
      channel: recent.channel,
      ...(recent.hotspotSsid ? { hotspotSsid: recent.hotspotSsid } : {}),
      online: checking ? 'checking' : false,
      isRecent: true,
      lastConnectedAt: recent.lastConnectedAt,
      ...(recent.firmwareVersion ? { firmwareVersion: recent.firmwareVersion } : {}),
      ...(isJoined ? { hotspotJoined: true } : {}),
    }));
  }

  return sortDiscoveryCandidates(candidates, connectedHost, connectedPort);
}

function upsertLanRobotList(
  current: readonly DiscoveredLanRobot[],
  incoming: readonly DiscoveredLanRobot[],
): readonly DiscoveredLanRobot[] {
  if (incoming.length === 0) return current;
  const byKey = new Map<string, DiscoveredLanRobot>();
  for (const item of current) {
    byKey.set(`${item.host}:${item.port}`, item);
  }
  for (const item of incoming) {
    const key = `${item.host}:${item.port}`;
    const existing = byKey.get(key);
    byKey.set(key, existing ? mergeLanRobot(existing, item) : item);
  }
  return [...byKey.values()];
}

function mergeHotspotRules(
  existing: readonly RobotHotspotRule[],
  incoming: readonly RobotHotspotRule[],
): readonly RobotHotspotRule[] {
  const bySsid = new Map<string, RobotHotspotRule>();
  for (const rule of existing) bySsid.set(rule.ssid, rule);
  for (const rule of incoming) bySsid.set(rule.ssid, rule);
  return [...bySsid.values()];
}

const VALID_ROBOT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function sanitizeRobotIdentityId(raw: string | null | undefined): string | undefined {
  const clean = raw?.trim() ?? '';
  return clean && VALID_ROBOT_ID_PATTERN.test(clean) ? clean : undefined;
}

function waitForForegroundActive(timeoutMs = 2000): Promise<void> {
  if (!AppState || AppState.currentState === 'active') return Promise.resolve();
  return new Promise(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sub?.remove?.();
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    const sub = typeof AppState.addEventListener === 'function'
      ? AppState.addEventListener('change', state => {
          if (state === 'active') finish();
        })
      : null;
    if (AppState.currentState === 'active') finish();
  });
}

export function useRobotDiscovery(options: UseRobotDiscoveryOptions): UseRobotDiscoveryResult {
  const {
    adapter = wifiDiscoveryAdapter,
    autoScan = true,
    connectedHost = null,
    connectedPort = null,
    onConnectHost,
    recentStore = recentRobotsStore,
    passwordStore = defaultHotspotPasswordStore,
    hotspotSettleMs = DEFAULT_HOTSPOT_SETTLE_MS,
    lanTimeoutMs = DEFAULT_LAN_DISCOVERY_TIMEOUT_MS,
    disabled = false,
  } = options;

  const canDiscoverLan = adapter.canDiscoverLan !== false && typeof adapter.discoverLanRobots === 'function';
  const canOpenWifiSettings = typeof adapter.openWifiSettings === 'function';
  const canScanQr = adapter.canScanQr !== false && typeof adapter.scanRobotQrCode === 'function';
  const initialScanning = autoScan && !disabled && adapter.platform !== 'unsupported'
    && (canDiscoverLan || adapter.platform === 'android-scan');

  const [scanningQr, setScanningQr] = useState(false);
  const scanningQrRef = useRef(false);

  const [recentRobots, setRecentRobots] = useState<readonly RecentRobotRecord[]>(
    () => recentStore.getCached?.() ?? [],
  );
  const [lanRobots, setLanRobots] = useState<readonly DiscoveredLanRobot[]>([]);
  const [hotspotMatches, setHotspotMatches] = useState<readonly RobotHotspotRule[]>([]);
  const [securedHotspotSsids, setSecuredHotspotSsids] = useState<readonly string[]>([]);
  const [currentSsid, setCurrentSsid] = useState<string | null>(null);
  const [holdingHotspot, setHoldingHotspot] = useState(false);
  const [joinedHotspotSsid, setJoinedHotspotSsid] = useState<string | null>(null);
  const [passwordPromptSsid, setPasswordPromptSsid] = useState<string | null>(null);
  const [lanScanning, setLanScanning] = useState(initialScanning && canDiscoverLan);
  const [hotspotScanning, setHotspotScanning] = useState(false);
  const [needsLocationPermission, setNeedsLocationPermission] = useState(false);
  const [connectingCandidateId, setConnectingCandidateId] = useState<string | null>(null);
  const [switchingHotspot, setSwitchingHotspot] = useState(false);
  const [error, setError] = useState<WifiDiscoveryErrorCode | null>(null);
  const [restored, setRestored] = useState(false);
  const [cancelled, setCancelled] = useState(false);

  const mountedRef = useRef(true);
  const scanSessionRef = useRef(0);
  const connectSessionRef = useRef(0);
  const lanSubscriptionRef = useRef<LanRobotFoundSubscription | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recentRobotsRef = useRef(recentRobots);
  const lanRobotsRef = useRef(lanRobots);
  const currentSsidRef = useRef(currentSsid);
  const holdingHotspotRef = useRef(holdingHotspot);
  const joinedHotspotSsidRef = useRef(joinedHotspotSsid);
  const securedHotspotSsidsRef = useRef<ReadonlySet<string>>(new Set());
  const lanScanningRef = useRef(lanScanning);
  const hotspotScanningRef = useRef(hotspotScanning);
  const switchingHotspotRef = useRef(switchingHotspot);
  const connectingRef = useRef(false);
  const wasBackgroundedRef = useRef(false);
  const connectedHostRef = useRef(connectedHost);
  const onConnectHostRef = useRef(onConnectHost);

  recentRobotsRef.current = recentRobots;
  lanRobotsRef.current = lanRobots;
  currentSsidRef.current = currentSsid;
  holdingHotspotRef.current = holdingHotspot;
  joinedHotspotSsidRef.current = joinedHotspotSsid;
  lanScanningRef.current = lanScanning;
  hotspotScanningRef.current = hotspotScanning;
  switchingHotspotRef.current = switchingHotspot;
  connectedHostRef.current = connectedHost;
  onConnectHostRef.current = onConnectHost;

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  const waitSettle = useCallback((ms: number): Promise<void> => {
    if (ms <= 0) return Promise.resolve();
    return new Promise(resolve => {
      clearSettleTimer();
      settleTimerRef.current = setTimeout(() => {
        settleTimerRef.current = null;
        resolve();
      }, ms);
    });
  }, [clearSettleTimer]);

  const detachLanListener = useCallback(() => {
    const sub = lanSubscriptionRef.current;
    lanSubscriptionRef.current = null;
    try {
      sub?.remove?.();
    } catch {
      /* ignore cleanup errors */
    }
  }, []);

  const stopScan = useCallback(() => {
    scanSessionRef.current += 1;
    detachLanListener();
    if (typeof adapter.stopLanDiscovery === 'function') {
      void adapter.stopLanDiscovery().catch(() => {});
    }
    if (mountedRef.current) {
      setLanScanning(false);
      setHotspotScanning(false);
    }
  }, [adapter, detachLanListener]);

  const syncJoinedHotspot = useCallback(async (): Promise<string | null> => {
    if (typeof adapter.joinedHotspotSsid !== 'function') return joinedHotspotSsidRef.current;
    try {
      const ssid = normalizeSsid(await adapter.joinedHotspotSsid());
      if (mountedRef.current) {
        setJoinedHotspotSsid(ssid);
        setHoldingHotspot(Boolean(ssid));
      }
      joinedHotspotSsidRef.current = ssid;
      holdingHotspotRef.current = Boolean(ssid);
      return ssid;
    } catch {
      return joinedHotspotSsidRef.current;
    }
  }, [adapter]);

  const runScanInternal = useCallback(async (opts?: {
    requestPermission?: boolean;
    initialRecent?: readonly RecentRobotRecord[];
    initialJoined?: string | null;
  }) => {
    if (disabled) return;
    if (adapter.platform === 'unsupported') {
      if (mountedRef.current) {
        setLanScanning(false);
        setHotspotScanning(false);
      }
      return;
    }

    const requestPermission = opts?.requestPermission === true;
    const sessionId = ++scanSessionRef.current;
    const isCurrent = () => mountedRef.current && scanSessionRef.current === sessionId;

    detachLanListener();
    if (typeof adapter.stopLanDiscovery === 'function') {
      void adapter.stopLanDiscovery().catch(() => {});
    }

    if (mountedRef.current) {
      setError(null);
      setRestored(false);
      setCancelled(false);
    }

    const activeRecent = opts?.initialRecent ?? recentRobotsRef.current;
    const activeJoined = opts?.initialJoined !== undefined ? opts.initialJoined : joinedHotspotSsidRef.current;
    const seedHosts = collectSeedHosts(activeRecent, connectedHostRef.current, activeJoined);

    let lanError: WifiDiscoveryErrorCode | null = null;
    let hotspotError: WifiDiscoveryErrorCode | null = null;
    let lanFoundAny = false;
    let hotspotFoundAny = false;

    // Lane A: Zero-permission LAN discovery with live streaming (keeps previous results visible until fresh scan settles).
    const lanTask = (async () => {
      if (!canDiscoverLan || typeof adapter.discoverLanRobots !== 'function') {
        if (isCurrent()) setLanScanning(false);
        return;
      }
      const sessionLanByKey = new Map<string, DiscoveredLanRobot>();
      const recordSessionLan = (robot: DiscoveredLanRobot) => {
        const key = `${robot.host}:${robot.port}`;
        const existing = sessionLanByKey.get(key);
        sessionLanByKey.set(key, existing ? mergeLanRobot(existing, robot) : robot);
      };
      if (isCurrent()) {
        setLanScanning(true);
      }
      if (typeof adapter.onLanRobotFound === 'function') {
        lanSubscriptionRef.current = adapter.onLanRobotFound(robot => {
          if (!isCurrent()) return;
          lanFoundAny = true;
          recordSessionLan(robot);
          setLanRobots(prev => upsertLanRobotList(prev, [robot]));
        });
      }
      try {
        const payload = await adapter.discoverLanRobots(lanTimeoutMs, seedHosts);
        if (!isCurrent()) return;
        for (const robot of payload.robots) {
          lanFoundAny = true;
          recordSessionLan(robot);
        }
        setLanRobots([...sessionLanByKey.values()]);
      } catch (err) {
        if (!isCurrent()) return;
        lanError = wifiErrorFromUnknown(err, 'discovery_failed').code;
      } finally {
        if (scanSessionRef.current === sessionId) {
          detachLanListener();
          if (mountedRef.current) setLanScanning(false);
        }
      }
    })();

    // Lane B: Independent hotspot scan (never blocks LAN, never forces location popup on auto-scan).
    const hotspotTask = (async () => {
      if (adapter.platform !== 'android-scan') {
        if (isCurrent()) setHotspotScanning(false);
        return;
      }

      if (!requestPermission && typeof adapter.hasHotspotScanPermission === 'function') {
        const granted = await adapter.hasHotspotScanPermission().catch(() => false);
        if (!isCurrent()) return;
        if (!granted) {
          setNeedsLocationPermission(true);
          setHotspotScanning(false);
          return;
        }
        setNeedsLocationPermission(false);
      }

      if (isCurrent()) setHotspotScanning(true);

      const recordSecured = (ssids: readonly string[] | undefined, replace: boolean) => {
        if (!ssids) return;
        const next = replace ? new Set<string>() : new Set<string>(securedHotspotSsidsRef.current);
        for (const raw of ssids) {
          const clean = normalizeSsid(raw);
          if (clean) next.add(clean);
        }
        securedHotspotSsidsRef.current = next;
        setSecuredHotspotSsids([...next]);
      };

      // Instant cached SSIDs + silent currentSsid read first.
      const emptyScan = { ssids: [] as readonly string[], securedSsids: undefined as readonly string[] | undefined, throttled: false };
      const [cachedPayload, ssidNow] = await Promise.all([
        typeof adapter.cachedSsids === 'function'
          ? adapter.cachedSsids().catch(() => emptyScan)
          : Promise.resolve(emptyScan),
        adapter.currentSsid().catch(() => null),
      ]);
      if (!isCurrent()) return;
      const normalizedCurrent = normalizeSsid(ssidNow);
      if (normalizedCurrent !== null) setCurrentSsid(normalizedCurrent);
      recordSecured(cachedPayload.securedSsids, false);
      if (cachedPayload.ssids.length > 0 || normalizedCurrent) {
        const cachedSighting = interpretAndroidScan(cachedPayload.ssids, normalizedCurrent);
        if (cachedSighting.matches.length > 0) {
          hotspotFoundAny = true;
          setHotspotMatches(prev => mergeHotspotRules(prev, cachedSighting.matches));
        }
      }

      try {
        const payload = await adapter.scan();
        if (!isCurrent()) return;
        const freshSsid = normalizeSsid(await adapter.currentSsid().catch(() => normalizedCurrent));
        if (!isCurrent()) return;
        setCurrentSsid(freshSsid);
        setNeedsLocationPermission(false);
        recordSecured(payload.securedSsids, Boolean(payload.securedSsids));
        const sighting = interpretAndroidScan(payload.ssids, freshSsid);
        if (sighting.matches.length > 0) hotspotFoundAny = true;
        setHotspotMatches(sighting.matches);
      } catch (err) {
        if (!isCurrent()) return;
        const code = wifiErrorFromUnknown(err, 'scan_failed').code;
        if (code === 'permission_denied' || code === 'permission_blocked') {
          setNeedsLocationPermission(true);
        }
        hotspotError = code;
      } finally {
        if (isCurrent()) setHotspotScanning(false);
      }
    })();

    await Promise.allSettled([lanTask, hotspotTask]);
    if (!isCurrent()) return;

    // Surface errors carefully: wifi_off is always actionable; hotspot permission errors on explicit tap surface;
    // otherwise never mask discovered LAN robots behind a hotspot error.
    if (lanError === 'wifi_off' || hotspotError === 'wifi_off') {
      setError('wifi_off');
    } else if (requestPermission && hotspotError) {
      setError(hotspotError);
    } else if (!lanFoundAny && !hotspotFoundAny) {
      if (lanError) {
        setError(lanError);
      } else if (hotspotError && hotspotError !== 'permission_denied') {
        setError(hotspotError);
      }
    }
  }, [adapter, canDiscoverLan, detachLanListener, disabled, lanTimeoutMs]);

  const startScan = useCallback(async (opts?: { requestPermission?: boolean }) => {
    await runScanInternal({ requestPermission: opts?.requestPermission === true });
  }, [runScanInternal]);

  const requestHotspotScan = useCallback(async () => {
    await runScanInternal({ requestPermission: true });
  }, [runScanInternal]);

  const releaseHotspot = useCallback(async () => {
    await adapter.releaseJoinedNetwork();
    holdingHotspotRef.current = false;
    joinedHotspotSsidRef.current = null;
    if (mountedRef.current) {
      setHoldingHotspot(false);
      setJoinedHotspotSsid(null);
      setRestored(true);
      setCancelled(false);
      setError(null);
    }
  }, [adapter]);

  const dismissPasswordPrompt = useCallback(() => {
    if (mountedRef.current) {
      setPasswordPromptSsid(null);
      setError(prev => (prev === 'invalid_passphrase' || prev === 'join_failed' ? null : prev));
    }
  }, []);

  const openWifiSettings = useCallback(async (): Promise<boolean> => {
    if (typeof adapter.openWifiSettings !== 'function') return false;
    try {
      return Boolean(await adapter.openWifiSettings());
    } catch {
      return false;
    }
  }, [adapter]);

  const connectCandidate = useCallback(async (
    candidate: RobotDiscoveryCandidate,
    connectOpts?: { passphrase?: string },
  ): Promise<boolean> => {
    if (disabled || connectingRef.current) return false;
    connectingRef.current = true;
    const sessionId = ++connectSessionRef.current;
    const isCurrent = () => mountedRef.current && connectSessionRef.current === sessionId;

    // Stop active discovery probes so connection gets full radio/socket bandwidth.
    stopScan();

    if (mountedRef.current) {
      setError(null);
      setRestored(false);
      setCancelled(false);
      setPasswordPromptSsid(null);
      setConnectingCandidateId(candidate.id);
    }

    const sanitizedCandidateId = sanitizeRobotIdentityId(candidate.id);
    const candidateIdVerified = candidate.idVerified === true;
    const baseMeta: ConnectRobotMeta = {
      ...(sanitizedCandidateId ? { id: sanitizedCandidateId } : {}),
      idVerified: candidateIdVerified,
      name: candidate.name,
      ...(candidate.model ? { model: candidate.model } : {}),
      channel: candidate.channel,
      ...(candidate.hotspotSsid ? { hotspotSsid: candidate.hotspotSsid } : {}),
      ...(candidate.firmwareVersion ? { firmwareVersion: candidate.firmwareVersion } : {}),
      ...(candidate.brainstemReachable !== undefined ? { brainstemReachable: candidate.brainstemReachable } : {}),
      ...(candidate.otaReachable !== undefined ? { otaReachable: candidate.otaReachable } : {}),
    };

    try {
      if (candidate.channel === 'hotspot') {
        const targetSsid = normalizeSsid(candidate.hotspotSsid) ?? LEGACY_ROBOT_HOTSPOT_SSID;
        const liveJoined = typeof adapter.joinedHotspotSsid === 'function'
          ? normalizeSsid(await adapter.joinedHotspotSsid().catch(() => null))
          : joinedHotspotSsidRef.current;
        if (!isCurrent()) return false;

        if (typeof adapter.joinedHotspotSsid === 'function') {
          joinedHotspotSsidRef.current = liveJoined;
          holdingHotspotRef.current = Boolean(liveJoined);
          setJoinedHotspotSsid(liveJoined);
          setHoldingHotspot(Boolean(liveJoined));
        }

        const alreadyJoined = Boolean(candidate.hotspotJoined)
          || liveJoined === targetSsid
          || normalizeSsid(currentSsidRef.current) === targetSsid;

        if (!alreadyJoined && adapter.canJoinKnownHotspot) {
          const hasExplicitPass = connectOpts !== undefined && 'passphrase' in connectOpts;
          let effectivePassphrase: string | undefined;
          if (hasExplicitPass) {
            const trimmed = (connectOpts.passphrase ?? '').trim();
            if (trimmed.length > 0 && !isValidWpa2Passphrase(trimmed)) {
              if (isCurrent()) {
                setError('invalid_passphrase');
                setPasswordPromptSsid(targetSsid);
              }
              return false;
            }
            effectivePassphrase = trimmed.length > 0 ? trimmed : undefined;
          } else {
            const savedPass = passwordStore?.getCached?.(targetSsid) ?? null;
            const needsWpa2 = candidate.hotspotSecured === true
              || securedHotspotSsidsRef.current.has(targetSsid)
              || adapter.platform === 'ios-current';
            effectivePassphrase = savedPass ?? (needsWpa2 ? DEFAULT_ROBOT_HOTSPOT_PASSPHRASE : undefined);
          }

          switchingHotspotRef.current = true;
          setSwitchingHotspot(true);
          let joinResult: WifiJoinResult;
          try {
            joinResult = effectivePassphrase !== undefined
              ? await adapter.joinKnownHotspot(targetSsid, effectivePassphrase)
              : await adapter.joinKnownHotspot(targetSsid);
          } catch (err) {
            if (isCurrent()) {
              setError(wifiErrorFromUnknown(err, 'join_failed').code);
              setPasswordPromptSsid(targetSsid);
            }
            return false;
          }
          if (!isCurrent()) return false;
          switchingHotspotRef.current = false;
          setSwitchingHotspot(false);

          if (joinResult === 'cancelled') {
            setCancelled(true);
            setPasswordPromptSsid(targetSsid);
            return false;
          }
          if (hasExplicitPass && effectivePassphrase) {
            void passwordStore?.save?.(targetSsid, effectivePassphrase);
          }
          if (joinResult === 'joined') {
            holdingHotspotRef.current = true;
            joinedHotspotSsidRef.current = targetSsid;
            setHoldingHotspot(true);
            setJoinedHotspotSsid(targetSsid);
          } else {
            currentSsidRef.current = targetSsid;
            setCurrentSsid(targetSsid);
          }
          await waitSettle(hotspotSettleMs);
          if (!isCurrent()) return false;
        }

        // Never treat a cached recent-list ID for a hotspot (especially shared DOSOrobotics)
        // as live identity evidence; only carry id when observed on this joined gateway, and
        // otherwise probe 192.168.50.1 after joining to obtain the real robotId.
        const { id: _cachedHintId, ...baseWithoutHint } = baseMeta;
        let hotspotMeta: ConnectRobotMeta = {
          ...baseWithoutHint,
          ...(candidateIdVerified && sanitizedCandidateId
            ? { id: sanitizedCandidateId, idVerified: true }
            : { idVerified: false }),
          channel: 'hotspot',
          hotspotSsid: targetSsid,
        };
        if (!hotspotMeta.idVerified) {
          let matched: DiscoveredLanRobot | null = null;
          if (typeof adapter.probeRobotHost === 'function') {
            matched = await adapter.probeRobotHost(ROBOT_HOTSPOT_HOST, 1000).catch(() => null);
            if (!isCurrent()) return false;
          } else if (typeof adapter.discoverLanRobots === 'function') {
            const probed = await adapter.discoverLanRobots(2000, [ROBOT_HOTSPOT_HOST]).catch(() => null);
            if (!isCurrent()) return false;
            matched = probed?.robots?.find(r => r.host === ROBOT_HOTSPOT_HOST) ?? null;
          }
          const probedId = sanitizeRobotIdentityId(matched?.robotId);
          if (matched) {
            hotspotMeta = {
              ...hotspotMeta,
              ...(probedId ? { id: probedId, idVerified: true } : { idVerified: false }),
              ...(matched.displayName ? { name: matched.displayName } : {}),
              ...(matched.model ? { model: matched.model } : {}),
              ...(matched.firmwareVersion ? { firmwareVersion: matched.firmwareVersion } : {}),
            };
          }
        }
        const connected = await onConnectHostRef.current(ROBOT_HOTSPOT_HOST, ROBOT_HOTSPOT_PORT, hotspotMeta);
        return connected !== false;
      }

      // Same-Wi-Fi robot: release any app-held temporary hotspot binding before connecting.
      const liveJoined = typeof adapter.joinedHotspotSsid === 'function'
        ? normalizeSsid(await adapter.joinedHotspotSsid().catch(() => null))
        : null;
      if (!isCurrent()) return false;
      if (holdingHotspotRef.current || Boolean(liveJoined)) {
        await adapter.releaseJoinedNetwork();
        holdingHotspotRef.current = false;
        joinedHotspotSsidRef.current = null;
        if (isCurrent()) {
          setHoldingHotspot(false);
          setJoinedHotspotSsid(null);
        }
      }

      const connected = await onConnectHostRef.current(candidate.host, candidate.port, baseMeta);
      return connected !== false;
    } finally {
      switchingHotspotRef.current = false;
      connectingRef.current = false;
      if (mountedRef.current) {
        setSwitchingHotspot(false);
        setConnectingCandidateId(null);
      }
    }
  }, [adapter, disabled, hotspotSettleMs, passwordStore, stopScan, waitSettle]);

  const connectHotspotWithPassword = useCallback(async (
    candidate: RobotDiscoveryCandidate,
    passphrase: string,
  ) => {
    await connectCandidate(candidate, { passphrase });
  }, [connectCandidate]);

  const connectDefaultHotspot = useCallback(async (ssid = LEGACY_ROBOT_HOTSPOT_SSID) => {
    const rule = matchRobotHotspot(ssid) ?? {
      ssid: LEGACY_ROBOT_HOTSPOT_SSID,
      host: ROBOT_HOTSPOT_HOST,
      port: ROBOT_HOTSPOT_PORT,
      label: '机器狗热点',
    };
    await connectCandidate({
      id: `hotspot:${rule.ssid}`,
      name: rule.label,
      host: rule.host,
      port: rule.port,
      channel: 'hotspot',
      hotspotSsid: rule.ssid,
      online: true,
      isRecent: false,
    });
  }, [connectCandidate]);

  const connectManualAddress = useCallback(async (rawAddress: string): Promise<boolean> => {
    const parsed = parseManualRobotInput(rawAddress);
    if (!parsed) return false;
    if (parsed.kind === 'hotspot') {
      const h = parsed.qr;
      return connectCandidate(
        {
          id: `hotspot:${h.ssid}`,
          name: h.rule.label,
          host: h.rule.host,
          port: h.rule.port,
          channel: 'hotspot',
          hotspotSsid: h.ssid,
          hotspotSecured: h.secured,
          online: true,
          isRecent: false,
        },
        { passphrase: h.passphrase ?? '' },
      );
    }
    const normalized = parsed;
    if (disabled || connectingRef.current) return false;
    connectingRef.current = true;
    const sessionId = ++connectSessionRef.current;
    const isCurrent = () => mountedRef.current && connectSessionRef.current === sessionId;
    const candidateId = `${normalized.host}:${normalized.port}`;
    stopScan();
    if (mountedRef.current) {
      setError(null);
      setRestored(false);
      setCancelled(false);
      setConnectingCandidateId(candidateId);
    }
    try {
      if (normalized.channel === 'wifi') {
        const liveJoined = typeof adapter.joinedHotspotSsid === 'function'
          ? normalizeSsid(await adapter.joinedHotspotSsid().catch(() => null))
          : null;
        if (!isCurrent()) return false;
        if (holdingHotspotRef.current || Boolean(liveJoined)) {
          await adapter.releaseJoinedNetwork();
          holdingHotspotRef.current = false;
          joinedHotspotSsidRef.current = null;
          if (isCurrent()) {
            setHoldingHotspot(false);
            setJoinedHotspotSsid(null);
          }
        }
      }
      const activeSsid = normalized.channel === 'hotspot'
        ? (joinedHotspotSsidRef.current ?? matchRobotHotspot(currentSsidRef.current)?.ssid)
        : undefined;
      let resolvedRobotId: string | undefined;
      let resolvedName: string | undefined;
      let resolvedModel: string | undefined;
      let resolvedFirmware: string | undefined;
      const existingLan = lanRobotsRef.current.find(r => r.host === normalized.host);
      if (existingLan) {
        resolvedRobotId = sanitizeRobotIdentityId(existingLan.robotId);
        resolvedName = existingLan.displayName || undefined;
        resolvedModel = existingLan.model || undefined;
        resolvedFirmware = existingLan.firmwareVersion || undefined;
      }
      if (!resolvedRobotId) {
        const existingRecent = recentRobotsRef.current.find(r => r.host === normalized.host);
        if (existingRecent) {
          resolvedRobotId = sanitizeRobotIdentityId(existingRecent.id);
          resolvedName = resolvedName || existingRecent.name || undefined;
          resolvedModel = resolvedModel || existingRecent.model || undefined;
          resolvedFirmware = resolvedFirmware || existingRecent.firmwareVersion || undefined;
        }
      }
      if (!resolvedRobotId && typeof adapter.discoverLanRobots === 'function') {
        const probed = await adapter.discoverLanRobots(2000, [normalized.host]).catch(() => null);
        if (!isCurrent()) return false;
        const matched = probed?.robots?.find(r => r.host === normalized.host);
        if (matched) {
          resolvedRobotId = sanitizeRobotIdentityId(matched.robotId);
          resolvedName = resolvedName || matched.displayName || undefined;
          resolvedModel = resolvedModel || matched.model || undefined;
          resolvedFirmware = resolvedFirmware || matched.firmwareVersion || undefined;
        }
      }
      const connected = await onConnectHostRef.current(normalized.host, normalized.port, {
        ...(resolvedRobotId ? { id: resolvedRobotId } : {}),
        name: resolvedName ?? (normalized.channel === 'hotspot' ? '机器狗热点' : '机器狗'),
        ...(resolvedModel ? { model: resolvedModel } : {}),
        channel: normalized.channel,
        ...(activeSsid ? { hotspotSsid: activeSsid } : {}),
        ...(resolvedFirmware ? { firmwareVersion: resolvedFirmware } : {}),
      });
      return connected !== false;
    } finally {
      connectingRef.current = false;
      if (mountedRef.current) setConnectingCandidateId(null);
    }
  }, [adapter, connectCandidate, disabled, stopScan]);

  const scanQrAndConnect = useCallback(async (): Promise<{ ok: boolean; message?: string; openSettings?: boolean }> => {
    if (!canScanQr || typeof adapter.scanRobotQrCode !== 'function') {
      return { ok: false, message: ROBOT_DISCOVERY_COPY.scanUnavailable };
    }
    if (disabled || connectingRef.current || scanningQrRef.current) {
      return { ok: false };
    }
    stopScan();
    scanningQrRef.current = true;
    if (mountedRef.current) {
      setScanningQr(true);
      setError(null);
      setCancelled(false);
    }
    try {
      const result = await adapter.scanRobotQrCode();
      if (!mountedRef.current) return { ok: false };
      if (result.status === 'cancelled') {
        return { ok: false };
      }
      if (result.status === 'permission_blocked') {
        return { ok: false, message: ROBOT_DISCOVERY_COPY.cameraDenied, openSettings: true };
      }
      if (result.status === 'permission_denied') {
        return { ok: false, message: ROBOT_DISCOVERY_COPY.cameraDenied };
      }
      if (result.status === 'unavailable') {
        return { ok: false, message: ROBOT_DISCOVERY_COPY.scanUnavailable };
      }
      if (result.status !== 'scanned') {
        return { ok: false };
      }
      const parsed = parseRobotQrPayload(result.payload);
      if (!parsed) {
        return { ok: false, message: ROBOT_DISCOVERY_COPY.invalidQr };
      }
      // Clear scanningQrRef before connectManualAddress starts so connect isn't blocked,
      // and wait briefly for MainActivity foreground resume after QrScannerActivity finishes.
      scanningQrRef.current = false;
      setScanningQr(false);
      await waitForForegroundActive(2000);
      if (!mountedRef.current) return { ok: false };
      const ok = await connectManualAddress(result.payload);
      return ok ? { ok: true } : { ok: false, message: ROBOT_DISCOVERY_COPY.connectFailed };
    } finally {
      scanningQrRef.current = false;
      if (mountedRef.current) setScanningQr(false);
    }
  }, [adapter, canScanQr, connectManualAddress, disabled, stopScan]);

  const removeRecent = useCallback(async (idOrHost: string) => {
    const updated = await recentStore.remove(idOrHost);
    if (mountedRef.current) setRecentRobots(updated);
  }, [recentStore]);

  const recordRecent = useCallback(async (input: SaveRecentRobotInput) => {
    const updated = await recentStore.save(input);
    if (mountedRef.current) setRecentRobots(updated);
  }, [recentStore]);

  // Mount lifecycle: sync joined hotspot, load recent robots, kick off auto-scan.
  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    const unsubscribeStore = recentStore.subscribe?.(next => {
      if (mountedRef.current) setRecentRobots(next);
    });

    void (async () => {
      const [loadedRecent, syncedJoined] = await Promise.all([
        recentStore.load().catch(() => recentRobotsRef.current),
        syncJoinedHotspot(),
        passwordStore?.load?.().catch(() => undefined),
      ]);
      if (!active || !mountedRef.current) return;
      setRecentRobots(loadedRecent);
      recentRobotsRef.current = loadedRecent;
      if (autoScan && !disabled) {
        await runScanInternal({
          requestPermission: false,
          initialRecent: loadedRecent,
          initialJoined: syncedJoined,
        });
      }
    })();

    const appStateSub = typeof AppState?.addEventListener === 'function'
      ? AppState.addEventListener('change', next => {
        if (next === 'active') {
          void syncJoinedHotspot();
          if (wasBackgroundedRef.current) {
            wasBackgroundedRef.current = false;
            if (!disabled && !connectingRef.current && !switchingHotspotRef.current) {
              void runScanInternal({ requestPermission: false });
            }
          }
          return;
        }
        // Android system hotspot confirmation sheet or QR scanner backgrounds the app briefly; keep flow alive.
        if (switchingHotspotRef.current || scanningQrRef.current) return;
        if (shouldInterruptWifiDiscoveryForAppState(next)) {
          wasBackgroundedRef.current = true;
          if (lanScanningRef.current || hotspotScanningRef.current) {
            stopScan();
          }
        }
      })
      : null;

    return () => {
      active = false;
      mountedRef.current = false;
      scanSessionRef.current += 1;
      connectSessionRef.current += 1;
      clearSettleTimer();
      detachLanListener();
      if (typeof adapter.stopLanDiscovery === 'function') {
        void adapter.stopLanDiscovery().catch(() => {});
      }
      unsubscribeStore?.();
      appStateSub?.remove?.();
    };
  }, [adapter, autoScan, clearSettleTimer, detachLanListener, disabled, passwordStore, recentStore, runScanInternal, stopScan, syncJoinedHotspot]);

  const candidates = useMemo(
    () => mergeDiscoveryCandidates({
      recentRobots,
      lanRobots,
      hotspotMatches,
      securedHotspotSsids,
      currentSsid,
      joinedHotspotSsid,
      lanScanning,
      hotspotScanning,
      connectedHost,
      connectedPort,
    }),
    [
      recentRobots,
      lanRobots,
      hotspotMatches,
      securedHotspotSsids,
      currentSsid,
      joinedHotspotSsid,
      lanScanning,
      hotspotScanning,
      connectedHost,
      connectedPort,
    ],
  );

  const scanning = lanScanning || hotspotScanning;
  const connecting = connectingCandidateId !== null && !switchingHotspot;
  const phase: RobotDiscoveryPhase = switchingHotspot
    ? 'switching-hotspot'
    : connecting
      ? 'connecting'
      : scanning
        ? 'scanning'
        : error
          ? 'error'
          : adapter.platform === 'unsupported'
            ? 'idle'
            : 'ready';

  const platformHint = wifiDiscoveryHint(adapter.platform);
  const statusText = adapter.platform === 'unsupported'
    ? null
    : robotDiscoveryStatusText({
      switchingHotspot,
      connecting,
      scanning,
      error,
      restored,
      cancelled,
      candidateCount: candidates.length,
    });

  return {
    candidates,
    recentRobots,
    phase,
    scanning,
    lanScanning,
    hotspotScanning,
    connectingCandidateId,
    switchingHotspot,
    holdingHotspot,
    joinedHotspotSsid,
    passwordPromptSsid,
    needsLocationPermission,
    canOpenSettings: wifiSettingsAction(error),
    canOpenWifiSettings,
    canScanQr,
    scanningQr,
    error,
    statusText,
    platformHint,
    platform: adapter.platform,
    canJoinKnownHotspot: adapter.canJoinKnownHotspot,
    canDiscoverLan,
    startScan,
    stopScan,
    requestHotspotScan,
    connectCandidate,
    connectHotspotWithPassword,
    dismissPasswordPrompt,
    openWifiSettings,
    scanQrAndConnect,
    connectManualAddress,
    connectDefaultHotspot,
    releaseHotspot,
    removeRecent,
    recordRecent,
  };
}
