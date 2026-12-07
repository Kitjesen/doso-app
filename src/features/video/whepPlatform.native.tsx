import { createElement, memo } from 'react';
import { fetch as expoFetch } from 'expo/fetch';
import { NativeModules, Platform, StyleSheet, View } from 'react-native';

import type { VideoRuntime, VideoStream } from './whepReceiver';

const PRIVATE_LAN_HTTP_RE = /^http:\/\/(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?::\d{1,5})?(?:\/|$)/i;

type NativeLanHttpResponse = {
  status: number;
  body: string;
  headers?: Record<string, string>;
};

type NativeLanHttpFn = (
  method: string,
  url: string,
  body: string | null,
  headers: Record<string, string> | null,
  timeoutMs: number | null,
) => Promise<NativeLanHttpResponse>;

type NativeLanHttpCancellableFn = (
  requestId: string,
  method: string,
  url: string,
  body: string | null,
  headers: Record<string, string> | null,
  timeoutMs: number | null,
) => Promise<NativeLanHttpResponse>;

type NativeLanBridge = {
  lanHttp: NativeLanHttpFn;
  lanHttpCancellable?: NativeLanHttpCancellableFn;
  cancelLanRequest?: (requestId: string) => Promise<boolean>;
};

let whepRequestSeq = 0;
let cachedLanBridge: NativeLanBridge | null | undefined;
function getAndroidLanBridge(): NativeLanBridge | null {
  if (Platform?.OS !== 'android') return null;
  if (cachedLanBridge !== undefined) return cachedLanBridge;
  try {
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: (name: string) => {
        lanHttp?: NativeLanHttpFn;
        lanHttpCancellable?: NativeLanHttpCancellableFn;
        cancelLanRequest?: (requestId: string) => Promise<boolean>;
      } | null;
    };
    const mod = core.requireOptionalNativeModule?.('DosoFirmwareCache');
    cachedLanBridge = typeof mod?.lanHttp === 'function'
      ? {
        lanHttp: mod.lanHttp.bind(mod),
        lanHttpCancellable: typeof mod.lanHttpCancellable === 'function' ? mod.lanHttpCancellable.bind(mod) : undefined,
        cancelLanRequest: typeof mod.cancelLanRequest === 'function' ? mod.cancelLanRequest.bind(mod) : undefined,
      }
      : null;
  } catch {
    cachedLanBridge = null;
  }
  return cachedLanBridge;
}

function normalizeHeaders(raw?: RequestInit['headers']): Record<string, string> | null {
  if (!raw) return null;
  const out: Record<string, string> = {};
  if (typeof (raw as Headers).forEach === 'function') {
    (raw as Headers).forEach((value, key) => { out[key] = value; });
  } else if (Array.isArray(raw)) {
    for (const [key, value] of raw) out[key] = value;
  } else {
    for (const [key, value] of Object.entries(raw)) {
      if (value !== undefined) out[key] = String(value);
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

// On Android with 4G/5G enabled + internetless robot hotspot (connected via system Wi-Fi),
// default OkHttp routes private LAN HTTP over cellular; route private HTTP via Wi-Fi-bound
// DosoFirmwareCache.lanHttp when available while preserving strict expo/fetch everywhere else.
async function nativeWhepFetch(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const bridge = PRIVATE_LAN_HTTP_RE.test(url) ? getAndroidLanBridge() : null;
  if (!bridge) {
    return (expoFetch as unknown as typeof fetch)(input, init);
  }
  const signal = init?.signal ?? undefined;
  if (signal?.aborted) throw createAbortError();
  const method = (init?.method ?? 'GET').toUpperCase();
  const body = typeof init?.body === 'string' ? init.body : null;
  const headers = normalizeHeaders(init?.headers);
  const timeoutMs = method === 'POST' ? 40_000 : method === 'DELETE' ? 3_000 : 5_000;
  const requestId = bridge.lanHttpCancellable && bridge.cancelLanRequest
    ? `whep-${Date.now()}-${++whepRequestSeq}`
    : null;
  let onAbort: (() => void) | null = null;
  const result = await new Promise<NativeLanHttpResponse>((resolve, reject) => {
    if (signal) {
      onAbort = () => {
        if (requestId) {
          void bridge.cancelLanRequest?.(requestId).catch(() => undefined);
        }
        reject(createAbortError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const call = requestId && bridge.lanHttpCancellable
      ? bridge.lanHttpCancellable(requestId, method, url, body, headers, timeoutMs)
      : bridge.lanHttp(method, url, body, headers, timeoutMs);
    call.then(resolve, reject);
  }).finally(() => {
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  });
  const responseHeaders = new Map<string, string>();
  if (result.headers && typeof result.headers === 'object') {
    for (const [key, value] of Object.entries(result.headers)) {
      responseHeaders.set(key.toLowerCase(), String(value));
    }
  }
  const text = typeof result.body === 'string' ? result.body : '';
  return {
    ok: result.status >= 200 && result.status < 300,
    status: result.status,
    headers: {
      get(name: string) { return responseHeaders.get(name.toLowerCase()) ?? null; },
    },
    async text() { return text; },
    async json() { return JSON.parse(text); },
  } as unknown as Response;
}

// Existing installations can open control before a new native binary is installed.
function nativeRtc(): typeof import('react-native-webrtc') | null {
  if (!NativeModules.WebRTCModule) return null;
  try { return require('react-native-webrtc') as typeof import('react-native-webrtc'); } catch { return null; }
}

export function videoRuntime(): VideoRuntime | null {
  const rtc = nativeRtc();
  if (!rtc) return null;
  return {
    // Expo fetch disables redirects in the native HTTP client; RN's legacy fetch cannot guarantee this.
    fetch: nativeWhepFetch as unknown as typeof fetch,
    createPeer: configuration => new rtc.RTCPeerConnection(configuration) as unknown as ReturnType<VideoRuntime['createPeer']>,
    makeStream: track => new rtc.MediaStream([track as import('react-native-webrtc').MediaStreamTrack]),
    now: () => performance.now(), setTimeout, clearTimeout,
  };
}

export const VideoPlayer = memo(function VideoPlayer({ stream, rotation, zOrder = 0 }: { stream: VideoStream; rotation: number; zOrder?: number }) {
  const rtc = nativeRtc();
  return createElement(View, { style: [{ flex: 1, height: '100%', width: '100%' }, { backgroundColor: '#000', overflow: 'hidden' }] },
    rtc && stream.toURL ? createElement(rtc.RTCView, { streamURL: stream.toURL(), objectFit: 'cover', mirror: false,
      style: [StyleSheet.absoluteFill, { height: '100%', width: '100%' }, rotation ? { transform: [{ rotate: `${rotation}deg` }] } : null], zOrder, testID: 'whep-native-player' }) : null);
});
