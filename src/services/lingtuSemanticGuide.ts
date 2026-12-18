import type {
  LingtuControlTransport,
  LingtuHttpMethod,
  LingtuHttpResponse,
  LingtuTransportOptions,
} from './lingtuControl';

export const DEFAULT_SEMANTIC_GUIDE_CLIENT_ID = 'doso-app';
export const MAX_SEMANTIC_GUIDE_RESPONSE_BYTES = 2_097_152;

export const DEFAULT_ESCORT_PACING_CONFIG = {
  resumeDistanceM: 1.6,
  slowDistanceM: 2.0,
  pauseDistanceM: 3.2,
  normalSpeedMps: 0.85,
  slowSpeedMps: 0.45,
  maxDisplayDistanceM: 4.5,
} as const;

export const DEFAULT_SOCIAL_YIELD_CONFIG = {
  corridorNarrowWidthM: 1.35,
  corridorStopWidthM: 0.95,
  corridorClearWidthM: 1.5,
  pedestrianEngageDistanceM: 3.0,
  pedestrianClearDistanceM: 3.4,
  yieldSpeedLimitMps: 0.3,
  rightWallOffsetM: 0.42,
  narrationCooldownMs: 8_000,
} as const;

export type SemanticGuideHttpMethod = LingtuHttpMethod | 'PATCH';

export type SemanticGuideHttpResponse = LingtuHttpResponse;

export type SemanticGuideTransportOptions = Readonly<
  LingtuTransportOptions & {
    clientId?: string;
    headers?: Readonly<Record<string, string>>;
  }
>;

export type SemanticGuideTransport = (
  method: SemanticGuideHttpMethod,
  url: string,
  jsonBody: string | null,
  timeoutMs: number,
  options?: SemanticGuideTransportOptions,
) => Promise<SemanticGuideHttpResponse>;

export type SemanticGuideRequestOptions = Readonly<{
  clientId?: string;
  transport?: SemanticGuideTransport | LingtuControlTransport;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}>;

export type SemanticRoomCategory =
  | 'meeting_room'
  | 'kitchen'
  | 'office'
  | 'reception'
  | 'showroom'
  | 'corridor'
  | 'charging_bay'
  | 'bathroom'
  | 'dining'
  | 'living_room'
  | 'bedroom'
  | 'loading_dock'
  | 'qc_lab'
  | 'electrical_room'
  | 'server_room'
  | 'warehouse_racks'
  | 'design_studio'
  | 'noc'
  | 'mailroom'
  | 'library'
  | 'unknown';

export type SemanticPoint2D = Readonly<{
  x: number;
  y: number;
}>;

export type SemanticPlaceNode = Readonly<{
  placeId: string;
  parentPlaceId: string;
  level: 1 | 2;
  roomLabel: SemanticRoomCategory;
  rawRoomLabel: string;
  name: string;
  floorLabel: string | null;
  x: number;
  y: number;
  z: number;
  radiusM: number;
  polygon: readonly SemanticPoint2D[];
  neighbors: readonly string[];
  labels: readonly string[];
  summaryText: string;
  visits: number;
  updatedTs: number;
  source: string;
  snapshotId: string;
  accentHex: string;
}>;

export type SemanticRoomEdge = Readonly<{
  fromPlaceId: string;
  toPlaceId: string;
}>;

export type SemanticRoomLayer = Readonly<{
  mapName: string;
  places: readonly SemanticPlaceNode[];
  rooms: readonly SemanticPlaceNode[];
  spots: readonly SemanticPlaceNode[];
  edges: readonly SemanticRoomEdge[];
  byId: Readonly<Record<string, SemanticPlaceNode>>;
}>;

export type SemanticPlacesFetchResult = Readonly<{
  ok: boolean;
  supported: boolean;
  degraded: boolean;
  status: number;
  layer: SemanticRoomLayer;
  message: string;
}>;

export type GuideMode = 'escort' | 'direct';

export type GuideStage =
  | 'idle'
  | 'clarifying'
  | 'searching'
  | 'escorting'
  | 'paused_waiting_companion'
  | 'paused_manual'
  | 'arrived'
  | 'cancelled'
  | 'failed';

export type GuideClarificationCandidate = Readonly<{
  placeId: string;
  label: string;
  roomLabel: SemanticRoomCategory;
  floorLabel: string | null;
  displayName: string;
  distanceM: number | null;
  x: number | null;
  y: number | null;
  z: number | null;
  score: number | null;
  snapshotId?: string;
  site?: string;
}>;

export type GuideClarificationPrompt = Readonly<{
  tripId: string | null;
  query: string;
  title: string;
  candidates: readonly GuideClarificationCandidate[];
}>;

export type GuideWaypointSummary = Readonly<{
  waypointId: string;
  placeId: string;
  label: string;
  x: number;
  y: number;
  z: number;
  yaw: number | null;
  passThrough: boolean;
  dwellS: number;
}>;

export type GuideAnchorSummary = Readonly<{
  kind: string;
  label: string;
  placeId: string;
  room: string;
  floorLabel: string | null;
  targetXyz: readonly [number, number, number] | null;
  arrivalYaw: number | null;
  needsClarification: boolean;
  clarityScore: number;
  status: string;
}>;

export type GuideStartRequest = Readonly<{
  query: string;
  mode?: GuideMode;
  narration?: boolean;
  placeId?: string;
}>;

export type GuideStartResult = Readonly<{
  ok: boolean;
  supported: boolean;
  degraded: boolean;
  status: 'started' | 'needs_clarification' | 'unmatched' | 'unsupported' | 'error';
  tripId: string | null;
  mode: GuideMode;
  anchor: GuideAnchorSummary | null;
  clarification: GuideClarificationPrompt | null;
  waypoints: readonly GuideWaypointSummary[];
  message: string;
}>;

export type GuideActionAck = Readonly<{
  ok: boolean;
  supported: boolean;
  degraded: boolean;
  status: number;
  tripId: string | null;
  message: string;
}>;

export type EscortPacingConfig = Readonly<{
  resumeDistanceM: number;
  slowDistanceM: number;
  pauseDistanceM: number;
  normalSpeedMps: number;
  slowSpeedMps: number;
  maxDisplayDistanceM: number;
}>;

export type EscortPacingPhase =
  | 'direct'
  | 'leading'
  | 'slowing'
  | 'waiting_companion'
  | 'paused_manual'
  | 'arrived';

export type EscortPacingCommand = 'none' | 'slow' | 'normal_speed' | 'pause' | 'resume';

export type EscortPacingTone = 'safe' | 'accent' | 'warn';

export type EscortPacingState = Readonly<{
  mode: GuideMode;
  phase: EscortPacingPhase;
  companionDistanceM: number | null;
  distanceRatio: number;
  targetSpeedMps: number;
  pausedForCompanion: boolean;
  manuallyPaused: boolean;
  command: EscortPacingCommand;
  badgeLabel: string;
  tone: EscortPacingTone;
  narrationCue: string | null;
}>;

export type EscortPacingInput = Readonly<{
  companionDistanceM?: number | null;
  mode?: GuideMode;
  manuallyPaused?: boolean;
  arrived?: boolean;
}>;

export type SocialYieldConfig = Readonly<{
  corridorNarrowWidthM: number;
  corridorStopWidthM: number;
  corridorClearWidthM: number;
  pedestrianEngageDistanceM: number;
  pedestrianClearDistanceM: number;
  yieldSpeedLimitMps: number;
  rightWallOffsetM: number;
  narrationCooldownMs: number;
}>;

export type SocialYieldPhase = 'clear' | 'yield_right' | 'yield_stop';

export type SocialYieldState = Readonly<{
  active: boolean;
  phase: SocialYieldPhase;
  badgeLabel: string | null;
  detailLabel: string | null;
  speedLimitMps: number | null;
  lateralBiasM: number;
  pedestrianDistanceM: number | null;
  corridorWidthM: number | null;
  holdBlockageGate: boolean;
  narrationText: string | null;
  lastNarrationMs: number | null;
}>;

export type SocialYieldObservation = Readonly<{
  pedestrianDetected: boolean;
  pedestrianDistanceM?: number | null;
  corridorWidthM?: number | null;
  pedestrianOncoming?: boolean;
  nowMs?: number;
}>;

export type SemanticGuideStatusSnapshot = Readonly<{
  active: boolean;
  tripId: string | null;
  stage: GuideStage;
  mode: GuideMode;
  destinationLabel: string;
  activeRoom: string | null;
  remainingDistanceM: number | null;
  companionDistanceM: number | null;
  pausedForCompanion: boolean;
  manuallyPaused: boolean;
  speedLimitMps: number | null;
  latestNarration: string | null;
  completedWaypoints: number;
  totalWaypoints: number;
  waypoints: readonly GuideWaypointSummary[];
  anchor: GuideAnchorSummary | null;
  clarification: GuideClarificationPrompt | null;
  socialYield: SocialYieldState;
}>;

export type SemanticGuideStatusResult = Readonly<{
  ok: boolean;
  supported: boolean;
  degraded: boolean;
  status: number;
  snapshot: SemanticGuideStatusSnapshot | null;
  message: string;
}>;

export type LocalSemanticQueryResult = Readonly<{
  status: 'resolved' | 'needs_clarification' | 'unmatched';
  query: string;
  floorFilter: string | null;
  match: GuideClarificationCandidate | null;
  clarification: GuideClarificationPrompt | null;
  candidates: readonly GuideClarificationCandidate[];
}>;

export type SemanticGuideBarViewModel = Readonly<{
  visible: boolean;
  showClarification: boolean;
  clarification: GuideClarificationPrompt | null;
  showBottomBar: boolean;
  headline: string;
  statusLabel: string;
  tone: EscortPacingTone;
  isPaused: boolean;
  isArrived: boolean;
  mode: GuideMode;
  showCompanionBar: boolean;
  companionLabel: string;
  companionRatio: number;
  companionTone: EscortPacingTone;
  slowThresholdRatio: number;
  pauseThresholdRatio: number;
  pauseButtonLabel: '暂停' | '继续';
  cancelButtonLabel: '取消' | '关闭';
  showSocialYield: boolean;
  socialYieldBadge: string | null;
  socialYieldDetail: string | null;
  socialYieldNarration: string | null;
}>;

const ROOM_SYNONYMS: Readonly<Record<Exclude<SemanticRoomCategory, 'unknown'>, readonly string[]>> = {
  kitchen: ['kitchen', '厨房', '茶水间', '咖啡茶水间', '咖啡吧台', 'cafe_pantry', 'cafe'],
  office: ['office', '办公室', '工位', '办公区', '研发办公区', '研发工位', 'eng_bullpen', 'bullpen'],
  living_room: ['living_room', 'living room', '客厅', '休息室', '会客厅'],
  bedroom: ['bedroom', '卧室', '睡房'],
  bathroom: ['bathroom', 'restroom', 'toilet', '卫生间', '洗手间', '厕所'],
  dining: ['dining', 'dining_room', 'dining room', '餐厅', '饭厅', '食堂'],
  charging_bay: ['charging_bay', 'charging bay', 'charging', '充电区', '充电桩'],
  loading_dock: ['loading_dock', 'loading dock', '装卸区', '装货区'],
  qc_lab: ['qc_lab', 'lab', '质检室', '实验室'],
  electrical_room: ['electrical_room', '配电室', '配电房'],
  server_room: ['server_room', 'data_center', 'server_aisle', '机房', '机房巡检道'],
  warehouse_racks: ['warehouse_racks', 'storage', '仓库', '货架区'],
  corridor: ['corridor', 'hallway', 'north_boulevard', 'boulevard', '走廊', '过道', '通道'],
  reception: ['reception', 'grand_reception', 'lobby', '前台', '大堂', '前台广场'],
  meeting_room: [
    'meeting_room',
    'meeting room',
    'boardroom',
    'conference',
    'horizon_boardroom',
    'nova_meeting',
    '会议室',
    '天际会议室',
    '新星会议室',
  ],
  showroom: ['showroom', 'robotics_showroom', 'exhibition', '展厅', '机器人展厅'],
  design_studio: ['design_studio', 'hardware_studio', 'studio', '硬件设计坊', '原型坊', '设计坊'],
  noc: ['noc', 'it_noc', 'ops', '运维指挥室', '指挥室'],
  mailroom: ['mailroom', 'hr_mailroom', 'print_room', '文印室', '收发室', '文印收发室'],
  library: ['library', 'exec_library', 'executive_wing', 'reading_room', '阅览室', '静思阅览室'],
};

const ROOM_DISPLAY_LABELS: Readonly<Record<SemanticRoomCategory, string>> = {
  meeting_room: '会议室',
  kitchen: '茶水间',
  office: '办公区',
  reception: '前台',
  showroom: '展厅',
  corridor: '走廊',
  charging_bay: '充电区',
  bathroom: '洗手间',
  dining: '餐厅',
  living_room: '休息室',
  bedroom: '卧室',
  loading_dock: '装卸区',
  qc_lab: '实验室',
  electrical_room: '配电室',
  server_room: '机房',
  warehouse_racks: '仓库',
  design_studio: '设计坊',
  noc: '指挥室',
  mailroom: '文印室',
  library: '阅览室',
  unknown: '区域',
};

const ROOM_ACCENT_HEX: Readonly<Record<SemanticRoomCategory, string>> = {
  meeting_room: '#3E6AE1',
  kitchen: '#34D399',
  office: '#60A5FA',
  reception: '#F59E0B',
  showroom: '#22D3EE',
  corridor: '#94A3B8',
  charging_bay: '#10B981',
  bathroom: '#38BDF8',
  dining: '#FB923C',
  living_room: '#A78BFA',
  bedroom: '#818CF8',
  loading_dock: '#F59E0B',
  qc_lab: '#2DD4BF',
  electrical_room: '#F97316',
  server_room: '#6366F1',
  warehouse_racks: '#CA8A04',
  design_studio: '#EC4899',
  noc: '#3B82F6',
  mailroom: '#64748B',
  library: '#14B8A6',
  unknown: '#94A3B8',
};

const ALIAS_TO_ROOM: ReadonlyMap<string, SemanticRoomCategory> = (() => {
  const map = new Map<string, SemanticRoomCategory>();
  for (const [category, aliases] of Object.entries(ROOM_SYNONYMS) as [
    Exclude<SemanticRoomCategory, 'unknown'>,
    readonly string[],
  ][]) {
    for (const alias of aliases) {
      map.set(alias.toLowerCase(), category);
    }
  }
  return map;
})();

const GUIDE_PREFIX_RE =
  /^(?:请|麻烦|帮我|顺便|再|先)?(?:带我去|带我到|领我去|领我到|顺便去一下|顺便去|加一站到|加一站|前往|去一下|去|到|回|take\s+me\s+to\s+|go\s+to\s+|guide\s+me\s+to\s+)/i;

const GUIDE_TRAILING_PUNCT_RE = /[ \t，。！？,.!?:：；;「」『』"'`]+$/g;
const GUIDE_LEADING_PUNCT_RE = /^[ \t，。！？,.!?:：；;「」『』"'`]+/g;

const CHINESE_FLOOR_DIGITS: Readonly<Record<string, string>> = {
  一: '1',
  二: '2',
  两: '2',
  三: '3',
  四: '4',
  五: '5',
  六: '6',
  七: '7',
  八: '8',
  九: '9',
  十: '10',
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseJsonObject(body: string): unknown {
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '');
}

function resolveClientId(clientId?: string | null): string {
  const trimmed = (clientId ?? '').trim();
  return trimmed || DEFAULT_SEMANTIC_GUIDE_CLIENT_ID;
}

function isUnsupportedStatus(status: number): boolean {
  return status === 404 || status === 405 || status === 501;
}

export function canonicalizeRoomCategory(raw: string | null | undefined): SemanticRoomCategory {
  const clean = (raw ?? '').trim().toLowerCase();
  if (!clean) return 'unknown';
  const exact = ALIAS_TO_ROOM.get(clean);
  if (exact) return exact;
  for (const [alias, category] of ALIAS_TO_ROOM.entries()) {
    if (alias.length >= 2 && clean.includes(alias)) {
      return category;
    }
  }
  return 'unknown';
}

export function getRoomCategoryDisplayLabel(category: SemanticRoomCategory): string {
  return ROOM_DISPLAY_LABELS[category] ?? ROOM_DISPLAY_LABELS.unknown;
}

export function normalizeFloorLabel(raw: string | null | undefined): string | null {
  const text = (raw ?? '').trim();
  if (!text) return null;

  const basementAlpha = text.match(/\bB(\d{1,2})\b/i) ?? text.match(/(?:^|[^a-z0-9])B(\d{1,2})(?:F|楼|层)?/i);
  if (basementAlpha?.[1]) {
    return `B${basementAlpha[1]}`;
  }

  const basementZh = text.match(/(?:负|地下)([一二两三四五六七八九十\d]{1,2})(?:楼|层|F)?/i);
  if (basementZh?.[1]) {
    const num = CHINESE_FLOOR_DIGITS[basementZh[1]] ?? basementZh[1];
    return `B${num}`;
  }

  const upperAlpha = text.match(/(?:^|[^a-z0-9])(\d{1,2})\s*F\b/i) ?? text.match(/(\d{1,2})\s*F/i);
  if (upperAlpha?.[1]) {
    return `${upperAlpha[1]}F`;
  }

  const upperFPrefix = text.match(/\bF(\d{1,2})\b/i);
  if (upperFPrefix?.[1]) {
    return `${upperFPrefix[1]}F`;
  }

  const upperZh = text.match(/([一二两三四五六七八九十\d]{1,2})(?:楼|层)/);
  if (upperZh?.[1]) {
    const num = CHINESE_FLOOR_DIGITS[upperZh[1]] ?? upperZh[1];
    return `${num}F`;
  }

  return null;
}

function stripFloorText(text: string): string {
  return text
    .replace(/(?:负|地下)[一二两三四五六七八九十\d]{1,2}(?:楼|层|F)?/gi, ' ')
    .replace(/\bB\d{1,2}F?\b/gi, ' ')
    .replace(/\bF\d{1,2}\b/gi, ' ')
    .replace(/\d{1,2}\s*F/gi, ' ')
    .replace(/[一二两三四五六七八九十\d]{1,2}(?:楼|层)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatCandidateDisplayName(label: string, floorLabel: string | null): string {
  const cleanLabel = label.trim() || '目的地';
  if (!floorLabel) return cleanLabel;
  if (cleanLabel.toUpperCase().includes(floorLabel.toUpperCase())) {
    return cleanLabel;
  }
  const existingFloor = normalizeFloorLabel(cleanLabel);
  if (existingFloor && existingFloor.toUpperCase() === floorLabel.toUpperCase()) {
    return cleanLabel;
  }
  return `${floorLabel} ${cleanLabel}`;
}

export function formatDistanceCompact(distanceM: number | null | undefined): string | null {
  if (typeof distanceM !== 'number' || !Number.isFinite(distanceM) || distanceM < 0) {
    return null;
  }
  if (distanceM >= 10) {
    return `${Math.round(distanceM)}m`;
  }
  return `${distanceM.toFixed(1)}m`;
}

export function extractGuideQueryTarget(rawQuery: string): Readonly<{
  cleaned: string;
  targetText: string;
  floorFilter: string | null;
  roomCategories: readonly SemanticRoomCategory[];
}> {
  const cleaned = String(rawQuery ?? '')
    .replace(GUIDE_LEADING_PUNCT_RE, '')
    .replace(GUIDE_TRAILING_PUNCT_RE, '')
    .trim();
  if (!cleaned) {
    return { cleaned: '', targetText: '', floorFilter: null, roomCategories: [] };
  }

  const withoutPrefix = cleaned.replace(GUIDE_PREFIX_RE, '').trim();
  const baseText = withoutPrefix || cleaned;
  const floorFilter = normalizeFloorLabel(baseText);
  const targetText = (floorFilter ? stripFloorText(baseText) : baseText) || baseText;

  const low = targetText.toLowerCase();
  const categories = new Set<SemanticRoomCategory>();
  for (const [alias, category] of ALIAS_TO_ROOM.entries()) {
    if (alias && low.includes(alias)) {
      categories.add(category);
    }
  }

  return {
    cleaned,
    targetText,
    floorFilter,
    roomCategories: [...categories],
  };
}

export function buildClarificationTitle(query: string): string {
  const parsed = extractGuideQueryTarget(query);
  const target = parsed.targetText.trim();
  if (target && target.length <= 5) {
    return `去哪个${target}？`;
  }
  const firstCat = parsed.roomCategories[0];
  if (firstCat && firstCat !== 'unknown') {
    return `去哪个${getRoomCategoryDisplayLabel(firstCat)}？`;
  }
  return '选择目的地';
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

async function readFetchBodyBounded(
  response: Response,
  controller: AbortController,
  maxBytes: number,
): Promise<string> {
  const rawLength = response.headers?.get?.('content-length');
  if (rawLength) {
    const declared = Number(rawLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      controller.abort();
      throw new Error('lan_response_too_large');
    }
  }
  const text = await response.text();
  if (utf8ByteLength(text) > maxBytes) {
    throw new Error('lan_response_too_large');
  }
  return text;
}

export function createSemanticGuideFetchTransport(
  fetchImpl: typeof fetch = fetch,
  defaultClientId = DEFAULT_SEMANTIC_GUIDE_CLIENT_ID,
  maxResponseBytes = MAX_SEMANTIC_GUIDE_RESPONSE_BYTES,
): SemanticGuideTransport {
  const baseClientId = resolveClientId(defaultClientId);
  return async (method, url, jsonBody, timeoutMs, options) => {
    const controller = new AbortController();
    const externalSignal = options?.signal;
    if (externalSignal?.aborted) {
      controller.abort();
      throw new Error('lan_request_cancelled');
    }
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resolvedClientId = resolveClientId(options?.clientId ?? baseClientId);
      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...(options?.headers ?? {}),
        'X-Client-Id': resolvedClientId,
      };
      if (jsonBody !== null) {
        headers['Content-Type'] = 'application/json';
      }
      const response = await fetchImpl(url, {
        method,
        headers,
        body: jsonBody ?? undefined,
        signal: controller.signal,
      });
      const body = await readFetchBodyBounded(response, controller, maxResponseBytes);
      return { status: response.status, body };
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  };
}

async function sendGuideRequest(
  method: SemanticGuideHttpMethod,
  url: string,
  bodyObj: Record<string, unknown> | null,
  defaultTimeoutMs: number,
  options?: SemanticGuideRequestOptions,
): Promise<SemanticGuideHttpResponse> {
  const clientId = resolveClientId(options?.clientId);
  const timeoutMs = options?.timeoutMs ?? defaultTimeoutMs;
  const jsonBody = bodyObj ? JSON.stringify({ ...bodyObj, client_id: clientId }) : null;
  const transportOptions: SemanticGuideTransportOptions = {
    signal: options?.signal,
    clientId,
    headers: { 'X-Client-Id': clientId },
  };

  if (options?.transport) {
    const transportFn = options.transport as SemanticGuideTransport;
    return transportFn(method, url, jsonBody, timeoutMs, transportOptions);
  }
  const fetchTransport = createSemanticGuideFetchTransport(options?.fetchImpl ?? fetch, clientId);
  return fetchTransport(method, url, jsonBody, timeoutMs, transportOptions);
}

function createEmptyRoomLayer(mapName: string): SemanticRoomLayer {
  return {
    mapName,
    places: [],
    rooms: [],
    spots: [],
    edges: [],
    byId: {},
  };
}

function parsePolygonPoints(raw: unknown): readonly SemanticPoint2D[] {
  if (!Array.isArray(raw)) return [];
  const points: SemanticPoint2D[] = [];
  for (const item of raw) {
    if (Array.isArray(item) && item.length >= 2) {
      const x = finiteNumber(item[0]);
      const y = finiteNumber(item[1]);
      if (x !== null && y !== null) points.push({ x, y });
    } else {
      const rec = asRecord(item);
      if (rec) {
        const x = finiteNumber(rec.x);
        const y = finiteNumber(rec.y);
        if (x !== null && y !== null) points.push({ x, y });
      }
    }
  }
  return points;
}

function extractCoordinates(record: Record<string, unknown>): readonly [number, number, number] | null {
  const directX = finiteNumber(record.x ?? record.center_x);
  const directY = finiteNumber(record.y ?? record.center_y);
  const directZ = finiteNumber(record.z ?? record.center_z);
  if (directX !== null && directY !== null) {
    return [directX, directY, directZ ?? 0];
  }

  const tupleSource = record.target_xyz ?? record.center_xyz ?? record.center ?? record.position;
  if (Array.isArray(tupleSource) && tupleSource.length >= 2) {
    const x = finiteNumber(tupleSource[0]);
    const y = finiteNumber(tupleSource[1]);
    const z = finiteNumber(tupleSource[2]);
    if (x !== null && y !== null) return [x, y, z ?? 0];
  }

  const posRec = asRecord(tupleSource);
  if (posRec) {
    const x = finiteNumber(posRec.x);
    const y = finiteNumber(posRec.y);
    const z = finiteNumber(posRec.z);
    if (x !== null && y !== null) return [x, y, z ?? 0];
  }

  return null;
}

function parseStringArray(raw: unknown): readonly string[] {
  if (Array.isArray(raw)) {
    return raw
      .map(item => (typeof item === 'string' ? item.trim() : ''))
      .filter(item => item.length > 0);
  }
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    const parsed = parseJsonObject(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .map(item => (typeof item === 'string' ? item.trim() : ''))
        .filter(item => item.length > 0);
    }
  }
  return [];
}

export function parseSemanticPlacesPayload(payload: unknown, fallbackMapName = ''): SemanticRoomLayer {
  const root = asRecord(payload);
  const mapName = nonEmptyString(root?.map_name ?? root?.map ?? root?.map_id) ?? fallbackMapName;
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray(root?.places)
      ? root.places
      : Array.isArray(root?.nodes)
        ? root.nodes
        : Array.isArray(root?.items)
          ? root.items
          : [];

  const byId: Record<string, SemanticPlaceNode> = {};
  const places: SemanticPlaceNode[] = [];

  for (let i = 0; i < rawList.length; i += 1) {
    const rec = asRecord(rawList[i]);
    if (!rec) continue;
    const coords = extractCoordinates(rec);
    if (!coords) continue;

    const placeId =
      nonEmptyString(rec.place_id ?? rec.placeId ?? rec.id) ??
      `place:${i + 1}`;
    if (byId[placeId]) continue;

    const rawRoomLabel = nonEmptyString(rec.room_label ?? rec.roomLabel ?? rec.room) ?? 'unknown';
    const rawName = nonEmptyString(rec.name ?? rec.label);
    const categoryFromRoom = canonicalizeRoomCategory(rawRoomLabel);
    const roomLabel: SemanticRoomCategory =
      categoryFromRoom !== 'unknown'
        ? categoryFromRoom
        : canonicalizeRoomCategory(rawName);

    const floorLabel =
      normalizeFloorLabel(nonEmptyString(rec.floor_label ?? rec.floorLabel ?? rec.floor)) ??
      normalizeFloorLabel(rawName) ??
      normalizeFloorLabel(placeId) ??
      normalizeFloorLabel(nonEmptyString(rec.summary_text ?? rec.summary));

    const name = rawName ?? getRoomCategoryDisplayLabel(roomLabel);
    const levelRaw = finiteNumber(rec.level);
    const level: 1 | 2 = levelRaw !== null && Math.round(levelRaw) === 2 ? 2 : 1;
    const radiusRaw = finiteNumber(rec.radius_m ?? rec.radiusM);
    const radiusM = radiusRaw !== null && radiusRaw > 0 ? radiusRaw : level === 2 ? 1.2 : 2.5;
    const visitsRaw = finiteNumber(rec.visits);
    const visits = visitsRaw !== null && visitsRaw >= 1 ? Math.round(visitsRaw) : 1;
    const updatedTs = finiteNumber(rec.updated_ts ?? rec.updatedTs) ?? 0;

    const node: SemanticPlaceNode = {
      placeId,
      parentPlaceId: nonEmptyString(rec.parent_place_id ?? rec.parentPlaceId) ?? '',
      level,
      roomLabel,
      rawRoomLabel,
      name,
      floorLabel,
      x: coords[0],
      y: coords[1],
      z: coords[2],
      radiusM,
      polygon: parsePolygonPoints(rec.polygon ?? rec.footprint),
      neighbors: parseStringArray(rec.neighbors ?? rec.neighbors_json),
      labels: parseStringArray(rec.labels ?? rec.labels_json),
      summaryText: nonEmptyString(rec.summary_text ?? rec.summaryText ?? rec.summary) ?? name,
      visits,
      updatedTs,
      source: nonEmptyString(rec.source) ?? 'camera',
      snapshotId: nonEmptyString(rec.snapshot_id ?? rec.snapshotId) ?? '',
      accentHex: ROOM_ACCENT_HEX[roomLabel] ?? ROOM_ACCENT_HEX.unknown,
    };

    byId[placeId] = node;
    places.push(node);
  }

  const edgeKeys = new Set<string>();
  const edges: SemanticRoomEdge[] = [];
  for (const node of places) {
    for (const neighborId of node.neighbors) {
      if (!byId[neighborId] || neighborId === node.placeId) continue;
      const key =
        node.placeId < neighborId
          ? `${node.placeId}<->${neighborId}`
          : `${neighborId}<->${node.placeId}`;
      if (edgeKeys.has(key)) continue;
      edgeKeys.add(key);
      edges.push({ fromPlaceId: node.placeId, toPlaceId: neighborId });
    }
  }

  const rooms = places.filter(p => p.level === 1);
  const spots = places.filter(p => p.level === 2);

  return {
    mapName,
    places,
    rooms,
    spots,
    edges,
    byId,
  };
}

export async function fetchSemanticPlaces(
  origin: string,
  mapName: string,
  options?: SemanticGuideRequestOptions,
): Promise<SemanticPlacesFetchResult> {
  const cleanOrigin = normalizeOrigin(origin);
  const cleanMap = mapName.trim();
  const empty = createEmptyRoomLayer(cleanMap);
  if (!cleanOrigin || !cleanMap) {
    return {
      ok: false,
      supported: false,
      degraded: true,
      status: 0,
      layer: empty,
      message: '请先选图',
    };
  }

  try {
    const res = await sendGuideRequest(
      'GET',
      `${cleanOrigin}/api/v1/maps/${encodeURIComponent(cleanMap)}/places`,
      null,
      4_000,
      options,
    );
    if (isUnsupportedStatus(res.status)) {
      return {
        ok: false,
        supported: false,
        degraded: true,
        status: res.status,
        layer: empty,
        message: '暂无房间图层',
      };
    }
    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false,
        supported: true,
        degraded: true,
        status: res.status,
        layer: empty,
        message: '房间图层不可用',
      };
    }
    const parsed = parseJsonObject(res.body);
    const layer = parseSemanticPlacesPayload(parsed, cleanMap);
    return {
      ok: true,
      supported: true,
      degraded: false,
      status: res.status,
      layer,
      message: layer.places.length > 0 ? '房间已同步' : '暂无房间记录',
    };
  } catch {
    return {
      ok: false,
      supported: false,
      degraded: true,
      status: 0,
      layer: empty,
      message: '房间图层未连接',
    };
  }
}

function parseWaypointItem(raw: unknown, index: number): GuideWaypointSummary | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const coords = extractCoordinates(rec);
  if (!coords) return null;
  const placeId = nonEmptyString(rec.place_id ?? rec.placeId) ?? '';
  const label = nonEmptyString(rec.label ?? rec.name) ?? `途经点 ${index + 1}`;
  const waypointId = nonEmptyString(rec.waypoint_id ?? rec.waypointId ?? rec.id) ?? (placeId || `wp-${index + 1}`);
  const yaw = finiteNumber(rec.yaw);
  const dwellS = Math.max(0, finiteNumber(rec.dwell_s ?? rec.dwellS) ?? 0);
  const passThrough = typeof rec.pass_through === 'boolean'
    ? rec.pass_through
    : typeof rec.passThrough === 'boolean'
      ? rec.passThrough
      : dwellS <= 0;

  return {
    waypointId,
    placeId,
    label,
    x: coords[0],
    y: coords[1],
    z: coords[2],
    yaw,
    passThrough,
    dwellS,
  };
}

function parseCandidateItem(raw: unknown, index: number): GuideClarificationCandidate | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const placeId =
    nonEmptyString(rec.place_id ?? rec.placeId ?? rec.id ?? rec.site) ??
    `candidate:${index + 1}`;
  const rawLabel = nonEmptyString(rec.label ?? rec.name ?? rec.title) ?? '目的地';
  const rawRoom = nonEmptyString(rec.room_label ?? rec.roomLabel ?? rec.room);
  const roomLabel = canonicalizeRoomCategory(rawRoom ?? rawLabel);
  const floorLabel =
    normalizeFloorLabel(nonEmptyString(rec.floor_label ?? rec.floorLabel ?? rec.floor)) ??
    normalizeFloorLabel(rawLabel) ??
    normalizeFloorLabel(placeId);

  const coords = extractCoordinates(rec);
  const distanceM = finiteNumber(rec.distance_m ?? rec.distanceM ?? rec.dist_m);
  const score = finiteNumber(rec.score ?? rec.clarity_score);

  return {
    placeId,
    label: rawLabel,
    roomLabel,
    floorLabel,
    displayName: formatCandidateDisplayName(rawLabel, floorLabel),
    distanceM: distanceM !== null && distanceM >= 0 ? distanceM : null,
    x: coords ? coords[0] : null,
    y: coords ? coords[1] : null,
    z: coords ? coords[2] : null,
    score,
    snapshotId: nonEmptyString(rec.snapshot_id ?? rec.snapshotId) ?? undefined,
    site: nonEmptyString(rec.site) ?? undefined,
  };
}

function parseAnchorSummary(raw: unknown): GuideAnchorSummary | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const label = nonEmptyString(rec.label ?? rec.name) ?? '';
  if (!label) return null;
  const coords = extractCoordinates(rec);
  const floorLabel =
    normalizeFloorLabel(nonEmptyString(rec.floor_label ?? rec.floorLabel ?? rec.floor)) ??
    normalizeFloorLabel(label) ??
    normalizeFloorLabel(nonEmptyString(rec.place_id ?? rec.placeId));

  return {
    kind: nonEmptyString(rec.kind) ?? 'place',
    label,
    placeId: nonEmptyString(rec.place_id ?? rec.placeId) ?? '',
    room: nonEmptyString(rec.room ?? rec.room_label) ?? '',
    floorLabel,
    targetXyz: coords,
    arrivalYaw: finiteNumber(rec.arrival_yaw ?? rec.arrivalYaw),
    needsClarification: Boolean(rec.needs_clarification ?? rec.needsClarification),
    clarityScore: finiteNumber(rec.clarity_score ?? rec.clarityScore) ?? 1,
    status: nonEmptyString(rec.status) ?? 'resolved_exact',
  };
}

export function parseGuideClarificationPayload(
  payload: unknown,
  fallbackQuery = '',
  fallbackTripId: string | null = null,
): GuideClarificationPrompt | null {
  const root = asRecord(payload);
  if (!root) return null;

  const anchor = asRecord(root.anchor);
  const nestedClar = asRecord(root.clarification ?? anchor?.clarification);

  const rawCandidates = Array.isArray(root.alternatives)
    ? root.alternatives
    : Array.isArray(root.candidates)
      ? root.candidates
      : Array.isArray(nestedClar?.options)
        ? nestedClar.options
        : Array.isArray(nestedClar?.candidates)
          ? nestedClar.candidates
          : Array.isArray(anchor?.alternatives)
            ? anchor.alternatives
            : [];

  const needsClarification =
    root.status === 'needs_clarification' ||
    root.stage === 'clarifying' ||
    Boolean(root.needs_clarification) ||
    Boolean(anchor?.needs_clarification) ||
    Boolean(nestedClar);

  if (!needsClarification || rawCandidates.length === 0) {
    return null;
  }

  const seen = new Set<string>();
  const candidates: GuideClarificationCandidate[] = [];
  for (let i = 0; i < rawCandidates.length; i += 1) {
    const parsed = parseCandidateItem(rawCandidates[i], i);
    if (!parsed || seen.has(parsed.placeId)) continue;
    seen.add(parsed.placeId);
    candidates.push(parsed);
  }
  if (candidates.length === 0) return null;

  const query = nonEmptyString(root.query ?? root.destination ?? nestedClar?.query) ?? fallbackQuery;
  const serverPrompt = nonEmptyString(nestedClar?.title ?? nestedClar?.prompt ?? nestedClar?.question);
  const title = serverPrompt && serverPrompt.length <= 14 ? serverPrompt : buildClarificationTitle(query);
  const tripId = nonEmptyString(root.trip_id ?? root.tripId) ?? fallbackTripId;

  return {
    tripId,
    query,
    title,
    candidates,
  };
}

export function resolveLocalSemanticCandidates(
  rawQuery: string,
  places: readonly SemanticPlaceNode[],
  robotXy?: readonly [number, number] | null,
): LocalSemanticQueryResult {
  const parsed = extractGuideQueryTarget(rawQuery);
  if (!parsed.cleaned || places.length === 0) {
    return {
      status: 'unmatched',
      query: parsed.cleaned,
      floorFilter: parsed.floorFilter,
      match: null,
      clarification: null,
      candidates: [],
    };
  }

  const targetLow = parsed.targetText.toLowerCase();
  const fullLow = parsed.cleaned.toLowerCase();
  const scored: Array<{ score: number; distanceM: number | null; node: SemanticPlaceNode }> = [];

  for (const node of places) {
    if (parsed.floorFilter) {
      const nodeFloor = node.floorLabel?.toUpperCase() ?? null;
      if (nodeFloor && nodeFloor !== parsed.floorFilter.toUpperCase()) {
        continue;
      }
      if (!nodeFloor) {
        continue;
      }
    }

    const nameLow = node.name.toLowerCase();
    const displayLow = formatCandidateDisplayName(node.name, node.floorLabel).toLowerCase();
    let score = 0;

    if (displayLow === fullLow || nameLow === fullLow || (targetLow && nameLow === targetLow)) {
      score += 6;
    } else if (
      targetLow &&
      (nameLow.includes(targetLow) || (nameLow.length >= 2 && targetLow.includes(nameLow)))
    ) {
      score += 4;
    }

    if (parsed.roomCategories.includes(node.roomLabel)) {
      score += 3.5;
    }

    const labelBlob = `${node.labels.join(' ')} ${node.summaryText}`.toLowerCase();
    if (targetLow && targetLow.length >= 2 && labelBlob.includes(targetLow)) {
      score += 1.5;
    }

    if (score <= 0) continue;

    if (parsed.floorFilter && node.floorLabel?.toUpperCase() === parsed.floorFilter.toUpperCase()) {
      score += 2;
    }

    const distanceM =
      robotXy && Number.isFinite(robotXy[0]) && Number.isFinite(robotXy[1])
        ? Math.hypot(node.x - robotXy[0], node.y - robotXy[1])
        : null;

    scored.push({ score, distanceM, node });
  }

  if (scored.length === 0) {
    return {
      status: 'unmatched',
      query: parsed.cleaned,
      floorFilter: parsed.floorFilter,
      match: null,
      clarification: null,
      candidates: [],
    };
  }

  scored.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 0.01) return b.score - a.score;
    if (a.distanceM !== null && b.distanceM !== null && Math.abs(a.distanceM - b.distanceM) > 0.01) {
      return a.distanceM - b.distanceM;
    }
    const floorCmp = (a.node.floorLabel ?? '').localeCompare(b.node.floorLabel ?? '');
    if (floorCmp !== 0) return floorCmp;
    return a.node.name.localeCompare(b.node.name);
  });

  const candidates: GuideClarificationCandidate[] = scored.map(entry => ({
    placeId: entry.node.placeId,
    label: entry.node.name,
    roomLabel: entry.node.roomLabel,
    floorLabel: entry.node.floorLabel,
    displayName: formatCandidateDisplayName(entry.node.name, entry.node.floorLabel),
    distanceM: entry.distanceM !== null ? Math.round(entry.distanceM * 10) / 10 : null,
    x: entry.node.x,
    y: entry.node.y,
    z: entry.node.z,
    score: entry.score,
    snapshotId: entry.node.snapshotId || undefined,
  }));

  const topScore = scored[0].score;
  const closeCompetitors = candidates.filter(c => (c.score ?? 0) >= topScore - 1.0);
  if (closeCompetitors.length >= 2) {
    return {
      status: 'needs_clarification',
      query: parsed.cleaned,
      floorFilter: parsed.floorFilter,
      match: null,
      clarification: {
        tripId: null,
        query: parsed.cleaned,
        title: buildClarificationTitle(parsed.cleaned),
        candidates: closeCompetitors,
      },
      candidates: closeCompetitors,
    };
  }

  return {
    status: 'resolved',
    query: parsed.cleaned,
    floorFilter: parsed.floorFilter,
    match: candidates[0],
    clarification: null,
    candidates,
  };
}

export async function startSemanticGuide(
  origin: string,
  request: GuideStartRequest,
  options?: SemanticGuideRequestOptions,
): Promise<GuideStartResult> {
  const cleanOrigin = normalizeOrigin(origin);
  const query = request.query.trim();
  const mode: GuideMode = request.mode === 'direct' ? 'direct' : 'escort';
  const narration = request.narration !== false;

  if (!cleanOrigin || !query) {
    return {
      ok: false,
      supported: true,
      degraded: false,
      status: 'error',
      tripId: null,
      mode,
      anchor: null,
      clarification: null,
      waypoints: [],
      message: '请说出目的地',
    };
  }

  try {
    const body: Record<string, unknown> = {
      query,
      mode,
      narration,
    };
    if (request.placeId?.trim()) {
      body.place_id = request.placeId.trim();
    }

    const res = await sendGuideRequest(
      'POST',
      `${cleanOrigin}/api/v1/guide/start`,
      body,
      5_000,
      options,
    );

    if (isUnsupportedStatus(res.status)) {
      return {
        ok: false,
        supported: false,
        degraded: true,
        status: 'unsupported',
        tripId: null,
        mode,
        anchor: null,
        clarification: null,
        waypoints: [],
        message: '导览未就绪',
      };
    }

    const parsed = asRecord(parseJsonObject(res.body));
    if (res.status < 200 || res.status >= 300 || !parsed) {
      return {
        ok: false,
        supported: true,
        degraded: false,
        status: 'error',
        tripId: null,
        mode,
        anchor: null,
        clarification: null,
        waypoints: [],
        message: res.status === 403 ? '控权被占用' : '发起导览失败',
      };
    }

    const tripId = nonEmptyString(parsed.trip_id ?? parsed.tripId);
    const anchor = parseAnchorSummary(parsed.anchor);
    const rawWaypoints = Array.isArray(parsed.waypoints) ? parsed.waypoints : [];
    const waypoints = rawWaypoints
      .map((item, idx) => parseWaypointItem(item, idx))
      .filter((item): item is GuideWaypointSummary => item !== null);
    const clarification = parseGuideClarificationPayload(parsed, query, tripId);

    if (clarification) {
      return {
        ok: true,
        supported: true,
        degraded: false,
        status: 'needs_clarification',
        tripId,
        mode,
        anchor,
        clarification,
        waypoints,
        message: clarification.title,
      };
    }

    if (parsed.status === 'unmatched' || parsed.ok === false) {
      return {
        ok: false,
        supported: true,
        degraded: false,
        status: 'unmatched',
        tripId,
        mode,
        anchor,
        clarification: null,
        waypoints: [],
        message: '未找到目的地',
      };
    }

    return {
      ok: true,
      supported: true,
      degraded: false,
      status: 'started',
      tripId,
      mode,
      anchor,
      clarification: null,
      waypoints,
      message: mode === 'direct' ? '直达中' : '领路中',
    };
  } catch {
    return {
      ok: false,
      supported: false,
      degraded: true,
      status: 'unsupported',
      tripId: null,
      mode,
      anchor: null,
      clarification: null,
      waypoints: [],
      message: '导览未连接',
    };
  }
}

export async function clarifySemanticGuide(
  origin: string,
  tripId: string,
  placeId: string,
  options?: SemanticGuideRequestOptions,
): Promise<GuideStartResult> {
  const cleanOrigin = normalizeOrigin(origin);
  const cleanTripId = tripId.trim();
  const cleanPlaceId = placeId.trim();
  if (!cleanOrigin || !cleanTripId || !cleanPlaceId) {
    return {
      ok: false,
      supported: true,
      degraded: false,
      status: 'error',
      tripId: cleanTripId || null,
      mode: 'escort',
      anchor: null,
      clarification: null,
      waypoints: [],
      message: '确认失败',
    };
  }

  try {
    const res = await sendGuideRequest(
      'POST',
      `${cleanOrigin}/api/v1/guide/${encodeURIComponent(cleanTripId)}/clarify`,
      { place_id: cleanPlaceId },
      5_000,
      options,
    );
    if (isUnsupportedStatus(res.status)) {
      return {
        ok: false,
        supported: false,
        degraded: true,
        status: 'unsupported',
        tripId: cleanTripId,
        mode: 'escort',
        anchor: null,
        clarification: null,
        waypoints: [],
        message: '导览未就绪',
      };
    }

    const parsed = asRecord(parseJsonObject(res.body));
    if (res.status < 200 || res.status >= 300 || !parsed || parsed.ok === false) {
      return {
        ok: false,
        supported: true,
        degraded: false,
        status: 'error',
        tripId: cleanTripId,
        mode: 'escort',
        anchor: null,
        clarification: null,
        waypoints: [],
        message: res.status === 403 ? '控权被占用' : '确认失败',
      };
    }

    const mode: GuideMode = parsed.mode === 'direct' ? 'direct' : 'escort';
    const anchor = parseAnchorSummary(parsed.anchor);
    const rawWaypoints = Array.isArray(parsed.waypoints) ? parsed.waypoints : [];
    const waypoints = rawWaypoints
      .map((item, idx) => parseWaypointItem(item, idx))
      .filter((item): item is GuideWaypointSummary => item !== null);

    return {
      ok: true,
      supported: true,
      degraded: false,
      status: 'started',
      tripId: nonEmptyString(parsed.trip_id ?? parsed.tripId) ?? cleanTripId,
      mode,
      anchor,
      clarification: null,
      waypoints,
      message: mode === 'direct' ? '直达中' : '领路中',
    };
  } catch {
    return {
      ok: false,
      supported: false,
      degraded: true,
      status: 'unsupported',
      tripId: cleanTripId,
      mode: 'escort',
      anchor: null,
      clarification: null,
      waypoints: [],
      message: '导览未连接',
    };
  }
}

async function postGuideTripAction(
  origin: string,
  tripId: string,
  actionPath: string,
  payload: Record<string, unknown>,
  successMessage: string,
  failureMessage: string,
  options?: SemanticGuideRequestOptions,
): Promise<GuideActionAck> {
  const cleanOrigin = normalizeOrigin(origin);
  const cleanTripId = tripId.trim();
  if (!cleanOrigin || !cleanTripId) {
    return {
      ok: false,
      supported: true,
      degraded: false,
      status: 0,
      tripId: cleanTripId || null,
      message: failureMessage,
    };
  }

  try {
    const res = await sendGuideRequest(
      'POST',
      `${cleanOrigin}/api/v1/guide/${encodeURIComponent(cleanTripId)}/${actionPath}`,
      payload,
      4_000,
      options,
    );
    if (isUnsupportedStatus(res.status)) {
      return {
        ok: false,
        supported: false,
        degraded: true,
        status: res.status,
        tripId: cleanTripId,
        message: '导览未就绪',
      };
    }
    const parsed = asRecord(parseJsonObject(res.body));
    if (res.status >= 200 && res.status < 300 && parsed?.ok !== false && parsed?.accepted !== false) {
      return {
        ok: true,
        supported: true,
        degraded: false,
        status: res.status,
        tripId: cleanTripId,
        message: successMessage,
      };
    }
    return {
      ok: false,
      supported: true,
      degraded: false,
      status: res.status,
      tripId: cleanTripId,
      message: res.status === 403 ? '控权被占用' : failureMessage,
    };
  } catch {
    return {
      ok: false,
      supported: false,
      degraded: true,
      status: 0,
      tripId: cleanTripId,
      message: '导览未连接',
    };
  }
}

export function appendSemanticGuideStop(
  origin: string,
  tripId: string,
  stop: Readonly<{ query?: string; placeId?: string; dwellS?: number }>,
  options?: SemanticGuideRequestOptions,
): Promise<GuideActionAck> {
  const payload: Record<string, unknown> = {};
  if (stop.query?.trim()) payload.query = stop.query.trim();
  if (stop.placeId?.trim()) payload.place_id = stop.placeId.trim();
  if (typeof stop.dwellS === 'number' && Number.isFinite(stop.dwellS) && stop.dwellS >= 0) {
    payload.dwell_s = stop.dwellS;
  }
  return postGuideTripAction(origin, tripId, 'append', payload, '已加一站', '加站失败', options);
}

export function setSemanticGuideMode(
  origin: string,
  tripId: string,
  mode: GuideMode,
  options?: SemanticGuideRequestOptions,
): Promise<GuideActionAck> {
  return postGuideTripAction(
    origin,
    tripId,
    'mode',
    { mode },
    mode === 'direct' ? '已切直达' : '已切陪行',
    '切换失败',
    options,
  );
}

export function pauseSemanticGuide(
  origin: string,
  tripId: string,
  reason = 'operator_pause',
  options?: SemanticGuideRequestOptions,
): Promise<GuideActionAck> {
  return postGuideTripAction(origin, tripId, 'pause', { reason }, '已暂停', '暂停失败', options);
}

export function resumeSemanticGuide(
  origin: string,
  tripId: string,
  reason = 'operator_resume',
  options?: SemanticGuideRequestOptions,
): Promise<GuideActionAck> {
  return postGuideTripAction(origin, tripId, 'resume', { reason }, '已继续', '继续失败', options);
}

export function cancelSemanticGuide(
  origin: string,
  tripId: string,
  reason = 'operator_cancel',
  options?: SemanticGuideRequestOptions,
): Promise<GuideActionAck> {
  return postGuideTripAction(origin, tripId, 'cancel', { reason }, '已取消', '取消失败', options);
}

export function createInitialEscortPacingState(
  mode: GuideMode = 'escort',
  config: EscortPacingConfig = DEFAULT_ESCORT_PACING_CONFIG,
): EscortPacingState {
  const isDirect = mode === 'direct';
  return {
    mode,
    phase: isDirect ? 'direct' : 'leading',
    companionDistanceM: null,
    distanceRatio: 0,
    targetSpeedMps: config.normalSpeedMps,
    pausedForCompanion: false,
    manuallyPaused: false,
    command: 'none',
    badgeLabel: isDirect ? '直达中' : '领路中',
    tone: isDirect ? 'accent' : 'safe',
    narrationCue: null,
  };
}

export function stepEscortPacing(
  prev: EscortPacingState,
  input: EscortPacingInput,
  config: EscortPacingConfig = DEFAULT_ESCORT_PACING_CONFIG,
): EscortPacingState {
  const mode: GuideMode = input.mode ?? prev.mode;
  const rawDist =
    input.companionDistanceM === undefined ? prev.companionDistanceM : input.companionDistanceM;
  const distanceM =
    typeof rawDist === 'number' && Number.isFinite(rawDist) && rawDist >= 0
      ? Math.round(rawDist * 100) / 100
      : null;
  const maxDisplay = Math.max(config.pauseDistanceM, config.maxDisplayDistanceM, 0.1);
  const distanceRatio = distanceM !== null ? clamp(distanceM / maxDisplay, 0, 1) : prev.distanceRatio;

  if (input.arrived) {
    return {
      mode,
      phase: 'arrived',
      companionDistanceM: distanceM,
      distanceRatio,
      targetSpeedMps: 0,
      pausedForCompanion: false,
      manuallyPaused: false,
      command: 'none',
      badgeLabel: '已到达',
      tone: 'safe',
      narrationCue: null,
    };
  }

  const manuallyPaused = input.manuallyPaused ?? prev.manuallyPaused;
  if (manuallyPaused) {
    return {
      mode,
      phase: 'paused_manual',
      companionDistanceM: distanceM,
      distanceRatio,
      targetSpeedMps: 0,
      pausedForCompanion: false,
      manuallyPaused: true,
      command: prev.manuallyPaused ? 'none' : 'pause',
      badgeLabel: '已暂停',
      tone: 'warn',
      narrationCue: null,
    };
  }

  if (mode === 'direct') {
    const resumingFromPause = prev.pausedForCompanion || prev.manuallyPaused;
    return {
      mode: 'direct',
      phase: 'direct',
      companionDistanceM: distanceM,
      distanceRatio,
      targetSpeedMps: config.normalSpeedMps,
      pausedForCompanion: false,
      manuallyPaused: false,
      command: resumingFromPause
        ? 'resume'
        : prev.targetSpeedMps !== config.normalSpeedMps
          ? 'normal_speed'
          : 'none',
      badgeLabel: '直达中',
      tone: 'accent',
      narrationCue: null,
    };
  }

  // Escort mode without fresh distance keeps prior pacing phase stably (exiting manual pause if needed).
  if (distanceM === null) {
    const recoveredPhase: EscortPacingPhase =
      prev.phase === 'paused_manual' || prev.phase === 'direct' || prev.phase === 'arrived'
        ? 'leading'
        : prev.phase;
    const isWaiting = recoveredPhase === 'waiting_companion';
    const isSlowing = recoveredPhase === 'slowing';
    return {
      mode: 'escort',
      phase: recoveredPhase,
      companionDistanceM: null,
      distanceRatio: prev.distanceRatio,
      targetSpeedMps: isWaiting ? 0 : isSlowing ? config.slowSpeedMps : config.normalSpeedMps,
      pausedForCompanion: isWaiting,
      manuallyPaused: false,
      command: prev.manuallyPaused ? 'resume' : 'none',
      badgeLabel: isWaiting ? '等你跟上' : isSlowing ? '慢速领路' : '领路中',
      tone: isWaiting ? 'warn' : isSlowing ? 'accent' : 'safe',
      narrationCue: null,
    };
  }

  // Exceeded pause threshold -> stop and wait for companion.
  if (distanceM > config.pauseDistanceM) {
    const newlyPaused = prev.phase !== 'waiting_companion';
    return {
      mode: 'escort',
      phase: 'waiting_companion',
      companionDistanceM: distanceM,
      distanceRatio,
      targetSpeedMps: 0,
      pausedForCompanion: true,
      manuallyPaused: false,
      command: newlyPaused ? 'pause' : 'none',
      badgeLabel: '等你跟上',
      tone: 'warn',
      narrationCue: newlyPaused ? '我在这里等你' : null,
    };
  }

  // While waiting for companion, keep waiting until companion catches up <= resumeDistanceM (hysteresis).
  if (prev.phase === 'waiting_companion') {
    if (distanceM <= config.resumeDistanceM) {
      return {
        mode: 'escort',
        phase: 'leading',
        companionDistanceM: distanceM,
        distanceRatio,
        targetSpeedMps: config.normalSpeedMps,
        pausedForCompanion: false,
        manuallyPaused: false,
        command: 'resume',
        badgeLabel: '领路中',
        tone: 'safe',
        narrationCue: '继续前进',
      };
    }
    return {
      mode: 'escort',
      phase: 'waiting_companion',
      companionDistanceM: distanceM,
      distanceRatio,
      targetSpeedMps: 0,
      pausedForCompanion: true,
      manuallyPaused: false,
      command: 'none',
      badgeLabel: '等你跟上',
      tone: 'warn',
      narrationCue: null,
    };
  }

  // Lagged into slow zone (2.0m .. 3.2m].
  if (distanceM > config.slowDistanceM) {
    const command: EscortPacingCommand = prev.manuallyPaused
      ? 'resume'
      : prev.phase !== 'slowing'
        ? 'slow'
        : 'none';
    return {
      mode: 'escort',
      phase: 'slowing',
      companionDistanceM: distanceM,
      distanceRatio,
      targetSpeedMps: config.slowSpeedMps,
      pausedForCompanion: false,
      manuallyPaused: false,
      command,
      badgeLabel: '慢速领路',
      tone: 'accent',
      narrationCue: null,
    };
  }

  // Close enough <= resumeDistanceM -> full escort pace.
  if (distanceM <= config.resumeDistanceM) {
    const command: EscortPacingCommand = prev.manuallyPaused
      ? 'resume'
      : prev.phase === 'slowing'
        ? 'normal_speed'
        : 'none';
    return {
      mode: 'escort',
      phase: 'leading',
      companionDistanceM: distanceM,
      distanceRatio,
      targetSpeedMps: config.normalSpeedMps,
      pausedForCompanion: false,
      manuallyPaused: false,
      command,
      badgeLabel: '领路中',
      tone: 'safe',
      narrationCue: null,
    };
  }

  // Hysteresis deadband (resumeDistanceM < distanceM <= slowDistanceM): hold current pacing speed.
  const staySlow = prev.phase === 'slowing';
  return {
    mode: 'escort',
    phase: staySlow ? 'slowing' : 'leading',
    companionDistanceM: distanceM,
    distanceRatio,
    targetSpeedMps: staySlow ? config.slowSpeedMps : config.normalSpeedMps,
    pausedForCompanion: false,
    manuallyPaused: false,
    command: prev.manuallyPaused ? 'resume' : 'none',
    badgeLabel: staySlow ? '慢速领路' : '领路中',
    tone: staySlow ? 'accent' : 'safe',
    narrationCue: null,
  };
}

export function createInitialSocialYieldState(): SocialYieldState {
  return {
    active: false,
    phase: 'clear',
    badgeLabel: null,
    detailLabel: null,
    speedLimitMps: null,
    lateralBiasM: 0,
    pedestrianDistanceM: null,
    corridorWidthM: null,
    holdBlockageGate: false,
    narrationText: null,
    lastNarrationMs: null,
  };
}

export function stepSocialYieldState(
  prev: SocialYieldState,
  observation: SocialYieldObservation,
  config: SocialYieldConfig = DEFAULT_SOCIAL_YIELD_CONFIG,
): SocialYieldState {
  const nowMs = finiteNumber(observation.nowMs) ?? Date.now();
  const pedDist = finiteNumber(observation.pedestrianDistanceM);
  const corridorWidth = finiteNumber(observation.corridorWidthM);
  const oncoming = observation.pedestrianOncoming !== false;

  const hasThreatNow =
    observation.pedestrianDetected &&
    oncoming &&
    pedDist !== null &&
    pedDist >= 0 &&
    corridorWidth !== null &&
    corridorWidth > 0;

  let shouldYield = false;
  if (hasThreatNow) {
    if (prev.active) {
      shouldYield =
        pedDist < config.pedestrianClearDistanceM && corridorWidth < config.corridorClearWidthM;
    } else {
      shouldYield =
        pedDist < config.pedestrianEngageDistanceM && corridorWidth < config.corridorNarrowWidthM;
    }
  }

  if (!shouldYield || corridorWidth === null || pedDist === null) {
    return {
      active: false,
      phase: 'clear',
      badgeLabel: null,
      detailLabel: null,
      speedLimitMps: null,
      lateralBiasM: 0,
      pedestrianDistanceM: pedDist,
      corridorWidthM: corridorWidth,
      holdBlockageGate: false,
      narrationText: null,
      lastNarrationMs: prev.lastNarrationMs,
    };
  }

  const isStopYield = corridorWidth < config.corridorStopWidthM;
  const phase: SocialYieldPhase = isStopYield ? 'yield_stop' : 'yield_right';
  const cooldownElapsed =
    prev.lastNarrationMs === null || nowMs - prev.lastNarrationMs >= config.narrationCooldownMs;
  const emitNarration = !prev.active && cooldownElapsed;

  return {
    active: true,
    phase,
    badgeLabel: '礼让行人',
    detailLabel: isStopYield ? '靠右让行' : '靠右慢行',
    speedLimitMps: isStopYield ? 0 : config.yieldSpeedLimitMps,
    lateralBiasM: config.rightWallOffsetM,
    pedestrianDistanceM: Math.round(pedDist * 100) / 100,
    corridorWidthM: Math.round(corridorWidth * 100) / 100,
    holdBlockageGate: true,
    narrationText: emitNarration ? '请您先通过' : null,
    lastNarrationMs: emitNarration ? nowMs : prev.lastNarrationMs,
  };
}

export function parseSocialYieldPayload(
  payload: unknown,
  config: SocialYieldConfig = DEFAULT_SOCIAL_YIELD_CONFIG,
): SocialYieldState {
  if (typeof payload === 'boolean') {
    if (!payload) return createInitialSocialYieldState();
    return {
      active: true,
      phase: 'yield_right',
      badgeLabel: '礼让行人',
      detailLabel: '靠右慢行',
      speedLimitMps: config.yieldSpeedLimitMps,
      lateralBiasM: config.rightWallOffsetM,
      pedestrianDistanceM: null,
      corridorWidthM: null,
      holdBlockageGate: true,
      narrationText: null,
      lastNarrationMs: null,
    };
  }

  const rec = asRecord(payload);
  if (!rec) return createInitialSocialYieldState();

  const active = Boolean(rec.active ?? rec.social_yield ?? rec.yielding);
  if (!active) return createInitialSocialYieldState();

  const corridorWidthM = finiteNumber(rec.corridor_width_m ?? rec.corridorWidthM);
  const pedestrianDistanceM = finiteNumber(rec.pedestrian_distance_m ?? rec.pedestrianDistanceM);
  const rawPhase = nonEmptyString(rec.phase ?? rec.mode);
  const isStop =
    rawPhase === 'yield_stop' ||
    rawPhase === 'stop' ||
    (corridorWidthM !== null && corridorWidthM < config.corridorStopWidthM);

  const speedLimitMps =
    finiteNumber(rec.speed_limit_mps ?? rec.speedLimitMps) ??
    (isStop ? 0 : config.yieldSpeedLimitMps);
  const lateralBiasM =
    finiteNumber(rec.lateral_bias_m ?? rec.lateralBiasM) ?? config.rightWallOffsetM;

  return {
    active: true,
    phase: isStop ? 'yield_stop' : 'yield_right',
    badgeLabel: '礼让行人',
    detailLabel: isStop ? '靠右让行' : '靠右慢行',
    speedLimitMps,
    lateralBiasM,
    pedestrianDistanceM,
    corridorWidthM,
    holdBlockageGate: rec.hold_blockage_gate !== false,
    narrationText: nonEmptyString(rec.narration ?? rec.narration_text ?? rec.cue),
    lastNarrationMs: null,
  };
}

function normalizeGuideStage(raw: unknown, pausedForCompanion: boolean): GuideStage {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'clarifying' || s === 'needs_clarification') return 'clarifying';
  if (s === 'searching') return 'searching';
  if (s === 'paused_waiting_companion' || pausedForCompanion) return 'paused_waiting_companion';
  if (s === 'paused' || s === 'paused_manual') return 'paused_manual';
  if (s === 'escorting' || s === 'leading' || s === 'guiding' || s === 'active') return 'escorting';
  if (s === 'arrived' || s === 'succeeded') return 'arrived';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'failed') return 'failed';
  return 'idle';
}

export function parseGuideStatusPayload(payload: unknown): SemanticGuideStatusSnapshot | null {
  const root = asRecord(payload);
  if (!root) return null;
  const stateRec = asRecord(root.guide ?? root.state) ?? root;

  const mode: GuideMode = stateRec.mode === 'direct' ? 'direct' : 'escort';
  const pausedForCompanion = Boolean(
    stateRec.paused_for_companion ?? stateRec.pausedForCompanion,
  );
  const stage = normalizeGuideStage(stateRec.stage ?? stateRec.status, pausedForCompanion);
  const manuallyPaused = stage === 'paused_manual' || Boolean(stateRec.manually_paused);

  const tripId = nonEmptyString(stateRec.trip_id ?? stateRec.tripId);
  const anchor = parseAnchorSummary(stateRec.anchor);
  const destinationLabel =
    nonEmptyString(stateRec.destination_label ?? stateRec.destinationLabel) ??
    anchor?.label ??
    nonEmptyString(stateRec.destination) ??
    '';

  const rawWaypoints = Array.isArray(stateRec.waypoints) ? stateRec.waypoints : [];
  const waypoints = rawWaypoints
    .map((item, idx) => parseWaypointItem(item, idx))
    .filter((item): item is GuideWaypointSummary => item !== null);

  const clarification = parseGuideClarificationPayload(stateRec, destinationLabel, tripId);
  const rawSocial = stateRec.social_yield ?? stateRec.socialYield;
  const socialYield = parseSocialYieldPayload(rawSocial);

  const active =
    stage === 'clarifying' ||
    stage === 'searching' ||
    stage === 'escorting' ||
    stage === 'paused_waiting_companion' ||
    stage === 'paused_manual' ||
    stage === 'arrived';

  return {
    active,
    tripId,
    stage: clarification ? 'clarifying' : stage,
    mode,
    destinationLabel,
    activeRoom: nonEmptyString(stateRec.active_room ?? stateRec.activeRoom),
    remainingDistanceM: finiteNumber(
      stateRec.remaining_distance_m ?? stateRec.remainingDistanceM,
    ),
    companionDistanceM: finiteNumber(
      stateRec.companion_distance_m ?? stateRec.companionDistanceM,
    ),
    pausedForCompanion,
    manuallyPaused,
    speedLimitMps: finiteNumber(stateRec.speed_limit_mps ?? stateRec.speedLimitMps),
    latestNarration: nonEmptyString(stateRec.latest_narration ?? stateRec.latestNarration),
    completedWaypoints: Math.max(
      0,
      Math.round(finiteNumber(stateRec.completed_waypoints ?? stateRec.completedWaypoints) ?? 0),
    ),
    totalWaypoints: waypoints.length,
    waypoints,
    anchor,
    clarification,
    socialYield,
  };
}

export function parseGuideSseUpdate(payload: unknown): SemanticGuideStatusSnapshot | null {
  const root = asRecord(payload);
  if (!root) return null;
  const inner = asRecord(root.payload ?? root.data) ?? root;
  return parseGuideStatusPayload(inner);
}

export async function fetchSemanticGuideStatus(
  origin: string,
  options?: SemanticGuideRequestOptions,
): Promise<SemanticGuideStatusResult> {
  const cleanOrigin = normalizeOrigin(origin);
  if (!cleanOrigin) {
    return {
      ok: false,
      supported: false,
      degraded: true,
      status: 0,
      snapshot: null,
      message: '导览未连接',
    };
  }

  try {
    const res = await sendGuideRequest('GET', `${cleanOrigin}/api/v1/guide/status`, null, 3_500, options);
    if (isUnsupportedStatus(res.status)) {
      return {
        ok: false,
        supported: false,
        degraded: true,
        status: res.status,
        snapshot: null,
        message: '导览未就绪',
      };
    }
    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false,
        supported: true,
        degraded: true,
        status: res.status,
        snapshot: null,
        message: '状态读取失败',
      };
    }
    const parsed = parseJsonObject(res.body);
    const snapshot = parseGuideStatusPayload(parsed);
    return {
      ok: true,
      supported: true,
      degraded: false,
      status: res.status,
      snapshot,
      message: snapshot?.active ? '导览同步中' : '导览空闲',
    };
  } catch {
    return {
      ok: false,
      supported: false,
      degraded: true,
      status: 0,
      snapshot: null,
      message: '导览未连接',
    };
  }
}

export type SemanticGuideBarInput = Readonly<{
  destinationLabel?: string | null;
  remainingDistanceM?: number | null;
  stage?: GuideStage | null;
  pacing?: EscortPacingState | null;
  clarification?: GuideClarificationPrompt | null;
  socialYield?: SocialYieldState | null;
  config?: EscortPacingConfig;
}>;

export function buildSemanticGuideBarViewModel(
  input: SemanticGuideBarInput,
): SemanticGuideBarViewModel {
  const cfg = input.config ?? DEFAULT_ESCORT_PACING_CONFIG;
  const clarification =
    input.clarification && input.clarification.candidates.length > 0 ? input.clarification : null;
  const socialYield = input.socialYield?.active ? input.socialYield : null;

  const pacing = input.pacing ?? null;
  const stage: GuideStage =
    input.stage ??
    (clarification
      ? 'clarifying'
      : pacing
        ? pacing.phase === 'arrived'
          ? 'arrived'
          : pacing.phase === 'waiting_companion'
            ? 'paused_waiting_companion'
            : pacing.phase === 'paused_manual'
              ? 'paused_manual'
              : 'escorting'
        : 'idle');

  const showBottomBar =
    stage === 'escorting' ||
    stage === 'searching' ||
    stage === 'paused_waiting_companion' ||
    stage === 'paused_manual' ||
    stage === 'arrived';

  const mode: GuideMode = pacing?.mode ?? 'escort';
  const isArrived = stage === 'arrived' || pacing?.phase === 'arrived';
  const isPaused =
    stage === 'paused_manual' ||
    stage === 'paused_waiting_companion' ||
    Boolean(pacing?.manuallyPaused) ||
    Boolean(pacing?.pausedForCompanion);

  const statusLabel = isArrived
    ? '已到达'
    : stage === 'searching'
      ? '搜寻中'
      : pacing?.badgeLabel ??
        (stage === 'paused_waiting_companion'
          ? '等你跟上'
          : stage === 'paused_manual'
            ? '已暂停'
            : mode === 'direct'
              ? '直达中'
              : '领路中');

  const tone: EscortPacingTone = isArrived
    ? 'safe'
    : pacing?.tone ??
      (stage === 'paused_waiting_companion' || stage === 'paused_manual'
        ? 'warn'
        : mode === 'direct'
          ? 'accent'
          : 'safe');

  const cleanDest = (input.destinationLabel ?? '').trim();
  const distCompact = formatDistanceCompact(input.remainingDistanceM);

  let headline = statusLabel;
  if (isArrived && cleanDest) {
    headline = `${statusLabel} · ${cleanDest}`;
  } else if (cleanDest && distCompact) {
    headline = `${statusLabel} · 距${cleanDest} ${distCompact}`;
  } else if (cleanDest) {
    headline = `${statusLabel} · ${cleanDest}`;
  } else if (distCompact) {
    headline = `${statusLabel} · ${distCompact}`;
  }

  const maxDisplay = Math.max(cfg.pauseDistanceM, cfg.maxDisplayDistanceM, 0.1);
  const companionDistanceM = pacing?.companionDistanceM ?? null;
  const companionDistCompact = formatDistanceCompact(companionDistanceM);
  const showCompanionBar = showBottomBar && !isArrived && mode === 'escort';
  const companionTone: EscortPacingTone =
    pacing?.phase === 'waiting_companion'
      ? 'warn'
      : pacing?.phase === 'slowing'
        ? 'accent'
        : 'safe';
  const companionLabel =
    pacing?.phase === 'waiting_companion' && companionDistCompact
      ? `等你跟上 · ${companionDistCompact}`
      : companionDistCompact
        ? `随行 ${companionDistCompact}`
        : '随行中';

  const visible = Boolean(clarification || showBottomBar || socialYield);

  return {
    visible,
    showClarification: Boolean(clarification),
    clarification,
    showBottomBar,
    headline,
    statusLabel,
    tone,
    isPaused,
    isArrived,
    mode,
    showCompanionBar,
    companionLabel,
    companionRatio: pacing?.distanceRatio ?? 0,
    companionTone,
    slowThresholdRatio: clamp(cfg.slowDistanceM / maxDisplay, 0, 1),
    pauseThresholdRatio: clamp(cfg.pauseDistanceM / maxDisplay, 0, 1),
    pauseButtonLabel: isPaused ? '继续' : '暂停',
    cancelButtonLabel: isArrived ? '关闭' : '取消',
    showSocialYield: Boolean(socialYield),
    socialYieldBadge: socialYield?.badgeLabel ?? null,
    socialYieldDetail: socialYield?.detailLabel ?? null,
    socialYieldNarration: socialYield?.narrationText ?? null,
  };
}
