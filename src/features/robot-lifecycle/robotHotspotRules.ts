// Robot-owned hotspot SSIDs only. Shared lab routers (e.g. TopSpeed5GCPE-5525)
// must never match here. Matched hotspots always map to 192.168.50.1:13145.

export type RobotHotspotRule = Readonly<{
  ssid: string;
  host: string;
  port: number;
  label: string;
}>;

export const ROBOT_HOTSPOT_HOST = '192.168.50.1';
export const ROBOT_HOTSPOT_PORT = 13145;
export const LEGACY_ROBOT_HOTSPOT_SSID = 'DOSOrobotics';
export const DEFAULT_ROBOT_HOTSPOT_PASSPHRASE = 'dosorobotics';
export const ROBOT_HOTSPOT_PREFIX_PATTERN = /^DOSO[-_][A-Za-z0-9_-]{2,24}$/i;

export function isValidWpa2Passphrase(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length >= 8 && trimmed.length <= 63;
}

export type ParsedRobotHotspotQr = Readonly<{
  rule: RobotHotspotRule;
  ssid: string;
  passphrase: string | null;
  secured: boolean;
}>;

export type ParsedRobotConnectQr =
  | Readonly<{ kind: 'hotspot'; qr: ParsedRobotHotspotQr }>
  | Readonly<{ kind: 'endpoint'; host: string; port: number }>;

function unescapeWifiQrField(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      out += raw[i + 1];
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Parses a standard factory Wi-Fi QR payload (`WIFI:T:WPA;S:DOSO-XXXXXX;P:...;;`)
 * strictly scoped to DOSO robot hotspots. Rejects non-robot SSIDs and invalid WPA passphrases.
 */
export function parseRobotHotspotQrPayload(raw: string | null | undefined): ParsedRobotHotspotQr | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.toUpperCase().startsWith('WIFI:') || trimmed.length > 256) return null;
  const body = trimmed.slice(5);
  const fields: Record<string, string> = {};
  let token = '';
  let escaped = false;
  const flush = () => {
    if (!token) return;
    const colon = token.indexOf(':');
    if (colon > 0) {
      const key = token.slice(0, colon).trim().toUpperCase();
      const val = unescapeWifiQrField(token.slice(colon + 1));
      if (!(key in fields)) fields[key] = val;
    }
    token = '';
  };
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (escaped) {
      token += `\\${ch}`;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === ';') {
      flush();
      continue;
    }
    token += ch;
  }
  flush();

  const rule = matchRobotHotspot(fields.S);
  if (!rule) return null;

  const authType = (fields.T ?? '').trim().toUpperCase();
  const rawPass = (fields.P ?? '').trim();
  if (authType === 'NOPASS') {
    return Object.freeze({ rule, ssid: rule.ssid, passphrase: null, secured: false });
  }
  if (rawPass.length > 0) {
    if (!isValidWpa2Passphrase(rawPass)) return null;
    return Object.freeze({ rule, ssid: rule.ssid, passphrase: rawPass, secured: true });
  }
  if (authType === 'WPA' || authType === 'WPA2' || authType === 'SAE' || authType === 'WEP') {
    return null;
  }
  return Object.freeze({ rule, ssid: rule.ssid, passphrase: null, secured: false });
}

function isStrictPrivateIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return false;
    const n = Number(part);
    if (n < 0 || n > 255) return false;
    nums.push(n);
  }
  return nums[0] === 10
    || (nums[0] === 172 && nums[1] >= 16 && nums[1] <= 31)
    || (nums[0] === 192 && nums[1] === 168);
}

/**
 * Parses any supported robot connect QR payload:
 * 1. Factory Wi-Fi QR (`WIFI:T:WPA;S:DOSO-XXXXXX;P:...;;`)
 * 2. Deep-link QR (`doso://connect?ssid=DOSO-XXXXXX&pass=...` or `doso://connect?host=192.168.x.x&port=13145`)
 * 3. Direct private IPv4 QR (`192.168.x.x` or `192.168.x.x:13145`)
 */
export function parseRobotQrPayload(raw: string | null | undefined): ParsedRobotConnectQr | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256) return null;

  const wifiQr = parseRobotHotspotQrPayload(trimmed);
  if (wifiQr) return Object.freeze({ kind: 'hotspot', qr: wifiQr });

  if (/^doso:\/\//i.test(trimmed)) {
    const qIdx = trimmed.indexOf('?');
    if (qIdx < 0) return null;
    const queryStr = trimmed.slice(qIdx + 1).split('#')[0] ?? '';
    const params: Record<string, string> = {};
    for (const pair of queryStr.split('&')) {
      if (!pair) continue;
      const eq = pair.indexOf('=');
      const rawK = eq >= 0 ? pair.slice(0, eq) : pair;
      const rawV = eq >= 0 ? pair.slice(eq + 1) : '';
      let k = rawK;
      let v = rawV;
      try { k = decodeURIComponent(rawK.replace(/\+/g, ' ')); } catch { /* keep raw */ }
      try { v = decodeURIComponent(rawV.replace(/\+/g, ' ')); } catch { /* keep raw */ }
      const key = k.trim().toLowerCase();
      if (key && !(key in params)) params[key] = v;
    }
    const ssidParam = params.ssid;
    if (ssidParam) {
      const rule = matchRobotHotspot(ssidParam);
      if (!rule) return null;
      const passParam = (params.pass ?? params.password ?? '').trim();
      if (passParam.length > 0) {
        if (!isValidWpa2Passphrase(passParam)) return null;
        return Object.freeze({
          kind: 'hotspot',
          qr: Object.freeze({ rule, ssid: rule.ssid, passphrase: passParam, secured: true }),
        });
      }
      return Object.freeze({
        kind: 'hotspot',
        qr: Object.freeze({ rule, ssid: rule.ssid, passphrase: null, secured: false }),
      });
    }
    const hostParam = (params.host ?? params.ip ?? '').trim();
    if (hostParam && isStrictPrivateIpv4(hostParam)) {
      const portRaw = params.port;
      const port = portRaw ? Number(portRaw) : ROBOT_HOTSPOT_PORT;
      if (Number.isInteger(port) && port >= 1 && port <= 65535) {
        return Object.freeze({ kind: 'endpoint', host: hostParam, port });
      }
    }
    return null;
  }

  const stripped = trimmed.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const match = /^([0-9.]+)(?::([0-9]{1,5}))?$/.exec(stripped);
  if (match) {
    const host = match[1];
    const port = match[2] ? Number(match[2]) : ROBOT_HOTSPOT_PORT;
    if (isStrictPrivateIpv4(host) && Number.isInteger(port) && port >= 1 && port <= 65535) {
      return Object.freeze({ kind: 'endpoint', host, port });
    }
  }
  return null;
}

export const ROBOT_HOTSPOT_RULES: readonly RobotHotspotRule[] = Object.freeze([
  Object.freeze({
    ssid: LEGACY_ROBOT_HOTSPOT_SSID,
    host: ROBOT_HOTSPOT_HOST,
    port: ROBOT_HOTSPOT_PORT,
    label: '机器狗热点',
  }),
]);

const UNKNOWN_SSID = new Set(['<unknown ssid>', 'unknown ssid', '0x']);

/** Strip quotes Android adds and reject placeholders. SSIDs stay case-sensitive. */
export function normalizeSsid(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  let ssid = value.trim();
  if (ssid.length >= 2 && ssid.startsWith('"') && ssid.endsWith('"')) ssid = ssid.slice(1, -1).trim();
  if (!ssid || UNKNOWN_SSID.has(ssid.toLowerCase())) return null;
  return ssid;
}

export function matchRobotHotspot(ssid: string | null | undefined): RobotHotspotRule | null {
  const normalized = normalizeSsid(ssid);
  if (!normalized) return null;
  const legacy = ROBOT_HOTSPOT_RULES.find(rule => rule.ssid === normalized);
  if (legacy) return legacy;
  if (ROBOT_HOTSPOT_PREFIX_PATTERN.test(normalized)) {
    const suffix = normalized.slice(5);
    return Object.freeze({
      ssid: normalized,
      host: ROBOT_HOTSPOT_HOST,
      port: ROBOT_HOTSPOT_PORT,
      label: `机器狗 ${suffix}`,
    });
  }
  return null;
}

function compareAscii(a: string, b: string): number {
  const aLower = a.toLowerCase();
  const bLower = b.toLowerCase();
  if (aLower !== bLower) return aLower < bLower ? -1 : 1;
  if (a !== b) return a < b ? -1 : 1;
  return 0;
}

/** Deterministic sort: currently connected SSID first, then alphabetical by SSID. */
export function sortRobotHotspots(
  rules: readonly RobotHotspotRule[],
  currentSsid: string | null | undefined,
): readonly RobotHotspotRule[] {
  const current = normalizeSsid(currentSsid);
  return [...rules].sort((a, b) => {
    const aCurrent = current !== null && a.ssid === current ? 0 : 1;
    const bCurrent = current !== null && b.ssid === current ? 0 : 1;
    if (aCurrent !== bCurrent) return aCurrent - bCurrent;
    return compareAscii(a.ssid, b.ssid);
  });
}

export function sameHotspotEndpoint(host: string, port: string, rule: RobotHotspotRule): boolean {
  return host.trim().toLowerCase() === rule.host && port.trim() === String(rule.port);
}

/**
 * Fill automatically when the address is empty or already this hotspot.
 * A different manual address, such as a lab LAN IP, stays until the user confirms.
 */
export function autoApplyHotspot(host: string, port: string, rule: RobotHotspotRule | null): RobotHotspotRule | null {
  if (!rule) return null;
  const current = host.trim();
  if (!current) return rule;
  if (current.toLowerCase() !== rule.host) return null;
  return sameHotspotEndpoint(host, port, rule) ? null : rule;
}
