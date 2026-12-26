import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from './AppText';
import {
  PointCloudMapView,
  renderPointCloudThumbnailDataUri,
  type PickedPointCloudTarget,
  type PointCloudInteractionMode,
  type PointCloudRouteWaypoint,
  type RelocalizePoseTarget,
} from './PointCloudMapView';
import type { ControlAccentTone } from '../features/control/controlPreferences';
import type { LingtuControlController } from '../features/control/useLingtuControl';
import type { LingtuNavigationController } from '../features/control/useLingtuNavigation';
import {
  compressLingtuPointCloud,
  type LingtuMapMinimap,
  type LingtuMapPointCloud,
  type LingtuSavedMapSummary,
} from '../services/lingtuControl';
import type { LingtuNavSpeedPreset } from '../services/lingtuNavigation';

type IoniconsComponent = ComponentType<{
  color?: string;
  name: string;
  size?: number;
}>;

let cachedIonicons: IoniconsComponent | null | undefined;
function getIonicons(): IoniconsComponent | null {
  if (cachedIonicons !== undefined) return cachedIonicons;
  try {
    const mod = require('@expo/vector-icons') as { Ionicons?: IoniconsComponent };
    cachedIonicons = mod.Ionicons ?? null;
  } catch {
    cachedIonicons = null;
  }
  return cachedIonicons;
}

// Aligned to LingTu 2026-12-04 dark MapGallery, adapted for pure-black zero-blue G20 OLED
const PAGE_BG = '#000000';
const DRAWER_BG = 'rgba(16, 16, 16, 0.94)';
const ROW_SELECTED_BG = '#1F1F1F';
const THUMB_BG = '#090909';
const FLOAT_BG = 'rgba(18, 18, 18, 0.86)';
const FLOAT_ACTIVE_BG = '#2E2E2E';
const ICON_BG = '#1E1E1E';
const HAIRLINE = 'rgba(255, 255, 255, 0.08)';
const INK = '#FFFFFF';
const INK_BODY = '#E5E5E5';
const INK_SOFT = '#BDBDBD';
const MUTED = '#8A8A8A';
const CAPTION = '#666666';
const GREEN = '#10B981';
const GREEN_SOFT = '#34D399';
const GOLD = '#F5B838';
const AMBER = '#F59E0B';
const DANGER_BG = 'rgba(239, 68, 68, 0.16)';
const DANGER_BORDER = 'rgba(239, 68, 68, 0.38)';
const DANGER_SOLID = '#DC2626';
const DANGER_INK = '#FCA5A5';

const MAX_PRELOAD_THUMBNAILS = 8;
const MAX_THUMB_CACHE = 24;
const MAX_CACHED_CLOUDS = 8;

type CachedMapRowMeta = Readonly<{
  thumbUri: string | null;
  spanXM: number;
  spanYM: number;
  builtAtMs: number | null;
}>;

const moduleMapMetaCache = new Map<string, CachedMapRowMeta>();

function readCachedRowMeta(key: string): CachedMapRowMeta | null {
  const hit = moduleMapMetaCache.get(key);
  if (!hit) return null;
  // Refresh LRU order
  moduleMapMetaCache.delete(key);
  moduleMapMetaCache.set(key, hit);
  return hit;
}

function writeCachedRowMeta(key: string, meta: CachedMapRowMeta): void {
  if (moduleMapMetaCache.has(key)) moduleMapMetaCache.delete(key);
  moduleMapMetaCache.set(key, meta);
  if (moduleMapMetaCache.size > MAX_THUMB_CACHE) {
    const oldest = moduleMapMetaCache.keys().next().value;
    if (oldest !== undefined) moduleMapMetaCache.delete(oldest);
  }
}

export type LingtuMapPickerModalProps = Readonly<{
  controller: LingtuControlController;
  navController?: LingtuNavigationController | null;
  accentTone?: ControlAccentTone;
  fullScreen?: boolean;
  safeInsets?: Readonly<{ top: number; right: number; bottom: number; left: number }>;
  maxWidth: number;
  maxHeight: number;
  onClose: () => void;
}>;

type NavOverlayTab = 'navigate' | 'routes' | 'relocalize' | 'pois';

const ROUTE_INFINITE_LOOP_COUNT = 999;
const ROUTE_LOOP_OPTIONS = [1, 2, ROUTE_INFINITE_LOOP_COUNT] as const;

function isInfiniteLoopCount(count: number): boolean {
  return count <= 0 || count >= ROUTE_INFINITE_LOOP_COUNT;
}

function formatRouteLoopLabel(count: number): string {
  return isInfiniteLoopCount(count) ? '循环' : `${count}圈`;
}

function formatInspectionWaitHint(
  state: string | null | undefined,
  reason: string | null | undefined,
  goalBlockedReason: string | null | undefined,
): string | null {
  const st = (state ?? '').trim().toLowerCase();
  const r = (reason ?? '').trim().toLowerCase();
  const gb = (goalBlockedReason ?? '').trim().toLowerCase();
  if (r.includes('settling_timeout')) return '等待停稳超时';
  if (st === 'settling' || r.includes('body_still_moving') || r.includes('point_reached_settling')) {
    return '已到点，等待机身停稳';
  }
  if (r.includes('driver_not_ready') || gb.includes('driver_not_ready')) {
    return '底盘驱动未就绪';
  }
  if (st === 'recovering') return '路径恢复中';
  if (st === 'waiting_next_loop') return '准备进入下一圈';
  if (r.includes('leg_failed') || r.includes('navigation_failed') || r.includes('unreachable') || r.includes('no_path')) {
    return '该段路径受阻';
  }
  return null;
}

const SPEED_PRESET_ITEMS: readonly Readonly<{ key: LingtuNavSpeedPreset; label: string }>[] = [
  { key: 'slow', label: '慢速' },
  { key: 'normal', label: '标准' },
  { key: 'fast', label: '快速' },
];

type PreviewStatus = 'idle' | 'loading' | 'ready' | 'unavailable';

function formatBuiltTime(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatMapSize(sizeMb: number | null | undefined): string {
  if (typeof sizeMb !== 'number' || !Number.isFinite(sizeMb) || sizeMb <= 0) return '—';
  return `${sizeMb.toFixed(1)} MB`;
}

function formatAreaSqM(cloud: Pick<LingtuMapPointCloud, 'spanXM' | 'spanYM'> | null): string {
  if (!cloud || cloud.spanXM <= 0 || cloud.spanYM <= 0) return '—';
  const area = cloud.spanXM * cloud.spanYM;
  if (area >= 10_000) return `${(area / 10_000).toFixed(2)} 公顷`;
  return `${Math.round(area)} m²`;
}

function formatFootprint(cloud: LingtuMapPointCloud | null): string {
  if (!cloud || cloud.spanXM <= 0 || cloud.spanYM <= 0) return '—';
  return `${cloud.spanXM.toFixed(1)} × ${cloud.spanYM.toFixed(1)} m`;
}

function computeGridStepM(cloud: LingtuMapPointCloud | null): number {
  if (!cloud) return 2;
  const halfExtent = Math.max(3, Math.ceil(Math.max(cloud.spanXM, cloud.spanYM) * 0.6));
  return halfExtent > 40 ? 5 : halfExtent > 16 ? 2 : 1;
}

function formatPickedLabel(picked: PickedPointCloudTarget): string {
  if (picked.distanceFromRobotM != null) {
    return `距本机 ${picked.distanceFromRobotM.toFixed(1)} m`;
  }
  return `(${picked.x.toFixed(1)}, ${picked.y.toFixed(1)} m)`;
}

function mapVersionKey(
  origin: string | null | undefined,
  name: string,
  contentEpoch?: number | null,
): string {
  return `${origin ?? ''}|${name}|${contentEpoch ?? ''}`;
}

function buildFallbackCatalog(
  mapCatalog: readonly LingtuSavedMapSummary[] | undefined,
  maps: readonly string[],
  activeMap: string | null | undefined,
): readonly LingtuSavedMapSummary[] {
  if (mapCatalog && mapCatalog.length > 0) return mapCatalog;
  return maps.map(name => ({
    name,
    contentEpoch: null,
    isActive: activeMap === name,
    canActivate: true,
    activationBlockers: [],
    hasPcd: true,
    hasOccupancy: true,
    hasOctomap: true,
    sizeMb: null,
    patchCount: null,
    state: null,
  }));
}

export function LingtuMapPickerModal({
  controller,
  navController = null,
  fullScreen = false,
  safeInsets,
  maxWidth,
  maxHeight,
  onClose,
}: LingtuMapPickerModalProps) {
  const Ionicons = getIonicons();
  const {
    origin,
    loadMapPointCloud,
    loadMapMinimap,
    refreshMaps,
    switchMode,
    deleteMap,
    mapsLoading,
    busy,
  } = controller;
  const entries = useMemo(
    () => buildFallbackCatalog(controller.mapCatalog, controller.maps, controller.state?.activeMap),
    [controller.mapCatalog, controller.maps, controller.state?.activeMap],
  );
  const activeMapName = controller.state?.activeMap ?? entries.find(e => e.isActive)?.name ?? null;
  const currentMode = controller.state?.mode ?? 'teleop';
  const navAvailable = Boolean(controller.state?.availableModes.includes('nav'));

  const [selectedName, setSelectedName] = useState<string | null>(() => (
    activeMapName ?? entries.find(e => e.canActivate)?.name ?? entries[0]?.name ?? null
  ));
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [cloudsByKey, setCloudsByKey] = useState<Record<string, LingtuMapPointCloud>>({});
  const [rowMetaByKey, setRowMetaByKey] = useState<Record<string, CachedMapRowMeta>>(() => {
    const seeded: Record<string, CachedMapRowMeta> = {};
    for (const entry of entries) {
      const k = mapVersionKey(origin, entry.name, entry.contentEpoch);
      const cached = readCachedRowMeta(k);
      if (cached) seeded[k] = cached;
    }
    return seeded;
  });
  const [minimapsByKey, setMinimapsByKey] = useState<Record<string, LingtuMapMinimap>>({});
  const [render3dFailedByKey, setRender3dFailedByKey] = useState<Record<string, boolean>>({});
  const [fatalWebViewFailed, setFatalWebViewFailed] = useState(false);
  const [minimapFailedByKey, setMinimapFailedByKey] = useState<Record<string, boolean>>({});
  const [heroStatus, setHeroStatus] = useState<PreviewStatus>('idle');
  const [cameraPreset, setCameraPreset] = useState<'iso' | 'top'>('iso');
  const [zoomLevel, setZoomLevel] = useState(1.0);
  const [resetToken, setResetToken] = useState(0);
  const [retryCounter, setRetryCounter] = useState(0);
  const [activating, setActivating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);
  const [activateError, setActivateError] = useState<string | null>(null);
  const [pickedPoint, setPickedPoint] = useState<PickedPointCloudTarget | null>(null);
  const [navTab, setNavTab] = useState<NavOverlayTab>('navigate');
  const [manualRelocPose, setManualRelocPose] = useState<RelocalizePoseTarget | null>(null);
  const [routeDraftMode, setRouteDraftMode] = useState(false);
  const [routeDraftPoints, setRouteDraftPoints] = useState<readonly PointCloudRouteWaypoint[]>([]);
  const [routeLoopCount, setRouteLoopCount] = useState<number>(1);
  const [routeFeedback, setRouteFeedback] = useState<string | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const autoPresetAppliedRef = useRef(false);
  const loadGenRef = useRef(0);
  const refreshEpochRef = useRef(0);
  const cloudsRef = useRef<Record<string, LingtuMapPointCloud>>({});
  const rowMetaRef = useRef<Record<string, CachedMapRowMeta>>({});
  const minimapsRef = useRef<Record<string, LingtuMapMinimap>>({});
  const entriesRef = useRef(entries);
  const lastRenderedCloudRef = useRef<LingtuMapPointCloud | null>(null);
  const inFlightRef = useRef<Record<string, Promise<LingtuMapPointCloud | null> | undefined>>({});
  const mountedRef = useRef(true);
  cloudsRef.current = cloudsByKey;
  rowMetaRef.current = rowMetaByKey;
  minimapsRef.current = minimapsByKey;
  entriesRef.current = entries;

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (entries.length === 0) {
      setSelectedName(null);
      return;
    }
    setSelectedName(prev => {
      if (prev && entries.some(entry => entry.name === prev)) return prev;
      return activeMapName ?? entries.find(entry => entry.canActivate)?.name ?? entries[0].name;
    });
  }, [activeMapName, entries]);

  const selectedEntry = useMemo(
    () => entries.find(entry => entry.name === selectedName) ?? null,
    [entries, selectedName],
  );
  const selectedKey = selectedEntry
    ? mapVersionKey(origin, selectedEntry.name, selectedEntry.contentEpoch)
    : null;
  const is3dDisabledForSelected = Boolean(
    fatalWebViewFailed || (selectedKey && render3dFailedByKey[selectedKey]),
  );
  const heroCloud = selectedKey && !is3dDisabledForSelected
    ? (cloudsByKey[selectedKey] ?? null)
    : null;
  if (heroCloud) {
    lastRenderedCloudRef.current = heroCloud;
  }
  const keepWebViewMountedCloud = !is3dDisabledForSelected && heroStatus === 'loading'
    ? (heroCloud ?? lastRenderedCloudRef.current)
    : heroCloud;
  const heroMinimap = selectedKey && !minimapFailedByKey[selectedKey]
    ? (minimapsByKey[selectedKey] ?? null)
    : null;

  const storeLoadedCloud = useCallback((cacheKey: string, cloud: LingtuMapPointCloud, refreshEpoch: number, keepCloudInMemory = true) => {
    if (!mountedRef.current || refreshEpochRef.current !== refreshEpoch) return;
    const compact = cloud.points.length > 8_500 ? compressLingtuPointCloud(cloud, 8_500) : cloud;
    if (keepCloudInMemory) {
      setCloudsByKey(prev => {
        if (prev[cacheKey] === compact) return prev;
        const next: Record<string, LingtuMapPointCloud> = {};
        const keys = Object.keys(prev).filter(k => k !== cacheKey);
        const keepFrom = Math.max(0, keys.length - (MAX_CACHED_CLOUDS - 1));
        for (let i = keepFrom; i < keys.length; i += 1) {
          next[keys[i]] = prev[keys[i]];
        }
        next[cacheKey] = compact;
        return next;
      });
    }
    let thumbUri = readCachedRowMeta(cacheKey)?.thumbUri ?? null;
    if (!thumbUri && typeof renderPointCloudThumbnailDataUri === 'function') {
      try {
        thumbUri = renderPointCloudThumbnailDataUri(compact, { width: 128, height: 128 });
      } catch {
        thumbUri = null;
      }
    }
    const meta: CachedMapRowMeta = {
      thumbUri,
      spanXM: compact.spanXM,
      spanYM: compact.spanYM,
      builtAtMs: compact.builtAtMs ?? null,
    };
    writeCachedRowMeta(cacheKey, meta);
    setRowMetaByKey(prev => {
      const existing = prev[cacheKey];
      if (existing && existing.thumbUri === meta.thumbUri && existing.spanXM === meta.spanXM && existing.spanYM === meta.spanYM && existing.builtAtMs === meta.builtAtMs) {
        return prev;
      }
      return { ...prev, [cacheKey]: meta };
    });
  }, []);

  const loadFallbackMinimap = useCallback((cacheKey: string, name: string, contentEpoch?: number | null) => {
    if (!loadMapMinimap || minimapsRef.current[cacheKey]) return;
    const epoch = refreshEpochRef.current;
    void loadMapMinimap(name, contentEpoch).then(minimap => {
      if (!mountedRef.current || refreshEpochRef.current !== epoch || !minimap) return;
      setMinimapsByKey(prev => (prev[cacheKey] === minimap ? prev : { ...prev, [cacheKey]: minimap }));
    }).catch(() => undefined);
  }, [loadMapMinimap]);

  // Reset camera, picked measurement, delete confirmation & error when switching maps or versions
  useEffect(() => {
    setPickedPoint(null);
    setConfirmDeleteName(null);
    setActivateError(null);
    setRouteFeedback(null);
    setZoomLevel(1.0);
    setCameraPreset('iso');
    setResetToken(t => t + 1);
  }, [selectedKey]);

  // Priority 1: Load selected map 3D point cloud immediately (deduped by origin|name|epoch)
  const selectedEntryName = selectedEntry?.name ?? null;
  const selectedEntryEpoch = selectedEntry?.contentEpoch ?? null;
  useEffect(() => {
    if (!selectedEntryName || !selectedKey) {
      setHeroStatus('idle');
      return;
    }
    if (cloudsRef.current[selectedKey] && !is3dDisabledForSelected) {
      setHeroStatus('ready');
      return;
    }
    if (!loadMapPointCloud || is3dDisabledForSelected) {
      setHeroStatus('unavailable');
      loadFallbackMinimap(selectedKey, selectedEntryName, selectedEntryEpoch);
      return;
    }
    const gen = ++loadGenRef.current;
    const epoch = refreshEpochRef.current;
    let active = true;
    setHeroStatus('loading');

    let requestPromise = inFlightRef.current[selectedKey];
    if (!requestPromise) {
      const created = loadMapPointCloud(selectedEntryName, selectedEntryEpoch).then(
        cloud => {
          if (inFlightRef.current[selectedKey] === created) delete inFlightRef.current[selectedKey];
          if (mountedRef.current && cloud) storeLoadedCloud(selectedKey, cloud, epoch, true);
          return cloud;
        },
        () => {
          if (inFlightRef.current[selectedKey] === created) delete inFlightRef.current[selectedKey];
          return null;
        },
      );
      inFlightRef.current[selectedKey] = created;
      requestPromise = created;
    }

    void requestPromise.then(cloud => {
      if (!active || loadGenRef.current !== gen || refreshEpochRef.current !== epoch) return;
      if (cloud) {
        // Ensure hero cloud is promoted into bounded LRU even if preloaded earlier for thumbnail only.
        if (!cloudsRef.current[selectedKey]) {
          storeLoadedCloud(selectedKey, cloud, epoch, true);
        }
        setHeroStatus('ready');
      } else {
        setHeroStatus('unavailable');
        loadFallbackMinimap(selectedKey, selectedEntryName, selectedEntryEpoch);
      }
    });

    return () => {
      active = false;
    };
  }, [
    is3dDisabledForSelected,
    loadFallbackMinimap,
    loadMapPointCloud,
    retryCounter,
    selectedEntryEpoch,
    selectedEntryName,
    selectedKey,
    storeLoadedCloud,
  ]);

  // Priority 2: Preload remaining map thumbnails cleanly in the background (stabilized by entriesSignature)
  const entriesSignature = useMemo(
    () => entries.slice(0, MAX_PRELOAD_THUMBNAILS).map(e => `${e.name}:${e.contentEpoch ?? ''}`).join('|'),
    [entries],
  );
  useEffect(() => {
    if (heroStatus !== 'ready' && heroStatus !== 'unavailable') return;
    if (!loadMapPointCloud) return;
    const epoch = refreshEpochRef.current;
    const pending = entriesRef.current
      .slice(0, MAX_PRELOAD_THUMBNAILS)
      .filter(entry => {
        const key = mapVersionKey(origin, entry.name, entry.contentEpoch);
        return (
          key !== selectedKey
          && !rowMetaRef.current[key]?.thumbUri
          && !readCachedRowMeta(key)?.thumbUri
          && !inFlightRef.current[key]
        );
      });
    if (pending.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const entry of pending) {
        const key = mapVersionKey(origin, entry.name, entry.contentEpoch);
        if (cancelled || refreshEpochRef.current !== epoch || rowMetaRef.current[key]?.thumbUri || inFlightRef.current[key]) continue;
        const p = loadMapPointCloud(entry.name, entry.contentEpoch).then(
          cloud => {
            if (inFlightRef.current[key] === p) delete inFlightRef.current[key];
            if (mountedRef.current && cloud) storeLoadedCloud(key, cloud, epoch, true);
            return cloud;
          },
          () => {
            if (inFlightRef.current[key] === p) delete inFlightRef.current[key];
            return null;
          },
        );
        inFlightRef.current[key] = p;
        await p;
        if (cancelled || refreshEpochRef.current !== epoch) return;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [entriesSignature, heroStatus, loadMapPointCloud, origin, selectedKey, storeLoadedCloud]);

  const handleRefresh = useCallback(() => {
    loadGenRef.current += 1;
    refreshEpochRef.current += 1;
    inFlightRef.current = {};
    lastRenderedCloudRef.current = null;
    moduleMapMetaCache.clear();
    setCloudsByKey({});
    setRowMetaByKey({});
    setMinimapsByKey({});
    setRender3dFailedByKey({});
    setFatalWebViewFailed(false);
    setMinimapFailedByKey({});
    setPickedPoint(null);
    setConfirmDeleteName(null);
    setActivateError(null);
    const epoch = refreshEpochRef.current;
    void Promise.resolve(refreshMaps()).finally(() => {
      if (mountedRef.current && refreshEpochRef.current === epoch) {
        setRetryCounter(c => c + 1);
      }
    });
  }, [refreshMaps]);

  const handleRetryPreview = useCallback(() => {
    if (!selectedKey) return;
    setFatalWebViewFailed(false);
    setRender3dFailedByKey(prev => {
      if (!prev[selectedKey]) return prev;
      const next = { ...prev };
      delete next[selectedKey];
      return next;
    });
    setMinimapFailedByKey(prev => {
      if (!prev[selectedKey]) return prev;
      const next = { ...prev };
      delete next[selectedKey];
      return next;
    });
    // Evict cached broken minimap so retry actually refetches instead of short-circuiting.
    setMinimapsByKey(prev => {
      if (!prev[selectedKey]) return prev;
      const next = { ...prev };
      delete next[selectedKey];
      return next;
    });
    setRetryCounter(c => c + 1);
  }, [selectedKey]);

  const handleRender3dFailed = useCallback((reason: string) => {
    const isFatal = reason === 'webview_unavailable' || reason === 'webview_terminated' || reason === 'webview_process_gone';
    if (isFatal) {
      setFatalWebViewFailed(true);
    } else if (selectedKey) {
      setRender3dFailedByKey(prev => (prev[selectedKey] ? prev : { ...prev, [selectedKey]: true }));
    }
    if (selectedKey && selectedEntryName) {
      setHeroStatus('unavailable');
      loadFallbackMinimap(selectedKey, selectedEntryName, selectedEntryEpoch);
    }
  }, [loadFallbackMinimap, selectedEntryEpoch, selectedEntryName, selectedKey]);

  const handleConfirm = useCallback(async () => {
    if (!navAvailable || !selectedEntry || !selectedEntry.canActivate || busy || activating || deleting) return;
    setActivating(true);
    setConfirmDeleteName(null);
    setActivateError(null);
    try {
      const result = await switchMode('nav', selectedEntry.name);
      if (!mountedRef.current) return;
      if (result === true) {
        onClose();
      } else {
        setActivateError('启用未确认，请重试');
      }
    } catch {
      if (mountedRef.current) {
        setActivateError('启用失败，请重试');
      }
    } finally {
      if (mountedRef.current) setActivating(false);
    }
  }, [activating, busy, deleting, navAvailable, onClose, selectedEntry, switchMode]);

  const handleZoomOut = useCallback(() => {
    setZoomLevel(prev => Number(Math.min(3.2, prev * 1.24).toFixed(3)));
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoomLevel(prev => Number(Math.max(0.32, prev * 0.80).toFixed(3)));
  }, []);

  const handleResetView = useCallback(() => {
    setZoomLevel(1.0);
    setPickedPoint(null);
    setResetToken(t => t + 1);
  }, []);

  const robotPose = useMemo(() => {
    const loc = controller.localization;
    if (!selectedEntry || selectedEntry.name !== activeMapName) return null;
    // Never show robot position or "距本机" when pose is explicitly stale/expired.
    if (!loc || !loc.hasOdometry || loc.poseFresh === false || loc.x == null || loc.y == null) return null;
    return { x: loc.x, y: loc.y, z: loc.z, yaw: loc.yaw };
  }, [activeMapName, controller.localization, selectedEntry]);

  const alreadyActiveInNav = Boolean(selectedEntry && selectedEntry.isActive && currentMode === 'nav');
  const navInteractive = Boolean(navController && alreadyActiveInNav);
  const navGroundZ = (
    robotPose
    && typeof robotPose.z === 'number'
    && Number.isFinite(robotPose.z)
    && Math.abs(robotPose.z) <= 1.2
  )
    ? Number(robotPose.z.toFixed(2))
    : 0;

  useEffect(() => {
    if (navInteractive && !autoPresetAppliedRef.current) {
      autoPresetAppliedRef.current = true;
      setCameraPreset('top');
    } else if (!navInteractive) {
      autoPresetAppliedRef.current = false;
    }
  }, [navInteractive]);

  const handleMapPointPicked = useCallback((picked: PickedPointCloudTarget | null) => {
    setPickedPoint(picked);
    if (!navInteractive || !navController) return;
    if (navTab === 'navigate') {
      if (picked) {
        setDrawerOpen(false);
        void navController.pickNavigationPoint({ x: picked.x, y: picked.y, z: navGroundZ });
      } else {
        navController.clearPreview();
      }
      return;
    }
    if (navTab === 'routes' && routeDraftMode && picked) {
      setDrawerOpen(false);
      setRouteDraftPoints(prev => {
        const last = prev[prev.length - 1];
        if (last && Math.hypot(picked.x - last.x, picked.y - last.y) < 0.15) {
          return prev;
        }
        return [
          ...prev,
          {
            id: `wp-${Date.now().toString(36)}-${prev.length + 1}`,
            x: picked.x,
            y: picked.y,
            z: navGroundZ,
            label: String(prev.length + 1),
          },
        ];
      });
    }
  }, [navController, navGroundZ, navInteractive, navTab, routeDraftMode]);

  const mapInteractionMode: PointCloudInteractionMode = navInteractive
    ? (navTab === 'relocalize'
      ? 'relocalize'
      : (navTab === 'navigate' || (navTab === 'routes' && routeDraftMode))
        ? 'navigate'
        : 'measure')
    : 'measure';

  const overlayPlannedPath = useMemo(() => {
    if (!navController || selectedEntry?.name !== activeMapName) return null;
    if (navController.previewResult && navController.previewResult.pathPoints.length >= 2) {
      return { points: navController.previewResult.pathPoints, mode: 'preview' as const };
    }
    if (navController.previewTarget && robotPose) {
      return {
        points: [
          { x: robotPose.x, y: robotPose.y, z: robotPose.z ?? 0 },
          { x: navController.previewTarget.x, y: navController.previewTarget.y, z: navController.previewTarget.z },
        ],
        mode: 'preview' as const,
      };
    }
    if (navController.activePath.points.length >= 2) {
      return { points: navController.activePath.points, mode: 'active' as const };
    }
    return null;
  }, [activeMapName, navController, robotPose, selectedEntry?.name]);

  const overlayGoalMarker = useMemo(() => {
    if (!navController || selectedEntry?.name !== activeMapName) return null;
    if (navController.previewTarget) return navController.previewTarget;
    if (navController.taskActive && navController.activePath.goal) return navController.activePath.goal;
    return null;
  }, [activeMapName, navController, selectedEntry?.name]);

  const overlayNoGoZones = useMemo(() => (
    navController && selectedEntry?.name === activeMapName ? navController.noGoZones : []
  ), [activeMapName, navController, selectedEntry?.name]);

  const overlayPois = useMemo(() => (
    navController && selectedEntry?.name === activeMapName ? navController.pois : []
  ), [activeMapName, navController, selectedEntry?.name]);

  const previewedRoute = useMemo(() => {
    if (!navController || selectedEntry?.name !== activeMapName) return null;
    if (navController.inspectionActive && navController.inspectionStatus?.routeId) {
      const running = navController.inspectionRoutes.find(r => r.id === navController.inspectionStatus?.routeId);
      if (running) return running;
    }
    if (selectedRouteId) {
      const chosen = navController.inspectionRoutes.find(r => r.id === selectedRouteId);
      if (chosen) return chosen;
    }
    return navController.inspectionRoutes[0] ?? null;
  }, [activeMapName, navController, selectedEntry?.name, selectedRouteId]);

  const overlayWaypoints = useMemo<readonly PointCloudRouteWaypoint[]>(() => {
    if (!navController || selectedEntry?.name !== activeMapName) return [];
    if (navTab === 'routes' && routeDraftMode) return routeDraftPoints;
    if (navController.inspectionActive && previewedRoute) {
      return previewedRoute.points.map((pt, idx) => ({ id: pt.id, x: pt.x, y: pt.y, z: pt.z, label: String(idx + 1) }));
    }
    if (navTab === 'routes' && previewedRoute) {
      return previewedRoute.points.map((pt, idx) => ({ id: pt.id, x: pt.x, y: pt.y, z: pt.z, label: String(idx + 1) }));
    }
    return [];
  }, [activeMapName, navController, navTab, previewedRoute, routeDraftMode, routeDraftPoints, selectedEntry?.name]);

  const overlayActiveWaypointIndex = (
    navController?.inspectionActive && navController.inspectionStatus
      ? navController.inspectionStatus.pointIndex
      : null
  );

  const handleSaveInspectionDraft = useCallback(async (andStart: boolean) => {
    if (!navController || routeDraftPoints.length < 2) return;
    setRouteFeedback(null);
    const nextIdx = navController.inspectionRoutes.length + 1;
    const name = `路线 ${nextIdx}`;
    const epoch = selectedEntry?.contentEpoch ?? heroCloud?.contentEpoch ?? heroMinimap?.contentEpoch ?? null;
    if (andStart) {
      const ack = await navController.saveAndStartInspectionRoute({
        name,
        points: routeDraftPoints,
        loopCount: routeLoopCount,
        mapContentEpoch: epoch,
      });
      if (mountedRef.current) {
        if (ack.ok) {
          setRouteFeedback(null);
          setRouteDraftMode(false);
          setRouteDraftPoints([]);
        } else {
          setRouteFeedback(ack.message);
        }
      }
    } else {
      const ack = await navController.saveInspectionRoute({
        name,
        points: routeDraftPoints,
        loopCount: routeLoopCount,
        mapContentEpoch: epoch,
      });
      if (mountedRef.current) {
        if (ack.ok) {
          setRouteFeedback(null);
          setRouteDraftMode(false);
          setRouteDraftPoints([]);
          if (ack.route) setSelectedRouteId(ack.route.id);
        } else {
          setRouteFeedback(ack.message);
        }
      }
    }
  }, [heroCloud?.contentEpoch, heroMinimap?.contentEpoch, navController, routeDraftPoints, routeLoopCount, selectedEntry?.contentEpoch]);

  const handleSaveCurrentPoi = useCallback(() => {
    if (!navController || !robotPose) return;
    const count = navController.pois.length + 1;
    void navController.saveCurrentAsPoi(`常用点 ${count}`);
  }, [navController, robotPose]);

  const handleSubmitManualReloc = useCallback(async () => {
    if (!navController || !manualRelocPose) return;
    const ack = await navController.submitManualInitialPose({ ...manualRelocPose, z: navGroundZ });
    if (ack.ok && mountedRef.current) {
      setManualRelocPose(null);
    }
  }, [manualRelocPose, navController, navGroundZ]);
  const confirmDisabled = !navAvailable || !selectedEntry || !selectedEntry.canActivate || busy || activating || deleting || alreadyActiveInNav;
  const confirmLabel = !navAvailable
    ? '启用此图'
    : !selectedEntry
      ? '选择地图'
      : !selectedEntry.canActivate
        ? '地图未就绪'
        : alreadyActiveInNav
          ? '当前地图'
          : activating || busy
            ? '启用中…'
            : '启用此图';
  const mapSaveActive = controller.mapSave.phase === 'saving';
  const deleteDisabled = !selectedEntry || !deleteMap || busy || activating || deleting || alreadyActiveInNav || mapSaveActive;
  const isConfirmingDelete = Boolean(selectedEntry && confirmDeleteName === selectedEntry.name && !deleteDisabled);

  useEffect(() => {
    if (
      confirmDeleteName
      && (
        !drawerOpen
        || !selectedEntry
        || alreadyActiveInNav
        || mapSaveActive
        || confirmDeleteName !== selectedEntry.name
      )
    ) {
      setConfirmDeleteName(null);
    }
  }, [alreadyActiveInNav, confirmDeleteName, drawerOpen, mapSaveActive, selectedEntry]);

  const handleRequestDelete = useCallback(() => {
    if (!selectedEntry || deleteDisabled) return;
    setActivateError(null);
    setConfirmDeleteName(selectedEntry.name);
  }, [deleteDisabled, selectedEntry]);

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteMap || !selectedEntry || !confirmDeleteName || confirmDeleteName !== selectedEntry.name || deleteDisabled) {
      return;
    }
    const targetName = selectedEntry.name;
    const targetPrefix = `${origin ?? ''}|${targetName}|`;
    setDeleting(true);
    setActivateError(null);
    try {
      const res = await deleteMap(targetName);
      if (!mountedRef.current) return;
      if (res.ok) {
        setConfirmDeleteName(null);
        setPickedPoint(null);
        if (lastRenderedCloudRef.current?.mapId === targetName) {
          lastRenderedCloudRef.current = null;
        }
        for (const key of Array.from(moduleMapMetaCache.keys())) {
          if (key.startsWith(targetPrefix)) moduleMapMetaCache.delete(key);
        }
        const pruneByPrefix = <T,>(prev: Record<string, T>): Record<string, T> => {
          let changed = false;
          const next: Record<string, T> = {};
          for (const [k, v] of Object.entries(prev)) {
            if (k.startsWith(targetPrefix)) {
              changed = true;
            } else {
              next[k] = v;
            }
          }
          return changed ? next : prev;
        };
        setCloudsByKey(pruneByPrefix);
        setRowMetaByKey(pruneByPrefix);
        setMinimapsByKey(pruneByPrefix);
        setRender3dFailedByKey(pruneByPrefix);
        setMinimapFailedByKey(pruneByPrefix);
      } else {
        setConfirmDeleteName(null);
        setActivateError(res.message);
      }
    } catch {
      if (mountedRef.current) {
        setConfirmDeleteName(null);
        setActivateError('删除失败，请重试');
      }
    } finally {
      if (mountedRef.current) setDeleting(false);
    }
  }, [confirmDeleteName, deleteDisabled, deleteMap, origin, selectedEntry]);

  const padTop = fullScreen ? Math.max(10, (safeInsets?.top ?? 0) + 5) : 10;
  const padBottom = fullScreen ? Math.max(10, (safeInsets?.bottom ?? 0) + 4) : 10;
  const padLeft = fullScreen ? Math.max(12, safeInsets?.left ?? 12) : 12;
  const padRight = fullScreen ? Math.max(12, safeInsets?.right ?? 12) : 12;
  const drawerWidth = Math.max(226, Math.min(256, Math.round(maxWidth * 0.325)));
  const gridStepM = computeGridStepM(heroCloud);
  const openLeftInset = drawerOpen ? drawerWidth : 0;

  return (
    <View
      style={[
        styles.root,
        fullScreen
          ? styles.rootFullScreen
          : { maxWidth, maxHeight, width: maxWidth, height: maxHeight, borderRadius: 20 },
      ]}
      testID="lingtu-map-picker-modal"
    >
      {/* Full-Bleed Open Pure-Black 3D Canvas (persistent WebView across map switches -> 0ms cold boot) */}
      <View style={StyleSheet.absoluteFill} testID="lingtu-map-preview-stage">
        {keepWebViewMountedCloud ? (
          <>
            <PointCloudMapView
              activeWaypointIndex={overlayActiveWaypointIndex}
              backgroundColor={PAGE_BG}
              cameraPreset={cameraPreset}
              goalMarker={overlayGoalMarker}
              interactionMode={mapInteractionMode}
              noGoZones={overlayNoGoZones}
              onPickPoint={handleMapPointPicked}
              onRelocalizePoseChange={setManualRelocPose}
              onRenderFailed={handleRender3dFailed}
              plannedPath={overlayPlannedPath}
              pointCloud={keepWebViewMountedCloud}
              pois={overlayPois}
              relocalizePose={navTab === 'relocalize' ? manualRelocPose : null}
              resetToken={resetToken}
              robotPose={heroCloud ? robotPose : null}
              routeWaypoints={overlayWaypoints}
              viewportInsetLeft={openLeftInset}
              zoomLevel={zoomLevel}
            />
            {!heroCloud && heroStatus === 'loading' ? (
              <View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, styles.stagePlaceholder, { backgroundColor: 'rgba(0,0,0,0.62)', paddingLeft: openLeftInset }]}
              >
                <Text style={styles.stagePlaceholderText}>正在加载三维地图…</Text>
              </View>
            ) : null}
          </>
        ) : heroMinimap ? (
          <View
            style={[styles.stagePlaceholder, { paddingLeft: openLeftInset }]}
            testID="lingtu-map-minimap-fallback"
          >
            <Image
              onError={() => {
                if (selectedKey) {
                  setMinimapFailedByKey(prev => (prev[selectedKey] ? prev : { ...prev, [selectedKey]: true }));
                  setMinimapsByKey(prev => {
                    if (!prev[selectedKey]) return prev;
                    const next = { ...prev };
                    delete next[selectedKey];
                    return next;
                  });
                  setHeroStatus('unavailable');
                }
              }}
              resizeMode="contain"
              source={{ uri: heroMinimap.dataUri }}
              style={styles.minimapFallbackImg}
            />
          </View>
        ) : (
          <View style={[styles.stagePlaceholder, { paddingLeft: openLeftInset }]}>
            {Ionicons ? (
              <Ionicons color="rgba(255,255,255,0.20)" name="cube-outline" size={28} />
            ) : null}
            <Text style={styles.stagePlaceholderText}>
              {heroStatus === 'loading'
                ? '正在加载三维地图…'
                : entries.length === 0
                  ? '请先在建图模式保存地图'
                  : '预览加载失败'}
            </Text>
            {heroStatus === 'unavailable' && entries.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={handleRetryPreview}
                style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
                testID="lingtu-map-preview-retry"
              >
                <Text style={styles.retryBtnText}>重试</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>

      {/* Top-Right Unified Borderless LingTu Tool Capsule (clears live top-right E-STOP) */}
      {heroCloud ? (
        <View
          style={[
            styles.topToolCapsule,
            { top: padTop, right: fullScreen ? padRight + 78 : padRight },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => setCameraPreset('iso')}
            style={[styles.capsuleSegBtn, cameraPreset === 'iso' && styles.capsuleSegBtnActive]}
            testID="lingtu-map-preset-iso"
          >
            <Text style={[styles.capsuleSegText, cameraPreset === 'iso' && styles.capsuleSegTextActive]}>
              斜视
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setCameraPreset('top')}
            style={[styles.capsuleSegBtn, cameraPreset === 'top' && styles.capsuleSegBtnActive]}
            testID="lingtu-map-preset-top"
          >
            <Text style={[styles.capsuleSegText, cameraPreset === 'top' && styles.capsuleSegTextActive]}>
              俯视
            </Text>
          </Pressable>

          <View style={styles.capsuleHairline} />

          <Pressable
            accessibilityLabel="缩小"
            accessibilityRole="button"
            hitSlop={4}
            onPress={handleZoomOut}
            style={({ pressed }) => [styles.capsuleIconBtn, pressed && styles.pressed]}
            testID="lingtu-map-zoom-out"
          >
            {Ionicons ? (
              <Ionicons color="#D4D4D4" name="remove" size={13} />
            ) : (
              <Text style={styles.iconFallback}>−</Text>
            )}
          </Pressable>
          <Pressable
            accessibilityLabel="放大"
            accessibilityRole="button"
            hitSlop={4}
            onPress={handleZoomIn}
            style={({ pressed }) => [styles.capsuleIconBtn, pressed && styles.pressed]}
            testID="lingtu-map-zoom-in"
          >
            {Ionicons ? (
              <Ionicons color="#D4D4D4" name="add" size={13} />
            ) : (
              <Text style={styles.iconFallback}>+</Text>
            )}
          </Pressable>
          <Pressable
            accessibilityLabel="复位视角"
            accessibilityRole="button"
            hitSlop={4}
            onPress={handleResetView}
            style={({ pressed }) => [styles.capsuleIconBtn, pressed && styles.pressed]}
            testID="lingtu-map-reset"
          >
            {Ionicons ? (
              <Ionicons color="#D4D4D4" name="locate-outline" size={13} />
            ) : (
              <Text style={styles.iconFallback}>⌖</Text>
            )}
          </Pressable>
        </View>
      ) : null}

      {/* Navigation Workspace Mode Switcher (指点导航 | 多点路线 | 重定位 | 常用点位) when active map is in nav mode */}
      {navInteractive ? (
        <View
          style={[
            styles.navTabCapsule,
            { top: padTop + 36, right: fullScreen ? padRight + 78 : padRight },
          ]}
          testID="lingtu-nav-tab-capsule"
        >
          {(
            [
              { key: 'navigate', label: '指点导航' },
              { key: 'routes', label: '多点路线' },
              { key: 'relocalize', label: '重定位' },
              { key: 'pois', label: '常用点位' },
            ] as const
          ).map(item => {
            const active = navTab === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setNavTab(item.key)}
                style={[styles.capsuleSegBtn, active && styles.navTabBtnActive]}
                testID={`lingtu-nav-tab-${item.key}`}
              >
                <Text style={[styles.capsuleSegText, active && styles.navTabTextActive]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* Open 3D Canvas Bottom-Left: Quiet Picked Distance or Gesture Cue */}
      {heroCloud ? (
        <View
          pointerEvents="none"
          style={[styles.canvasBottomLeft, { left: openLeftInset + 14, bottom: padBottom + 2 }]}
        >
          {pickedPoint ? (
            <View style={styles.pickedInline} testID="lingtu-map-picked-coord">
              <View style={styles.pickedDot} />
              <Text numberOfLines={1} style={styles.pickedText}>
                {formatPickedLabel(pickedPoint)}
              </Text>
            </View>
          ) : (
            <Text style={styles.gestureWhisper}>
              {navInteractive
                ? navTab === 'navigate'
                  ? '轻点地图选目标 · 双指缩放平移'
                  : navTab === 'routes'
                    ? (routeDraftMode ? '依次轻点地图添加航点 · 双指缩放' : '选择或新建多点巡检路线')
                    : navTab === 'relocalize'
                      ? '点按并拖拽方向校准朝向'
                      : '选择常用点位快速前往'
                : '拖动旋转 · 点选测距'}
            </Text>
          )}
        </View>
      ) : null}

      {/* Navigation Floating Action Bars / POI Drawer */}
      {navInteractive && navController ? (
        <>
          {navTab === 'navigate' && (navController.previewTarget || navController.taskActive) ? (
            <View
              style={[
                styles.navBottomBar,
                {
                  left: openLeftInset + 12,
                  right: padRight + 92,
                  bottom: padBottom + 24,
                },
              ]}
              testID="lingtu-nav-bottom-bar"
            >
              {navController.previewTarget ? (
                <View style={styles.navBarInner}>
                  <View style={styles.navBarMetaCol}>
                    <Text numberOfLines={1} style={styles.navBarTitle}>
                      {navController.previewLoading
                        ? '正在规划路径…'
                        : navController.previewResult?.reachable === false
                          ? (navController.previewResult.reason ?? '目标点不可达')
                          : `目标 (${navController.previewTarget.x.toFixed(1)}, ${navController.previewTarget.y.toFixed(1)})`}
                    </Text>
                    <Text numberOfLines={1} style={styles.navBarSub}>
                      {navController.previewResult?.distanceM != null
                        ? `预计路程 ${navController.previewResult.distanceM.toFixed(1)} m`
                        : pickedPoint?.distanceFromRobotM != null
                          ? `直线约 ${pickedPoint.distanceFromRobotM.toFixed(1)} m`
                          : '点击出发后自动避障前往'}
                    </Text>
                  </View>
                  <View style={styles.navBarBtns}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        navController.clearPreview();
                        setPickedPoint(null);
                      }}
                      style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                      testID="lingtu-nav-clear-preview"
                    >
                      <Text style={styles.navSecondaryText}>取消选点</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={navController.busy || navController.previewResult?.reachable === false}
                      onPress={() => { void navController.confirmGoToPreview(); }}
                      style={({ pressed }) => [
                        styles.navPrimaryBtn,
                        (navController.busy || navController.previewResult?.reachable === false) && styles.confirmBtnMuted,
                        pressed && styles.pressed,
                      ]}
                      testID="lingtu-nav-go"
                    >
                      <Text style={styles.navPrimaryText}>
                        {navController.busy ? '下发中…' : '出发前往'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <View style={styles.navBarInner}>
                  <View style={styles.navBarMetaCol}>
                    <Text numberOfLines={1} style={styles.navBarTitle}>
                      {navController.navStatus?.taskState === 'PAUSED' ? '导航已暂停' : '自主导航中'}
                    </Text>
                    <Text numberOfLines={1} style={styles.navBarSub}>
                      {navController.navStatus?.remainingDistanceM != null
                        ? `剩余 ${navController.navStatus.remainingDistanceM.toFixed(1)} m`
                        : navController.avoidanceCue?.label ?? '实时避障运行中'}
                    </Text>
                  </View>
                  <View style={styles.navBarBtns}>
                    <View style={styles.speedPillRow}>
                      {SPEED_PRESET_ITEMS.map(sp => {
                        const active = navController.speedPreset === sp.key;
                        return (
                          <Pressable
                            key={sp.key}
                            accessibilityRole="button"
                            onPress={() => { void navController.setSpeedPreset(sp.key); }}
                            style={[styles.speedPillBtn, active && styles.speedPillBtnActive]}
                            testID={`lingtu-nav-speed-${sp.key}`}
                          >
                            <Text style={[styles.speedPillText, active && styles.speedPillTextActive]}>
                              {sp.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    {navController.navStatus?.taskState === 'PAUSED' ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => { void navController.resumeTask(); }}
                        style={({ pressed }) => [styles.navPrimaryBtn, pressed && styles.pressed]}
                        testID="lingtu-nav-resume"
                      >
                        <Text style={styles.navPrimaryText}>继续</Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => { void navController.pauseTask(); }}
                        style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                        testID="lingtu-nav-pause"
                      >
                        <Text style={styles.navSecondaryText}>暂停</Text>
                      </Pressable>
                    )}
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => { void navController.cancelTask('operator_cancel'); }}
                      style={({ pressed }) => [styles.navDangerBtn, pressed && styles.pressed]}
                      testID="lingtu-nav-cancel"
                    >
                      <Text style={styles.navDangerText}>取消</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
          ) : null}

          {navTab === 'relocalize' ? (
            <View
              style={[
                styles.navBottomBar,
                {
                  left: openLeftInset + 12,
                  right: padRight + 92,
                  bottom: padBottom + 24,
                },
              ]}
              testID="lingtu-nav-relocalize-bar"
            >
              <View style={styles.navBarInner}>
                <View style={styles.navBarMetaCol}>
                  <Text numberOfLines={1} style={styles.navBarTitle}>
                    {`定位状态：${controller.localization?.label ?? '待校准'}`}
                  </Text>
                  <Text numberOfLines={1} style={styles.navBarSub}>
                    {manualRelocPose
                      ? `已标定 (${manualRelocPose.x.toFixed(1)}, ${manualRelocPose.y.toFixed(1)}) · ${(manualRelocPose.yaw * 57.3).toFixed(0)}°`
                      : '可一键全局重定位，或在地图拖出机器人朝向'}
                  </Text>
                </View>
                <View style={styles.navBarBtns}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={navController.relocalizing}
                    onPress={() => { void navController.runGlobalRelocalize(); }}
                    style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                    testID="lingtu-nav-global-relocalize"
                  >
                    <Text style={styles.navSecondaryText}>
                      {navController.relocalizing ? '定位中…' : '一键全局重定位'}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={!manualRelocPose || navController.relocalizing}
                    onPress={() => { void handleSubmitManualReloc(); }}
                    style={({ pressed }) => [
                      styles.navPrimaryBtn,
                      (!manualRelocPose || navController.relocalizing) && styles.confirmBtnMuted,
                      pressed && styles.pressed,
                    ]}
                    testID="lingtu-nav-confirm-relocalize"
                  >
                    <Text style={styles.navPrimaryText}>确认校准</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          ) : null}

          {navTab === 'routes' && navController.inspectionActive ? (
            <View
              style={[
                styles.navBottomBar,
                {
                  left: openLeftInset + 12,
                  right: padRight + 92,
                  bottom: padBottom + 24,
                },
              ]}
              testID="lingtu-nav-route-running-bar"
            >
              <View style={styles.navBarInner}>
                <View style={styles.navBarMetaCol}>
                  <Text numberOfLines={1} style={styles.navBarTitle}>
                    {navController.inspectionStatus?.paused ? '多点路线已暂停' : '多点巡航中'}
                  </Text>
                  <Text numberOfLines={1} style={styles.navBarSub}>
                    {navController.inspectionStatus && navController.inspectionStatus.pointCount > 0
                      ? `第 ${Math.min(navController.inspectionStatus.pointIndex + 1, navController.inspectionStatus.pointCount)}/${navController.inspectionStatus.pointCount} 点 · ${previewedRoute && isInfiniteLoopCount(previewedRoute.loopCount) ? `循环第 ${navController.inspectionStatus.loopIndex + 1} 圈` : `第 ${navController.inspectionStatus.loopIndex + 1} 圈`}`
                      : '自主导航执行中'}
                  </Text>
                  {(() => {
                    const waitHint = formatInspectionWaitHint(
                      navController.inspectionStatus?.state,
                      navController.inspectionStatus?.reason,
                      navController.navStatus?.goalBlockedReason,
                    );
                    return waitHint ? (
                      <Text numberOfLines={1} style={styles.activateErrorText} testID="lingtu-nav-route-wait-hint">
                        {waitHint}
                      </Text>
                    ) : null;
                  })()}
                </View>
                <View style={styles.navBarBtns}>
                  {navController.inspectionStatus?.paused ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={navController.busy}
                      onPress={() => { void navController.resumeInspection(); }}
                      style={({ pressed }) => [styles.navPrimaryBtn, pressed && styles.pressed]}
                      testID="lingtu-nav-route-resume"
                    >
                      <Text style={styles.navPrimaryText}>继续</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      disabled={navController.busy}
                      onPress={() => { void navController.pauseInspection(); }}
                      style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                      testID="lingtu-nav-route-pause"
                    >
                      <Text style={styles.navSecondaryText}>暂停</Text>
                    </Pressable>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    disabled={navController.busy}
                    onPress={() => { void navController.cancelInspection('operator_cancel'); }}
                    style={({ pressed }) => [styles.navDangerBtn, pressed && styles.pressed]}
                    testID="lingtu-nav-route-cancel"
                  >
                    <Text style={styles.navDangerText}>取消</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          ) : navTab === 'routes' && routeDraftMode ? (
            <View
              style={[
                styles.navBottomBar,
                {
                  left: openLeftInset + 12,
                  right: padRight + 92,
                  bottom: padBottom + 24,
                },
              ]}
              testID="lingtu-nav-route-draft-bar"
            >
              <View style={styles.navBarInner}>
                <View style={styles.navBarMetaCol}>
                  <Text numberOfLines={1} style={styles.navBarTitle}>
                    {`新建路线 · 已选 ${routeDraftPoints.length} 点`}
                  </Text>
                  <Text numberOfLines={1} style={styles.navBarSub}>
                    {routeDraftPoints.length < 2 ? '至少轻点 2 个航点后可出发' : '点击保存后即可反复调用'}
                  </Text>
                  {routeFeedback ? (
                    <Text numberOfLines={2} style={styles.activateErrorText} testID="lingtu-nav-route-error">
                      {routeFeedback}
                    </Text>
                  ) : null}
                </View>
                <View style={styles.navBarBtns}>
                  <View style={styles.speedPillRow}>
                    {ROUTE_LOOP_OPTIONS.map(cnt => {
                      const active = routeLoopCount === cnt;
                      return (
                        <Pressable
                          key={cnt}
                          accessibilityRole="button"
                          onPress={() => setRouteLoopCount(cnt)}
                          style={[styles.speedPillBtn, active && styles.speedPillBtnActive]}
                          testID={`lingtu-nav-route-loop-${cnt}`}
                        >
                          <Text style={[styles.speedPillText, active && styles.speedPillTextActive]}>
                            {formatRouteLoopLabel(cnt)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    disabled={routeDraftPoints.length === 0 || navController.busy}
                    onPress={() => setRouteDraftPoints(prev => prev.slice(0, -1))}
                    style={({ pressed }) => [
                      styles.navSecondaryBtn,
                      routeDraftPoints.length === 0 && styles.confirmBtnMuted,
                      pressed && styles.pressed,
                    ]}
                    testID="lingtu-nav-route-undo"
                  >
                    <Text style={styles.navSecondaryText}>撤销</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setRouteDraftMode(false);
                      setRouteDraftPoints([]);
                    }}
                    style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                    testID="lingtu-nav-route-exit-draft"
                  >
                    <Text style={styles.navSecondaryText}>退出</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={routeDraftPoints.length < 2 || navController.busy}
                    onPress={() => { void handleSaveInspectionDraft(false); }}
                    style={({ pressed }) => [
                      styles.navSecondaryBtn,
                      routeDraftPoints.length < 2 && styles.confirmBtnMuted,
                      pressed && styles.pressed,
                    ]}
                    testID="lingtu-nav-route-save-only"
                  >
                    <Text style={styles.navSecondaryText}>保存</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={routeDraftPoints.length < 2 || navController.busy}
                    onPress={() => { void handleSaveInspectionDraft(true); }}
                    style={({ pressed }) => [
                      styles.navPrimaryBtn,
                      (routeDraftPoints.length < 2 || navController.busy) && styles.confirmBtnMuted,
                      pressed && styles.pressed,
                    ]}
                    testID="lingtu-nav-route-save-go"
                  >
                    <Text style={styles.navPrimaryText}>
                      {navController.busy ? '下发中…' : '保存并出发'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          ) : navTab === 'routes' ? (
            <View
              style={[
                styles.poiFloatingCard,
                {
                  top: padTop + 74,
                  right: fullScreen ? padRight + 10 : padRight,
                  maxHeight: Math.max(150, maxHeight - padTop - padBottom - 110),
                  width: 248,
                },
              ]}
              testID="lingtu-nav-routes-card"
            >
              <View style={styles.poiCardHeader}>
                <Text style={styles.poiCardTitle}>多点路线</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={navController.busy}
                  onPress={() => {
                    setDrawerOpen(false);
                    setRouteDraftPoints([]);
                    setRouteLoopCount(1);
                    setRouteFeedback(null);
                    setRouteDraftMode(true);
                  }}
                  style={({ pressed }) => [styles.poiSaveBtn, pressed && styles.pressed]}
                  testID="lingtu-nav-route-new"
                >
                  <Text style={styles.poiSaveBtnText}>+ 新建路线</Text>
                </Pressable>
              </View>
              {routeFeedback ? (
                <Text numberOfLines={2} style={styles.activateErrorText} testID="lingtu-nav-route-error">
                  {routeFeedback}
                </Text>
              ) : null}
              {navController.inspectionRoutes.length === 0 ? (
                <Text style={styles.poiEmptyText}>暂无路线，点击「+ 新建路线」在地图选多个航点</Text>
              ) : (
                <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.poiList}>
                  {navController.inspectionRoutes.map(route => {
                    const isSel = previewedRoute?.id === route.id;
                    return (
                      <View
                        key={route.id}
                        style={[styles.poiRow, isSel && styles.routeRowSelected]}
                        testID={`lingtu-nav-route-row-${route.id}`}
                      >
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setSelectedRouteId(route.id)}
                          style={styles.poiMainBtn}
                          testID={`lingtu-nav-route-select-${route.id}`}
                        >
                          <Text numberOfLines={1} style={styles.poiName}>{route.name}</Text>
                          <Text numberOfLines={1} style={styles.poiCoords}>
                            {`${route.points.length} 个航点 · ${isInfiniteLoopCount(route.loopCount) ? '循环' : `${route.loopCount} 圈`}`}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={navController.busy}
                          onPress={() => {
                            setSelectedRouteId(route.id);
                            setDrawerOpen(false);
                            setRouteFeedback(null);
                            void navController.startInspectionRoute(route).then(ack => {
                              if (mountedRef.current) setRouteFeedback(ack.ok ? null : ack.message);
                            });
                          }}
                          style={({ pressed }) => [styles.routeStartBtn, pressed && styles.pressed]}
                          testID={`lingtu-nav-route-go-${route.id}`}
                        >
                          <Text style={styles.routeStartText}>出发</Text>
                        </Pressable>
                        <Pressable
                          accessibilityLabel={`删除 ${route.name}`}
                          accessibilityRole="button"
                          disabled={navController.busy}
                          onPress={() => { void navController.removeInspectionRoute(route.id); }}
                          style={({ pressed }) => [styles.poiDelBtn, pressed && styles.pressed]}
                          testID={`lingtu-nav-route-del-${route.id}`}
                        >
                          <Text style={styles.poiDelText}>✕</Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </ScrollView>
              )}
            </View>
          ) : null}

          {navTab === 'pois' ? (
            <View
              style={[
                styles.poiFloatingCard,
                {
                  top: padTop + 74,
                  right: fullScreen ? padRight + 10 : padRight,
                  maxHeight: Math.max(140, maxHeight - padTop - padBottom - 110),
                },
              ]}
              testID="lingtu-nav-poi-card"
            >
              <View style={styles.poiCardHeader}>
                <Text style={styles.poiCardTitle}>常用点位</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={!robotPose || navController.busy}
                  onPress={handleSaveCurrentPoi}
                  style={({ pressed }) => [
                    styles.poiSaveBtn,
                    !robotPose && styles.confirmBtnMuted,
                    pressed && styles.pressed,
                  ]}
                  testID="lingtu-nav-poi-save"
                >
                  <Text style={styles.poiSaveBtnText}>+ 收藏位置</Text>
                </Pressable>
              </View>
              {navController.pois.length === 0 ? (
                <Text style={styles.poiEmptyText}>暂无常用点位，可定位后点击上方收藏</Text>
              ) : (
                <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.poiList}>
                  {navController.pois.map(poi => (
                    <View key={poi.id} style={styles.poiRow} testID={`lingtu-nav-poi-row-${poi.id}`}>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          void navController.goToPoi(poi);
                          setNavTab('navigate');
                          setDrawerOpen(false);
                        }}
                        style={({ pressed }) => [styles.poiMainBtn, pressed && styles.pressed]}
                        testID={`lingtu-nav-poi-go-${poi.id}`}
                      >
                        <Text numberOfLines={1} style={styles.poiName}>{poi.name}</Text>
                        <Text numberOfLines={1} style={styles.poiCoords}>{`(${poi.x.toFixed(1)}, ${poi.y.toFixed(1)}) · 前往`}</Text>
                      </Pressable>
                      <Pressable
                        accessibilityLabel={`删除 ${poi.name}`}
                        accessibilityRole="button"
                        onPress={() => { void navController.removePoi(poi); }}
                        style={({ pressed }) => [styles.poiDelBtn, pressed && styles.pressed]}
                        testID={`lingtu-nav-poi-del-${poi.id}`}
                      >
                        <Text style={styles.poiDelText}>✕</Text>
                      </Pressable>
                    </View>
                  ))}
                </ScrollView>
              )}
            </View>
          ) : null}
        </>
      ) : null}

      {/* Open 3D Canvas Bottom-Right: LingTu Signature Minimal Grid Scale Bracket */}
      {heroCloud ? (
        <View pointerEvents="none" style={[styles.scaleBadge, { right: padRight + 2, bottom: padBottom }]}>
          <View style={styles.scaleBracket} />
          <Text style={styles.scaleText}>{`小格 ${gridStepM} m`}</Text>
        </View>
      ) : null}

      {/* Left Collapsible Full-Height LingTu MapGallery Drawer (zero borders) */}
      {drawerOpen ? (
        <View
          style={[
            styles.drawer,
            {
              width: drawerWidth,
              paddingTop: padTop,
              paddingBottom: padBottom,
              paddingLeft: Math.max(10, padLeft - 2),
              paddingRight: 10,
            },
          ]}
          testID="lingtu-map-library-drawer"
        >
          {/* Drawer Header: Pure Icon Back + 地图库 Count + Fullscreen Collapse & Refresh */}
          <View style={styles.drawerHeader}>
            <View style={styles.drawerHeaderLeft}>
              <Pressable
                accessibilityLabel="返回"
                accessibilityRole="button"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                testID="lingtu-map-picker-close"
              >
                {Ionicons ? (
                  <Ionicons color={INK_BODY} name="chevron-back" size={16} />
                ) : (
                  <Text style={styles.iconFallback}>‹</Text>
                )}
              </Pressable>
              <Text style={styles.drawerTitle}>地图库</Text>
              {entries.length > 0 ? (
                <Text style={styles.drawerCount}>{`${entries.length}`}</Text>
              ) : null}
            </View>

            <View style={styles.drawerHeaderActions}>
              <Pressable
                accessibilityLabel="收起地图库"
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => setDrawerOpen(false)}
                style={({ pressed }) => [styles.quietIconBtn, pressed && styles.pressed]}
                testID="lingtu-map-drawer-toggle"
              >
                {Ionicons ? (
                  <Ionicons color={MUTED} name="expand-outline" size={14} />
                ) : (
                  <Text style={styles.iconFallback}>⤢</Text>
                )}
              </Pressable>
              <Pressable
                accessibilityLabel="刷新地图列表"
                accessibilityRole="button"
                disabled={controller.mapsLoading}
                hitSlop={6}
                onPress={handleRefresh}
                style={({ pressed }) => [styles.quietIconBtn, pressed && styles.pressed]}
                testID="lingtu-map-picker-refresh"
              >
                {Ionicons ? (
                  <Ionicons color={controller.mapsLoading ? CAPTION : MUTED} name="refresh" size={14} />
                ) : (
                  <Text style={styles.iconFallback}>↻</Text>
                )}
              </Pressable>
            </View>
          </View>

          {/* Clean Borderless LingTu Map Rows (50x50 3D Square Thumb + Left 3px Green Accent) */}
          <View style={styles.listWrap}>
            {controller.mapsLoading && entries.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>正在加载…</Text>
              </View>
            ) : controller.mapsError && entries.length === 0 ? (
              <View style={styles.emptyBox} testID="lingtu-map-catalog-error">
                <Text style={styles.emptyText}>{controller.mapsError}</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={handleRefresh}
                  style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
                  testID="lingtu-map-catalog-retry"
                >
                  <Text style={styles.retryBtnText}>重试</Text>
                </Pressable>
              </View>
            ) : entries.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>暂无已保存地图</Text>
              </View>
            ) : (
              <ScrollView
                contentContainerStyle={styles.listContent}
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
              >
                {entries.map(entry => {
                  const isSelected = entry.name === selectedEntry?.name;
                  const entryKey = mapVersionKey(origin, entry.name, entry.contentEpoch);
                  const cardMeta = rowMetaByKey[entryKey] ?? readCachedRowMeta(entryKey);
                  const cardCloud = cloudsByKey[entryKey] ?? null;
                  const thumbUri = cardMeta?.thumbUri ?? null;
                  const sizeLabel = formatMapSize(entry.sizeMb);
                  const areaLabel = cardMeta ? formatAreaSqM(cardMeta) : (cardCloud ? formatAreaSqM(cardCloud) : null);
                  const metaLine = [sizeLabel !== '—' ? sizeLabel : null, areaLabel !== '—' ? areaLabel : null]
                    .filter(Boolean)
                    .join(' · ');
                  const timeLine = cardMeta ? formatBuiltTime(cardMeta.builtAtMs) : (cardCloud ? formatBuiltTime(cardCloud.builtAtMs) : null);
                  const isActiveNav = entry.isActive && currentMode === 'nav';

                  return (
                    <Pressable
                      key={entry.name}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => setSelectedName(entry.name)}
                      style={({ pressed }) => [
                        styles.mapRow,
                        isSelected && styles.mapRowSelected,
                        pressed && styles.pressed,
                      ]}
                      testID={`lingtu-map-item-${entry.name}`}
                    >
                      {/* LingTu Signature Left 3px Emerald Accent Bar */}
                      {isSelected ? <View style={styles.rowActiveBar} /> : null}

                      {/* Square 50x50 3D Isometric Thumbnail */}
                      <View style={styles.thumbSquare}>
                        {thumbUri ? (
                          <Image
                            resizeMode="contain"
                            source={{ uri: thumbUri }}
                            style={[styles.thumbImg, !isSelected && styles.thumbImgIdle]}
                          />
                        ) : Ionicons ? (
                          <Ionicons color="rgba(255,255,255,0.16)" name="cube-outline" size={18} />
                        ) : null}
                      </View>

                      {/* Name + Size/Area + Update Time */}
                      <View style={styles.rowText}>
                        <Text
                          numberOfLines={1}
                          style={[styles.rowTitle, isSelected && styles.rowTitleSelected]}
                        >
                          {entry.name}
                        </Text>
                        {metaLine ? (
                          <Text numberOfLines={1} style={styles.rowMeta}>
                            {metaLine}
                          </Text>
                        ) : null}
                        {timeLine && timeLine !== '—' ? (
                          <Text numberOfLines={1} style={styles.rowTime}>
                            {`更新 ${timeLine}`}
                          </Text>
                        ) : null}
                      </View>

                      {/* Right Semantic Status Icon */}
                      <View style={styles.rowStatus}>
                        {isActiveNav ? (
                          <Text style={styles.activeBadgeText}>当前</Text>
                        ) : entry.canActivate ? (
                          Ionicons ? (
                            <Ionicons color={GREEN_SOFT} name="checkmark-circle-outline" size={15} />
                          ) : (
                            <Text style={styles.activeBadgeText}>✓</Text>
                          )
                        ) : Ionicons ? (
                          <Ionicons color={AMBER} name="alert-circle-outline" size={15} />
                        ) : (
                          <Text style={[styles.activeBadgeText, { color: AMBER }]}>!</Text>
                        )}
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>

          {/* Drawer Footer: Compact Summary + Expandable Details + Primary Start Navigation CTA */}
          <View style={styles.drawerFooter}>
            {selectedEntry ? (
              <View style={styles.summaryBlock} testID="lingtu-map-metadata-row">
                <View style={styles.summaryTopRow}>
                  <Text numberOfLines={1} style={styles.summaryInlineText}>
                    {heroCloud
                      ? `尺寸 ${formatFootprint(heroCloud)} · ${formatAreaSqM(heroCloud)}`
                      : `大小 ${formatMapSize(selectedEntry.sizeMb)}`}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: detailsOpen }}
                    hitSlop={6}
                    onPress={() => setDetailsOpen(v => !v)}
                    style={({ pressed }) => [styles.detailsBtn, pressed && styles.pressed]}
                    testID="lingtu-map-details-toggle"
                  >
                    <Text style={styles.detailsBtnText}>{detailsOpen ? '收起' : '详情'}</Text>
                    {Ionicons ? (
                      <Ionicons
                        color={MUTED}
                        name={detailsOpen ? 'chevron-up' : 'chevron-down'}
                        size={11}
                      />
                    ) : null}
                  </Pressable>
                </View>

                {detailsOpen ? (
                  <View style={styles.detailsBody}>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>大小</Text>
                      <Text style={styles.detailVal}>{formatMapSize(selectedEntry.sizeMb)}</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>更新时间</Text>
                      <Text style={styles.detailVal}>{formatBuiltTime(heroCloud?.builtAtMs)}</Text>
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}

            {activateError ? (
              <Text style={styles.activateErrorText} testID="lingtu-map-activate-error">
                {activateError}
              </Text>
            ) : null}

            {isConfirmingDelete && selectedEntry ? (
              <View style={styles.deleteConfirmWrap} testID="lingtu-map-delete-confirm">
                <Text numberOfLines={1} style={styles.deleteConfirmText}>
                  {`确认删除「${selectedEntry.name}」？不可恢复`}
                </Text>
                <View style={styles.footerActionsRow}>
                  <Pressable
                    accessibilityLabel="取消删除"
                    accessibilityRole="button"
                    accessibilityState={{ disabled: deleting }}
                    disabled={deleting}
                    onPress={() => setConfirmDeleteName(null)}
                    style={({ pressed }) => [
                      styles.footerActionBtn,
                      styles.deleteCancelBtn,
                      pressed && !deleting && styles.pressed,
                    ]}
                    testID="lingtu-map-delete-cancel"
                  >
                    <Text numberOfLines={1} style={styles.deleteCancelText}>取消</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel="确认删除"
                    accessibilityRole="button"
                    accessibilityState={{ disabled: deleting }}
                    disabled={deleting}
                    onPress={() => { void handleConfirmDelete(); }}
                    style={({ pressed }) => [
                      styles.footerActionBtn,
                      styles.deleteConfirmOkBtn,
                      deleting && styles.deleteConfirmOkBtnBusy,
                      pressed && !deleting && styles.pressed,
                    ]}
                    testID="lingtu-map-delete-confirm-ok"
                  >
                    <Text numberOfLines={1} style={styles.deleteConfirmOkText}>
                      {deleting ? '删除中…' : '确认删除'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={styles.footerActionsRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: confirmDisabled }}
                  disabled={confirmDisabled}
                  onPress={() => { void handleConfirm(); }}
                  style={({ pressed }) => [
                    styles.footerActionBtn,
                    confirmDisabled ? styles.confirmBtnMuted : styles.confirmBtnPrimary,
                    pressed && !confirmDisabled && styles.pressed,
                  ]}
                  testID="lingtu-map-picker-confirm"
                >
                  {!confirmDisabled && Ionicons ? (
                    <Ionicons color={PAGE_BG} name="navigate" size={12} />
                  ) : alreadyActiveInNav ? (
                    <View style={styles.activeCtaDot} />
                  ) : null}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.confirmText,
                      confirmDisabled
                        ? alreadyActiveInNav
                          ? styles.confirmTextActive
                          : styles.confirmTextMuted
                        : styles.confirmTextPrimary,
                    ]}
                  >
                    {confirmLabel}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityLabel="删除此图"
                  accessibilityRole="button"
                  accessibilityState={{ disabled: deleteDisabled }}
                  disabled={deleteDisabled}
                  onPress={handleRequestDelete}
                  style={({ pressed }) => [
                    styles.footerActionBtn,
                    deleteDisabled ? styles.deleteBtnMuted : styles.deleteBtnDanger,
                    pressed && !deleteDisabled && styles.pressed,
                  ]}
                  testID="lingtu-map-picker-delete"
                >
                  {Ionicons ? (
                    <Ionicons
                      color={deleteDisabled ? MUTED : DANGER_INK}
                      name="trash-outline"
                      size={12}
                    />
                  ) : null}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.deleteBtnText,
                      deleteDisabled ? styles.confirmTextMuted : styles.deleteBtnTextDanger,
                    ]}
                  >
                    {deleting ? '删除中…' : '删除此图'}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      ) : (
        <>
          {/* Collapsed Full-Screen 3D Mode: Compact Top-Left Back + Reopen Capsule */}
          <View style={[styles.collapsedTopCapsule, { top: padTop, left: padLeft }]}>
            <Pressable
              accessibilityLabel="返回"
              accessibilityRole="button"
              hitSlop={6}
              onPress={onClose}
              style={({ pressed }) => [styles.capsuleIconBtn, pressed && styles.pressed]}
              testID="lingtu-map-picker-close"
            >
              {Ionicons ? (
                <Ionicons color={INK_BODY} name="chevron-back" size={15} />
              ) : (
                <Text style={styles.iconFallback}>‹</Text>
              )}
            </Pressable>
            <View style={styles.capsuleHairline} />
            <Pressable
              accessibilityLabel="展开地图库"
              accessibilityRole="button"
              onPress={() => setDrawerOpen(true)}
              style={({ pressed }) => [styles.collapsedMapTrigger, pressed && styles.pressed]}
              testID="lingtu-map-drawer-toggle"
            >
              {Ionicons ? (
                <Ionicons color={GREEN_SOFT} name="map-outline" size={13} />
              ) : null}
              <Text numberOfLines={1} style={styles.collapsedMapName}>
                {selectedEntry?.name ?? '地图库'}
              </Text>
            </Pressable>
          </View>

          {/* LingTu Signature Vertical Left Edge Ear Tab */}
          <Pressable
            accessibilityLabel="展开左侧地图库"
            accessibilityRole="button"
            onPress={() => setDrawerOpen(true)}
            style={({ pressed }) => [styles.edgeEarTab, pressed && styles.pressed]}
            testID="lingtu-map-edge-tab"
          >
            {Ionicons ? <Ionicons color={INK_BODY} name="map-outline" size={13} /> : null}
            <Text style={styles.edgeEarText}>地</Text>
            <Text style={styles.edgeEarText}>图</Text>
            <Text style={styles.edgeEarText}>库</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: PAGE_BG,
    overflow: 'hidden',
    position: 'relative',
  },
  rootFullScreen: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  stagePlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  stagePlaceholderText: {
    color: CAPTION,
    fontSize: 11.5,
  },
  topToolCapsule: {
    position: 'absolute',
    height: 30,
    paddingHorizontal: 4,
    borderRadius: 15,
    backgroundColor: FLOAT_BG,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    zIndex: 12,
  },
  capsuleSegBtn: {
    height: 24,
    paddingHorizontal: 9,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  capsuleSegBtnActive: {
    backgroundColor: FLOAT_ACTIVE_BG,
  },
  capsuleSegText: {
    color: MUTED,
    fontSize: 10.5,
    fontWeight: '600',
  },
  capsuleSegTextActive: {
    color: INK,
    fontWeight: '700',
  },
  capsuleHairline: {
    width: 1,
    height: 14,
    backgroundColor: HAIRLINE,
    marginHorizontal: 3,
  },
  capsuleIconBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  canvasBottomLeft: {
    position: 'absolute',
    zIndex: 8,
  },
  pickedInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pickedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: GOLD,
  },
  pickedText: {
    color: '#F5E8CE',
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0, 0, 0, 0.92)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  gestureWhisper: {
    color: 'rgba(255, 255, 255, 0.34)',
    fontSize: 10,
    fontWeight: '500',
  },
  scaleBadge: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    zIndex: 8,
  },
  scaleBracket: {
    width: 18,
    height: 5,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.34)',
  },
  scaleText: {
    color: 'rgba(255, 255, 255, 0.44)',
    fontSize: 9.5,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  drawer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: DRAWER_BG,
    zIndex: 14,
    shadowColor: '#000000',
    shadowOpacity: 0.55,
    shadowRadius: 18,
    shadowOffset: { width: 6, height: 0 },
    elevation: 12,
  },
  drawerHeader: {
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  drawerHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: ICON_BG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quietIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconFallback: {
    color: INK_BODY,
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 15,
  },
  drawerTitle: {
    color: INK,
    fontSize: 14.5,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  drawerCount: {
    color: CAPTION,
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  drawerHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  listWrap: {
    flex: 1,
    minHeight: 0,
  },
  listContent: {
    gap: 4,
    paddingVertical: 2,
  },
  mapRow: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 68,
    paddingVertical: 8,
    paddingLeft: 10,
    paddingRight: 8,
    borderRadius: 12,
  },
  mapRowSelected: {
    backgroundColor: ROW_SELECTED_BG,
  },
  rowActiveBar: {
    position: 'absolute',
    left: 0,
    top: 14,
    bottom: 14,
    width: 3,
    borderRadius: 2,
    backgroundColor: GREEN,
  },
  thumbSquare: {
    width: 50,
    height: 50,
    borderRadius: 9,
    backgroundColor: THUMB_BG,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  thumbImg: {
    width: 48,
    height: 48,
  },
  thumbImgIdle: {
    opacity: 0.78,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    color: '#D2D2D2',
    fontSize: 12.5,
    fontWeight: '600',
  },
  rowTitleSelected: {
    color: INK,
    fontWeight: '700',
  },
  rowMeta: {
    color: MUTED,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  rowTime: {
    color: CAPTION,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
  },
  rowStatus: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    paddingLeft: 2,
  },
  activeBadgeText: {
    color: GREEN_SOFT,
    fontSize: 9.5,
    fontWeight: '700',
  },
  drawerFooter: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: HAIRLINE,
    paddingTop: 10,
    paddingHorizontal: 2,
    gap: 9,
  },
  summaryBlock: {
    gap: 6,
  },
  summaryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  summaryInlineText: {
    flex: 1,
    minWidth: 0,
    color: MUTED,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  detailsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
  },
  detailsBtnText: {
    color: INK_SOFT,
    fontSize: 10.5,
    fontWeight: '600',
  },
  detailsBody: {
    gap: 4,
    paddingTop: 2,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  detailKey: {
    color: CAPTION,
    fontSize: 10,
  },
  detailVal: {
    color: INK_SOFT,
    fontSize: 10.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  footerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  footerActionBtn: {
    flex: 1,
    minWidth: 0,
    height: 35,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 6,
  },
  confirmBtn: {
    height: 35,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  confirmBtnPrimary: {
    backgroundColor: INK,
  },
  confirmBtnMuted: {
    backgroundColor: '#1E1E1E',
  },
  activeCtaDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: GREEN_SOFT,
  },
  confirmText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  confirmTextPrimary: {
    color: PAGE_BG,
  },
  confirmTextActive: {
    color: GREEN_SOFT,
  },
  confirmTextMuted: {
    color: MUTED,
  },
  deleteBtnDanger: {
    backgroundColor: DANGER_BG,
    borderWidth: 1,
    borderColor: DANGER_BORDER,
  },
  deleteBtnMuted: {
    backgroundColor: '#1E1E1E',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  deleteBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  deleteBtnTextDanger: {
    color: DANGER_INK,
  },
  deleteConfirmWrap: {
    gap: 7,
  },
  deleteConfirmText: {
    color: DANGER_INK,
    fontSize: 10.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  deleteCancelBtn: {
    backgroundColor: '#242424',
  },
  deleteCancelText: {
    color: INK_BODY,
    fontSize: 11.5,
    fontWeight: '600',
  },
  deleteConfirmOkBtn: {
    backgroundColor: DANGER_SOLID,
  },
  deleteConfirmOkBtnBusy: {
    opacity: 0.65,
  },
  deleteConfirmOkText: {
    color: INK,
    fontSize: 11.5,
    fontWeight: '700',
  },
  collapsedTopCapsule: {
    position: 'absolute',
    height: 30,
    paddingHorizontal: 5,
    borderRadius: 15,
    backgroundColor: FLOAT_BG,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    zIndex: 14,
  },
  collapsedMapTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 7,
    height: 24,
    maxWidth: 168,
  },
  collapsedMapName: {
    color: INK,
    fontSize: 11.5,
    fontWeight: '600',
  },
  edgeEarTab: {
    position: 'absolute',
    left: 0,
    top: '50%',
    marginTop: -38,
    width: 28,
    paddingVertical: 12,
    borderTopRightRadius: 12,
    borderBottomRightRadius: 12,
    backgroundColor: FLOAT_BG,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    zIndex: 13,
  },
  edgeEarText: {
    color: INK_BODY,
    fontSize: 10.5,
    fontWeight: '600',
    lineHeight: 13,
  },
  emptyBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  emptyText: {
    color: CAPTION,
    fontSize: 11.5,
    textAlign: 'center',
  },
  minimapFallbackImg: {
    width: '86%',
    height: '86%',
    maxWidth: 480,
    maxHeight: 360,
  },
  retryBtn: {
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: ICON_BG,
  },
  retryBtnText: {
    color: INK,
    fontSize: 12,
    fontWeight: '600',
  },
  activateErrorText: {
    color: AMBER,
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 4,
    textAlign: 'center',
  },
  navTabCapsule: {
    position: 'absolute',
    height: 28,
    paddingHorizontal: 3,
    borderRadius: 14,
    backgroundColor: FLOAT_BG,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    zIndex: 12,
  },
  navTabBtnActive: {
    backgroundColor: GREEN,
  },
  navTabTextActive: {
    color: PAGE_BG,
    fontWeight: '700',
  },
  navBottomBar: {
    position: 'absolute',
    borderRadius: 14,
    backgroundColor: 'rgba(14, 16, 20, 0.92)',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: HAIRLINE,
    zIndex: 13,
  },
  navBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  navBarMetaCol: {
    flex: 1,
    minWidth: 110,
  },
  navBarTitle: {
    color: INK,
    fontSize: 12,
    fontWeight: '700',
  },
  navBarSub: {
    color: MUTED,
    fontSize: 10.5,
    marginTop: 2,
  },
  navBarBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  navPrimaryBtn: {
    height: 30,
    paddingHorizontal: 12,
    borderRadius: 15,
    backgroundColor: GREEN_SOFT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navPrimaryText: {
    color: PAGE_BG,
    fontSize: 11.5,
    fontWeight: '700',
  },
  navSecondaryBtn: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    backgroundColor: ICON_BG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navSecondaryText: {
    color: INK_BODY,
    fontSize: 11.5,
    fontWeight: '600',
  },
  navDangerBtn: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    backgroundColor: 'rgba(239, 68, 68, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navDangerText: {
    color: '#FCA5A5',
    fontSize: 11.5,
    fontWeight: '700',
  },
  speedPillRow: {
    flexDirection: 'row',
    backgroundColor: ICON_BG,
    borderRadius: 12,
    padding: 2,
    gap: 2,
  },
  speedPillBtn: {
    height: 24,
    paddingHorizontal: 7,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedPillBtnActive: {
    backgroundColor: FLOAT_ACTIVE_BG,
  },
  speedPillText: {
    color: MUTED,
    fontSize: 10,
    fontWeight: '600',
  },
  speedPillTextActive: {
    color: INK,
  },
  poiFloatingCard: {
    position: 'absolute',
    width: 224,
    borderRadius: 14,
    backgroundColor: 'rgba(14, 16, 20, 0.92)',
    borderWidth: 1,
    borderColor: HAIRLINE,
    padding: 10,
    zIndex: 13,
  },
  poiCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  poiCardTitle: {
    color: INK,
    fontSize: 12,
    fontWeight: '700',
  },
  poiSaveBtn: {
    paddingHorizontal: 9,
    height: 24,
    borderRadius: 12,
    backgroundColor: GREEN_SOFT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  poiSaveBtnText: {
    color: PAGE_BG,
    fontSize: 10.5,
    fontWeight: '700',
  },
  poiEmptyText: {
    color: MUTED,
    fontSize: 11,
    paddingVertical: 8,
  },
  poiList: {
    maxHeight: 200,
  },
  poiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: HAIRLINE,
  },
  poiMainBtn: {
    flex: 1,
  },
  poiName: {
    color: INK_BODY,
    fontSize: 11.5,
    fontWeight: '600',
  },
  poiCoords: {
    color: GREEN_SOFT,
    fontSize: 10,
    marginTop: 1,
  },
  poiDelBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: ICON_BG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  poiDelText: {
    color: MUTED,
    fontSize: 11,
    fontWeight: '700',
  },
  routeRowSelected: {
    backgroundColor: 'rgba(139, 92, 246, 0.14)',
    borderRadius: 8,
    paddingHorizontal: 4,
  },
  routeStartBtn: {
    height: 24,
    paddingHorizontal: 9,
    borderRadius: 12,
    backgroundColor: GREEN_SOFT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeStartText: {
    color: PAGE_BG,
    fontSize: 10.5,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.74,
  },
});
