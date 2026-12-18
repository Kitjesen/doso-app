import type { ControlJointState, ControlRuntimeState } from './controlOperations';

/**
 * 4-level industrial fault severity inspired by DeepRobotics RobotErrorLevel,
 * mapped onto DOSO BrainStem + RobStride hardware semantics.
 */
export type RobotFaultLevel = 'minor' | 'major' | 'critical' | 'fatal';

export type RobotFaultDomain = 'joint' | 'power' | 'control' | 'recovery';

export type RobotFaultLevelMeta = Readonly<{
  level: RobotFaultLevel;
  label: string;
  rank: number;
  hudSeverity: 'warning' | 'critical';
}>;

export const ROBOT_FAULT_LEVEL_META: Readonly<Record<RobotFaultLevel, RobotFaultLevelMeta>> = Object.freeze({
  minor: Object.freeze({ level: 'minor', label: '预警', rank: 1, hudSeverity: 'warning' }),
  major: Object.freeze({ level: 'major', label: '重要', rank: 2, hudSeverity: 'warning' }),
  critical: Object.freeze({ level: 'critical', label: '紧急', rank: 3, hudSeverity: 'critical' }),
  fatal: Object.freeze({ level: 'fatal', label: '致命', rank: 4, hudSeverity: 'critical' }),
});

/**
 * RobStride compressed 8-bit error word emitted by BrainStem `build_motor_status`:
 * - 0x01 (bit 0): underVoltage
 * - 0x02 (bit 1): driverFault / phase overCurrent
 * - 0x04 (bit 2): overTemperature
 * - 0x08 (bit 3): magneticEncoderFault
 * - 0x10 (bit 4): stallOverload
 * - 0x20 (bit 5): uncalibrated
 * - 0x40 (bit 6): overVoltage (including deferred online OV)
 * - 0x80 (bit 7): hardwareIdFault / posInitFault / drvInitFault
 */
export type RobStrideFaultSpec = Readonly<{
  bit: number;
  code: string;
  title: string;
  remedy: string;
  domain: RobotFaultDomain;
  level: RobotFaultLevel;
  clearable: boolean;
}>;

export const ROBSTRIDE_FAULT_SPECS: readonly RobStrideFaultSpec[] = Object.freeze([
  Object.freeze({ bit: 0x08, code: 'motor-encoder', title: '磁编码器异常', remedy: '联系售后检修', domain: 'joint', level: 'fatal', clearable: false }),
  Object.freeze({ bit: 0x80, code: 'motor-driver-hw', title: '驱动器异常', remedy: '断电联系售后', domain: 'joint', level: 'fatal', clearable: false }),
  Object.freeze({ bit: 0x20, code: 'motor-uncalibrated', title: '电机未标定', remedy: '重新标定零位', domain: 'joint', level: 'fatal', clearable: false }),
  Object.freeze({ bit: 0x02, code: 'motor-overcurrent', title: '驱动过流', remedy: '降载重启', domain: 'joint', level: 'critical', clearable: true }),
  Object.freeze({ bit: 0x01, code: 'bus-undervoltage', title: '母线欠压', remedy: '停机及时充电', domain: 'power', level: 'critical', clearable: true }),
  Object.freeze({ bit: 0x04, code: 'motor-overtemp-hw', title: '电机过温保护', remedy: '停机静置降温', domain: 'joint', level: 'critical', clearable: false }),
  Object.freeze({ bit: 0x10, code: 'motor-stall', title: '堵转过载', remedy: '清除阻碍重启', domain: 'joint', level: 'critical', clearable: true }),
  Object.freeze({ bit: 0x40, code: 'bus-overvoltage', title: '母线过压', remedy: '减速平稳停机', domain: 'power', level: 'major', clearable: true }),
]);

/** Concise 4–8 char on-site remediation guidance indexed by fault code. */
export const ROBOT_FAULT_REMEDY_BY_CODE: Readonly<Record<string, string>> = Object.freeze({
  'motor-encoder': '联系售后检修',
  'motor-driver-hw': '断电联系售后',
  'motor-uncalibrated': '重新标定零位',
  'motor-overcurrent': '降载重启',
  'bus-undervoltage': '停机及时充电',
  'motor-overtemp-hw': '停机静置降温',
  'motor-stall': '清除阻碍重启',
  'motor-step-loss': '降速清障重启',
  'bus-overvoltage': '减速平稳停机',
  'joint-offline': '重启检查接线',
  'joint-fault-unknown': '断电联系售后',
  'joint-fault-generic': '停机检查重试',
  'joint-temp-protect': '停机降温',
  'joint-temp-warn': '降速注意散热',
  'robot-critical-fault': '立即停机检查',
  'control-session-error': '检查网络重连',
  'recovery-error': '清空周边重试',
});

export function getRobotFaultRemedy(code: string, level?: RobotFaultLevel): string {
  const mapped = ROBOT_FAULT_REMEDY_BY_CODE[code];
  if (mapped) return mapped;
  if (level === 'fatal') return '联系售后检修';
  if (level === 'critical') return '立即停机检查';
  return '降速检查状态';
}

export type RobotFaultItem = Readonly<{
  id: string;
  code: string;
  domain: RobotFaultDomain;
  level: RobotFaultLevel;
  levelLabel: string;
  severity: 'critical' | 'warning';
  title: string;
  detail: string;
  /** Concise 4–8 char field remediation action. */
  remedy: string;
  /** Bitmask over joints 0..15 (OR-merged across all joints sharing this fault). */
  componentMask: number;
  affectedLabels: readonly string[];
  clearable: boolean;
}>;

type JointAccumulator = {
  id: string;
  code: string;
  domain: RobotFaultDomain;
  level: RobotFaultLevel;
  title: string;
  remedy: string;
  clearable: boolean;
  hasUnencodableJoint: boolean;
  componentMask: number;
  labels: string[];
  jointIds: string[];
  singleDetail?: string;
  maxTempC?: number;
};

/** BrainStem `ClearMotorFaultRequest` encodes targeted joint IDs 0..15. */
export const MAX_CLEARABLE_JOINT_INDEX = 15;

export function parseEncodableJointIndex(jointId: string): number | null {
  if (!/^\d+$/.test(jointId.trim())) return null;
  const idx = Number.parseInt(jointId, 10);
  if (!Number.isInteger(idx) || idx < 0 || idx > MAX_CLEARABLE_JOINT_INDEX) return null;
  return idx;
}

function jointBit(jointId: string): number {
  const idx = parseEncodableJointIndex(jointId);
  if (idx === null) return 0;
  return 1 << idx;
}

export function formatAffectedJoints(labels: readonly string[]): string {
  if (labels.length === 0) return '';
  if (labels.length <= 4) return labels.join('、');
  return `${labels.slice(0, 2).join('、')}等 ${labels.length} 个关节`;
}

export function extractComponentIndices(componentMask: number): number[] {
  const out: number[] = [];
  if (!Number.isInteger(componentMask) || componentMask <= 0) return out;
  for (let bit = 0; bit < 31; bit += 1) {
    if ((componentMask & (1 << bit)) !== 0) out.push(bit);
  }
  return out;
}

function addToBucket(
  buckets: Map<string, JointAccumulator>,
  spec: {
    code: string;
    domain: RobotFaultDomain;
    level: RobotFaultLevel;
    title: string;
    remedy?: string;
    clearable: boolean;
    singleDetail?: string;
  },
  joint: ControlJointState,
  tempC?: number,
) {
  const existing = buckets.get(spec.code);
  const bit = jointBit(joint.id);
  const unencodable = bit === 0;
  if (existing) {
    existing.componentMask |= bit;
    if (unencodable) existing.hasUnencodableJoint = true;
    if (!existing.jointIds.includes(joint.id)) {
      existing.jointIds.push(joint.id);
      existing.labels.push(joint.label);
    }
    if (typeof tempC === 'number' && Number.isFinite(tempC)) {
      existing.maxTempC = existing.maxTempC === undefined ? tempC : Math.max(existing.maxTempC, tempC);
    }
    return;
  }
  buckets.set(spec.code, {
    id: spec.code,
    code: spec.code,
    domain: spec.domain,
    level: spec.level,
    title: spec.title,
    remedy: spec.remedy ?? getRobotFaultRemedy(spec.code, spec.level),
    clearable: spec.clearable,
    hasUnencodableJoint: unencodable,
    componentMask: bit,
    labels: [joint.label],
    jointIds: [joint.id],
    singleDetail: spec.singleDetail,
    ...(typeof tempC === 'number' && Number.isFinite(tempC) ? { maxTempC: tempC } : {}),
  });
}

function decodeJointErrorMask(errors: readonly number[]): { knownBits: number; hasUnknown: boolean } {
  let knownBits = 0;
  let hasUnknown = false;
  for (const raw of errors) {
    if (!Number.isInteger(raw) || raw <= 0) continue;
    if (raw <= 0xff) {
      knownBits |= raw;
    } else {
      // Do not interpret low 8 bits of unknown >0xff error codes without an explicit protocol mapping.
      hasUnknown = true;
    }
  }
  return { knownBits, hasUnknown };
}

function finalizeBucket(acc: JointAccumulator): RobotFaultItem {
  const meta = ROBOT_FAULT_LEVEL_META[acc.level];
  const count = acc.labels.length;

  // Offline joints keep concise single-joint title (`左前髋 离线`) and merge multi-joint offline into one item.
  if (acc.code === 'joint-offline') {
    if (count === 1) {
      return {
        id: `joint-offline-${acc.jointIds[0]}`,
        code: acc.code,
        domain: acc.domain,
        level: acc.level,
        levelLabel: meta.label,
        severity: meta.hudSeverity,
        title: `${acc.labels[0]} 离线`,
        detail: '检查关节连接',
        remedy: acc.remedy,
        componentMask: acc.componentMask,
        affectedLabels: [...acc.labels],
        clearable: false,
      };
    }
    return {
      id: 'joint-offline',
      code: acc.code,
      domain: acc.domain,
      level: acc.level,
      levelLabel: meta.label,
      severity: meta.hudSeverity,
      title: '关节离线',
      detail: formatAffectedJoints(acc.labels),
      remedy: acc.remedy,
      componentMask: acc.componentMask,
      affectedLabels: [...acc.labels],
      clearable: false,
    };
  }

  // Temperature warning / protection merged across joints while preserving `joint-temp-*` id prefix for HUD banner gating.
  if (acc.code === 'joint-temp-protect' || acc.code === 'joint-temp-warn') {
    const tempNote = typeof acc.maxTempC === 'number' ? `最高 ${Math.round(acc.maxTempC)}°C` : '';
    const jointsText = formatAffectedJoints(acc.labels);
    const detail = jointsText && tempNote ? `${jointsText} · ${tempNote}` : (jointsText || tempNote);
    return {
      id: count === 1 ? `joint-temp-${acc.jointIds[0]}` : acc.code,
      code: acc.code,
      domain: acc.domain,
      level: acc.level,
      levelLabel: meta.label,
      severity: meta.hudSeverity,
      title: acc.title,
      detail,
      remedy: acc.remedy,
      componentMask: acc.componentMask,
      affectedLabels: [...acc.labels],
      clearable: false,
    };
  }

  return {
    id: acc.code,
    code: acc.code,
    domain: acc.domain,
    level: acc.level,
    levelLabel: meta.label,
    severity: meta.hudSeverity,
    title: acc.title,
    detail: count > 0 ? formatAffectedJoints(acc.labels) : (acc.singleDetail ?? '检查关节状态'),
    remedy: acc.remedy,
    componentMask: acc.componentMask,
    affectedLabels: [...acc.labels],
    clearable: acc.clearable && !acc.hasUnencodableJoint,
  };
}

/**
 * Aggregates live robot telemetry into deduplicated, bitmask-merged 4-level fault entries.
 * - Multiple motors reporting the same fault code OR-merge into one entry via `componentMask`.
 * - Redundant generic "机器狗本体异常" shell is omitted whenever concrete joint faults exist.
 * - Sorted strictly by severity rank descending: fatal > critical > major > minor.
 */
export function aggregateRobotFaults({
  runtimeState,
  sessionError,
  recoveryError,
}: {
  runtimeState?: ControlRuntimeState;
  sessionError?: string | null;
  recoveryError?: string | null;
}): readonly RobotFaultItem[] {
  const buckets = new Map<string, JointAccumulator>();
  let hasSpecificMotorFault = false;
  let hasUnencodableJointFault = false;

  for (const joint of runtimeState?.joints ?? []) {
    if (joint.source !== 'device') continue;
    const isOffline = joint.online === false;
    const jointUnencodable = parseEncodableJointIndex(joint.id) === null;
    if (isOffline) {
      hasSpecificMotorFault = true;
      if (jointUnencodable) hasUnencodableJointFault = true;
      addToBucket(buckets, {
        code: 'joint-offline',
        domain: 'joint',
        level: 'critical',
        title: '关节离线',
        clearable: false,
      }, joint);
    }

    // Always decode hardware error bits even when a joint reports offline so a fatal fault bit
    // (0x08/0x20/0x80) on an offline motor is never masked behind a merely critical offline alert.
    const errors = joint.errors?.filter(code => Number.isInteger(code) && code > 0) ?? [];
    if (jointUnencodable && (errors.length > 0 || joint.fault === 'active')) {
      hasUnencodableJointFault = true;
    }
    const { knownBits, hasUnknown } = decodeJointErrorMask(errors);
    let matchedAnyBit = false;
    for (const spec of ROBSTRIDE_FAULT_SPECS) {
      if ((knownBits & spec.bit) !== 0) {
        matchedAnyBit = true;
        hasSpecificMotorFault = true;
        addToBucket(buckets, spec, joint);
      }
    }
    if (hasUnknown) {
      hasSpecificMotorFault = true;
      addToBucket(buckets, {
        code: 'joint-fault-unknown',
        domain: 'joint',
        level: 'critical',
        title: '未知电机故障',
        clearable: false,
      }, joint);
    } else if (!isOffline && joint.fault === 'active' && !matchedAnyBit) {
      hasSpecificMotorFault = true;
      addToBucket(buckets, {
        code: 'joint-fault-generic',
        domain: 'joint',
        level: 'critical',
        title: '关节故障',
        clearable: true,
      }, joint);
    }

    if (!isOffline && typeof joint.temperatureC === 'number' && Number.isFinite(joint.temperatureC) && joint.temperatureC >= 65) {
      const overheat = joint.temperatureC >= 75;
      // Avoid duplicating thermal protection when hardware 0x04 overtemp bit is already active on this joint.
      const hwOvertemp = (knownBits & 0x04) !== 0;
      if (!hwOvertemp) {
        addToBucket(buckets, {
          code: overheat ? 'joint-temp-protect' : 'joint-temp-warn',
          domain: 'joint',
          level: overheat ? 'critical' : 'minor',
          title: overheat ? '电机过热保护' : '电机温度预警',
          clearable: false,
        }, joint, joint.temperatureC);
      }
    }
  }

  const items: RobotFaultItem[] = Array.from(buckets.values()).map(finalizeBucket);

  // Emit the generic critical-fault fallback when BrainStem reports faultStatus='active' and
  // either no per-joint motor details exist OR none of the decoded faults reach critical/fatal
  // severity (prevents downgrading a device-level critical fault to warning).
  const hasCriticalOrFatalMotorFault = items.some(
    item => item.level === 'critical' || item.level === 'fatal',
  );
  if (runtimeState?.faultStatus === 'active' && (!hasSpecificMotorFault || !hasCriticalOrFatalMotorFault)) {
    const meta = ROBOT_FAULT_LEVEL_META.critical;
    items.push({
      id: 'robot-critical-fault',
      code: 'robot-critical-fault',
      domain: 'joint',
      level: 'critical',
      levelLabel: meta.label,
      severity: meta.hudSeverity,
      title: '本体故障',
      detail: runtimeState.faultSummary?.trim() || '检查关节状态或立即急停',
      remedy: getRobotFaultRemedy('robot-critical-fault', 'critical'),
      componentMask: 0,
      affectedLabels: [],
      clearable: !hasUnencodableJointFault,
    });
  }

  if (sessionError) {
    const meta = ROBOT_FAULT_LEVEL_META.minor;
    items.push({
      id: 'control-session-error',
      code: 'control-session-error',
      domain: 'control',
      level: 'minor',
      levelLabel: meta.label,
      severity: meta.hudSeverity,
      title: '连接异常',
      detail: sessionError,
      remedy: getRobotFaultRemedy('control-session-error', 'minor'),
      componentMask: 0,
      affectedLabels: [],
      clearable: false,
    });
  }

  if (recoveryError) {
    const meta = ROBOT_FAULT_LEVEL_META.major;
    items.push({
      id: 'recovery-error',
      code: 'recovery-error',
      domain: 'recovery',
      level: 'major',
      levelLabel: meta.label,
      severity: meta.hudSeverity,
      title: '恢复异常',
      detail: recoveryError,
      remedy: getRobotFaultRemedy('recovery-error', 'major'),
      componentMask: 0,
      affectedLabels: [],
      clearable: false,
    });
  }

  items.sort((a, b) => ROBOT_FAULT_LEVEL_META[b.level].rank - ROBOT_FAULT_LEVEL_META[a.level].rank);
  return items;
}

export function hasFatalRobotFault(faults: readonly Pick<RobotFaultItem, 'level'>[]): boolean {
  return faults.some(item => item.level === 'fatal');
}

export function hasClearableRobotFault(faults: readonly Pick<RobotFaultItem, 'clearable'>[]): boolean {
  return faults.some(item => item.clearable);
}

/** Critical and fatal faults must never disappear silently after closing a popup drawer. */
export function isUndismissableFaultLevel(level?: RobotFaultLevel | null): boolean {
  return level === 'fatal' || level === 'critical';
}

export function isMuteableWarningLevel(level?: RobotFaultLevel | null): boolean {
  return level === 'minor' || level === 'major';
}

export type FaultPersistentIndicatorSummary<T extends TrackedFaultInput = TrackedFaultInput> = Readonly<{
  showRedBadge: boolean;
  hasActiveCriticalUndismissable: boolean;
  hasFatal: boolean;
  criticalCount: number;
  undismissedCount: number;
  highestPersistentLevel: RobotFaultLevel | null;
  persistentCriticalFaults: readonly T[];
}>;

/**
 * Tracks dismissed faults by (deviceKey, code, componentMask, severityRank) so an ongoing fault
 * stays muted until it truly recovers on valid telemetry, while immediately re-alerting if the
 * fault spreads to a new joint or escalates in severity.
 */
type DismissRecord = { mask: number; rank: number | null };
type TrackedFaultInput = Pick<RobotFaultItem, 'code'> & Partial<Pick<RobotFaultItem, 'componentMask' | 'level'>>;

export function computeObservedDeviceJointMask(
  joints: readonly ControlJointState[] | undefined,
): number {
  let mask = 0;
  for (const joint of joints ?? []) {
    if (joint.source !== 'device') continue;
    const idx = parseEncodableJointIndex(joint.id);
    if (idx !== null) mask |= (1 << idx);
  }
  return mask;
}

export class FaultDismissTracker {
  private readonly dismissed = new Map<string, DismissRecord>();

  private keyFor(code: string, deviceKey: string): string {
    return `${deviceKey}::${code}`;
  }

  private rankOf(level?: RobotFaultLevel): number | null {
    return level ? ROBOT_FAULT_LEVEL_META[level].rank : null;
  }

  sync(
    activeFaults: readonly TrackedFaultInput[],
    options?: {
      telemetryValid?: boolean;
      jointTelemetryValid?: boolean;
      observedJointMask?: number;
      deviceKey?: string;
    },
  ): boolean {
    // Do not wipe dismissals during temporary telemetry loss/disconnects.
    if (options?.telemetryValid === false) return false;
    const deviceKey = options?.deviceKey ?? 'default';
    const prefix = `${deviceKey}::`;
    const activeByKey = new Map<string, number>();
    for (const item of activeFaults) {
      const k = this.keyFor(item.code, deviceKey);
      activeByKey.set(k, (activeByKey.get(k) ?? 0) | (item.componentMask ?? 0));
    }
    const observedMask = typeof options?.observedJointMask === 'number'
      ? options.observedJointMask
      : null;
    let changed = false;
    for (const [key, record] of Array.from(this.dismissed.entries())) {
      if (!key.startsWith(prefix)) continue;
      const activeMask = activeByKey.get(key);
      if (activeMask !== undefined) {
        // If per-joint observation mask is known, only prune bits for joints that were actually
        // observed AND are no longer reporting this fault (keep unobserved joints muted across
        // partial telemetry frames).
        if (record.mask !== 0 && observedMask !== null) {
          const clearedObserved = record.mask & observedMask & ~activeMask;
          if (clearedObserved !== 0) {
            const nextMask = record.mask & ~clearedObserved;
            if (nextMask === 0) this.dismissed.delete(key);
            else this.dismissed.set(key, { mask: nextMask, rank: record.rank });
            changed = true;
          }
        }
        continue;
      }
      // Do not wipe per-joint dismissals when motor telemetry temporarily drops out while the
      // control link stays connected.
      if (options?.jointTelemetryValid === false && record.mask !== 0) continue;
      if (record.mask !== 0 && observedMask !== null) {
        const remainingMask = record.mask & ~observedMask;
        if (remainingMask !== 0) {
          if (remainingMask !== record.mask) {
            this.dismissed.set(key, { mask: remainingMask, rank: record.rank });
            changed = true;
          }
          continue;
        }
      }
      this.dismissed.delete(key);
      changed = true;
    }
    return changed;
  }

  migrateDeviceKey(fromDeviceKey: string, toDeviceKey: string): boolean {
    if (!fromDeviceKey || !toDeviceKey || fromDeviceKey === toDeviceKey) return false;
    const fromPrefix = `${fromDeviceKey}::`;
    let moved = false;
    for (const [key, record] of Array.from(this.dismissed.entries())) {
      if (!key.startsWith(fromPrefix)) continue;
      const code = key.slice(fromPrefix.length);
      const nextKey = this.keyFor(code, toDeviceKey);
      const existing = this.dismissed.get(nextKey);
      const mergedRank = existing?.rank === null || existing?.rank === undefined
        ? record.rank
        : record.rank === null
          ? existing.rank
          : Math.max(existing.rank, record.rank);
      this.dismissed.set(nextKey, {
        mask: (existing?.mask ?? 0) | record.mask,
        rank: mergedRank,
      });
      this.dismissed.delete(key);
      moved = true;
    }
    return moved;
  }

  dismiss(
    code: string,
    componentMask = 0,
    level?: RobotFaultLevel,
    deviceKey = 'default',
    options?: { preserveCritical?: boolean },
  ): void {
    if (!code) return;
    if (options?.preserveCritical && isUndismissableFaultLevel(level)) return;
    const key = this.keyFor(code, deviceKey);
    const prev = this.dismissed.get(key);
    const nextRank = this.rankOf(level);
    const mergedRank = nextRank === null
      ? (prev?.rank ?? null)
      : (prev?.rank === null || prev?.rank === undefined ? nextRank : Math.max(prev.rank, nextRank));
    this.dismissed.set(key, {
      mask: (prev?.mask ?? 0) | componentMask,
      rank: mergedRank,
    });
  }

  dismissAll(
    faults: readonly TrackedFaultInput[],
    deviceKey = 'default',
    options?: { preserveCritical?: boolean },
  ): void {
    for (const item of faults) {
      this.dismiss(item.code, item.componentMask ?? 0, item.level, deviceKey, options);
    }
  }

  /**
   * Mutes only warning-tier (`minor` / `major`) alerts while refusing to suppress
   * `critical` / `fatal` faults so severe hardware faults cannot be silenced by mistake.
   */
  dismissMuteableOnly(
    faults: readonly TrackedFaultInput[],
    deviceKey = 'default',
  ): Readonly<{ dismissedCount: number; retainedCriticalCount: number }> {
    let dismissedCount = 0;
    let retainedCriticalCount = 0;
    for (const item of faults) {
      if (isUndismissableFaultLevel(item.level)) {
        retainedCriticalCount += 1;
        continue;
      }
      this.dismiss(item.code, item.componentMask ?? 0, item.level, deviceKey);
      dismissedCount += 1;
    }
    return { dismissedCount, retainedCriticalCount };
  }

  /**
   * Returns true whenever any active `fatal` or `critical` fault exists, even after the
   * operator closed/dismissed the fault drawer, guaranteeing persistent red-badge awareness.
   */
  hasActiveCriticalUndismissable(
    faults: readonly TrackedFaultInput[],
    options?: { telemetryValid?: boolean; jointTelemetryValid?: boolean; observedJointMask?: number; deviceKey?: string },
  ): boolean {
    this.sync(faults, options);
    return faults.some(item => isUndismissableFaultLevel(item.level));
  }

  /**
   * Computes persistent HUD red-badge status: warning-tier alerts stay quiet once dismissed,
   * while active `fatal`/`critical` faults always keep the red indicator illuminated until cleared.
   */
  getPersistentBadgeSummary<T extends TrackedFaultInput>(
    faults: readonly T[],
    options?: { telemetryValid?: boolean; jointTelemetryValid?: boolean; observedJointMask?: number; deviceKey?: string },
  ): FaultPersistentIndicatorSummary<T> {
    const undismissed = this.getUndismissed(faults, options);
    const persistentCriticalFaults = faults.filter(item => isUndismissableFaultLevel(item.level));
    const hasActiveCritical = persistentCriticalFaults.length > 0;
    const hasFatal = persistentCriticalFaults.some(item => item.level === 'fatal');
    let highestPersistentLevel: RobotFaultLevel | null = null;
    for (const item of faults) {
      if (!item.level) continue;
      const visible = isUndismissableFaultLevel(item.level) || undismissed.includes(item);
      if (!visible) continue;
      if (
        !highestPersistentLevel
        || ROBOT_FAULT_LEVEL_META[item.level].rank > ROBOT_FAULT_LEVEL_META[highestPersistentLevel].rank
      ) {
        highestPersistentLevel = item.level;
      }
    }
    return {
      showRedBadge: hasActiveCritical || undismissed.some(item => item.level === 'major' || isUndismissableFaultLevel(item.level)),
      hasActiveCriticalUndismissable: hasActiveCritical,
      hasFatal,
      criticalCount: persistentCriticalFaults.length,
      undismissedCount: undismissed.length,
      highestPersistentLevel,
      persistentCriticalFaults,
    };
  }

  isDismissed(
    codeOrFault: string | TrackedFaultInput,
    deviceKey = 'default',
  ): boolean {
    if (typeof codeOrFault === 'string') {
      return this.dismissed.has(this.keyFor(codeOrFault, deviceKey));
    }
    const prev = this.dismissed.get(this.keyFor(codeOrFault.code, deviceKey));
    if (!prev) return false;
    const mask = codeOrFault.componentMask ?? 0;
    const hasNewJoint = (mask & ~prev.mask) !== 0;
    const itemRank = this.rankOf(codeOrFault.level);
    const escalated = prev.rank !== null && itemRank !== null && itemRank > prev.rank;
    return !hasNewJoint && !escalated;
  }

  getUndismissed<T extends TrackedFaultInput>(
    faults: readonly T[],
    options?: { telemetryValid?: boolean; jointTelemetryValid?: boolean; observedJointMask?: number; deviceKey?: string },
  ): readonly T[] {
    const deviceKey = options?.deviceKey ?? 'default';
    this.sync(faults, options);
    return faults.filter(item => !this.isDismissed(item, deviceKey));
  }

  getNextAlert<T extends TrackedFaultInput>(
    faults: readonly T[],
    options?: { telemetryValid?: boolean; jointTelemetryValid?: boolean; observedJointMask?: number; deviceKey?: string },
  ): T | null {
    const visible = this.getUndismissed(faults, options);
    return visible.length > 0 ? visible[0] : null;
  }

  reset(): void {
    this.dismissed.clear();
  }
}

export type JointFaultLatchIdentity = Readonly<{
  baseKey: string;
  deviceIdentity: string;
  isAliasOrEmpty?: boolean;
}>;

export type JointFaultLatchSnapshot = Readonly<{
  hasFatal: boolean;
  hasNonClearable: boolean;
  hasReceivedDeviceMotorTelemetry: boolean;
  hasOnlineDeviceMotorTelemetry: boolean;
  hasCurrentOnlineDeviceMotorTelemetry: boolean;
  fatalJointIds: readonly string[];
  nonClearableJointIds: readonly string[];
}>;

/**
 * Per-joint fatal & non-clearable fault latch shared by App-level automation/safe-prep and
 * ControlScreen UI/capability gating.
 * - Offline joints, `fault === 'unknown'` / `'active'` joints, partial telemetry snapshots,
 *   empty dropouts, or same-session identity backfill NEVER clear a latched joint fault.
 * - Only an explicit fresh `source === 'device' && online === true && fault === 'clear'`
 *   observation of THAT specific joint with zero active/unknown error codes unlocks it.
 */
export type JointFaultLatchObserveOptions = Readonly<{
  observedAtMs?: number | null;
  allowHealthyClear?: boolean;
  allowCurrentOnline?: boolean;
}>;

export class JointFaultLatch {
  private baseKey = '';
  private deviceIdentity = '';
  private wasAliasOrEmpty = true;
  private readonly fatalJointIds = new Set<string>();
  private readonly nonClearableJointIds = new Set<string>();
  private hasReceivedDeviceMotorTelemetry = false;
  private hasOnlineDeviceMotorTelemetry = false;
  private hasCurrentOnlineDeviceMotorTelemetry = false;
  private lastObservedSampleSeq = 0;
  private lastSampleSeqClearAllowed = true;
  private maxObservedAtMs = Number.NEGATIVE_INFINITY;

  get maxObservedTimestampMs(): number {
    return this.maxObservedAtMs;
  }

  reset(identity?: JointFaultLatchIdentity): void {
    this.baseKey = identity?.baseKey ?? '';
    this.deviceIdentity = identity?.deviceIdentity ?? '';
    this.wasAliasOrEmpty = identity?.isAliasOrEmpty ?? !this.deviceIdentity;
    this.fatalJointIds.clear();
    this.nonClearableJointIds.clear();
    this.hasReceivedDeviceMotorTelemetry = false;
    this.hasOnlineDeviceMotorTelemetry = false;
    this.hasCurrentOnlineDeviceMotorTelemetry = false;
    this.lastObservedSampleSeq = 0;
    this.lastSampleSeqClearAllowed = true;
    this.maxObservedAtMs = Number.NEGATIVE_INFINITY;
  }

  syncSession(connected: boolean, identity: JointFaultLatchIdentity): void {
    if (!connected || !identity.baseKey) {
      this.reset();
      return;
    }
    if (!this.baseKey || this.baseKey !== identity.baseKey) {
      this.reset(identity);
      return;
    }
    if (this.deviceIdentity !== identity.deviceIdentity) {
      if (this.wasAliasOrEmpty && identity.deviceIdentity) {
        this.deviceIdentity = identity.deviceIdentity;
        this.wasAliasOrEmpty = identity.isAliasOrEmpty ?? false;
        return;
      }
      this.reset(identity);
    }
  }

  observe(
    joints: readonly ControlJointState[] | undefined,
    sampleSeq?: number,
    options?: JointFaultLatchObserveOptions,
  ): JointFaultLatchSnapshot {
    let sameSampleSeqReplay = false;
    if (typeof sampleSeq === 'number' && Number.isFinite(sampleSeq) && sampleSeq > 0) {
      if (sampleSeq < this.lastObservedSampleSeq) {
        return this.snapshot();
      }
      sameSampleSeqReplay = sampleSeq === this.lastObservedSampleSeq;
      this.lastObservedSampleSeq = sampleSeq;
    } else if (this.lastObservedSampleSeq > 0) {
      return this.snapshot();
    }
    const hasExplicitObservedAtOption = options !== undefined && Object.prototype.hasOwnProperty.call(options, 'observedAtMs');
    const obsMs = typeof options?.observedAtMs === 'number' && Number.isFinite(options.observedAtMs)
      ? options.observedAtMs
      : null;
    const timestampNonRegressed = obsMs !== null
      ? obsMs >= this.maxObservedAtMs
      : (!hasExplicitObservedAtOption || !Number.isFinite(this.maxObservedAtMs));
    // A duplicate observation of the exact same sampleSeq may NEVER upgrade an already-rejected
    // event (`lastSampleSeqClearAllowed === false`) into a trusted healthy-clear observation,
    // and may NEVER clear previously latched faults (clearing requires a strictly newer sampleSeq).
    const priorReplayDenied = sameSampleSeqReplay && !this.lastSampleSeqClearAllowed;
    const allowHealthyClear = !priorReplayDenied && options?.allowHealthyClear !== false && timestampNonRegressed;
    const canClearLatchedFaults = !sameSampleSeqReplay && allowHealthyClear;
    const allowCurrentOnline = !priorReplayDenied && options?.allowCurrentOnline !== false && timestampNonRegressed;
    if (!sameSampleSeqReplay) {
      this.lastSampleSeqClearAllowed = allowHealthyClear;
    } else if (!allowHealthyClear) {
      this.lastSampleSeqClearAllowed = false;
    }
    // Anchor high-water timestamp only on strictly newer fresh non-regressed frames so an expired
    // future clock or same-seq replay cannot poison future monotonicity.
    if (!sameSampleSeqReplay && obsMs !== null && timestampNonRegressed && allowHealthyClear) {
      this.maxObservedAtMs = obsMs;
    }
    let currentOnline = false;
    for (const joint of joints ?? []) {
      if (joint.source !== 'device') continue;
      this.hasReceivedDeviceMotorTelemetry = true;
      if (joint.online === true) {
        this.hasOnlineDeviceMotorTelemetry = true;
        currentOnline = true;
      }
      const rawErrorsValidEmpty = Array.isArray(joint.errors) && joint.errors.length === 0;
      const errors = Array.isArray(joint.errors)
        ? joint.errors.filter(code => Number.isInteger(code) && code > 0)
        : [];
      const { knownBits, hasUnknown } = decodeJointErrorMask(errors);
      const unencodable = parseEncodableJointIndex(joint.id) === null;
      const jointHasAnyFault = joint.online === false || hasUnknown || errors.length > 0 || joint.fault === 'active';
      const explicitHealthyClear = joint.online === true
        && joint.fault === 'clear'
        && rawErrorsValidEmpty
        && !hasUnknown;
      let jointFatal = false;
      // Any fault on an unencodable joint (>15) is non-clearable regardless of severity level so
      // it can never downgrade into a generic Clear-All request (even across subsequent dropouts).
      let jointNonClearableCriticalOrFatal = joint.online === false || hasUnknown || (unencodable && jointHasAnyFault);
      for (const spec of ROBSTRIDE_FAULT_SPECS) {
        if ((knownBits & spec.bit) !== 0) {
          if (spec.level === 'fatal') jointFatal = true;
          if ((!spec.clearable || unencodable) && (spec.level === 'fatal' || spec.level === 'critical')) {
            jointNonClearableCriticalOrFatal = true;
          }
        }
      }
      if (joint.online !== false && typeof joint.temperatureC === 'number' && Number.isFinite(joint.temperatureC) && joint.temperatureC >= 75) {
        jointNonClearableCriticalOrFatal = true;
      }
      const explicitClearableOnlyFault = joint.online === true
        && !jointFatal
        && !jointNonClearableCriticalOrFatal
        && !unencodable
        && !hasUnknown
        && Array.isArray(joint.errors)
        && joint.errors.length > 0
        && joint.errors.every(code => Number.isInteger(code) && code > 0);
      if (jointFatal) {
        this.fatalJointIds.add(joint.id);
      } else if (canClearLatchedFaults && explicitHealthyClear) {
        this.fatalJointIds.delete(joint.id);
      }
      if (jointNonClearableCriticalOrFatal) {
        this.nonClearableJointIds.add(joint.id);
      } else if (canClearLatchedFaults && (explicitHealthyClear || explicitClearableOnlyFault)) {
        this.nonClearableJointIds.delete(joint.id);
      }
    }
    this.hasCurrentOnlineDeviceMotorTelemetry = allowCurrentOnline && currentOnline;
    return this.snapshot();
  }

  snapshot(): JointFaultLatchSnapshot {
    return {
      hasFatal: this.fatalJointIds.size > 0,
      hasNonClearable: this.nonClearableJointIds.size > 0,
      hasReceivedDeviceMotorTelemetry: this.hasReceivedDeviceMotorTelemetry,
      hasOnlineDeviceMotorTelemetry: this.hasOnlineDeviceMotorTelemetry,
      hasCurrentOnlineDeviceMotorTelemetry: this.hasCurrentOnlineDeviceMotorTelemetry,
      fatalJointIds: [...this.fatalJointIds],
      nonClearableJointIds: [...this.nonClearableJointIds],
    };
  }
}
