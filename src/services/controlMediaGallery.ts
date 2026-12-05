import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import type { ComponentType } from 'react';
import { Platform, type ViewProps } from 'react-native';

export type MediaGalleryKind = 'photo' | 'video';
export type MediaGalleryFilter = 'all' | MediaGalleryKind;

export type MediaGalleryItem = Readonly<{
  id: string;
  uri: string;
  thumbnailUri: string | null;
  kind: MediaGalleryKind;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  durationMs: number;
  createdAtMs: number;
}>;

export type MediaGalleryDeleteResult = Readonly<{
  deletedCount: number;
  failedUris: readonly string[];
}>;

export type VideoPlaybackStateEvent = Readonly<{
  playing: boolean;
  positionMs: number;
  durationMs: number;
  ready: boolean;
  ended: boolean;
  error: string | null;
}>;

export type DosoVideoPlayerProps = ViewProps & Readonly<{
  uri: string | null;
  paused?: boolean;
  muted?: boolean;
  seekRequestMs?: number | null;
  onPlaybackState?: (event: { nativeEvent: VideoPlaybackStateEvent }) => void;
}>;

type DosoMediaGalleryNative = {
  listMedia?: (kindFilter: string | null) => Promise<unknown[]>;
  deleteMedia?: (uris: string[]) => Promise<{ deletedCount?: number; failedUris?: string[] }>;
  shareMedia?: (uri: string, mimeType: string | null) => Promise<boolean>;
  openMediaExternally?: (uri: string, mimeType: string | null) => Promise<boolean>;
};

const nativeModule = requireOptionalNativeModule<DosoMediaGalleryNative>('DosoMediaCapture');

let cachedVideoPlayerView: ComponentType<DosoVideoPlayerProps> | null | undefined;

export function getNativeVideoPlayerView(): ComponentType<DosoVideoPlayerProps> | null {
  if (Platform.OS !== 'android') return null;
  if (cachedVideoPlayerView !== undefined) return cachedVideoPlayerView;
  try {
    cachedVideoPlayerView = requireNativeViewManager<DosoVideoPlayerProps>('DosoMediaCapture');
  } catch {
    cachedVideoPlayerView = null;
  }
  return cachedVideoPlayerView;
}

export function isMediaGalleryAvailable(): boolean {
  return Boolean(nativeModule && typeof nativeModule.listMedia === 'function');
}

export function normalizeMediaGalleryItems(raw: unknown): MediaGalleryItem[] {
  if (!Array.isArray(raw)) return [];
  const items: MediaGalleryItem[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const uri = typeof obj.uri === 'string' ? obj.uri.trim() : '';
    const fileName = typeof obj.fileName === 'string' ? obj.fileName.trim() : '';
    const kind: MediaGalleryKind | null = obj.kind === 'photo' || obj.kind === 'video' ? obj.kind : null;
    if (!uri || !fileName || !kind || seen.has(uri)) continue;
    seen.add(uri);
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : uri;
    const thumbnailUri = typeof obj.thumbnailUri === 'string' && obj.thumbnailUri.trim()
      ? obj.thumbnailUri.trim()
      : (kind === 'photo' ? uri : null);
    const mimeType = typeof obj.mimeType === 'string' && obj.mimeType.trim()
      ? obj.mimeType.trim()
      : (kind === 'photo' ? 'image/jpeg' : 'video/mp4');
    const sizeBytes = typeof obj.sizeBytes === 'number' && Number.isFinite(obj.sizeBytes) && obj.sizeBytes >= 0
      ? Math.round(obj.sizeBytes)
      : 0;
    const width = typeof obj.width === 'number' && Number.isFinite(obj.width) && obj.width > 0
      ? Math.round(obj.width)
      : 0;
    const height = typeof obj.height === 'number' && Number.isFinite(obj.height) && obj.height > 0
      ? Math.round(obj.height)
      : 0;
    const durationMs = typeof obj.durationMs === 'number' && Number.isFinite(obj.durationMs) && obj.durationMs > 0
      ? Math.round(obj.durationMs)
      : 0;
    const createdAtMs = typeof obj.createdAtMs === 'number' && Number.isFinite(obj.createdAtMs) && obj.createdAtMs > 0
      ? Math.round(obj.createdAtMs)
      : 0;
    items.push({
      id,
      uri,
      thumbnailUri,
      kind,
      fileName,
      mimeType,
      sizeBytes,
      width,
      height,
      durationMs,
      createdAtMs,
    });
  }
  items.sort((a, b) => b.createdAtMs - a.createdAtMs || b.fileName.localeCompare(a.fileName));
  return items;
}

export function filterMediaGalleryItems(
  items: readonly MediaGalleryItem[],
  filter: MediaGalleryFilter,
): MediaGalleryItem[] {
  if (filter === 'all') return [...items];
  return items.filter(item => item.kind === filter);
}

export function formatMediaSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
}

export function formatMediaClockMs(ms: number): string {
  const totalSec = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatMediaDateLabel(createdAtMs: number): string {
  if (!Number.isFinite(createdAtMs) || createdAtMs <= 0) return '';
  const date = new Date(createdAtMs);
  if (Number.isNaN(date.getTime())) return '';
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export async function listControlMedia(filter: MediaGalleryFilter = 'all'): Promise<MediaGalleryItem[]> {
  if (!nativeModule?.listMedia) return [];
  const raw = await nativeModule.listMedia(filter === 'all' ? null : filter);
  return normalizeMediaGalleryItems(raw);
}

export async function deleteControlMedia(uris: readonly string[]): Promise<MediaGalleryDeleteResult> {
  if (!nativeModule?.deleteMedia || uris.length === 0) {
    return { deletedCount: 0, failedUris: [...uris] };
  }
  const result = await nativeModule.deleteMedia([...uris]);
  return {
    deletedCount: typeof result?.deletedCount === 'number' && Number.isFinite(result.deletedCount)
      ? result.deletedCount
      : 0,
    failedUris: Array.isArray(result?.failedUris)
      ? result.failedUris.filter((u): u is string => typeof u === 'string')
      : [],
  };
}

export async function shareControlMedia(item: Pick<MediaGalleryItem, 'uri' | 'mimeType'>): Promise<boolean> {
  if (!nativeModule?.shareMedia) return false;
  return Boolean(await nativeModule.shareMedia(item.uri, item.mimeType));
}

export async function openControlMediaExternally(item: Pick<MediaGalleryItem, 'uri' | 'mimeType'>): Promise<boolean> {
  if (!nativeModule?.openMediaExternally) return false;
  return Boolean(await nativeModule.openMediaExternally(item.uri, item.mimeType));
}
