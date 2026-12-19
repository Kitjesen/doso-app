import { createElement, memo, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import {
  compressLingtuPointCloudFlat,
  type LingtuMapPointCloud,
} from '../services/lingtuControl';

export type PointCloudInteractionMode = 'measure' | 'navigate' | 'relocalize';

export type PointCloudViewportMode = 'full' | 'mini';

export type PointCloudPaletteMode = 'dark' | 'daylight';

export type PointCloudLiveScanPoint = Readonly<{
  x: number;
  y: number;
  z?: number;
}>;

export type PointCloudGlassWall = Readonly<{
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}>;

export type PointCloudPathOverlay = Readonly<{
  points: readonly Readonly<{ x: number; y: number; z?: number | null }>[];
  localPoints?: readonly Readonly<{ x: number; y: number; z?: number | null }>[];
  mode: 'preview' | 'active';
}>;

export type PointCloudGoalMarker = Readonly<{
  x: number;
  y: number;
  z?: number | null;
  yaw?: number | null;
}>;

export type PointCloudNoGoZone = Readonly<{
  id: string;
  name?: string;
  points: readonly Readonly<{ x: number; y: number }>[];
}>;

export type PointCloudPoiMarker = Readonly<{
  id: string;
  name: string;
  x: number;
  y: number;
  z?: number | null;
}>;

export type PointCloudRouteWaypoint = Readonly<{
  id: string;
  x: number;
  y: number;
  z?: number | null;
  label?: string;
  passThrough?: boolean;
  dwellS?: number;
  blocked?: boolean;
  completed?: boolean;
}>;

export type PointCloudDirectedExploreTarget = Readonly<{
  x: number;
  y: number;
  z?: number | null;
}>;

export type PointCloudFocusTarget = Readonly<{
  x: number;
  y: number;
  z?: number | null;
  token: number;
}>;

export type RelocalizePoseTarget = Readonly<{
  x: number;
  y: number;
  z: number;
  yaw: number;
}>;

export type PointCloudRobotPose = Readonly<{
  x: number;
  y: number;
  z?: number | null;
  yaw?: number | null;
}>;

export type PickedPointCloudTarget = Readonly<{
  x: number;
  y: number;
  z: number;
  distanceFromRobotM: number | null;
  tapId?: number;
}>;

export type PointCloudMapViewProps = Readonly<{
  pointCloud: LingtuMapPointCloud;
  robotPose?: PointCloudRobotPose | null;
  cameraPreset?: 'iso' | 'top';
  zoomLevel?: number;
  resetToken?: number;
  clearPickedToken?: number;
  backgroundColor?: string;
  /** Shifts optical projection center right so a docked left drawer never hides the map center. */
  viewportInsetLeft?: number;
  interactionMode?: PointCloudInteractionMode;
  plannedPath?: PointCloudPathOverlay | null;
  goalMarker?: PointCloudGoalMarker | null;
  noGoZones?: readonly PointCloudNoGoZone[];
  pois?: readonly PointCloudPoiMarker[];
  routeWaypoints?: readonly PointCloudRouteWaypoint[];
  activeWaypointIndex?: number | null;
  directedExploreTarget?: PointCloudDirectedExploreTarget | null;
  draftNoGoCorners?: readonly Readonly<{ x: number; y: number; z?: number | null }>[];
  followRobot?: boolean;
  focusTarget?: PointCloudFocusTarget | null;
  relocalizePose?: RelocalizePoseTarget | null;
  onPickPoint?: (picked: PickedPointCloudTarget | null) => void;
  onRelocalizePoseChange?: (pose: RelocalizePoseTarget | null) => void;
  onUserPan?: () => void;
  onRenderFailed?: (reason: string) => void;
  viewportMode?: 'full' | 'mini';
  paletteMode?: 'dark' | 'daylight';
  zSliceRange?: readonly [number, number] | null;
  liveScanPoints?: readonly { x: number; y: number; z?: number }[];
  glassWalls?: readonly { x1: number; y1: number; x2: number; y2: number }[];
}>;

type WebViewHandle = {
  injectJavaScript?: (script: string) => void;
};

type WebViewComponent = ComponentType<Record<string, unknown>>;

let cachedWebView: WebViewComponent | null | undefined;
function getNativeWebView(): WebViewComponent | null {
  if (cachedWebView !== undefined) return cachedWebView;
  try {
    const mod = require('react-native-webview') as { WebView?: WebViewComponent; default?: WebViewComponent };
    cachedWebView = mod.WebView ?? mod.default ?? null;
  } catch {
    cachedWebView = null;
  }
  return cachedWebView;
}

/**
 * Compact quantized 3D point cloud payload:
 * - Coordinates are voxel-compressed and quantized as 5 cm integers (scale = 20),
 *   cutting WebView IPC & RAM by ~75% vs raw float JSON.
 * - Each point stores 4 integers: [qx, qy, qz, elevByte(0..255)].
 */
export type PackedCloudScene = Readonly<{
  scale: number;
  cx: number;
  cy: number;
  floorZ: number;
  /** Interleaved integers [qx, qy, qz, elevByte(0..255), ...] */
  packed: readonly number[] | Int16Array | Int32Array;
  pointCount: number;
  rawCount: number;
  voxelSizeM: number | null;
  radius: number;
  gridHalf: number;
  gridStep: number;
  robot: Readonly<{ x: number; y: number; z: number; groundZ?: number | null; yaw: number | null }> | null;
}>;

const QUANT_SCALE = 20; // 0.05m integer step
const MINI_VIEWPORT_FRAME_INTERVAL_MS = 67; // ~15 Hz light rendering throttle for mini map
const MAX_LIVE_SCAN_POINTS = 600;

export function resolvePointCloudBackgroundColor(
  paletteMode: PointCloudPaletteMode = 'dark',
  explicitBackgroundColor?: string,
): string {
  if (typeof explicitBackgroundColor === 'string' && explicitBackgroundColor.trim().length > 0) {
    return explicitBackgroundColor;
  }
  return paletteMode === 'daylight' ? '#EAEEF2' : '#000000';
}

export function normalizeZSliceRange(
  zSliceRange?: readonly [number, number] | null,
): readonly [number, number] | null {
  if (!zSliceRange || zSliceRange.length < 2) return null;
  const a = zSliceRange[0];
  const b = zSliceRange[1];
  if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b)) {
    return null;
  }
  return a <= b ? [a, b] : [b, a];
}

export function isPointInZSlice(
  worldZ: number,
  zSliceRange?: readonly [number, number] | null,
): boolean {
  const norm = normalizeZSliceRange(zSliceRange);
  if (!norm) return true;
  return worldZ >= norm[0] && worldZ <= norm[1];
}

export function resolveSinglePointerDragMode(
  cameraPreset: 'iso' | 'top',
  options?: Readonly<{
    secondaryButton?: boolean;
    shiftKey?: boolean;
    interactionMode?: PointCloudInteractionMode;
  }>,
): 'pan' | 'orbit' | 'relocalize' {
  if (options?.interactionMode === 'relocalize' && !options.secondaryButton && !options.shiftKey) {
    return 'relocalize';
  }
  if (cameraPreset === 'top' || options?.secondaryButton || options?.shiftKey) {
    return 'pan';
  }
  return 'orbit';
}

export function sampleElevationRgb(
  tRaw: number,
  paletteMode: PointCloudPaletteMode = 'dark',
): [number, number, number] {
  const t = Math.max(0, Math.min(1, tRaw));
  // Dark: zero-blue LiDAR elevation palette on pure black #000000 (#474747 -> #34D399 -> #F5E8CC -> #F59E0B)
  // Daylight: high-contrast dark tones on anti-glare slate #EAEEF2 (#475569 -> #047857 -> #B45309 -> #DC2626)
  const stops: readonly [number, number, number, number][] = paletteMode === 'daylight'
    ? [
        [0.0, 0.278, 0.333, 0.412],
        [0.36, 0.016, 0.471, 0.341],
        [0.72, 0.706, 0.325, 0.035],
        [1.0, 0.863, 0.149, 0.149],
      ]
    : [
        [0.0, 0.28, 0.28, 0.28],
        [0.36, 0.20, 0.83, 0.60],
        [0.72, 0.96, 0.91, 0.80],
        [1.0, 0.96, 0.62, 0.04],
      ];
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t <= b[0] || i === stops.length - 2) {
      const f = b[0] > a[0] ? Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0]))) : 0;
      return [
        a[1] + (b[1] - a[1]) * f,
        a[2] + (b[2] - a[2]) * f,
        a[3] + (b[3] - a[3]) * f,
      ];
    }
  }
  return paletteMode === 'daylight' ? [0.016, 0.471, 0.341] : [0.20, 0.85, 0.62];
}

export function packPointCloudScene(
  pointCloud: LingtuMapPointCloud,
  robotPose?: PointCloudRobotPose | null,
  maxPoints = 8_500,
): PackedCloudScene {
  const flat = compressLingtuPointCloudFlat(pointCloud, maxPoints);
  const coords = flat.coords;
  const count = flat.count;
  const { minX, maxX, minY, maxY, minZ, maxZ } = pointCloud.bounds;
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;

  const zStep = Math.max(1, Math.floor(count / 500));
  const zSampleCount = count > 0 ? Math.ceil(count / zStep) : 0;
  const zSample = new Float32Array(zSampleCount);
  let zs = 0;
  for (let i = 0; i < count; i += zStep) {
    zSample[zs++] = coords[i * 3 + 2];
  }
  zSample.sort();
  const zLo = zs > 0 ? zSample[Math.floor(zs * 0.05)] : minZ;
  const zHiRaw = zs > 0 ? zSample[Math.min(zs - 1, Math.floor(zs * 0.95))] : maxZ;
  const zSpan = Math.max(0.4, zHiRaw - zLo);
  const invZSpan255 = 255 / zSpan;
  const floorZ = zLo;

  const useInt16Directly =
    (maxX - minX) * 0.5 * QUANT_SCALE < 32_700
    && (maxY - minY) * 0.5 * QUANT_SCALE < 32_700
    && Math.max(Math.abs(maxZ - floorZ), Math.abs(minZ - floorZ)) * QUANT_SCALE < 32_700;
  let packed16: Int16Array | null = useInt16Directly ? new Int16Array(count * 4) : null;
  let packed32: Int32Array | null = useInt16Directly ? null : new Int32Array(count * 4);
  let maxDistSq = 1;
  for (let i = 0, ci = 0, off = 0; i < count; i += 1, ci += 3, off += 4) {
    const x = coords[ci] - cx;
    const y = coords[ci + 1] - cy;
    const pz = coords[ci + 2];
    const z = pz - floorZ;
    const dSq = x * x + y * y + z * z;
    if (dSq > maxDistSq) maxDistSq = dSq;
    let elev = Math.round((pz - zLo) * invZSpan255);
    if (elev < 0) elev = 0;
    else if (elev > 255) elev = 255;
    const qx = Math.round(x * QUANT_SCALE);
    const qy = Math.round(y * QUANT_SCALE);
    const qz = Math.round(z * QUANT_SCALE);
    if (packed16 !== null) {
      if (
        ((qx + 32_767) >>> 0) > 65_534
        || ((qy + 32_767) >>> 0) > 65_534
        || ((qz + 32_767) >>> 0) > 65_534
      ) {
        // Stale-bounds outlier overflowed Int16: promote cleanly to Int32Array.
        packed32 = new Int32Array(count * 4);
        for (let k = 0; k < off; k += 1) packed32[k] = packed16[k];
        packed16 = null;
        packed32[off] = qx;
        packed32[off + 1] = qy;
        packed32[off + 2] = qz;
        packed32[off + 3] = elev;
      } else {
        packed16[off] = qx;
        packed16[off + 1] = qy;
        packed16[off + 2] = qz;
        packed16[off + 3] = elev;
      }
    } else {
      packed32![off] = qx;
      packed32![off + 1] = qy;
      packed32![off + 2] = qz;
      packed32![off + 3] = elev;
    }
  }
  const packed: Int16Array | Int32Array = packed16 ?? packed32!;

  const halfExtent = Math.max(3, Math.ceil(Math.max(maxX - minX, maxY - minY) * 0.6));
  const radius = count === 0 ? Math.max(2.5, halfExtent * 0.85) : Math.max(2.5, Math.sqrt(maxDistSq));
  const gridStep = halfExtent > 40 ? 5 : halfExtent > 16 ? 2 : 1;
  const gridHalf = Math.ceil(halfExtent / gridStep) * gridStep;

  let robot: PackedCloudScene['robot'] = null;
  if (robotPose && Number.isFinite(robotPose.x) && Number.isFinite(robotPose.y)) {
    const hasValidRobotZ = typeof robotPose.z === 'number' && Number.isFinite(robotPose.z);
    const rz = (hasValidRobotZ ? robotPose.z! : floorZ) - floorZ + 0.18;
    robot = {
      x: (Math.round((robotPose.x - cx) * 1000) * 0.001) || 0,
      y: (Math.round((robotPose.y - cy) * 1000) * 0.001) || 0,
      z: (Math.round(rz * 1000) * 0.001) || 0,
      groundZ: hasValidRobotZ ? ((Math.round((robotPose.z! - floorZ) * 1000) * 0.001) || 0) : null,
      yaw: typeof robotPose.yaw === 'number' && Number.isFinite(robotPose.yaw) ? robotPose.yaw : null,
    };
  }

  return {
    scale: QUANT_SCALE,
    cx: (Math.round(cx * 1000) * 0.001) || 0,
    cy: (Math.round(cy * 1000) * 0.001) || 0,
    floorZ: (Math.round(floorZ * 1000) * 0.001) || 0,
    packed,
    pointCount: count,
    rawCount: flat.rawCount,
    voxelSizeM: flat.voxelSizeM,
    radius: (Math.round(radius * 100) * 0.01) || 0,
    gridHalf,
    gridStep,
    robot,
  };
}

const ELEVATION_RGB_LUT = (() => {
  const lut = new Float32Array(256 * 3);
  for (let i = 0; i < 256; i += 1) {
    const [r, g, b] = sampleElevationRgb(i / 255, 'dark');
    lut[i * 3] = r;
    lut[i * 3 + 1] = g;
    lut[i * 3 + 2] = b;
  }
  return lut;
})();

const ELEVATION_RGBA_LUT: readonly string[] = (() => {
  const lut: string[] = new Array(256);
  for (let i = 0; i < 256; i += 1) {
    const r = Math.round(ELEVATION_RGB_LUT[i * 3] * 255);
    const g = Math.round(ELEVATION_RGB_LUT[i * 3 + 1] * 255);
    const b = Math.round(ELEVATION_RGB_LUT[i * 3 + 2] * 255);
    lut[i] = `rgba(${r},${g},${b},0.93)`;
  }
  return lut;
})();

const DAYLIGHT_ELEVATION_RGB_LUT = (() => {
  const lut = new Float32Array(256 * 3);
  for (let i = 0; i < 256; i += 1) {
    const [r, g, b] = sampleElevationRgb(i / 255, 'daylight');
    lut[i * 3] = r;
    lut[i * 3 + 1] = g;
    lut[i * 3 + 2] = b;
  }
  return lut;
})();

const DAYLIGHT_ELEVATION_RGBA_LUT: readonly string[] = (() => {
  const lut: string[] = new Array(256);
  for (let i = 0; i < 256; i += 1) {
    const r = Math.round(DAYLIGHT_ELEVATION_RGB_LUT[i * 3] * 255);
    const g = Math.round(DAYLIGHT_ELEVATION_RGB_LUT[i * 3 + 1] * 255);
    const b = Math.round(DAYLIGHT_ELEVATION_RGB_LUT[i * 3 + 2] * 255);
    lut[i] = `rgba(${r},${g},${b},0.96)`;
  }
  return lut;
})();

const PNG_BASE64_CODES = (() => {
  const s = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const codes = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) codes[i] = s.charCodeAt(i);
  return codes;
})();

const MAX_RETAINED_B64_SCRATCH = 131_072; // 128 KB cap
let b64Scratch = new Uint8Array(0);
const utf8AsciiDecoder = typeof TextDecoder === 'function' ? new TextDecoder('utf-8') : null;

function bytesToBase64(bytes: Uint8Array, byteLen = bytes.length): string {
  const len = byteLen;
  if (len === 0) return '';
  const NativeBuffer = (globalThis as { Buffer?: { from: (b: ArrayBufferLike, o: number, l: number) => { toString: (enc: string) => string } } }).Buffer;
  if (NativeBuffer && typeof NativeBuffer.from === 'function') {
    return NativeBuffer.from(bytes.buffer, bytes.byteOffset, len).toString('base64');
  }
  const outLen = ((len + 2) / 3 | 0) * 4;
  let outCodes: Uint8Array;
  if (outLen <= MAX_RETAINED_B64_SCRATCH) {
    if (b64Scratch.length < outLen) {
      b64Scratch = new Uint8Array(Math.min(MAX_RETAINED_B64_SCRATCH, Math.max(outLen, 16_384)));
    }
    outCodes = b64Scratch;
  } else {
    outCodes = new Uint8Array(outLen);
  }
  const tbl = PNG_BASE64_CODES;
  let o = 0;
  let i = 0;
  const fullEnd = len - (len % 3);
  while (i < fullEnd) {
    const triple = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    outCodes[o] = tbl[(triple >>> 18) & 63];
    outCodes[o + 1] = tbl[(triple >>> 12) & 63];
    outCodes[o + 2] = tbl[(triple >>> 6) & 63];
    outCodes[o + 3] = tbl[triple & 63];
    i += 3;
    o += 4;
  }
  const rem = len - fullEnd;
  if (rem === 1) {
    const b0 = bytes[i];
    outCodes[o] = tbl[b0 >>> 2];
    outCodes[o + 1] = tbl[(b0 & 3) << 4];
    outCodes[o + 2] = 61;
    outCodes[o + 3] = 61;
  } else if (rem === 2) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    outCodes[o] = tbl[b0 >>> 2];
    outCodes[o + 1] = tbl[((b0 & 3) << 4) | (b1 >>> 4)];
    outCodes[o + 2] = tbl[(b1 & 15) << 2];
    outCodes[o + 3] = 61;
  }
  if (utf8AsciiDecoder) {
    return utf8AsciiDecoder.decode(outCodes.subarray(0, outLen));
  }
  const CHUNK = 8192;
  if (outLen <= CHUNK) {
    return String.fromCharCode.apply(null, outCodes.subarray(0, outLen) as unknown as number[]);
  }
  const parts: string[] = [];
  for (let p = 0; p < outLen; p += CHUNK) {
    parts.push(String.fromCharCode.apply(null, outCodes.subarray(p, Math.min(outLen, p + CHUNK)) as unknown as number[]));
  }
  return parts.join('');
}

// Slice-by-4 CRC32 tables: processes 4 bytes per iteration (~3x faster than byte-at-a-time).
const [CRC32_T0, CRC32_T1, CRC32_T2, CRC32_T3] = (() => {
  const t0 = new Uint32Array(256);
  const t1 = new Uint32Array(256);
  const t2 = new Uint32Array(256);
  const t3 = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t0[n] = c >>> 0;
  }
  for (let n = 0; n < 256; n += 1) {
    const c1 = t0[t0[n] & 0xff] ^ (t0[n] >>> 8);
    const c2 = t0[c1 & 0xff] ^ (c1 >>> 8);
    const c3 = t0[c2 & 0xff] ^ (c2 >>> 8);
    t1[n] = c1 >>> 0;
    t2[n] = c2 >>> 0;
    t3[n] = c3 >>> 0;
  }
  return [t0, t1, t2, t3] as const;
})();

function crc32Range(buf: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  const t0 = CRC32_T0;
  const t1 = CRC32_T1;
  const t2 = CRC32_T2;
  const t3 = CRC32_T3;
  let i = start;
  const end4 = end - 3;
  while (i < end4) {
    crc ^= buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16) | (buf[i + 3] << 24);
    crc = t3[crc & 0xff] ^ t2[(crc >>> 8) & 0xff] ^ t1[(crc >>> 16) & 0xff] ^ t0[crc >>> 24];
    i += 4;
  }
  while (i < end) {
    crc = t0[(crc ^ buf[i++]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function writePngChunkInto(
  dst: Uint8Array,
  offset: number,
  t0: number,
  t1: number,
  t2: number,
  t3: number,
  dataLen: number,
): number {
  writeU32BE(dst, offset, dataLen);
  dst[offset + 4] = t0;
  dst[offset + 5] = t1;
  dst[offset + 6] = t2;
  dst[offset + 7] = t3;
  const crc = crc32Range(dst, offset + 4, offset + 8 + dataLen);
  writeU32BE(dst, offset + 8 + dataLen, crc);
  return offset + 12 + dataLen;
}

const THUMB_PALETTE_RGB = (() => {
  const pal = new Uint8Array(65 * 3);
  pal[0] = 0;
  pal[1] = 0;
  pal[2] = 0;
  for (let i = 1; i <= 64; i += 1) {
    const [r, g, b] = sampleElevationRgb((i - 1) / 63);
    pal[i * 3] = Math.round(r * 255);
    pal[i * 3 + 1] = Math.round(g * 255);
    pal[i * 3 + 2] = Math.round(b * 255);
  }
  return pal;
})();

// Pre-encoded static PNG PLTE + tRNS chunks and IEND chunk (zero runtime CRC recomputation).
const THUMB_PLTE_TRNS_CHUNK = (() => {
  const palLen = THUMB_PALETTE_RGB.length;
  const out = new Uint8Array((12 + palLen) + (12 + 1));
  out.set(THUMB_PALETTE_RGB, 8);
  const next = writePngChunkInto(out, 0, 80, 76, 84, 69, palLen);
  out[next + 8] = 0;
  writePngChunkInto(out, next, 116, 82, 78, 83, 1);
  return out;
})();

const PNG_IEND_CHUNK = (() => {
  const out = new Uint8Array(12);
  writePngChunkInto(out, 0, 73, 69, 78, 68, 0);
  return out;
})();

// RFC 1951 §3.2.6 fixed Huffman tables for ultra-fast zero-RLE PNG DEFLATE encoding.
// Cuts transparent 3D point cloud thumbnail size by 4x-6x (and CRC32/Base64 work by 4x-6x).
const [DEFLATE_LIT_CODE, DEFLATE_LIT_BITS, DEFLATE_MATCH_CODE, DEFLATE_MATCH_BITS] = (() => {
  const rev = (v: number, n: number): number => {
    let r = 0;
    for (let i = 0; i < n; i += 1) r = (r << 1) | ((v >>> i) & 1);
    return r;
  };
  const litCode = new Uint16Array(256);
  const litBits = new Uint8Array(256);
  for (let i = 0; i <= 143; i += 1) { litCode[i] = rev(0x30 + i, 8); litBits[i] = 8; }
  for (let i = 144; i <= 255; i += 1) { litCode[i] = rev(0x190 + (i - 144), 9); litBits[i] = 9; }

  const lenBase = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const lenExtra = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const matchCode = new Uint32Array(259);
  const matchBits = new Uint8Array(259);
  for (let si = 0; si < lenBase.length; si += 1) {
    const sym = 257 + si;
    const hBits = sym <= 279 ? 7 : 8;
    const hCode = sym <= 279 ? rev(sym - 256, 7) : rev(0xc0 + (sym - 280), 8);
    const extraBits = lenExtra[si];
    const base = lenBase[si];
    const nextBase = si + 1 < lenBase.length ? lenBase[si + 1] : 259;
    for (let len = base; len < nextBase && len <= 258; len += 1) {
      // LSB-first bit order: length Huffman code + extra bits + 5 zero bits (fixed distance 1).
      matchCode[len] = hCode | ((len - base) << hBits);
      matchBits[len] = hBits + extraBits + 5;
    }
  }
  return [litCode, litBits, matchCode, matchBits] as const;
})();

let pngScratch = new Uint8Array(0);
let thumbIndicesScratch = new Uint8Array(0);
let thumbZBufScratch = new Float32Array(0);

function encodeIndexedPngDataUri(
  width: number,
  height: number,
  indices: Uint8Array,
): string {
  const rawLen = (width + 1) * height;
  // Worst-case RFC 1951 fixed Huffman block is 9 bits/byte + 2-byte zlib header + 4-byte Adler-32.
  const maxZlibLen = 2 + ((rawLen * 9 + 23) >>> 3) + 4;
  const staticMidLen = THUMB_PLTE_TRNS_CHUNK.length;
  const maxTotalLen = 8 + 25 + staticMidLen + (12 + maxZlibLen) + 12;
  if (pngScratch.length < maxTotalLen) {
    pngScratch = new Uint8Array(Math.max(maxTotalLen, pngScratch.length * 2, 49_152));
  }
  const png = pngScratch;

  // PNG signature
  png[0] = 137; png[1] = 80; png[2] = 78; png[3] = 71;
  png[4] = 13;  png[5] = 10; png[6] = 26; png[7] = 10;
  let off = 8;

  // IHDR (13 bytes)
  writeU32BE(png, off + 8, width);
  writeU32BE(png, off + 12, height);
  png[off + 16] = 8;
  png[off + 17] = 3;
  png[off + 18] = 0;
  png[off + 19] = 0;
  png[off + 20] = 0;
  off = writePngChunkInto(png, off, 73, 72, 68, 82, 13);

  // Precomputed PLTE + tRNS
  png.set(THUMB_PLTE_TRNS_CHUNK, off);
  off += staticMidLen;

  // IDAT: single-pass RFC 1951 Fixed-Huffman Zero-RLE deflate + deferred-modulo Adler-32.
  const idatOff = off;
  const zlibStart = idatOff + 8;
  let zp = zlibStart;
  png[zp++] = 0x78;
  png[zp++] = 0x01;

  const litCode = DEFLATE_LIT_CODE;
  const litBits = DEFLATE_LIT_BITS;
  const matchCode = DEFLATE_MATCH_CODE;
  const matchBits = DEFLATE_MATCH_BITS;
  const zeroLit = litCode[0];

  // BFINAL=1, BTYPE=01 (fixed Huffman) => 0b011 = 3
  let bitBuf = 3;
  let bitCnt = 3;
  let s1 = 1;
  let s2 = 0;
  let adlerCtr = 0;
  let zeroRun = 0;

  for (let y = 0; y < height; y += 1) {
    // Scanline filter byte 0 (None)
    s2 += s1;
    adlerCtr += 1;
    zeroRun += 1;

    const rowBase = y * width;
    for (let x = 0; x < width; x += 1) {
      const v = indices[rowBase + x];
      s1 += v;
      s2 += s1;
      if (++adlerCtr >= 5552) {
        s1 %= 65521;
        s2 %= 65521;
        adlerCtr = 0;
      }
      if (v === 0) {
        zeroRun += 1;
      } else {
        if (zeroRun > 0) {
          bitBuf |= zeroLit << bitCnt;
          bitCnt += 8;
          while (bitCnt >= 8) { png[zp++] = bitBuf & 0xff; bitBuf >>>= 8; bitCnt -= 8; }
          let rem = zeroRun - 1;
          while (rem >= 3) {
            const chunk = rem > 258 ? 258 : rem;
            bitBuf |= matchCode[chunk] << bitCnt;
            bitCnt += matchBits[chunk];
            while (bitCnt >= 8) { png[zp++] = bitBuf & 0xff; bitBuf >>>= 8; bitCnt -= 8; }
            rem -= chunk;
          }
          while (rem > 0) {
            bitBuf |= zeroLit << bitCnt;
            bitCnt += 8;
            while (bitCnt >= 8) { png[zp++] = bitBuf & 0xff; bitBuf >>>= 8; bitCnt -= 8; }
            rem -= 1;
          }
          zeroRun = 0;
        }
        bitBuf |= litCode[v] << bitCnt;
        bitCnt += litBits[v];
        while (bitCnt >= 8) { png[zp++] = bitBuf & 0xff; bitBuf >>>= 8; bitCnt -= 8; }
      }
    }
  }

  if (zeroRun > 0) {
    bitBuf |= zeroLit << bitCnt;
    bitCnt += 8;
    while (bitCnt >= 8) { png[zp++] = bitBuf & 0xff; bitBuf >>>= 8; bitCnt -= 8; }
    let rem = zeroRun - 1;
    while (rem >= 3) {
      const chunk = rem > 258 ? 258 : rem;
      bitBuf |= matchCode[chunk] << bitCnt;
      bitCnt += matchBits[chunk];
      while (bitCnt >= 8) { png[zp++] = bitBuf & 0xff; bitBuf >>>= 8; bitCnt -= 8; }
      rem -= chunk;
    }
    while (rem > 0) {
      bitBuf |= zeroLit << bitCnt;
      bitCnt += 8;
      while (bitCnt >= 8) { png[zp++] = bitBuf & 0xff; bitBuf >>>= 8; bitCnt -= 8; }
      rem -= 1;
    }
  }

  // End-of-block symbol 256 (7 zero bits) + flush trailing partial byte
  bitCnt += 7;
  while (bitCnt >= 8) { png[zp++] = bitBuf & 0xff; bitBuf >>>= 8; bitCnt -= 8; }
  if (bitCnt > 0) { png[zp++] = bitBuf & 0xff; }

  s1 %= 65521;
  s2 %= 65521;
  writeU32BE(png, zp, ((s2 << 16) | s1) >>> 0);
  zp += 4;

  const zlibLen = zp - zlibStart;
  off = writePngChunkInto(png, idatOff, 73, 68, 65, 84, zlibLen);

  // Precomputed IEND
  png.set(PNG_IEND_CHUNK, off);
  const totalLen = off + 12;

  return `data:image/png;base64,${bytesToBase64(png, totalLen)}`;
}

const thumbZHistScratch = new Uint32Array(256);

/**
 * Pure-TS isometric 3D point cloud thumbnail rasterizer -> transparent PNG data URI.
 * Zero-loss spatial fidelity:
 * - For clouds <= 12,000 points (including pre-compressed 8.5k map previews): projects 100%
 *   of all input points directly with zero striding.
 * - For raw > 12,000-point scans: runs our 1-pass exact 3D voxel centroid engine (preserving
 *   100% of thin pillars/walls with denoised centroids, zero raw striding) and projects 100%
 *   of the resulting ~8,500 denoised centroids via 1-pixel Z-buffer + reverse 2x2 min-Z dilation.
 */
export function renderPointCloudThumbnailDataUri(
  pointCloud: LingtuMapPointCloud,
  options?: Readonly<{ width?: number; height?: number; yaw?: number; pitch?: number }>,
): string {
  const width = Math.max(64, Math.min(320, Math.round(options?.width ?? 240)));
  const height = Math.max(48, Math.min(220, Math.round(options?.height ?? 144)));
  const pts = pointCloud.points;
  let rawN = pts.length;
  let packedCoords: Float64Array | Float32Array | null =
    pointCloud.packedCoords && pointCloud.packedCoords.length >= rawN * 3
      ? pointCloud.packedCoords
      : null;
  if (rawN > 12_000) {
    const denoised = compressLingtuPointCloudFlat(pointCloud, 8_500);
    packedCoords = denoised.coords;
    rawN = denoised.count;
  }
  const { minX, maxX, minY, maxY, minZ, maxZ } = pointCloud.bounds;
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;

  // Exact O(N) 256-bin Z histogram across 100% of points for 5th/95th elevation percentiles.
  let zLo = minZ;
  let zHiRaw = maxZ;
  if (rawN > 0) {
    const zRange = maxZ - minZ;
    if (zRange > 1e-6) {
      thumbZHistScratch.fill(0);
      const invZ255 = 255 / zRange;
      if (packedCoords) {
        const oEnd = rawN * 3;
        for (let o = 2; o < oEnd; o += 3) {
          let b = ((packedCoords[o] - minZ) * invZ255) | 0;
          if (b < 0) b = 0;
          else if (b > 255) b = 255;
          thumbZHistScratch[b] += 1;
        }
      } else {
        for (let i = 0; i < rawN; i += 1) {
          let b = ((pts[i][2] - minZ) * invZ255) | 0;
          if (b < 0) b = 0;
          else if (b > 255) b = 255;
          thumbZHistScratch[b] += 1;
        }
      }
      const loTarget = Math.max(1, (rawN * 0.05) | 0);
      const hiTarget = Math.max(1, (rawN * 0.95) | 0);
      let acc = 0;
      let loBin = -1;
      let hiBin = 255;
      for (let b = 0; b < 256; b += 1) {
        acc += thumbZHistScratch[b];
        if (loBin < 0 && acc >= loTarget) loBin = b;
        if (acc >= hiTarget) {
          hiBin = b;
          break;
        }
      }
      zLo = minZ + ((loBin < 0 ? 0 : loBin) / 255) * zRange;
      zHiRaw = minZ + (hiBin / 255) * zRange;
    }
  }
  const zSpan = Math.max(0.4, zHiRaw - zLo);
  const invZSpan63 = 63 / zSpan;
  const floorZ = zLo;

  const halfX = (maxX - minX) * 0.5;
  const halfY = (maxY - minY) * 0.5;
  const spanZAboveFloor = Math.max(0, maxZ - floorZ);
  const radius = Math.max(2.5, Math.sqrt(halfX * halfX + halfY * halfY + spanZAboveFloor * spanZAboveFloor));

  const pxCount = width * height;
  if (thumbIndicesScratch.length < pxCount) {
    thumbIndicesScratch = new Uint8Array(pxCount);
    thumbZBufScratch = new Float32Array(pxCount);
  }
  const indices = thumbIndicesScratch.subarray(0, pxCount);
  const zBuf = thumbZBufScratch.subarray(0, pxCount);
  indices.fill(0);
  zBuf.fill(Infinity);

  const yaw = options?.yaw ?? -0.58;
  const pitch = options?.pitch ?? 0.74;
  const sy = Math.sin(yaw);
  const cyYaw = Math.cos(yaw);
  const sp = Math.sin(pitch);
  const cp = Math.cos(pitch);
  const dist = Math.max(2.5, radius * 1.72);
  const focal = Math.min(width, height) * (width === height ? 1.18 : 1.12);
  const midX = width * 0.5;
  const midY = width === height ? height * 0.5 : height * 0.44;
  const wMax = width - 1;
  const hMax = height - 1;

  // Pre-fold center/floor offsets and focal scale into affine projection coefficients.
  const a00 = cyYaw * focal;
  const a01 = -sy * focal;
  const aOff = -(a00 * cx + a01 * cy);
  const b00 = sy * sp * focal;
  const b01 = cyYaw * sp * focal;
  const b02 = cp * focal;
  const bOff = -(b00 * cx + b01 * cy + b02 * floorZ);
  const c00 = sy * cp;
  const c01 = cyYaw * cp;
  const c02 = -sp;
  const cOff = dist - (c00 * cx + c01 * cy + c02 * floorZ);

  if (packedCoords) {
    const oEnd = rawN * 3;
    for (let o = 0; o < oEnd; o += 3) {
      const x = packedCoords[o];
      const y = packedCoords[o + 1];
      const pz = packedCoords[o + 2];
      const cz = c00 * x + c01 * y + c02 * pz + cOff;
      if (cz < 0.25) continue;
      const inv = 1 / cz;
      const sx = (midX + (a00 * x + a01 * y + aOff) * inv + 0.5) | 0;
      const syPx = (midY - (b00 * x + b01 * y + b02 * pz + bOff) * inv + 0.5) | 0;
      if ((sx >>> 0) < 1 || sx >= wMax || (syPx >>> 0) < 1 || syPx >= hMax) continue;
      const row0 = syPx * width + sx;
      if (cz < zBuf[row0]) {
        let pBin = ((pz - zLo) * invZSpan63 + 0.5) | 0;
        if (pBin < 0) pBin = 0;
        else if (pBin > 63) pBin = 63;
        zBuf[row0] = cz;
        indices[row0] = 1 + pBin;
      }
    }
  } else {
    for (let i = 0; i < rawN; i += 1) {
      const pt = pts[i];
      const x = pt[0];
      const y = pt[1];
      const pz = pt[2];
      const cz = c00 * x + c01 * y + c02 * pz + cOff;
      if (cz < 0.25) continue;
      const inv = 1 / cz;
      const sx = (midX + (a00 * x + a01 * y + aOff) * inv + 0.5) | 0;
      const syPx = (midY - (b00 * x + b01 * y + b02 * pz + bOff) * inv + 0.5) | 0;
      if ((sx >>> 0) < 1 || sx >= wMax || (syPx >>> 0) < 1 || syPx >= hMax) continue;
      const row0 = syPx * width + sx;
      if (cz < zBuf[row0]) {
        let pBin = ((pz - zLo) * invZSpan63 + 0.5) | 0;
        if (pBin < 0) pBin = 0;
        else if (pBin > 63) pBin = 63;
        zBuf[row0] = cz;
        indices[row0] = 1 + pBin;
      }
    }
  }

  // Exact reverse-scan 2x2 min-Z splat dilation: mathematically equivalent to per-point 2x2 Z-splatting.
  for (let y = height - 2; y >= 1; y -= 1) {
    const r0 = y * width;
    const r1 = r0 + width;
    for (let x = width - 2; x >= 1; x -= 1) {
      const i0 = r0 + x;
      const z0 = zBuf[i0];
      if (z0 === Infinity) continue;
      const p0 = indices[i0];
      if (z0 < zBuf[i0 + 1]) { zBuf[i0 + 1] = z0; indices[i0 + 1] = p0; }
      const i1 = r1 + x;
      if (z0 < zBuf[i1]) { zBuf[i1] = z0; indices[i1] = p0; }
      if (z0 < zBuf[i1 + 1]) { zBuf[i1 + 1] = z0; indices[i1 + 1] = p0; }
    }
  }

  return encodeIndexedPngDataUri(width, height, indices);
}

/**
 * Serializes PackedCloudScene for React Native WebView IPC using a zero-copy LE Int16 Base64 string
 * when scene.packed is Int16Array (~2.6x–7x faster than JSON.stringify(number[]), ~3x faster WebView
 * parse, 34,000 -> 1 JS AST nodes). Falls back to JSON integer array only for >3.2km Int32 scenes.
 */
export function encodePackedSceneForBridge(scene: PackedCloudScene): string {
  const n = scene.pointCount;
  const totalInts = n * 4;
  const src = scene.packed;
  let bytesForB64: Uint8Array | null = null;
  if (src instanceof Int16Array && src.length >= totalInts) {
    // Fast zero-copy path: packPointCloudScene already produced LE Int16Array directly.
    bytesForB64 = new Uint8Array(src.buffer, src.byteOffset, totalInts * 2);
  } else {
    let fitsInt16 = true;
    const dst16 = new Int16Array(totalInts);
    for (let i = 0; i < totalInts; i += 1) {
      const v = src[i];
      if (v < -32767 || v > 32767) {
        fitsInt16 = false;
        break;
      }
      dst16[i] = v;
    }
    if (fitsInt16) {
      bytesForB64 = new Uint8Array(dst16.buffer, dst16.byteOffset, totalInts * 2);
    }
  }
  if (bytesForB64 !== null) {
    const packedB64 = bytesToBase64(bytesForB64, bytesForB64.byteLength);
    return JSON.stringify({
      scale: scene.scale,
      cx: scene.cx,
      cy: scene.cy,
      floorZ: scene.floorZ,
      packedB64,
      pointCount: scene.pointCount,
      rawCount: scene.rawCount,
      voxelSizeM: scene.voxelSizeM,
      radius: scene.radius,
      gridHalf: scene.gridHalf,
      gridStep: scene.gridStep,
      robot: scene.robot,
    });
  }
  return JSON.stringify({
    scale: scene.scale,
    cx: scene.cx,
    cy: scene.cy,
    floorZ: scene.floorZ,
    packed: Array.isArray(src) ? src : Array.from(src),
    pointCount: scene.pointCount,
    rawCount: scene.rawCount,
    voxelSizeM: scene.voxelSizeM,
    radius: scene.radius,
    gridHalf: scene.gridHalf,
    gridStep: scene.gridStep,
    robot: scene.robot,
  });
}

function buildPointCloudViewerHtml(
  bgHex = '#000000',
  initialPalette: PointCloudPaletteMode = 'dark',
  initialViewportMode: PointCloudViewportMode = 'full',
): string {
  const safeBg = /^#[0-9a-fA-F]{6}$/.test(bgHex) ? bgHex : (initialPalette === 'daylight' ? '#EAEEF2' : '#000000');
  const bgR = (parseInt(safeBg.slice(1, 3), 16) / 255).toFixed(4);
  const bgG = (parseInt(safeBg.slice(3, 5), 16) / 255).toFixed(4);
  const bgB = (parseInt(safeBg.slice(5, 7), 16) / 255).toFixed(4);
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<style>
  html, body, #c {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: ${safeBg};
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  canvas { display: block; width: 100%; height: 100%; }
  #navOverlay {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  #axes {
    position: fixed;
    right: 12px;
    bottom: 24px;
    width: 52px;
    height: 52px;
    pointer-events: none;
  }
</style>
</head>
<body>
<canvas id="c"></canvas>
<canvas id="navOverlay"></canvas>
<canvas id="axes"></canvas>
<script>
(function() {
  var BG_HEX = ${JSON.stringify(safeBg)};
  var BG_RGB = [${bgR}, ${bgG}, ${bgB}];
  var canvas = document.getElementById('c');
  var navCanvas = document.getElementById('navOverlay');
  var navCtx = navCanvas ? navCanvas.getContext('2d') : null;
  var axesCanvas = document.getElementById('axes');
  var axesCtx = axesCanvas ? axesCanvas.getContext('2d') : null;
  var state = {
    scene: null,
    verts: null,
    yaw: -0.68,
    pitch: 0.62,
    zoom: 1.0,
    panX: 0,
    panY: 0,
    insetLeft: 0,
    targetYaw: -0.68,
    targetPitch: 0.62,
    targetZoom: 1.0,
    targetPanX: 0,
    targetPanY: 0,
    targetInsetLeft: 0,
    preset: 'iso',
    viewportMode: ${JSON.stringify(initialViewportMode)},
    paletteMode: ${JSON.stringify(initialPalette)},
    zSlice: null,
    followRobot: ${initialViewportMode === 'mini' ? 'true' : 'false'},
    interactionMode: 'measure',
    navOverlay: null,
    relocDraft: null,
    picked: null,
    dirty: true,
    lastRenderTs: 0,
    miniThrottleTimer: 0,
    gl: null,
    glProg: null,
    glGridProg: null,
    glBuf: null,
    glGridBuf: null,
    glGridVerts: 0,
    glOverlayBuf: null,
    glOverlayVerts: 0,
    glGridMvpLoc: null,
    glGridPosLoc: -1,
    glGridColLoc: -1,
    glPtsMvpLoc: null,
    glPtsSizeLoc: null,
    glPtsZMinLoc: null,
    glPtsZMaxLoc: null,
    glPtsPosLoc: -1,
    glPtsColLoc: -1,
    elevBytes: null,
    ctx2d: null
  };

  function parseHexToRgb(hex) {
    if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
    return [
      parseInt(hex.slice(1, 3), 16) / 255,
      parseInt(hex.slice(3, 5), 16) / 255,
      parseInt(hex.slice(5, 7), 16) / 255
    ];
  }

  function buildPaletteLut(stops) {
    var rgb = new Float32Array(256 * 3);
    var css = new Array(256);
    for (var b = 0; b < 256; b++) {
      var t = b / 255;
      var r = stops[1][1], g = stops[1][2], bl = stops[1][3];
      for (var i = 0; i < stops.length - 1; i++) {
        var a = stops[i], c = stops[i + 1];
        if (t <= c[0] || i === stops.length - 2) {
          var f = c[0] > a[0] ? Math.max(0, Math.min(1, (t - a[0]) / (c[0] - a[0]))) : 0;
          r = a[1] + (c[1] - a[1]) * f;
          g = a[2] + (c[2] - a[2]) * f;
          bl = a[3] + (c[3] - a[3]) * f;
          break;
        }
      }
      rgb[b * 3] = r;
      rgb[b * 3 + 1] = g;
      rgb[b * 3 + 2] = bl;
      css[b] = 'rgb(' + ((r * 255) | 0) + ',' + ((g * 255) | 0) + ',' + ((bl * 255) | 0) + ')';
    }
    return { rgb: rgb, css: css };
  }

  var DARK_LUT = buildPaletteLut([
    [0.0, 0.28, 0.28, 0.28],
    [0.36, 0.20, 0.83, 0.60],
    [0.72, 0.96, 0.91, 0.80],
    [1.0, 0.96, 0.62, 0.04]
  ]);
  var DAYLIGHT_LUT = buildPaletteLut([
    [0.0, 0.278, 0.333, 0.412],
    [0.36, 0.016, 0.471, 0.341],
    [0.72, 0.706, 0.325, 0.035],
    [1.0, 0.863, 0.149, 0.149]
  ]);
  var RGB_LUT = state.paletteMode === 'daylight' ? DAYLIGHT_LUT.rgb : DARK_LUT.rgb;
  var CSS_LUT = state.paletteMode === 'daylight' ? DAYLIGHT_LUT.css : DARK_LUT.css;

  function recolorSceneForPalette() {
    if (!state.verts || !state.elevBytes) return;
    var verts = state.verts;
    var eb = state.elevBytes;
    var n = eb.length;
    for (var i = 0, oo = 0; i < n; i++, oo += 6) {
      var lo = eb[i] * 3;
      verts[oo + 3] = RGB_LUT[lo];
      verts[oo + 4] = RGB_LUT[lo + 1];
      verts[oo + 5] = RGB_LUT[lo + 2];
    }
  }

  function applyPalette(mode, customBgHex) {
    var nextMode = mode === 'daylight' ? 'daylight' : 'dark';
    var nextHex = (typeof customBgHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(customBgHex))
      ? customBgHex
      : (nextMode === 'daylight' ? '#EAEEF2' : '#000000');
    var parsedRgb = parseHexToRgb(nextHex);
    state.paletteMode = nextMode;
    RGB_LUT = nextMode === 'daylight' ? DAYLIGHT_LUT.rgb : DARK_LUT.rgb;
    CSS_LUT = nextMode === 'daylight' ? DAYLIGHT_LUT.css : DARK_LUT.css;
    BG_HEX = nextHex;
    if (parsedRgb) BG_RGB = parsedRgb;
    if (document.documentElement) document.documentElement.style.background = BG_HEX;
    if (document.body) document.body.style.background = BG_HEX;
    if (canvas) canvas.style.background = BG_HEX;
    if (state.gl) {
      state.gl.clearColor(BG_RGB[0], BG_RGB[1], BG_RGB[2], 1.0);
    }
    recolorSceneForPalette();
    if (hasGl && state.verts) uploadSceneGl();
    markDirty();
  }

  function decodePackedInt16Base64(b64) {
    var bin = atob(b64);
    var len = bin.length;
    var u8 = new Uint8Array(len);
    for (var i = 0; i < len; i++) u8[i] = bin.charCodeAt(i);
    return new Int16Array(u8.buffer, u8.byteOffset, len >> 1);
  }

  function unpackScene(scene) {
    var inv = 1 / (scene.scale || 20);
    var n = scene.pointCount;
    var p = scene.packedB64 ? decodePackedInt16Base64(scene.packedB64) : scene.packed;
    var out = new Float32Array(n * 6);
    var ebOut = new Uint8Array(n);
    for (var i = 0, po = 0, oo = 0; i < n; i++, po += 4, oo += 6) {
      out[oo] = p[po] * inv;
      out[oo + 1] = p[po + 1] * inv;
      out[oo + 2] = p[po + 2] * inv;
      var eb = p[po + 3];
      var clamped = eb < 0 ? 0 : eb > 255 ? 255 : eb;
      ebOut[i] = clamped;
      var lo = clamped * 3;
      out[oo + 3] = RGB_LUT[lo];
      out[oo + 4] = RGB_LUT[lo + 1];
      out[oo + 5] = RGB_LUT[lo + 2];
    }
    state.elevBytes = ebOut;
    // Release bridge payload immediately after unpacking to save ~300 KB heap per scene.
    if (scene.packedB64) delete scene.packedB64;
    if (scene.packed) delete scene.packed;
    return out;
  }

  var mViewScratch = new Float32Array(16);
  var mProjScratch = new Float32Array(16);
  var mMvpScratch = new Float32Array(16);
  var camScratch = { mvp: mMvpScratch, view: mViewScratch, dist: 12 };
  var projOut = [0, 0, 0];

  function mul4Into(a, b, o) {
    for (var c = 0; c < 4; c++) {
      var c4 = c * 4;
      var b0 = b[c4], b1 = b[c4 + 1], b2 = b[c4 + 2], b3 = b[c4 + 3];
      o[c4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
      o[c4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
      o[c4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      o[c4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return o;
  }

  function perspectiveInto(fovRad, aspect, near, far, m) {
    var f = 1.0 / Math.tan(fovRad * 0.5);
    var nf = 1.0 / (near - far);
    m.fill(0);
    m[0] = f / Math.max(0.1, aspect);
    m[5] = f;
    m[10] = (far + near) * nf;
    m[11] = -1;
    m[14] = 2 * far * near * nf;
    return m;
  }

  function lookAtInto(ex, ey, ez, tx, ty, tz, ux, uy, uz, m) {
    var zx = ex - tx, zy = ey - ty, zz = ez - tz;
    var zl = Math.hypot(zx, zy, zz) || 1;
    zx /= zl; zy /= zl; zz /= zl;
    var xx = uy * zz - uz * zy;
    var xy = uz * zx - ux * zz;
    var xz = ux * zy - uy * zx;
    var xl = Math.hypot(xx, xy, xz) || 1;
    xx /= xl; xy /= xl; xz /= xl;
    var yx = zy * xz - zz * xy;
    var yy = zz * xx - zx * xz;
    var yz = zx * xy - zy * xx;
    m[0] = xx; m[4] = xy; m[8]  = xz; m[12] = -(xx * ex + xy * ey + xz * ez);
    m[1] = yx; m[5] = yy; m[9]  = yz; m[13] = -(yx * ex + yy * ey + yz * ez);
    m[2] = zx; m[6] = zy; m[10] = zz; m[14] = -(zx * ex + zy * ey + zz * ez);
    m[3] = 0;  m[7] = 0;  m[11] = 0;  m[15] = 1;
    return m;
  }

  function computeMvp(w, h) {
    var r = state.scene ? state.scene.radius : 12;
    var dist = Math.max(2.0, r * 2.02 * state.zoom);
    var cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
    var cy = Math.cos(state.yaw), sy = Math.sin(state.yaw);
    var tx = state.panX, ty = state.panY, tz = r * 0.04;
    var ex = tx + dist * cp * cy, ey = ty + dist * cp * sy, ez = tz + dist * sp;
    var ux = state.pitch > 1.52 ? -cy : 0;
    var uy = state.pitch > 1.52 ? -sy : 0;
    var uz = state.pitch > 1.52 ? 0 : 1;
    lookAtInto(ex, ey, ez, tx, ty, tz, ux, uy, uz, mViewScratch);
    perspectiveInto(42 * Math.PI / 180, w / Math.max(1, h), 0.1, dist * 8 + 60, mProjScratch);
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    if (state.insetLeft > 0 && w > 0) {
      mProjScratch[8] = -(state.insetLeft * dpr) / w;
    }
    mul4Into(mProjScratch, mViewScratch, mMvpScratch);
    camScratch.dist = dist;
    return camScratch;
  }

  var axisScratch = [
    { n: 'X', c: '#E06C75', vx: 1, vy: 0, vz: 0, ax: 0, ay: 0, az: 0 },
    { n: 'Y', c: '#34D399', vx: 0, vy: 1, vz: 0, ax: 0, ay: 0, az: 0 },
    { n: 'Z', c: '#E5E5E5', vx: 0, vy: 0, vz: 1, ax: 0, ay: 0, az: 0 }
  ];

  function drawAxesTriad(view) {
    if (!axesCanvas || !axesCtx || !view) return;
    if (state.viewportMode === 'mini') {
      axesCanvas.style.display = 'none';
      return;
    }
    axesCanvas.style.display = 'block';
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var size = Math.round(52 * dpr);
    if (axesCanvas.width !== size || axesCanvas.height !== size) {
      axesCanvas.width = size;
      axesCanvas.height = size;
    }
    axesCtx.clearRect(0, 0, size, size);
    var cx = size * 0.5, cy = size * 0.5, arm = 16 * dpr;
    var isDay = state.paletteMode === 'daylight';
    axisScratch[0].c = isDay ? '#B91C1C' : '#E06C75';
    axisScratch[1].c = isDay ? '#047857' : '#34D399';
    axisScratch[2].c = isDay ? '#0F172A' : '#E5E5E5';
    for (var k = 0; k < 3; k++) {
      var d = axisScratch[k];
      d.ax = view[0] * d.vx + view[4] * d.vy + view[8] * d.vz;
      d.ay = -(view[1] * d.vx + view[5] * d.vy + view[9] * d.vz);
      d.az = view[2] * d.vx + view[6] * d.vy + view[10] * d.vz;
    }
    axisScratch.sort(function(a, b) { return a.az - b.az; });
    axesCtx.lineWidth = 1.35 * dpr;
    axesCtx.font = '600 ' + Math.round(9.5 * dpr) + 'px system-ui, sans-serif';
    axesCtx.textAlign = 'center';
    axesCtx.textBaseline = 'middle';
    for (var i = 0; i < 3; i++) {
      var it = axisScratch[i];
      axesCtx.globalAlpha = 0.62 + Math.max(-1, Math.min(1, it.az)) * 0.34;
      axesCtx.strokeStyle = it.c;
      axesCtx.fillStyle = it.c;
      axesCtx.beginPath();
      axesCtx.moveTo(cx, cy);
      axesCtx.lineTo(cx + it.ax * arm, cy + it.ay * arm);
      axesCtx.stroke();
      axesCtx.fillText(it.n, cx + it.ax * (arm + 6.5 * dpr), cy + it.ay * (arm + 6.5 * dpr));
    }
    axesCtx.globalAlpha = 1;
  }

  function projectPtInto(m, x, y, z, w, h, out) {
    var cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    var cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    var cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 0.1) return false;
    var invW = 1 / cw;
    out[0] = ((cx * invW) * 0.5 + 0.5) * w;
    out[1] = (0.5 - (cy * invW) * 0.5) * h;
    out[2] = cw;
    return true;
  }

  function buildStaticGridLines() {
    var out = [];
    if (!state.scene) return new Float32Array(0);
    var half = state.scene.gridHalf, step = state.scene.gridStep;
    var isDay = state.paletteMode === 'daylight';
    for (var v = -half; v <= half; v += step) {
      var major = (Math.abs(v) % (step * 5) === 0);
      var r = isDay ? (major ? 0.58 : 0.76) : (major ? 0.14 : 0.075);
      var g = isDay ? (major ? 0.64 : 0.80) : (major ? 0.14 : 0.075);
      var b = isDay ? (major ? 0.72 : 0.85) : (major ? 0.14 : 0.075);
      out.push(-half, v, 0, r, g, b, half, v, 0, r, g, b);
      out.push(v, -half, 0, r, g, b, v, half, 0, r, g, b);
    }
    return new Float32Array(out);
  }

  function buildDynamicOverlayLines() {
    var out = [];
    if (!state.scene) return new Float32Array(0);
    var isDay = state.paletteMode === 'daylight';
    var rbR = isDay ? 0.016 : 0.20, rbG = isDay ? 0.471 : 0.86, rbB = isDay ? 0.341 : 0.60;
    var hiR = isDay ? 0.06 : 0.96, hiG = isDay ? 0.09 : 1.0, hiB = isDay ? 0.16 : 0.98;
    if (state.scene.robot) {
      var rb = state.scene.robot;
      var yaw = rb.yaw !== null ? rb.yaw : 0;
      var len = Math.max(1.2, state.scene.radius * 0.13);
      var ringR = Math.max(0.45, state.scene.radius * 0.045);
      for (var i = 0; i < 24; i++) {
        var a0 = (i / 24) * Math.PI * 2;
        var a1 = ((i + 1) / 24) * Math.PI * 2;
        out.push(rb.x + Math.cos(a0) * ringR, rb.y + Math.sin(a0) * ringR, rb.z, rbR, rbG, rbB);
        out.push(rb.x + Math.cos(a1) * ringR, rb.y + Math.sin(a1) * ringR, rb.z, rbR, rbG, rbB);
      }
      out.push(rb.x, rb.y, 0, rbR, rbG, rbB, rb.x, rb.y, rb.z + 0.6, hiR, hiG, hiB);
      out.push(rb.x, rb.y, rb.z + 0.15, hiR, hiG, hiB, rb.x + Math.cos(yaw) * len, rb.y + Math.sin(yaw) * len, rb.z + 0.15, rbR, rbG, rbB);
    }
    if (state.picked) {
      var pk = state.picked;
      var cr = Math.max(0.35, state.scene.radius * 0.04);
      var pkR = isDay ? 0.706 : 0.98, pkG = isDay ? 0.325 : 0.75, pkB = isDay ? 0.035 : 0.15;
      out.push(pk.x, pk.y, 0, pkR, pkG, pkB, pk.x, pk.y, pk.z, hiR, hiG, hiB);
      out.push(pk.x - cr, pk.y, pk.z, hiR, hiG, hiB, pk.x + cr, pk.y, pk.z, hiR, hiG, hiB);
      out.push(pk.x, pk.y - cr, pk.z, hiR, hiG, hiB, pk.x, pk.y + cr, pk.z, hiR, hiG, hiB);
      if (state.scene.robot) {
        out.push(state.scene.robot.x, state.scene.robot.y, state.scene.robot.z, pkR, pkG, pkB, pk.x, pk.y, pk.z, pkR, pkG, pkB);
      }
    }
    return new Float32Array(out);
  }

  function initGl() {
    try {
      var gl = canvas.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'high-performance' });
      if (!gl) return false;
      var vsPts =
        'attribute vec3 aPos; attribute vec3 aCol; uniform mat4 uMvp; uniform float uSize; uniform float uZMin; uniform float uZMax; varying vec3 vCol;' +
        'void main(){ if (aPos.z < uZMin || aPos.z > uZMax) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vCol = aCol; return; } vec4 p = uMvp * vec4(aPos, 1.0); gl_Position = p; gl_PointSize = clamp(uSize / max(1.2, p.w), 2.0, 5.4); vCol = aCol; }';
      var fsPts =
        'precision mediump float; varying vec3 vCol;' +
        'void main(){ vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d); if (r2 > 0.25) discard; float a = smoothstep(0.25, 0.05, r2); gl_FragColor = vec4(vCol, a * 0.95); }';
      var vsLine =
        'attribute vec3 aPos; attribute vec3 aCol; uniform mat4 uMvp; varying vec3 vCol;' +
        'void main(){ gl_Position = uMvp * vec4(aPos, 1.0); vCol = aCol; }';
      var fsLine =
        'precision mediump float; varying vec3 vCol; void main(){ gl_FragColor = vec4(vCol, 1.0); }';
      function compile(type, src) {
        var s = gl.createShader(type);
        if (!s) throw new Error('shader_alloc_failed');
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          gl.deleteShader(s);
          throw new Error('shader_compile_failed');
        }
        return s;
      }
      function link(vs, fs) {
        var vsObj = compile(gl.VERTEX_SHADER, vs);
        var fsObj = null;
        try {
          fsObj = compile(gl.FRAGMENT_SHADER, fs);
          var p = gl.createProgram();
          if (!p) throw new Error('program_alloc_failed');
          gl.attachShader(p, vsObj);
          gl.attachShader(p, fsObj);
          gl.linkProgram(p);
          if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
            gl.deleteProgram(p);
            throw new Error('program_link_failed');
          }
          return p;
        } finally {
          gl.deleteShader(vsObj);
          if (fsObj) gl.deleteShader(fsObj);
        }
      }
      state.gl = gl;
      state.glProg = link(vsPts, fsPts);
      state.glGridProg = link(vsLine, fsLine);
      state.glGridMvpLoc = gl.getUniformLocation(state.glGridProg, 'uMvp');
      state.glGridPosLoc = gl.getAttribLocation(state.glGridProg, 'aPos');
      state.glGridColLoc = gl.getAttribLocation(state.glGridProg, 'aCol');
      state.glPtsMvpLoc = gl.getUniformLocation(state.glProg, 'uMvp');
      state.glPtsSizeLoc = gl.getUniformLocation(state.glProg, 'uSize');
      state.glPtsZMinLoc = gl.getUniformLocation(state.glProg, 'uZMin');
      state.glPtsZMaxLoc = gl.getUniformLocation(state.glProg, 'uZMax');
      state.glPtsPosLoc = gl.getAttribLocation(state.glProg, 'aPos');
      state.glPtsColLoc = gl.getAttribLocation(state.glProg, 'aCol');
      state.glBuf = gl.createBuffer();
      state.glGridBuf = gl.createBuffer();
      state.glOverlayBuf = gl.createBuffer();
      gl.clearColor(BG_RGB[0], BG_RGB[1], BG_RGB[2], 1.0);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      return true;
    } catch (e) { return false; }
  }

  function uploadOverlaysGl() {
    var gl = state.gl;
    if (!gl || !state.scene) return;
    var lines = buildDynamicOverlayLines();
    state.glOverlayVerts = Math.floor(lines.length / 6);
    gl.bindBuffer(gl.ARRAY_BUFFER, state.glOverlayBuf);
    gl.bufferData(gl.ARRAY_BUFFER, lines, gl.DYNAMIC_DRAW);
  }

  function uploadSceneGl() {
    var gl = state.gl;
    if (!gl || !state.verts) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, state.glBuf);
    gl.bufferData(gl.ARRAY_BUFFER, state.verts, gl.STATIC_DRAW);
    var grid = buildStaticGridLines();
    state.glGridVerts = Math.floor(grid.length / 6);
    gl.bindBuffer(gl.ARRAY_BUFFER, state.glGridBuf);
    gl.bufferData(gl.ARRAY_BUFFER, grid, gl.STATIC_DRAW);
    uploadOverlaysGl();
  }

  function drawGl(w, h, cam) {
    var gl = state.gl;
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!state.scene || !state.verts) return;
    var stride = 24;

    gl.useProgram(state.glGridProg);
    gl.uniformMatrix4fv(state.glGridMvpLoc, false, cam.mvp);
    if (state.glGridVerts > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, state.glGridBuf);
      gl.enableVertexAttribArray(state.glGridPosLoc);
      gl.vertexAttribPointer(state.glGridPosLoc, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(state.glGridColLoc);
      gl.vertexAttribPointer(state.glGridColLoc, 3, gl.FLOAT, false, stride, 12);
      gl.drawArrays(gl.LINES, 0, state.glGridVerts);
    }
    if (state.glOverlayVerts > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, state.glOverlayBuf);
      gl.enableVertexAttribArray(state.glGridPosLoc);
      gl.vertexAttribPointer(state.glGridPosLoc, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(state.glGridColLoc);
      gl.vertexAttribPointer(state.glGridColLoc, 3, gl.FLOAT, false, stride, 12);
      gl.drawArrays(gl.LINES, 0, state.glOverlayVerts);
    }

    if (state.scene.pointCount > 0) {
      gl.useProgram(state.glProg);
      gl.uniformMatrix4fv(state.glPtsMvpLoc, false, cam.mvp);
      gl.uniform1f(state.glPtsSizeLoc, Math.max(40, Math.min(96, w * 0.098)));
      if (state.glPtsZMinLoc) gl.uniform1f(state.glPtsZMinLoc, state.zSlice ? state.zSlice[0] : -1e6);
      if (state.glPtsZMaxLoc) gl.uniform1f(state.glPtsZMaxLoc, state.zSlice ? state.zSlice[1] : 1e6);
      gl.bindBuffer(gl.ARRAY_BUFFER, state.glBuf);
      gl.enableVertexAttribArray(state.glPtsPosLoc);
      gl.vertexAttribPointer(state.glPtsPosLoc, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(state.glPtsColLoc);
      gl.vertexAttribPointer(state.glPtsColLoc, 3, gl.FLOAT, false, stride, 12);
      gl.drawArrays(gl.POINTS, 0, state.scene.pointCount);
    }
  }

  function draw2dFallback(w, h, cam) {
    var ctx = state.ctx2d || (state.ctx2d = canvas.getContext('2d'));
    if (!ctx) return;
    ctx.fillStyle = BG_HEX;
    ctx.fillRect(0, 0, w, h);
    if (!state.scene || !state.verts) return;
    var m = cam.mvp;
    var half = state.scene.gridHalf, step = state.scene.gridStep;
    var ax, ay, bx, by;
    ctx.lineWidth = 1;
    ctx.strokeStyle = state.paletteMode === 'daylight' ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.065)';
    ctx.beginPath();
    for (var v = -half; v <= half; v += step) {
      if (projectPtInto(m, -half, v, 0, w, h, projOut)) {
        ax = projOut[0]; ay = projOut[1];
        if (projectPtInto(m, half, v, 0, w, h, projOut)) { ctx.moveTo(ax, ay); ctx.lineTo(projOut[0], projOut[1]); }
      }
      if (projectPtInto(m, v, -half, 0, w, h, projOut)) {
        bx = projOut[0]; by = projOut[1];
        if (projectPtInto(m, v, half, 0, w, h, projOut)) { ctx.moveTo(bx, by); ctx.lineTo(projOut[0], projOut[1]); }
      }
    }
    ctx.stroke();

    var verts = state.verts, eb = state.elevBytes, count = state.scene.pointCount;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var zMin = state.zSlice ? state.zSlice[0] : -1e9;
    var zMax = state.zSlice ? state.zSlice[1] : 1e9;
    for (var i = 0; i < count; i++) {
      var off = i * 6;
      var vz = verts[off + 2];
      if (vz < zMin || vz > zMax) continue;
      if (!projectPtInto(m, verts[off], verts[off + 1], vz, w, h, projOut)) continue;
      if (projOut[0] < -4 || projOut[0] > w + 4 || projOut[1] < -4 || projOut[1] > h + 4) continue;
      var sz = Math.max(1.5, Math.min(3.5, (44 * dpr) / projOut[2]));
      ctx.fillStyle = eb ? CSS_LUT[eb[i]] : CSS_LUT[128];
      ctx.fillRect(projOut[0] - sz * 0.5, projOut[1] - sz * 0.5, sz, sz);
    }

    if (state.scene.robot && projectPtInto(m, state.scene.robot.x, state.scene.robot.y, state.scene.robot.z, w, h, projOut)) {
      ctx.beginPath();
      ctx.arc(projOut[0], projOut[1], 5 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = '#34D399';
      ctx.fill();
    }
    if (state.picked && projectPtInto(m, state.picked.x, state.picked.y, state.picked.z, w, h, projOut)) {
      ctx.beginPath();
      ctx.arc(projOut[0], projOut[1], 6 * dpr, 0, Math.PI * 2);
      ctx.strokeStyle = '#FBBF24';
      ctx.lineWidth = 1.6 * dpr;
      ctx.stroke();
    }
  }

  function intersectPlaneZ(clientX, clientY, targetZ) {
    if (!state.scene) return null;
    var rect = canvas.getBoundingClientRect();
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var w = Math.max(1, Math.round(rect.width * dpr));
    var h = Math.max(1, Math.round(rect.height * dpr));
    var sx = (clientX - rect.left) * dpr;
    var sy = (clientY - rect.top) * dpr;
    var ndcX = (sx / w) * 2 - 1;
    var ndcY = 1 - (sy / h) * 2;
    var m = computeMvp(w, h).mvp;
    var zVal = Number.isFinite(targetZ) ? targetZ : 0;
    var a11 = m[0] - ndcX * m[3];
    var a12 = m[4] - ndcX * m[7];
    var b1 = ndcX * (m[11] * zVal + m[15]) - (m[8] * zVal + m[12]);
    var a21 = m[1] - ndcY * m[3];
    var a22 = m[5] - ndcY * m[7];
    var b2 = ndcY * (m[11] * zVal + m[15]) - (m[9] * zVal + m[13]);
    var det = a11 * a22 - a12 * a21;
    if (Math.abs(det) < 1e-6) return null;
    var ix = (b1 * a22 - b2 * a12) / det;
    var iy = (a11 * b2 - a21 * b1) / det;
    var cw = m[3] * ix + m[7] * iy + m[11] * zVal + m[15];
    if (cw <= 0.1) return null;
    var maxReach = Math.max(40, (state.scene.radius || 12) * 3.5);
    if (Math.hypot(ix, iy) > maxReach) return null;
    return { x: ix, y: iy, z: zVal };
  }

  function findBestPointHit(clientX, clientY) {
    if (!state.scene || !state.verts) return null;
    var rect = canvas.getBoundingClientRect();
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var w = Math.max(1, Math.round(rect.width * dpr));
    var h = Math.max(1, Math.round(rect.height * dpr));
    var sx = (clientX - rect.left) * dpr;
    var sy = (clientY - rect.top) * dpr;
    var m = computeMvp(w, h).mvp;
    var verts = state.verts, count = state.scene.pointCount;
    var maxDistSq = (18 * dpr) * (18 * dpr);
    var bestDistSq = maxDistSq;
    var bestDepth = Infinity;
    var bestIdx = -1;
    var halfW = w * 0.5, halfH = h * 0.5;
    var m0 = m[0], m1 = m[1], m3 = m[3];
    var m4 = m[4], m5 = m[5], m7 = m[7];
    var m8 = m[8], m9 = m[9], m11 = m[11];
    var m12 = m[12], m13 = m[13], m15 = m[15];
    var zMin = state.zSlice ? state.zSlice[0] : -1e9;
    var zMax = state.zSlice ? state.zSlice[1] : 1e9;
    for (var i = 0, off = 0; i < count; i++, off += 6) {
      var vx = verts[off], vy = verts[off + 1], vz = verts[off + 2];
      if (vz < zMin || vz > zMax) continue;
      var cw = m3 * vx + m7 * vy + m11 * vz + m15;
      if (cw <= 0.1) continue;
      var invW = 1 / cw;
      var px = ((m0 * vx + m4 * vy + m8 * vz + m12) * invW + 1) * halfW;
      var py = (1 - (m1 * vx + m5 * vy + m9 * vz + m13) * invW) * halfH;
      var dx = px - sx, dy = py - sy;
      var d2 = dx * dx + dy * dy;
      if (d2 < maxDistSq) {
        if (cw < bestDepth - 0.18 || (Math.abs(cw - bestDepth) <= 0.18 && d2 < bestDistSq)) {
          bestDepth = cw;
          bestDistSq = d2;
          bestIdx = off;
        }
      }
    }
    return bestIdx >= 0 ? { x: verts[bestIdx], y: verts[bestIdx + 1], z: verts[bestIdx + 2] } : null;
  }

  var pickSeq = 0;

  function resolvePickPlaneZ() {
    if (state.zSlice && isFinite(state.zSlice[0]) && isFinite(state.zSlice[1])) {
      return state.zSlice[0];
    }
    var r = state.scene && state.scene.robot;
    if (r && typeof r.groundZ === 'number' && isFinite(r.groundZ)) {
      return r.groundZ;
    }
    return 0;
  }

  function pickAtClientPos(clientX, clientY) {
    if (!state.scene || !state.verts) return;
    var best = null;
    if (state.interactionMode === 'navigate') {
      var hasActiveSlice = Boolean(state.zSlice && isFinite(state.zSlice[0]) && isFinite(state.zSlice[1]));
      var planeZ = resolvePickPlaneZ();
      var planeHit = intersectPlaneZ(clientX, clientY, planeZ);
      if (planeHit) {
        best = { x: planeHit.x, y: planeHit.y, z: planeZ };
      } else {
        var fb = findBestPointHit(clientX, clientY);
        if (fb) best = { x: fb.x, y: fb.y, z: hasActiveSlice ? Math.max(state.zSlice[0], Math.min(state.zSlice[1], fb.z)) : planeZ };
      }
    } else {
      best = findBestPointHit(clientX, clientY);
    }
    state.picked = best;
    if (hasGl) uploadOverlaysGl();
    markDirty();
    var payload = best ? {
      type: 'PICK',
      tapId: ++pickSeq,
      x: Number((best.x + state.scene.cx).toFixed(2)),
      y: Number((best.y + state.scene.cy).toFixed(2)),
      z: Number((best.z + state.scene.floorZ).toFixed(2)),
      distanceFromRobotM: state.scene.robot
        ? Number(Math.hypot(best.x - state.scene.robot.x, best.y - state.scene.robot.y).toFixed(1))
        : null
    } : { type: 'PICK', clear: true };
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    }
  }

  function drawNavOverlay(w, h, m) {
    if (!navCanvas || !navCtx) return;
    if (navCanvas.width !== w || navCanvas.height !== h) {
      navCanvas.width = w;
      navCanvas.height = h;
    }
    navCtx.clearRect(0, 0, w, h);
    if (!state.scene) return;
    var ov = state.navOverlay;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var pOut = [0, 0, 0];
    var isMini = state.viewportMode === 'mini';
    var isDay = state.paletteMode === 'daylight';

    if (ov && ov.noGoZones && ov.noGoZones.length) {
      for (var zi = 0; zi < ov.noGoZones.length; zi++) {
        var zone = ov.noGoZones[zi];
        var pts = zone && zone.points;
        if (!pts || pts.length < 3) continue;
        var sxSum = 0, sySum = 0, sxCnt = 0;
        navCtx.beginPath();
        var started = false;
        for (var pi = 0; pi < pts.length; pi++) {
          if (projectPtInto(m, pts[pi].x, pts[pi].y, 0.03, w, h, pOut)) {
            if (!started) { navCtx.moveTo(pOut[0], pOut[1]); started = true; }
            else navCtx.lineTo(pOut[0], pOut[1]);
            sxSum += pOut[0]; sySum += pOut[1]; sxCnt++;
          }
        }
        if (started) {
          navCtx.closePath();
          navCtx.fillStyle = isDay ? 'rgba(185, 28, 28, 0.24)' : 'rgba(239, 68, 68, 0.22)';
          navCtx.fill();
          navCtx.lineWidth = (isDay ? 2.0 : 1.5) * dpr;
          navCtx.strokeStyle = isDay ? '#B91C1C' : 'rgba(248, 113, 113, 0.88)';
          navCtx.stroke();
          if (!isMini && zone.name && sxCnt > 0) {
            navCtx.font = '600 ' + Math.round(10 * dpr) + 'px system-ui, sans-serif';
            navCtx.fillStyle = isDay ? '#7F1D1D' : '#FCA5A5';
            navCtx.textAlign = 'center';
            navCtx.textBaseline = 'middle';
            navCtx.fillText(zone.name, sxSum / sxCnt, sySum / sxCnt);
          }
        }
      }
    }

    if (ov && ov.glassWalls && ov.glassWalls.length) {
      navCtx.save();
      navCtx.lineCap = 'round';
      var pA = [0, 0, 0], pB = [0, 0, 0], pATop = [0, 0, 0], pBTop = [0, 0, 0];
      for (var gi = 0; gi < ov.glassWalls.length; gi++) {
        var gw = ov.glassWalls[gi];
        if (!projectPtInto(m, gw.x1, gw.y1, 0.04, w, h, pA)) continue;
        if (!projectPtInto(m, gw.x2, gw.y2, 0.04, w, h, pB)) continue;
        if (state.preset !== 'top' && projectPtInto(m, gw.x1, gw.y1, 1.15, w, h, pATop) && projectPtInto(m, gw.x2, gw.y2, 1.15, w, h, pBTop)) {
          navCtx.beginPath();
          navCtx.moveTo(pA[0], pA[1]);
          navCtx.lineTo(pB[0], pB[1]);
          navCtx.lineTo(pBTop[0], pBTop[1]);
          navCtx.lineTo(pATop[0], pATop[1]);
          navCtx.closePath();
          navCtx.fillStyle = isDay ? 'rgba(14, 116, 144, 0.22)' : 'rgba(34, 211, 238, 0.20)';
          navCtx.fill();
        }
        navCtx.beginPath();
        navCtx.moveTo(pA[0], pA[1]);
        navCtx.lineTo(pB[0], pB[1]);
        navCtx.strokeStyle = isDay ? 'rgba(14, 116, 144, 0.34)' : 'rgba(34, 211, 238, 0.30)';
        navCtx.lineWidth = (isDay ? 7 : 6) * dpr;
        navCtx.stroke();
        navCtx.setLineDash([6 * dpr, 3 * dpr]);
        navCtx.strokeStyle = isDay ? '#0E7490' : '#22D3EE';
        navCtx.lineWidth = (isDay ? 3.0 : 2.2) * dpr;
        navCtx.stroke();
        navCtx.setLineDash([]);
      }
      navCtx.restore();
    }

    if (ov && ov.liveScan && ov.liveScan.length) {
      var scanZMin = state.zSlice ? state.zSlice[0] : -1e9;
      var scanZMax = state.zSlice ? state.zSlice[1] : 1e9;
      var scanSz = (isMini ? 2.4 : 3.0) * dpr;
      var halfScan = scanSz * 0.5;
      navCtx.fillStyle = isDay ? '#0891B2' : '#22D3EE';
      for (var si = 0; si < ov.liveScan.length; si++) {
        var sp = ov.liveScan[si];
        var spz = sp.z || 0.14;
        if (spz < scanZMin || spz > scanZMax) continue;
        if (!projectPtInto(m, sp.x, sp.y, spz, w, h, pOut)) continue;
        navCtx.fillRect(pOut[0] - halfScan, pOut[1] - halfScan, scanSz, scanSz);
      }
    }

    if (ov && ov.pois && ov.pois.length) {
      navCtx.font = '600 ' + Math.round(10.5 * dpr) + 'px system-ui, sans-serif';
      navCtx.textAlign = 'left';
      navCtx.textBaseline = 'middle';
      for (var k = 0; k < ov.pois.length; k++) {
        var poi = ov.pois[k];
        if (!projectPtInto(m, poi.x, poi.y, poi.z || 0.08, w, h, pOut)) continue;
        var px = pOut[0], py = pOut[1];
        navCtx.beginPath();
        navCtx.arc(px, py, (isMini ? 5.5 : 7.5) * dpr, 0, Math.PI * 2);
        navCtx.fillStyle = isDay ? 'rgba(180, 83, 9, 0.28)' : 'rgba(245, 158, 11, 0.24)';
        navCtx.fill();
        navCtx.beginPath();
        navCtx.arc(px, py, (isMini ? 2.8 : 3.6) * dpr, 0, Math.PI * 2);
        navCtx.fillStyle = isDay ? '#B45309' : '#FBBF24';
        navCtx.fill();
        navCtx.lineWidth = 1.2 * dpr;
        navCtx.strokeStyle = isDay ? '#0F172A' : '#FFFFFF';
        navCtx.stroke();
        if (!isMini && poi.name) {
          var tw = navCtx.measureText(poi.name).width;
          var bx = px + 8 * dpr, by = py - 9 * dpr;
          navCtx.fillStyle = isDay ? '#F8FAFC' : 'rgba(12, 16, 22, 0.78)';
          navCtx.fillRect(bx, by, tw + 10 * dpr, 18 * dpr);
          if (isDay) {
            navCtx.strokeStyle = '#0F172A';
            navCtx.lineWidth = 1.2 * dpr;
            navCtx.strokeRect(bx, by, tw + 10 * dpr, 18 * dpr);
          }
          navCtx.fillStyle = isDay ? '#09090B' : '#FEF3C7';
          navCtx.fillText(poi.name, bx + 5 * dpr, py);
        }
      }
    }

    if (ov && ov.path && ov.path.length >= 2) {
      var isPreview = ov.pathMode === 'preview';
      navCtx.save();
      navCtx.lineCap = 'round';
      navCtx.lineJoin = 'round';
      if (isPreview) navCtx.setLineDash([7 * dpr, 5 * dpr]);
      navCtx.beginPath();
      var pathStarted = false;
      for (var j = 0; j < ov.path.length; j++) {
        var wp = ov.path[j];
        if (projectPtInto(m, wp.x, wp.y, wp.z || 0.08, w, h, pOut)) {
          if (!pathStarted) { navCtx.moveTo(pOut[0], pOut[1]); pathStarted = true; }
          else navCtx.lineTo(pOut[0], pOut[1]);
        }
      }
      if (pathStarted) {
        if (isDay) {
          navCtx.strokeStyle = '#09090B';
          navCtx.lineWidth = 7.0 * dpr;
          navCtx.stroke();
          navCtx.strokeStyle = isPreview ? '#1D4ED8' : '#047857';
          navCtx.lineWidth = 4.2 * dpr;
          navCtx.stroke();
        } else {
          navCtx.strokeStyle = isPreview ? 'rgba(56, 189, 248, 0.28)' : 'rgba(16, 185, 129, 0.30)';
          navCtx.lineWidth = 6 * dpr;
          navCtx.stroke();
          navCtx.strokeStyle = isPreview ? '#38BDF8' : '#10B981';
          navCtx.lineWidth = 2.4 * dpr;
          navCtx.stroke();
        }
      }
      navCtx.restore();
    }

    if (ov && ov.localPath && ov.localPath.length >= 2) {
      navCtx.save();
      navCtx.lineCap = 'round';
      navCtx.lineJoin = 'round';
      navCtx.beginPath();
      var localStarted = false;
      for (var lj = 0; lj < ov.localPath.length; lj++) {
        var lp = ov.localPath[lj];
        if (projectPtInto(m, lp.x, lp.y, lp.z || 0.11, w, h, pOut)) {
          if (!localStarted) { navCtx.moveTo(pOut[0], pOut[1]); localStarted = true; }
          else navCtx.lineTo(pOut[0], pOut[1]);
        }
      }
      if (localStarted) {
        navCtx.strokeStyle = 'rgba(163, 230, 53, 0.34)';
        navCtx.lineWidth = 6.5 * dpr;
        navCtx.stroke();
        navCtx.strokeStyle = '#A3E635';
        navCtx.lineWidth = 2.8 * dpr;
        navCtx.stroke();
      }
      navCtx.restore();
    }

    if (ov && ov.draftNoGo && ov.draftNoGo.length) {
      var dng = ov.draftNoGo;
      if (dng.length >= 2) {
        var shapePts;
        if (dng.length === 2) {
          var x0 = Math.min(dng[0].x, dng[1].x), x1 = Math.max(dng[0].x, dng[1].x);
          var y0 = Math.min(dng[0].y, dng[1].y), y1 = Math.max(dng[0].y, dng[1].y);
          shapePts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        } else {
          shapePts = [];
          for (var spIdx = 0; spIdx < dng.length; spIdx++) {
            shapePts.push([dng[spIdx].x, dng[spIdx].y]);
          }
        }
        navCtx.save();
        navCtx.setLineDash([5 * dpr, 4 * dpr]);
        navCtx.beginPath();
        var bs = false;
        for (var bk = 0; bk < shapePts.length; bk++) {
          if (projectPtInto(m, shapePts[bk][0], shapePts[bk][1], 0.08, w, h, pOut)) {
            if (!bs) { navCtx.moveTo(pOut[0], pOut[1]); bs = true; }
            else navCtx.lineTo(pOut[0], pOut[1]);
          }
        }
        if (bs) {
          navCtx.closePath();
          navCtx.fillStyle = 'rgba(239, 68, 68, 0.28)';
          navCtx.fill();
          navCtx.lineWidth = 2.0 * dpr;
          navCtx.strokeStyle = '#F87171';
          navCtx.stroke();
        }
        navCtx.restore();
      }
      for (var ci = 0; ci < dng.length; ci++) {
        if (projectPtInto(m, dng[ci].x, dng[ci].y, 0.09, w, h, pOut)) {
          navCtx.beginPath();
          navCtx.arc(pOut[0], pOut[1], 7 * dpr, 0, Math.PI * 2);
          navCtx.fillStyle = 'rgba(239, 68, 68, 0.34)';
          navCtx.fill();
          navCtx.beginPath();
          navCtx.arc(pOut[0], pOut[1], 4 * dpr, 0, Math.PI * 2);
          navCtx.fillStyle = '#EF4444';
          navCtx.fill();
          navCtx.lineWidth = 1.4 * dpr;
          navCtx.strokeStyle = '#FFFFFF';
          navCtx.stroke();
        }
      }
    }

    if (ov && ov.directedExplore && projectPtInto(m, ov.directedExplore.x, ov.directedExplore.y, ov.directedExplore.z || 0.12, w, h, pOut)) {
      var dx = pOut[0], dy = pOut[1];
      navCtx.beginPath();
      navCtx.arc(dx, dy, 14 * dpr, 0, Math.PI * 2);
      navCtx.fillStyle = 'rgba(34, 211, 238, 0.20)';
      navCtx.fill();
      navCtx.lineWidth = 1.6 * dpr;
      navCtx.strokeStyle = '#22D3EE';
      navCtx.stroke();
      navCtx.beginPath();
      navCtx.arc(dx, dy, 5 * dpr, 0, Math.PI * 2);
      navCtx.fillStyle = '#22D3EE';
      navCtx.fill();
    }

    if (ov && ov.goal && projectPtInto(m, ov.goal.x, ov.goal.y, ov.goal.z || 0.1, w, h, pOut)) {
      var gx = pOut[0], gy = pOut[1];
      navCtx.beginPath();
      navCtx.arc(gx, gy, 11 * dpr, 0, Math.PI * 2);
      navCtx.fillStyle = 'rgba(16, 185, 129, 0.25)';
      navCtx.fill();
      navCtx.beginPath();
      navCtx.arc(gx, gy, 6 * dpr, 0, Math.PI * 2);
      navCtx.fillStyle = '#10B981';
      navCtx.fill();
      navCtx.lineWidth = 2 * dpr;
      navCtx.strokeStyle = '#FFFFFF';
      navCtx.stroke();
    }

    if (ov && ov.waypoints && ov.waypoints.length) {
      var activeIdx = typeof ov.activeWaypointIndex === 'number' ? ov.activeWaypointIndex : -1;
      var hasPlannedCurve = Boolean(ov.path && ov.path.length >= 2);
      var wPts = [];
      for (var wi = 0; wi < ov.waypoints.length; wi++) {
        var wpt = ov.waypoints[wi];
        if (projectPtInto(m, wpt.x, wpt.y, wpt.z || 0.1, w, h, pOut)) {
          wPts.push({
            idx: wi,
            sx: pOut[0],
            sy: pOut[1],
            label: wpt.label || String(wi + 1),
            blocked: Boolean(wpt.blocked),
            completed: Boolean(wpt.completed),
            stopPoint: wpt.passThrough === false || (typeof wpt.dwellS === 'number' && wpt.dwellS > 0),
          });
        }
      }
      if (wPts.length >= 2) {
        navCtx.save();
        navCtx.setLineDash(hasPlannedCurve ? [4 * dpr, 5 * dpr] : [6 * dpr, 4 * dpr]);
        navCtx.beginPath();
        navCtx.moveTo(wPts[0].sx, wPts[0].sy);
        for (var li = 1; li < wPts.length; li++) navCtx.lineTo(wPts[li].sx, wPts[li].sy);
        navCtx.strokeStyle = hasPlannedCurve ? 'rgba(167, 139, 250, 0.34)' : 'rgba(167, 139, 250, 0.85)';
        navCtx.lineWidth = (hasPlannedCurve ? 1.5 : 2.2) * dpr;
        navCtx.stroke();
        navCtx.restore();
      }
      navCtx.font = '700 ' + Math.round(10 * dpr) + 'px system-ui, sans-serif';
      navCtx.textAlign = 'center';
      navCtx.textBaseline = 'middle';
      for (var bi = 0; bi < wPts.length; bi++) {
        var wpItem = wPts[bi];
        var isCur = wpItem.idx === activeIdx;
        if (wpItem.blocked) {
          navCtx.beginPath();
          navCtx.arc(wpItem.sx, wpItem.sy, 13 * dpr, 0, Math.PI * 2);
          navCtx.fillStyle = 'rgba(239, 68, 68, 0.30)';
          navCtx.fill();
        } else if (isCur) {
          navCtx.beginPath();
          navCtx.arc(wpItem.sx, wpItem.sy, 13 * dpr, 0, Math.PI * 2);
          navCtx.fillStyle = 'rgba(52, 211, 153, 0.28)';
          navCtx.fill();
        }
        navCtx.beginPath();
        navCtx.arc(wpItem.sx, wpItem.sy, 8.5 * dpr, 0, Math.PI * 2);
        navCtx.fillStyle = wpItem.blocked
          ? '#EF4444'
          : isCur
            ? '#10B981'
            : wpItem.completed
              ? 'rgba(16, 185, 129, 0.52)'
              : '#8B5CF6';
        navCtx.fill();
        navCtx.lineWidth = (wpItem.stopPoint && !isCur && !wpItem.blocked ? 2.2 : 1.6) * dpr;
        navCtx.strokeStyle = wpItem.stopPoint && !isCur && !wpItem.blocked ? '#F59E0B' : '#FFFFFF';
        navCtx.stroke();
        navCtx.fillStyle = '#FFFFFF';
        navCtx.fillText(wpItem.label, wpItem.sx, wpItem.sy + 0.5 * dpr);
      }
    }

    var rp = state.relocDraft || (ov && ov.relocalizePose) || null;
    if (rp && projectPtInto(m, rp.x, rp.y, rp.z || 0.12, w, h, pOut)) {
      var rx = pOut[0], ry = pOut[1];
      var arrowLen = Math.max(1.2, (state.scene.radius || 10) * 0.14);
      var ax = rp.x + Math.cos(rp.yaw || 0) * arrowLen;
      var ay = rp.y + Math.sin(rp.yaw || 0) * arrowLen;
      navCtx.beginPath();
      navCtx.arc(rx, ry, 10 * dpr, 0, Math.PI * 2);
      navCtx.fillStyle = 'rgba(34, 211, 238, 0.28)';
      navCtx.fill();
      if (projectPtInto(m, ax, ay, rp.z || 0.12, w, h, pOut)) {
        var tx = pOut[0], ty = pOut[1];
        navCtx.beginPath();
        navCtx.moveTo(rx, ry);
        navCtx.lineTo(tx, ty);
        navCtx.strokeStyle = '#22D3EE';
        navCtx.lineWidth = 2.8 * dpr;
        navCtx.stroke();
        var ang = Math.atan2(ty - ry, tx - rx);
        var hs = 8 * dpr;
        navCtx.beginPath();
        navCtx.moveTo(tx, ty);
        navCtx.lineTo(tx - hs * Math.cos(ang - 0.45), ty - hs * Math.sin(ang - 0.45));
        navCtx.lineTo(tx - hs * Math.cos(ang + 0.45), ty - hs * Math.sin(ang + 0.45));
        navCtx.closePath();
        navCtx.fillStyle = '#22D3EE';
        navCtx.fill();
      }
      navCtx.beginPath();
      navCtx.arc(rx, ry, 4.5 * dpr, 0, Math.PI * 2);
      navCtx.fillStyle = '#22D3EE';
      navCtx.fill();
      navCtx.lineWidth = 1.6 * dpr;
      navCtx.strokeStyle = '#FFFFFF';
      navCtx.stroke();
    }
  }

  var hasGl = initGl();
  canvas.addEventListener('webglcontextlost', function(e) {
    e.preventDefault();
    hasGl = false;
  });
  canvas.addEventListener('webglcontextrestored', function() {
    hasGl = initGl();
    if (hasGl && state.scene && state.verts) {
      uploadSceneGl();
    }
    markDirty();
  });
  var rafId = 0;

  function scheduleFrame() {
    if (!rafId) rafId = requestAnimationFrame(tick);
  }

  function markDirty() {
    state.dirty = true;
    scheduleFrame();
  }

  function render() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    var h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    var cam = computeMvp(w, h);
    if (hasGl) drawGl(w, h, cam);
    else draw2dFallback(w, h, cam);
    drawNavOverlay(w, h, cam.mvp);
    drawAxesTriad(cam.view);
  }

  function tick() {
    rafId = 0;
    var nowTs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    if (state.viewportMode === 'mini' && state.lastRenderTs > 0 && (nowTs - state.lastRenderTs) < ${MINI_VIEWPORT_FRAME_INTERVAL_MS}) {
      if (!state.miniThrottleTimer) {
        var waitMs = Math.max(16, Math.ceil(${MINI_VIEWPORT_FRAME_INTERVAL_MS} - (nowTs - state.lastRenderTs)));
        state.miniThrottleTimer = setTimeout(function() {
          state.miniThrottleTimer = 0;
          scheduleFrame();
        }, waitMs);
      }
      return;
    }
    var lerp = 0.22;
    var moving =
      Math.abs(state.targetYaw - state.yaw) > 0.001 ||
      Math.abs(state.targetPitch - state.pitch) > 0.001 ||
      Math.abs(state.targetZoom - state.zoom) > 0.001 ||
      Math.abs(state.targetPanX - state.panX) > 0.002 ||
      Math.abs(state.targetPanY - state.panY) > 0.002 ||
      Math.abs(state.targetInsetLeft - state.insetLeft) > 0.5;
    if (moving) {
      state.yaw += (state.targetYaw - state.yaw) * lerp;
      state.pitch += (state.targetPitch - state.pitch) * lerp;
      state.zoom += (state.targetZoom - state.zoom) * lerp;
      state.panX += (state.targetPanX - state.panX) * lerp;
      state.panY += (state.targetPanY - state.panY) * lerp;
      state.insetLeft += (state.targetInsetLeft - state.insetLeft) * lerp;
      state.dirty = true;
    }
    if (state.dirty) {
      state.dirty = false;
      state.lastRenderTs = nowTs;
      render();
    }
    if (moving || state.dirty) {
      scheduleFrame();
    }
  }
  scheduleFrame();

  var pointers = new Map();
  var lastPinchDist = null;
  var lastPinchMid = null;
  var tapCandidate = null;
  var lastTapTs = 0;
  var relocDrag = null;

  function emitRelocPose(rp) {
    if (!rp || !state.scene) return;
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'RELOCALIZE_POSE',
        x: Number((rp.x + state.scene.cx).toFixed(2)),
        y: Number((rp.y + state.scene.cy).toFixed(2)),
        z: Number((rp.z + state.scene.floorZ).toFixed(2)),
        yaw: Number((rp.yaw || 0).toFixed(3))
      }));
    }
  }

  canvas.addEventListener('pointerdown', function(e) {
    if (state.viewportMode === 'mini') return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey });
    if (pointers.size === 1) {
      tapCandidate = { x: e.clientX, y: e.clientY, moved: false };
      if (state.interactionMode === 'relocalize' && e.button !== 2 && !e.shiftKey) {
        var groundZ = resolvePickPlaneZ();
        var hit = intersectPlaneZ(e.clientX, e.clientY, groundZ) || findBestPointHit(e.clientX, e.clientY);
        if (hit) {
          var initYaw = state.relocDraft ? state.relocDraft.yaw : (state.scene && state.scene.robot && state.scene.robot.yaw != null ? state.scene.robot.yaw : 0);
          relocDrag = { active: true, pointerId: e.pointerId, startClientX: e.clientX, startClientY: e.clientY, x: hit.x, y: hit.y, z: groundZ, yaw: initYaw };
          state.relocDraft = { x: hit.x, y: hit.y, z: groundZ, yaw: initYaw };
          markDirty();
        }
      }
    } else {
      tapCandidate = null;
      relocDrag = null;
    }
  });
  canvas.addEventListener('pointermove', function(e) {
    if (!pointers.has(e.pointerId)) return;
    var prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: prev.button, shift: e.shiftKey || prev.shift });
    if (pointers.size === 1 && relocDrag && relocDrag.active && relocDrag.pointerId === e.pointerId) {
      if (Math.hypot(e.clientX - relocDrag.startClientX, e.clientY - relocDrag.startClientY) > 6) {
        if (tapCandidate) tapCandidate.moved = true;
        var aim = intersectPlaneZ(e.clientX, e.clientY, relocDrag.z) || intersectPlaneZ(e.clientX, e.clientY, 0);
        if (aim && Math.hypot(aim.x - relocDrag.x, aim.y - relocDrag.y) > 0.08) {
          relocDrag.yaw = Math.atan2(aim.y - relocDrag.y, aim.x - relocDrag.x);
          state.relocDraft = { x: relocDrag.x, y: relocDrag.y, z: relocDrag.z, yaw: relocDrag.yaw };
          markDirty();
        }
      }
      return;
    }
    if (pointers.size === 1) {
      var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      if (tapCandidate && Math.hypot(e.clientX - tapCandidate.x, e.clientY - tapCandidate.y) > 6) {
        tapCandidate.moved = true;
      }
      if (prev.button === 2 || prev.shift || state.preset === 'top') {
        var r = state.scene ? state.scene.radius : 12;
        var panScale = (r * 0.0032) * state.zoom;
        var sy = Math.sin(state.yaw), cy = Math.cos(state.yaw);
        state.panX += (sy * dx - cy * dy) * panScale;
        state.panY += (-cy * dx - sy * dy) * panScale;
        state.targetPanX = state.panX;
        state.targetPanY = state.panY;
        if (state.followRobot && Math.hypot(dx, dy) > 1.5) {
          state.followRobot = false;
          if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'USER_PAN' }));
          }
        }
      } else {
        state.yaw -= dx * 0.0085;
        state.pitch = Math.max(0.14, Math.min(1.54, state.pitch + dy * 0.0075));
        state.targetYaw = state.yaw;
        state.targetPitch = state.pitch;
      }
      markDirty();
    } else if (pointers.size === 2) {
      var arr = Array.from(pointers.values());
      var d = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
      var mid = { x: (arr[0].x + arr[1].x) * 0.5, y: (arr[0].y + arr[1].y) * 0.5 };
      if (lastPinchDist !== null && d > 0) {
        state.zoom = Math.max(0.28, Math.min(3.8, state.zoom * (lastPinchDist / d)));
        state.targetZoom = state.zoom;
      }
      if (lastPinchMid !== null) {
        var pdx = mid.x - lastPinchMid.x, pdy = mid.y - lastPinchMid.y;
        var r2 = state.scene ? state.scene.radius : 12;
        var ps = (r2 * 0.0032) * state.zoom;
        var sy2 = Math.sin(state.yaw), cy2 = Math.cos(state.yaw);
        state.panX += (sy2 * pdx - cy2 * pdy) * ps;
        state.panY += (-cy2 * pdx - sy2 * pdy) * ps;
        state.targetPanX = state.panX;
        state.targetPanY = state.panY;
        if (state.followRobot && Math.hypot(pdx, pdy) > 2) {
          state.followRobot = false;
          if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'USER_PAN' }));
          }
        }
      }
      lastPinchDist = d;
      lastPinchMid = mid;
      markDirty();
    }
  });
  function releasePointer(e) {
    if (relocDrag && relocDrag.active && relocDrag.pointerId === e.pointerId && pointers.size === 1) {
      emitRelocPose({ x: relocDrag.x, y: relocDrag.y, z: relocDrag.z, yaw: relocDrag.yaw });
      relocDrag = null;
      tapCandidate = null;
      pointers.delete(e.pointerId);
      return;
    }
    relocDrag = null;
    if (tapCandidate && !tapCandidate.moved && pointers.size === 1) {
      var now = Date.now();
      if (now - lastTapTs < 280 && state.interactionMode === 'measure') {
        window.__dosoPointCloud.reset(state.preset || 'iso');
      } else {
        pickAtClientPos(e.clientX, e.clientY);
      }
      lastTapTs = now;
    }
    tapCandidate = null;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) { lastPinchDist = null; lastPinchMid = null; }
  }
  function cancelPointer(e) {
    relocDrag = null;
    tapCandidate = null;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) { lastPinchDist = null; lastPinchMid = null; }
    markDirty();
  }
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', cancelPointer);
  canvas.addEventListener('contextmenu', function(e) { e.preventDefault(); });
  canvas.addEventListener('wheel', function(e) {
    e.preventDefault();
    var factor = e.deltaY > 0 ? 1.12 : 0.89;
    state.targetZoom = Math.max(0.28, Math.min(3.8, state.targetZoom * factor));
    markDirty();
  }, { passive: false });
  window.addEventListener('resize', markDirty);

  window.__dosoPointCloud = {
    setScene: function(scene) {
      var prevRobot = state.scene ? state.scene.robot : null;
      state.scene = scene;
      if (scene && scene.robot == null && prevRobot != null) {
        state.scene.robot = prevRobot;
      }
      state.verts = unpackScene(scene);
      state.picked = null;
      if (hasGl) uploadSceneGl();
      markDirty();
    },
    setRobotPose: function(robot) {
      if (!state.scene) return;
      state.scene.robot = robot || null;
      if (state.followRobot && state.scene.robot) {
        state.targetPanX = state.scene.robot.x;
        state.targetPanY = state.scene.robot.y;
      }
      if (hasGl) uploadOverlaysGl();
      markDirty();
    },
    clearPicked: function() {
      state.picked = null;
      if (hasGl) uploadOverlaysGl();
      markDirty();
    },
    setPreset: function(preset) {
      state.preset = preset === 'top' ? 'top' : 'iso';
      state.targetPitch = state.preset === 'top' ? 1.54 : 0.62;
      markDirty();
    },
    setZoom: function(zoom) {
      state.targetZoom = Math.max(0.28, Math.min(3.8, zoom));
      markDirty();
    },
    setInsetLeft: function(px) {
      state.targetInsetLeft = Math.max(0, Number(px) || 0);
      markDirty();
    },
    setInteractionMode: function(mode) {
      state.interactionMode = mode === 'navigate' || mode === 'relocalize' ? mode : 'measure';
      if (state.interactionMode !== 'relocalize') {
        state.relocDraft = null;
      }
      markDirty();
    },
    setOverlay: function(overlay) {
      state.navOverlay = overlay || null;
      if (!overlay || !overlay.relocalizePose) {
        state.relocDraft = null;
      }
      markDirty();
    },
    setFollowRobot: function(enabled) {
      state.followRobot = state.viewportMode === 'mini' ? true : Boolean(enabled);
      if (state.followRobot && state.scene && state.scene.robot) {
        state.targetPanX = state.scene.robot.x;
        state.targetPanY = state.scene.robot.y;
      }
      markDirty();
    },
    setViewportMode: function(mode) {
      state.viewportMode = mode === 'mini' ? 'mini' : 'full';
      if (axesCanvas) axesCanvas.style.display = state.viewportMode === 'mini' ? 'none' : 'block';
      if (state.viewportMode === 'mini') {
        state.followRobot = true;
        if (state.scene && state.scene.robot) {
          state.targetPanX = state.scene.robot.x;
          state.targetPanY = state.scene.robot.y;
        }
      }
      markDirty();
    },
    setPaletteMode: function(mode, customBgHex) {
      applyPalette(mode, customBgHex);
    },
    setZSliceRange: function(range) {
      if (Array.isArray(range) && range.length >= 2 && isFinite(range[0]) && isFinite(range[1])) {
        state.zSlice = range[0] <= range[1] ? [range[0], range[1]] : [range[1], range[0]];
      } else {
        state.zSlice = null;
      }
      markDirty();
    },
    focusPoint: function(sx, sy) {
      if (typeof sx === 'number' && typeof sy === 'number' && isFinite(sx) && isFinite(sy)) {
        state.followRobot = false;
        state.targetPanX = sx;
        state.targetPanY = sy;
        markDirty();
      }
    },
    reset: function(preset) {
      var resolved = preset === 'top' || preset === 'iso' ? preset : (state.preset || 'iso');
      state.preset = resolved;
      state.targetYaw = -0.68;
      state.targetPitch = resolved === 'top' ? 1.54 : 0.62;
      state.targetZoom = 1.0;
      state.targetPanX = 0;
      state.targetPanY = 0;
      state.picked = null;
      state.relocDraft = null;
      if (hasGl) uploadOverlaysGl();
      markDirty();
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'PICK', clear: true }));
      }
    }
  };
  if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'READY' }));
  }
})();
</script>
</body>
</html>`;
}

type PackedNavOverlay = Readonly<{
  path: readonly Readonly<{ x: number; y: number; z: number }>[];
  localPath: readonly Readonly<{ x: number; y: number; z: number }>[];
  pathMode: 'preview' | 'active';
  goal: Readonly<{ x: number; y: number; z: number; yaw: number | null }> | null;
  noGoZones: readonly Readonly<{ id: string; name: string; points: readonly Readonly<{ x: number; y: number }>[] }>[];
  pois: readonly Readonly<{ id: string; name: string; x: number; y: number; z: number }>[];
  waypoints: readonly Readonly<{
    id: string;
    x: number;
    y: number;
    z: number;
    label: string;
    passThrough?: boolean;
    dwellS?: number;
    blocked?: boolean;
    completed?: boolean;
  }>[];
  activeWaypointIndex: number | null;
  directedExplore: Readonly<{ x: number; y: number; z: number }> | null;
  draftNoGo: readonly Readonly<{ x: number; y: number }>[];
  relocalizePose: RelocalizePoseTarget | null;
  liveScan: readonly Readonly<{ x: number; y: number; z: number }>[];
  glassWalls: readonly Readonly<{ x1: number; y1: number; x2: number; y2: number }>[];
}>;

function packNavOverlayForScene(
  scene: PackedCloudScene,
  input: {
    plannedPath?: PointCloudPathOverlay | null;
    goalMarker?: PointCloudGoalMarker | null;
    noGoZones?: readonly PointCloudNoGoZone[];
    pois?: readonly PointCloudPoiMarker[];
    routeWaypoints?: readonly PointCloudRouteWaypoint[];
    activeWaypointIndex?: number | null;
    directedExploreTarget?: PointCloudDirectedExploreTarget | null;
    draftNoGoCorners?: readonly Readonly<{ x: number; y: number; z?: number | null }>[];
    relocalizePose?: RelocalizePoseTarget | null;
    liveScanPoints?: readonly PointCloudLiveScanPoint[];
    glassWalls?: readonly PointCloudGlassWall[];
  },
): PackedNavOverlay | null {
  const path = input.plannedPath?.points
    ? input.plannedPath.points.map(p => ({
        x: Number((p.x - scene.cx).toFixed(3)),
        y: Number((p.y - scene.cy).toFixed(3)),
        z: Number((((typeof p.z === 'number' && Number.isFinite(p.z) ? p.z : scene.floorZ) - scene.floorZ) + 0.06).toFixed(3)),
      }))
    : [];
  const localPath = input.plannedPath?.localPoints
    ? input.plannedPath.localPoints.map(p => ({
        x: Number((p.x - scene.cx).toFixed(3)),
        y: Number((p.y - scene.cy).toFixed(3)),
        z: Number((((typeof p.z === 'number' && Number.isFinite(p.z) ? p.z : scene.floorZ) - scene.floorZ) + 0.1).toFixed(3)),
      }))
    : [];
  const goal = input.goalMarker && Number.isFinite(input.goalMarker.x) && Number.isFinite(input.goalMarker.y)
    ? {
        x: Number((input.goalMarker.x - scene.cx).toFixed(3)),
        y: Number((input.goalMarker.y - scene.cy).toFixed(3)),
        z: Number((((typeof input.goalMarker.z === 'number' && Number.isFinite(input.goalMarker.z) ? input.goalMarker.z : scene.floorZ) - scene.floorZ) + 0.08).toFixed(3)),
        yaw: typeof input.goalMarker.yaw === 'number' && Number.isFinite(input.goalMarker.yaw) ? input.goalMarker.yaw : null,
      }
    : null;
  const noGoZones = (input.noGoZones ?? []).map(zone => ({
    id: zone.id,
    name: zone.name ?? '',
    points: zone.points.map(pt => ({
      x: Number((pt.x - scene.cx).toFixed(3)),
      y: Number((pt.y - scene.cy).toFixed(3)),
    })),
  }));
  const pois = (input.pois ?? []).map(poi => ({
    id: poi.id,
    name: poi.name,
    x: Number((poi.x - scene.cx).toFixed(3)),
    y: Number((poi.y - scene.cy).toFixed(3)),
    z: Number((((typeof poi.z === 'number' && Number.isFinite(poi.z) ? poi.z : scene.floorZ) - scene.floorZ) + 0.08).toFixed(3)),
  }));
  const waypoints = (input.routeWaypoints ?? []).map((wp, idx) => ({
    id: wp.id,
    label: wp.label ?? String(idx + 1),
    x: Number((wp.x - scene.cx).toFixed(3)),
    y: Number((wp.y - scene.cy).toFixed(3)),
    z: Number((((typeof wp.z === 'number' && Number.isFinite(wp.z) ? wp.z : scene.floorZ) - scene.floorZ) + 0.09).toFixed(3)),
    ...(wp.passThrough !== undefined ? { passThrough: wp.passThrough } : {}),
    ...(typeof wp.dwellS === 'number' && wp.dwellS > 0 ? { dwellS: wp.dwellS } : {}),
    ...(wp.blocked ? { blocked: true } : {}),
    ...(wp.completed ? { completed: true } : {}),
  }));
  const activeWaypointIndex = typeof input.activeWaypointIndex === 'number' && Number.isFinite(input.activeWaypointIndex)
    ? Math.max(0, Math.round(input.activeWaypointIndex))
    : null;
  const directedExplore = input.directedExploreTarget && Number.isFinite(input.directedExploreTarget.x) && Number.isFinite(input.directedExploreTarget.y)
    ? {
        x: Number((input.directedExploreTarget.x - scene.cx).toFixed(3)),
        y: Number((input.directedExploreTarget.y - scene.cy).toFixed(3)),
        z: Number((((typeof input.directedExploreTarget.z === 'number' && Number.isFinite(input.directedExploreTarget.z) ? input.directedExploreTarget.z : scene.floorZ) - scene.floorZ) + 0.1).toFixed(3)),
      }
    : null;
  const draftNoGo = (input.draftNoGoCorners ?? [])
    .filter(pt => Number.isFinite(pt.x) && Number.isFinite(pt.y))
    .map(pt => ({
      x: Number((pt.x - scene.cx).toFixed(3)),
      y: Number((pt.y - scene.cy).toFixed(3)),
    }));
  const relocalizePose = input.relocalizePose && Number.isFinite(input.relocalizePose.x) && Number.isFinite(input.relocalizePose.y)
    ? {
        x: Number((input.relocalizePose.x - scene.cx).toFixed(3)),
        y: Number((input.relocalizePose.y - scene.cy).toFixed(3)),
        z: Number((((Number.isFinite(input.relocalizePose.z) ? input.relocalizePose.z : scene.floorZ) - scene.floorZ) + 0.1).toFixed(3)),
        yaw: Number.isFinite(input.relocalizePose.yaw) ? input.relocalizePose.yaw : 0,
      }
    : null;
  const rawScan = input.liveScanPoints ?? [];
  const scanStride = rawScan.length > MAX_LIVE_SCAN_POINTS ? Math.ceil(rawScan.length / MAX_LIVE_SCAN_POINTS) : 1;
  const liveScan: Array<Readonly<{ x: number; y: number; z: number }>> = [];
  for (let i = 0; i < rawScan.length; i += scanStride) {
    const pt = rawScan[i];
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    const pz = typeof pt.z === 'number' && Number.isFinite(pt.z) ? pt.z : scene.floorZ;
    liveScan.push({
      x: Number((pt.x - scene.cx).toFixed(3)),
      y: Number((pt.y - scene.cy).toFixed(3)),
      z: Number(((pz - scene.floorZ) + 0.14).toFixed(3)),
    });
  }
  const glassWalls = (input.glassWalls ?? [])
    .filter(w => w && Number.isFinite(w.x1) && Number.isFinite(w.y1) && Number.isFinite(w.x2) && Number.isFinite(w.y2))
    .map(w => ({
      x1: Number((w.x1 - scene.cx).toFixed(3)),
      y1: Number((w.y1 - scene.cy).toFixed(3)),
      x2: Number((w.x2 - scene.cx).toFixed(3)),
      y2: Number((w.y2 - scene.cy).toFixed(3)),
    }));
  if (path.length === 0 && localPath.length === 0 && !goal && noGoZones.length === 0 && pois.length === 0 && waypoints.length === 0 && !directedExplore && draftNoGo.length === 0 && !relocalizePose && liveScan.length === 0 && glassWalls.length === 0) {
    return null;
  }
  return {
    path,
    localPath,
    pathMode: input.plannedPath?.mode ?? 'active',
    goal,
    noGoZones,
    pois,
    waypoints,
    activeWaypointIndex,
    directedExplore,
    draftNoGo,
    relocalizePose,
    liveScan,
    glassWalls,
  };
}

function packRobotPoseForScene(
  scene: PackedCloudScene,
  robotPose?: PointCloudRobotPose | null,
): PackedCloudScene['robot'] {
  if (!robotPose || !Number.isFinite(robotPose.x) || !Number.isFinite(robotPose.y)) {
    return null;
  }
  const hasValidRobotZ = typeof robotPose.z === 'number' && Number.isFinite(robotPose.z);
  const groundZ = hasValidRobotZ ? (robotPose.z! - scene.floorZ) : null;
  const rz = groundZ !== null ? groundZ + 0.35 : 0.45;
  return {
    x: Number((robotPose.x - scene.cx).toFixed(2)),
    y: Number((robotPose.y - scene.cy).toFixed(2)),
    z: Number(rz.toFixed(2)),
    groundZ: groundZ !== null ? Number(groundZ.toFixed(2)) : null,
    yaw: typeof robotPose.yaw === 'number' && Number.isFinite(robotPose.yaw)
      ? Number(robotPose.yaw.toFixed(3))
      : null,
  };
}

function WebPointCloudCanvas({
  scene,
  robot,
  cameraPreset,
  zoomLevel,
  resetToken,
  clearPickedToken = 0,
  backgroundColor = '#000000',
  viewportInsetLeft = 0,
  interactionMode = 'measure',
  overlay = null,
  followRobot = false,
  focusTarget = null,
  viewportMode = 'full',
  paletteMode = 'dark',
  zSliceRange = null,
  onPickPoint,
  onRelocalizePoseChange,
  onUserPan,
}: {
  scene: PackedCloudScene;
  robot: PackedCloudScene['robot'];
  cameraPreset: 'iso' | 'top';
  zoomLevel: number;
  resetToken: number;
  clearPickedToken?: number;
  backgroundColor?: string;
  viewportInsetLeft?: number;
  interactionMode?: PointCloudInteractionMode;
  overlay?: PackedNavOverlay | null;
  followRobot?: boolean;
  focusTarget?: PointCloudFocusTarget | null;
  viewportMode?: PointCloudViewportMode;
  paletteMode?: PointCloudPaletteMode;
  zSliceRange?: readonly [number, number] | null;
  onPickPoint?: (picked: PickedPointCloudTarget | null) => void;
  onRelocalizePoseChange?: (pose: RelocalizePoseTarget | null) => void;
  onUserPan?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraRef = useRef({ yaw: -0.68, pitch: cameraPreset === 'top' ? 1.54 : 0.62, zoom: 1.0, panX: 0, panY: 0 });
  const pickedRef = useRef<{ x: number; y: number; z: number } | null>(null);
  const pickSeqRef = useRef(0);
  const relocDraftRef = useRef<RelocalizePoseTarget | null>(null);
  const robotRef = useRef<PackedCloudScene['robot']>(robot);
  robotRef.current = robot;
  const overlayRef = useRef<PackedNavOverlay | null>(overlay);
  overlayRef.current = overlay;
  const interactionModeRef = useRef<PointCloudInteractionMode>(interactionMode);
  interactionModeRef.current = interactionMode;
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; x: number; y: number; moved: boolean; pan: boolean; reloc: boolean }>({
    active: false, startX: 0, startY: 0, x: 0, y: 0, moved: false, pan: false, reloc: false,
  });
  const onPickRef = useRef(onPickPoint);
  onPickRef.current = onPickPoint;
  const onRelocRef = useRef(onRelocalizePoseChange);
  onRelocRef.current = onRelocalizePoseChange;
  const onUserPanRef = useRef(onUserPan);
  onUserPanRef.current = onUserPan;
  const followRobotRef = useRef(followRobot);
  followRobotRef.current = followRobot;
  const scheduleDrawRef = useRef<(() => void) | null>(null);
  const cameraPresetRef = useRef(cameraPreset);
  cameraPresetRef.current = cameraPreset;
  const bgRef = useRef(backgroundColor);
  bgRef.current = backgroundColor;
  const insetRef = useRef(viewportInsetLeft);
  insetRef.current = viewportInsetLeft;
  const viewportModeRef = useRef<PointCloudViewportMode>(viewportMode);
  viewportModeRef.current = viewportMode;
  const paletteModeRef = useRef<PointCloudPaletteMode>(paletteMode);
  paletteModeRef.current = paletteMode;
  const zSliceRef = useRef<readonly [number, number] | null>(zSliceRange);
  zSliceRef.current = zSliceRange;

  useEffect(() => {
    if (followRobot && robot) {
      cameraRef.current.panX = robot.x;
      cameraRef.current.panY = robot.y;
    }
    scheduleDrawRef.current?.();
  }, [followRobot, robot]);

  useEffect(() => {
    if (clearPickedToken <= 0) return;
    pickedRef.current = null;
    scheduleDrawRef.current?.();
  }, [clearPickedToken]);

  useEffect(() => {
    if (!focusTarget || !Number.isFinite(focusTarget.x) || !Number.isFinite(focusTarget.y)) return;
    cameraRef.current.panX = focusTarget.x - scene.cx;
    cameraRef.current.panY = focusTarget.y - scene.cy;
    scheduleDrawRef.current?.();
  }, [focusTarget?.token, focusTarget?.x, focusTarget?.y, scene.cx, scene.cy]);

  useEffect(() => {
    cameraRef.current = {
      yaw: -0.68,
      pitch: cameraPresetRef.current === 'top' ? 1.54 : 0.62,
      zoom: 1.0,
      panX: 0,
      panY: 0,
    };
    pickedRef.current = null;
    onPickRef.current?.(null);
    scheduleDrawRef.current?.();
  }, [resetToken, scene]);

  useEffect(() => {
    cameraRef.current.pitch = cameraPreset === 'top' ? 1.54 : 0.62;
    scheduleDrawRef.current?.();
  }, [cameraPreset]);

  useEffect(() => {
    cameraRef.current.zoom = Math.max(0.28, Math.min(3.8, zoomLevel));
    scheduleDrawRef.current?.();
  }, [zoomLevel]);

  useEffect(() => {
    if (interactionMode !== 'relocalize') relocDraftRef.current = null;
    if (!overlay?.relocalizePose) relocDraftRef.current = null;
    scheduleDrawRef.current?.();
  }, [backgroundColor, viewportInsetLeft, overlay, interactionMode, viewportMode, paletteMode, zSliceRange]);

  const unpacked = useMemo(() => {
    const inv = 1 / scene.scale;
    const n = scene.pointCount;
    const coords = new Float32Array(n * 3);
    const elev = new Uint8Array(n);
    const p = scene.packed;
    for (let i = 0, po = 0, co = 0; i < n; i += 1, po += 4, co += 3) {
      coords[co] = p[po] * inv;
      coords[co + 1] = p[po + 1] * inv;
      coords[co + 2] = p[po + 2] * inv;
      const eb = p[po + 3];
      elev[i] = eb < 0 ? 0 : eb > 255 ? 255 : eb;
    }
    return {
      coords,
      elev,
      projX: new Float32Array(n),
      projY: new Float32Array(n),
      projD: new Float32Array(n),
      projE: new Uint8Array(n),
      order: new Int32Array(n),
    };
  }, [scene]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const mView = new Float32Array(16);
    const mProj = new Float32Array(16);
    const mMvp = new Float32Array(16);
    const ptOut = [0, 0, 0];

    const mul4Into = (a: Float32Array, b: Float32Array, o: Float32Array) => {
      for (let c = 0; c < 4; c += 1) {
        const c4 = c * 4;
        const b0 = b[c4], b1 = b[c4 + 1], b2 = b[c4 + 2], b3 = b[c4 + 3];
        o[c4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
        o[c4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
        o[c4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
        o[c4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
      }
      return o;
    };

    const perspectiveInto = (fovRad: number, aspect: number, near: number, far: number, m: Float32Array) => {
      const f = 1 / Math.tan(fovRad * 0.5);
      const nf = 1 / (near - far);
      m.fill(0);
      m[0] = f / Math.max(0.1, aspect);
      m[5] = f;
      m[10] = (far + near) * nf;
      m[11] = -1;
      m[14] = 2 * far * near * nf;
      return m;
    };

    const lookAtInto = (
      ex: number, ey: number, ez: number,
      tx: number, ty: number, tz: number,
      ux: number, uy: number, uz: number,
      m: Float32Array,
    ) => {
      let zx = ex - tx;
      let zy = ey - ty;
      let zz = ez - tz;
      const zl = Math.hypot(zx, zy, zz) || 1;
      zx /= zl; zy /= zl; zz /= zl;
      let xx = uy * zz - uz * zy;
      let xy = uz * zx - ux * zz;
      let xz = ux * zy - uy * zx;
      const xl = Math.hypot(xx, xy, xz) || 1;
      xx /= xl; xy /= xl; xz /= xl;
      const yx = zy * xz - zz * xy;
      const yy = zz * xx - zx * xz;
      const yz = zx * xy - zy * xx;
      m[0] = xx; m[4] = xy; m[8]  = xz; m[12] = -(xx * ex + xy * ey + xz * ez);
      m[1] = yx; m[5] = yy; m[9]  = yz; m[13] = -(yx * ex + yy * ey + yz * ez);
      m[2] = zx; m[6] = zy; m[10] = zz; m[14] = -(zx * ex + zy * ey + zz * ez);
      m[3] = 0;  m[7] = 0;  m[11] = 0;  m[15] = 1;
      return m;
    };

    const computeMvp = (w: number, h: number, dpr: number) => {
      const { yaw, pitch, zoom, panX, panY } = cameraRef.current;
      const dist = Math.max(2.0, scene.radius * 1.98 * zoom);
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const tx = panX;
      const ty = panY;
      const tz = scene.radius * 0.04;
      const ux = pitch > 1.52 ? -cy : 0;
      const uy = pitch > 1.52 ? -sy : 0;
      const uz = pitch > 1.52 ? 0 : 1;
      lookAtInto(tx + dist * cp * cy, ty + dist * cp * sy, tz + dist * sp, tx, ty, tz, ux, uy, uz, mView);
      perspectiveInto((42 * Math.PI) / 180, w / Math.max(1, h), 0.1, dist * 8 + 60, mProj);
      if (insetRef.current > 0 && w > 0) {
        mProj[8] = -(insetRef.current * dpr) / w;
      }
      mul4Into(mProj, mView, mMvp);
      return { mvp: mMvp, view: mView };
    };

    const projectInto = (m: Float32Array, x: number, y: number, z: number, w: number, h: number, out: number[]) => {
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
      const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
      const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (cw <= 0.1) return false;
      const invW = 1 / cw;
      out[0] = ((cx * invW) * 0.5 + 0.5) * w;
      out[1] = (0.5 - (cy * invW) * 0.5) * h;
      out[2] = cw;
      return true;
    };

    let rafId = 0;
    let lastDrawTs = 0;
    let miniTimer: ReturnType<typeof setTimeout> | null = null;

    const drawFrame = () => {
      rafId = 0;
      lastDrawTs = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
      const dpr = Math.min(2, typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const { mvp, view } = computeMvp(w, h, dpr);
      const isMini = viewportModeRef.current === 'mini';
      const isDay = paletteModeRef.current === 'daylight';
      const activeLut = isDay ? DAYLIGHT_ELEVATION_RGBA_LUT : ELEVATION_RGBA_LUT;
      const zSlice = zSliceRef.current;

      ctx.fillStyle = bgRef.current;
      ctx.fillRect(0, 0, w, h);

      // Subtle neutral monochrome 3D ground grid (zero blue tint)
      ctx.lineWidth = 1 * dpr;
      ctx.strokeStyle = isDay ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.065)';
      ctx.beginPath();
      for (let v = -scene.gridHalf; v <= scene.gridHalf; v += scene.gridStep) {
        if (projectInto(mvp, -scene.gridHalf, v, 0, w, h, ptOut)) {
          const ax = ptOut[0], ay = ptOut[1];
          if (projectInto(mvp, scene.gridHalf, v, 0, w, h, ptOut)) { ctx.moveTo(ax, ay); ctx.lineTo(ptOut[0], ptOut[1]); }
        }
        if (projectInto(mvp, v, -scene.gridHalf, 0, w, h, ptOut)) {
          const bx = ptOut[0], by = ptOut[1];
          if (projectInto(mvp, v, scene.gridHalf, 0, w, h, ptOut)) { ctx.moveTo(bx, by); ctx.lineTo(ptOut[0], ptOut[1]); }
        }
      }
      ctx.stroke();

      // Frustum-culled depth-sorted compressed 3D point cloud
      const count = scene.pointCount;
      const { coords, elev, projX, projY, projD, projE, order } = unpacked;
      const m0 = mvp[0], m1 = mvp[1], m3 = mvp[3];
      const m4 = mvp[4], m5 = mvp[5], m7 = mvp[7];
      const m8 = mvp[8], m9 = mvp[9], m11 = mvp[11];
      const m12 = mvp[12], m13 = mvp[13], m15 = mvp[15];
      const halfW = w * 0.5;
      const halfH = h * 0.5;
      const pad = 6 * dpr;
      const zMin = zSlice ? zSlice[0] : -1e9;
      const zMax = zSlice ? zSlice[1] : 1e9;
      let vis = 0;
      for (let i = 0, co = 0; i < count; i += 1, co += 3) {
        const px = coords[co];
        const py = coords[co + 1];
        const pz = coords[co + 2];
        if (pz < zMin || pz > zMax) continue;
        const cw = m3 * px + m7 * py + m11 * pz + m15;
        if (cw <= 0.1) continue;
        const invW = 1 / cw;
        const sx = ((m0 * px + m4 * py + m8 * pz + m12) * invW + 1) * halfW;
        const sy = (1 - (m1 * px + m5 * py + m9 * pz + m13) * invW) * halfH;
        if (sx < -pad || sx > w + pad || sy < -pad || sy > h + pad) continue;
        projX[vis] = sx;
        projY[vis] = sy;
        projD[vis] = cw;
        projE[vis] = elev[i];
        order[vis] = vis;
        vis += 1;
      }
      const visOrder = order.subarray(0, vis);
      visOrder.sort((a, b) => projD[b] - projD[a]);
      const minSz = 1.5 * dpr;
      const maxSz = 3.8 * dpr;
      const scaleSz = 46 * dpr;
      let lastStyle = '';
      for (let k = 0; k < vis; k += 1) {
        const idx = visOrder[k];
        const rawSz = scaleSz / projD[idx];
        const sz = rawSz < minSz ? minSz : rawSz > maxSz ? maxSz : rawSz;
        const halfSz = sz * 0.5;
        const style = activeLut[projE[idx]];
        if (style !== lastStyle) {
          ctx.fillStyle = style;
          lastStyle = style;
        }
        ctx.fillRect(projX[idx] - halfSz, projY[idx] - halfSz, sz, sz);
      }

      // Live 3D robot pose marker
      const liveRobot = robotRef.current ?? scene.robot;
      if (liveRobot && projectInto(mvp, liveRobot.x, liveRobot.y, 0, w, h, ptOut)) {
        const b0 = ptOut[0], b1 = ptOut[1];
        if (projectInto(mvp, liveRobot.x, liveRobot.y, liveRobot.z, w, h, ptOut)) {
          const t0 = ptOut[0], t1 = ptOut[1];
          ctx.beginPath();
          ctx.moveTo(b0, b1);
          ctx.lineTo(t0, t1);
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.72)';
          ctx.lineWidth = 1.5 * dpr;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(t0, t1, 10 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(52, 211, 153, 0.28)';
          ctx.fill();

          if (liveRobot.yaw !== null) {
            const len = Math.max(1.4, scene.radius * 0.14);
            if (projectInto(mvp, liveRobot.x + Math.cos(liveRobot.yaw) * len, liveRobot.y + Math.sin(liveRobot.yaw) * len, liveRobot.z, w, h, ptOut)) {
              ctx.beginPath();
              ctx.moveTo(t0, t1);
              ctx.lineTo(ptOut[0], ptOut[1]);
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = 2.2 * dpr;
              ctx.stroke();
            }
          }

          ctx.beginPath();
          ctx.arc(t0, t1, 4.5 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = '#34D399';
          ctx.fill();
          ctx.lineWidth = 1.6 * dpr;
          ctx.strokeStyle = '#FFFFFF';
          ctx.stroke();
        }
      }

      // Interactive picked 3D target crosshair + distance tether
      if (pickedRef.current && projectInto(mvp, pickedRef.current.x, pickedRef.current.y, 0, w, h, ptOut)) {
        const pk = pickedRef.current;
        const pb0 = ptOut[0], pb1 = ptOut[1];
        if (projectInto(mvp, pk.x, pk.y, pk.z, w, h, ptOut)) {
          const pt0 = ptOut[0], pt1 = ptOut[1];
          if (liveRobot && projectInto(mvp, liveRobot.x, liveRobot.y, liveRobot.z, w, h, ptOut)) {
            ctx.save();
            ctx.setLineDash([4 * dpr, 3 * dpr]);
            ctx.beginPath();
            ctx.moveTo(ptOut[0], ptOut[1]);
            ctx.lineTo(pt0, pt1);
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.88)';
            ctx.lineWidth = 1.6 * dpr;
            ctx.stroke();
            ctx.restore();
          }
          ctx.beginPath();
          ctx.moveTo(pb0, pb1);
          ctx.lineTo(pt0, pt1);
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
          ctx.lineWidth = 1.5 * dpr;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(pt0, pt1, 7 * dpr, 0, Math.PI * 2);
          ctx.strokeStyle = '#FBBF24';
          ctx.lineWidth = 1.8 * dpr;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(pt0, pt1, 2.5 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
        }
      }

      // Navigation overlays (no-go polygons, POIs, planned path, goal pin, relocalize yaw arrow)
      const ov = overlayRef.current;
      if (ov) {
        for (const zone of ov.noGoZones) {
          if (zone.points.length < 3) continue;
          ctx.beginPath();
          let started = false;
          let sxSum = 0;
          let sySum = 0;
          let sxCnt = 0;
          for (const pt of zone.points) {
            if (projectInto(mvp, pt.x, pt.y, 0.03, w, h, ptOut)) {
              if (!started) { ctx.moveTo(ptOut[0], ptOut[1]); started = true; }
              else ctx.lineTo(ptOut[0], ptOut[1]);
              sxSum += ptOut[0];
              sySum += ptOut[1];
              sxCnt += 1;
            }
          }
          if (started) {
            ctx.closePath();
            ctx.fillStyle = isDay ? 'rgba(185, 28, 28, 0.24)' : 'rgba(239, 68, 68, 0.22)';
            ctx.fill();
            ctx.lineWidth = (isDay ? 2.0 : 1.5) * dpr;
            ctx.strokeStyle = isDay ? '#B91C1C' : 'rgba(248, 113, 113, 0.88)';
            ctx.stroke();
            if (!isMini && zone.name && sxCnt > 0) {
              ctx.font = `600 ${Math.round(10 * dpr)}px system-ui, sans-serif`;
              ctx.fillStyle = isDay ? '#7F1D1D' : '#FCA5A5';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(zone.name, sxSum / sxCnt, sySum / sxCnt);
            }
          }
        }

        if (ov.glassWalls.length > 0) {
          ctx.save();
          ctx.lineCap = 'round';
          const pA = [0, 0, 0];
          const pB = [0, 0, 0];
          const pATop = [0, 0, 0];
          const pBTop = [0, 0, 0];
          for (const gw of ov.glassWalls) {
            if (!projectInto(mvp, gw.x1, gw.y1, 0.04, w, h, pA)) continue;
            if (!projectInto(mvp, gw.x2, gw.y2, 0.04, w, h, pB)) continue;
            if (cameraPresetRef.current !== 'top' && projectInto(mvp, gw.x1, gw.y1, 1.15, w, h, pATop) && projectInto(mvp, gw.x2, gw.y2, 1.15, w, h, pBTop)) {
              ctx.beginPath();
              ctx.moveTo(pA[0], pA[1]);
              ctx.lineTo(pB[0], pB[1]);
              ctx.lineTo(pBTop[0], pBTop[1]);
              ctx.lineTo(pATop[0], pATop[1]);
              ctx.closePath();
              ctx.fillStyle = isDay ? 'rgba(14, 116, 144, 0.22)' : 'rgba(34, 211, 238, 0.20)';
              ctx.fill();
            }
            ctx.beginPath();
            ctx.moveTo(pA[0], pA[1]);
            ctx.lineTo(pB[0], pB[1]);
            ctx.strokeStyle = isDay ? 'rgba(14, 116, 144, 0.34)' : 'rgba(34, 211, 238, 0.30)';
            ctx.lineWidth = (isDay ? 7 : 6) * dpr;
            ctx.stroke();
            ctx.setLineDash([6 * dpr, 3 * dpr]);
            ctx.strokeStyle = isDay ? '#0E7490' : '#22D3EE';
            ctx.lineWidth = (isDay ? 3.0 : 2.2) * dpr;
            ctx.stroke();
            ctx.setLineDash([]);
          }
          ctx.restore();
        }

        if (ov.liveScan.length > 0) {
          const scanSz = (isMini ? 2.4 : 3.0) * dpr;
          const halfScan = scanSz * 0.5;
          ctx.fillStyle = isDay ? '#0891B2' : '#22D3EE';
          for (const sp of ov.liveScan) {
            if (sp.z < zMin || sp.z > zMax) continue;
            if (!projectInto(mvp, sp.x, sp.y, sp.z, w, h, ptOut)) continue;
            ctx.fillRect(ptOut[0] - halfScan, ptOut[1] - halfScan, scanSz, scanSz);
          }
        }

        ctx.font = `600 ${Math.round(10.5 * dpr)}px system-ui, sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (const poi of ov.pois) {
          if (!projectInto(mvp, poi.x, poi.y, poi.z, w, h, ptOut)) continue;
          const px = ptOut[0], py = ptOut[1];
          ctx.beginPath();
          ctx.arc(px, py, (isMini ? 5.5 : 7.5) * dpr, 0, Math.PI * 2);
          ctx.fillStyle = isDay ? 'rgba(180, 83, 9, 0.28)' : 'rgba(245, 158, 11, 0.24)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(px, py, (isMini ? 2.8 : 3.6) * dpr, 0, Math.PI * 2);
          ctx.fillStyle = isDay ? '#B45309' : '#FBBF24';
          ctx.fill();
          ctx.lineWidth = 1.2 * dpr;
          ctx.strokeStyle = isDay ? '#0F172A' : '#FFFFFF';
          ctx.stroke();
          if (!isMini && poi.name) {
            const tw = ctx.measureText(poi.name).width;
            ctx.fillStyle = isDay ? '#F8FAFC' : 'rgba(12, 16, 22, 0.78)';
            ctx.fillRect(px + 8 * dpr, py - 9 * dpr, tw + 10 * dpr, 18 * dpr);
            if (isDay) {
              ctx.strokeStyle = '#0F172A';
              ctx.lineWidth = 1.2 * dpr;
              ctx.strokeRect(px + 8 * dpr, py - 9 * dpr, tw + 10 * dpr, 18 * dpr);
            }
            ctx.fillStyle = isDay ? '#09090B' : '#FEF3C7';
            ctx.fillText(poi.name, px + 13 * dpr, py);
          }
        }

        if (ov.path.length >= 2) {
          const isPreview = ov.pathMode === 'preview';
          ctx.save();
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          if (isPreview) ctx.setLineDash([7 * dpr, 5 * dpr]);
          ctx.beginPath();
          let started = false;
          for (const wp of ov.path) {
            if (projectInto(mvp, wp.x, wp.y, wp.z, w, h, ptOut)) {
              if (!started) { ctx.moveTo(ptOut[0], ptOut[1]); started = true; }
              else ctx.lineTo(ptOut[0], ptOut[1]);
            }
          }
          if (started) {
            if (isDay) {
              ctx.strokeStyle = '#09090B';
              ctx.lineWidth = 7.0 * dpr;
              ctx.stroke();
              ctx.strokeStyle = isPreview ? '#1D4ED8' : '#047857';
              ctx.lineWidth = 4.2 * dpr;
              ctx.stroke();
            } else {
              ctx.strokeStyle = isPreview ? 'rgba(56, 189, 248, 0.28)' : 'rgba(16, 185, 129, 0.30)';
              ctx.lineWidth = 6 * dpr;
              ctx.stroke();
              ctx.strokeStyle = isPreview ? '#38BDF8' : '#10B981';
              ctx.lineWidth = 2.4 * dpr;
              ctx.stroke();
            }
          }
          ctx.restore();
        }

        if (ov.localPath.length >= 2) {
          ctx.save();
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          let localStarted = false;
          for (const lp of ov.localPath) {
            if (projectInto(mvp, lp.x, lp.y, lp.z, w, h, ptOut)) {
              if (!localStarted) { ctx.moveTo(ptOut[0], ptOut[1]); localStarted = true; }
              else ctx.lineTo(ptOut[0], ptOut[1]);
            }
          }
          if (localStarted) {
            ctx.strokeStyle = 'rgba(163, 230, 53, 0.34)';
            ctx.lineWidth = 6.5 * dpr;
            ctx.stroke();
            ctx.strokeStyle = '#A3E635';
            ctx.lineWidth = 2.8 * dpr;
            ctx.stroke();
          }
          ctx.restore();
        }

        if (ov.draftNoGo.length > 0) {
          const dng = ov.draftNoGo;
          if (dng.length >= 2) {
            const shapePts = dng.length === 2
              ? (() => {
                const x0 = Math.min(dng[0].x, dng[1].x), x1 = Math.max(dng[0].x, dng[1].x);
                const y0 = Math.min(dng[0].y, dng[1].y), y1 = Math.max(dng[0].y, dng[1].y);
                return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const;
              })()
              : dng.map(pt => [pt.x, pt.y] as const);
            ctx.save();
            ctx.setLineDash([5 * dpr, 4 * dpr]);
            ctx.beginPath();
            let bs = false;
            for (const [bx, by] of shapePts) {
              if (projectInto(mvp, bx, by, 0.08, w, h, ptOut)) {
                if (!bs) { ctx.moveTo(ptOut[0], ptOut[1]); bs = true; }
                else ctx.lineTo(ptOut[0], ptOut[1]);
              }
            }
            if (bs) {
              ctx.closePath();
              ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
              ctx.fill();
              ctx.lineWidth = 2.0 * dpr;
              ctx.strokeStyle = '#F87171';
              ctx.stroke();
            }
            ctx.restore();
          }
          for (const corner of dng) {
            if (projectInto(mvp, corner.x, corner.y, 0.09, w, h, ptOut)) {
              ctx.beginPath();
              ctx.arc(ptOut[0], ptOut[1], 7 * dpr, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(239, 68, 68, 0.34)';
              ctx.fill();
              ctx.beginPath();
              ctx.arc(ptOut[0], ptOut[1], 4 * dpr, 0, Math.PI * 2);
              ctx.fillStyle = '#EF4444';
              ctx.fill();
              ctx.lineWidth = 1.4 * dpr;
              ctx.strokeStyle = '#FFFFFF';
              ctx.stroke();
            }
          }
        }

        if (ov.directedExplore && projectInto(mvp, ov.directedExplore.x, ov.directedExplore.y, ov.directedExplore.z, w, h, ptOut)) {
          const dx = ptOut[0], dy = ptOut[1];
          ctx.beginPath();
          ctx.arc(dx, dy, 14 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(34, 211, 238, 0.20)';
          ctx.fill();
          ctx.lineWidth = 1.6 * dpr;
          ctx.strokeStyle = '#22D3EE';
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(dx, dy, 5 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = '#22D3EE';
          ctx.fill();
        }

        if (ov.goal && projectInto(mvp, ov.goal.x, ov.goal.y, ov.goal.z, w, h, ptOut)) {
          const gx = ptOut[0], gy = ptOut[1];
          ctx.beginPath();
          ctx.arc(gx, gy, 11 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(16, 185, 129, 0.25)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(gx, gy, 6 * dpr, 0, Math.PI * 2);
          ctx.fillStyle = '#10B981';
          ctx.fill();
          ctx.lineWidth = 2 * dpr;
          ctx.strokeStyle = '#FFFFFF';
          ctx.stroke();
        }

        if (ov.waypoints.length > 0) {
          const activeIdx = ov.activeWaypointIndex ?? -1;
          const hasPlannedCurve = ov.path.length >= 2;
          const projected: { idx: number; sx: number; sy: number; label: string; blocked: boolean; completed: boolean; stopPoint: boolean }[] = [];
          ov.waypoints.forEach((wp, wi) => {
            if (projectInto(mvp, wp.x, wp.y, wp.z, w, h, ptOut)) {
              projected.push({
                idx: wi,
                sx: ptOut[0],
                sy: ptOut[1],
                label: wp.label,
                blocked: Boolean(wp.blocked),
                completed: Boolean(wp.completed),
                stopPoint: wp.passThrough === false || (typeof wp.dwellS === 'number' && wp.dwellS > 0),
              });
            }
          });
          if (projected.length >= 2) {
            ctx.save();
            ctx.setLineDash(hasPlannedCurve ? [4 * dpr, 5 * dpr] : [6 * dpr, 4 * dpr]);
            ctx.beginPath();
            ctx.moveTo(projected[0].sx, projected[0].sy);
            for (let li = 1; li < projected.length; li += 1) {
              ctx.lineTo(projected[li].sx, projected[li].sy);
            }
            ctx.strokeStyle = hasPlannedCurve ? 'rgba(167, 139, 250, 0.34)' : 'rgba(167, 139, 250, 0.85)';
            ctx.lineWidth = (hasPlannedCurve ? 1.5 : 2.2) * dpr;
            ctx.stroke();
            ctx.restore();
          }
          ctx.font = `700 ${Math.round(10 * dpr)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          for (const item of projected) {
            const isCur = item.idx === activeIdx;
            if (item.blocked) {
              ctx.beginPath();
              ctx.arc(item.sx, item.sy, 13 * dpr, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(239, 68, 68, 0.30)';
              ctx.fill();
            } else if (isCur) {
              ctx.beginPath();
              ctx.arc(item.sx, item.sy, 13 * dpr, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(52, 211, 153, 0.28)';
              ctx.fill();
            }
            ctx.beginPath();
            ctx.arc(item.sx, item.sy, 8.5 * dpr, 0, Math.PI * 2);
            ctx.fillStyle = item.blocked
              ? '#EF4444'
              : isCur
                ? '#10B981'
                : item.completed
                  ? 'rgba(16, 185, 129, 0.52)'
                  : '#8B5CF6';
            ctx.fill();
            ctx.lineWidth = (item.stopPoint && !isCur && !item.blocked ? 2.2 : 1.6) * dpr;
            ctx.strokeStyle = item.stopPoint && !isCur && !item.blocked ? '#F59E0B' : '#FFFFFF';
            ctx.stroke();
            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(item.label, item.sx, item.sy + 0.5 * dpr);
          }
        }
      }

      const activeReloc = relocDraftRef.current ?? overlayRef.current?.relocalizePose ?? null;
      if (activeReloc && projectInto(mvp, activeReloc.x, activeReloc.y, activeReloc.z, w, h, ptOut)) {
        const rx = ptOut[0], ry = ptOut[1];
        const arrowLen = Math.max(1.2, scene.radius * 0.14);
        ctx.beginPath();
        ctx.arc(rx, ry, 10 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(34, 211, 238, 0.28)';
        ctx.fill();
        if (projectInto(mvp, activeReloc.x + Math.cos(activeReloc.yaw) * arrowLen, activeReloc.y + Math.sin(activeReloc.yaw) * arrowLen, activeReloc.z, w, h, ptOut)) {
          const tx = ptOut[0], ty = ptOut[1];
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(tx, ty);
          ctx.strokeStyle = '#22D3EE';
          ctx.lineWidth = 2.8 * dpr;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(rx, ry, 4.5 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = '#22D3EE';
        ctx.fill();
        ctx.lineWidth = 1.6 * dpr;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
      }

      // Live-rotating uncaptioned XYZ orientation triad at bottom-right (hidden in mini viewport)
      if (!isMini) {
        const tCx = w - 34 * dpr;
        const tCy = h - 46 * dpr;
        const tArm = 15 * dpr;
        const axisItems = [
          { name: 'X', color: isDay ? '#B91C1C' : '#E06C75', ax: view[0], ay: -view[1], az: view[2] },
          { name: 'Y', color: isDay ? '#047857' : '#34D399', ax: view[4], ay: -view[5], az: view[6] },
          { name: 'Z', color: isDay ? '#0F172A' : '#E5E5E5', ax: view[8], ay: -view[9], az: view[10] },
        ].sort((a, b) => a.az - b.az);
        ctx.save();
        ctx.lineWidth = 1.35 * dpr;
        ctx.font = `600 ${Math.round(9.5 * dpr)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const a of axisItems) {
          ctx.globalAlpha = 0.62 + Math.max(-1, Math.min(1, a.az)) * 0.34;
          ctx.strokeStyle = a.color;
          ctx.fillStyle = a.color;
          ctx.beginPath();
          ctx.moveTo(tCx, tCy);
          ctx.lineTo(tCx + a.ax * tArm, tCy + a.ay * tArm);
          ctx.stroke();
          ctx.fillText(a.name, tCx + a.ax * (tArm + 6.5 * dpr), tCy + a.ay * (tArm + 6.5 * dpr));
        }
        ctx.restore();
      }
    };

    const scheduleDraw = () => {
      if (rafId) return;
      if (viewportModeRef.current === 'mini' && lastDrawTs > 0) {
        const nowTs = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
        const elapsed = nowTs - lastDrawTs;
        if (elapsed < MINI_VIEWPORT_FRAME_INTERVAL_MS) {
          if (!miniTimer) {
            miniTimer = setTimeout(() => {
              miniTimer = null;
              scheduleDraw();
            }, Math.max(16, Math.ceil(MINI_VIEWPORT_FRAME_INTERVAL_MS - elapsed)));
          }
          return;
        }
      }
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(drawFrame);
      } else {
        drawFrame();
      }
    };
    scheduleDrawRef.current = scheduleDraw;

    const intersectPlaneZ = (clientX: number, clientY: number, targetZ: number) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      const sx = (clientX - rect.left) * dpr;
      const sy = (clientY - rect.top) * dpr;
      const ndcX = (sx / w) * 2 - 1;
      const ndcY = 1 - (sy / h) * 2;
      const { mvp } = computeMvp(w, h, dpr);
      const zVal = Number.isFinite(targetZ) ? targetZ : 0;
      const a11 = mvp[0] - ndcX * mvp[3];
      const a12 = mvp[4] - ndcX * mvp[7];
      const b1 = ndcX * (mvp[11] * zVal + mvp[15]) - (mvp[8] * zVal + mvp[12]);
      const a21 = mvp[1] - ndcY * mvp[3];
      const a22 = mvp[5] - ndcY * mvp[7];
      const b2 = ndcY * (mvp[11] * zVal + mvp[15]) - (mvp[9] * zVal + mvp[13]);
      const det = a11 * a22 - a12 * a21;
      if (Math.abs(det) < 1e-6) return null;
      const ix = (b1 * a22 - b2 * a12) / det;
      const iy = (a11 * b2 - a21 * b1) / det;
      const cw = mvp[3] * ix + mvp[7] * iy + mvp[11] * zVal + mvp[15];
      if (cw <= 0.1 || Math.hypot(ix, iy) > Math.max(40, scene.radius * 3.5)) return null;
      return { x: ix, y: iy, z: zVal };
    };

    const findBestHit = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      const sx = (clientX - rect.left) * dpr;
      const sy = (clientY - rect.top) * dpr;
      const { mvp } = computeMvp(w, h, dpr);
      const maxDistSq = (18 * dpr) * (18 * dpr);
      let bestDistSq = maxDistSq;
      let bestDepth = Infinity;
      let bestIdx = -1;
      const { coords } = unpacked;
      const halfW = w * 0.5, halfH = h * 0.5;
      const m0 = mvp[0], m1 = mvp[1], m3 = mvp[3];
      const m4 = mvp[4], m5 = mvp[5], m7 = mvp[7];
      const m8 = mvp[8], m9 = mvp[9], m11 = mvp[11];
      const m12 = mvp[12], m13 = mvp[13], m15 = mvp[15];
      const zSlice = zSliceRef.current;
      const zMin = zSlice ? zSlice[0] : -1e9;
      const zMax = zSlice ? zSlice[1] : 1e9;
      for (let i = 0, co = 0; i < scene.pointCount; i += 1, co += 3) {
        const vx = coords[co], vy = coords[co + 1], vz = coords[co + 2];
        if (vz < zMin || vz > zMax) continue;
        const cw = m3 * vx + m7 * vy + m11 * vz + m15;
        if (cw <= 0.1) continue;
        const invW = 1 / cw;
        const px = ((m0 * vx + m4 * vy + m8 * vz + m12) * invW + 1) * halfW;
        const py = (1 - (m1 * vx + m5 * vy + m9 * vz + m13) * invW) * halfH;
        const dx = px - sx;
        const dy = py - sy;
        const d2 = dx * dx + dy * dy;
        if (d2 < maxDistSq) {
          if (cw < bestDepth - 0.18 || (Math.abs(cw - bestDepth) <= 0.18 && d2 < bestDistSq)) {
            bestDepth = cw;
            bestDistSq = d2;
            bestIdx = co;
          }
        }
      }
      return bestIdx >= 0 ? { x: coords[bestIdx], y: coords[bestIdx + 1], z: coords[bestIdx + 2] } : null;
    };

    const resolvePickPlaneZ = () => {
      const activeSlice = zSliceRef.current;
      if (activeSlice && Number.isFinite(activeSlice[0]) && Number.isFinite(activeSlice[1])) {
        return activeSlice[0];
      }
      const liveRobot = robotRef.current ?? scene.robot;
      if (liveRobot && typeof liveRobot.groundZ === 'number' && Number.isFinite(liveRobot.groundZ)) {
        return liveRobot.groundZ;
      }
      return 0;
    };

    const pickAt = (clientX: number, clientY: number) => {
      let best: { x: number; y: number; z: number } | null = null;
      if (interactionModeRef.current === 'navigate') {
        const activeSlice = zSliceRef.current;
        const hasActiveSlice = Boolean(activeSlice && Number.isFinite(activeSlice[0]) && Number.isFinite(activeSlice[1]));
        const planeZ = resolvePickPlaneZ();
        const planeHit = intersectPlaneZ(clientX, clientY, planeZ);
        if (planeHit) {
          best = { x: planeHit.x, y: planeHit.y, z: planeZ };
        } else {
          const fb = findBestHit(clientX, clientY);
          if (fb) best = { x: fb.x, y: fb.y, z: hasActiveSlice && activeSlice ? Math.max(activeSlice[0], Math.min(activeSlice[1], fb.z)) : planeZ };
        }
      } else {
        best = findBestHit(clientX, clientY);
      }
      pickedRef.current = best;
      scheduleDraw();
      if (best) {
        const liveRobot = robotRef.current ?? scene.robot;
        pickSeqRef.current += 1;
        onPickRef.current?.({
          tapId: pickSeqRef.current,
          x: Number((best.x + scene.cx).toFixed(2)),
          y: Number((best.y + scene.cy).toFixed(2)),
          z: Number((best.z + scene.floorZ).toFixed(2)),
          distanceFromRobotM: liveRobot
            ? Number(Math.hypot(best.x - liveRobot.x, best.y - liveRobot.y).toFixed(1))
            : null,
        });
      } else {
        onPickRef.current?.(null);
      }
    };

    scheduleDraw();
    const onDown = (e: PointerEvent) => {
      if (viewportModeRef.current === 'mini') return;
      const dragMode = resolveSinglePointerDragMode(cameraPresetRef.current, {
        secondaryButton: e.button === 2,
        shiftKey: e.shiftKey,
        interactionMode: interactionModeRef.current,
      });
      const isReloc = dragMode === 'relocalize';
      let startedReloc = false;
      if (isReloc) {
        const groundZ = resolvePickPlaneZ();
        const hit = intersectPlaneZ(e.clientX, e.clientY, groundZ) ?? findBestHit(e.clientX, e.clientY);
        if (hit) {
          const liveRobot = robotRef.current ?? scene.robot;
          const initYaw = relocDraftRef.current?.yaw ?? liveRobot?.yaw ?? 0;
          relocDraftRef.current = { x: hit.x, y: hit.y, z: groundZ, yaw: initYaw };
          startedReloc = true;
          scheduleDraw();
        }
      }
      dragRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        moved: false,
        pan: dragMode === 'pan',
        reloc: startedReloc,
      };
    };
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.x;
      const dy = e.clientY - dragRef.current.y;
      if (Math.hypot(e.clientX - dragRef.current.startX, e.clientY - dragRef.current.startY) > 5) {
        dragRef.current.moved = true;
      }
      dragRef.current.x = e.clientX;
      dragRef.current.y = e.clientY;
      if (dragRef.current.reloc && relocDraftRef.current) {
        if (dragRef.current.moved) {
          const aim = intersectPlaneZ(e.clientX, e.clientY, relocDraftRef.current.z) ?? intersectPlaneZ(e.clientX, e.clientY, 0);
          if (aim && Math.hypot(aim.x - relocDraftRef.current.x, aim.y - relocDraftRef.current.y) > 0.08) {
            relocDraftRef.current = {
              ...relocDraftRef.current,
              yaw: Math.atan2(aim.y - relocDraftRef.current.y, aim.x - relocDraftRef.current.x),
            };
            scheduleDraw();
          }
        }
        return;
      }
      if (dragRef.current.pan) {
        const ps = scene.radius * 0.0032 * cameraRef.current.zoom;
        const sy = Math.sin(cameraRef.current.yaw);
        const cy = Math.cos(cameraRef.current.yaw);
        cameraRef.current.panX += (sy * dx - cy * dy) * ps;
        cameraRef.current.panY += (-cy * dx - sy * dy) * ps;
        if (followRobotRef.current && Math.hypot(dx, dy) > 1.5) {
          followRobotRef.current = false;
          onUserPanRef.current?.();
        }
      } else {
        cameraRef.current.yaw -= dx * 0.0085;
        cameraRef.current.pitch = Math.max(0.14, Math.min(1.54, cameraRef.current.pitch + dy * 0.0075));
      }
      scheduleDraw();
    };
    const onUp = (e: PointerEvent) => {
      if (dragRef.current.active && dragRef.current.reloc && relocDraftRef.current) {
        const rp = relocDraftRef.current;
        onRelocRef.current?.({
          x: Number((rp.x + scene.cx).toFixed(2)),
          y: Number((rp.y + scene.cy).toFixed(2)),
          z: Number((rp.z + scene.floorZ).toFixed(2)),
          yaw: Number(rp.yaw.toFixed(3)),
        });
      } else if (dragRef.current.active && !dragRef.current.moved) {
        pickAt(e.clientX, e.clientY);
      }
      dragRef.current.active = false;
      dragRef.current.reloc = false;
    };
    const onCancel = () => {
      dragRef.current.active = false;
      dragRef.current.moved = false;
      dragRef.current.reloc = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cameraRef.current.zoom = Math.max(0.28, Math.min(3.8, cameraRef.current.zoom * (e.deltaY > 0 ? 1.12 : 0.89)));
      scheduleDraw();
    };
    const onCtx = (e: MouseEvent) => e.preventDefault();

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('contextmenu', onCtx);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('resize', scheduleDraw);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      scheduleDrawRef.current = null;
      if (miniTimer) {
        clearTimeout(miniTimer);
        miniTimer = null;
      }
      if (typeof cancelAnimationFrame === 'function' && rafId) cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('contextmenu', onCtx);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('resize', scheduleDraw);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [scene, unpacked]);

  return createElement('canvas', {
    ref: canvasRef,
    'data-testid': 'lingtu-map-pointcloud-canvas',
    style: {
      width: '100%',
      height: '100%',
      display: 'block',
      cursor: 'grab',
      touchAction: 'none',
    },
  });
}

function PointCloudMapViewImpl({
  pointCloud,
  robotPose = null,
  cameraPreset = 'iso',
  zoomLevel = 1.0,
  resetToken = 0,
  clearPickedToken = 0,
  backgroundColor,
  viewportInsetLeft = 0,
  interactionMode = 'measure',
  plannedPath = null,
  goalMarker = null,
  noGoZones = [],
  pois = [],
  routeWaypoints = [],
  activeWaypointIndex = null,
  directedExploreTarget = null,
  draftNoGoCorners = [],
  followRobot = false,
  focusTarget = null,
  relocalizePose = null,
  viewportMode = 'full',
  paletteMode = 'dark',
  zSliceRange = null,
  liveScanPoints,
  glassWalls,
  onPickPoint,
  onRelocalizePoseChange,
  onUserPan,
  onRenderFailed,
}: PointCloudMapViewProps) {
  const resolvedBackgroundColor = resolvePointCloudBackgroundColor(paletteMode, backgroundColor);
  const effectiveFollowRobot = viewportMode === 'mini' ? true : followRobot;
  const maxScenePoints = viewportMode === 'mini' ? 3_500 : 8_500;
  // Static cloud geometry is packed ONLY when pointCloud changes — never on 2 Hz robotPose ticks.
  const scene = useMemo(
    () => packPointCloudScene(pointCloud, null, maxScenePoints),
    [pointCloud, maxScenePoints],
  );
  const packedRobot = useMemo(
    () => packRobotPoseForScene(scene, robotPose),
    [scene, robotPose?.x, robotPose?.y, robotPose?.z, robotPose?.yaw],
  );
  const packedRobotJson = useMemo(() => JSON.stringify(packedRobot), [packedRobot]);
  const packedOverlay = useMemo(
    () => packNavOverlayForScene(scene, {
      plannedPath,
      goalMarker,
      noGoZones,
      pois,
      routeWaypoints,
      activeWaypointIndex,
      directedExploreTarget,
      draftNoGoCorners,
      relocalizePose,
      liveScanPoints,
      glassWalls,
    }),
    [scene, plannedPath, goalMarker, noGoZones, pois, routeWaypoints, activeWaypointIndex, directedExploreTarget, draftNoGoCorners, relocalizePose, liveScanPoints, glassWalls],
  );
  const packedOverlayJson = useMemo(() => JSON.stringify(packedOverlay), [packedOverlay]);
  const packedZSlice = useMemo<readonly [number, number] | null>(() => {
    const norm = normalizeZSliceRange(zSliceRange);
    if (!norm) return null;
    return [Number((norm[0] - scene.floorZ).toFixed(3)), Number((norm[1] - scene.floorZ).toFixed(3))];
  }, [zSliceRange, scene.floorZ]);
  const packedZSliceJson = useMemo(() => JSON.stringify(packedZSlice), [packedZSlice]);
  const initialViewerConfigRef = useRef({
    bg: resolvedBackgroundColor,
    palette: paletteMode,
    viewport: viewportMode,
  });
  const viewerHtml = useMemo(
    () => buildPointCloudViewerHtml(
      initialViewerConfigRef.current.bg,
      initialViewerConfigRef.current.palette,
      initialViewerConfigRef.current.viewport,
    ),
    [],
  );
  const webViewSource = useMemo(() => ({ html: viewerHtml }), [viewerHtml]);
  const webViewRef = useRef<WebViewHandle | null>(null);
  const onRenderFailedRef = useRef(onRenderFailed);
  onRenderFailedRef.current = onRenderFailed;
  const onPickPointRef = useRef(onPickPoint);
  onPickPointRef.current = onPickPoint;
  const onRelocalizePoseChangeRef = useRef(onRelocalizePoseChange);
  onRelocalizePoseChangeRef.current = onRelocalizePoseChange;
  const onUserPanRef = useRef(onUserPan);
  onUserPanRef.current = onUserPan;
  const cameraPresetRef = useRef(cameraPreset);
  cameraPresetRef.current = cameraPreset;
  const latestHydrationRef = useRef({
    scene,
    packedRobotJson,
    cameraPreset,
    zoomLevel,
    viewportInsetLeft,
    interactionMode,
    followRobot: effectiveFollowRobot,
    viewportMode,
    paletteMode,
    resolvedBackgroundColor,
    packedZSliceJson,
    packedOverlayJson,
  });
  latestHydrationRef.current = {
    scene,
    packedRobotJson,
    cameraPreset,
    zoomLevel,
    viewportInsetLeft,
    interactionMode,
    followRobot: effectiveFollowRobot,
    viewportMode,
    paletteMode,
    resolvedBackgroundColor,
    packedZSliceJson,
    packedOverlayJson,
  };
  const hydratedReadySeqRef = useRef(0);
  const [readySeq, setReadySeq] = useState(0);
  const webViewReady = readySeq > 0;

  const NativeWebView = Platform?.OS === 'web' ? null : getNativeWebView();

  useEffect(() => {
    setReadySeq(0);
    hydratedReadySeqRef.current = 0;
  }, [viewerHtml]);

  useEffect(() => {
    if (Platform?.OS === 'web') return;
    if (!NativeWebView) {
      onRenderFailedRef.current?.('webview_unavailable');
      return;
    }
    if (webViewReady) return;
    const timer = setTimeout(() => {
      onRenderFailedRef.current?.('webview_ready_timeout');
    }, 4_500);
    return () => clearTimeout(timer);
  }, [NativeWebView, webViewReady]);

  // Single batched hydration on initial READY or scene swap (uses binary LE Int16 Base64 IPC).
  useEffect(() => {
    if (!webViewReady || !webViewRef.current?.injectJavaScript) return;
    const cur = latestHydrationRef.current;
    const sceneJson = encodePackedSceneForBridge(scene);
    const isFreshReady = hydratedReadySeqRef.current !== readySeq;
    hydratedReadySeqRef.current = readySeq;
    if (isFreshReady) {
      webViewRef.current.injectJavaScript(
        `if(window.__dosoPointCloud){var d=window.__dosoPointCloud;d.setPaletteMode(${JSON.stringify(cur.paletteMode)},${JSON.stringify(cur.resolvedBackgroundColor)});d.setViewportMode(${JSON.stringify(cur.viewportMode)});d.setScene(${sceneJson});d.setZSliceRange(${cur.packedZSliceJson});d.setRobotPose(${cur.packedRobotJson});d.setPreset(${JSON.stringify(cur.cameraPreset)});d.setZoom(${Number(cur.zoomLevel.toFixed(3))});d.setInsetLeft(${Math.max(0, Math.round(cur.viewportInsetLeft))});d.setInteractionMode(${JSON.stringify(cur.interactionMode)});d.setFollowRobot(${cur.followRobot ? 'true' : 'false'});d.setOverlay(${cur.packedOverlayJson});}true;`,
      );
    } else {
      webViewRef.current.injectJavaScript(
        `if(window.__dosoPointCloud){var d=window.__dosoPointCloud;d.setScene(${sceneJson});d.setZSliceRange(${cur.packedZSliceJson});d.setRobotPose(${cur.packedRobotJson});d.setOverlay(${cur.packedOverlayJson});}true;`,
      );
    }
  }, [scene, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || hydratedReadySeqRef.current !== readySeq || !webViewRef.current?.injectJavaScript) return;
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.setViewportMode(${JSON.stringify(viewportMode)});true;`,
    );
  }, [viewportMode, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || hydratedReadySeqRef.current !== readySeq || !webViewRef.current?.injectJavaScript) return;
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.setPaletteMode(${JSON.stringify(paletteMode)},${JSON.stringify(resolvedBackgroundColor)});true;`,
    );
  }, [paletteMode, resolvedBackgroundColor, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || hydratedReadySeqRef.current !== readySeq || !webViewRef.current?.injectJavaScript) return;
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.setZSliceRange(${packedZSliceJson});true;`,
    );
  }, [packedZSliceJson, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || hydratedReadySeqRef.current !== readySeq || !webViewRef.current?.injectJavaScript) return;
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.setRobotPose(${packedRobotJson});true;`,
    );
  }, [packedRobotJson, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || hydratedReadySeqRef.current !== readySeq || !webViewRef.current?.injectJavaScript) return;
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.setPreset(${JSON.stringify(cameraPreset)});true;`,
    );
  }, [cameraPreset, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || hydratedReadySeqRef.current !== readySeq || !webViewRef.current?.injectJavaScript) return;
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.setZoom(${Number(zoomLevel.toFixed(3))});true;`,
    );
  }, [zoomLevel, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || hydratedReadySeqRef.current !== readySeq || !webViewRef.current?.injectJavaScript) return;
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.setInsetLeft(${Math.max(0, Math.round(viewportInsetLeft))});true;`,
    );
  }, [viewportInsetLeft, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || hydratedReadySeqRef.current !== readySeq || !webViewRef.current?.injectJavaScript) return;
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.setInteractionMode(${JSON.stringify(interactionMode)});true;`,
    );
  }, [interactionMode, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || hydratedReadySeqRef.current !== readySeq || !webViewRef.current?.injectJavaScript) return;
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.setOverlay(${packedOverlayJson});true;`,
    );
  }, [packedOverlayJson, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || hydratedReadySeqRef.current !== readySeq || !webViewRef.current?.injectJavaScript) return;
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.setFollowRobot(${effectiveFollowRobot ? 'true' : 'false'});true;`,
    );
  }, [effectiveFollowRobot, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || hydratedReadySeqRef.current !== readySeq || !webViewRef.current?.injectJavaScript) return;
    if (!focusTarget || !Number.isFinite(focusTarget.x) || !Number.isFinite(focusTarget.y)) return;
    const sx = Number((focusTarget.x - scene.cx).toFixed(3));
    const sy = Number((focusTarget.y - scene.cy).toFixed(3));
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.focusPoint(${sx},${sy});true;`,
    );
  }, [focusTarget?.token, focusTarget?.x, focusTarget?.y, readySeq, scene.cx, scene.cy, webViewReady]);

  useEffect(() => {
    if (!webViewReady || !webViewRef.current?.injectJavaScript || resetToken === 0) return;
    webViewRef.current.injectJavaScript(
      `window.__dosoPointCloud&&window.__dosoPointCloud.reset(${JSON.stringify(cameraPresetRef.current)});true;`,
    );
  }, [resetToken, readySeq, webViewReady]);

  useEffect(() => {
    if (!webViewReady || !webViewRef.current?.injectJavaScript || clearPickedToken <= 0) return;
    webViewRef.current.injectJavaScript(
      'window.__dosoPointCloud&&window.__dosoPointCloud.clearPicked();true;',
    );
  }, [clearPickedToken, readySeq, webViewReady]);

  if (Platform?.OS === 'web') {
    return (
      <View
        pointerEvents={viewportMode === 'mini' ? 'none' : 'auto'}
        style={[styles.container, { backgroundColor: resolvedBackgroundColor }]}
        testID="lingtu-map-pointcloud-view"
      >
        <WebPointCloudCanvas
          backgroundColor={resolvedBackgroundColor}
          cameraPreset={cameraPreset}
          clearPickedToken={clearPickedToken}
          focusTarget={focusTarget}
          followRobot={effectiveFollowRobot}
          interactionMode={interactionMode}
          onPickPoint={onPickPoint}
          onRelocalizePoseChange={onRelocalizePoseChange}
          onUserPan={onUserPan}
          overlay={packedOverlay}
          paletteMode={paletteMode}
          resetToken={resetToken}
          robot={packedRobot}
          scene={scene}
          viewportInsetLeft={viewportInsetLeft}
          viewportMode={viewportMode}
          zSliceRange={packedZSlice}
          zoomLevel={zoomLevel}
        />
      </View>
    );
  }

  if (NativeWebView) {
    return (
      <View
        pointerEvents={viewportMode === 'mini' ? 'none' : 'auto'}
        style={[styles.container, { backgroundColor: resolvedBackgroundColor }]}
        testID="lingtu-map-pointcloud-view"
      >
        <NativeWebView
          ref={webViewRef}
          androidLayerType="hardware"
          bounces={false}
          javaScriptEnabled
          onContentProcessDidTerminate={() => {
            setReadySeq(0);
            onRenderFailedRef.current?.('webview_terminated');
          }}
          onError={() => {
            setReadySeq(0);
            onRenderFailedRef.current?.('webview_error');
          }}
          onMessage={(event: { nativeEvent?: { data?: string } }) => {
            const raw = event?.nativeEvent?.data;
            if (!raw) return;
            try {
              const msg = JSON.parse(raw) as { type?: string; clear?: boolean; tapId?: number; x?: number; y?: number; z?: number; yaw?: number; distanceFromRobotM?: number | null };
              if (msg.type === 'READY') {
                setReadySeq(s => s + 1);
              } else if (msg.type === 'USER_PAN') {
                onUserPanRef.current?.();
              } else if (msg.type === 'RELOCALIZE_POSE') {
                if (typeof msg.x === 'number' && typeof msg.y === 'number' && typeof msg.z === 'number' && typeof msg.yaw === 'number') {
                  onRelocalizePoseChangeRef.current?.({
                    x: msg.x,
                    y: msg.y,
                    z: msg.z,
                    yaw: msg.yaw,
                  });
                }
              } else if (msg.type === 'PICK') {
                if (msg.clear || typeof msg.x !== 'number' || typeof msg.y !== 'number' || typeof msg.z !== 'number') {
                  onPickPointRef.current?.(null);
                } else {
                  onPickPointRef.current?.({
                    x: msg.x,
                    y: msg.y,
                    z: msg.z,
                    distanceFromRobotM: typeof msg.distanceFromRobotM === 'number' ? msg.distanceFromRobotM : null,
                    ...(typeof msg.tapId === 'number' ? { tapId: msg.tapId } : {}),
                  });
                }
              }
            } catch {
              if (raw === 'READY') setReadySeq(s => s + 1);
            }
          }}
          onRenderProcessGone={() => {
            setReadySeq(0);
            onRenderFailedRef.current?.('webview_process_gone');
          }}
          originWhitelist={['*']}
          overScrollMode="never"
          scrollEnabled={false}
          source={webViewSource}
          style={[styles.webview, { backgroundColor: resolvedBackgroundColor }]}
        />
      </View>
    );
  }

  return <View style={[styles.container, { backgroundColor: resolvedBackgroundColor }]} testID="lingtu-map-pointcloud-view" />;
}

export const PointCloudMapView = (typeof memo === 'function' ? memo(PointCloudMapViewImpl) : PointCloudMapViewImpl) as typeof PointCloudMapViewImpl;

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#000000',
    flex: 1,
    overflow: 'hidden',
  },
  webview: {
    backgroundColor: '#000000',
    flex: 1,
  },
});
