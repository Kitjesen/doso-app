import {
  matchRobotHotspot,
  normalizeSsid,
  ROBOT_HOTSPOT_HOST,
  ROBOT_HOTSPOT_PORT,
} from './robotHotspotRules';
import { parseValidPort } from './wifiDiscoverySession';

export const RECENT_ROBOTS_STORAGE_KEY = 'doso.discovery.recent_robots.v1';
export const MAX_RECENT_ROBOTS = 5;
export const DEFAULT_ROBOT_PORT = ROBOT_HOTSPOT_PORT;

export type RobotDiscoveryChannel = 'wifi' | 'hotspot';

export type RecentRobotRecord = Readonly<{
  id: string;
  name: string;
  model?: string;
  host: string;
  port: number;
  channel: RobotDiscoveryChannel;
  hotspotSsid?: string;
  firmwareVersion?: string;
  lastConnectedAt: number;
}>;

export type SaveRecentRobotInput = Readonly<{
  id?: string;
  name?: string;
  model?: string | null;
  host: string;
  port?: number;
  channel?: RobotDiscoveryChannel;
  hotspotSsid?: string | null;
  firmwareVersion?: string | null;
  lastConnectedAt?: number;
}>;

export type NormalizedManualAddress = Readonly<{
  host: string;
  port: number;
  channel: RobotDiscoveryChannel;
}>;

export type RecentRobotsStorage = Readonly<{
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}>;

export type RecentRobotsStore = Readonly<{
  load(): Promise<readonly RecentRobotRecord[]>;
  save(input: SaveRecentRobotInput): Promise<readonly RecentRobotRecord[]>;
  remove(idOrHost: string): Promise<readonly RecentRobotRecord[]>;
  clear(): Promise<readonly RecentRobotRecord[]>;
  getCached(): readonly RecentRobotRecord[];
  subscribe(listener: (records: readonly RecentRobotRecord[]) => void): () => void;
}>;

const STRICT_IPV4_PATTERN = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;
const UNSAFE_TEXT_CHARS = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const STORAGE_VERSION = 1;
const MAX_STORAGE_BYTES = 4096;

/** Strict private RFC1918 or loopback IPv4; rejects leading zeros, link-local, public IPs, and hostnames. */
export function isPrivateLanOrLoopbackIpv4(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed !== value) return false;
  const match = STRICT_IPV4_PATTERN.exec(trimmed);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 127) return true;
  return false;
}

/**
 * Accepts a bare private LAN/loopback IPv4 or IP:port.
 * Defaults port to 13145 when omitted; returns null for invalid or public addresses.
 */
export function normalizeManualAddress(raw: string): NormalizedManualAddress | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  if (trimmed.includes('://') || trimmed.includes('/') || /\s/.test(trimmed)) return null;

  const colonIdx = trimmed.indexOf(':');
  let hostPart = trimmed;
  let port = DEFAULT_ROBOT_PORT;

  if (colonIdx !== -1) {
    // Reject multiple colons (e.g. IPv6 or extra segments).
    if (trimmed.indexOf(':', colonIdx + 1) !== -1) return null;
    hostPart = trimmed.slice(0, colonIdx);
    const portPart = trimmed.slice(colonIdx + 1);
    const parsedPort = parseValidPort(portPart);
    if (parsedPort === null) return null;
    port = parsedPort;
  }

  if (!isPrivateLanOrLoopbackIpv4(hostPart)) return null;
  const channel: RobotDiscoveryChannel = hostPart === ROBOT_HOTSPOT_HOST ? 'hotspot' : 'wifi';
  return Object.freeze({ host: hostPart, port, channel });
}

function sanitizeText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(UNSAFE_TEXT_CHARS, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  const bounded = cleaned.length > maxLength ? cleaned.slice(0, maxLength).trim() : cleaned;
  return bounded || undefined;
}

function normalizeTimestamp(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed);
  }
  return fallback;
}

function isGenericRobotName(name: string, host: string): boolean {
  return !name || name === host || name === '机器狗';
}

function defaultRobotName(
  host: string,
  channel: RobotDiscoveryChannel,
  hotspotSsid?: string,
  model?: string,
): string {
  if (hotspotSsid) {
    const rule = matchRobotHotspot(hotspotSsid);
    if (rule) return rule.label;
    return hotspotSsid;
  }
  if (model) return model;
  if (channel === 'hotspot' || host === ROBOT_HOTSPOT_HOST) return '机器狗热点';
  return '机器狗';
}

export function normalizeRecentRobotRecord(value: unknown, fallbackTime = Date.now()): RecentRobotRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const host = typeof raw.host === 'string' ? raw.host.trim() : '';
  if (!isPrivateLanOrLoopbackIpv4(host)) return null;
  const port = raw.port === undefined ? DEFAULT_ROBOT_PORT : parseValidPort(raw.port);
  if (port === null) return null;

  const hotspotSsid = normalizeSsid(sanitizeText(raw.hotspotSsid, 32)) ?? undefined;
  const explicitChannel = raw.channel === 'wifi' || raw.channel === 'hotspot' ? raw.channel : undefined;
  const channel: RobotDiscoveryChannel = explicitChannel
    ?? (host === ROBOT_HOTSPOT_HOST || hotspotSsid ? 'hotspot' : 'wifi');
  const model = sanitizeText(raw.model, 48);
  const firmwareVersion = sanitizeText(raw.firmwareVersion, 32);
  const rawName = sanitizeText(raw.name, 48);
  const name = rawName && rawName !== host
    ? rawName
    : defaultRobotName(host, channel, hotspotSsid, model);
  const explicitId = sanitizeText(raw.id, 64);
  const id = explicitId
    ?? (channel === 'hotspot' && hotspotSsid ? `hotspot:${hotspotSsid}` : `${host}:${port}`);
  const lastConnectedAt = normalizeTimestamp(raw.lastConnectedAt, fallbackTime);

  return Object.freeze({
    id,
    name,
    ...(model ? { model } : {}),
    host,
    port,
    channel,
    ...(hotspotSsid ? { hotspotSsid } : {}),
    ...(firmwareVersion ? { firmwareVersion } : {}),
    lastConnectedAt,
  });
}

function sameRecentIdentity(a: RecentRobotRecord, b: RecentRobotRecord): boolean {
  if (a.id === b.id) return true;
  if (a.channel === 'hotspot' && b.channel === 'hotspot') {
    if (a.hotspotSsid && b.hotspotSsid) return a.hotspotSsid === b.hotspotSsid;
    if (!a.hotspotSsid || !b.hotspotSsid) return a.host === b.host && a.port === b.port;
    return false;
  }
  if (a.channel === 'wifi' && b.channel === 'wifi') {
    return a.host === b.host && a.port === b.port;
  }
  return false;
}

function mergeRecentRecord(existing: RecentRobotRecord, incoming: RecentRobotRecord): RecentRobotRecord {
  const name = isGenericRobotName(incoming.name, incoming.host) && !isGenericRobotName(existing.name, existing.host)
    ? existing.name
    : incoming.name;
  const model = incoming.model ?? existing.model;
  const hotspotSsid = incoming.hotspotSsid ?? existing.hotspotSsid;
  const firmwareVersion = incoming.firmwareVersion ?? existing.firmwareVersion;
  return Object.freeze({
    id: incoming.id,
    name,
    ...(model ? { model } : {}),
    host: incoming.host,
    port: incoming.port,
    channel: incoming.channel,
    ...(hotspotSsid ? { hotspotSsid } : {}),
    ...(firmwareVersion ? { firmwareVersion } : {}),
    lastConnectedAt: Math.max(existing.lastConnectedAt, incoming.lastConnectedAt),
  });
}

function sortAndLimit(records: readonly RecentRobotRecord[]): readonly RecentRobotRecord[] {
  return [...records]
    .sort((a, b) => {
      if (b.lastConnectedAt !== a.lastConnectedAt) return b.lastConnectedAt - a.lastConnectedAt;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .slice(0, MAX_RECENT_ROBOTS);
}

function parseStoredList(text: string | null): readonly RecentRobotRecord[] {
  if (!text || text.length > MAX_STORAGE_BYTES) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && (parsed as Record<string, unknown>).version === STORAGE_VERSION
        && Array.isArray((parsed as Record<string, unknown>).robots)
        ? (parsed as Record<string, unknown>).robots as unknown[]
        : [];
    const deduped: RecentRobotRecord[] = [];
    for (const item of items) {
      const normalized = normalizeRecentRobotRecord(item, 0);
      if (!normalized) continue;
      const existingIdx = deduped.findIndex(entry => sameRecentIdentity(entry, normalized));
      if (existingIdx >= 0) {
        deduped[existingIdx] = mergeRecentRecord(deduped[existingIdx], normalized);
      } else {
        deduped.push(normalized);
      }
    }
    return sortAndLimit(deduped);
  } catch {
    return [];
  }
}

export function createRecentRobotsStore(
  storage: RecentRobotsStorage,
  key = RECENT_ROBOTS_STORAGE_KEY,
): RecentRobotsStore {
  let writes: Promise<void> = Promise.resolve();
  let cached: readonly RecentRobotRecord[] = [];
  let loadedOnce = false;
  const listeners = new Set<(records: readonly RecentRobotRecord[]) => void>();

  const publish = (next: readonly RecentRobotRecord[]) => {
    cached = next;
    loadedOnce = true;
    for (const listener of listeners) {
      try {
        listener(next);
      } catch {
        /* listener isolation */
      }
    }
  };

  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = writes.catch(() => undefined).then(work);
    writes = next.then(() => undefined, () => undefined);
    return next;
  };

  const readFromStorage = async (): Promise<readonly RecentRobotRecord[]> => {
    try {
      const text = await storage.getItem(key);
      return parseStoredList(text);
    } catch {
      return cached;
    }
  };

  const writeToStorage = async (records: readonly RecentRobotRecord[]): Promise<void> => {
    try {
      if (records.length === 0) {
        await storage.removeItem(key);
        return;
      }
      await storage.setItem(key, JSON.stringify({ version: STORAGE_VERSION, robots: records }));
    } catch {
      /* keep in-memory state even if storage is unavailable */
    }
  };

  return {
    async load(): Promise<readonly RecentRobotRecord[]> {
      await writes.catch(() => undefined);
      const loaded = await readFromStorage();
      publish(loaded);
      return loaded;
    },
    save(input: SaveRecentRobotInput): Promise<readonly RecentRobotRecord[]> {
      const normalized = normalizeRecentRobotRecord(input, Date.now());
      if (!normalized) return Promise.resolve(cached);
      return enqueue(async () => {
        const base = loadedOnce ? cached : await readFromStorage();
        const existingIdx = base.findIndex(item => sameRecentIdentity(item, normalized));
        const nextList = [...base];
        if (existingIdx >= 0) {
          nextList[existingIdx] = mergeRecentRecord(nextList[existingIdx], normalized);
        } else {
          nextList.push(normalized);
        }
        const limited = sortAndLimit(nextList);
        await writeToStorage(limited);
        publish(limited);
        return limited;
      });
    },
    remove(idOrHost: string): Promise<readonly RecentRobotRecord[]> {
      const target = typeof idOrHost === 'string' ? idOrHost.trim() : '';
      if (!target) return Promise.resolve(cached);
      return enqueue(async () => {
        const base = loadedOnce ? cached : await readFromStorage();
        const filtered = base.filter(item =>
          item.id !== target
          && item.host !== target
          && `${item.host}:${item.port}` !== target
          && item.hotspotSsid !== target,
        );
        await writeToStorage(filtered);
        publish(filtered);
        return filtered;
      });
    },
    clear(): Promise<readonly RecentRobotRecord[]> {
      return enqueue(async () => {
        await writeToStorage([]);
        publish([]);
        return [];
      });
    },
    getCached(): readonly RecentRobotRecord[] {
      return cached;
    },
    subscribe(listener: (records: readonly RecentRobotRecord[]) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const defaultStorage: RecentRobotsStorage = {
  async getItem(key) {
    const { Platform } = await import('react-native');
    if (Platform.OS !== 'web') {
      return (await import('expo-secure-store')).getItemAsync(key);
    }
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  },
  async setItem(key, value) {
    const { Platform } = await import('react-native');
    if (Platform.OS !== 'web') {
      const store = await import('expo-secure-store');
      await store.setItemAsync(key, value, { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
      return;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  },
  async removeItem(key) {
    const { Platform } = await import('react-native');
    if (Platform.OS !== 'web') {
      await (await import('expo-secure-store')).deleteItemAsync(key);
      return;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  },
};

export const recentRobotsStore: RecentRobotsStore = createRecentRobotsStore(defaultStorage);

export function loadRecentRobots(): Promise<readonly RecentRobotRecord[]> {
  return recentRobotsStore.load();
}

export function saveRecentRobot(input: SaveRecentRobotInput): Promise<readonly RecentRobotRecord[]> {
  return recentRobotsStore.save(input);
}

export function removeRecentRobot(idOrHost: string): Promise<readonly RecentRobotRecord[]> {
  return recentRobotsStore.remove(idOrHost);
}

export function clearRecentRobots(): Promise<readonly RecentRobotRecord[]> {
  return recentRobotsStore.clear();
}

export function getCachedRecentRobots(): readonly RecentRobotRecord[] {
  return recentRobotsStore.getCached();
}

export function subscribeRecentRobots(listener: (records: readonly RecentRobotRecord[]) => void): () => void {
  return recentRobotsStore.subscribe(listener);
}

export const HOTSPOT_PASSWORDS_STORAGE_KEY = 'doso.discovery.hotspot_passwords.v1';
const MAX_SAVED_HOTSPOT_PASSWORDS = 12;

export type HotspotPasswordStore = Readonly<{
  load(): Promise<Readonly<Record<string, string>>>;
  getCached(ssid: string): string | null;
  save(ssid: string, passphrase: string): Promise<void>;
  remove(ssid: string): Promise<void>;
}>;

function parsePasswordMap(text: string | null): Record<string, string> {
  if (!text || text.length > MAX_STORAGE_BYTES) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const cleanSsid = normalizeSsid(k);
      if (!cleanSsid || typeof v !== 'string') continue;
      const cleanPass = v.trim();
      if (cleanPass.length < 8 || cleanPass.length > 63) continue;
      out[cleanSsid] = cleanPass;
      if (Object.keys(out).length >= MAX_SAVED_HOTSPOT_PASSWORDS) break;
    }
    return out;
  } catch {
    return {};
  }
}

export function createHotspotPasswordStore(
  storage: RecentRobotsStorage,
  key = HOTSPOT_PASSWORDS_STORAGE_KEY,
): HotspotPasswordStore {
  let cache: Record<string, string> = {};
  let loaded = false;

  const persist = async (next: Record<string, string>): Promise<void> => {
    try {
      if (Object.keys(next).length === 0) {
        await storage.removeItem(key);
        return;
      }
      await storage.setItem(key, JSON.stringify(next));
    } catch {
      /* keep in-memory cache even if storage is unavailable */
    }
  };

  return {
    async load(): Promise<Readonly<Record<string, string>>> {
      try {
        cache = parsePasswordMap(await storage.getItem(key));
        loaded = true;
      } catch {
        /* ignore storage failures */
      }
      return cache;
    },
    getCached(ssid: string): string | null {
      const clean = normalizeSsid(ssid);
      if (!clean) return null;
      return cache[clean] ?? null;
    },
    async save(ssid: string, passphrase: string): Promise<void> {
      const cleanSsid = normalizeSsid(ssid);
      const cleanPass = passphrase.trim();
      if (!cleanSsid || cleanPass.length < 8 || cleanPass.length > 63) return;
      if (!loaded) {
        try {
          cache = parsePasswordMap(await storage.getItem(key));
          loaded = true;
        } catch {
          /* ignore */
        }
      }
      const next: Record<string, string> = { ...cache, [cleanSsid]: cleanPass };
      const keys = Object.keys(next);
      while (keys.length > MAX_SAVED_HOTSPOT_PASSWORDS) {
        const oldest = keys.shift();
        if (oldest && oldest !== cleanSsid) delete next[oldest];
      }
      cache = next;
      await persist(next);
    },
    async remove(ssid: string): Promise<void> {
      const cleanSsid = normalizeSsid(ssid);
      if (!cleanSsid || !(cleanSsid in cache)) return;
      const next = { ...cache };
      delete next[cleanSsid];
      cache = next;
      await persist(next);
    },
  };
}

export const hotspotPasswordStore: HotspotPasswordStore = createHotspotPasswordStore(defaultStorage);
