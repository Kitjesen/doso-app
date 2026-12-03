import {
  canonicalizeRobotProtocolValue,
  type RobotIngressRpcClient,
} from "../_shared/robotIngress.ts";
import { handleVoiceToken } from "../voice-token/handler.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const NOW = 1_800_000_000_000;
const DEVICE_ID = "13131313-1313-4131-8131-131313131313";
const SIGNING_SECRET = "unit-test-voice-hmac-secret-k2";
const FINGERPRINT = "b".repeat(64);

function b64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function b64url(bytes: Uint8Array): string {
  return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (input.length % 4)) % 4);
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

async function createDeviceSigner() {
  const keys = await crypto.subtle.generateKey(
    { name: "Ed25519" },
    true,
    ["sign", "verify"],
  ) as CryptoKeyPair;
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey));
  const encoded = b64(spki).match(/.{1,64}/g)?.join("\n") ?? "";
  return {
    publicKeyPem: `-----BEGIN PUBLIC KEY-----\n${encoded}\n-----END PUBLIC KEY-----`,
    async sign(deviceId: string, nonce: string, tsMs: number): Promise<string> {
      const canonical = canonicalizeRobotProtocolValue({
        device_id: deviceId,
        nonce,
        ts_ms: tsMs,
      });
      const sig = await crypto.subtle.sign(
        "Ed25519",
        keys.privateKey,
        new TextEncoder().encode(canonical),
      );
      return b64url(new Uint8Array(sig));
    },
  };
}

async function verifyDoso1Token(
  token: string,
  secret: string,
): Promise<Record<string, unknown>> {
  assert(token.startsWith("doso1."), `unexpected token prefix: ${token}`);
  const parts = token.slice("doso1.".length).split(".");
  assert(parts.length === 2, "malformed doso1 token");
  const [payloadB64, sigB64] = parts;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify(
    "HMAC",
    key,
    fromB64url(sigB64),
    new TextEncoder().encode(payloadB64),
  );
  assert(ok, "HMAC-SHA256 signature verification failed");
  return JSON.parse(new TextDecoder().decode(fromB64url(payloadB64)));
}

function makeRequest(body: Record<string, unknown>): Request {
  return new Request("https://example.test/functions/v1/voice-token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeEnv(extra: Record<string, string> = {}) {
  const vars: Record<string, string> = {
    DOSO_VOICE_TOKEN_SIGNING_SECRET: SIGNING_SECRET,
    DOSO_VOICE_TOKEN_TTL_SEC: "7200",
    ...extra,
  };
  return (name: string) => vars[name];
}

function makeRpc(
  resolver: (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown },
): RobotIngressRpcClient {
  return {
    rpc: async (name: string, args: Record<string, unknown> = {}) => resolver(name, args),
  };
}

Deno.test("mints verifiable doso1 token with kid via get_robot_ingress_context", async () => {
  const signer = await createDeviceSigner();
  const nonce = "nonce-valid-0001";
  const sig = await signer.sign(DEVICE_ID, nonce, NOW);
  const db = makeRpc((name) => {
    if (name === "get_robot_ingress_context") {
      return {
        data: {
          found: true,
          device: {
            version: 1,
            device_id: DEVICE_ID,
            owner_account_id: null,
            public_key_pem: signer.publicKeyPem,
            public_key_fingerprint: FINGERPRINT,
            lifecycle: "owned",
            authorization_epoch: 1,
            active_boot_id: "boot-1",
            last_telemetry_sequence: 0,
          },
          command: null,
        },
        error: null,
      };
    }
    return { data: null, error: null };
  });

  const resp = await handleVoiceToken(
    makeRequest({ device_id: DEVICE_ID, nonce, ts_ms: NOW, signature_b64url: sig }),
    {
      createClient: () => db,
      env: makeEnv({ DOSO_VOICE_TOKEN_SIGNING_KID: "k2" }),
      nowMs: () => NOW,
      nonceCache: new Map(),
    },
  );
  assert(resp.status === 200, `expected 200, got ${resp.status}`);
  const data = await resp.json() as Record<string, unknown>;
  assert(data.ok === true && data.kid === "k2" && data.ttl_sec === 7200, "unexpected response body");
  const claims = await verifyDoso1Token(String(data.token), SIGNING_SECRET);
  assert(claims.did === DEVICE_ID, "did mismatch");
  assert(claims.kid === "k2", "kid claim missing");
  assert(claims.exp === Math.floor(NOW / 1000) + 7200, "exp mismatch");
});

Deno.test("falls back to get_voice_device_identity and enforces nonce replay protection without cache poisoning", async () => {
  const signer = await createDeviceSigner();
  const attacker = await createDeviceSigner();
  const nonce = "nonce-replay-0002";
  const cache = new Map<string, number>();

  const db = makeRpc((name) => {
    if (name === "get_robot_ingress_context") {
      return { data: { found: false, device: null, command: null }, error: null };
    }
    if (name === "get_voice_device_identity") {
      return {
        data: {
          found: true,
          device_id: DEVICE_ID,
          public_key_pem: signer.publicKeyPem,
          enabled: true,
          lifecycle: "enrolled",
          rpm: 90,
          daily_token_limit: 250_000,
          daily_audio_sec_limit: 3600,
          allow_realtime: false,
        },
        error: null,
      };
    }
    return { data: null, error: null };
  });

  const deps = {
    createClient: () => db,
    env: makeEnv(),
    nowMs: () => NOW,
    nonceCache: cache,
  };

  // 1. Forged signature with the same nonce must fail 401 and MUST NOT poison nonceCache
  const forgedSig = await attacker.sign(DEVICE_ID, nonce, NOW);
  const forgedResp = await handleVoiceToken(
    makeRequest({ device_id: DEVICE_ID, nonce, ts_ms: NOW, signature_b64url: forgedSig }),
    deps,
  );
  assert(forgedResp.status === 401, "forged signature must return 401");
  assert((await forgedResp.json()).code === "invalid_signature", "expected invalid_signature");
  assert(cache.size === 0, "forged request poisoned nonce cache");

  // 2. Legitimate robot request with the same nonce succeeds and receives per-device quotas
  const validSig = await signer.sign(DEVICE_ID, nonce, NOW);
  const okResp = await handleVoiceToken(
    makeRequest({ device_id: DEVICE_ID, nonce, ts_ms: NOW, signature_b64url: validSig }),
    deps,
  );
  assert(okResp.status === 200, "legitimate request after forged attempt must succeed");
  const okData = await okResp.json() as Record<string, unknown>;
  const claims = await verifyDoso1Token(String(okData.token), SIGNING_SECRET);
  assert(claims.rpm === 90 && claims.daily_token_limit === 250_000 && claims.allow_realtime === false, "quotas not propagated");

  // 3. Replaying the exact same valid signed challenge is rejected with 401 nonce_replayed
  const replayResp = await handleVoiceToken(
    makeRequest({ device_id: DEVICE_ID, nonce, ts_ms: NOW, signature_b64url: validSig }),
    deps,
  );
  assert(replayResp.status === 401, "replay must return 401");
  assert((await replayResp.json()).code === "nonce_replayed", "expected nonce_replayed");
});

Deno.test("returns explicit Date header on 401 challenge_expired and rejects disabled devices", async () => {
  const signer = await createDeviceSigner();
  const nonce = "nonce-clock-0003";
  const skewedTs = NOW - 15 * 60 * 1000; // 15 minutes behind (> 5 min window)
  const sig = await signer.sign(DEVICE_ID, nonce, skewedTs);

  const db = makeRpc((name) => {
    if (name === "get_voice_device_identity") {
      return {
        data: {
          found: true,
          device_id: DEVICE_ID,
          public_key_pem: signer.publicKeyPem,
          enabled: false,
          lifecycle: "enrolled",
        },
        error: null,
      };
    }
    return { data: { found: false, device: null, command: null }, error: null };
  });

  // 1. Clock skew > 5 min -> 401 challenge_expired with Date header + server_time_ms
  const expiredResp = await handleVoiceToken(
    makeRequest({ device_id: DEVICE_ID, nonce, ts_ms: skewedTs, signature_b64url: sig }),
    { createClient: () => db, env: makeEnv(), nowMs: () => NOW, nonceCache: new Map() },
  );
  assert(expiredResp.status === 401, "expected 401 for skewed clock");
  const dateHdr = expiredResp.headers.get("date");
  assert(dateHdr === new Date(NOW).toUTCString(), `unexpected Date header: ${dateHdr}`);
  const expiredJson = await expiredResp.json() as Record<string, unknown>;
  assert(expiredJson.code === "challenge_expired" && expiredJson.server_time_ms === NOW, "missing server_time_ms");

  // 2. Disabled device -> 403 device_inactive
  const validSig = await signer.sign(DEVICE_ID, "nonce-dis-0004", NOW);
  const disResp = await handleVoiceToken(
    makeRequest({ device_id: DEVICE_ID, nonce: "nonce-dis-0004", ts_ms: NOW, signature_b64url: validSig }),
    { createClient: () => db, env: makeEnv(), nowMs: () => NOW, nonceCache: new Map() },
  );
  assert(disResp.status === 403, "expected 403 for disabled device");
  assert((await disResp.json()).code === "device_inactive", "expected device_inactive");
});
