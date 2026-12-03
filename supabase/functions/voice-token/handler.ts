import {
  canonicalizeRobotProtocolValue,
  type ProtocolSignatureVerifier,
  type RobotIngressRpcClient,
  SupabaseRobotProjectionStore,
  webCryptoEd25519Verifier,
} from "../_shared/robotIngress.ts";
import { json } from "../_shared/http.ts";

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_NONCE_CACHE_SIZE = 10_000;
const DEFAULT_TTL_SEC = 6 * 3600;
const MIN_TTL_SEC = 60;
const MAX_TTL_SEC = 24 * 3600;
const NONCE_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const B64URL_RE = /^[A-Za-z0-9_-]{16,1024}$/;
const ACTIVE_LIFECYCLES = new Set(["active", "owned", "enrolled"]);

// Module-level bounded TTL cache preventing replay of valid Ed25519 challenge signatures
// within the ±5-minute clock-skew window on warm Edge Function isolates.
const defaultNonceCache = new Map<string, number>();

function checkAndRecordNonce(
  cache: Map<string, number>,
  deviceId: string,
  nonce: string,
  nowMs: number,
): boolean {
  const key = `${deviceId}:${nonce}`;
  const existingExp = cache.get(key);
  if (existingExp !== undefined && existingExp > nowMs) {
    return false;
  }
  if (cache.size >= MAX_NONCE_CACHE_SIZE) {
    for (const [k, exp] of cache.entries()) {
      if (exp <= nowMs) {
        cache.delete(k);
      }
    }
    while (cache.size >= MAX_NONCE_CACHE_SIZE) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  }
  cache.set(key, nowMs + MAX_CLOCK_SKEW_MS);
  return true;
}

export type RegistryDeviceIdentity = {
  device_id: string;
  lifecycle: string;
  public_key_pem: string;
  rpm?: number;
  daily_token_limit?: number;
  daily_audio_sec_limit?: number;
  allow_realtime?: boolean;
};

type PubkeyFileEntry = {
  public_key_pem?: string;
  enabled?: boolean;
  lifecycle?: string;
  rpm?: number;
  daily_token_limit?: number;
  daily_audio_sec_limit?: number;
  allow_realtime?: boolean;
};

async function readVoiceDeviceIdentityRpc(
  db: RobotIngressRpcClient,
  deviceId: string,
): Promise<RegistryDeviceIdentity | null> {
  const result = await db.rpc("get_voice_device_identity", { p_device_id: deviceId });
  if (result.error || !result.data) return null;
  const row = Array.isArray(result.data) ? result.data[0] : result.data;
  if (!row || typeof row !== "object") return null;
  const rec = row as Record<string, unknown>;
  if (rec.found === false) return null;
  const pubkey = typeof rec.public_key_pem === "string" ? rec.public_key_pem.trim() : "";
  if (!pubkey) return null;
  const enabled = rec.enabled !== false;
  const lifecycle = enabled
    ? (typeof rec.lifecycle === "string" && rec.lifecycle.trim() ? rec.lifecycle.trim() : "active")
    : "disabled";
  return {
    device_id: typeof rec.device_id === "string" && rec.device_id ? rec.device_id : deviceId,
    lifecycle,
    public_key_pem: pubkey,
    rpm: typeof rec.rpm === "number" ? rec.rpm : undefined,
    daily_token_limit: typeof rec.daily_token_limit === "number" ? rec.daily_token_limit : undefined,
    daily_audio_sec_limit: typeof rec.daily_audio_sec_limit === "number" ? rec.daily_audio_sec_limit : undefined,
    allow_realtime: typeof rec.allow_realtime === "boolean" ? rec.allow_realtime : undefined,
  };
}

async function readPubkeyRegistryDevice(
  filePath: string,
  deviceId: string,
): Promise<RegistryDeviceIdentity | null> {
  if (!filePath) return null;
  let raw: string;
  try {
    raw = await Deno.readTextFile(filePath);
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const root = parsed as Record<string, unknown>;
  const map = (
    root.devices && typeof root.devices === "object" && !Array.isArray(root.devices)
      ? root.devices
      : root
  ) as Record<string, unknown>;
  const entry = map[deviceId];
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const rec = entry as PubkeyFileEntry;
  const pubkey = typeof rec.public_key_pem === "string" ? rec.public_key_pem.trim() : "";
  if (!pubkey) return null;
  const enabled = rec.enabled !== false;
  const lifecycle = enabled
    ? (typeof rec.lifecycle === "string" && rec.lifecycle.trim() ? rec.lifecycle.trim() : "active")
    : "disabled";
  return {
    device_id: deviceId,
    lifecycle,
    public_key_pem: pubkey,
    rpm: typeof rec.rpm === "number" ? rec.rpm : undefined,
    daily_token_limit: typeof rec.daily_token_limit === "number" ? rec.daily_token_limit : undefined,
    daily_audio_sec_limit: typeof rec.daily_audio_sec_limit === "number" ? rec.daily_audio_sec_limit : undefined,
    allow_realtime: typeof rec.allow_realtime === "boolean" ? rec.allow_realtime : undefined,
  };
}

export type VoiceTokenClaims = {
  did: string;
  exp: number;
  kid?: string;
  rpm?: number;
  daily_token_limit?: number;
  daily_audio_sec_limit?: number;
  allow_chat: boolean;
  allow_asr: boolean;
  allow_tts: boolean;
  allow_realtime: boolean;
};

export type VoiceTokenDeps = {
  createClient: () => RobotIngressRpcClient;
  verifier?: ProtocolSignatureVerifier;
  env?: (name: string) => string | undefined;
  nowMs?: () => number;
  nonceCache?: Map<string, number>;
};

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function mintDosoVoiceToken(
  secret: string,
  claims: VoiceTokenClaims,
): Promise<string> {
  const payloadBytes = new TextEncoder().encode(JSON.stringify(claims));
  const payloadB64 = toBase64Url(payloadBytes);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payloadB64),
  );
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `doso1.${payloadB64}.${sigB64}`;
}

function readEnvInt(
  env: (name: string) => string | undefined,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env(name)?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export async function handleVoiceToken(
  request: Request,
  deps: VoiceTokenDeps,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }
  if (request.method !== "POST") {
    return json({ ok: false, code: "method_not_allowed" }, 405);
  }

  const readEnv = deps.env ?? ((name: string) => Deno.env.get(name));
  const signingSecret = readEnv("DOSO_VOICE_TOKEN_SIGNING_SECRET")?.trim() ?? "";
  if (!signingSecret) {
    return json(
      { ok: false, code: "voice_token_unconfigured", message: "Voice token issuer is not configured." },
      503,
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return json({ ok: false, code: "invalid_json" }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ ok: false, code: "invalid_json" }, 400);
  }

  const deviceId = typeof body.device_id === "string" ? body.device_id.trim() : "";
  const nonce = typeof body.nonce === "string" ? body.nonce.trim() : "";
  const signature = typeof body.signature_b64url === "string" ? body.signature_b64url.trim() : "";
  const tsMs = typeof body.ts_ms === "number" ? body.ts_ms : NaN;

  if (!deviceId || !NONCE_RE.test(nonce) || !B64URL_RE.test(signature) || !Number.isSafeInteger(tsMs)) {
    return json({ ok: false, code: "invalid_challenge" }, 400);
  }

  const nowMs = (deps.nowMs ?? Date.now)();
  if (Math.abs(nowMs - tsMs) > MAX_CLOCK_SKEW_MS) {
    return new Response(
      JSON.stringify({
        ok: false,
        code: "challenge_expired",
        server_time_ms: nowMs,
      }),
      {
        status: 401,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "date": new Date(nowMs).toUTCString(),
        },
      },
    );
  }

  const client = deps.createClient();
  const store = new SupabaseRobotProjectionStore(client);
  let deviceCtx: RegistryDeviceIdentity | null = null;
  let dbLookupError = false;
  try {
    const ctx = await store.readContext(deviceId, null);
    if (ctx.device && ctx.device.public_key_pem) {
      deviceCtx = {
        device_id: ctx.device.device_id,
        lifecycle: ctx.device.lifecycle,
        public_key_pem: ctx.device.public_key_pem,
      };
    }
  } catch {
    dbLookupError = true;
  }

  if (!deviceCtx) {
    try {
      const rpcCtx = await readVoiceDeviceIdentityRpc(client, deviceId);
      if (rpcCtx) {
        deviceCtx = rpcCtx;
        dbLookupError = false;
      }
    } catch {
      dbLookupError = true;
    }
  }

  if (!deviceCtx) {
    const pubkeyFile = readEnv("DOSO_VOICE_DEVICE_PUBKEYS_FILE")?.trim() ?? "";
    const fileCtx = await readPubkeyRegistryDevice(pubkeyFile, deviceId);
    if (fileCtx) {
      deviceCtx = fileCtx;
    } else if (dbLookupError && !pubkeyFile) {
      return json({ ok: false, code: "device_lookup_unavailable" }, 503);
    }
  }

  if (!deviceCtx) {
    return json({ ok: false, code: "unknown_device" }, 403);
  }
  if (!ACTIVE_LIFECYCLES.has(deviceCtx.lifecycle)) {
    return json({ ok: false, code: "device_inactive", lifecycle: deviceCtx.lifecycle }, 403);
  }

  const canonical = canonicalizeRobotProtocolValue({
    device_id: deviceId,
    nonce,
    ts_ms: tsMs,
  });
  const verifier = deps.verifier ?? webCryptoEd25519Verifier;
  let validSig = false;
  try {
    validSig = await verifier.verify(deviceCtx.public_key_pem, canonical, signature);
  } catch {
    validSig = false;
  }
  if (!validSig) {
    return json({ ok: false, code: "invalid_signature" }, 401);
  }

  // Record nonce ONLY after signature verification to prevent unauthenticated cache poisoning.
  const nonceCache = deps.nonceCache ?? defaultNonceCache;
  if (!checkAndRecordNonce(nonceCache, deviceCtx.device_id, nonce, nowMs)) {
    return json({ ok: false, code: "nonce_replayed" }, 401);
  }

  const ttlSec = readEnvInt(readEnv, "DOSO_VOICE_TOKEN_TTL_SEC", DEFAULT_TTL_SEC, MIN_TTL_SEC, MAX_TTL_SEC);
  const exp = Math.floor(nowMs / 1000) + ttlSec;
  const allowRealtime = deviceCtx.allow_realtime ??
    ((readEnv("DOSO_VOICE_ALLOW_REALTIME") ?? "true").trim().toLowerCase() !== "false");
  const signingKid = readEnv("DOSO_VOICE_TOKEN_SIGNING_KID")?.trim() || undefined;

  const claims: VoiceTokenClaims = {
    did: deviceCtx.device_id,
    exp,
    ...(signingKid ? { kid: signingKid } : {}),
    rpm: deviceCtx.rpm ?? readEnvInt(readEnv, "DOSO_VOICE_DEFAULT_RPM", 60, 1, 600),
    daily_token_limit: deviceCtx.daily_token_limit ??
      readEnvInt(readEnv, "DOSO_VOICE_DAILY_TOKEN_LIMIT", 500_000, 1000, 50_000_000),
    daily_audio_sec_limit: deviceCtx.daily_audio_sec_limit ??
      readEnvInt(readEnv, "DOSO_VOICE_DAILY_AUDIO_SEC_LIMIT", 14_400, 60, 86_400),
    allow_chat: true,
    allow_asr: true,
    allow_tts: true,
    allow_realtime: allowRealtime,
  };

  const token = await mintDosoVoiceToken(signingSecret, claims);
  return json({
    ok: true,
    device_id: deviceCtx.device_id,
    token,
    ...(signingKid ? { kid: signingKid } : {}),
    expires_at: exp,
    ttl_sec: ttlSec,
  });
}
