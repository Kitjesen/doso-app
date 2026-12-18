/**
 * High-determinism Chinese voice navigation & robot control intent parser
 * with tiered safety gating, anti-false-trigger guards, and fuzzy target matching.
 */

export type VoiceIntentRisk = 'immediate_stop' | 'safe_query' | 'motion_confirm';

export type VoiceGateDecision =
  | 'execute_now'
  | 'require_confirm'
  | 'clarify_target'
  | 'reject';

export type VoiceGateReasonCode =
  | 'emergency_bypass'
  | 'safe_direct'
  | 'voice_motion_armed'
  | 'confirm_motion_required'
  | 'voice_disabled'
  | 'target_ambiguous'
  | 'target_not_found'
  | 'low_confidence'
  | 'wake_word_missing'
  | 'noise_or_chitchat'
  | 'negated_command'
  | 'unsupported';

export type VoiceNavTargetKind = 'room' | 'waypoint' | 'charger' | 'home' | 'poi';

export type VoiceNavTarget = Readonly<{
  id: string;
  name: string;
  aliases?: readonly string[];
  floor?: string;
  kind?: VoiceNavTargetKind;
  x?: number;
  y?: number;
  z?: number;
}>;

export type VoiceTargetMatchReason =
  | 'exact'
  | 'alias'
  | 'base_exact'
  | 'phonetic_fuzzy'
  | 'substring'
  | 'edit_fuzzy';

export type VoiceTargetMatch = Readonly<{
  target: VoiceNavTarget;
  score: number;
  matchedBy: string;
  reason: VoiceTargetMatchReason;
}>;

export type VoiceTargetMatchStatus =
  | 'matched'
  | 'ambiguous'
  | 'unmatched'
  | 'unresolved';

export type VoiceTargetResolution = Readonly<{
  query: string;
  normalizedQuery: string;
  status: VoiceTargetMatchStatus;
  matchedTarget: VoiceNavTarget | null;
  candidates: readonly VoiceTargetMatch[];
}>;

export type VoiceMissionScope = 'navigation' | 'patrol' | 'mission';
export type VoiceDisplayTheme = 'sunlight' | 'night';
export type VoicePostureAction = 'stand' | 'sit';
export type VoiceSpeedDirection = 'slower' | 'faster';
export type VoiceStatusTopic = 'battery' | 'location' | 'mission' | 'general';

export type VoiceNavIntent =
  | Readonly<{
      kind: 'emergency_stop';
      risk: 'immediate_stop';
      triggerPhrase: string;
    }>
  | Readonly<{
      kind: 'navigate_to_target';
      risk: 'motion_confirm';
      navigationStyle: 'go_to' | 'guide_me';
      targetQuery: string;
      matchStatus: VoiceTargetMatchStatus;
      matchedTarget: VoiceNavTarget | null;
      candidates: readonly VoiceTargetMatch[];
    }>
  | Readonly<{
      kind: 'pause_navigation';
      risk: 'safe_query';
      scope: VoiceMissionScope;
    }>
  | Readonly<{
      kind: 'resume_mission';
      risk: 'motion_confirm';
      scope: VoiceMissionScope;
    }>
  | Readonly<{
      kind: 'cancel_navigation';
      risk: 'safe_query';
      scope: VoiceMissionScope;
    }>
  | Readonly<{
      kind: 'return_home';
      risk: 'motion_confirm';
      mode: 'retrace' | 'origin';
    }>
  | Readonly<{
      kind: 'start_exploration';
      risk: 'motion_confirm';
    }>
  | Readonly<{
      kind: 'switch_display_theme';
      risk: 'safe_query';
      theme: VoiceDisplayTheme;
    }>
  | Readonly<{
      kind: 'posture_control';
      risk: 'motion_confirm';
      posture: VoicePostureAction;
    }>
  | Readonly<{
      kind: 'adjust_speed';
      risk: 'safe_query' | 'motion_confirm';
      direction: VoiceSpeedDirection;
      stepPercent: number;
    }>
  | Readonly<{
      kind: 'query_status';
      risk: 'safe_query';
      topic: VoiceStatusTopic;
    }>
  | Readonly<{
      kind: 'unknown';
      risk: 'safe_query';
    }>;

export type VoiceSafetyGateResult = Readonly<{
  risk: VoiceIntentRisk;
  decision: VoiceGateDecision;
  requiresConfirmation: boolean;
  reasonCode: VoiceGateReasonCode;
  uiLabel: string;
}>;

export type VoiceNavParseOptions = Readonly<{
  /** Master voice control toggle. When false, only immediate_stop is allowed. Default: true. */
  voiceControlEnabled?: boolean;
  /** Allow high-risk motion commands to execute directly without confirmation prompt. Default: false. */
  voiceMotionAutoExecute?: boolean;
  /** Require a wake word for non-emergency commands (always-on far-field mode). Default: false. */
  requireWakeWord?: boolean;
  /** Custom wake words. Defaults to DEFAULT_VOICE_WAKE_WORDS. */
  wakeWords?: readonly string[];
  /** Optional ASR recognition confidence in [0, 1]. */
  asrConfidence?: number;
  /** Minimum ASR confidence for standard commands. Default: 0.55. */
  minAsrConfidence?: number;
  /** Minimum ASR confidence to auto-execute motion commands when voiceMotionAutoExecute is true. Default: 0.80. */
  minMotionAutoConfidence?: number;
  /** Minimum ASR confidence for emergency stop bypass. Default: 0.30. */
  minEmergencyConfidence?: number;
  /** Saved waypoints and semantic rooms for fuzzy destination matching. */
  knownTargets?: readonly VoiceNavTarget[];
  /** Reject unknown destinations when knownTargets is supplied. Default: true. */
  requireKnownTarget?: boolean;
  /** Max normalized length for non-emergency commands to suppress long background speech. Default: 48. */
  maxUtteranceLength?: number;
}>;

export type VoiceNavParseResult = Readonly<{
  rawText: string;
  normalizedText: string;
  commandText: string;
  matched: boolean;
  risk: VoiceIntentRisk;
  intent: VoiceNavIntent;
  gate: VoiceSafetyGateResult;
  wakeWordDetected: boolean;
  wakeWord: string | null;
  confidence: number;
}>;

export type VoiceConfirmationReply = 'confirm' | 'cancel' | 'emergency_stop' | 'unknown';

export const DEFAULT_VOICE_WAKE_WORDS: readonly string[] = Object.freeze([
  '你好豆酥',
  '嗨豆酥',
  '嘿豆酥',
  '你好小豆',
  '嗨小豆',
  '嘿小豆',
  '你好机器狗',
  '你好小狗',
  '豆酥',
  '小豆',
  '灵途',
  '机器狗',
  '小狗',
  'doso',
]);

export const DEFAULT_MIN_ASR_CONFIDENCE = 0.55;
export const DEFAULT_MIN_MOTION_AUTO_CONFIDENCE = 0.8;
export const DEFAULT_MIN_EMERGENCY_CONFIDENCE = 0.3;
export const DEFAULT_MAX_UTTERANCE_LENGTH = 48;

const TARGET_MATCH_THRESHOLD = 0.62;
const TARGET_AMBIGUITY_GAP = 0.08;

/**
 * Compound words that contain "停" or "停车" but represent places/events rather than an emergency stop.
 */
const PROTECTED_STOP_COMPOUNDS: readonly string[] = Object.freeze([
  '停车场',
  '停车位',
  '停车库',
  '停车区',
  '停机坪',
  '停靠点',
  '停泊处',
  '停留',
  '停顿',
  '停电',
  '停水',
  '停业',
  '停课',
  '停工',
  '停办',
]);

/**
 * Curated Chinese ASR homophone / near-homophone folding map for fuzzy destination matching.
 * Maps commonly confused characters to a canonical representative.
 */
const ASR_CONFUSION_MAP: Readonly<Record<string, string>> = Object.freeze({
  装: '桩',
  庄: '桩',
  壮: '桩',
  是: '室',
  事: '室',
  市: '室',
  太: '台',
  态: '台',
  抬: '台',
  点: '电',
  店: '电',
  垫: '电',
  查: '茶',
  察: '茶',
  叉: '茶',
  睡: '水',
  税: '水',
  建: '间',
  见: '间',
  件: '间',
  体: '梯',
  提: '梯',
  踢: '梯',
  苦: '库',
  裤: '库',
  听: '厅',
  停: '厅',
  减: '检',
  简: '检',
  糖: '堂',
  唐: '堂',
  除: '厨',
  储: '厨',
  位: '卫',
  未: '卫',
  测: '厕',
  策: '厕',
  半: '办',
  伴: '办',
  工: '公',
  功: '公',
  时: '实',
  石: '实',
  研: '验',
  言: '验',
  法: '发',
  罚: '发',
  课: '客',
  刻: '客',
  修: '休',
  西: '息',
  稀: '息',
  闷: '门',
  扣: '口',
  冲: '充',
  钱: '前',
  签: '前',
  苍: '仓',
  舱: '仓',
  站: '展',
  达: '大',
  漏: '楼',
  曾: '层',
  城: '层',
  取: '区',
  曲: '区',
  汇: '会',
  惠: '会',
  意: '议',
  亿: '议',
  异: '议',
});

const CHINESE_NUMERALS: Readonly<Record<string, number>> = Object.freeze({
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
});

const EMERGENCY_TRIGGERS: readonly string[] = Object.freeze([
  '紧急停止',
  '紧急制动',
  '紧急刹车',
  '立刻停止',
  '立即停止',
  '马上停止',
  '赶紧停止',
  '急停',
  '立刻停下',
  '立即停下',
  '马上停下',
  '赶紧停下',
  '快点停下',
  '快停下',
  '立刻停',
  '立即停',
  '马上停',
  '赶紧停',
  '快点停',
  '快停',
  '停下来',
  '停停停',
  '停下',
  '停住',
  '别动了',
  '别动',
  '不要动',
  '别走了',
  '别走',
  '别跑了',
  '别跑',
  '站住',
  '刹住',
  '刹车',
  '停车',
  'e-stop',
  'estop',
  'stop',
]);

const EMERGENCY_NEGATION_RE =
  /(?:不要|别|不用|不必|千万别|先别|别给|不是让|不是要)(?:你)?(?:急停|紧急停止|停下|停下来|停住|停车|刹车|停)(?:了|啊|呀|吧)?$/;

const EMERGENCY_PAST_OR_QUESTION_RE =
  /(?:为什么|干嘛|干啥|怎么|咋|是不是|刚才|刚刚|上次|之前|已经|好像|听说|演示|测试).*?(?:急停|停下|停住|停了|刹车|停车)/;

const TASK_CANCEL_STOP_RE =
  /(?:停止|结束|终止|取消)(?:当前)?(?:导航|巡检|任务|探索|领路|导览|返航)/;

const PAUSE_COMMAND_RE =
  /^(?:先)?(?:暂停(?:当前)?(?:导航|巡检|任务|探索|前进|行走|导览|领路)?|暂停一下|先等(?:一下|一会|一会儿|等)|等一下|歇一下|休息一下)$/;

const CANCEL_COMMAND_RE =
  /^(?:(?:取消|结束|终止|停止)(?:当前)?(?:导航|巡检|任务|探索|领路|导览|返航|前往)|不去了|别去了|不用去了|算了不去了|放弃任务)$/;

const RESUME_COMMAND_RE =
  /^(?:(?:继续|恢复|接着|重新开始)(?:当前)?(?:巡检|导航|任务|探索|前进|行走|走|跑|导览|领路)|继续走|接着走|继续前进|恢复前行)$/;

const RETURN_HOME_RE =
  /^(?:原路返航|一键返航|自动返航|开始返航|启动返航|返航|原路返回|返回起点|回到起点|回起点|返回原点|回到原点|回原点|返回出发点|回到出发点)$/;

const EXPLORE_RE =
  /^(?:开始探索|自主探索|自由探索|启动探索|开启探索|去探索|探索一下|开始自主探索|开始建图|自动探索|探索模式)$/;

const SUNLIGHT_THEME_RE =
  /^(?:(?:切|切换|切到|切换到|换到|打开|开启|进入)(?:一下)?(?:户外)?(?:强光|阳光|高亮|白天|日光)(?:模式|主题)?|(?:户外)?(?:强光|阳光|高亮|白天)模式)$/;

const NIGHT_THEME_RE =
  /^(?:(?:切|切换|切到|切换到|换到|打开|开启|进入)(?:一下)?(?:夜间|暗黑|深色|黑夜|夜视)(?:模式|主题)?|(?:夜间|暗黑|深色|黑夜)模式)$/;

const STAND_POSTURE_RE =
  /^(?:站起来|站起|起立|站立|站好|起身|站直|站起来吧)$/;

const SIT_POSTURE_RE =
  /^(?:坐下|坐下来|坐好|趴下|趴下来|卧下|卧倒|蹲下|蹲下来|趴好)$/;

const SLOWER_SPEED_RE =
  /^(?:(?:走|跑|开|行进|前进|速度)?(?:慢一点|慢点|慢些|慢一些|放慢点|放慢一点|慢下来)|(?:减速|降速|放慢速度|降低速度|慢点走|慢一点走)|(?:太快了)?(?:慢一点|慢点|减速|降速))$/;

const FASTER_SPEED_RE =
  /^(?:(?:走|跑|开|行进|前进|速度)?(?:快一点|快点|快些|快一些|加快点|加快一点)|(?:加速|提速|加快速度|提高速度|快点走|快一点走)|(?:太慢了)?(?:快一点|快点|加速|提速))$/;

const NON_LOCOMOTION_SPEED_RE =
  /(?:说|讲|吃|喝|写|读|念|唱|看|打字|干活|收拾|下班|回家|睡觉|走路的人|车开)/;

const STATUS_BATTERY_RE =
  /^(?:(?:当前|现在|机器狗|小狗)?(?:电量(?:是多少|多少|还有多少|怎么样|剩多少|情况)?|还有多少电|剩多少电|剩余电量|查(?:一下|看)?电量|电池(?:状态|多少|电量)))$/;

const STATUS_LOCATION_RE =
  /^(?:(?:现在)?在哪(?:儿|里)?|你在哪(?:儿|里)?|当前位置|到哪(?:儿|里)?了|查(?:一下|看)?位置)$/;

const STATUS_MISSION_RE =
  /^(?:(?:当前)?(?:导航进度|巡检进度|任务进度|任务状态|还有多远|离目标(?:还有)?多远|还要多久|多久能到|查(?:一下|看)?(?:进度|任务)))$/;

const STATUS_GENERAL_RE =
  /^(?:当前状态|什么状态|机器狗状态|小狗状态|系统状态|机身温度|电机温度|温度多少|查(?:一下|看)?(?:状态|温度))$/;

const NEGATED_PREFIX_RE =
  /^(?:别|不要|不用|不必|千万别|先别|别给我|不要给我|不用再)(.+)$/;

const CONVERSATIONAL_SUBJECT_RE =
  /^(?:我(?:一会儿|一会|待会|待会儿|等下|等会|等会儿|马上|现在|打算|准备|要|想|昨天|刚才|刚刚|已经|刚|先|也|还得|得|先去|刚去)?|他|她|它|我们|他们|她们|大家|各位|你们|咱们|老板|同事|客户|昨天|今天|明天|刚才|刚刚|已经|听说|刚才有人|别人)(?:去|到|回|坐下|站起来|走|在|刚|说|问)/;

const NON_PLACE_DESTINATION_RE =
  /^(?:吃饭|睡觉|上班|下班|开会|看电影|玩|买菜|购物|逛街|遛弯|喝水|休息|干活|正题|时候|点了|医院看病|接人|拿快递|取快递|寄快递)$/;

const PURE_FILLER_RE =
  /^(?:嗯+|啊+|哦+|呃+|喂+|哈+|嗨+|嘿+|哎+|哎呀|哈哈+|呵呵|好的?|行|嗯嗯|那个|就是|然后|其实|所以|卧槽|我去|天哪|你好|哈喽|hello|hi)$/;

function toHalfWidth(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code === 0x3000) {
      out += ' ';
    } else if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0);
    } else {
      out += input[i] ?? '';
    }
  }
  return out;
}

function parseChineseInt(token: string): number | null {
  if (/^\d+$/.test(token)) {
    return Number.parseInt(token, 10);
  }
  if (token.length === 1) {
    const direct = CHINESE_NUMERALS[token];
    return direct === undefined ? null : direct;
  }
  if (token.includes('十')) {
    const parts = token.split('十');
    if (parts.length !== 2) return null;
    const tensChar = parts[0] ?? '';
    const onesChar = parts[1] ?? '';
    const tens = tensChar === '' ? 1 : (CHINESE_NUMERALS[tensChar] ?? null);
    const ones = onesChar === '' ? 0 : (CHINESE_NUMERALS[onesChar] ?? null);
    if (tens === null || ones === null) return null;
    return tens * 10 + ones;
  }
  return null;
}

/**
 * Normalizes raw ASR transcript text for deterministic matching.
 */
export function normalizeVoiceUtterance(rawText: string): string {
  const half = toHalfWidth(rawText ?? '').toLowerCase();
  return half
    .replace(/[，。！？、；：“”‘’"'`~·…—–\-_,.!?;:()\[\]{}<>《》【】/\\|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactSpaces(text: string): string {
  return text.replace(/\s+/g, '');
}

/**
 * Normalizes a destination or room name (floor tokens, numerals, spacing, fillers).
 */
export function normalizeTargetName(raw: string): string {
  let text = compactSpaces(normalizeVoiceUtterance(raw));
  if (!text) return '';

  // Basement floor forms: 地下一层 / 负一楼 / 负1层 / b1楼 / b1层 -> b1
  text = text.replace(/(?:地下|负)([一二三四五六七八九十\d]+)[楼层f]?/g, (_m, num: string) => {
    const parsed = parseChineseInt(num);
    return parsed !== null ? `b${parsed}` : _m;
  });
  text = text.replace(/b(\d+)[楼层f]/g, 'b$1');

  // Above-ground floor forms: 一楼 / 二层 / 2楼 / 2f -> 1f / 2f
  text = text.replace(/([一二三四五六七八九十\d]+)[楼层f]/g, (_m, num: string) => {
    const parsed = parseChineseInt(num);
    return parsed !== null ? `${parsed}f` : _m;
  });

  // Numbered identifiers: 一号 -> 1号
  text = text.replace(/([一二三四五六七八九十]+)号/g, (_m, num: string) => {
    const parsed = parseChineseInt(num);
    return parsed !== null ? `${parsed}号` : _m;
  });

  // Remove possessive "的" right after floor/zone/number qualifiers (e.g. "1f的会议室" -> "1f会议室")
  text = text.replace(/((?:b\d+|\d+f|[a-z0-9]+区|\d+号))的/g, '$1');

  return text;
}

function extractFloorTag(normalizedTarget: string): string | null {
  const basement = normalizedTarget.match(/b\d+/);
  if (basement) return basement[0];
  const above = normalizedTarget.match(/\d+f/);
  if (above) return above[0];
  return null;
}

function stripFloorTag(normalizedTarget: string): string {
  return normalizedTarget.replace(/(?:b\d+|\d+f)/g, '').trim();
}

function toAsrFolded(text: string): string {
  let out = '';
  for (const ch of text) {
    out += ASR_CONFUSION_MAP[ch] ?? ch;
  }
  return out;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const ca = a[i - 1];
    for (let j = 1; j <= n; j += 1) {
      const cost = ca === b[j - 1] ? 0 : 1;
      const del = (prev[j] ?? 0) + 1;
      const ins = (curr[j - 1] ?? 0) + 1;
      const sub = (prev[j - 1] ?? 0) + cost;
      curr[j] = Math.min(del, ins, sub);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[n] ?? Math.max(m, n);
}

function bigramDice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) {
    return a === b ? 1 : 0;
  }
  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const left = counts.get(bg) ?? 0;
    if (left > 0) {
      overlap += 1;
      counts.set(bg, left - 1);
    }
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

function scoreSingleName(
  normQuery: string,
  queryFloor: string | null,
  rawCandidate: string,
  targetFloor: string | null,
  isAlias: boolean,
): Readonly<{ score: number; reason: VoiceTargetMatchReason }> {
  const normCand = normalizeTargetName(rawCandidate);
  if (!normQuery || !normCand) {
    return { score: 0, reason: 'edit_fuzzy' };
  }

  const candFloor = extractFloorTag(normCand) ?? targetFloor;
  if (queryFloor && candFloor && queryFloor !== candFloor) {
    return { score: 0.2, reason: 'edit_fuzzy' };
  }

  if (normQuery === normCand) {
    return { score: isAlias ? 0.97 : 1.0, reason: isAlias ? 'alias' : 'exact' };
  }

  const baseQuery = stripFloorTag(normQuery);
  const baseCand = stripFloorTag(normCand);

  // If user omitted floor (e.g. "会议室"), match base name equally across floors so ambiguity surfaces cleanly.
  if (!queryFloor && baseQuery.length >= 2 && baseQuery === baseCand) {
    return { score: isAlias ? 0.89 : 0.9, reason: 'base_exact' };
  }

  const foldedQuery = toAsrFolded(normQuery);
  const foldedCand = toAsrFolded(normCand);
  if (foldedQuery === foldedCand) {
    return { score: isAlias ? 0.87 : 0.89, reason: 'phonetic_fuzzy' };
  }

  const foldedBaseQuery = toAsrFolded(baseQuery);
  const foldedBaseCand = toAsrFolded(baseCand);
  if (!queryFloor && foldedBaseQuery.length >= 2 && foldedBaseQuery === foldedBaseCand) {
    return { score: 0.84, reason: 'phonetic_fuzzy' };
  }

  // Substring containment (e.g. "充电桩" in "自动充电桩", or "研发实验室" containing "实验室")
  if (normQuery.length >= 2 && normCand.includes(normQuery)) {
    const ratio = normQuery.length / normCand.length;
    return { score: Number((0.74 + 0.14 * ratio).toFixed(4)), reason: 'substring' };
  }
  if (normCand.length >= 2 && normQuery.includes(normCand)) {
    const ratio = normCand.length / normQuery.length;
    return { score: Number((0.72 + 0.14 * ratio).toFixed(4)), reason: 'substring' };
  }

  // Floor-stripped containment when floor matches or query omitted floor
  if (baseQuery.length >= 2 && baseCand.length >= 2) {
    if (baseCand.includes(baseQuery)) {
      const ratio = baseQuery.length / baseCand.length;
      return { score: Number((0.72 + 0.14 * ratio).toFixed(4)), reason: 'substring' };
    }
    if (baseQuery.includes(baseCand)) {
      const ratio = baseCand.length / baseQuery.length;
      return { score: Number((0.7 + 0.14 * ratio).toFixed(4)), reason: 'substring' };
    }
  }

  // Phonetic substring containment
  if (foldedQuery.length >= 2 && foldedCand.includes(foldedQuery)) {
    const ratio = foldedQuery.length / foldedCand.length;
    return { score: Number((0.68 + 0.12 * ratio).toFixed(4)), reason: 'phonetic_fuzzy' };
  }
  if (foldedBaseQuery.length >= 2 && foldedBaseCand.includes(foldedBaseQuery)) {
    const ratio = foldedBaseQuery.length / foldedBaseCand.length;
    return { score: Number((0.66 + 0.12 * ratio).toFixed(4)), reason: 'phonetic_fuzzy' };
  }

  // Edit distance + bigram Dice similarity (exact & ASR-folded)
  const cmpQuery = queryFloor ? normQuery : baseQuery;
  const cmpCand = queryFloor ? normCand : baseCand;
  if (cmpQuery.length < 2 || cmpCand.length < 2) {
    return { score: 0, reason: 'edit_fuzzy' };
  }

  const maxLen = Math.max(cmpQuery.length, cmpCand.length);
  const rawEdit = 1 - levenshteinDistance(cmpQuery, cmpCand) / maxLen;
  const rawDice = bigramDice(cmpQuery, cmpCand);
  const rawSim = rawEdit * 0.65 + rawDice * 0.35;

  const fQ = toAsrFolded(cmpQuery);
  const fC = toAsrFolded(cmpCand);
  const foldedEdit = 1 - levenshteinDistance(fQ, fC) / Math.max(fQ.length, fC.length);
  const foldedDice = bigramDice(fQ, fC);
  const foldedSim = (foldedEdit * 0.65 + foldedDice * 0.35) * 0.94;

  if (foldedSim > rawSim) {
    return { score: Number(foldedSim.toFixed(4)), reason: 'phonetic_fuzzy' };
  }
  return { score: Number(rawSim.toFixed(4)), reason: 'edit_fuzzy' };
}

/**
 * Matches an extracted destination phrase against known saved waypoints and semantic rooms.
 */
export function matchVoiceNavTarget(
  query: string,
  targets: readonly VoiceNavTarget[],
): VoiceTargetResolution {
  const cleanedQuery = cleanExtractedTarget(query);
  const normQuery = normalizeTargetName(cleanedQuery);

  if (!normQuery) {
    return {
      query: cleanedQuery,
      normalizedQuery: '',
      status: 'unmatched',
      matchedTarget: null,
      candidates: [],
    };
  }

  const queryFloor = extractFloorTag(normQuery);
  const scored: VoiceTargetMatch[] = [];

  for (const target of targets) {
    const targetFloor = target.floor ? normalizeTargetName(target.floor) : null;
    const candidateNames: Array<{ label: string; isAlias: boolean }> = [
      { label: target.name, isAlias: false },
    ];

    if (targetFloor && !normalizeTargetName(target.name).includes(targetFloor)) {
      candidateNames.push({ label: `${target.floor}${target.name}`, isAlias: false });
    }

    if (target.aliases) {
      for (const alias of target.aliases) {
        candidateNames.push({ label: alias, isAlias: true });
        if (targetFloor && !normalizeTargetName(alias).includes(targetFloor)) {
          candidateNames.push({ label: `${target.floor}${alias}`, isAlias: true });
        }
      }
    }

    let bestScore = 0;
    let bestBy = target.name;
    let bestReason: VoiceTargetMatchReason = 'edit_fuzzy';

    for (const item of candidateNames) {
      const res = scoreSingleName(normQuery, queryFloor, item.label, targetFloor, item.isAlias);
      if (res.score > bestScore) {
        bestScore = res.score;
        bestBy = item.label;
        bestReason = res.reason;
      }
    }

    if (bestScore >= TARGET_MATCH_THRESHOLD) {
      scored.push({
        target,
        score: bestScore,
        matchedBy: bestBy,
        reason: bestReason,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.target.id.localeCompare(b.target.id));

  if (scored.length === 0) {
    return {
      query: cleanedQuery,
      normalizedQuery: normQuery,
      status: 'unmatched',
      matchedTarget: null,
      candidates: [],
    };
  }

  const top = scored[0]!;
  const runnerUp = scored[1];

  if (runnerUp && top.score - runnerUp.score <= TARGET_AMBIGUITY_GAP) {
    const closeCandidates = scored.filter((item) => top.score - item.score <= TARGET_AMBIGUITY_GAP);
    return {
      query: cleanedQuery,
      normalizedQuery: normQuery,
      status: 'ambiguous',
      matchedTarget: null,
      candidates: closeCandidates.slice(0, 4),
    };
  }

  return {
    query: cleanedQuery,
    normalizedQuery: normQuery,
    status: 'matched',
    matchedTarget: top.target,
    candidates: scored.slice(0, 4),
  };
}

function stripWakeWords(
  normalized: string,
  wakeWords: readonly string[],
): Readonly<{ wakeWordDetected: boolean; wakeWord: string | null; rest: string }> {
  const sorted = [...wakeWords]
    .map((w) => normalizeVoiceUtterance(w))
    .filter((w) => w.length > 0)
    .sort((a, b) => b.length - a.length);

  const compact = compactSpaces(normalized);
  for (const wake of sorted) {
    const compactWake = compactSpaces(wake);
    if (compact.startsWith(compactWake)) {
      const rest = compact.slice(compactWake.length).trim();
      return { wakeWordDetected: true, wakeWord: wake, rest };
    }
    if (compact.endsWith(compactWake) && compact.length > compactWake.length) {
      const rest = compact.slice(0, compact.length - compactWake.length).trim();
      return { wakeWordDetected: true, wakeWord: wake, rest };
    }
  }

  return { wakeWordDetected: false, wakeWord: null, rest: compact };
}

function stripPoliteWrappers(text: string): string {
  let out = text.trim();
  const leadingPatterns: readonly RegExp[] = [
    /^(?:请问|麻烦你|麻烦|请你|请|能不能|可不可以|可以|帮我把|帮我|给我|你帮我|你给我|你|现在|帮我先|先帮我)/,
    /^(?:麻烦|请|帮我|给我|把界面|把屏幕|把显示|把模式|把速度)/,
  ];
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false;
    for (const re of leadingPatterns) {
      const next = out.replace(re, '').trim();
      if (next !== out && next.length > 0) {
        out = next;
        changed = true;
      }
    }
    if (!changed) break;
  }

  const trailingPatterns: readonly RegExp[] = [
    /(?:好吗|行吗|可以吗|好不好|行不行|谢谢|谢谢你)$/,
    /(?:吧|啊|呀|呢|哦|哈|啦|呗)+$/,
  ];
  for (let pass = 0; pass < 2; pass += 1) {
    let changed = false;
    for (const re of trailingPatterns) {
      const next = out.replace(re, '').trim();
      if (next !== out && next.length > 0) {
        out = next;
        changed = true;
      }
    }
    if (!changed) break;
  }

  return out;
}

function cleanExtractedTarget(rawTarget: string): string {
  let out = compactSpaces(normalizeVoiceUtterance(rawTarget));
  out = out.replace(/^(?:一下|一趟|那个|这个|咱们的|我们的|公司的)/, '');
  out = out.replace(/(?:好吗|行吗|可以吗|谢谢|吧|啊|呀|呢|哦|哈|啦|呗)+$/, '');
  out = out.replace(/(?:那边|那里|那儿|这边|这里|这儿|里面|里边|里头|去|吧)+$/, '');
  out = out.replace(/(?:一下|一趟)$/, '');
  return out.trim();
}

function maskProtectedStopCompounds(text: string): string {
  let masked = text;
  for (const word of PROTECTED_STOP_COMPOUNDS) {
    if (masked.includes(word)) {
      masked = masked.split(word).join('□'.repeat(word.length));
    }
  }
  return masked;
}

function detectEmergencyStop(compactText: string, strippedText: string): string | null {
  if (!compactText) return null;

  // Mask non-stop nouns such as "停车场" before scanning emergency tokens.
  const maskedFull = maskProtectedStopCompounds(compactText);
  const maskedStripped = maskProtectedStopCompounds(strippedText);

  if (EMERGENCY_NEGATION_RE.test(maskedFull) || EMERGENCY_NEGATION_RE.test(maskedStripped)) {
    return null;
  }
  if (EMERGENCY_PAST_OR_QUESTION_RE.test(maskedFull)) {
    return null;
  }
  // Task cancellation ("停止导航" / "停止巡检") and pause ("暂停导航") are distinct from hard e-stop.
  if (TASK_CANCEL_STOP_RE.test(maskedFull) && !/(?:急停|紧急|立刻停|马上停|快停|别动)/.test(maskedFull)) {
    return null;
  }

  // Standalone single-character "停" / "停止"
  if (maskedStripped === '停' || maskedStripped === '停止' || maskedFull === '停' || maskedFull === '停止') {
    return maskedStripped || maskedFull;
  }

  for (const trigger of EMERGENCY_TRIGGERS) {
    if (/^[a-z-]+$/.test(trigger)) {
      // English triggers match as standalone token / suffix to avoid hitting substrings like "desktop"
      const wordRe = new RegExp(`(?:^|[^a-z])${trigger}(?:$|[^a-z])`, 'i');
      if (wordRe.test(maskedFull) || wordRe.test(maskedStripped)) {
        return trigger;
      }
      continue;
    }

    if (maskedFull.includes(trigger) || maskedStripped.includes(trigger)) {
      // Guard "暂停" from accidentally matching anything, though none of EMERGENCY_TRIGGERS is "暂停".
      return trigger;
    }
  }

  return null;
}

function detectMissionScope(text: string): VoiceMissionScope {
  if (text.includes('巡检')) return 'patrol';
  if (text.includes('导航') || text.includes('导览') || text.includes('领路')) return 'navigation';
  return 'mission';
}

function tryExtractNavigationIntent(
  text: string,
  options: VoiceNavParseOptions,
): Extract<VoiceNavIntent, { kind: 'navigate_to_target' }> | null {
  let navigationStyle: 'go_to' | 'guide_me' | null = null;
  let rawTarget = '';

  const guideMatch = text.match(
    /^(?:带我|领我|陪我|送我|带路|引路|领路)(?:去一下|到一下|回一下|去|到|前往|找一下|找|回|回到)?(.+)$/,
  );
  if (guideMatch && guideMatch[1]) {
    navigationStyle = 'guide_me';
    rawTarget = guideMatch[1];
  } else {
    const goMatch = text.match(
      /^(?:导航去|导航到|导航至|前往|走到|走去|跑去|跑到|移动到|移动去|开去|开到|回去|回到|去到|去一下|到一下|回一下|去|到|回)(.+)$/,
    );
    if (goMatch && goMatch[1]) {
      navigationStyle = 'go_to';
      rawTarget = goMatch[1];
    }
  }

  if (!navigationStyle) return null;

  const targetQuery = cleanExtractedTarget(rawTarget);
  if (!targetQuery || targetQuery.length > 20 || NON_PLACE_DESTINATION_RE.test(targetQuery)) {
    return null;
  }

  // Reject descriptive / past sentences like "去会议室开会了" or "去前台拿快递"
  if (/(?:开会|拿快递|取快递|寄快递|了$|过$|吗$|呢$)/.test(rawTarget) && !/(?:带我|领我)/.test(text)) {
    return null;
  }

  if (options.knownTargets !== undefined) {
    const resolution = matchVoiceNavTarget(targetQuery, options.knownTargets);
    return {
      kind: 'navigate_to_target',
      risk: 'motion_confirm',
      navigationStyle,
      targetQuery: resolution.query,
      matchStatus: resolution.status,
      matchedTarget: resolution.matchedTarget,
      candidates: resolution.candidates,
    };
  }

  return {
    kind: 'navigate_to_target',
    risk: 'motion_confirm',
    navigationStyle,
    targetQuery,
    matchStatus: 'unresolved',
    matchedTarget: null,
    candidates: [],
  };
}

/**
 * Formats a concise 2-6 character Chinese UI label strictly following zero-preachy UI copy rules.
 */
export function formatVoiceIntentShortLabel(
  intent: VoiceNavIntent,
  decision: VoiceGateDecision,
  reasonCode: VoiceGateReasonCode,
): string {
  if (decision === 'reject') {
    switch (reasonCode) {
      case 'voice_disabled':
        return '语音未开';
      case 'wake_word_missing':
        return '待唤醒';
      case 'low_confidence':
        return '请重说';
      case 'target_not_found':
        return '未找到点位';
      case 'negated_command':
        return '已忽略';
      default:
        return '未识别';
    }
  }

  switch (intent.kind) {
    case 'emergency_stop':
      return '立即急停';
    case 'navigate_to_target': {
      if (decision === 'clarify_target') return '选择目标';
      if (decision === 'require_confirm') return '确认前往';
      const targetName = intent.matchedTarget?.name ?? intent.targetQuery;
      const candidate = `前往${targetName}`;
      return candidate.length <= 6 ? candidate : '开始前往';
    }
    case 'pause_navigation':
      return intent.scope === 'patrol' ? '暂停巡检' : intent.scope === 'navigation' ? '暂停导航' : '暂停任务';
    case 'resume_mission':
      if (decision === 'require_confirm') return '确认继续';
      return intent.scope === 'patrol' ? '继续巡检' : intent.scope === 'navigation' ? '继续导航' : '继续任务';
    case 'cancel_navigation':
      return intent.scope === 'patrol' ? '取消巡检' : intent.scope === 'navigation' ? '取消导航' : '取消任务';
    case 'return_home':
      return decision === 'require_confirm' ? '确认返航' : '原路返航';
    case 'start_exploration':
      return decision === 'require_confirm' ? '确认探索' : '开始探索';
    case 'switch_display_theme':
      return intent.theme === 'sunlight' ? '强光模式' : '夜间模式';
    case 'posture_control':
      if (decision === 'require_confirm') {
        return intent.posture === 'stand' ? '确认站立' : '确认坐下';
      }
      return intent.posture === 'stand' ? '起身站立' : '原地坐下';
    case 'adjust_speed':
      if (intent.direction === 'slower') return '降低速度';
      return decision === 'require_confirm' ? '确认加速' : '提高速度';
    case 'query_status':
      switch (intent.topic) {
        case 'battery':
          return '电量查询';
        case 'location':
          return '位置查询';
        case 'mission':
          return '进度查询';
        default:
          return '状态查询';
      }
    case 'unknown':
      return '未识别';
  }
}

/**
 * Evaluates tiered safety gating for a parsed intent.
 */
export function evaluateVoiceSafetyGate(
  intent: VoiceNavIntent,
  options: VoiceNavParseOptions = {},
  context: Readonly<{ wakeWordDetected?: boolean }> = {},
): VoiceSafetyGateResult {
  const voiceControlEnabled = options.voiceControlEnabled ?? true;
  const voiceMotionAutoExecute = options.voiceMotionAutoExecute ?? false;
  const requireWakeWord = options.requireWakeWord ?? false;
  const minAsrConfidence = options.minAsrConfidence ?? DEFAULT_MIN_ASR_CONFIDENCE;
  const minMotionAutoConfidence = options.minMotionAutoConfidence ?? DEFAULT_MIN_MOTION_AUTO_CONFIDENCE;
  const minEmergencyConfidence = options.minEmergencyConfidence ?? DEFAULT_MIN_EMERGENCY_CONFIDENCE;
  const asrConfidence = options.asrConfidence;
  const requireKnownTarget = options.requireKnownTarget ?? true;

  // Priority 0: Emergency stop bypasses UI switches, wake words, and confirmation dialogs.
  if (intent.kind === 'emergency_stop') {
    if (asrConfidence !== undefined && asrConfidence < minEmergencyConfidence) {
      return {
        risk: 'immediate_stop',
        decision: 'reject',
        requiresConfirmation: false,
        reasonCode: 'low_confidence',
        uiLabel: '请重说',
      };
    }
    return {
      risk: 'immediate_stop',
      decision: 'execute_now',
      requiresConfirmation: false,
      reasonCode: 'emergency_bypass',
      uiLabel: '立即急停',
    };
  }

  if (intent.kind === 'unknown') {
    return {
      risk: 'safe_query',
      decision: 'reject',
      requiresConfirmation: false,
      reasonCode: 'noise_or_chitchat',
      uiLabel: '未识别',
    };
  }

  if (!voiceControlEnabled) {
    return {
      risk: intent.risk,
      decision: 'reject',
      requiresConfirmation: false,
      reasonCode: 'voice_disabled',
      uiLabel: '语音未开',
    };
  }

  if (requireWakeWord && !context.wakeWordDetected) {
    return {
      risk: intent.risk,
      decision: 'reject',
      requiresConfirmation: false,
      reasonCode: 'wake_word_missing',
      uiLabel: '待唤醒',
    };
  }

  if (asrConfidence !== undefined && asrConfidence < minAsrConfidence) {
    return {
      risk: intent.risk,
      decision: 'reject',
      requiresConfirmation: false,
      reasonCode: 'low_confidence',
      uiLabel: '请重说',
    };
  }

  // Destination-specific resolution gates
  if (intent.kind === 'navigate_to_target') {
    if (intent.matchStatus === 'ambiguous') {
      return {
        risk: 'motion_confirm',
        decision: 'clarify_target',
        requiresConfirmation: true,
        reasonCode: 'target_ambiguous',
        uiLabel: '选择目标',
      };
    }
    if (intent.matchStatus === 'unmatched' && requireKnownTarget) {
      return {
        risk: 'motion_confirm',
        decision: 'reject',
        requiresConfirmation: false,
        reasonCode: 'target_not_found',
        uiLabel: '未找到点位',
      };
    }
  }

  if (intent.risk === 'safe_query') {
    return {
      risk: 'safe_query',
      decision: 'execute_now',
      requiresConfirmation: false,
      reasonCode: 'safe_direct',
      uiLabel: formatVoiceIntentShortLabel(intent, 'execute_now', 'safe_direct'),
    };
  }

  // High-risk motion command: auto-execute only when explicitly armed AND ASR confidence is high.
  const confidenceEnoughForAuto =
    asrConfidence === undefined || asrConfidence >= minMotionAutoConfidence;

  if (voiceMotionAutoExecute && confidenceEnoughForAuto) {
    return {
      risk: 'motion_confirm',
      decision: 'execute_now',
      requiresConfirmation: false,
      reasonCode: 'voice_motion_armed',
      uiLabel: formatVoiceIntentShortLabel(intent, 'execute_now', 'voice_motion_armed'),
    };
  }

  return {
    risk: 'motion_confirm',
    decision: 'require_confirm',
    requiresConfirmation: true,
    reasonCode: 'confirm_motion_required',
    uiLabel: formatVoiceIntentShortLabel(intent, 'require_confirm', 'confirm_motion_required'),
  };
}

function buildRejectResult(
  rawText: string,
  normalizedText: string,
  commandText: string,
  wakeWordDetected: boolean,
  wakeWord: string | null,
  reasonCode: VoiceGateReasonCode,
  confidence: number,
): VoiceNavParseResult {
  const intent: VoiceNavIntent = { kind: 'unknown', risk: 'safe_query' };
  const uiLabel = formatVoiceIntentShortLabel(intent, 'reject', reasonCode);
  return {
    rawText,
    normalizedText,
    commandText,
    matched: false,
    risk: 'safe_query',
    intent,
    gate: {
      risk: 'safe_query',
      decision: 'reject',
      requiresConfirmation: false,
      reasonCode,
      uiLabel,
    },
    wakeWordDetected,
    wakeWord,
    confidence,
  };
}

function combineConfidence(parserConfidence: number, asrConfidence?: number): number {
  if (asrConfidence === undefined) return Number(parserConfidence.toFixed(4));
  const clampedAsr = Math.max(0, Math.min(1, asrConfidence));
  return Number((parserConfidence * clampedAsr).toFixed(4));
}

/**
 * Parses a Chinese voice transcript into a structured navigation/control intent
 * with deterministic safety gating and anti-false-trigger protection.
 */
export function parseVoiceNavIntent(
  rawText: string,
  options: VoiceNavParseOptions = {},
): VoiceNavParseResult {
  const normalizedText = normalizeVoiceUtterance(rawText);
  const wakeWords = options.wakeWords ?? DEFAULT_VOICE_WAKE_WORDS;
  const maxLen = options.maxUtteranceLength ?? DEFAULT_MAX_UTTERANCE_LENGTH;

  if (!normalizedText) {
    return buildRejectResult(rawText, '', '', false, null, 'noise_or_chitchat', 0);
  }

  const { wakeWordDetected, wakeWord, rest } = stripWakeWords(normalizedText, wakeWords);
  const compactFull = compactSpaces(normalizedText);
  const commandText = stripPoliteWrappers(rest);

  // 1. Highest priority: Emergency Stop (runs before length/wake-word/switch guards)
  const emergencyTrigger = detectEmergencyStop(compactFull, commandText);
  if (emergencyTrigger !== null) {
    const intent: VoiceNavIntent = {
      kind: 'emergency_stop',
      risk: 'immediate_stop',
      triggerPhrase: emergencyTrigger,
    };
    const gate = evaluateVoiceSafetyGate(intent, options, { wakeWordDetected });
    return {
      rawText,
      normalizedText,
      commandText,
      matched: gate.decision !== 'reject',
      risk: 'immediate_stop',
      intent,
      gate,
      wakeWordDetected,
      wakeWord,
      confidence: combineConfidence(0.99, options.asrConfidence),
    };
  }

  // 2. Anti-noise & chitchat guards for non-emergency utterances
  if (!commandText || PURE_FILLER_RE.test(commandText)) {
    return buildRejectResult(
      rawText,
      normalizedText,
      commandText,
      wakeWordDetected,
      wakeWord,
      'noise_or_chitchat',
      0,
    );
  }

  if (compactFull.length > maxLen) {
    return buildRejectResult(
      rawText,
      normalizedText,
      commandText,
      wakeWordDetected,
      wakeWord,
      'noise_or_chitchat',
      0,
    );
  }

  // Check standalone cancel phrases like "别去了" / "不去了" BEFORE general negation rejection
  if (CANCEL_COMMAND_RE.test(commandText)) {
    const intent: VoiceNavIntent = {
      kind: 'cancel_navigation',
      risk: 'safe_query',
      scope: detectMissionScope(commandText),
    };
    const gate = evaluateVoiceSafetyGate(intent, options, { wakeWordDetected });
    return {
      rawText,
      normalizedText,
      commandText,
      matched: true,
      risk: intent.risk,
      intent,
      gate,
      wakeWordDetected,
      wakeWord,
      confidence: combineConfidence(0.95, options.asrConfidence),
    };
  }

  // Reject explicit negations ("别去会议室", "不要坐下", "别停", "不用返航", "别切夜间")
  if (NEGATED_PREFIX_RE.test(commandText) && !/^(?:别走太快|不要走太快)$/.test(commandText)) {
    return buildRejectResult(
      rawText,
      normalizedText,
      commandText,
      wakeWordDetected,
      wakeWord,
      'negated_command',
      0,
    );
  }

  // Reject third-party / self-narrative chitchat ("我等下去会议室", "他去充电桩了", "大家坐下开会")
  if (CONVERSATIONAL_SUBJECT_RE.test(rest) && !/(?:带我|领我|陪我|送我)/.test(rest)) {
    return buildRejectResult(
      rawText,
      normalizedText,
      commandText,
      wakeWordDetected,
      wakeWord,
      'noise_or_chitchat',
      0,
    );
  }

  // 3. Task, mode, theme, posture, speed & query intents
  let parsedIntent: VoiceNavIntent | null = null;
  let parserConfidence = 0.94;

  if (PAUSE_COMMAND_RE.test(commandText)) {
    parsedIntent = {
      kind: 'pause_navigation',
      risk: 'safe_query',
      scope: detectMissionScope(commandText),
    };
  } else if (RESUME_COMMAND_RE.test(commandText)) {
    parsedIntent = {
      kind: 'resume_mission',
      risk: 'motion_confirm',
      scope: detectMissionScope(commandText),
    };
  } else if (RETURN_HOME_RE.test(commandText)) {
    const mode = commandText.includes('原路') ? 'retrace' : 'origin';
    parsedIntent = {
      kind: 'return_home',
      risk: 'motion_confirm',
      mode,
    };
  } else if (EXPLORE_RE.test(commandText)) {
    parsedIntent = {
      kind: 'start_exploration',
      risk: 'motion_confirm',
    };
  } else if (SUNLIGHT_THEME_RE.test(commandText)) {
    parsedIntent = {
      kind: 'switch_display_theme',
      risk: 'safe_query',
      theme: 'sunlight',
    };
  } else if (NIGHT_THEME_RE.test(commandText)) {
    parsedIntent = {
      kind: 'switch_display_theme',
      risk: 'safe_query',
      theme: 'night',
    };
  } else if (STAND_POSTURE_RE.test(commandText)) {
    parsedIntent = {
      kind: 'posture_control',
      risk: 'motion_confirm',
      posture: 'stand',
    };
  } else if (SIT_POSTURE_RE.test(commandText)) {
    parsedIntent = {
      kind: 'posture_control',
      risk: 'motion_confirm',
      posture: 'sit',
    };
  } else if (
    !NON_LOCOMOTION_SPEED_RE.test(compactFull) &&
    (SLOWER_SPEED_RE.test(commandText) || /^(?:别走太快|不要走太快)$/.test(commandText))
  ) {
    parsedIntent = {
      kind: 'adjust_speed',
      risk: 'safe_query',
      direction: 'slower',
      stepPercent: -20,
    };
  } else if (!NON_LOCOMOTION_SPEED_RE.test(compactFull) && FASTER_SPEED_RE.test(commandText)) {
    parsedIntent = {
      kind: 'adjust_speed',
      risk: 'motion_confirm',
      direction: 'faster',
      stepPercent: 20,
    };
  } else if (STATUS_BATTERY_RE.test(commandText)) {
    parsedIntent = {
      kind: 'query_status',
      risk: 'safe_query',
      topic: 'battery',
    };
    parserConfidence = 0.92;
  } else if (STATUS_LOCATION_RE.test(commandText)) {
    parsedIntent = {
      kind: 'query_status',
      risk: 'safe_query',
      topic: 'location',
    };
    parserConfidence = 0.92;
  } else if (STATUS_MISSION_RE.test(commandText)) {
    parsedIntent = {
      kind: 'query_status',
      risk: 'safe_query',
      topic: 'mission',
    };
    parserConfidence = 0.92;
  } else if (STATUS_GENERAL_RE.test(commandText)) {
    parsedIntent = {
      kind: 'query_status',
      risk: 'safe_query',
      topic: 'general',
    };
    parserConfidence = 0.9;
  } else {
    // 4. Semantic / waypoint destination navigation
    const navIntent = tryExtractNavigationIntent(commandText, options);
    if (navIntent !== null) {
      parsedIntent = navIntent;
      parserConfidence =
        navIntent.matchStatus === 'matched'
          ? Math.max(0.75, navIntent.candidates[0]?.score ?? 0.85)
          : navIntent.matchStatus === 'ambiguous'
            ? 0.8
            : navIntent.matchStatus === 'unresolved'
              ? 0.86
              : 0.4;
    }
  }

  if (parsedIntent === null) {
    return buildRejectResult(
      rawText,
      normalizedText,
      commandText,
      wakeWordDetected,
      wakeWord,
      'noise_or_chitchat',
      0,
    );
  }

  const gate = evaluateVoiceSafetyGate(parsedIntent, options, { wakeWordDetected });
  return {
    rawText,
    normalizedText,
    commandText,
    matched: true,
    risk: parsedIntent.risk,
    intent: parsedIntent,
    gate,
    wakeWordDetected,
    wakeWord,
    confidence: combineConfidence(parserConfidence, options.asrConfidence),
  };
}

/**
 * Parses a short follow-up voice reply when a motion_confirm prompt is awaiting user confirmation.
 */
export function parseVoiceConfirmationReply(rawText: string): VoiceConfirmationReply {
  const normalized = normalizeVoiceUtterance(rawText);
  if (!normalized) return 'unknown';

  const compact = compactSpaces(normalized);
  const stripped = stripPoliteWrappers(compact);

  if (detectEmergencyStop(compact, stripped) !== null) {
    return 'emergency_stop';
  }
  const cancelRe = /^(?:取消|算了|不用了|不要了|别去了|不去了|否|不行|不确认|撤回)$/;
  if (cancelRe.test(compact) || cancelRe.test(stripped)) {
    return 'cancel';
  }
  const confirmCompactRe =
    /^(?:确认|确认执行|确定|好的|好|好吧|行|行吧|可以|执行|是的|对|走吧|去吧|好的走吧|好的去吧|出发|开始吧|没错|没问题)$/;
  const confirmStrippedRe =
    /^(?:确认|确认执行|确定|好的|好|行|可以|执行|是的|对|出发|开始|没错|没问题)$/;
  if (confirmCompactRe.test(compact) || confirmStrippedRe.test(stripped)) {
    return 'confirm';
  }
  return 'unknown';
}
