// @ts-expect-error Node 24 type stripping requires explicit TypeScript extensions.
import { controlTerrainMotionBlock, type ControlRuntimeState } from './controlOperations.ts';
// @ts-expect-error Node 24 type stripping requires explicit TypeScript extensions.
import { hasClearableRobotFault, hasFatalRobotFault, ROBOT_FAULT_LEVEL_META, type RobotFaultItem, type RobotFaultLevel } from './robotFaultDictionary.ts';

export type DerivedControlCapabilities = Readonly<{
  controlAllowed: boolean;
  controlBlockedReason: string | null;
  modeSwitchAllowed: boolean;
  modeSwitchBlockedReason: string | null;
  clearFaultAllowed: boolean;
  hasFatalFault: boolean;
  highestFaultLevel: RobotFaultLevel | null;
}>;

/**
 * Single derived source of truth for high-level robot controllability & mode switching
 * (mirrors DeepRobotics RobotStatesExpansion.controlEnable / changeGaitEnable while preserving
 * BrainStem lease, motion, and 4-level fault invariants).
 */
export function deriveRobotControlCapabilities({
  connected,
  runtimeState,
  faults = [],
  moving = false,
  busy = false,
}: {
  connected: boolean;
  runtimeState?: ControlRuntimeState | null;
  faults?: readonly RobotFaultItem[];
  moving?: boolean;
  busy?: boolean;
}): DerivedControlCapabilities {
  const hasFatal = hasFatalRobotFault(faults);
  const highestFaultLevel: RobotFaultLevel | null = faults.length > 0
    ? faults.reduce<RobotFaultLevel>(
      (best, item) => (ROBOT_FAULT_LEVEL_META[item.level].rank > ROBOT_FAULT_LEVEL_META[best].rank ? item.level : best),
      faults[0].level,
    )
    : null;

  const owner = runtimeState?.controlOwner ?? 'unknown';
  const remoteOwned = owner === 'robot-remote' || owner === 'robot-remote-avoid' || owner === 'remote';
  const fsm = runtimeState?.fsmState ?? 'unknown';
  const motorEnabled = runtimeState?.motorState === 'enabled';
  const inRecovery = runtimeState?.recoveryMode?.selected === true;
  const deviceMoving = moving || controlTerrainMotionBlock(runtimeState ?? undefined) !== null;

  let controlBlockedReason: string | null = null;
  if (!connected || runtimeState?.controlLink !== 'connected') {
    controlBlockedReason = '未连接';
  } else if (hasFatal || runtimeState?.faultStatus === 'active') {
    controlBlockedReason = '存在本体故障';
  } else if (inRecovery) {
    controlBlockedReason = '恢复模式中';
  } else if (owner === 'robot-remote') {
    controlBlockedReason = '遥控器使用中';
  } else if (owner === 'robot-remote-avoid') {
    controlBlockedReason = '遥控避障中';
  } else if (owner === 'remote') {
    controlBlockedReason = '其他设备操控中';
  } else if (fsm === 'damping') {
    controlBlockedReason = '软急停中';
  } else if (fsm === 'transitioning') {
    controlBlockedReason = '姿态切换中';
  } else if (!motorEnabled) {
    controlBlockedReason = '需使能电机';
  } else if (busy) {
    controlBlockedReason = '操作执行中';
  }

  let modeSwitchBlockedReason: string | null = null;
  if (!connected || runtimeState?.controlLink !== 'connected') {
    modeSwitchBlockedReason = '未连接';
  } else if (hasFatal || runtimeState?.faultStatus === 'active') {
    modeSwitchBlockedReason = '存在本体故障';
  } else if (inRecovery) {
    modeSwitchBlockedReason = '恢复模式中';
  } else if (remoteOwned) {
    modeSwitchBlockedReason = owner === 'robot-remote'
      ? '遥控器使用中'
      : owner === 'robot-remote-avoid'
        ? '遥控避障中'
        : '其他设备操控中';
  } else if (fsm === 'damping' || fsm === 'transitioning') {
    modeSwitchBlockedReason = '当前不可切换';
  } else if (deviceMoving) {
    modeSwitchBlockedReason = '行走中不可切换';
  } else if (busy) {
    modeSwitchBlockedReason = '操作执行中';
  }

  const clearFaultAllowed = connected
    && runtimeState?.controlLink === 'connected'
    && owner !== 'robot-remote'
    && owner !== 'robot-remote-avoid'
    && fsm !== 'transitioning'
    && fsm !== 'damping'
    && !busy
    && (faults.length === 0 ? runtimeState?.faultStatus === 'active' : hasClearableRobotFault(faults));

  return Object.freeze({
    controlAllowed: controlBlockedReason === null,
    controlBlockedReason,
    modeSwitchAllowed: modeSwitchBlockedReason === null,
    modeSwitchBlockedReason,
    clearFaultAllowed,
    hasFatalFault: hasFatal,
    highestFaultLevel,
  });
}

/** Value-equality deduplicator (FilterMutableLiveData equivalent) to skip no-op UI renders. */
export function sameDerivedCapabilities(
  a: DerivedControlCapabilities | null,
  b: DerivedControlCapabilities | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.controlAllowed === b.controlAllowed
    && a.controlBlockedReason === b.controlBlockedReason
    && a.modeSwitchAllowed === b.modeSwitchAllowed
    && a.modeSwitchBlockedReason === b.modeSwitchBlockedReason
    && a.clearFaultAllowed === b.clearFaultAllowed
    && a.hasFatalFault === b.hasFatalFault
    && a.highestFaultLevel === b.highestFaultLevel;
}
