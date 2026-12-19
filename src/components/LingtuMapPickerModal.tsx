import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text, TextInput } from './AppText';
import {
  PointCloudMapView,
  renderPointCloudThumbnailDataUri,
  type PickedPointCloudTarget,
  type PointCloudFocusTarget,
  type PointCloudInteractionMode,
  type PointCloudMapViewProps,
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
import type {
  LingtuInspectionRoute,
  LingtuNavSpeedPreset,
  LingtuWaypointFailurePolicy,
  LingtuWaypointLoopMode,
} from '../services/lingtuNavigation';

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
const DAYLIGHT_BG = '#EAEEF2';
const DAYLIGHT_CARD_BG = '#F8FAFC';
const DAYLIGHT_BORDER = '#0F172A';
const DAYLIGHT_INK = '#09090B';
const DAYLIGHT_MUTED = '#334155';
const DAYLIGHT_GREEN = '#047857';

type ExtendedPointCloudMapViewProps = PointCloudMapViewProps & Readonly<{
  paletteMode?: 'dark' | 'daylight';
  zSliceRange?: readonly [number, number] | null;
  liveScanPoints?: readonly Readonly<{ x: number; y: number; z?: number }>[];
  glassWalls?: readonly Readonly<{ x1: number; y1: number; x2: number; y2: number }>[];
}>;

const ExtendedPointCloudMapView = PointCloudMapView as ComponentType<ExtendedPointCloudMapViewProps>;

type ZSlicePresetKey = 'all' | 'ground' | 'low' | 'high' | 'custom';

const Z_SLICE_PRESETS: readonly Readonly<{ key: Exclude<ZSlicePresetKey, 'custom'>; label: string }>[] = [
  { key: 'all', label: '全层' },
  { key: 'ground', label: '地面' },
  { key: 'low', label: '低层' },
  { key: 'high', label: '高层' },
];

const SPEED_MPS_BY_PRESET: Readonly<Record<LingtuNavSpeedPreset, number>> = {
  slow: 0.4,
  normal: 0.8,
  fast: 1.2,
};

function isDefaultNumericLabel(label: string | undefined): boolean {
  return !label || /^\d+$/.test(label.trim());
}

function relabelDraftPoints(points: readonly RouteDraftItem[]): RouteDraftItem[] {
  return points.map((pt, idx) => (
    isDefaultNumericLabel(pt.label)
      ? { ...pt, label: String(idx + 1) }
      : pt
  ));
}

function formatRouteLoopBrief(route: LingtuInspectionRoute): string {
  const mode = route.loopMode ?? (route.loopCount === 0 || route.loopCount > 1 ? 'loop' : 'once');
  if (mode === 'return_home') return '返航';
  if (mode === 'ping_pong') return route.loopCount === 0 ? '往返 无限' : `往返 ${route.loopCount}次`;
  if (mode === 'loop') return route.loopCount === 0 ? '循环 无限' : `循环 ${route.loopCount}次`;
  return route.loopCount > 1 ? `${route.loopCount} 次` : '单次';
}

function computeZSliceRange(
  preset: ZSlicePresetKey,
  customMin: number | null,
  customMax: number | null,
  bounds: Readonly<{ minZ: number; maxZ: number }> | null | undefined,
): readonly [number, number] | null {
  if (preset === 'all' || !bounds) return null;
  const minZ = Number.isFinite(bounds.minZ) ? bounds.minZ : 0;
  const maxZ = Number.isFinite(bounds.maxZ) ? Math.max(bounds.maxZ, minZ + 0.5) : minZ + 3;
  if (preset === 'ground') {
    return [Number((minZ - 0.3).toFixed(2)), Number((minZ + 0.8).toFixed(2))];
  }
  if (preset === 'low') {
    return [Number((minZ - 0.3).toFixed(2)), Number((minZ + 2.2).toFixed(2))];
  }
  if (preset === 'high') {
    const hiLo = Math.min(maxZ - 0.4, minZ + 1.8);
    return [Number(hiLo.toFixed(2)), Number((maxZ + 0.5).toFixed(2))];
  }
  const lo = customMin ?? minZ;
  const hi = Math.max(lo + 0.4, customMax ?? maxZ);
  return [Number(lo.toFixed(2)), Number(hi.toFixed(2))];
}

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

export type LingtuMapSafetySummary = Readonly<{
  batteryPercent?: number | null;
  voltageV?: number | null;
  maxMotorTempC?: number | null;
  faultCount?: number;
  hasFatalFault?: boolean;
  postureLabel?: string | null;
  dampingActive?: boolean;
  onExitDamping?: () => void;
  onOpenFaults?: () => void;
}>;

export type LingtuMapPickerModalProps = Readonly<{
  controller: LingtuControlController;
  navController?: LingtuNavigationController | null;
  safetySummary?: LingtuMapSafetySummary | null;
  accentTone?: ControlAccentTone;
  visualTheme?: 'darkGlass' | 'daylightHighContrast';
  onToggleVisualTheme?: () => void;
  onSwapToFpv?: () => void;
  fullScreen?: boolean;
  safeInsets?: Readonly<{ top: number; right: number; bottom: number; left: number }>;
  maxWidth: number;
  maxHeight: number;
  onClose: () => void;
}>;

type NavOverlayTab = 'navigate' | 'routes' | 'pois' | 'nogo' | 'relocalize';

const DWELL_CYCLE_PRESETS = [0, 3, 10, 30] as const;

function nextDwellPreset(passThrough: boolean, currentDwellS: number): { passThrough: boolean; dwellS: number } {
  if (passThrough) return { passThrough: false, dwellS: 3 };
  const idx = DWELL_CYCLE_PRESETS.findIndex(v => v > 0 && Math.abs(v - currentDwellS) < 0.5);
  if (idx >= 0 && idx < DWELL_CYCLE_PRESETS.length - 1) {
    return { passThrough: false, dwellS: DWELL_CYCLE_PRESETS[idx + 1] };
  }
  return { passThrough: true, dwellS: 0 };
}

type RouteDraftItem = Readonly<{
  id: string;
  x: number;
  y: number;
  z: number;
  label: string;
  passThrough: boolean;
  dwellS: number;
}>;

type CachedRouteDraft = Readonly<{
  routeDraftMode: boolean;
  routeDraftName: string;
  editingRouteMeta: Readonly<{ id: string; revision: number }> | null;
  routeDraftPoints: readonly RouteDraftItem[];
  routeLoopMode: LingtuWaypointLoopMode;
  routeLoopCount: number;
  routeFailurePolicy: LingtuWaypointFailurePolicy;
}>;

type CachedNoGoDraft = Readonly<{
  noGoDraftMode: boolean;
  noGoDraftCorners: readonly PickedPointCloudTarget[];
  noGoNameDraft: string;
}>;

const moduleRouteDraftCache = new Map<string, CachedRouteDraft>();
const moduleNoGoDraftCache = new Map<string, CachedNoGoDraft>();

export function clearLingtuMapDraftCachesForTest(): void {
  moduleRouteDraftCache.clear();
  moduleNoGoDraftCache.clear();
}

const EMPTY_EXPLORE_GRID_CLOUD: LingtuMapPointCloud = {
  mapId: '__explore_empty__',
  contentEpoch: null,
  frameId: 'map',
  count: 0,
  rawCount: 0,
  voxelSizeM: null,
  totalPoints: 0,
  builtAtMs: null,
  cleanupState: 'unknown',
  points: [],
  bounds: { minX: -12, maxX: 12, minY: -12, maxY: 12, minZ: 0, maxZ: 2 },
  spanXM: 24,
  spanYM: 24,
  spanZM: 2,
};

const ROUTE_LOOP_MODES: readonly Readonly<{ key: LingtuWaypointLoopMode; label: string }>[] = [
  { key: 'once', label: '单次' },
  { key: 'loop', label: '循环' },
  { key: 'ping_pong', label: '往返' },
  { key: 'return_home', label: '返航' },
];

const ROUTE_LOOP_OPTIONS = [1, 2, 3, 5, 0] as const;

const ROUTE_FAILURE_POLICIES: readonly Readonly<{ key: LingtuWaypointFailurePolicy; label: string }>[] = [
  { key: 'stop', label: '遇阻停' },
  { key: 'skip', label: '跳过' },
  { key: 'retry', label: '重试' },
];

const SPEED_PRESET_ITEMS: readonly Readonly<{ key: LingtuNavSpeedPreset; label: string }>[] = [
  { key: 'slow', label: '慢速' },
  { key: 'normal', label: '标准' },
  { key: 'fast', label: '快速' },
];

function computeDraftDistanceM(points: readonly { x: number; y: number; z?: number | null }[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    total += Math.hypot(b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0));
  }
  return Number.isFinite(total) ? total : 0;
}

function formatWaypointStateTitle(state: string | null | undefined): string {
  switch ((state ?? '').trim().toUpperCase()) {
    case 'PLANNING': return '路线规划中';
    case 'DWELLING': return '点位停留中';
    case 'RECOVERING': return '避障恢复中';
    case 'WAITING_NEXT_LOOP': return '等待下轮';
    case 'PAUSED': return '多点已暂停';
    default: return '连续多点导航中';
  }
}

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

function formatPickedLabel(picked: PickedPointCloudTarget, liveDistanceM: number | null): string {
  if (liveDistanceM != null) {
    return `距本机 ${liveDistanceM.toFixed(1)} m`;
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
  safetySummary = null,
  visualTheme = 'darkGlass',
  onToggleVisualTheme,
  onSwapToFpv,
  fullScreen = false,
  safeInsets,
  maxWidth,
  maxHeight,
  onClose,
}: LingtuMapPickerModalProps) {
  const isDaylight = visualTheme === 'daylightHighContrast';
  const Ionicons = getIonicons();
  const {
    origin,
    loadMapPointCloud,
    loadMapMinimap,
    refreshMaps,
    switchMode,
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
  const initialDraftScope = activeMapName ?? entries.find(e => e.canActivate)?.name ?? entries[0]?.name ?? '__default__';
  const initialRouteDraft = moduleRouteDraftCache.get(initialDraftScope) ?? null;
  const initialNoGoDraft = moduleNoGoDraftCache.get(initialDraftScope) ?? null;
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() => !(
    Boolean(navController)
    && ((Boolean(activeMapName) && currentMode === 'nav') || currentMode === 'explore')
  ));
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
  const [followRobot, setFollowRobot] = useState(false);
  const [focusTarget, setFocusTarget] = useState<PointCloudFocusTarget | null>(null);
  const [resetToken, setResetToken] = useState(0);
  const [clearPickedToken, setClearPickedToken] = useState(0);
  const [retryCounter, setRetryCounter] = useState(0);
  const [activating, setActivating] = useState(false);
  const [activateError, setActivateError] = useState<string | null>(null);
  const [pickedPoint, setPickedPoint] = useState<PickedPointCloudTarget | null>(null);
  const [navTab, setNavTab] = useState<NavOverlayTab>('navigate');
  const [manualRelocPose, setManualRelocPose] = useState<RelocalizePoseTarget | null>(null);
  const [routeDraftMode, setRouteDraftMode] = useState(() => initialRouteDraft?.routeDraftMode ?? false);
  const [routeDraftName, setRouteDraftName] = useState(() => initialRouteDraft?.routeDraftName ?? '');
  const [editingRouteMeta, setEditingRouteMeta] = useState<Readonly<{ id: string; revision: number }> | null>(() => initialRouteDraft?.editingRouteMeta ?? null);
  const [routeDraftPoints, setRouteDraftPoints] = useState<readonly RouteDraftItem[]>(() => initialRouteDraft?.routeDraftPoints ?? []);
  const [routeLoopMode, setRouteLoopMode] = useState<LingtuWaypointLoopMode>(() => initialRouteDraft?.routeLoopMode ?? 'once');
  const [routeLoopCount, setRouteLoopCount] = useState<number>(() => initialRouteDraft?.routeLoopCount ?? 1);
  const [routeFailurePolicy, setRouteFailurePolicy] = useState<LingtuWaypointFailurePolicy>(() => initialRouteDraft?.routeFailurePolicy ?? 'stop');
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [appendModeEnabled, setAppendModeEnabled] = useState(false);
  const [poiNameDraft, setPoiNameDraft] = useState('');
  const [poiPickedTarget, setPoiPickedTarget] = useState<PickedPointCloudTarget | null>(null);
  const [noGoDraftMode, setNoGoDraftMode] = useState(() => initialNoGoDraft?.noGoDraftMode ?? false);
  const [noGoShapeMode, setNoGoShapeMode] = useState<'rect' | 'polygon'>('rect');
  const [noGoDraftCorners, setNoGoDraftCorners] = useState<readonly PickedPointCloudTarget[]>(() => initialNoGoDraft?.noGoDraftCorners ?? []);
  const [noGoNameDraft, setNoGoNameDraft] = useState(() => initialNoGoDraft?.noGoNameDraft ?? '');
  const [confirmingMapEstopReset, setConfirmingMapEstopReset] = useState(false);
  const [armedConfirmKey, setArmedConfirmKey] = useState<string | null>(null);
  const [renamingMapName, setRenamingMapName] = useState<string | null>(null);
  const [renameMapDraft, setRenameMapDraft] = useState('');
  const [mapMutating, setMapMutating] = useState(false);
  const [zSlicePanelOpen, setZSlicePanelOpen] = useState(false);
  const [zSlicePreset, setZSlicePreset] = useState<ZSlicePresetKey>('all');
  const [zSliceCustomMin, setZSliceCustomMin] = useState<number | null>(null);
  const [zSliceCustomMax, setZSliceCustomMax] = useState<number | null>(null);
  const [blackboxFeedback, setBlackboxFeedback] = useState<'idle' | 'saving' | 'saved'>('idle');
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blackboxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastConsumedTapIdRef = useRef<number | null>(null);
  const prevDraftScopeRef = useRef(initialDraftScope);
  const focusSeqRef = useRef(0);
  const autoPresetAppliedRef = useRef(false);
  const autoRouteTabAppliedRef = useRef(false);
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
    return () => {
      mountedRef.current = false;
      if (confirmTimerRef.current !== null && typeof clearTimeout === 'function') {
        clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
      if (blackboxTimerRef.current !== null && typeof clearTimeout === 'function') {
        clearTimeout(blackboxTimerRef.current);
        blackboxTimerRef.current = null;
      }
    };
  }, []);

  const clearArmedConfirm = useCallback(() => {
    if (confirmTimerRef.current !== null && typeof clearTimeout === 'function') {
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setArmedConfirmKey(null);
  }, []);

  const triggerTwoStepConfirm = useCallback((key: string, action: () => void) => {
    if (armedConfirmKey === key) {
      clearArmedConfirm();
      action();
      return;
    }
    if (confirmTimerRef.current !== null && typeof clearTimeout === 'function') {
      clearTimeout(confirmTimerRef.current);
    }
    setArmedConfirmKey(key);
    if (typeof setTimeout === 'function') {
      confirmTimerRef.current = setTimeout(() => {
        confirmTimerRef.current = null;
        if (mountedRef.current) setArmedConfirmKey(prev => (prev === key ? null : prev));
      }, 3_000);
    }
  }, [armedConfirmKey, clearArmedConfirm]);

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

  // Reset camera, picked measurement, floor slice & error when switching maps or versions
  useEffect(() => {
    setPickedPoint(null);
    setActivateError(null);
    setZoomLevel(1.0);
    setCameraPreset('iso');
    setZSlicePreset('all');
    setZSliceCustomMin(null);
    setZSliceCustomMax(null);
    setZSlicePanelOpen(false);
    setRenamingMapName(null);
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
    if (!navAvailable || !selectedEntry || !selectedEntry.canActivate || busy || activating) return;
    setActivating(true);
    setActivateError(null);
    try {
      const result = await switchMode('nav', selectedEntry.name);
      if (!mountedRef.current) return;
      if (result === true) {
        if (navController) {
          // Stay on full-screen 3D navigation canvas instead of bouncing back to FPV.
          setDrawerOpen(false);
          setCameraPreset('top');
          setNavTab('navigate');
        } else {
          onClose();
        }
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
  }, [activating, busy, navAvailable, navController, onClose, selectedEntry, switchMode]);

  const handleZoomOut = useCallback(() => {
    setZoomLevel(prev => Number(Math.min(3.2, prev * 1.24).toFixed(3)));
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoomLevel(prev => Number(Math.max(0.32, prev * 0.80).toFixed(3)));
  }, []);

  const handleResetView = useCallback(() => {
    setZoomLevel(1.0);
    setFollowRobot(false);
    setPickedPoint(null);
    setResetToken(t => t + 1);
  }, []);

  const focusMapPoint = useCallback((x: number, y: number, z?: number | null) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    setFollowRobot(false);
    focusSeqRef.current += 1;
    setFocusTarget({ x, y, z: z ?? 0, token: focusSeqRef.current });
  }, []);

  const handleUserPan = useCallback(() => {
    setFollowRobot(false);
  }, []);

  const robotPose = useMemo(() => {
    const loc = controller.localization;
    const allowPoseOnCanvas = currentMode === 'explore'
      ? (!selectedEntry || selectedEntry.name === activeMapName)
      : Boolean(selectedEntry && selectedEntry.name === activeMapName);
    if (!allowPoseOnCanvas) return null;
    // Never show robot position or "距本机" when pose is explicitly stale/expired.
    if (!loc || !loc.hasOdometry || loc.poseFresh === false || loc.x == null || loc.y == null) return null;
    return { x: loc.x, y: loc.y, z: loc.z, yaw: loc.yaw };
  }, [activeMapName, controller.localization, currentMode, selectedEntry]);

  const pickedDistanceFromRobotM = useMemo(() => {
    if (!pickedPoint || !robotPose) return null;
    const dist = Math.hypot(pickedPoint.x - robotPose.x, pickedPoint.y - robotPose.y);
    return Number.isFinite(dist) ? Number(dist.toFixed(1)) : null;
  }, [pickedPoint, robotPose]);

  const alreadyActiveInNav = Boolean(selectedEntry && selectedEntry.isActive && currentMode === 'nav');
  const navInteractive = Boolean(navController && alreadyActiveInNav);
  const exploreInteractive = Boolean(navController && currentMode === 'explore');
  const effectiveExploreCanvasCloud = !is3dDisabledForSelected && exploreInteractive && !heroCloud && !keepWebViewMountedCloud
    ? EMPTY_EXPLORE_GRID_CLOUD
    : null;
  const renderedCloud = keepWebViewMountedCloud ?? effectiveExploreCanvasCloud;
  const hasActive3dCanvas = Boolean(heroCloud || effectiveExploreCanvasCloud);
  const gridStepM = computeGridStepM(heroCloud ?? effectiveExploreCanvasCloud);
  const activeZSliceRange = useMemo(
    () => computeZSliceRange(zSlicePreset, zSliceCustomMin, zSliceCustomMax, renderedCloud?.bounds),
    [renderedCloud?.bounds, zSliceCustomMax, zSliceCustomMin, zSlicePreset],
  );
  const cloudMinZ = renderedCloud && Number.isFinite(renderedCloud.bounds.minZ)
    ? renderedCloud.bounds.minZ
    : null;
  const cloudMaxZ = renderedCloud && Number.isFinite(renderedCloud.bounds.maxZ)
    ? renderedCloud.bounds.maxZ
    : null;
  const hasActiveZSlice = Boolean(
    activeZSliceRange
    && Number.isFinite(activeZSliceRange[0])
    && Number.isFinite(activeZSliceRange[1]),
  );
  const robotZInCloudBounds = Boolean(
    robotPose
    && typeof robotPose.z === 'number'
    && Number.isFinite(robotPose.z)
    && (
      cloudMinZ === null
      || cloudMaxZ === null
      || (robotPose.z >= cloudMinZ - 0.5 && robotPose.z <= cloudMaxZ + 1.0)
    ),
  );
  const navGroundZ = (hasActiveZSlice && activeZSliceRange)
    ? Number(activeZSliceRange[0].toFixed(2))
    : (robotZInCloudBounds && robotPose && typeof robotPose.z === 'number')
      ? Number(robotPose.z.toFixed(2))
      : 0;
  const resolveNavPickZ = useCallback((pickedZ: number | null | undefined): number => {
    if (
      hasActiveZSlice
      && activeZSliceRange
      && typeof pickedZ === 'number'
      && Number.isFinite(pickedZ)
      && pickedZ >= activeZSliceRange[0] - 0.25
      && pickedZ <= activeZSliceRange[1] + 0.25
    ) {
      return Number(pickedZ.toFixed(2));
    }
    return navGroundZ;
  }, [activeZSliceRange, hasActiveZSlice, navGroundZ]);
  const waypointMissionActive = Boolean(navController?.waypointMissionActive);
  const anyMultiRouteActive = Boolean(waypointMissionActive || navController?.inspectionActive);
  const isReconnecting = Boolean(controller.reconnecting);
  const mapEstopActive = typeof controller.estopActive === 'boolean'
    ? controller.estopActive
    : Boolean(controller.state?.estopActive);
  const showMapEstopBanner = Boolean(mapEstopActive || controller.estopUnconfirmed);
  const mapEstopResetDisabled = busy || controller.canResetEstop === false;
  const draftScopeKey = selectedEntry?.name ?? activeMapName ?? '__default__';

  useEffect(() => {
    if (!showMapEstopBanner || mapEstopResetDisabled) setConfirmingMapEstopReset(false);
  }, [mapEstopResetDisabled, showMapEstopBanner]);

  useEffect(() => {
    if (!waypointMissionActive || navTab !== 'routes') {
      setAppendModeEnabled(false);
    }
  }, [navTab, waypointMissionActive]);

  useEffect(() => {
    clearArmedConfirm();
  }, [clearArmedConfirm, navTab, selectedKey]);

  // Restore cached drafts when switching between maps.
  useEffect(() => {
    if (prevDraftScopeRef.current === draftScopeKey) return;
    prevDraftScopeRef.current = draftScopeKey;
    const cachedRoute = moduleRouteDraftCache.get(draftScopeKey) ?? null;
    setRouteDraftMode(cachedRoute?.routeDraftMode ?? false);
    setRouteDraftName(cachedRoute?.routeDraftName ?? '');
    setEditingRouteMeta(cachedRoute?.editingRouteMeta ?? null);
    setRouteDraftPoints(cachedRoute?.routeDraftPoints ?? []);
    setRouteLoopMode(cachedRoute?.routeLoopMode ?? 'once');
    setRouteLoopCount(cachedRoute?.routeLoopCount ?? 1);
    setRouteFailurePolicy(cachedRoute?.routeFailurePolicy ?? 'stop');
    const cachedNoGo = moduleNoGoDraftCache.get(draftScopeKey) ?? null;
    setNoGoDraftMode(cachedNoGo?.noGoDraftMode ?? false);
    setNoGoDraftCorners(cachedNoGo?.noGoDraftCorners ?? []);
    setNoGoNameDraft(cachedNoGo?.noGoNameDraft ?? '');
  }, [draftScopeKey]);

  // Persist unsaved multi-point route draft per mapName across reconnects/remounts.
  useEffect(() => {
    if (routeDraftMode || routeDraftPoints.length > 0 || routeDraftName.trim().length > 0) {
      moduleRouteDraftCache.set(draftScopeKey, {
        routeDraftMode,
        routeDraftName,
        editingRouteMeta,
        routeDraftPoints,
        routeLoopMode,
        routeLoopCount,
        routeFailurePolicy,
      });
    } else {
      moduleRouteDraftCache.delete(draftScopeKey);
    }
  }, [draftScopeKey, editingRouteMeta, routeDraftMode, routeDraftName, routeDraftPoints, routeFailurePolicy, routeLoopCount, routeLoopMode]);

  // Persist unsaved No-Go zone corners per mapName across reconnects/remounts.
  useEffect(() => {
    if (noGoDraftMode || noGoDraftCorners.length > 0 || noGoNameDraft.trim().length > 0) {
      moduleNoGoDraftCache.set(draftScopeKey, {
        noGoDraftMode,
        noGoDraftCorners,
        noGoNameDraft,
      });
    } else {
      moduleNoGoDraftCache.delete(draftScopeKey);
    }
  }, [draftScopeKey, noGoDraftCorners, noGoDraftMode, noGoNameDraft]);

  useEffect(() => {
    if (navInteractive && !autoPresetAppliedRef.current) {
      autoPresetAppliedRef.current = true;
      setCameraPreset('top');
    } else if (!navInteractive) {
      autoPresetAppliedRef.current = false;
    }
  }, [navInteractive]);

  useEffect(() => {
    if (navInteractive && anyMultiRouteActive && !autoRouteTabAppliedRef.current) {
      autoRouteTabAppliedRef.current = true;
      setNavTab('routes');
      setDrawerOpen(false);
    } else if (!anyMultiRouteActive) {
      autoRouteTabAppliedRef.current = false;
    }
  }, [anyMultiRouteActive, navInteractive]);

  // Debounced multi-leg 3D path preview while drafting a continuous multi-point route.
  const previewMultiPlanFn = navController?.previewMultiPlan;
  const clearMultiPlanPreviewFn = navController?.clearMultiPlanPreview;
  useEffect(() => {
    if (!navInteractive || !previewMultiPlanFn || !clearMultiPlanPreviewFn) return;
    if (navTab !== 'routes' || !routeDraftMode || anyMultiRouteActive || routeDraftPoints.length === 0) {
      clearMultiPlanPreviewFn();
      return;
    }
    const closedLoop = routeLoopMode === 'loop' || routeLoopMode === 'return_home';
    const timer = setTimeout(() => {
      void previewMultiPlanFn(
        routeDraftPoints.map(pt => ({
          id: pt.id,
          label: pt.label,
          x: pt.x,
          y: pt.y,
          z: pt.z,
          dwell: pt.dwellS,
          passThrough: pt.passThrough,
        })),
        { closedLoop },
      );
    }, 240);
    return () => { clearTimeout(timer); };
  }, [
    anyMultiRouteActive,
    clearMultiPlanPreviewFn,
    navInteractive,
    navTab,
    previewMultiPlanFn,
    routeDraftMode,
    routeDraftPoints,
    routeLoopMode,
  ]);

  const handleMapPointPicked = useCallback((picked: PickedPointCloudTarget | null) => {
    if (picked && typeof picked.tapId === 'number' && picked.tapId === lastConsumedTapIdRef.current) {
      return;
    }
    lastConsumedTapIdRef.current = picked && typeof picked.tapId === 'number' ? picked.tapId : null;
    setPickedPoint(picked);
    if (!navController) return;
    if (exploreInteractive && picked && navController.exploring) {
      setDrawerOpen(false);
      setClearPickedToken(t => t + 1);
      void navController.steerExploration({ x: picked.x, y: picked.y, z: resolveNavPickZ(picked.z) });
      return;
    }
    if (!navInteractive) return;
    if (navTab === 'navigate') {
      if (picked) {
        setDrawerOpen(false);
        void navController.pickNavigationPoint({ x: picked.x, y: picked.y, z: resolveNavPickZ(picked.z) });
      } else {
        navController.clearPreview();
      }
      return;
    }
    if (navTab === 'pois') {
      if (picked) {
        setDrawerOpen(false);
        setPoiPickedTarget({ ...picked, z: resolveNavPickZ(picked.z) });
      } else {
        setPoiPickedTarget(null);
      }
      return;
    }
    if (navTab === 'nogo' && noGoDraftMode && picked) {
      setDrawerOpen(false);
      setClearPickedToken(t => t + 1);
      const resolvedCorner: PickedPointCloudTarget = { ...picked, z: resolveNavPickZ(picked.z) };
      if (noGoShapeMode === 'polygon') {
        setNoGoDraftCorners(prev => (prev.length >= 16 ? prev : [...prev, resolvedCorner]));
      } else {
        setNoGoDraftCorners(prev => (prev.length >= 2 ? [resolvedCorner] : [...prev, resolvedCorner]));
      }
      return;
    }
    if (navTab === 'routes' && waypointMissionActive && picked) {
      if (!appendModeEnabled) return;
      setDrawerOpen(false);
      setClearPickedToken(t => t + 1);
      void navController.appendWaypoint({ x: picked.x, y: picked.y, z: resolveNavPickZ(picked.z) });
      return;
    }
    if (navTab === 'routes' && routeDraftMode && picked) {
      setDrawerOpen(false);
      setClearPickedToken(t => t + 1);
      setRouteDraftPoints(prev => [
        ...prev,
        {
          id: `wp-${Date.now().toString(36)}-${prev.length + 1}`,
          x: picked.x,
          y: picked.y,
          z: resolveNavPickZ(picked.z),
          label: String(prev.length + 1),
          passThrough: true,
          dwellS: 0,
        },
      ]);
    }
  }, [appendModeEnabled, exploreInteractive, navController, navInteractive, navTab, noGoDraftMode, noGoShapeMode, resolveNavPickZ, routeDraftMode, waypointMissionActive]);

  const mapInteractionMode: PointCloudInteractionMode = exploreInteractive && navController?.exploring
    ? 'navigate'
    : navInteractive
      ? (navTab === 'relocalize'
        ? 'relocalize'
        : (navTab === 'navigate'
          || navTab === 'pois'
          || (navTab === 'nogo' && noGoDraftMode)
          || (navTab === 'routes' && (routeDraftMode || (waypointMissionActive && appendModeEnabled))))
          ? 'navigate'
          : 'measure')
      : 'measure';

  const blockedLegIndices = useMemo(() => {
    const out = new Set<number>();
    const legs = navController?.multiPlanPreview?.legs ?? [];
    for (const leg of legs) {
      if (!leg.feasible) out.add(leg.legIndex);
    }
    return out;
  }, [navController?.multiPlanPreview?.legs]);

  const overlayPlannedPath = useMemo(() => {
    if (!navController) return null;
    const isSameMap = selectedEntry?.name === activeMapName;
    if (!isSameMap && !exploreInteractive) return null;
    if (
      navTab === 'routes'
      && routeDraftMode
      && !anyMultiRouteActive
      && navController.multiPlanPreview
      && navController.multiPlanPreview.path.length >= 2
    ) {
      return { points: navController.multiPlanPreview.path, mode: 'preview' as const };
    }
    if (navController.previewResult && navController.previewResult.pathPoints.length >= 2) {
      return { points: navController.previewResult.pathPoints, mode: 'preview' as const };
    }
    if (navController.previewTarget && robotPose && navController.previewResult?.reachable !== false) {
      return {
        points: [
          { x: robotPose.x, y: robotPose.y, z: robotPose.z ?? 0 },
          { x: navController.previewTarget.x, y: navController.previewTarget.y, z: navController.previewTarget.z },
        ],
        mode: 'preview' as const,
      };
    }
    if (navController.activePath.points.length >= 2 || navController.activePath.localPoints.length >= 2) {
      return {
        points: navController.activePath.points,
        localPoints: navController.activePath.localPoints,
        mode: 'active' as const,
      };
    }
    return null;
  }, [activeMapName, anyMultiRouteActive, exploreInteractive, navController, navTab, robotPose, routeDraftMode, selectedEntry?.name]);

  const overlayGoalMarker = useMemo(() => {
    if (!navController || selectedEntry?.name !== activeMapName) return null;
    if (navController.previewTarget) return navController.previewTarget;
    if (navController.taskActive && !waypointMissionActive && navController.activePath.goal) {
      return navController.activePath.goal;
    }
    return null;
  }, [activeMapName, navController, selectedEntry?.name, waypointMissionActive]);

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
    if (waypointMissionActive && navController.waypointMission && navController.waypointMission.waypoints.length > 0) {
      const curIdx = navController.waypointMission.currentIndex;
      const rev = navController.waypointMission.reverseLeg;
      return navController.waypointMission.waypoints.map((pt, idx) => ({
        id: pt.id ?? `wp-${idx + 1}`,
        x: pt.x,
        y: pt.y,
        z: pt.z ?? 0,
        label: String(idx + 1),
        passThrough: pt.passThrough,
        dwellS: pt.dwell ?? 0,
        completed: !rev && idx < curIdx,
      }));
    }
    if (navTab === 'routes' && routeDraftMode) {
      return routeDraftPoints.map((pt, idx) => ({
        id: pt.id,
        x: pt.x,
        y: pt.y,
        z: pt.z,
        label: pt.label || String(idx + 1),
        passThrough: pt.passThrough,
        dwellS: pt.dwellS,
        blocked: blockedLegIndices.has(idx),
      }));
    }
    if (navController.inspectionActive && previewedRoute) {
      const curIdx = navController.inspectionStatus?.pointIndex ?? -1;
      return previewedRoute.points.map((pt, idx) => ({
        id: pt.id,
        x: pt.x,
        y: pt.y,
        z: pt.z,
        label: pt.label || String(idx + 1),
        dwellS: pt.dwell,
        passThrough: pt.passThrough ?? (pt.dwell <= 0 && idx < previewedRoute.points.length - 1),
        completed: curIdx >= 0 && idx < curIdx,
      }));
    }
    if (navTab === 'routes' && previewedRoute) {
      return previewedRoute.points.map((pt, idx) => ({
        id: pt.id,
        x: pt.x,
        y: pt.y,
        z: pt.z,
        label: pt.label || String(idx + 1),
        dwellS: pt.dwell,
        passThrough: pt.passThrough ?? (pt.dwell <= 0 && idx < previewedRoute.points.length - 1),
      }));
    }
    return [];
  }, [activeMapName, blockedLegIndices, navController, navTab, previewedRoute, routeDraftMode, routeDraftPoints, selectedEntry?.name, waypointMissionActive]);

  const overlayActiveWaypointIndex = waypointMissionActive && navController?.waypointMission
    ? navController.waypointMission.currentIndex
    : (navController?.inspectionActive && navController.inspectionStatus
      ? navController.inspectionStatus.pointIndex
      : null);

  const handleToggleDraftPassThrough = useCallback((index: number) => {
    setRouteDraftPoints(prev => prev.map((pt, idx) => {
      if (idx !== index) return pt;
      const next = nextDwellPreset(pt.passThrough, pt.dwellS);
      return {
        ...pt,
        passThrough: next.passThrough,
        dwellS: next.dwellS,
      };
    }));
  }, []);

  const handleMoveDraftPoint = useCallback((index: number, delta: -1 | 1) => {
    setRouteDraftPoints(prev => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return relabelDraftPoints(next);
    });
  }, []);

  const handleRemoveDraftPoint = useCallback((index: number) => {
    setRouteDraftPoints(prev => relabelDraftPoints(prev.filter((_, idx) => idx !== index)));
  }, []);

  const handleOptimizeDraftOrder = useCallback(() => {
    if (!navController || routeDraftPoints.length < 3) return;
    const closedLoop = routeLoopMode === 'loop' || routeLoopMode === 'return_home';
    const reordered = navController.optimizeRouteOrder(routeDraftPoints, closedLoop);
    setRouteDraftPoints(relabelDraftPoints(reordered));
  }, [navController, routeDraftPoints, routeLoopMode]);

  const handleLoadSavedRouteIntoDraft = useCallback((route: LingtuInspectionRoute) => {
    setDrawerOpen(false);
    setSelectedRouteId(route.id);
    setEditingRouteMeta({ id: route.id, revision: route.revision + 1 });
    setRouteDraftName(route.name);
    setRouteDraftPoints(route.points.map((pt, idx) => ({
      id: pt.id,
      x: pt.x,
      y: pt.y,
      z: pt.z,
      label: pt.label && pt.label.trim() ? pt.label.trim() : String(idx + 1),
      dwellS: pt.dwell,
      passThrough: pt.passThrough !== undefined
        ? pt.passThrough
        : (pt.dwell <= 0 && idx < route.points.length - 1),
    })));
    const nextLoopMode: LingtuWaypointLoopMode = route.loopMode
      ?? (route.loopCount === 0 || route.loopCount > 1 ? 'loop' : 'once');
    setRouteLoopMode(nextLoopMode);
    setRouteLoopCount(
      nextLoopMode === 'loop' || nextLoopMode === 'ping_pong'
        ? Math.max(0, route.loopCount)
        : 1,
    );
    setRouteFailurePolicy(
      route.failurePolicy === 'skip' || route.failurePolicy === 'retry'
        ? route.failurePolicy
        : 'stop',
    );
    setRouteDraftMode(true);
  }, []);

  const handleAddPoiToRouteDraft = useCallback((poi: { id: string; name: string; x: number; y: number; z: number }) => {
    setDrawerOpen(false);
    setRouteDraftMode(true);
    setNavTab('routes');
    const preservedName = poi.name.trim();
    setRouteDraftPoints(prev => [
      ...prev,
      {
        id: `poi-${poi.id}-${prev.length + 1}`,
        x: poi.x,
        y: poi.y,
        z: poi.z,
        label: preservedName || String(prev.length + 1),
        passThrough: false,
        dwellS: 3,
      },
    ]);
    focusMapPoint(poi.x, poi.y, poi.z);
  }, [focusMapPoint]);

  const clearRouteDraft = useCallback(() => {
    moduleRouteDraftCache.delete(draftScopeKey);
    setRouteDraftMode(false);
    setRouteDraftPoints([]);
    setRouteDraftName('');
    setEditingRouteMeta(null);
  }, [draftScopeKey]);

  const handleStartDraftContinuous = useCallback(async () => {
    if (!navController || routeDraftPoints.length < 1 || isReconnecting) return;
    const resolvedLoopCount = routeLoopMode === 'loop' || routeLoopMode === 'ping_pong' ? routeLoopCount : 1;
    const ack = await navController.startWaypointMission({
      waypoints: routeDraftPoints.map((pt, idx) => ({
        id: pt.id,
        label: pt.label || String(idx + 1),
        x: pt.x,
        y: pt.y,
        z: pt.z,
        dwell: pt.dwellS,
        passThrough: pt.passThrough,
      })),
      loopMode: routeLoopMode,
      loopCount: resolvedLoopCount,
      failurePolicy: routeFailurePolicy,
      maxRetries: routeFailurePolicy === 'retry' ? 2 : 0,
    });
    if (ack.ok && mountedRef.current) {
      clearRouteDraft();
      if (robotPose) setFollowRobot(true);
      return;
    }
    // Transparent fallback for older robots that only expose legacy /api/v1/inspection/tasks
    if (!ack.supported && routeDraftPoints.length >= 2) {
      const nextIdx = navController.inspectionRoutes.length + 1;
      const resolvedName = routeDraftName.trim() || `路线 ${nextIdx}`;
      const legacyAck = await navController.saveAndStartInspectionRoute({
        id: editingRouteMeta?.id,
        revision: editingRouteMeta?.revision,
        name: resolvedName,
        points: routeDraftPoints.map((pt, idx) => ({
          id: pt.id,
          label: pt.label || String(idx + 1),
          x: pt.x,
          y: pt.y,
          z: pt.z,
          dwell: pt.dwellS,
          passThrough: pt.passThrough,
        })),
        loopMode: routeLoopMode,
        loopCount: resolvedLoopCount,
        defaultSpeedMps: SPEED_MPS_BY_PRESET[navController.speedPreset] ?? 0.8,
        failurePolicy: routeFailurePolicy,
        mapContentEpoch: selectedEntry?.contentEpoch ?? null,
      });
      if (legacyAck.ok && mountedRef.current) {
        clearRouteDraft();
        if (robotPose) setFollowRobot(true);
      }
    } else if (!ack.supported) {
      await navController.saveAndStartInspectionRoute({
        id: editingRouteMeta?.id,
        revision: editingRouteMeta?.revision,
        name: routeDraftName.trim() || '路线',
        points: routeDraftPoints.map((pt, idx) => ({
          id: pt.id,
          label: pt.label || String(idx + 1),
          x: pt.x,
          y: pt.y,
          z: pt.z,
          dwell: pt.dwellS,
          passThrough: pt.passThrough,
        })),
        loopMode: routeLoopMode,
        loopCount: resolvedLoopCount,
        defaultSpeedMps: SPEED_MPS_BY_PRESET[navController.speedPreset] ?? 0.8,
        failurePolicy: routeFailurePolicy,
        mapContentEpoch: selectedEntry?.contentEpoch ?? null,
      });
    }
  }, [clearRouteDraft, editingRouteMeta, isReconnecting, navController, robotPose, routeDraftName, routeDraftPoints, routeFailurePolicy, routeLoopCount, routeLoopMode, selectedEntry?.contentEpoch]);

  const handleSaveInspectionDraft = useCallback(async (andStart: boolean) => {
    if (!navController || routeDraftPoints.length < 2 || isReconnecting) return;
    const nextIdx = navController.inspectionRoutes.length + 1;
    const name = routeDraftName.trim() || `路线 ${nextIdx}`;
    const epoch = selectedEntry?.contentEpoch ?? null;
    const resolvedLoopCount = routeLoopMode === 'loop' || routeLoopMode === 'ping_pong' ? routeLoopCount : 1;
    const defaultSpeedMps = SPEED_MPS_BY_PRESET[navController.speedPreset] ?? 0.8;
    const draftPayload = routeDraftPoints.map((pt, idx) => ({
      id: pt.id,
      label: pt.label || String(idx + 1),
      x: pt.x,
      y: pt.y,
      z: pt.z,
      dwell: pt.dwellS,
      passThrough: pt.passThrough,
    }));
    if (andStart) {
      const ack = await navController.saveAndStartInspectionRoute({
        id: editingRouteMeta?.id,
        revision: editingRouteMeta?.revision,
        name,
        points: draftPayload,
        loopMode: routeLoopMode,
        loopCount: resolvedLoopCount,
        defaultSpeedMps,
        failurePolicy: routeFailurePolicy,
        mapContentEpoch: epoch,
      });
      if (ack.ok && mountedRef.current) {
        clearRouteDraft();
      }
    } else {
      const ack = await navController.saveInspectionRoute({
        id: editingRouteMeta?.id,
        revision: editingRouteMeta?.revision,
        name,
        points: draftPayload,
        loopMode: routeLoopMode,
        loopCount: resolvedLoopCount,
        defaultSpeedMps,
        failurePolicy: routeFailurePolicy,
        mapContentEpoch: epoch,
      });
      if (ack.ok && mountedRef.current) {
        clearRouteDraft();
        if (ack.route) setSelectedRouteId(ack.route.id);
      }
    }
  }, [clearRouteDraft, editingRouteMeta, isReconnecting, navController, routeDraftName, routeDraftPoints, routeFailurePolicy, routeLoopCount, routeLoopMode, selectedEntry?.contentEpoch]);

  const handleSaveCurrentPoi = useCallback(() => {
    if (!navController || !robotPose) return;
    const count = navController.pois.length + 1;
    const label = poiNameDraft.trim() || `点位 ${count}`;
    setPoiNameDraft('');
    void navController.saveCurrentAsPoi(label);
  }, [navController, poiNameDraft, robotPose]);

  const handleSavePickedPoi = useCallback((target?: { x: number; y: number; z?: number | null } | null) => {
    const pt = target ?? poiPickedTarget;
    if (!navController || !pt) return;
    const count = navController.pois.length + 1;
    const label = poiNameDraft.trim() || `点位 ${count}`;
    setPoiNameDraft('');
    setPoiPickedTarget(null);
    void navController.savePointAsPoi(label, pt);
  }, [navController, poiNameDraft, poiPickedTarget]);

  const handleSaveNoGoDraft = useCallback(async () => {
    const minVertices = noGoShapeMode === 'polygon' ? 3 : 2;
    if (!navController || noGoDraftCorners.length < minVertices || isReconnecting) return;
    const count = navController.noGoZones.length + 1;
    const label = noGoNameDraft.trim() || `禁行区 ${count}`;
    const resolvedCorners = noGoDraftCorners.map(pt => ({ ...pt, z: resolveNavPickZ(pt.z) }));
    const ack = await navController.saveNoGoZone(
      noGoShapeMode === 'polygon'
        ? {
          label,
          points: resolvedCorners,
          expectedContentEpoch: selectedEntry?.contentEpoch ?? null,
        }
        : {
          label,
          cornerA: resolvedCorners[0],
          cornerB: resolvedCorners[1],
          expectedContentEpoch: selectedEntry?.contentEpoch ?? null,
        },
    );
    if (ack.ok && mountedRef.current) {
      moduleNoGoDraftCache.delete(draftScopeKey);
      setNoGoDraftMode(false);
      setNoGoDraftCorners([]);
      setNoGoNameDraft('');
    }
  }, [draftScopeKey, isReconnecting, navController, noGoDraftCorners, noGoNameDraft, noGoShapeMode, resolveNavPickZ, selectedEntry?.contentEpoch]);

  const handleDeleteSavedMap = useCallback(async (mapName: string) => {
    if (!navController?.deleteMap || mapMutating || isReconnecting) return;
    setMapMutating(true);
    try {
      const ack = await navController.deleteMap(mapName);
      if (ack.ok && mountedRef.current) {
        setRenamingMapName(prev => (prev === mapName ? null : prev));
        void Promise.resolve(refreshMaps());
      }
    } finally {
      if (mountedRef.current) setMapMutating(false);
    }
  }, [isReconnecting, mapMutating, navController, refreshMaps]);

  const handleConfirmRenameMap = useCallback(async (oldName: string) => {
    const nextName = renameMapDraft.trim();
    if (!navController?.renameMap || !nextName || nextName === oldName || mapMutating || isReconnecting) {
      setRenamingMapName(null);
      return;
    }
    setMapMutating(true);
    try {
      const ack = await navController.renameMap(oldName, nextName);
      if (ack.ok && mountedRef.current) {
        const finalName = ack.name ?? nextName;
        setRenamingMapName(null);
        setRenameMapDraft('');
        if (selectedName === oldName) setSelectedName(finalName);
        void Promise.resolve(refreshMaps());
      }
    } finally {
      if (mountedRef.current) setMapMutating(false);
    }
  }, [isReconnecting, mapMutating, navController, refreshMaps, renameMapDraft, selectedName]);

  const handleTriggerBlackbox = useCallback(async () => {
    if (!navController?.saveBlackbox || blackboxFeedback === 'saving' || isReconnecting) return;
    setBlackboxFeedback('saving');
    const ack = await navController.saveBlackbox('map_operator_mark');
    if (!mountedRef.current) return;
    if (ack.ok) {
      setBlackboxFeedback('saved');
      if (blackboxTimerRef.current !== null && typeof clearTimeout === 'function') {
        clearTimeout(blackboxTimerRef.current);
      }
      if (typeof setTimeout === 'function') {
        blackboxTimerRef.current = setTimeout(() => {
          blackboxTimerRef.current = null;
          if (mountedRef.current) setBlackboxFeedback('idle');
        }, 2_500);
      }
    } else {
      setBlackboxFeedback('idle');
    }
  }, [blackboxFeedback, isReconnecting, navController]);

  const handleToggleVisualFollow = useCallback(async () => {
    if (!navController || isReconnecting) return;
    if (navController.followActive) {
      await navController.stopFollow?.('operator_toggle_off');
    } else {
      await navController.startFollow?.({ target: 'person' });
    }
  }, [isReconnecting, navController]);

  const handleAdjustZSlice = useCallback((bound: 'min' | 'max', delta: number) => {
    const b = renderedCloud?.bounds;
    const baseRange = computeZSliceRange(zSlicePreset, zSliceCustomMin, zSliceCustomMax, b);
    const curLo = baseRange ? baseRange[0] : (b?.minZ ?? 0);
    const curHi = baseRange ? baseRange[1] : (b?.maxZ ?? 3);
    const nextLo = bound === 'min' ? Number((curLo + delta).toFixed(2)) : curLo;
    const nextHi = bound === 'max' ? Number((curHi + delta).toFixed(2)) : curHi;
    if (nextHi - nextLo < 0.4) return;
    setZSlicePreset('custom');
    setZSliceCustomMin(nextLo);
    setZSliceCustomMax(nextHi);
  }, [renderedCloud?.bounds, zSliceCustomMax, zSliceCustomMin, zSlicePreset]);

  const handleSubmitManualReloc = useCallback(async () => {
    if (!navController || !manualRelocPose || isReconnecting) return;
    const ack = await navController.submitManualInitialPose({ ...manualRelocPose, z: navGroundZ });
    if (ack.ok && mountedRef.current) {
      setManualRelocPose(null);
    }
  }, [isReconnecting, manualRelocPose, navController, navGroundZ]);
  const confirmDisabled = !navAvailable || !selectedEntry || !selectedEntry.canActivate || busy || activating || alreadyActiveInNav || isReconnecting;
  const confirmLabel = !navAvailable
    ? '启用此图'
    : !selectedEntry
      ? '选择地图'
      : !selectedEntry.canActivate
        ? '地图未就绪'
        : alreadyActiveInNav
          ? '当前地图'
          : isReconnecting
            ? '重连中…'
            : activating || busy
              ? '启用中…'
              : '启用此图';

  const padTop = fullScreen ? Math.max(10, (safeInsets?.top ?? 0) + 5) : 10;
  const padBottom = fullScreen ? Math.max(10, (safeInsets?.bottom ?? 0) + 4) : 10;
  const padLeft = fullScreen ? Math.max(12, safeInsets?.left ?? 12) : 12;
  const padRight = fullScreen ? Math.max(12, safeInsets?.right ?? 12) : 12;
  const drawerWidth = Math.max(226, Math.min(256, Math.round(maxWidth * 0.325)));
  const openLeftInset = drawerOpen ? drawerWidth : 0;
  const locDiag = navController?.localizationDiag ?? null;
  const showVisualFollowBtn = Boolean(
    navController?.followSupported
    || (navController?.followStatus?.supported && (navController.followStatus.available || navController.followStatus.detectorReady || navController.followStatus.active)),
  );
  const showBlackboxBtn = Boolean(navController?.saveBlackbox && navController.blackboxSupported !== false);
  const activeAvoidanceAlert = navController?.avoidanceCue
    && (navController.avoidanceCue.tone === 'warn' || navController.avoidanceCue.tone === 'error')
    ? navController.avoidanceCue
    : null;
  const previewUnreachable = Boolean(navController?.previewResult && !navController.previewResult.reachable);

  const renderAvoidanceAlert = () => {
    if (!activeAvoidanceAlert) return null;
    const isError = activeAvoidanceAlert.tone === 'error';
    return (
      <View
        style={[styles.avoidAlertChip, isError ? styles.avoidAlertError : styles.avoidAlertWarn]}
        testID="lingtu-map-avoidance-cue"
      >
        <View style={[styles.avoidAlertDot, { backgroundColor: isError ? '#F87171' : AMBER }]} />
        <Text numberOfLines={1} style={[styles.avoidAlertText, isError ? styles.avoidAlertTextError : styles.avoidAlertTextWarn]}>
          {activeAvoidanceAlert.label}
        </Text>
      </View>
    );
  };

  const safetyBatteryText = typeof safetySummary?.batteryPercent === 'number' && Number.isFinite(safetySummary.batteryPercent)
    ? `${Math.round(safetySummary.batteryPercent)}%`
    : typeof safetySummary?.voltageV === 'number' && Number.isFinite(safetySummary.voltageV) && safetySummary.voltageV > 0
      ? `${safetySummary.voltageV.toFixed(1)}V`
      : null;
  const safetyBatteryTone: 'ok' | 'warn' | 'error' = (
    (typeof safetySummary?.batteryPercent === 'number' && safetySummary.batteryPercent <= 10)
    || (safetySummary?.batteryPercent == null && typeof safetySummary?.voltageV === 'number' && safetySummary.voltageV > 0 && safetySummary.voltageV < 43.0)
  )
    ? 'error'
    : (
      (typeof safetySummary?.batteryPercent === 'number' && safetySummary.batteryPercent <= 20)
      || (safetySummary?.batteryPercent == null && typeof safetySummary?.voltageV === 'number' && safetySummary.voltageV > 0 && safetySummary.voltageV < 44.5)
    )
      ? 'warn'
      : 'ok';
  const safetyTempVal = typeof safetySummary?.maxMotorTempC === 'number' && Number.isFinite(safetySummary.maxMotorTempC)
    ? Math.round(safetySummary.maxMotorTempC)
    : null;
  const safetyTempTone: 'ok' | 'warn' | 'error' = safetyTempVal != null && safetyTempVal >= 75
    ? 'error'
    : safetyTempVal != null && safetyTempVal >= 65
      ? 'warn'
      : 'ok';
  const safetyFaultCount = Math.max(0, safetySummary?.faultCount ?? 0);
  const showSafetyStrip = Boolean(
    safetyBatteryText
    || safetyTempVal != null
    || safetySummary?.postureLabel
    || safetyFaultCount > 0
    || safetySummary?.hasFatalFault
    || safetySummary?.dampingActive
    || locDiag
    || isReconnecting,
  );

  return (
    <View
      style={[
        styles.root,
        isDaylight && styles.rootDaylight,
        fullScreen
          ? styles.rootFullScreen
          : { maxWidth, maxHeight, width: maxWidth, height: maxHeight, borderRadius: 20 },
      ]}
      testID="lingtu-map-picker-modal"
    >
      {/* Full-Bleed Open Pure-Black / Daylight 3D Canvas (persistent WebView across map switches -> 0ms cold boot) */}
      <View style={StyleSheet.absoluteFill} testID="lingtu-map-preview-stage">
        {renderedCloud ? (
          <>
            <ExtendedPointCloudMapView
              activeWaypointIndex={overlayActiveWaypointIndex}
              backgroundColor={isDaylight ? DAYLIGHT_BG : PAGE_BG}
              cameraPreset={cameraPreset}
              clearPickedToken={clearPickedToken}
              directedExploreTarget={exploreInteractive ? (navController?.directedExploreTarget ?? null) : null}
              draftNoGoCorners={navTab === 'nogo' && noGoDraftMode ? noGoDraftCorners : []}
              focusTarget={focusTarget}
              followRobot={followRobot}
              glassWalls={navController?.glassWalls}
              goalMarker={overlayGoalMarker}
              interactionMode={mapInteractionMode}
              liveScanPoints={navController?.liveScanPoints}
              noGoZones={overlayNoGoZones}
              onPickPoint={handleMapPointPicked}
              onRelocalizePoseChange={setManualRelocPose}
              onRenderFailed={handleRender3dFailed}
              onUserPan={handleUserPan}
              paletteMode={isDaylight ? 'daylight' : 'dark'}
              plannedPath={overlayPlannedPath}
              pointCloud={renderedCloud}
              pois={overlayPois}
              relocalizePose={navTab === 'relocalize' ? manualRelocPose : null}
              resetToken={resetToken}
              robotPose={(heroCloud || effectiveExploreCanvasCloud) ? robotPose : null}
              routeWaypoints={overlayWaypoints}
              viewportInsetLeft={openLeftInset}
              zSliceRange={activeZSliceRange}
              zoomLevel={zoomLevel}
            />
            {!heroCloud && !effectiveExploreCanvasCloud && heroStatus === 'loading' ? (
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
                  ? (exploreInteractive ? '空场地探索就绪' : '请先在建图模式保存地图')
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

      {/* Top Safety Telemetry Micro-Strip & Reconnecting Indicator (always visible in 3D map) */}
      {showSafetyStrip ? (
        <View
          pointerEvents="box-none"
          style={[
            styles.safetyStripCapsule,
            isDaylight && styles.capsuleDaylight,
            {
              top: drawerOpen ? padTop : padTop + 36,
              left: drawerOpen ? openLeftInset + 12 : padLeft,
            },
          ]}
          testID="lingtu-map-safety-strip"
        >
          {safetyBatteryText ? (
            <View style={styles.safetyItem} testID="lingtu-map-safety-battery">
              <View
                style={[
                  styles.safetyDot,
                  safetyBatteryTone === 'error'
                    ? styles.safetyDotError
                    : safetyBatteryTone === 'warn'
                      ? styles.safetyDotWarn
                      : styles.safetyDotOk,
                ]}
              />
              <Text
                style={[
                  styles.safetyText,
                  safetyBatteryTone === 'error'
                    ? styles.safetyTextError
                    : safetyBatteryTone === 'warn'
                      ? styles.safetyTextWarn
                      : null,
                ]}
              >
                {safetyBatteryText}
              </Text>
            </View>
          ) : null}
          {safetyTempVal != null ? (
            <View style={styles.safetyItem} testID="lingtu-map-safety-temp">
              <Text
                style={[
                  styles.safetyText,
                  safetyTempTone === 'error'
                    ? styles.safetyTextError
                    : safetyTempTone === 'warn'
                      ? styles.safetyTextWarn
                      : null,
                ]}
              >
                {`${safetyTempVal}°C`}
              </Text>
            </View>
          ) : null}
          {safetySummary?.postureLabel ? (
            <Text style={styles.safetyPostureText} testID="lingtu-map-safety-posture">
              {safetySummary.postureLabel}
            </Text>
          ) : null}
          {(safetyFaultCount > 0 || safetySummary?.hasFatalFault) ? (
            <Pressable
              accessibilityLabel={`设备故障 ${safetyFaultCount || 1} 项`}
              accessibilityRole="button"
              disabled={!safetySummary?.onOpenFaults}
              onPress={safetySummary?.onOpenFaults}
              style={({ pressed }) => [styles.safetyFaultPill, pressed && styles.pressed]}
              testID="lingtu-map-safety-fault"
            >
              <View style={[styles.safetyDot, styles.safetyDotError]} />
              <Text style={styles.safetyFaultText}>
                {safetyFaultCount > 0 ? `故障 ${safetyFaultCount}` : '故障'}
              </Text>
            </Pressable>
          ) : null}
          {safetySummary?.dampingActive && safetySummary.onExitDamping ? (
            <Pressable
              accessibilityLabel="解除软停"
              accessibilityRole="button"
              onPress={safetySummary.onExitDamping}
              style={({ pressed }) => [styles.safetyDampBtn, pressed && styles.pressed]}
              testID="lingtu-map-exit-damping"
            >
              <Text style={styles.safetyDampText}>解除软停</Text>
            </Pressable>
          ) : null}
          {locDiag ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => { if (navInteractive) setNavTab('relocalize'); }}
              style={styles.safetyItem}
              testID="lingtu-map-loc-quality-chip"
            >
              <View
                style={[
                  styles.safetyDot,
                  locDiag.tone === 'error'
                    ? styles.safetyDotError
                    : locDiag.tone === 'warn'
                      ? styles.safetyDotWarn
                      : styles.safetyDotOk,
                ]}
              />
              <Text
                style={[
                  styles.safetyText,
                  isDaylight && styles.textDaylightPrimary,
                  locDiag.tone === 'error'
                    ? styles.safetyTextError
                    : locDiag.tone === 'warn'
                      ? styles.safetyTextWarn
                      : null,
                ]}
              >
                {locDiag.label}
              </Text>
            </Pressable>
          ) : null}
          {isReconnecting ? (
            <View style={styles.reconnectingPill} testID="lingtu-map-reconnecting-badge">
              <View style={[styles.safetyDot, styles.safetyDotWarn]} />
              <Text style={styles.reconnectingText}>重连中</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* High-Contrast In-Map E-Stop Latch & Two-Step Release Bar */}
      {showMapEstopBanner ? (
        <View
          style={[
            styles.mapEstopBanner,
            {
              top: (drawerOpen ? padTop : padTop + 36) + (showSafetyStrip ? 32 : 0),
              left: drawerOpen ? openLeftInset + 12 : padLeft,
            },
          ]}
          testID="lingtu-map-estop-banner"
        >
          <View style={[styles.safetyDot, styles.safetyDotError]} />
          <Text style={styles.mapEstopTitle}>
            {confirmingMapEstopReset ? '确认解除急停' : mapEstopActive ? '已急停' : '停止未确认'}
          </Text>
          {confirmingMapEstopReset ? (
            <>
              <Pressable
                accessibilityLabel="取消解除急停"
                accessibilityRole="button"
                disabled={busy}
                onPress={() => setConfirmingMapEstopReset(false)}
                style={({ pressed }) => [styles.mapEstopGhostBtn, busy && styles.confirmBtnMuted, pressed && styles.pressed]}
                testID="lingtu-map-estop-reset-cancel"
              >
                <Text style={styles.mapEstopBtnText}>取消</Text>
              </Pressable>
              <Pressable
                accessibilityLabel="确认解除急停"
                accessibilityRole="button"
                disabled={mapEstopResetDisabled}
                onPress={() => {
                  setConfirmingMapEstopReset(false);
                  void controller.resetEstop();
                }}
                style={({ pressed }) => [styles.mapEstopConfirmBtn, mapEstopResetDisabled && styles.confirmBtnMuted, pressed && styles.pressed]}
                testID="lingtu-map-estop-reset-confirm"
              >
                <Text style={styles.mapEstopBtnText}>确认解除</Text>
              </Pressable>
            </>
          ) : (
            <>
              {!mapEstopActive && controller.estopUnconfirmed ? (
                <Pressable
                  accessibilityLabel="重试急停"
                  accessibilityRole="button"
                  onPress={() => { void controller.onEstop(); }}
                  style={({ pressed }) => [styles.mapEstopConfirmBtn, pressed && styles.pressed]}
                  testID="lingtu-map-estop-retry"
                >
                  <Text style={styles.mapEstopBtnText}>重试</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityLabel="解除急停"
                accessibilityRole="button"
                disabled={mapEstopResetDisabled}
                onPress={() => setConfirmingMapEstopReset(true)}
                style={({ pressed }) => [styles.mapEstopGhostBtn, mapEstopResetDisabled && styles.confirmBtnMuted, pressed && styles.pressed]}
                testID="lingtu-map-estop-reset"
              >
                <Text style={styles.mapEstopBtnText}>解除急停</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}

      {/* Top-Right Unified Borderless LingTu Tool Capsule (clears live top-right E-STOP) */}
      {hasActive3dCanvas ? (
        <>
          <View
            style={[
              styles.topToolCapsule,
              isDaylight && styles.capsuleDaylight,
              { top: padTop, right: fullScreen ? padRight + 78 : padRight },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              onPress={() => setCameraPreset('iso')}
              style={[styles.capsuleSegBtn, cameraPreset === 'iso' && (isDaylight ? styles.capsuleSegBtnActiveDaylight : styles.capsuleSegBtnActive)]}
              testID="lingtu-map-preset-iso"
            >
              <Text style={[styles.capsuleSegText, isDaylight && styles.textDaylightMuted, cameraPreset === 'iso' && (isDaylight ? styles.textDaylightActive : styles.capsuleSegTextActive)]}>
                斜视
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => setCameraPreset('top')}
              style={[styles.capsuleSegBtn, cameraPreset === 'top' && (isDaylight ? styles.capsuleSegBtnActiveDaylight : styles.capsuleSegBtnActive)]}
              testID="lingtu-map-preset-top"
            >
              <Text style={[styles.capsuleSegText, isDaylight && styles.textDaylightMuted, cameraPreset === 'top' && (isDaylight ? styles.textDaylightActive : styles.capsuleSegTextActive)]}>
                俯视
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: zSlicePanelOpen || zSlicePreset !== 'all' }}
              onPress={() => setZSlicePanelOpen(v => !v)}
              style={[styles.capsuleSegBtn, (zSlicePanelOpen || zSlicePreset !== 'all') && styles.followBtnActive]}
              testID="lingtu-map-zslice-toggle"
            >
              <Text style={[styles.capsuleSegText, isDaylight && styles.textDaylightMuted, (zSlicePanelOpen || zSlicePreset !== 'all') && styles.followBtnTextActive]}>
                切层
              </Text>
            </Pressable>

            {robotPose ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: followRobot }}
                onPress={() => setFollowRobot(v => !v)}
                style={[styles.capsuleSegBtn, followRobot && styles.followBtnActive]}
                testID="lingtu-map-follow-robot"
              >
                <Text style={[styles.capsuleSegText, isDaylight && styles.textDaylightMuted, followRobot && styles.followBtnTextActive]}>
                  居中
                </Text>
              </Pressable>
            ) : null}

            {showVisualFollowBtn ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: Boolean(navController?.followActive) }}
                disabled={navController?.busy || isReconnecting}
                onPress={() => { void handleToggleVisualFollow(); }}
                style={[styles.capsuleSegBtn, navController?.followActive && styles.followBtnActive]}
                testID="lingtu-map-visual-follow-btn"
              >
                <Text style={[styles.capsuleSegText, isDaylight && styles.textDaylightMuted, navController?.followActive && styles.followBtnTextActive]}>
                  {navController?.followActive ? '停跟随' : '跟随'}
                </Text>
              </Pressable>
            ) : null}

            {showBlackboxBtn ? (
              <Pressable
                accessibilityRole="button"
                disabled={blackboxFeedback === 'saving' || isReconnecting}
                onPress={() => { void handleTriggerBlackbox(); }}
                style={[styles.capsuleSegBtn, blackboxFeedback === 'saved' && styles.followBtnActive]}
                testID="lingtu-map-blackbox-btn"
              >
                <Text style={[styles.capsuleSegText, isDaylight && styles.textDaylightMuted, blackboxFeedback === 'saved' && styles.followBtnTextActive]}>
                  {blackboxFeedback === 'saving' ? '留档中' : blackboxFeedback === 'saved' ? '已存黑匣子' : '黑匣子'}
                </Text>
              </Pressable>
            ) : null}

            {onToggleVisualTheme ? (
              <Pressable
                accessibilityRole="button"
                onPress={onToggleVisualTheme}
                style={[styles.capsuleSegBtn, isDaylight && styles.capsuleSegBtnActiveDaylight]}
                testID="lingtu-map-theme-toggle"
              >
                <Text style={[styles.capsuleSegText, isDaylight && styles.textDaylightActive]}>
                  {isDaylight ? '夜间' : '强光'}
                </Text>
              </Pressable>
            ) : null}

            <View style={[styles.capsuleHairline, isDaylight && styles.hairlineDaylight]} />

            <Pressable
              accessibilityLabel="缩小"
              accessibilityRole="button"
              hitSlop={4}
              onPress={handleZoomOut}
              style={({ pressed }) => [styles.capsuleIconBtn, pressed && styles.pressed]}
              testID="lingtu-map-zoom-out"
            >
              {Ionicons ? (
                <Ionicons color={isDaylight ? DAYLIGHT_INK : '#D4D4D4'} name="remove" size={13} />
              ) : (
                <Text style={[styles.iconFallback, isDaylight && styles.textDaylightPrimary]}>−</Text>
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
                <Ionicons color={isDaylight ? DAYLIGHT_INK : '#D4D4D4'} name="add" size={13} />
              ) : (
                <Text style={[styles.iconFallback, isDaylight && styles.textDaylightPrimary]}>+</Text>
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
                <Ionicons color={isDaylight ? DAYLIGHT_INK : '#D4D4D4'} name="locate-outline" size={13} />
              ) : (
                <Text style={[styles.iconFallback, isDaylight && styles.textDaylightPrimary]}>⌖</Text>
              )}
            </Pressable>
          </View>

          {zSlicePanelOpen ? (
            <View
              style={[
                styles.zSlicePanel,
                isDaylight && styles.capsuleDaylight,
                { top: padTop + (navInteractive ? 70 : 36), right: fullScreen ? padRight + 78 : padRight },
              ]}
              testID="lingtu-map-zslice-panel"
            >
              {Z_SLICE_PRESETS.map(item => {
                const active = zSlicePreset === item.key;
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      setZSlicePreset(item.key);
                      if (item.key === 'all') {
                        setZSliceCustomMin(null);
                        setZSliceCustomMax(null);
                      }
                    }}
                    style={[styles.capsuleSegBtn, active && styles.followBtnActive]}
                    testID={`lingtu-map-zslice-preset-${item.key}`}
                  >
                    <Text style={[styles.capsuleSegText, isDaylight && styles.textDaylightMuted, active && styles.followBtnTextActive]}>
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
              <View style={[styles.capsuleHairline, isDaylight && styles.hairlineDaylight]} />
              <Pressable
                accessibilityLabel="下限降"
                accessibilityRole="button"
                onPress={() => handleAdjustZSlice('min', -0.5)}
                style={styles.zStepBtn}
                testID="lingtu-map-zslice-min-down"
              >
                <Text style={[styles.zStepText, isDaylight && styles.textDaylightPrimary]}>下-</Text>
              </Pressable>
              <Pressable
                accessibilityLabel="下限升"
                accessibilityRole="button"
                onPress={() => handleAdjustZSlice('min', 0.5)}
                style={styles.zStepBtn}
                testID="lingtu-map-zslice-min-up"
              >
                <Text style={[styles.zStepText, isDaylight && styles.textDaylightPrimary]}>下+</Text>
              </Pressable>
              <Text style={[styles.zRangeLabel, isDaylight && styles.textDaylightPrimary]} testID="lingtu-map-zslice-range-label">
                {activeZSliceRange ? `${activeZSliceRange[0].toFixed(1)}~${activeZSliceRange[1].toFixed(1)}m` : '全高'}
              </Text>
              <Pressable
                accessibilityLabel="上限降"
                accessibilityRole="button"
                onPress={() => handleAdjustZSlice('max', -0.5)}
                style={styles.zStepBtn}
                testID="lingtu-map-zslice-max-down"
              >
                <Text style={[styles.zStepText, isDaylight && styles.textDaylightPrimary]}>上-</Text>
              </Pressable>
              <Pressable
                accessibilityLabel="上限升"
                accessibilityRole="button"
                onPress={() => handleAdjustZSlice('max', 0.5)}
                style={styles.zStepBtn}
                testID="lingtu-map-zslice-max-up"
              >
                <Text style={[styles.zStepText, isDaylight && styles.textDaylightPrimary]}>上+</Text>
              </Pressable>
            </View>
          ) : null}
        </>
      ) : null}

      {/* Navigation Workspace Mode Switcher (指点导航 | 多点路线 | 重定位 | 常用点位) when active map is in nav mode */}
      {navInteractive ? (
        <View
          style={[
            styles.navTabCapsule,
            isDaylight && styles.capsuleDaylight,
            { top: padTop + 36, right: fullScreen ? padRight + 78 : padRight },
          ]}
          testID="lingtu-nav-tab-capsule"
        >
          {(
            [
              { key: 'navigate', label: '指点' },
              { key: 'routes', label: '多点路线' },
              { key: 'pois', label: '点位' },
              { key: 'nogo', label: '禁区' },
              { key: 'relocalize', label: '重定位' },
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
      {hasActive3dCanvas ? (
        <View
          pointerEvents="none"
          style={[styles.canvasBottomLeft, { left: openLeftInset + 14, bottom: padBottom + 2 }]}
        >
          {pickedPoint ? (
            <View style={styles.pickedInline} testID="lingtu-map-picked-coord">
              <View style={styles.pickedDot} />
              <Text numberOfLines={1} style={styles.pickedText}>
                {formatPickedLabel(pickedPoint, pickedDistanceFromRobotM)}
              </Text>
            </View>
          ) : (
            <Text style={styles.gestureWhisper}>
              {exploreInteractive
                ? (navController?.exploring ? '轻点地图引导探索方向 · 双指缩放' : '点击下方开始自主探索')
                : navInteractive
                  ? navTab === 'navigate'
                    ? '轻点地图选目标 · 双指缩放平移'
                    : navTab === 'routes'
                      ? (waypointMissionActive
                        ? (appendModeEnabled ? '轻点地图追加航点' : '点 + 追点 可追加航点')
                        : routeDraftMode
                          ? '依次轻点地图添加航点 · 双指缩放'
                          : '选择或新建连续多点路线')
                      : navTab === 'relocalize'
                        ? '点按并拖拽方向校准朝向'
                        : navTab === 'nogo'
                          ? (noGoDraftMode ? '依次轻点对角两点框选禁区' : '管理或新增地图禁行区')
                          : '点图可收藏新点位 · 轻点列表前往或加入路线'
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
                    <Text
                      numberOfLines={1}
                      style={[styles.navBarTitle, previewUnreachable && styles.navBarTitleError]}
                      testID={previewUnreachable ? 'lingtu-nav-preview-unreachable' : undefined}
                    >
                      {navController.previewLoading
                        ? '正在规划路径…'
                        : previewUnreachable
                          ? (navController.previewResult?.reason ?? '目标不可达')
                          : `目标 (${navController.previewTarget.x.toFixed(1)}, ${navController.previewTarget.y.toFixed(1)})`}
                    </Text>
                    <Text numberOfLines={1} style={[styles.navBarSub, previewUnreachable && styles.navBarSubError]}>
                      {previewUnreachable
                        ? '请重选可达位置'
                        : navController.previewResult?.distanceM != null
                          ? `预计路程 ${navController.previewResult.distanceM.toFixed(1)} m`
                          : pickedDistanceFromRobotM != null
                            ? `直线约 ${pickedDistanceFromRobotM.toFixed(1)} m`
                            : '点击出发自动前往'}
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
                            testID={`lingtu-nav-preview-speed-${sp.key}`}
                          >
                            <Text style={[styles.speedPillText, active && styles.speedPillTextActive]}>
                              {sp.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      disabled={navController.busy || isReconnecting}
                      onPress={() => handleSavePickedPoi(navController.previewTarget)}
                      style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                      testID="lingtu-nav-preview-save-poi"
                    >
                      <Text style={styles.navSecondaryText}>收藏</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        navController.clearPreview();
                        setPickedPoint(null);
                      }}
                      style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                      testID="lingtu-nav-clear-preview"
                    >
                      <Text style={styles.navSecondaryText}>取消</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ disabled: navController.busy || isReconnecting || previewUnreachable }}
                      disabled={navController.busy || isReconnecting || previewUnreachable}
                      onPress={() => {
                        if (navController.busy || isReconnecting || previewUnreachable) return;
                        void navController.confirmGoToPreview().then(ack => {
                          if (ack.ok && mountedRef.current && robotPose) setFollowRobot(true);
                        });
                      }}
                      style={({ pressed }) => [
                        styles.navPrimaryBtn,
                        (navController.busy || isReconnecting || previewUnreachable) && styles.confirmBtnMuted,
                        pressed && styles.pressed,
                      ]}
                      testID="lingtu-nav-go"
                    >
                      <Text style={[styles.navPrimaryText, (navController.busy || isReconnecting || previewUnreachable) && styles.confirmTextMuted]}>
                        {navController.busy ? '下发中…' : previewUnreachable ? '不可达' : '出发前往'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <>
                  {renderAvoidanceAlert()}
                  <View style={styles.navBarInner}>
                    <View style={styles.navBarMetaCol}>
                      <Text numberOfLines={1} style={styles.navBarTitle}>
                        {navController.navStatus?.taskState === 'PAUSED'
                          ? '导航已暂停'
                          : navController.navStatus?.taskState === 'PLANNING'
                            ? '路径规划中'
                            : navController.navStatus?.taskState === 'RECOVERING'
                              ? '绕障恢复中'
                              : '自主导航中'}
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
                        onPress={() => triggerTwoStepConfirm('nav-cancel', () => {
                          void navController.cancelTask('operator_cancel');
                        })}
                        style={({ pressed }) => [
                          styles.navDangerBtn,
                          styles.dangerSpacedBtn,
                          armedConfirmKey === 'nav-cancel' && styles.navDangerBtnArmed,
                          pressed && styles.pressed,
                        ]}
                        testID="lingtu-nav-cancel"
                      >
                        <Text style={[styles.navDangerText, armedConfirmKey === 'nav-cancel' && styles.navDangerTextArmed]}>
                          {armedConfirmKey === 'nav-cancel' ? '确认取消' : '取消'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                </>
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
                    disabled={navController.relocalizing || isReconnecting}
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
                    disabled={!manualRelocPose || navController.relocalizing || isReconnecting}
                    onPress={() => { void handleSubmitManualReloc(); }}
                    style={({ pressed }) => [
                      styles.navPrimaryBtn,
                      (!manualRelocPose || navController.relocalizing || isReconnecting) && styles.confirmBtnMuted,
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

          {navTab === 'routes' && waypointMissionActive && navController.waypointMission ? (
            <>
              {navController.waypointMission.waypoints.length > 0 ? (
                <View
                  style={[
                    styles.poiFloatingCard,
                    {
                      top: padTop + 74,
                      right: fullScreen ? padRight + 10 : padRight,
                      maxHeight: Math.max(130, maxHeight - padTop - padBottom - 165),
                      width: 224,
                    },
                  ]}
                  testID="lingtu-nav-wp-live-card"
                >
                  <View style={styles.poiCardHeader}>
                    <Text style={styles.poiCardTitle}>
                      {`航点 ${navController.waypointMission.completedWaypoints}/${navController.waypointMission.waypointCount}`}
                    </Text>
                    <Text style={styles.routeMetaChipText}>点击聚焦</Text>
                  </View>
                  <View style={styles.routeProgressTrack}>
                    <View
                      style={[
                        styles.routeProgressFill,
                        {
                          width: `${navController.waypointMission.waypointCount > 0
                            ? Math.min(100, Math.round((navController.waypointMission.completedWaypoints / navController.waypointMission.waypointCount) * 100))
                            : 0}%`,
                        },
                      ]}
                    />
                  </View>
                  <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.wpScrollList}>
                    {navController.waypointMission.waypoints.map((pt, idx) => {
                      const isCur = navController.waypointMission?.currentIndex === idx;
                      const isDone = !navController.waypointMission?.reverseLeg && idx < (navController.waypointMission?.currentIndex ?? 0);
                      return (
                        <View
                          key={`${pt.id ?? 'wp'}-${idx}`}
                          style={[styles.wpRow, isCur && styles.wpRowCurrent]}
                          testID={`lingtu-nav-wp-row-${idx}`}
                        >
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => focusMapPoint(pt.x, pt.y, pt.z)}
                            style={({ pressed }) => [styles.wpFocusMain, pressed && styles.pressed]}
                            testID={`lingtu-nav-wp-focus-${idx}`}
                          >
                            <View style={[styles.wpIndexBadge, isCur && styles.wpIndexBadgeActive, isDone && styles.wpIndexBadgeDone]}>
                              <Text style={styles.wpIndexText}>{idx + 1}</Text>
                            </View>
                            <View style={styles.wpRowInfo}>
                              <Text numberOfLines={1} style={styles.wpCoordText}>
                                {`(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`}
                              </Text>
                              <Text numberOfLines={1} style={styles.wpSubText}>
                                {isCur ? '当前目标' : (pt.dwell ?? 0) > 0 ? `停靠 ${(pt.dwell ?? 0).toFixed(0)}s` : pt.passThrough === false ? '停靠' : '途经'}
                              </Text>
                            </View>
                          </Pressable>
                          <Pressable
                            accessibilityLabel={`跳至第 ${idx + 1} 点`}
                            accessibilityRole="button"
                            disabled={navController.busy || isCur || isReconnecting}
                            onPress={() => {
                              focusMapPoint(pt.x, pt.y, pt.z);
                              void navController.jumpToWaypoint(idx);
                            }}
                            style={({ pressed }) => [
                              styles.wpJumpBtn,
                              (navController.busy || isCur || isReconnecting) && styles.confirmBtnMuted,
                              pressed && styles.pressed,
                            ]}
                            testID={`lingtu-nav-wp-jump-${idx}`}
                          >
                            <Text style={[styles.wpJumpText, (isCur || isReconnecting) && styles.confirmTextMuted]}>
                              跳至
                            </Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </ScrollView>
                </View>
              ) : null}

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
                {renderAvoidanceAlert()}
                <View style={styles.navBarInner}>
                  <View style={styles.navBarMetaCol}>
                    <Text numberOfLines={1} style={styles.navBarTitle}>
                      {formatWaypointStateTitle(navController.waypointMission.state)}
                    </Text>
                    <Text numberOfLines={1} style={styles.navBarSub}>
                      {[
                        navController.waypointMission.waypointCount > 0
                          ? `第 ${navController.waypointMission.currentIndex + 1}/${navController.waypointMission.waypointCount} 点`
                          : null,
                        navController.waypointMission.currentLoop > 0
                          ? `第 ${navController.waypointMission.currentLoop + 1} 轮`
                          : null,
                        navController.waypointMission.returningHome ? '返航中' : null,
                        navController.waypointMission.remainingDistanceM > 0.1
                          ? `剩 ${navController.waypointMission.remainingDistanceM.toFixed(1)} m`
                          : null,
                        navController.waypointMission.dwellRemainingS > 0.1
                          ? `停留 ${navController.waypointMission.dwellRemainingS.toFixed(0)}s`
                          : null,
                        navController.waypointMission.skippedWaypoints > 0
                          ? `跳过 ${navController.waypointMission.skippedWaypoints}`
                          : null,
                      ].filter(Boolean).join(' · ') || '连续执行中'}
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
                            testID={`lingtu-nav-wp-speed-${sp.key}`}
                          >
                            <Text style={[styles.speedPillText, active && styles.speedPillTextActive]}>
                              {sp.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: appendModeEnabled }}
                      disabled={navController.busy || isReconnecting}
                      onPress={() => setAppendModeEnabled(v => !v)}
                      style={({ pressed }) => [
                        styles.navSecondaryBtn,
                        appendModeEnabled && styles.appendModeBtnActive,
                        pressed && styles.pressed,
                      ]}
                      testID="lingtu-nav-route-append-toggle"
                    >
                      <Text style={[styles.navSecondaryText, appendModeEnabled && styles.appendModeTextActive]}>
                        {appendModeEnabled ? '追点中' : '+ 追点'}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={navController.busy || isReconnecting}
                      onPress={() => { void navController.skipWaypoint(); }}
                      style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                      testID="lingtu-nav-route-skip"
                    >
                      <Text style={styles.navSecondaryText}>跳过点</Text>
                    </Pressable>
                    {navController.waypointMission.paused ? (
                      <Pressable
                        accessibilityRole="button"
                        disabled={navController.busy || isReconnecting}
                        onPress={() => { void navController.resumeWaypointMission(); }}
                        style={({ pressed }) => [styles.navPrimaryBtn, pressed && styles.pressed]}
                        testID="lingtu-nav-route-resume"
                      >
                        <Text style={styles.navPrimaryText}>继续</Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        accessibilityRole="button"
                        disabled={navController.busy || isReconnecting}
                        onPress={() => { void navController.pauseWaypointMission(); }}
                        style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                        testID="lingtu-nav-route-pause"
                      >
                        <Text style={styles.navSecondaryText}>暂停</Text>
                      </Pressable>
                    )}
                    <Pressable
                      accessibilityRole="button"
                      disabled={navController.busy}
                      onPress={() => triggerTwoStepConfirm('wp-cancel', () => {
                        void navController.cancelWaypointMission('operator_cancel');
                      })}
                      style={({ pressed }) => [
                        styles.navDangerBtn,
                        styles.dangerSpacedBtn,
                        armedConfirmKey === 'wp-cancel' && styles.navDangerBtnArmed,
                        pressed && styles.pressed,
                      ]}
                      testID="lingtu-nav-route-cancel"
                    >
                      <Text style={[styles.navDangerText, armedConfirmKey === 'wp-cancel' && styles.navDangerTextArmed]}>
                        {armedConfirmKey === 'wp-cancel' ? '确认取消' : '取消'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            </>
          ) : navTab === 'routes' && navController.inspectionActive ? (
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
              {renderAvoidanceAlert()}
              <View style={styles.navBarInner}>
                <View style={styles.navBarMetaCol}>
                  <Text numberOfLines={1} style={styles.navBarTitle}>
                    {navController.inspectionStatus?.paused ? '多点路线已暂停' : '多点巡航中'}
                  </Text>
                  <Text numberOfLines={1} style={styles.navBarSub}>
                    {navController.inspectionStatus && navController.inspectionStatus.pointCount > 0
                      ? `第 ${navController.inspectionStatus.pointIndex + 1}/${navController.inspectionStatus.pointCount} 点 · 第 ${navController.inspectionStatus.loopIndex + 1} 圈`
                      : '自主导航执行中'}
                  </Text>
                </View>
                <View style={styles.navBarBtns}>
                  {navController.inspectionStatus?.paused ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={navController.busy || isReconnecting}
                      onPress={() => { void navController.resumeInspection(); }}
                      style={({ pressed }) => [styles.navPrimaryBtn, pressed && styles.pressed]}
                      testID="lingtu-nav-route-resume"
                    >
                      <Text style={styles.navPrimaryText}>继续</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      disabled={navController.busy || isReconnecting}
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
                    onPress={() => triggerTwoStepConfirm('insp-cancel', () => {
                      void navController.cancelInspection('operator_cancel');
                    })}
                    style={({ pressed }) => [
                      styles.navDangerBtn,
                      styles.dangerSpacedBtn,
                      armedConfirmKey === 'insp-cancel' && styles.navDangerBtnArmed,
                      pressed && styles.pressed,
                    ]}
                    testID="lingtu-nav-route-cancel"
                  >
                    <Text style={[styles.navDangerText, armedConfirmKey === 'insp-cancel' && styles.navDangerTextArmed]}>
                      {armedConfirmKey === 'insp-cancel' ? '确认取消' : '取消'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          ) : navTab === 'routes' && routeDraftMode ? (
            <>
              <View
                style={[
                  styles.poiFloatingCard,
                  {
                    top: padTop + 74,
                    right: fullScreen ? padRight + 10 : padRight,
                    maxHeight: Math.max(140, maxHeight - padTop - padBottom - 165),
                    width: 254,
                  },
                ]}
                testID="lingtu-nav-route-draft-card"
              >
                <View style={styles.poiCardHeader}>
                  <View style={styles.routeDraftHeaderLeft}>
                    <Text style={styles.poiCardTitle}>{`航点 (${routeDraftPoints.length})`}</Text>
                    {navController.multiPlanLoading ? (
                      <Text style={styles.routeMetaChipText}>预演中</Text>
                    ) : navController.multiPlanPreview && !navController.multiPlanPreview.feasible ? (
                      <Text style={styles.routeWarnChipText}>部分不可达</Text>
                    ) : (navController.multiPlanPreview?.totalDistanceM ?? computeDraftDistanceM(routeDraftPoints)) > 0 ? (
                      <Text style={styles.routeMetaChipText}>
                        {`${(navController.multiPlanPreview?.feasible && navController.multiPlanPreview.totalDistanceM > 0
                          ? navController.multiPlanPreview.totalDistanceM
                          : computeDraftDistanceM(routeDraftPoints)).toFixed(1)} m`}
                      </Text>
                    ) : null}
                  </View>
                  <View style={styles.routeDraftHeaderBtns}>
                    {routeDraftPoints.length > 0 ? (
                      <Pressable
                        accessibilityRole="button"
                        disabled={navController.busy}
                        onPress={() => triggerTwoStepConfirm('route-clear', () => {
                          setRouteDraftPoints([]);
                          navController.clearMultiPlanPreview();
                        })}
                        style={({ pressed }) => [
                          styles.routeOptBtn,
                          armedConfirmKey === 'route-clear' && styles.poiDelBtnArmed,
                          pressed && styles.pressed,
                        ]}
                        testID="lingtu-nav-route-clear"
                      >
                        <Text style={[styles.routeOptBtnText, armedConfirmKey === 'route-clear' && styles.poiDelTextArmed]}>
                          {armedConfirmKey === 'route-clear' ? '确认?' : '清空'}
                        </Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      disabled={routeDraftPoints.length < 3 || navController.busy}
                      onPress={handleOptimizeDraftOrder}
                      style={({ pressed }) => [
                        styles.routeOptBtn,
                        routeDraftPoints.length < 3 && styles.confirmBtnMuted,
                        pressed && styles.pressed,
                      ]}
                      testID="lingtu-nav-route-optimize"
                    >
                      <Text style={styles.routeOptBtnText}>最短排序</Text>
                    </Pressable>
                  </View>
                </View>

                <TextInput
                  accessibilityLabel="路线名称"
                  editable={!navController.busy}
                  maxLength={40}
                  onChangeText={setRouteDraftName}
                  placeholder={editingRouteMeta ? '编辑路线名称' : '路线名称（可选）'}
                  placeholderTextColor={CAPTION}
                  style={styles.inlineNameInput}
                  testID="lingtu-nav-route-name-input"
                  value={routeDraftName}
                />

                {/* Loop mode + Failure policy compact selectors */}
                <View style={styles.policyGroup}>
                  <View style={styles.policyRow}>
                    {ROUTE_LOOP_MODES.map(item => {
                      const active = routeLoopMode === item.key;
                      return (
                        <Pressable
                          key={item.key}
                          accessibilityRole="button"
                          onPress={() => setRouteLoopMode(item.key)}
                          style={[styles.policyPill, active && styles.policyPillActive]}
                          testID={`lingtu-nav-route-mode-${item.key}`}
                        >
                          <Text style={[styles.policyPillText, active && styles.policyPillTextActive]}>
                            {item.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {(routeLoopMode === 'loop' || routeLoopMode === 'ping_pong') ? (
                    <View style={styles.policyRow}>
                      {ROUTE_LOOP_OPTIONS.map(cnt => {
                        const active = routeLoopCount === cnt;
                        return (
                          <Pressable
                            key={cnt}
                            accessibilityRole="button"
                            onPress={() => setRouteLoopCount(cnt)}
                            style={[styles.policyPill, active && styles.policyPillActive]}
                            testID={`lingtu-nav-route-loop-${cnt}`}
                          >
                            <Text style={[styles.policyPillText, active && styles.policyPillTextActive]}>
                              {cnt === 0 ? '无限' : `${cnt}次`}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                  <View style={styles.policyRow}>
                    {ROUTE_FAILURE_POLICIES.map(item => {
                      const active = routeFailurePolicy === item.key;
                      return (
                        <Pressable
                          key={item.key}
                          accessibilityRole="button"
                          onPress={() => setRouteFailurePolicy(item.key)}
                          style={[styles.policyPill, active && styles.policyPillActive]}
                          testID={`lingtu-nav-route-policy-${item.key}`}
                        >
                          <Text style={[styles.policyPillText, active && styles.policyPillTextActive]}>
                            {item.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {routeDraftPoints.length === 0 ? (
                  <Text style={styles.poiEmptyText}>轻点地图依次添加航点</Text>
                ) : (
                  <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.wpScrollList}>
                    {routeDraftPoints.map((pt, idx) => {
                      const isLast = idx === routeDraftPoints.length - 1;
                      const isBlocked = blockedLegIndices.has(idx);
                      return (
                        <View key={pt.id} style={[styles.wpRow, isBlocked && styles.wpRowBlocked]} testID={`lingtu-nav-draft-pt-${idx}`}>
                          <View style={[styles.wpIndexBadge, isBlocked && styles.wpIndexBadgeBlocked]}>
                            <Text style={styles.wpIndexText}>{idx + 1}</Text>
                          </View>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => focusMapPoint(pt.x, pt.y, pt.z)}
                            style={styles.wpRowInfo}
                          >
                            <Text numberOfLines={1} style={styles.wpCoordText}>
                              {!isDefaultNumericLabel(pt.label)
                                ? pt.label
                                : `(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`}
                            </Text>
                            {isBlocked ? (
                              <Text numberOfLines={1} style={styles.wpBlockedText}>不可达</Text>
                            ) : !isDefaultNumericLabel(pt.label) ? (
                              <Text numberOfLines={1} style={styles.wpSubText}>
                                {`(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`}
                              </Text>
                            ) : null}
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => handleToggleDraftPassThrough(idx)}
                            style={[styles.wpModeChip, !pt.passThrough && styles.wpModeChipStop]}
                            testID={`lingtu-nav-draft-mode-${idx}`}
                          >
                            <Text style={[styles.wpModeChipText, !pt.passThrough && styles.wpModeChipTextStop]}>
                              {pt.passThrough ? '途经' : `停${pt.dwellS > 0 ? `${Math.round(pt.dwellS)}s` : ''}`}
                            </Text>
                          </Pressable>
                          <Pressable
                            accessibilityLabel={`上移第 ${idx + 1} 点`}
                            accessibilityRole="button"
                            disabled={idx === 0}
                            onPress={() => handleMoveDraftPoint(idx, -1)}
                            style={[styles.wpMiniBtn, idx === 0 && styles.wpMiniBtnDisabled]}
                          >
                            <Text style={styles.wpMiniBtnText}>↑</Text>
                          </Pressable>
                          <Pressable
                            accessibilityLabel={`下移第 ${idx + 1} 点`}
                            accessibilityRole="button"
                            disabled={isLast}
                            onPress={() => handleMoveDraftPoint(idx, 1)}
                            style={[styles.wpMiniBtn, isLast && styles.wpMiniBtnDisabled]}
                          >
                            <Text style={styles.wpMiniBtnText}>↓</Text>
                          </Pressable>
                          <Pressable
                            accessibilityLabel={`删除第 ${idx + 1} 点`}
                            accessibilityRole="button"
                            onPress={() => handleRemoveDraftPoint(idx)}
                            style={styles.wpMiniBtn}
                          >
                            <Text style={styles.wpMiniBtnText}>✕</Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </ScrollView>
                )}
              </View>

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
                      {`多点导航 · ${routeDraftPoints.length} 点`}
                    </Text>
                    <Text numberOfLines={1} style={styles.navBarSub}>
                      {routeDraftPoints.length === 0
                        ? '点图选点，1 点即可连续出发'
                        : navController.multiPlanPreview && !navController.multiPlanPreview.feasible
                          ? (navController.multiPlanPreview.reason ?? '部分航点不可达')
                          : '连续途经 · 可保存复测'}
                    </Text>
                  </View>
                  <View style={styles.navBarBtns}>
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
                        clearRouteDraft();
                        navController.clearMultiPlanPreview();
                      }}
                      style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                      testID="lingtu-nav-route-exit-draft"
                    >
                      <Text style={styles.navSecondaryText}>退出</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={routeDraftPoints.length < 2 || navController.busy || isReconnecting}
                      onPress={() => { void handleSaveInspectionDraft(false); }}
                      style={({ pressed }) => [
                        styles.navSecondaryBtn,
                        (routeDraftPoints.length < 2 || isReconnecting) && styles.confirmBtnMuted,
                        pressed && styles.pressed,
                      ]}
                      testID="lingtu-nav-route-save-only"
                    >
                      <Text style={styles.navSecondaryText}>保存</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={routeDraftPoints.length < 1 || navController.busy || isReconnecting}
                      onPress={() => { void handleStartDraftContinuous(); }}
                      style={({ pressed }) => [
                        styles.navPrimaryBtn,
                        (routeDraftPoints.length < 1 || navController.busy || isReconnecting) && styles.confirmBtnMuted,
                        pressed && styles.pressed,
                      ]}
                      testID="lingtu-nav-route-save-go"
                    >
                      <Text style={styles.navPrimaryText}>
                        {navController.busy ? '下发中…' : '开始导航'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            </>
          ) : navTab === 'routes' ? (
            <View
              style={[
                styles.poiFloatingCard,
                {
                  top: padTop + 74,
                  right: fullScreen ? padRight + 10 : padRight,
                  maxHeight: Math.max(150, maxHeight - padTop - padBottom - 110),
                  width: 262,
                },
              ]}
              testID="lingtu-nav-routes-card"
            >
              <View style={styles.poiCardHeader}>
                <View style={styles.routeDraftHeaderLeft}>
                  <Text style={styles.poiCardTitle}>多点路线</Text>
                  {((navController.inspectionSchedules?.length ?? 0) > 0 || (navController.inspectionReports?.length ?? 0) > 0) ? (
                    <Text style={styles.routeMetaChipText} testID="lingtu-nav-inspection-summary">
                      {`排班${navController.inspectionSchedules?.length ?? 0} · 报告${navController.inspectionReports?.length ?? 0}`}
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  accessibilityRole="button"
                  disabled={navController.busy}
                  onPress={() => {
                    setDrawerOpen(false);
                    setRouteDraftPoints([]);
                    setRouteDraftName('');
                    setEditingRouteMeta(null);
                    setRouteLoopMode('once');
                    setRouteLoopCount(1);
                    setRouteFailurePolicy('stop');
                    setRouteDraftMode(true);
                  }}
                  style={({ pressed }) => [styles.poiSaveBtn, pressed && styles.pressed]}
                  testID="lingtu-nav-route-new"
                >
                  <Text style={styles.poiSaveBtnText}>+ 新建路线</Text>
                </Pressable>
              </View>
              {navController.inspectionRoutes.length === 0 ? (
                <Text style={styles.poiEmptyText}>暂无已存路线，点上方新建</Text>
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
                            {`${route.points.length} 点 · ${formatRouteLoopBrief(route)}`}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={navController.busy}
                          onPress={() => handleLoadSavedRouteIntoDraft(route)}
                          style={({ pressed }) => [styles.routeEditBtn, pressed && styles.pressed]}
                          testID={`lingtu-nav-route-edit-${route.id}`}
                        >
                          <Text style={styles.routeEditText}>编辑</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={navController.busy || isReconnecting}
                          onPress={() => {
                            setSelectedRouteId(route.id);
                            setDrawerOpen(false);
                            void navController.startInspectionRoute(route);
                          }}
                          style={({ pressed }) => [styles.routeStartBtn, pressed && styles.pressed]}
                          testID={`lingtu-nav-route-go-${route.id}`}
                        >
                          <Text style={styles.routeStartText}>出发</Text>
                        </Pressable>
                        <Pressable
                          accessibilityLabel={armedConfirmKey === `route-del:${route.id}` ? `确认删除 ${route.name}` : `删除 ${route.name}`}
                          accessibilityRole="button"
                          disabled={navController.busy}
                          hitSlop={4}
                          onPress={() => triggerTwoStepConfirm(`route-del:${route.id}`, () => {
                            void navController.removeInspectionRoute(route.id);
                          })}
                          style={({ pressed }) => [
                            styles.poiDelBtn,
                            styles.rowDelSpaced,
                            armedConfirmKey === `route-del:${route.id}` && styles.poiDelBtnArmed,
                            pressed && styles.pressed,
                          ]}
                          testID={`lingtu-nav-route-del-${route.id}`}
                        >
                          <Text style={[styles.poiDelText, armedConfirmKey === `route-del:${route.id}` && styles.poiDelTextArmed]}>
                            {armedConfirmKey === `route-del:${route.id}` ? '确认?' : '✕'}
                          </Text>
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
                  maxHeight: Math.max(150, maxHeight - padTop - padBottom - 110),
                  width: 264,
                },
              ]}
              testID="lingtu-nav-poi-card"
            >
              <View style={styles.poiCardHeader}>
                <Text style={styles.poiCardTitle}>常用点位</Text>
                <View style={styles.routeDraftHeaderBtns}>
                  {poiPickedTarget ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={navController.busy}
                      onPress={() => handleSavePickedPoi(poiPickedTarget)}
                      style={({ pressed }) => [styles.poiSaveBtn, pressed && styles.pressed]}
                      testID="lingtu-nav-poi-save-picked"
                    >
                      <Text style={styles.poiSaveBtnText}>+ 存选点</Text>
                    </Pressable>
                  ) : null}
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
                    <Text style={styles.poiSaveBtnText}>+ 存当前</Text>
                  </Pressable>
                </View>
              </View>
              <TextInput
                accessibilityLabel="点位名称"
                editable={!navController.busy}
                maxLength={32}
                onChangeText={setPoiNameDraft}
                placeholder={poiPickedTarget ? `选点 (${poiPickedTarget.x.toFixed(1)}, ${poiPickedTarget.y.toFixed(1)}) 名称` : '点位名称（可选）'}
                placeholderTextColor={CAPTION}
                style={styles.inlineNameInput}
                testID="lingtu-nav-poi-name-input"
                value={poiNameDraft}
              />
              {navController.pois.length === 0 ? (
                <Text style={styles.poiEmptyText}>点图选点或定位后点击上方收藏</Text>
              ) : (
                <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.poiList}>
                  {navController.pois.map(poi => (
                    <View key={poi.id} style={styles.poiRow} testID={`lingtu-nav-poi-row-${poi.id}`}>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => focusMapPoint(poi.x, poi.y, poi.z)}
                        style={({ pressed }) => [styles.poiMainBtn, pressed && styles.pressed]}
                        testID={`lingtu-nav-poi-focus-${poi.id}`}
                      >
                        <Text numberOfLines={1} style={styles.poiName}>{poi.name}</Text>
                        <Text numberOfLines={1} style={styles.poiCoords}>{`(${poi.x.toFixed(1)}, ${poi.y.toFixed(1)})`}</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        disabled={navController.busy}
                        onPress={() => handleAddPoiToRouteDraft(poi)}
                        style={({ pressed }) => [styles.routeEditBtn, pressed && styles.pressed]}
                        testID={`lingtu-nav-poi-add-route-${poi.id}`}
                      >
                        <Text style={styles.routeEditText}>+路线</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        disabled={navController.busy || isReconnecting}
                        onPress={() => {
                          void navController.goToPoi(poi).then(ack => {
                            if (ack.ok && mountedRef.current && robotPose) setFollowRobot(true);
                          });
                          setNavTab('navigate');
                          setDrawerOpen(false);
                        }}
                        style={({ pressed }) => [styles.routeStartBtn, pressed && styles.pressed]}
                        testID={`lingtu-nav-poi-go-${poi.id}`}
                      >
                        <Text style={styles.routeStartText}>前往</Text>
                      </Pressable>
                      <Pressable
                        accessibilityLabel={armedConfirmKey === `poi-del:${poi.id}` ? `确认删除 ${poi.name}` : `删除 ${poi.name}`}
                        accessibilityRole="button"
                        hitSlop={4}
                        onPress={() => triggerTwoStepConfirm(`poi-del:${poi.id}`, () => {
                          void navController.removePoi(poi);
                        })}
                        style={({ pressed }) => [
                          styles.poiDelBtn,
                          styles.rowDelSpaced,
                          armedConfirmKey === `poi-del:${poi.id}` && styles.poiDelBtnArmed,
                          pressed && styles.pressed,
                        ]}
                        testID={`lingtu-nav-poi-del-${poi.id}`}
                      >
                        <Text style={[styles.poiDelText, armedConfirmKey === `poi-del:${poi.id}` && styles.poiDelTextArmed]}>
                          {armedConfirmKey === `poi-del:${poi.id}` ? '确认?' : '✕'}
                        </Text>
                      </Pressable>
                    </View>
                  ))}
                </ScrollView>
              )}
            </View>
          ) : null}

          {navTab === 'nogo' && noGoDraftMode ? (
            <View
              style={[
                styles.navBottomBar,
                {
                  left: openLeftInset + 12,
                  right: padRight + 92,
                  bottom: padBottom + 24,
                },
              ]}
              testID="lingtu-nav-nogo-draft-bar"
            >
              <View style={styles.navBarInner}>
                <View style={styles.navBarMetaCol}>
                  <View style={styles.nogoTitleRow}>
                    <Text numberOfLines={1} style={styles.navBarTitle}>
                      {noGoShapeMode === 'polygon'
                        ? (noGoDraftCorners.length < 3
                          ? `多边形禁区 · 已点 ${noGoDraftCorners.length} 顶点`
                          : `多边形禁区 · ${noGoDraftCorners.length} 顶点`)
                        : noGoDraftCorners.length === 0
                          ? '框选禁区 · 点第 1 角'
                          : noGoDraftCorners.length === 1
                            ? '框选禁区 · 点对角第 2 角'
                            : '已框选禁区区域'}
                    </Text>
                    <View style={styles.speedPillRow}>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          setNoGoShapeMode('rect');
                          setNoGoDraftCorners(prev => prev.slice(0, 2));
                        }}
                        style={[styles.speedPillBtn, noGoShapeMode === 'rect' && styles.speedPillBtnActive]}
                        testID="lingtu-nav-nogo-shape-rect"
                      >
                        <Text style={[styles.speedPillText, noGoShapeMode === 'rect' && styles.speedPillTextActive]}>矩形</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setNoGoShapeMode('polygon')}
                        style={[styles.speedPillBtn, noGoShapeMode === 'polygon' && styles.speedPillBtnActive]}
                        testID="lingtu-nav-nogo-shape-polygon"
                      >
                        <Text style={[styles.speedPillText, noGoShapeMode === 'polygon' && styles.speedPillTextActive]}>多边形</Text>
                      </Pressable>
                    </View>
                  </View>
                  <TextInput
                    accessibilityLabel="禁区名称"
                    editable={!navController.busy}
                    maxLength={32}
                    onChangeText={setNoGoNameDraft}
                    placeholder="禁区名称（可选）"
                    placeholderTextColor={CAPTION}
                    style={[styles.inlineNameInput, { marginTop: 4, marginBottom: 0 }]}
                    testID="lingtu-nav-nogo-name-input"
                    value={noGoNameDraft}
                  />
                </View>
                <View style={styles.navBarBtns}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={noGoDraftCorners.length === 0 || navController.busy}
                    onPress={() => setNoGoDraftCorners([])}
                    style={({ pressed }) => [
                      styles.navSecondaryBtn,
                      noGoDraftCorners.length === 0 && styles.confirmBtnMuted,
                      pressed && styles.pressed,
                    ]}
                    testID="lingtu-nav-nogo-reset"
                  >
                    <Text style={styles.navSecondaryText}>重选</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      moduleNoGoDraftCache.delete(draftScopeKey);
                      setNoGoDraftMode(false);
                      setNoGoDraftCorners([]);
                      setNoGoNameDraft('');
                    }}
                    style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                    testID="lingtu-nav-nogo-exit"
                  >
                    <Text style={styles.navSecondaryText}>退出</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={noGoDraftCorners.length < (noGoShapeMode === 'polygon' ? 3 : 2) || navController.busy || isReconnecting}
                    onPress={() => { void handleSaveNoGoDraft(); }}
                    style={({ pressed }) => [
                      styles.navPrimaryBtn,
                      (noGoDraftCorners.length < (noGoShapeMode === 'polygon' ? 3 : 2) || navController.busy || isReconnecting) && styles.confirmBtnMuted,
                      pressed && styles.pressed,
                    ]}
                    testID="lingtu-nav-nogo-save"
                  >
                    <Text style={styles.navPrimaryText}>保存禁区</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          ) : navTab === 'nogo' ? (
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
              testID="lingtu-nav-nogo-card"
            >
              <View style={styles.poiCardHeader}>
                <Text style={styles.poiCardTitle}>{`禁行区 (${navController.noGoZones.length})`}</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={navController.busy}
                  onPress={() => {
                    setDrawerOpen(false);
                    setNoGoDraftCorners([]);
                    setNoGoNameDraft('');
                    setNoGoDraftMode(true);
                  }}
                  style={({ pressed }) => [styles.poiSaveBtn, pressed && styles.pressed]}
                  testID="lingtu-nav-nogo-new"
                >
                  <Text style={styles.poiSaveBtnText}>+ 框选禁区</Text>
                </Pressable>
              </View>
              {navController.noGoZones.length === 0 ? (
                <Text style={styles.poiEmptyText}>暂无禁行区，点上方框选添加</Text>
              ) : (
                <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} style={styles.poiList}>
                  {navController.noGoZones.map(zone => {
                    const cx = zone.points.reduce((acc, p) => acc + p.x, 0) / Math.max(1, zone.points.length);
                    const cy = zone.points.reduce((acc, p) => acc + p.y, 0) / Math.max(1, zone.points.length);
                    return (
                      <View key={zone.id} style={styles.poiRow} testID={`lingtu-nav-nogo-row-${zone.id}`}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => focusMapPoint(cx, cy, 0)}
                          style={styles.poiMainBtn}
                        >
                          <Text numberOfLines={1} style={styles.poiName}>{zone.name}</Text>
                          <Text numberOfLines={1} style={styles.nogoCoordsText}>
                            {`中心 (${cx.toFixed(1)}, ${cy.toFixed(1)})`}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityLabel={armedConfirmKey === `nogo-del:${zone.id}` ? `确认删除禁区 ${zone.name}` : `删除禁区 ${zone.name}`}
                          accessibilityRole="button"
                          disabled={navController.busy}
                          hitSlop={4}
                          onPress={() => triggerTwoStepConfirm(`nogo-del:${zone.id}`, () => {
                            void navController.removeNoGoZone(zone.id, selectedEntry?.contentEpoch ?? null);
                          })}
                          style={({ pressed }) => [
                            styles.poiDelBtn,
                            styles.rowDelSpaced,
                            armedConfirmKey === `nogo-del:${zone.id}` && styles.poiDelBtnArmed,
                            pressed && styles.pressed,
                          ]}
                          testID={`lingtu-nav-nogo-del-${zone.id}`}
                        >
                          <Text style={[styles.poiDelText, armedConfirmKey === `nogo-del:${zone.id}` && styles.poiDelTextArmed]}>
                            {armedConfirmKey === `nogo-del:${zone.id}` ? '确认?' : '✕'}
                          </Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </ScrollView>
              )}
            </View>
          ) : null}
        </>
      ) : null}

      {/* Explore Mode Floating Action Bar (decoupled from heroCloud so no-map exploration works immediately) */}
      {exploreInteractive && navController ? (
        <View
          style={[
            styles.navBottomBar,
            {
              left: openLeftInset + 12,
              right: padRight + 92,
              bottom: padBottom + 24,
            },
          ]}
          testID="lingtu-explore-bottom-bar"
        >
          {navController.exploring ? renderAvoidanceAlert() : null}
          <View style={styles.navBarInner}>
            <View style={styles.navBarMetaCol}>
              <Text numberOfLines={1} style={styles.navBarTitle}>
                {navController.exploring ? '自主探索中' : '探索待机'}
              </Text>
              <Text numberOfLines={1} style={styles.navBarSub}>
                {navController.exploring
                  ? (navController.directedExploreTarget
                    ? `已定向 (${navController.directedExploreTarget.x.toFixed(1)}, ${navController.directedExploreTarget.y.toFixed(1)})`
                    : navController.explorationStatus?.frontierCount != null
                      ? `前沿 ${navController.explorationStatus.frontierCount} · 点图可引导`
                      : '点图可引导探索方向')
                  : '一键自主探索建图'}
              </Text>
            </View>
            <View style={styles.navBarBtns}>
              {navController.exploring && navController.directedExploreTarget ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={navController.busy || isReconnecting}
                  onPress={() => { void navController.clearDirectedExploration(); }}
                  style={({ pressed }) => [styles.navSecondaryBtn, pressed && styles.pressed]}
                  testID="lingtu-explore-clear-directed"
                >
                  <Text style={styles.navSecondaryText}>自由探索</Text>
                </Pressable>
              ) : null}
              {navController.exploring ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={navController.busy}
                  onPress={() => triggerTwoStepConfirm('explore-stop', () => {
                    void navController.stopExploration('operator_stop_exploration');
                  })}
                  style={({ pressed }) => [
                    styles.navDangerBtn,
                    styles.dangerSpacedBtn,
                    armedConfirmKey === 'explore-stop' && styles.navDangerBtnArmed,
                    pressed && styles.pressed,
                  ]}
                  testID="lingtu-explore-stop"
                >
                  <Text style={[styles.navDangerText, armedConfirmKey === 'explore-stop' && styles.navDangerTextArmed]}>
                    {armedConfirmKey === 'explore-stop' ? '确认停止' : '停止探索'}
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={navController.busy || isReconnecting}
                  onPress={() => { void navController.startExploration(); }}
                  style={({ pressed }) => [
                    styles.navPrimaryBtn,
                    (navController.busy || isReconnecting) && styles.confirmBtnMuted,
                    pressed && styles.pressed,
                  ]}
                  testID="lingtu-explore-start"
                >
                  <Text style={styles.navPrimaryText}>开始探索</Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>
      ) : null}

      {/* Open 3D Canvas Bottom-Right: LingTu Signature Minimal Grid Scale Bracket */}
      {hasActive3dCanvas ? (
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
            isDaylight && styles.drawerDaylight,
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
                style={({ pressed }) => [styles.iconBtn, isDaylight && styles.iconBtnDaylight, pressed && styles.pressed]}
                testID="lingtu-map-picker-close"
              >
                {Ionicons ? (
                  <Ionicons color={isDaylight ? DAYLIGHT_INK : INK_BODY} name="chevron-back" size={16} />
                ) : (
                  <Text style={[styles.iconFallback, isDaylight && styles.textDaylightPrimary]}>‹</Text>
                )}
              </Pressable>
              <Text style={[styles.drawerTitle, isDaylight && styles.textDaylightPrimary]}>地图库</Text>
              {entries.length > 0 ? (
                <Text style={[styles.drawerCount, isDaylight && styles.textDaylightMuted]}>{`${entries.length}`}</Text>
              ) : null}
            </View>

            <View style={styles.drawerHeaderActions}>
              {onSwapToFpv ? (
                <Pressable
                  accessibilityLabel="返回实景"
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={onSwapToFpv}
                  style={({ pressed }) => [styles.swapFpvBtn, isDaylight && styles.swapFpvBtnDaylight, pressed && styles.pressed]}
                  testID="lingtu-map-swap-fpv"
                >
                  <Text style={[styles.swapFpvText, isDaylight && styles.textDaylightPrimary]}>实景</Text>
                </Pressable>
              ) : null}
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
                  const canManageEntry = Boolean(
                    !entry.isActive
                    && entry.name !== activeMapName
                    && (navController?.deleteMap || navController?.renameMap),
                  );
                  const isRenamingEntry = renamingMapName === entry.name;
                  const delArmed = armedConfirmKey === `map-del:${entry.name}`;

                  return (
                    <View key={entry.name}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        onPress={() => setSelectedName(entry.name)}
                        style={({ pressed }) => [
                          styles.mapRow,
                          isSelected && (isDaylight ? styles.mapRowSelectedDaylight : styles.mapRowSelected),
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
                            style={[
                              styles.rowTitle,
                              isDaylight && styles.textDaylightPrimary,
                              isSelected && (isDaylight ? styles.textDaylightPrimary : styles.rowTitleSelected),
                            ]}
                          >
                            {entry.name}
                          </Text>
                          {metaLine ? (
                            <Text numberOfLines={1} style={[styles.rowMeta, isDaylight && styles.textDaylightMuted]}>
                              {metaLine}
                            </Text>
                          ) : null}
                          {timeLine && timeLine !== '—' ? (
                            <Text numberOfLines={1} style={[styles.rowTime, isDaylight && styles.textDaylightMuted]}>
                              {`更新 ${timeLine}`}
                            </Text>
                          ) : null}
                        </View>

                        {/* Right Semantic Status Icon or Manage Actions */}
                        <View style={styles.rowStatus}>
                          {isActiveNav ? (
                            <Text style={[styles.activeBadgeText, isDaylight && styles.activeBadgeTextDaylight]}>当前</Text>
                          ) : canManageEntry ? (
                            <View style={styles.mapRowManageActions}>
                              {navController?.renameMap ? (
                                <Pressable
                                  accessibilityLabel={`改名 ${entry.name}`}
                                  accessibilityRole="button"
                                  disabled={mapMutating || isReconnecting}
                                  hitSlop={4}
                                  onPress={() => {
                                    setRenamingMapName(entry.name);
                                    setRenameMapDraft(entry.name);
                                  }}
                                  style={({ pressed }) => [styles.mapRowActionBtn, isDaylight && styles.mapRowActionBtnDaylight, pressed && styles.pressed]}
                                  testID={`lingtu-map-rename-${entry.name}`}
                                >
                                  <Text style={[styles.mapRowActionText, isDaylight && styles.textDaylightPrimary]}>改名</Text>
                                </Pressable>
                              ) : null}
                              {navController?.deleteMap ? (
                                <Pressable
                                  accessibilityLabel={delArmed ? `确认删图 ${entry.name}` : `删图 ${entry.name}`}
                                  accessibilityRole="button"
                                  disabled={mapMutating || isReconnecting}
                                  hitSlop={4}
                                  onPress={() => triggerTwoStepConfirm(`map-del:${entry.name}`, () => {
                                    void handleDeleteSavedMap(entry.name);
                                  })}
                                  style={({ pressed }) => [
                                    styles.poiDelBtn,
                                    delArmed && styles.poiDelBtnArmed,
                                    pressed && styles.pressed,
                                  ]}
                                  testID={`lingtu-map-delete-${entry.name}`}
                                >
                                  <Text style={[styles.poiDelText, delArmed && styles.poiDelTextArmed]}>
                                    {delArmed ? '确认?' : '✕'}
                                  </Text>
                                </Pressable>
                              ) : null}
                            </View>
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

                      {isRenamingEntry ? (
                        <View style={styles.mapRenameInlineRow} testID={`lingtu-map-rename-row-${entry.name}`}>
                          <TextInput
                            accessibilityLabel="新地图名"
                            editable={!mapMutating}
                            maxLength={48}
                            onChangeText={setRenameMapDraft}
                            placeholder="新名称"
                            placeholderTextColor={CAPTION}
                            style={[styles.mapRenameInput, isDaylight && styles.mapRenameInputDaylight]}
                            testID={`lingtu-map-rename-input-${entry.name}`}
                            value={renameMapDraft}
                          />
                          <Pressable
                            accessibilityRole="button"
                            disabled={mapMutating || !renameMapDraft.trim()}
                            onPress={() => { void handleConfirmRenameMap(entry.name); }}
                            style={({ pressed }) => [styles.routeStartBtn, pressed && styles.pressed]}
                            testID={`lingtu-map-rename-confirm-${entry.name}`}
                          >
                            <Text style={styles.routeStartText}>确认</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => {
                              setRenamingMapName(null);
                              setRenameMapDraft('');
                            }}
                            style={({ pressed }) => [styles.routeEditBtn, pressed && styles.pressed]}
                            testID={`lingtu-map-rename-cancel-${entry.name}`}
                          >
                            <Text style={styles.routeEditText}>取消</Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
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

            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: confirmDisabled }}
              disabled={confirmDisabled}
              onPress={() => { void handleConfirm(); }}
              style={({ pressed }) => [
                styles.confirmBtn,
                confirmDisabled ? styles.confirmBtnMuted : styles.confirmBtnPrimary,
                pressed && !confirmDisabled && styles.pressed,
              ]}
              testID="lingtu-map-picker-confirm"
            >
              {!confirmDisabled && Ionicons ? (
                <Ionicons color={PAGE_BG} name="navigate" size={13} />
              ) : alreadyActiveInNav ? (
                <View style={styles.activeCtaDot} />
              ) : null}
              <Text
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
          </View>
        </View>
      ) : (
        <>
          {/* Collapsed Full-Screen 3D Mode: Compact Top-Left Back + Reopen Capsule */}
          <View style={[styles.collapsedTopCapsule, isDaylight && styles.capsuleDaylight, { top: padTop, left: padLeft }]}>
            <Pressable
              accessibilityLabel="返回"
              accessibilityRole="button"
              hitSlop={6}
              onPress={onClose}
              style={({ pressed }) => [styles.capsuleIconBtn, pressed && styles.pressed]}
              testID="lingtu-map-picker-close"
            >
              {Ionicons ? (
                <Ionicons color={isDaylight ? DAYLIGHT_INK : INK_BODY} name="chevron-back" size={15} />
              ) : (
                <Text style={[styles.iconFallback, isDaylight && styles.textDaylightPrimary]}>‹</Text>
              )}
            </Pressable>
            {onSwapToFpv ? (
              <>
                <View style={[styles.capsuleHairline, isDaylight && styles.hairlineDaylight]} />
                <Pressable
                  accessibilityLabel="返回实景"
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={onSwapToFpv}
                  style={({ pressed }) => [styles.capsuleSegBtn, pressed && styles.pressed]}
                  testID="lingtu-map-swap-fpv"
                >
                  <Text style={[styles.capsuleSegText, isDaylight && styles.textDaylightPrimary]}>实景</Text>
                </Pressable>
              </>
            ) : null}
            <View style={[styles.capsuleHairline, isDaylight && styles.hairlineDaylight]} />
            <Pressable
              accessibilityLabel="展开地图库"
              accessibilityRole="button"
              onPress={() => setDrawerOpen(true)}
              style={({ pressed }) => [styles.collapsedMapTrigger, pressed && styles.pressed]}
              testID="lingtu-map-drawer-toggle"
            >
              {Ionicons ? (
                <Ionicons color={isDaylight ? DAYLIGHT_GREEN : GREEN_SOFT} name="map-outline" size={13} />
              ) : null}
              <Text numberOfLines={1} style={[styles.collapsedMapName, isDaylight && styles.textDaylightPrimary]}>
                {selectedEntry?.name ?? '地图库'}
              </Text>
            </Pressable>
            {navInteractive && (locDiag?.label || controller.localization?.label) ? (
              <>
                <View style={[styles.capsuleHairline, isDaylight && styles.hairlineDaylight]} />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setNavTab('relocalize')}
                  style={({ pressed }) => [styles.collapsedLocChip, pressed && styles.pressed]}
                  testID="lingtu-map-collapsed-loc"
                >
                  <View
                    style={[
                      styles.collapsedLocDot,
                      (locDiag?.tone ?? controller.localization?.tone) === 'ok'
                        ? { backgroundColor: isDaylight ? DAYLIGHT_GREEN : GREEN_SOFT }
                        : (locDiag?.tone ?? controller.localization?.tone) === 'warn'
                          ? { backgroundColor: AMBER }
                          : { backgroundColor: '#F87171' },
                    ]}
                  />
                  <Text numberOfLines={1} style={[styles.collapsedLocText, isDaylight && styles.textDaylightPrimary]}>
                    {locDiag?.label ?? controller.localization?.label}
                  </Text>
                </Pressable>
              </>
            ) : null}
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
    fontSize: 12,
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
  routeEditBtn: {
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 12,
    backgroundColor: ICON_BG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeEditText: {
    color: INK_BODY,
    fontSize: 10.5,
    fontWeight: '600',
  },
  routeDraftHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  routeMetaChipText: {
    color: MUTED,
    fontSize: 10,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  routeWarnChipText: {
    color: '#F87171',
    fontSize: 10,
    fontWeight: '700',
  },
  routeOptBtn: {
    height: 22,
    paddingHorizontal: 8,
    borderRadius: 11,
    backgroundColor: ICON_BG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeOptBtnText: {
    color: INK_BODY,
    fontSize: 10,
    fontWeight: '600',
  },
  policyGroup: {
    gap: 4,
    marginBottom: 6,
  },
  policyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  policyPill: {
    flex: 1,
    height: 22,
    borderRadius: 8,
    backgroundColor: ICON_BG,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  policyPillActive: {
    backgroundColor: 'rgba(16, 185, 129, 0.24)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: GREEN_SOFT,
  },
  policyPillText: {
    color: MUTED,
    fontSize: 10,
    fontWeight: '600',
  },
  policyPillTextActive: {
    color: GREEN_SOFT,
    fontWeight: '700',
  },
  routeProgressTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    overflow: 'hidden',
    marginBottom: 6,
  },
  routeProgressFill: {
    height: 3,
    borderRadius: 2,
    backgroundColor: GREEN_SOFT,
  },
  wpScrollList: {
    maxHeight: 140,
  },
  wpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: HAIRLINE,
  },
  wpRowCurrent: {
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
    borderRadius: 7,
    paddingHorizontal: 4,
  },
  wpRowBlocked: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderRadius: 7,
    paddingHorizontal: 4,
  },
  wpIndexBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#8B5CF6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wpIndexBadgeActive: {
    backgroundColor: GREEN,
  },
  wpIndexBadgeDone: {
    backgroundColor: 'rgba(16, 185, 129, 0.45)',
  },
  wpIndexBadgeBlocked: {
    backgroundColor: '#EF4444',
  },
  wpIndexText: {
    color: INK,
    fontSize: 9.5,
    fontWeight: '700',
  },
  wpRowInfo: {
    flex: 1,
    minWidth: 0,
  },
  wpCoordText: {
    color: INK_BODY,
    fontSize: 10.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  wpSubText: {
    color: MUTED,
    fontSize: 9.5,
  },
  wpBlockedText: {
    color: '#FCA5A5',
    fontSize: 9.5,
    fontWeight: '700',
  },
  wpModeChip: {
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(139, 92, 246, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wpModeChipStop: {
    backgroundColor: 'rgba(245, 158, 11, 0.22)',
  },
  wpModeChipText: {
    color: '#DDD6FE',
    fontSize: 9.5,
    fontWeight: '700',
  },
  wpModeChipTextStop: {
    color: '#FCD34D',
  },
  wpMiniBtn: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: ICON_BG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wpMiniBtnDisabled: {
    opacity: 0.32,
  },
  wpMiniBtnText: {
    color: INK_SOFT,
    fontSize: 10,
    fontWeight: '700',
  },
  routeDraftHeaderBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  inlineNameInput: {
    height: 28,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HAIRLINE,
    paddingHorizontal: 8,
    color: INK,
    fontSize: 11,
    marginBottom: 6,
  },
  followBtnActive: {
    backgroundColor: 'rgba(16, 185, 129, 0.24)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: GREEN_SOFT,
  },
  followBtnTextActive: {
    color: GREEN_SOFT,
    fontWeight: '700',
  },
  collapsedLocChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 7,
    height: 24,
  },
  collapsedLocDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  collapsedLocText: {
    color: INK_SOFT,
    fontSize: 10.5,
    fontWeight: '600',
  },
  nogoCoordsText: {
    color: '#FCA5A5',
    fontSize: 10,
    marginTop: 1,
  },
  safetyStripCapsule: {
    position: 'absolute',
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 14,
    backgroundColor: FLOAT_BG,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HAIRLINE,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    zIndex: 13,
  },
  safetyItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  safetyDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  safetyDotOk: {
    backgroundColor: GREEN_SOFT,
  },
  safetyDotWarn: {
    backgroundColor: AMBER,
  },
  safetyDotError: {
    backgroundColor: '#EF4444',
  },
  safetyText: {
    color: INK_BODY,
    fontSize: 10.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  safetyTextWarn: {
    color: '#FCD34D',
  },
  safetyTextError: {
    color: '#FCA5A5',
    fontWeight: '700',
  },
  safetyPostureText: {
    color: INK_SOFT,
    fontSize: 10.5,
    fontWeight: '600',
  },
  safetyFaultPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.24)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#EF4444',
  },
  safetyFaultText: {
    color: '#FCA5A5',
    fontSize: 10,
    fontWeight: '700',
  },
  safetyDampBtn: {
    paddingHorizontal: 7,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(245, 158, 11, 0.28)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: AMBER,
    alignItems: 'center',
    justifyContent: 'center',
  },
  safetyDampText: {
    color: '#FEF3C7',
    fontSize: 10,
    fontWeight: '700',
  },
  reconnectingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(245, 158, 11, 0.20)',
  },
  reconnectingText: {
    color: '#FCD34D',
    fontSize: 10,
    fontWeight: '700',
  },
  mapEstopBanner: {
    position: 'absolute',
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
    backgroundColor: 'rgba(127, 29, 29, 0.94)',
    borderWidth: 1,
    borderColor: '#EF4444',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    zIndex: 15,
  },
  mapEstopTitle: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '700',
  },
  mapEstopGhostBtn: {
    height: 24,
    paddingHorizontal: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapEstopConfirmBtn: {
    height: 24,
    paddingHorizontal: 9,
    borderRadius: 12,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapEstopBtnText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '700',
  },
  avoidAlertChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 9,
    marginBottom: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  avoidAlertError: {
    backgroundColor: 'rgba(239, 68, 68, 0.24)',
    borderColor: '#F87171',
  },
  avoidAlertWarn: {
    backgroundColor: 'rgba(245, 158, 11, 0.22)',
    borderColor: AMBER,
  },
  avoidAlertDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  avoidAlertText: {
    fontSize: 11,
    fontWeight: '700',
  },
  avoidAlertTextError: {
    color: '#FCA5A5',
  },
  avoidAlertTextWarn: {
    color: '#FCD34D',
  },
  navBarTitleError: {
    color: '#F87171',
  },
  navBarSubError: {
    color: '#FCA5A5',
  },
  wpFocusMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  wpJumpBtn: {
    height: 22,
    paddingHorizontal: 8,
    borderRadius: 11,
    backgroundColor: 'rgba(16, 185, 129, 0.24)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: GREEN_SOFT,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  wpJumpText: {
    color: GREEN_SOFT,
    fontSize: 10,
    fontWeight: '700',
  },
  appendModeBtnActive: {
    backgroundColor: 'rgba(16, 185, 129, 0.28)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: GREEN_SOFT,
  },
  appendModeTextActive: {
    color: GREEN_SOFT,
    fontWeight: '700',
  },
  dangerSpacedBtn: {
    marginLeft: 6,
  },
  navDangerBtnArmed: {
    backgroundColor: '#DC2626',
  },
  navDangerTextArmed: {
    color: '#FFFFFF',
  },
  rowDelSpaced: {
    marginLeft: 8,
    minWidth: 26,
    paddingHorizontal: 5,
    width: undefined,
  },
  poiDelBtnArmed: {
    backgroundColor: '#DC2626',
    paddingHorizontal: 7,
  },
  poiDelTextArmed: {
    color: '#FFFFFF',
    fontSize: 10,
  },
  rootDaylight: {
    backgroundColor: DAYLIGHT_BG,
  },
  capsuleDaylight: {
    backgroundColor: DAYLIGHT_CARD_BG,
    borderWidth: 2,
    borderColor: DAYLIGHT_BORDER,
  },
  drawerDaylight: {
    backgroundColor: DAYLIGHT_CARD_BG,
    borderRightWidth: 2,
    borderRightColor: DAYLIGHT_BORDER,
  },
  iconBtnDaylight: {
    backgroundColor: '#E2E8F0',
  },
  mapRowSelectedDaylight: {
    backgroundColor: '#E2E8F0',
  },
  capsuleSegBtnActiveDaylight: {
    backgroundColor: DAYLIGHT_BORDER,
  },
  textDaylightPrimary: {
    color: DAYLIGHT_INK,
  },
  textDaylightMuted: {
    color: DAYLIGHT_MUTED,
  },
  textDaylightActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  hairlineDaylight: {
    backgroundColor: 'rgba(15, 23, 42, 0.22)',
  },
  activeBadgeTextDaylight: {
    color: DAYLIGHT_GREEN,
  },
  swapFpvBtn: {
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 12,
    backgroundColor: ICON_BG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swapFpvBtnDaylight: {
    backgroundColor: '#E2E8F0',
    borderWidth: 1,
    borderColor: DAYLIGHT_BORDER,
  },
  swapFpvText: {
    color: INK_BODY,
    fontSize: 10.5,
    fontWeight: '700',
  },
  zSlicePanel: {
    position: 'absolute',
    height: 30,
    paddingHorizontal: 5,
    borderRadius: 15,
    backgroundColor: FLOAT_BG,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    zIndex: 12,
  },
  zStepBtn: {
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 9,
    backgroundColor: ICON_BG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zStepText: {
    color: INK_BODY,
    fontSize: 9.5,
    fontWeight: '700',
  },
  zRangeLabel: {
    color: INK_SOFT,
    fontSize: 9.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 3,
  },
  mapRowManageActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  mapRowActionBtn: {
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: ICON_BG,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapRowActionBtnDaylight: {
    backgroundColor: '#E2E8F0',
  },
  mapRowActionText: {
    color: INK_BODY,
    fontSize: 9.5,
    fontWeight: '600',
  },
  mapRenameInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingBottom: 6,
  },
  mapRenameInput: {
    flex: 1,
    height: 26,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HAIRLINE,
    paddingHorizontal: 7,
    color: INK,
    fontSize: 10.5,
  },
  mapRenameInputDaylight: {
    backgroundColor: '#FFFFFF',
    borderColor: DAYLIGHT_BORDER,
    color: DAYLIGHT_INK,
  },
  nogoTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  pressed: {
    opacity: 0.74,
  },
});
