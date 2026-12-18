// @ts-expect-error Node 24 type stripping requires explicit TypeScript extensions.
import { compareFirmwareVersions, runRobotSafePrepSequence, type LiveRobotControlSnapshot, type SafePrepStep } from '../../services/directFirmwareOtaCore.ts';

export type StackComponentKind = 'app' | 'brainstem' | 'lingtu';

export type StackFeatureId =
  | 'multi_waypoint'
  | 'glass_avoidance'
  | 'stair_gait_switch'
  | 'lost_self_recovery'
  | 'checkpoint_resume'
  | 'visual_follow';

export type StackVersionSnapshot = Readonly<{
  appVersion?: string | null;
  brainstemVersion?: string | null;
  lingtuVersion?: string | null;
  componentVersions?: Readonly<Record<string, string>> | null;
}>;

export type StackVersionRequirement = Readonly<{
  minAppVersion?: string | null;
  minBrainstemVersion?: string | null;
  minLingtuVersion?: string | null;
}>;

export type StackFeatureMinRequirement = Readonly<{
  minAppVersion?: string;
  minBrainstemVersion?: string;
  minLingtuVersion?: string;
}>;

/** Minimum version matrix for key navigation/locomotion capabilities (aligned with real 0.0.x stack releases). */
export const STACK_FEATURE_MIN_VERSIONS: Readonly<Record<StackFeatureId, StackFeatureMinRequirement>> = Object.freeze({
  multi_waypoint: Object.freeze({ minAppVersion: '0.0.32', minLingtuVersion: '0.0.1' }),
  glass_avoidance: Object.freeze({ minBrainstemVersion: '0.0.25', minLingtuVersion: '0.0.1' }),
  stair_gait_switch: Object.freeze({ minBrainstemVersion: '0.0.26', minLingtuVersion: '0.0.1' }),
  lost_self_recovery: Object.freeze({ minLingtuVersion: '0.0.1' }),
  checkpoint_resume: Object.freeze({ minLingtuVersion: '0.0.1' }),
  visual_follow: Object.freeze({ minLingtuVersion: '0.0.1' }),
});

const DEFAULT_CHECKED_FEATURES: readonly StackFeatureId[] = Object.freeze([
  'multi_waypoint',
  'glass_avoidance',
  'stair_gait_switch',
]);

export type StackCompatibilityIssue = Readonly<{
  component: StackComponentKind;
  feature: StackFeatureId | null;
  requiredVersion: string;
  actualVersion: string | null;
  severity: 'blocking' | 'feature_limited';
  /** Concise 4–8 char user-facing prompt without internal jargon. */
  hint: string;
}>;

export type StackVersionCompatibilityResult = Readonly<{
  compatible: boolean;
  canProceedOta: boolean;
  issues: readonly StackCompatibilityIssue[];
  summaryHint: string | null;
  unsupportedFeatures: readonly StackFeatureId[];
  resolvedVersions: Readonly<{
    appVersion: string | null;
    brainstemVersion: string | null;
    lingtuVersion: string | null;
  }>;
}>;

export type EvaluateStackVersionCompatibilityOptions = Readonly<{
  requirements?: StackVersionRequirement | null;
  minAppVersion?: string | null;
  releaseRequires?: Readonly<Record<string, string>> | null;
  requiredFeatures?: readonly StackFeatureId[];
  /** When false, skips default feature checks if neither requirements nor requiredFeatures were specified. */
  checkDefaultFeatures?: boolean;
}>;

function cleanVersion(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().split('+', 1)[0]?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

function resolveComponentVersion(
  explicit: string | null | undefined,
  componentVersions: Readonly<Record<string, string>> | null | undefined,
  aliases: readonly string[],
): string | null {
  const direct = cleanVersion(explicit);
  if (direct) return direct;
  if (!componentVersions) return null;
  for (const alias of aliases) {
    for (const [key, val] of Object.entries(componentVersions)) {
      if (key.trim().toLowerCase() === alias) {
        const cleaned = cleanVersion(val);
        if (cleaned) return cleaned;
      }
    }
  }
  return null;
}

function highestMinVersion(...candidates: readonly (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const raw of candidates) {
    const cleaned = cleanVersion(raw);
    if (!cleaned) continue;
    if (!best) {
      best = cleaned;
      continue;
    }
    const cmp = compareFirmwareVersions(cleaned, best);
    if (cmp !== null && cmp > 0) {
      best = cleaned;
    }
  }
  return best;
}

function shortHintForComponent(
  component: StackComponentKind,
  missing: boolean,
  featureLimited: boolean,
): string {
  if (missing) {
    if (component === 'app') return '应用版本未知';
    if (component === 'brainstem') return '主控版本未知';
    return '导航版本未知';
  }
  if (component === 'app') return '请先升级应用';
  if (component === 'brainstem') return featureLimited ? '需新版主控固件' : '请升级主控固件';
  return featureLimited ? '需新版导航固件' : '请升级导航固件';
}

function checkVersionFloor(
  component: StackComponentKind,
  actual: string | null,
  required: string | null,
  severity: 'blocking' | 'feature_limited',
  feature: StackFeatureId | null,
): StackCompatibilityIssue | null {
  if (!required) return null;
  if (!actual) {
    return {
      component,
      feature,
      requiredVersion: required,
      actualVersion: null,
      severity,
      hint: shortHintForComponent(component, true, severity === 'feature_limited'),
    };
  }
  const cmp = compareFirmwareVersions(actual, required);
  if (cmp === null) {
    return {
      component,
      feature,
      requiredVersion: required,
      actualVersion: actual,
      severity,
      hint: shortHintForComponent(component, true, severity === 'feature_limited'),
    };
  }
  if (cmp < 0) {
    return {
      component,
      feature,
      requiredVersion: required,
      actualVersion: actual,
      severity,
      hint: shortHintForComponent(component, false, severity === 'feature_limited'),
    };
  }
  return null;
}

/**
 * Pure full-stack version compatibility check across App, Brainstem, and LingTu firmware.
 * Evaluates both hard release/stack minimum floors (`blocking`) and feature capability gates
 * (e.g., multi-waypoint patrol or glass obstacle avoidance requiring newer navigation firmware),
 * producing concise 4–8 char user-facing hints.
 */
export function evaluateStackVersionCompatibility(
  versions: StackVersionSnapshot,
  options?: EvaluateStackVersionCompatibilityOptions,
): StackVersionCompatibilityResult {
  const appVersion = cleanVersion(versions.appVersion);
  const brainstemVersion = resolveComponentVersion(
    versions.brainstemVersion,
    versions.componentVersions,
    ['brainstem', 'brainstem_release'],
  );
  const lingtuVersion = resolveComponentVersion(
    versions.lingtuVersion,
    versions.componentVersions,
    ['lingtu', 'nav', 'nav2'],
  );

  const reqMap = options?.releaseRequires ?? null;
  const reqAppFromMap = resolveComponentVersion(null, reqMap, ['app', 'doso-app', 'min_app']);
  const reqBrainstemFromMap = resolveComponentVersion(null, reqMap, ['brainstem', 'brainstem_release']);
  const reqLingtuFromMap = resolveComponentVersion(null, reqMap, ['lingtu', 'nav', 'nav2']);

  const minApp = highestMinVersion(options?.minAppVersion, options?.requirements?.minAppVersion, reqAppFromMap);
  const minBrainstem = highestMinVersion(options?.requirements?.minBrainstemVersion, reqBrainstemFromMap);
  const minLingtu = highestMinVersion(options?.requirements?.minLingtuVersion, reqLingtuFromMap);

  const issues: StackCompatibilityIssue[] = [];
  const blockingPairs: readonly [StackComponentKind, string | null, string | null][] = [
    ['app', appVersion, minApp],
    ['brainstem', brainstemVersion, minBrainstem],
    ['lingtu', lingtuVersion, minLingtu],
  ];
  for (const [component, actual, required] of blockingPairs) {
    const issue = checkVersionFloor(component, actual, required, 'blocking', null);
    if (issue) issues.push(issue);
  }

  const hasExplicitBlockingRules = Boolean(minApp || minBrainstem || minLingtu);
  const featuresToCheck: readonly StackFeatureId[] = options?.requiredFeatures
    ? options.requiredFeatures
    : (options?.checkDefaultFeatures === false || hasExplicitBlockingRules ? [] : DEFAULT_CHECKED_FEATURES);

  const unsupportedSet = new Set<StackFeatureId>();
  const explicitlyRequestedFeatures = Boolean(options?.requiredFeatures);

  for (const feature of featuresToCheck) {
    const req = STACK_FEATURE_MIN_VERSIONS[feature];
    if (!req) continue;
    const checks: readonly [StackComponentKind, string | null, string | undefined][] = [
      ['app', appVersion, req.minAppVersion],
      ['brainstem', brainstemVersion, req.minBrainstemVersion],
      ['lingtu', lingtuVersion, req.minLingtuVersion],
    ];
    for (const [component, actual, minRequired] of checks) {
      if (!minRequired) continue;
      // For implicit default feature checks, only warn on components whose version is actually reported.
      if (!explicitlyRequestedFeatures && actual === null) continue;
      const issue = checkVersionFloor(component, actual, minRequired, 'feature_limited', feature);
      if (issue) {
        unsupportedSet.add(feature);
        issues.push(issue);
      }
    }
  }

  const blockingIssues = issues.filter(item => item.severity === 'blocking');
  const firstSummary = blockingIssues[0]?.hint ?? issues[0]?.hint ?? null;

  return {
    compatible: issues.length === 0,
    canProceedOta: blockingIssues.length === 0,
    issues,
    summaryHint: firstSummary,
    unsupportedFeatures: Array.from(unsupportedSet),
    resolvedVersions: {
      appVersion,
      brainstemVersion,
      lingtuVersion,
    },
  };
}

export type FirmwareSafePrepStage =
  | 'checking_navigation'
  | 'stopping_navigation'
  | 'locking_safe_state'
  | SafePrepStep;

export type FirmwareSafePrepErrorCode =
  | 'navigation_state_unknown'
  | 'navigation_stop_failed'
  | 'navigation_still_active'
  | 'navigation_lock_failed'
  | 'navigation_lock_unconfirmed'
  | 'robot_control_disconnected'
  | 'remote_controller_active'
  | 'critical_motor_fault'
  | 'recovery_mode_active'
  | 'cms_state_not_grounded'
  | 'motor_output_enabled'
  | 'safe_prep_failed';

export type FirmwareNavigationSnapshot = Readonly<{
  available?: boolean;
  mode?: string | null;
  switching?: boolean;
  estopActive?: boolean;
  estopStateKnown?: boolean;
  taskActive?: boolean;
  safeLocked?: boolean;
}>;

export type FirmwareSafePrepResult = Readonly<
  | {
      ok: true;
      stagesCompleted: readonly FirmwareSafePrepStage[];
      navigationStopped: boolean;
      safeStateLocked: boolean;
      finalControlSnapshot: LiveRobotControlSnapshot;
    }
  | {
      ok: false;
      failedStage: FirmwareSafePrepStage;
      code: FirmwareSafePrepErrorCode;
      /** Concise 4–8 char user-facing message. */
      message: string;
      stagesCompleted: readonly FirmwareSafePrepStage[];
    }
>;

export type PrepareRobotForFirmwareUpdateOptions = Readonly<{
  /** Set true when navigation stack is expected online so missing state fails closed. */
  navigationAvailable?: boolean;
  readNavigationState?: () => Promise<FirmwareNavigationSnapshot | null> | FirmwareNavigationSnapshot | null;
  stopNavigation?: (reason: string) => Promise<{ ok: boolean; state?: FirmwareNavigationSnapshot | null; message?: string } | boolean>;
  lockNavigationSafeState?: () => Promise<boolean>;
  readControlSnapshot: () => Promise<LiveRobotControlSnapshot | null> | LiveRobotControlSnapshot | null;
  sit: () => Promise<void>;
  disableMotor: () => Promise<void>;
  onStage?: (stage: FirmwareSafePrepStage) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  pollIntervalMs?: number;
  navigationStopTimeoutMs?: number;
  navigationLockTimeoutMs?: number;
  transitionTimeoutMs?: number;
  sitTimeoutMs?: number;
  disableTimeoutMs?: number;
}>;

const SAFE_PREP_STAGE_LABELS: Readonly<Record<FirmwareSafePrepStage, string>> = Object.freeze({
  checking_navigation: '检查导航状态',
  stopping_navigation: '停止自主任务',
  locking_safe_state: '锁止安全态',
  waiting_transition: '等待姿态稳定',
  sitting: '正在平稳坐下',
  disabling: '正在失能电机',
  verifying: '确认升级条件',
});

const SAFE_PREP_ERROR_MESSAGES: Readonly<Record<FirmwareSafePrepErrorCode, string>> = Object.freeze({
  navigation_state_unknown: '导航状态未确认',
  navigation_stop_failed: '停止导航失败',
  navigation_still_active: '导航未确认停止',
  navigation_lock_failed: '安全态锁止失败',
  navigation_lock_unconfirmed: '安全态未确认',
  robot_control_disconnected: '控制连接已断开',
  remote_controller_active: '请先松开遥控器',
  critical_motor_fault: '存在电机故障',
  recovery_mode_active: '请先退出恢复',
  cms_state_not_grounded: '机器狗未坐稳',
  motor_output_enabled: '电机未确认失能',
  safe_prep_failed: '安全准备失败',
});

export function formatFirmwareSafePrepStageLabel(stage: FirmwareSafePrepStage | null | undefined): string {
  if (!stage) return '准备安全升级';
  return SAFE_PREP_STAGE_LABELS[stage] ?? '准备安全升级';
}

export function formatFirmwareSafePrepError(code: FirmwareSafePrepErrorCode | string): string {
  if (Object.prototype.hasOwnProperty.call(SAFE_PREP_ERROR_MESSAGES, code)) {
    return SAFE_PREP_ERROR_MESSAGES[code as FirmwareSafePrepErrorCode];
  }
  return SAFE_PREP_ERROR_MESSAGES.safe_prep_failed;
}

function isNavigationTaskBusy(snap: FirmwareNavigationSnapshot): boolean {
  const mode = (snap.mode ?? '').trim().toLowerCase();
  return snap.switching === true
    || snap.taskActive === true
    || mode === 'nav'
    || mode === 'explore'
    || mode === 'map';
}

function isNavigationSafeLocked(snap: FirmwareNavigationSnapshot): boolean {
  if (snap.safeLocked === true) return true;
  return snap.estopActive === true && snap.estopStateKnown !== false;
}

function isGroundedPosture(fsmKind: string | null | undefined): boolean {
  const norm = (fsmKind ?? '').trim().toLowerCase();
  return norm === 'grounded' || norm === 'zero';
}

function normalizeControlPrepErrorCode(err: unknown): FirmwareSafePrepErrorCode {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (Object.prototype.hasOwnProperty.call(SAFE_PREP_ERROR_MESSAGES, raw)) {
    return raw as FirmwareSafePrepErrorCode;
  }
  return 'safe_prep_failed';
}

/**
 * Orchestrates safe entry into firmware upgrade state with strict fail-closed interlocks:
 * 1. Inspects navigation stack and stops any active autonomous nav/explore/mapping task, verifying stopped state.
 * 2. Locks navigation safe state (e.g. E-STOP latch) and confirms lock before moving to body posture transitions.
 * 3. Runs Brainstem posture & motor sequence (`waiting_transition` -> `sitting` -> `disabling` -> `verifying`).
 * Any unconfirmed or failed step immediately aborts without proceeding to later steps.
 */
export async function prepareRobotForFirmwareUpdate(
  options: PrepareRobotForFirmwareUpdateOptions,
): Promise<FirmwareSafePrepResult> {
  const baseSleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const now = options.now ?? (() => Date.now());
  const pollIntervalMs = options.pollIntervalMs ?? 250;
  const navigationStopTimeoutMs = options.navigationStopTimeoutMs ?? 8_000;
  const navigationLockTimeoutMs = options.navigationLockTimeoutMs ?? 5_000;

  const stagesCompleted: FirmwareSafePrepStage[] = [];
  let currentStage: FirmwareSafePrepStage = 'checking_navigation';
  const enterStage = (stage: FirmwareSafePrepStage) => {
    currentStage = stage;
    options.onStage?.(stage);
  };
  const fail = (stage: FirmwareSafePrepStage, code: FirmwareSafePrepErrorCode): FirmwareSafePrepResult => ({
    ok: false,
    failedStage: stage,
    code,
    message: formatFirmwareSafePrepError(code),
    stagesCompleted: [...stagesCompleted],
  });

  const hasNavHooks = Boolean(
    options.navigationAvailable === true
    || options.readNavigationState
    || options.stopNavigation
    || options.lockNavigationSafeState,
  );

  let navigationStopped = false;
  let safeStateLocked = false;

  if (hasNavHooks) {
    enterStage('checking_navigation');
    let navSnap: FirmwareNavigationSnapshot | null = null;
    if (options.readNavigationState) {
      try {
        navSnap = await options.readNavigationState();
      } catch {
        return fail('checking_navigation', 'navigation_state_unknown');
      }
    }
    if (!navSnap) {
      if (options.navigationAvailable === true || options.stopNavigation || options.lockNavigationSafeState) {
        return fail('checking_navigation', 'navigation_state_unknown');
      }
    } else if (navSnap.available !== false) {
      stagesCompleted.push('checking_navigation');

      // Step 1: Stop active navigation / exploration / mapping tasks and verify quiescent state.
      if (isNavigationTaskBusy(navSnap)) {
        enterStage('stopping_navigation');
        if (!options.stopNavigation) {
          return fail('stopping_navigation', 'navigation_stop_failed');
        }
        let stopOk = false;
        let stopReturnedSnap: FirmwareNavigationSnapshot | null = null;
        try {
          const stopRes = await options.stopNavigation('firmware_ota_safe_prep');
          if (typeof stopRes === 'boolean') {
            stopOk = stopRes;
          } else if (stopRes && typeof stopRes === 'object') {
            stopOk = stopRes.ok === true;
            stopReturnedSnap = stopRes.state ?? null;
          }
        } catch {
          return fail('stopping_navigation', 'navigation_stop_failed');
        }
        if (!stopOk) {
          return fail('stopping_navigation', 'navigation_stop_failed');
        }

        let verifiedSnap: FirmwareNavigationSnapshot | null = stopReturnedSnap;
        if (options.readNavigationState) {
          try {
            verifiedSnap = await options.readNavigationState();
          } catch {
            verifiedSnap = null;
          }
        }
        const stopDeadline = now() + navigationStopTimeoutMs;
        while ((!verifiedSnap || isNavigationTaskBusy(verifiedSnap)) && now() < stopDeadline) {
          await baseSleep(pollIntervalMs);
          if (!options.readNavigationState) break;
          try {
            verifiedSnap = await options.readNavigationState();
          } catch {
            verifiedSnap = null;
          }
        }
        if (!verifiedSnap || isNavigationTaskBusy(verifiedSnap)) {
          return fail('stopping_navigation', 'navigation_still_active');
        }
        navSnap = verifiedSnap;
        navigationStopped = true;
        stagesCompleted.push('stopping_navigation');
      } else {
        navigationStopped = true;
      }

      // Step 2: Lock navigation safe state and verify lock before sitting/disabling motors.
      enterStage('locking_safe_state');
      if (!isNavigationSafeLocked(navSnap)) {
        if (!options.lockNavigationSafeState) {
          return fail('locking_safe_state', 'navigation_lock_unconfirmed');
        }
        let lockAccepted = false;
        try {
          lockAccepted = await options.lockNavigationSafeState();
        } catch {
          return fail('locking_safe_state', 'navigation_lock_failed');
        }
        if (!lockAccepted) {
          return fail('locking_safe_state', 'navigation_lock_failed');
        }

        if (options.readNavigationState) {
          let lockedSnap: FirmwareNavigationSnapshot | null = null;
          try {
            lockedSnap = await options.readNavigationState();
          } catch {
            lockedSnap = null;
          }
          const lockDeadline = now() + navigationLockTimeoutMs;
          while ((!lockedSnap || !isNavigationSafeLocked(lockedSnap)) && now() < lockDeadline) {
            await baseSleep(pollIntervalMs);
            try {
              lockedSnap = await options.readNavigationState();
            } catch {
              lockedSnap = null;
            }
          }
          if (!lockedSnap || !isNavigationSafeLocked(lockedSnap)) {
            return fail('locking_safe_state', 'navigation_lock_unconfirmed');
          }
        }
      }
      safeStateLocked = true;
      stagesCompleted.push('locking_safe_state');
    }
  }

  // Step 3: Execute Brainstem sit -> grounded confirmation -> motor disable -> verification.
  currentStage = 'verifying';
  let latestControlSnap: LiveRobotControlSnapshot | null = null;
  try {
    latestControlSnap = await options.readControlSnapshot();
  } catch {
    return fail('verifying', 'robot_control_disconnected');
  }
  if (!latestControlSnap || !latestControlSnap.connected) {
    return fail('verifying', 'robot_control_disconnected');
  }

  let activeControlStep: SafePrepStep | null = null;
  try {
    await runRobotSafePrepSequence({
      readSnapshot: () => latestControlSnap,
      sit: async () => {
        await options.sit();
        latestControlSnap = await options.readControlSnapshot();
      },
      disableMotor: async () => {
        await options.disableMotor();
        latestControlSnap = await options.readControlSnapshot();
      },
      onStep: (step) => {
        if (activeControlStep && !stagesCompleted.includes(activeControlStep)) {
          stagesCompleted.push(activeControlStep);
        }
        activeControlStep = step;
        enterStage(step);
      },
      sleep: async (ms) => {
        await baseSleep(ms);
        latestControlSnap = await options.readControlSnapshot();
      },
      now,
      pollIntervalMs,
      transitionTimeoutMs: options.transitionTimeoutMs,
      sitTimeoutMs: options.sitTimeoutMs,
      disableTimeoutMs: options.disableTimeoutMs,
    });
  } catch (err) {
    return fail(activeControlStep ?? 'verifying', normalizeControlPrepErrorCode(err));
  }

  try {
    latestControlSnap = await options.readControlSnapshot();
  } catch {
    return fail('verifying', 'robot_control_disconnected');
  }
  if (
    !latestControlSnap
    || !latestControlSnap.connected
    || latestControlSnap.motorOutputEnabled !== false
    || (latestControlSnap.fsmKind && !isGroundedPosture(latestControlSnap.fsmKind))
  ) {
    const code: FirmwareSafePrepErrorCode = !latestControlSnap || !latestControlSnap.connected
      ? 'robot_control_disconnected'
      : latestControlSnap.motorOutputEnabled !== false
        ? 'motor_output_enabled'
        : 'cms_state_not_grounded';
    return fail('verifying', code);
  }
  if (activeControlStep && !stagesCompleted.includes(activeControlStep)) {
    stagesCompleted.push(activeControlStep);
  }
  if (!stagesCompleted.includes('verifying')) {
    stagesCompleted.push('verifying');
  }

  return {
    ok: true,
    stagesCompleted: [...stagesCompleted],
    navigationStopped,
    safeStateLocked,
    finalControlSnapshot: latestControlSnap,
  };
}
