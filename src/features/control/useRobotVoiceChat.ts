import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
const useIsomorphicLayoutEffect = typeof useLayoutEffect === 'function' ? useLayoutEffect : useEffect;
import {
  addVoiceMemory,
  addVoiceReminder,
  cancelLingtuVoiceTurn,
  cancelTimer,
  clearVoiceSessionMemory,
  createLingtuVoiceConversation,
  decideLingtuVoiceApproval,
  DEFAULT_LEGACY_CAPABILITIES,
  DEFAULT_XIAOSUAN_ROLES,
  DEFAULT_XIAOSUAN_SOUND_CONFIG,
  DEFAULT_XIAOSUAN_STATUS,
  DEFAULT_XIAOSUAN_VOICES,
  deleteVoiceMemory,
  deleteVoiceReminder,
  detectSpeechInputMode,
  EMPTY_VOICE_MEMORY_ROOM_COUNTS,
  fetchVoiceMemories,
  fetchVoiceReminders,
  fetchXiaosuanPersona,
  fetchXiaosuanSoundConfig,
  fetchXiaosuanStatus,
  formatTimerCountdown,
  formatXiaosuanEmotionLabel,
  formatXiaosuanLiveStateLabel,
  formatXiaosuanRoleShortName,
  formatXiaosuanVoiceShortName,
  getTimers,
  LingtuVoiceChatError,
  pauseTimer,
  playXiaosuanEarcon,
  probeLingtuVoiceService,
  readLingtuVoiceConversation,
  readXiaosuanCapabilities,
  readXiaosuanVoiceTranscript,
  resolveRobotVoiceOrigin,
  resumeTimer,
  runBriefing,
  sendBroadcast,
  sendLingtuVoiceMessage,
  setXiaosuanQuietMode,
  setXiaosuanVolume,
  snoozeVoiceReminder,
  speakRobotVoiceReply,
  startSpeechInputCapture,
  startTimer,
  stopRobotVoiceReply,
  stopXiaosuanVoice,
  triggerLingtuMotionStop,
  triggerXiaosuanEstop,
  updateVoiceMemory,
  updateXiaosuanCapabilities,
  updateXiaosuanPersona,
  updateXiaosuanSoundConfig,
  wakeXiaosuanVoice,
  type ActiveSpeechCapture,
  type CapabilityHardwareStatus,
  type CapabilityMemoryAcl,
  type CapabilityModuleId,
  type CapabilityModuleInfo,
  type CapabilityModuleMap,
  type DutyProfileId,
  type DutyProfileOption,
  type RobotCapabilitiesSnapshot,
  type VoiceChatApprovalItem,
  type VoiceChatMessageItem,
  type VoiceChatMessageSource,
  type VoiceChatServiceMode,
  type VoiceChatTurnItem,
  type VoiceMemoryItem,
  type VoiceMemoryRoom,
  type VoiceMemoryRoomCounts,
  type VoiceReminderItem,
  type VoiceReminderRepeat,
  type XiaosuanActiveMoveSnapshot,
  type XiaosuanEmotion,
  type XiaosuanLiveState,
  type XiaosuanMotionNavSoundMode,
  type XiaosuanPersonaOption,
  type XiaosuanSoundConfigPatch,
  type XiaosuanSoundConfigSnapshot,
  type XiaosuanStatusSnapshot,
  type XiaosuanTimerKind,
  type XiaosuanTimerSnapshot,
} from '../../services/lingtuVoiceChat';

export type RobotVoicePhase =
  | 'disconnected'
  | 'connecting'
  | 'ready'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'awaiting'
  | 'unavailable';

export type RobotVoiceTab = 'chat' | 'memory' | 'reminders' | 'config';
export type VoiceDrawerTab = 'style' | 'capabilities';
export type VoicePanelPopover = 'none' | 'role' | 'more' | 'walk' | 'quick';
export type VoiceMemoryFilter = 'all' | VoiceMemoryRoom;
export type {
  CapabilityHardwareStatus,
  CapabilityMemoryAcl,
  CapabilityModuleId,
  CapabilityModuleInfo,
  CapabilityModuleMap,
  DutyProfileId,
  DutyProfileOption,
  RobotCapabilitiesSnapshot,
  VoiceMemoryItem,
  VoiceMemoryRoom,
  VoiceMemoryRoomCounts,
  VoiceReminderItem,
  VoiceReminderRepeat,
  XiaosuanActiveMoveSnapshot,
  XiaosuanEmotion,
  XiaosuanLiveState,
  XiaosuanMotionNavSoundMode,
  XiaosuanPersonaOption,
  XiaosuanSoundConfigPatch,
  XiaosuanSoundConfigSnapshot,
  XiaosuanStatusSnapshot,
  XiaosuanTimerKind,
  XiaosuanTimerSnapshot,
};

function mergeCapabilitiesSnapshot(
  prev: RobotCapabilitiesSnapshot | null,
  incoming: RobotCapabilitiesSnapshot,
): RobotCapabilitiesSnapshot {
  if (!prev) return incoming;
  const keepOverrides =
    incoming.hasOverrides
    && Object.keys(incoming.overrides).length === 0
    && prev.profile === incoming.profile
    && Object.keys(prev.overrides).length > 0;
  let mergedOverrides = incoming.overrides;
  if (keepOverrides) {
    if (!incoming.modules.voice_walk && 'voice_walk' in prev.overrides) {
      const { voice_walk: _dropped, ...rest } = prev.overrides;
      mergedOverrides = rest;
    } else {
      mergedOverrides = prev.overrides;
    }
  }
  return {
    ...incoming,
    profiles: incoming.profiles.length > 0 ? incoming.profiles : prev.profiles,
    overrides: mergedOverrides,
  };
}

type PendingOptimisticMessage = {
  id: string;
  text: string;
  createdAt: number;
  baseSeq: number;
  dispatched: boolean;
  turnId?: string | null;
  source?: VoiceChatMessageSource;
};

type PendingAcceptedTurn = Readonly<{
  turnId: string;
  state: VoiceChatTurnItem['state'];
  messageId: string;
  createdAt: number;
}>;

export type RobotVoiceController = Readonly<{
  open: boolean;
  setOpen: (next: boolean) => void;
  toggleOpen: () => void;
  activeTab: RobotVoiceTab;
  setActiveTab: (tab: RobotVoiceTab) => void;
  serviceMode: VoiceChatServiceMode;
  isXiaosuanMode: boolean;
  phase: RobotVoicePhase;
  statusLabel: string;
  liveState: XiaosuanLiveState;
  emotion: XiaosuanEmotion;
  emotionLabel: string | null;
  quietMode: boolean;
  soundConfig: XiaosuanSoundConfigSnapshot | null;
  soundConfigBusy: boolean;
  dogVolume: number | null;
  pendingRemindersCount: number;
  hardwareBusy: boolean;
  styleDrawerOpen: boolean;
  setStyleDrawerOpen: (next: boolean) => void;
  onToggleStyleDrawer: () => void;
  drawerTab: VoiceDrawerTab;
  setDrawerTab: (tab: VoiceDrawerTab) => void;
  openPopover: VoicePanelPopover;
  setOpenPopover: (next: VoicePanelPopover) => void;
  togglePopover: (kind: Exclude<VoicePanelPopover, 'none'>) => void;
  activeMove: XiaosuanActiveMoveSnapshot | null;
  capabilities: RobotCapabilitiesSnapshot;
  capabilitiesSupported: boolean;
  capabilitiesBusy: boolean;
  dutyProfile: DutyProfileId;
  dutyProfileName: string;
  setDutyProfile: (profileId: DutyProfileId) => void;
  setCapabilityEnabled: (moduleId: CapabilityModuleId, enabled: boolean) => void;
  resetCapabilities: () => void;
  activeRoleId: string;
  activeRoleName: string;
  activeVoiceId: string;
  activeVoiceName: string;
  roleOptions: readonly XiaosuanPersonaOption[];
  voiceOptions: readonly XiaosuanPersonaOption[];
  personaBusy: boolean;
  noticeText: string | null;
  errorText: string | null;
  messages: readonly VoiceChatMessageItem[];
  pendingApprovals: readonly VoiceChatApprovalItem[];
  draft: string;
  setDraft: (value: string) => void;
  listening: boolean;
  speechSupported: boolean;
  busy: boolean;
  canSubmit?: boolean;
  canStop: boolean;
  activeTurnId: string | null;
  approvalBusyId: string | null;
  voiceReplyEnabled: boolean;
  onToggleVoiceReply: () => void;
  onToggleListening: () => void;
  onStartHoldVoice: () => void;
  onFinishHoldVoice: (cancelled?: boolean) => void;
  onSubmit: (overrideText?: string) => void;
  onCancelTurn: () => void;
  onBrakeMove: () => void;
  onEstopVoice: () => void;
  onRetryConnect: () => void;
  onWakeDog: () => void;
  onToggleQuietMode: () => void;
  onSetDogVolume: (volume: number) => void;
  onRefreshSoundConfig: () => Promise<XiaosuanSoundConfigSnapshot | null>;
  onUpdateSoundConfig: (patch: XiaosuanSoundConfigPatch) => Promise<boolean>;
  onPreviewEarcon: (earconId: string) => Promise<boolean>;
  onSelectRole: (roleId: string) => void;
  onSelectVoice: (voiceId: string) => void;
  onDecideApproval: (approvalId: string, approved: boolean) => void;
  onResetConversation: () => void;
  memoryPanelOpen: boolean;
  onToggleMemoryPanel: () => void;
  memoryFilter: VoiceMemoryFilter;
  setMemoryFilter: (next: VoiceMemoryFilter) => void;
  memoryQuery: string;
  setMemoryQuery: (value: string) => void;
  memoryDraft: string;
  setMemoryDraft: (value: string) => void;
  memoryRoomDraft: VoiceMemoryRoom;
  setMemoryRoomDraft: (room: VoiceMemoryRoom) => void;
  memoryPinOnAdd: boolean;
  onToggleMemoryPinOnAdd: () => void;
  editingMemoryId: string | null;
  editingMemoryText: string;
  setEditingMemoryText: (value: string) => void;
  editingMemoryRoom: VoiceMemoryRoom;
  setEditingMemoryRoom: (room: VoiceMemoryRoom) => void;
  onStartEditMemory: (item: VoiceMemoryItem) => void;
  onCancelEditMemory: () => void;
  onSaveEditMemory: () => void;
  memoryItems: readonly VoiceMemoryItem[];
  memoryRoomCounts: VoiceMemoryRoomCounts;
  memorySummary: string;
  memoryHasSessionContext: boolean;
  memoryLoading: boolean;
  memoryBusyId: string | null;
  memoryActionBusy: boolean;
  memoryError: string | null;
  onRefreshMemories: () => void;
  onAddMemory: (text: string, room?: VoiceMemoryRoom, pinned?: boolean) => void;
  onEditMemory: (id: string, text: string, room?: VoiceMemoryRoom) => void;
  onTogglePinMemory: (id: string, pinned: boolean) => void;
  onDeleteMemory: (id: string) => void;
  onClearMemorySession: () => void;
  reminders: readonly VoiceReminderItem[];
  reminderContentDraft: string;
  setReminderContentDraft: (value: string) => void;
  reminderTimeDraft: string;
  setReminderTimeDraft: (value: string) => void;
  reminderRepeatDraft: VoiceReminderRepeat;
  setReminderRepeatDraft: (value: VoiceReminderRepeat) => void;
  remindersLoading: boolean;
  remindersBusyId: string | null;
  remindersActionBusy: boolean;
  remindersError: string | null;
  onRefreshReminders: () => void;
  onAddReminder: (content: string, timeExpr: string, repeat?: VoiceReminderRepeat) => void;
  onSnoozeReminder: (id: string, minutes?: number) => void;
  onDeleteReminder: (id: string) => void;
  broadcastMode: boolean;
  onToggleBroadcastMode: () => void;
  onSendBroadcast: (overrideText?: string) => void;
  actionRailBusy: boolean;
  onRunBriefing: () => void;
  activeTimer: XiaosuanTimerSnapshot | null;
  timerRemainingSec: number | null;
  timerDisplayLabel: string | null;
  timerBusy: boolean;
  onStartTimer: (opts: { kind?: XiaosuanTimerKind; durationSec: number; label?: string; autoQuiet?: boolean }) => void;
  onPauseTimer: () => void;
  onResumeTimer: () => void;
  onCancelTimer: () => void;
}>;

const EMPTY_VOICE_MESSAGES: readonly VoiceChatMessageItem[] = Object.freeze([]);
const EMPTY_VOICE_APPROVALS: readonly VoiceChatApprovalItem[] = Object.freeze([]);
const EMPTY_VOICE_MEMORY_ITEMS: readonly VoiceMemoryItem[] = Object.freeze([]);
const EMPTY_VOICE_TURNS: readonly VoiceChatTurnItem[] = Object.freeze([]);
const EMPTY_VOICE_REMINDERS: readonly VoiceReminderItem[] = Object.freeze([]);

export function useRobotVoiceChat(options: {
  appActive: boolean;
  connected: boolean;
  endpoint?: string | null;
  host?: string | null;
  /** Optional target device / connection epoch key to isolate same-origin robot swaps (e.g. 192.168.50.1). */
  deviceSessionKey?: string | null;
  viewerToken?: string;
  allowLocalHttp?: boolean;
  volumePercent: number;
  voiceReplyEnabled: boolean;
  onToggleVoiceReply: () => void;
  onOpenConnection?: () => void;
}): RobotVoiceController {
  const {
    appActive,
    connected,
    endpoint,
    host,
    deviceSessionKey = null,
    viewerToken,
    allowLocalHttp = false,
    volumePercent,
    voiceReplyEnabled,
    onToggleVoiceReply,
    onOpenConnection,
  } = options;

  const [open, setOpenState] = useState(false);
  const [activeTab, setActiveTabState] = useState<RobotVoiceTab>('chat');
  const [styleDrawerOpen, setStyleDrawerOpenState] = useState(false);
  const [drawerTab, setDrawerTabState] = useState<VoiceDrawerTab>('style');
  const [openPopover, setOpenPopoverState] = useState<VoicePanelPopover>('none');
  const [capabilitiesState, setCapabilitiesState] = useState<RobotCapabilitiesSnapshot | null>(null);
  const [capabilitiesBusy, setCapabilitiesBusy] = useState(false);
  const [serviceState, setServiceState] = useState<'idle' | 'connecting' | 'ready' | 'unavailable'>('idle');
  const [serviceMode, setServiceMode] = useState<VoiceChatServiceMode>('conversation');
  const [activeServiceOrigin, setActiveServiceOrigin] = useState<string | null>(null);
  const [defaultModel, setDefaultModel] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<readonly VoiceChatMessageItem[]>([]);
  const [turns, setTurns] = useState<readonly VoiceChatTurnItem[]>([]);
  const [approvals, setApprovals] = useState<readonly VoiceChatApprovalItem[]>([]);
  const [draftState, setDraftState] = useState<{ scopeGen: number; text: string }>({ scopeGen: 1, text: '' });
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [hardwareBusy, setHardwareBusy] = useState(false);
  const [soundConfigBusy, setSoundConfigBusy] = useState(false);
  const [personaBusy, setPersonaBusy] = useState(false);
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [speechMode, setSpeechMode] = useState<'web' | 'native' | 'none'>('none');
  const [listening, setListening] = useState(false);

  const [xiaosuanStatus, setXiaosuanStatus] = useState<XiaosuanStatusSnapshot>(DEFAULT_XIAOSUAN_STATUS);
  const [roleOptions, setRoleOptions] = useState<readonly XiaosuanPersonaOption[]>(DEFAULT_XIAOSUAN_ROLES);
  const [voiceOptions, setVoiceOptions] = useState<readonly XiaosuanPersonaOption[]>(DEFAULT_XIAOSUAN_VOICES);
  const [personaLoaded, setPersonaLoaded] = useState(false);

  const [memoryFilter, setMemoryFilterState] = useState<VoiceMemoryFilter>('all');
  const [memoryQuery, setMemoryQueryState] = useState('');
  const [memoryDraft, setMemoryDraftState] = useState('');
  const [memoryRoomDraft, setMemoryRoomDraftState] = useState<VoiceMemoryRoom>('user_long_term');
  const [memoryPinOnAdd, setMemoryPinOnAddState] = useState(false);
  const [memoryEditSession, setMemoryEditSession] = useState<{
    scopeGen: number;
    editSeq: number;
    id: string | null;
    text: string;
    room: VoiceMemoryRoom;
  } | null>(null);
  const [memoryItems, setMemoryItems] = useState<readonly VoiceMemoryItem[]>([]);
  const [memoryRoomCounts, setMemoryRoomCounts] = useState<VoiceMemoryRoomCounts>(EMPTY_VOICE_MEMORY_ROOM_COUNTS);
  const [memorySummary, setMemorySummary] = useState('');
  const [memoryWorkingTurnCount, setMemoryWorkingTurnCount] = useState(0);
  const [memorySessionCleared, setMemorySessionCleared] = useState(false);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryBusyId, setMemoryBusyId] = useState<string | null>(null);
  const [memoryActionBusy, setMemoryActionBusy] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);

  const [reminders, setReminders] = useState<readonly VoiceReminderItem[]>([]);
  const [reminderContentDraft, setReminderContentDraftState] = useState('');
  const [reminderTimeDraft, setReminderTimeDraftState] = useState('10分钟后');
  const [reminderRepeatDraft, setReminderRepeatDraftState] = useState<VoiceReminderRepeat>('');
  const [remindersLoading, setRemindersLoading] = useState(false);
  const [remindersBusyId, setRemindersBusyId] = useState<string | null>(null);
  const [remindersActionBusy, setRemindersActionBusy] = useState(false);
  const [remindersError, setRemindersError] = useState<string | null>(null);

  const [broadcastMode, setBroadcastMode] = useState(false);
  const [actionRailBusy, setActionRailBusy] = useState(false);

  const [activeTimer, setActiveTimer] = useState<XiaosuanTimerSnapshot | null>(null);
  const [timerDisplaySec, setTimerDisplaySec] = useState<number | null>(null);
  const [timerBusy, setTimerBusy] = useState(false);

  const mountedRef = useRef(true);
  const listeningRef = useRef(false);
  const approvalBusyIdRef = useRef<string | null>(null);
  const sendRequestSeqRef = useRef(0);
  const activeSendSeqRef = useRef<number | null>(null);
  const activeSendAbortRef = useRef<AbortController | null>(null);
  const activeCapabilitiesAbortRef = useRef<AbortController | null>(null);
  const activeWakeAbortRef = useRef<AbortController | null>(null);
  const activeApprovalAbortRef = useRef<AbortController | null>(null);
  const activeCancelAbortRef = useRef<AbortController | null>(null);
  const connectRequestSeqRef = useRef(0);
  const activeConnectSeqRef = useRef<number | null>(null);
  const inFlightConnectRef = useRef<{
    scopeGen: number;
    scopeKey: string;
    sessionEpoch: number;
    estopEpoch: number;
    connectSeq: number;
    origin: string;
    controller: AbortController;
    owner: 'panel' | 'submit';
    submitWaiters: number;
    promise: Promise<Readonly<{
      origin: string;
      mode: VoiceChatServiceMode;
      conversationId: string | null;
      defaultModel: string | null;
    }> | null>;
  } | null>(null);
  const memoryEditSessionSeqRef = useRef(0);
  const memoryMutationSeqRef = useRef(0);
  const reminderMutationSeqRef = useRef(0);
  const resettingConversationRef = useRef(false);
  const speechCaptureRef = useRef<ActiveSpeechCapture | null>(null);
  const spokenIdsRef = useRef<Set<string>>(new Set());
  const lastSpokenSeqRef = useRef<number>(0);
  const spokenScopeKeyRef = useRef<string>('');
  const sessionEpochRef = useRef(0);
  const seededInitialHistoryRef = useRef(false);
  const optimisticPendingRef = useRef<PendingOptimisticMessage[]>([]);
  const pendingAcceptedTurnsRef = useRef<PendingAcceptedTurn[]>([]);
  const latestServerSeqRef = useRef(0);
  const conversationReadSeqRef = useRef(0);
  const lastAppliedConversationReadSeqRef = useRef(0);
  const estopSuppressedTurnIdsRef = useRef<Set<string>>(new Set());
  const estopSuppressedApprovalIdsRef = useRef<Set<string>>(new Set());
  const activeHardwareTokensRef = useRef<Set<symbol>>(new Set());
  const cancelHardwareTokenRef = useRef<symbol | null>(null);
  const beginHardwareOp = useCallback((label: string): symbol => {
    const token = Symbol(label);
    activeHardwareTokensRef.current.add(token);
    setHardwareBusy(true);
    return token;
  }, []);
  const endHardwareOp = useCallback((token: symbol | null | undefined, shouldPublish = true) => {
    if (!token) return;
    activeHardwareTokensRef.current.delete(token);
    if (shouldPublish && mountedRef.current) {
      setHardwareBusy(activeHardwareTokensRef.current.size > 0);
    }
  }, []);
  const hasActiveTurnRef = useRef(false);
  const turnsRef = useRef<readonly VoiceChatTurnItem[]>(EMPTY_VOICE_TURNS);
  const memoryFetchSeqRef = useRef(0);
  const remindersFetchSeqRef = useRef(0);
  const capabilitiesLoadedRef = useRef(false);
  const capabilitiesUnsupportedRef = useRef(false);
  const capabilitiesSyncSeqRef = useRef(0);
  const estopEpochRef = useRef(0);
  const brakeRequestSeqRef = useRef(0);
  const dogVolumeEpochRef = useRef(0);
  const quietModeEpochRef = useRef(0);
  const soundConfigEpochRef = useRef(0);
  const dogVolumePendingRef = useRef<number | null>(null);
  const dogVolumeInFlightRef = useRef(false);
  const dogVolumeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dogVolumeBaselineRef = useRef<number | null | undefined>(undefined);
  const quietModeInFlightRef = useRef(false);
  const soundConfigInFlightRef = useRef(false);
  const xiaosuanVolumeRef = useRef<number | null>(DEFAULT_XIAOSUAN_STATUS.volume);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const submitRef = useRef<(overrideText?: string) => void>(() => {});
  const autoProbedOriginRef = useRef<string | null>(null);
  const autoProbedResultRef = useRef<{ origin: string; probe: Awaited<ReturnType<typeof probeLingtuVoiceService>> } | null>(null);
  xiaosuanVolumeRef.current = xiaosuanStatus.volume;

  const resolvedOrigin = useMemo(
    () => (connected ? resolveRobotVoiceOrigin({ endpoint, host, allowLocalHttp }) : null),
    [allowLocalHttp, connected, endpoint, host],
  );
  const activeDraftScopeKey = `${deviceSessionKey ?? ''}::${resolvedOrigin ?? ''}`;
  const activeDraftScopeKeyRef = useRef(activeDraftScopeKey);
  const scopeGenRef = useRef(1);
  if (activeDraftScopeKeyRef.current !== activeDraftScopeKey) {
    activeDraftScopeKeyRef.current = activeDraftScopeKey;
    scopeGenRef.current += 1;
    sessionEpochRef.current += 1;
    sendRequestSeqRef.current += 1;
    activeSendSeqRef.current = null;
    activeSendAbortRef.current?.abort();
    activeSendAbortRef.current = null;
    activeCapabilitiesAbortRef.current?.abort();
    activeCapabilitiesAbortRef.current = null;
    activeWakeAbortRef.current?.abort();
    activeWakeAbortRef.current = null;
    activeApprovalAbortRef.current?.abort();
    activeApprovalAbortRef.current = null;
    activeCancelAbortRef.current?.abort();
    activeCancelAbortRef.current = null;
    pendingAcceptedTurnsRef.current = [];
    latestServerSeqRef.current = 0;
    conversationReadSeqRef.current = 0;
    lastAppliedConversationReadSeqRef.current = 0;
    estopSuppressedTurnIdsRef.current.clear();
    estopSuppressedApprovalIdsRef.current.clear();
    activeHardwareTokensRef.current.clear();
    cancelHardwareTokenRef.current = null;
    hasActiveTurnRef.current = false;
    capabilitiesSyncSeqRef.current += 1;
    connectRequestSeqRef.current += 1;
    activeConnectSeqRef.current = null;
    inFlightConnectRef.current?.controller.abort();
    inFlightConnectRef.current = null;
    memoryMutationSeqRef.current += 1;
    reminderMutationSeqRef.current += 1;
    approvalBusyIdRef.current = null;
    resettingConversationRef.current = false;
  }
  const renderScopeGen = scopeGenRef.current;
  const [scopedStateOwnerGen, setScopedStateOwnerGen] = useState(renderScopeGen);
  const scopeReady = scopedStateOwnerGen === renderScopeGen;
  const approvalsRef = useRef<readonly VoiceChatApprovalItem[]>(EMPTY_VOICE_APPROVALS);
  approvalsRef.current = scopeReady ? approvals : EMPTY_VOICE_APPROVALS;
  turnsRef.current = scopeReady ? turns : EMPTY_VOICE_TURNS;
  hasActiveTurnRef.current = scopeReady && turns.some(t => t.state === 'running' || t.state === 'queued');

  const isScopeCurrent = useCallback(
    (expectedGen: number, expectedScopeKey: string, expectedEpoch?: number): boolean => (
      mountedRef.current
      && scopeGenRef.current === expectedGen
      && activeDraftScopeKeyRef.current === expectedScopeKey
      && (expectedEpoch === undefined || sessionEpochRef.current === expectedEpoch)
    ),
    [],
  );

  const draft = scopeReady && draftState.scopeGen === renderScopeGen ? draftState.text : '';
  const activeMemoryEdit =
    scopeReady && memoryEditSession && memoryEditSession.scopeGen === renderScopeGen
      ? memoryEditSession
      : null;
  const renderedMemoryEditSeq = activeMemoryEdit?.editSeq ?? 0;
  const editingMemoryId = activeMemoryEdit?.id ?? null;
  const editingMemoryText = activeMemoryEdit?.text ?? '';
  const editingMemoryRoom: VoiceMemoryRoom = activeMemoryEdit?.room ?? 'user_long_term';

  const setDraft = useCallback((value: string) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setDraftState({ scopeGen: renderScopeGen, text: value });
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);
  const setMemoryQuery = useCallback((value: string) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setMemoryQueryState(value);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);
  const setMemoryDraft = useCallback((value: string) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setMemoryDraftState(value);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);
  const setMemoryRoomDraft = useCallback((room: VoiceMemoryRoom) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setMemoryRoomDraftState(room);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);
  const setEditingMemoryText = useCallback((value: string) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setMemoryEditSession(prev => {
      if (renderedMemoryEditSeq > 0) {
        if (!prev || prev.scopeGen !== renderScopeGen || prev.editSeq !== renderedMemoryEditSeq) {
          return prev;
        }
        return { ...prev, text: value };
      }
      if (prev && prev.scopeGen === renderScopeGen && prev.editSeq > 0) {
        return prev;
      }
      return prev && prev.scopeGen === renderScopeGen
        ? { ...prev, text: value }
        : { scopeGen: renderScopeGen, editSeq: 0, id: null, text: value, room: 'user_long_term' };
    });
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen, renderedMemoryEditSeq]);
  const setEditingMemoryRoom = useCallback((room: VoiceMemoryRoom) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setMemoryEditSession(prev => {
      if (renderedMemoryEditSeq > 0) {
        if (!prev || prev.scopeGen !== renderScopeGen || prev.editSeq !== renderedMemoryEditSeq) {
          return prev;
        }
        return { ...prev, room };
      }
      if (prev && prev.scopeGen === renderScopeGen && prev.editSeq > 0) {
        return prev;
      }
      return prev && prev.scopeGen === renderScopeGen
        ? { ...prev, room }
        : { scopeGen: renderScopeGen, editSeq: 0, id: null, text: '', room };
    });
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen, renderedMemoryEditSeq]);
  const setReminderContentDraft = useCallback((value: string) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setReminderContentDraftState(value);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);
  const setReminderTimeDraft = useCallback((value: string) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setReminderTimeDraftState(value);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);
  const setReminderRepeatDraft = useCallback((value: VoiceReminderRepeat) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setReminderRepeatDraftState(value);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);
  const setStyleDrawerOpen = useCallback((next: boolean) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setStyleDrawerOpenState(next);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);

  const showNotice = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setNoticeText(clean);
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      if (mountedRef.current) setNoticeText(null);
    }, 2_200);
  }, []);

  useIsomorphicLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      listeningRef.current = false;
      approvalBusyIdRef.current = null;
      sendRequestSeqRef.current += 1;
      activeSendSeqRef.current = null;
      activeSendAbortRef.current?.abort();
      activeSendAbortRef.current = null;
      activeCapabilitiesAbortRef.current?.abort();
      activeCapabilitiesAbortRef.current = null;
      activeWakeAbortRef.current?.abort();
      activeWakeAbortRef.current = null;
      activeApprovalAbortRef.current?.abort();
      activeApprovalAbortRef.current = null;
      activeCancelAbortRef.current?.abort();
      activeCancelAbortRef.current = null;
      activeHardwareTokensRef.current.clear();
      cancelHardwareTokenRef.current = null;
      pendingAcceptedTurnsRef.current = [];
      latestServerSeqRef.current = 0;
      capabilitiesSyncSeqRef.current += 1;
      connectRequestSeqRef.current += 1;
      activeConnectSeqRef.current = null;
      inFlightConnectRef.current?.controller.abort();
      inFlightConnectRef.current = null;
      memoryMutationSeqRef.current += 1;
      reminderMutationSeqRef.current += 1;
      resettingConversationRef.current = false;
      speechSessionSeqRef.current += 1;
      speechFinishingSeqRef.current = null;
      if (noticeTimerRef.current) {
        clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      if (dogVolumeDebounceRef.current) {
        clearTimeout(dogVolumeDebounceRef.current);
        dogVolumeDebounceRef.current = null;
      }
      dogVolumePendingRef.current = null;
      dogVolumeInFlightRef.current = false;
      dogVolumeBaselineRef.current = undefined;
      quietModeInFlightRef.current = false;
      soundConfigInFlightRef.current = false;
      speechCaptureRef.current?.cancel();
      speechCaptureRef.current = null;
      stopRobotVoiceReply();
    };
  }, []);

  useEffect(() => {
    void detectSpeechInputMode().then(mode => {
      if (mountedRef.current) setSpeechMode(mode);
    });
  }, []);

  const speechSessionSeqRef = useRef(0);
  const speechFinishingSeqRef = useRef<number | null>(null);
  const scopedServiceOrigin = scopeReady ? activeServiceOrigin : null;
  const activeOriginRef = useRef<string | null>(scopedServiceOrigin ?? resolvedOrigin);
  activeOriginRef.current = scopedServiceOrigin ?? resolvedOrigin;
  const effectiveRenderServiceState = !scopeReady
    ? 'idle'
    : (serviceState === 'connecting' && activeConnectSeqRef.current === null && !resettingConversationRef.current
      ? 'idle'
      : serviceState);
  const serviceStateRef = useRef(effectiveRenderServiceState);
  serviceStateRef.current = effectiveRenderServiceState;
  const serviceModeRef = useRef(scopeReady ? serviceMode : 'conversation');
  serviceModeRef.current = scopeReady ? serviceMode : 'conversation';
  const conversationIdRef = useRef(scopeReady ? conversationId : null);
  conversationIdRef.current = scopeReady ? conversationId : null;
  const defaultModelRef = useRef<string | null>(scopeReady ? defaultModel : null);
  defaultModelRef.current = scopeReady ? defaultModel : null;
  const deviceSessionKeyRef = useRef(deviceSessionKey ?? '');
  deviceSessionKeyRef.current = deviceSessionKey ?? '';
  const [connectRetrySeq, setConnectRetrySeq] = useState(0);

  const stopListening = useCallback((cancelOnly = false) => {
    listeningRef.current = false;
    const active = speechCaptureRef.current;
    speechCaptureRef.current = null;
    if (cancelOnly) {
      speechSessionSeqRef.current += 1;
      speechFinishingSeqRef.current = null;
      active?.cancel();
    } else if (active) {
      // Normal Web release: keep current captureSeq alive for its single trailing onFinal/onEnd
      // emitted by recognition.stop(), while marking it finishing so no further interim writes occur.
      speechFinishingSeqRef.current = speechSessionSeqRef.current;
      active.stop();
    }
    setListening(false);
  }, []);

  useEffect(() => {
    if (!appActive) {
      // Launching Android's native ACTION_RECOGNIZE_SPEECH activity transiently backgrounds the host Activity;
      // cancelling native speech here would discard every spoken transcript before OnActivityResult returns.
      if (speechMode !== 'native') {
        stopListening(true);
      }
      stopRobotVoiceReply();
    }
  }, [appActive, speechMode, stopListening]);

  // Reset session state whenever robot origin or device scope generation changes.
  useEffect(() => {
    stopListening(true);
    stopRobotVoiceReply();
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    if (dogVolumeDebounceRef.current) {
      clearTimeout(dogVolumeDebounceRef.current);
      dogVolumeDebounceRef.current = null;
    }
    dogVolumePendingRef.current = null;
    dogVolumeInFlightRef.current = false;
    dogVolumeBaselineRef.current = undefined;
    quietModeInFlightRef.current = false;
    soundConfigInFlightRef.current = false;
    dogVolumeEpochRef.current += 1;
    quietModeEpochRef.current += 1;
    soundConfigEpochRef.current += 1;
    estopEpochRef.current += 1;
    sessionEpochRef.current += 1;
    sendRequestSeqRef.current += 1;
    activeSendSeqRef.current = null;
    activeSendAbortRef.current?.abort();
    activeSendAbortRef.current = null;
    activeCapabilitiesAbortRef.current?.abort();
    activeCapabilitiesAbortRef.current = null;
    activeWakeAbortRef.current?.abort();
    activeWakeAbortRef.current = null;
    activeApprovalAbortRef.current?.abort();
    activeApprovalAbortRef.current = null;
    activeCancelAbortRef.current?.abort();
    activeCancelAbortRef.current = null;
    pendingAcceptedTurnsRef.current = [];
    latestServerSeqRef.current = 0;
    conversationReadSeqRef.current = 0;
    lastAppliedConversationReadSeqRef.current = 0;
    estopSuppressedTurnIdsRef.current.clear();
    estopSuppressedApprovalIdsRef.current.clear();
    activeHardwareTokensRef.current.clear();
    cancelHardwareTokenRef.current = null;
    hasActiveTurnRef.current = false;
    turnsRef.current = EMPTY_VOICE_TURNS;
    connectRequestSeqRef.current += 1;
    activeConnectSeqRef.current = null;
    inFlightConnectRef.current?.controller.abort();
    inFlightConnectRef.current = null;
    memoryMutationSeqRef.current += 1;
    reminderMutationSeqRef.current += 1;
    resettingConversationRef.current = false;
    brakeRequestSeqRef.current += 1;
    setHardwareBusy(false);
    autoProbedOriginRef.current = null;
    autoProbedResultRef.current = null;
    serviceStateRef.current = 'idle';
    serviceModeRef.current = 'conversation';
    conversationIdRef.current = null;
    defaultModelRef.current = null;
    approvalsRef.current = EMPTY_VOICE_APPROVALS;
    activeOriginRef.current = resolvedOrigin;
    setServiceState('idle');
    setServiceMode('conversation');
    setActiveServiceOrigin(null);
    setDefaultModel(null);
    setConversationId(null);
    setSending(false);
    approvalBusyIdRef.current = null;
    setApprovalBusyId(null);
    setDraftState({ scopeGen: renderScopeGen, text: '' });
    setMessages([]);
    setTurns([]);
    setApprovals([]);
    setErrorText(null);
    setNoticeText(null);
    setStyleDrawerOpenState(false);
    setDrawerTabState('style');
    setOpenPopoverState('none');
    setCapabilitiesState(null);
    setCapabilitiesBusy(false);
    setActiveTabState('chat');
    setXiaosuanStatus(DEFAULT_XIAOSUAN_STATUS);
    setRoleOptions(DEFAULT_XIAOSUAN_ROLES);
    setVoiceOptions(DEFAULT_XIAOSUAN_VOICES);
    setPersonaLoaded(false);
    setPersonaBusy(false);
    setSoundConfigBusy(false);
    spokenIdsRef.current.clear();
    lastSpokenSeqRef.current = 0;
    spokenScopeKeyRef.current = `${deviceSessionKey ?? ''}::${resolvedOrigin ?? ''}::`;
    seededInitialHistoryRef.current = false;
    optimisticPendingRef.current = [];
    memoryFetchSeqRef.current += 1;
    remindersFetchSeqRef.current += 1;
    capabilitiesLoadedRef.current = false;
    capabilitiesUnsupportedRef.current = false;
    capabilitiesSyncSeqRef.current += 1;
    setMemoryFilterState('all');
    setMemoryQueryState('');
    setMemoryDraftState('');
    setMemoryRoomDraftState('user_long_term');
    setMemoryPinOnAddState(false);
    memoryEditSessionSeqRef.current += 1;
    setMemoryEditSession(null);
    setMemoryItems([]);
    setMemoryRoomCounts(EMPTY_VOICE_MEMORY_ROOM_COUNTS);
    setMemorySummary('');
    setMemoryWorkingTurnCount(0);
    setMemorySessionCleared(false);
    setMemoryLoading(false);
    setMemoryBusyId(null);
    setMemoryActionBusy(false);
    setMemoryError(null);
    setReminders([]);
    setReminderContentDraftState('');
    setReminderTimeDraftState('10分钟后');
    setReminderRepeatDraftState('');
    setRemindersLoading(false);
    setRemindersBusyId(null);
    setRemindersActionBusy(false);
    setRemindersError(null);
    setBroadcastMode(false);
    setActionRailBusy(false);
    setActiveTimer(null);
    setTimerDisplaySec(null);
    setTimerBusy(false);
    setScopedStateOwnerGen(renderScopeGen);
  }, [activeDraftScopeKey, deviceSessionKey, renderScopeGen, resolvedOrigin, stopListening]);

  const isXiaosuanMode = serviceMode === 'xiaosuan';
  const capabilitiesSupported = isXiaosuanMode && capabilitiesState !== null;
  const capabilities = capabilitiesState ?? DEFAULT_LEGACY_CAPABILITIES;
  const modMemory = !isXiaosuanMode || capabilities.modules.memory;
  const modInfoReminders = !isXiaosuanMode || capabilities.modules.info_reminders;

  const syncActiveTimer = useCallback((next: XiaosuanTimerSnapshot | null) => {
    setActiveTimer(prev => {
      if (prev === next) return prev;
      if (!prev || !next) return next;
      if (
        prev.id === next.id
        && prev.state === next.state
        && prev.remainingSec === next.remainingSec
        && prev.durationSec === next.durationSec
        && prev.label === next.label
      ) {
        return prev;
      }
      return next;
    });
    const nextSec = next ? Math.max(0, Math.floor(next.remainingSec)) : null;
    setTimerDisplaySec(prev => (prev === nextSec ? prev : nextSec));
  }, []);

  const captureAudioPollEpochs = useCallback(
    () => ({
      volumeEpoch: dogVolumeEpochRef.current,
      quietEpoch: quietModeEpochRef.current,
      soundEpoch: soundConfigEpochRef.current,
      capabilitiesEpoch: capabilitiesSyncSeqRef.current,
      startedWhileCapMutating: activeCapabilitiesAbortRef.current !== null,
    }),
    [],
  );

  const applyXiaosuanStatusPatch = useCallback(
    (
      patch: Partial<XiaosuanStatusSnapshot>,
      expectedEpochs?: Readonly<{ volumeEpoch?: number; quietEpoch?: number; soundEpoch?: number; capabilitiesEpoch?: number; startedWhileCapMutating?: boolean }>,
    ) => {
      const keepVolume =
        dogVolumePendingRef.current !== null
        || dogVolumeInFlightRef.current
        || (expectedEpochs?.volumeEpoch !== undefined && expectedEpochs.volumeEpoch !== dogVolumeEpochRef.current);
      const keepQuiet =
        quietModeInFlightRef.current
        || (expectedEpochs?.quietEpoch !== undefined && expectedEpochs.quietEpoch !== quietModeEpochRef.current);
      const keepSound =
        soundConfigInFlightRef.current
        || (expectedEpochs?.soundEpoch !== undefined && expectedEpochs.soundEpoch !== soundConfigEpochRef.current);
      const keepCapabilities =
        activeCapabilitiesAbortRef.current !== null
        || expectedEpochs?.startedWhileCapMutating === true
        || (expectedEpochs?.capabilitiesEpoch !== undefined && expectedEpochs.capabilitiesEpoch !== capabilitiesSyncSeqRef.current);

      setXiaosuanStatus(prev => {
        const merged: XiaosuanStatusSnapshot = {
          ...prev,
          ...patch,
          volume: keepVolume ? prev.volume : ('volume' in patch ? patch.volume ?? prev.volume : prev.volume),
          quietMode: keepQuiet ? prev.quietMode : ('quietMode' in patch && patch.quietMode !== undefined ? patch.quietMode : prev.quietMode),
          soundConfig: keepSound ? prev.soundConfig : (patch.soundConfig ?? prev.soundConfig),
          profile: keepCapabilities ? prev.profile : (patch.profile ?? prev.profile),
          profileName: keepCapabilities ? prev.profileName : (patch.profileName ?? prev.profileName),
          capabilities: keepCapabilities ? prev.capabilities : (patch.capabilities ?? prev.capabilities),
        };
        return JSON.stringify(prev) === JSON.stringify(merged) ? prev : merged;
      });
      if ('activeTimer' in patch) {
        syncActiveTimer(patch.activeTimer ?? null);
      }
      if (!keepCapabilities && patch.capabilities) {
        setCapabilitiesState(prev => mergeCapabilitiesSnapshot(prev, patch.capabilities!));
      }
    },
    [syncActiveTimer],
  );

  const applyXiaosuanStatus = useCallback(
    (
      next: XiaosuanStatusSnapshot,
      expectedEpochs?: Readonly<{ volumeEpoch?: number; quietEpoch?: number; soundEpoch?: number; capabilitiesEpoch?: number; startedWhileCapMutating?: boolean }>,
    ) => {
      const keepVolume =
        dogVolumePendingRef.current !== null
        || dogVolumeInFlightRef.current
        || (expectedEpochs?.volumeEpoch !== undefined && expectedEpochs.volumeEpoch !== dogVolumeEpochRef.current);
      const keepQuiet =
        quietModeInFlightRef.current
        || (expectedEpochs?.quietEpoch !== undefined && expectedEpochs.quietEpoch !== quietModeEpochRef.current);
      const keepSound =
        soundConfigInFlightRef.current
        || (expectedEpochs?.soundEpoch !== undefined && expectedEpochs.soundEpoch !== soundConfigEpochRef.current);
      const keepCapabilities =
        activeCapabilitiesAbortRef.current !== null
        || expectedEpochs?.startedWhileCapMutating === true
        || (expectedEpochs?.capabilitiesEpoch !== undefined && expectedEpochs.capabilitiesEpoch !== capabilitiesSyncSeqRef.current);

      setXiaosuanStatus(prev => {
        const merged: XiaosuanStatusSnapshot = {
          ...next,
          volume: keepVolume ? prev.volume : next.volume,
          quietMode: keepQuiet ? prev.quietMode : next.quietMode,
          soundConfig: keepSound ? prev.soundConfig : (next.soundConfig ?? prev.soundConfig),
          profile: keepCapabilities ? prev.profile : next.profile,
          profileName: keepCapabilities ? prev.profileName : next.profileName,
          capabilities: keepCapabilities ? prev.capabilities : (next.capabilities ?? prev.capabilities),
        };
        return JSON.stringify(prev) === JSON.stringify(merged) ? prev : merged;
      });
      syncActiveTimer(next.activeTimer);
      if (!keepCapabilities && next.capabilities) {
        setCapabilitiesState(prev => mergeCapabilitiesSnapshot(prev, next.capabilities!));
      }
    },
    [syncActiveTimer],
  );

  // Smooth 1-second local countdown ticker while an active timer is running (avoids hammering :8770).
  useEffect(() => {
    if (!scopeReady || !appActive || !modInfoReminders || !activeTimer || activeTimer.state !== 'running') return;
    const ticker = setInterval(() => {
      setTimerDisplaySec(prev => {
        if (prev === null || prev <= 0) return 0;
        return prev - 1;
      });
    }, 1_000);
    return () => clearInterval(ticker);
  }, [activeTimer?.id, activeTimer?.state, appActive, modInfoReminders, scopeReady]);

  const reconcileOptimisticMessages = useCallback(
    (
      incoming: readonly VoiceChatMessageItem[],
      options?: Readonly<{ isInitialHistory?: boolean }>,
    ): readonly VoiceChatMessageItem[] => {
      const pending = optimisticPendingRef.current;
      if (pending.length === 0) return incoming;
      const now = Date.now();
      const isInitialHistory = Boolean(options?.isInitialHistory);
      const stillPending: PendingOptimisticMessage[] = [];
      for (const item of pending) {
        if (now - item.createdAt > 15_000) continue;
        // Never allow initial historical messages or snapshots arriving before dispatch
        // to mark a not-yet-dispatched submission as confirmed.
        if (!item.dispatched || isInitialHistory) {
          stillPending.push(item);
          continue;
        }
        const matchedByIdOrTurn = incoming.some(
          msg => msg.id === item.id || (Boolean(item.turnId) && msg.turnId === item.turnId && msg.role === 'user'),
        );
        const matchedByNewerSeq = !matchedByIdOrTurn && incoming.some(
          msg => msg.role === 'user'
            && msg.seq > item.baseSeq
            && msg.text.trim() === item.text
            && (!item.source || !msg.source || msg.source === item.source),
        );
        if (!matchedByIdOrTurn && !matchedByNewerSeq) {
          stillPending.push(item);
        }
      }
      optimisticPendingRef.current = stillPending;
      if (stillPending.length === 0) return incoming;
      let nextSeq = incoming.reduce((acc, msg) => Math.max(acc, msg.seq), 0);
      const extras: VoiceChatMessageItem[] = stillPending.map(item => {
        nextSeq += 1;
        return {
          id: item.id,
          seq: nextSeq,
          role: 'user',
          text: item.text,
          turnId: item.turnId ?? `pending_${item.id}`,
          source: item.source ?? 'app',
        };
      });
      return [...incoming, ...extras];
    },
    [],
  );

  const applySnapshot = useCallback(
    (
      snapshot: Awaited<ReturnType<typeof readLingtuVoiceConversation>>,
      allowAutoSpeak: boolean,
      isXiaosuan = false,
      expectedEpochs?: Readonly<{ volumeEpoch?: number; quietEpoch?: number; soundEpoch?: number; capabilitiesEpoch?: number; startedWhileCapMutating?: boolean }>,
      sessionGuard?: Readonly<{
        expectedEpoch: number;
        expectedEstopEpoch?: number;
        expectedOrigin?: string;
        expectedConversationId?: string | null;
        expectedScopeGen?: number;
        expectedScopeKey?: string;
        isInitialHistory?: boolean;
        snapshotReadSeq?: number;
      }>,
    ) => {
      if (sessionGuard) {
        if (sessionGuard.expectedEpoch !== sessionEpochRef.current) return;
        if (sessionGuard.expectedEstopEpoch !== undefined && sessionGuard.expectedEstopEpoch !== estopEpochRef.current) return;
        if (sessionGuard.expectedScopeGen !== undefined && sessionGuard.expectedScopeGen !== scopeGenRef.current) return;
        if (sessionGuard.expectedScopeKey !== undefined && sessionGuard.expectedScopeKey !== activeDraftScopeKeyRef.current) return;
        if (sessionGuard.expectedOrigin && activeOriginRef.current && sessionGuard.expectedOrigin !== activeOriginRef.current) {
          return;
        }
        if (
          sessionGuard.expectedConversationId !== undefined
          && sessionGuard.expectedConversationId !== conversationIdRef.current
        ) {
          return;
        }
        if (
          sessionGuard.snapshotReadSeq !== undefined
          && sessionGuard.snapshotReadSeq < lastAppliedConversationReadSeqRef.current
        ) {
          return;
        }
        if (sessionGuard.snapshotReadSeq !== undefined) {
          lastAppliedConversationReadSeqRef.current = sessionGuard.snapshotReadSeq;
        }
      }
      const scopeKey = `${deviceSessionKeyRef.current}::${activeOriginRef.current ?? ''}::${conversationIdRef.current ?? ''}`;
      if (spokenScopeKeyRef.current !== scopeKey) {
        spokenIdsRef.current.clear();
        lastSpokenSeqRef.current = 0;
        seededInitialHistoryRef.current = false;
        spokenScopeKeyRef.current = scopeKey;
      }
      const incomingMaxSeq = snapshot.messages.reduce((acc, msg) => Math.max(acc, msg.seq), 0);
      if (incomingMaxSeq > latestServerSeqRef.current) {
        latestServerSeqRef.current = incomingMaxSeq;
      }
      const mergedMessages = reconcileOptimisticMessages(snapshot.messages, {
        isInitialHistory: sessionGuard?.isInitialHistory,
      });
      const now = Date.now();
      const visibleServerTurns = snapshot.turns.filter(
        t => !((t.state === 'queued' || t.state === 'running') && estopSuppressedTurnIdsRef.current.has(t.turnId)),
      );
      const stillPendingTurns = pendingAcceptedTurnsRef.current.filter(pt => (
        now - pt.createdAt <= 15_000
        && !estopSuppressedTurnIdsRef.current.has(pt.turnId)
        && !snapshot.turns.some(t => t.turnId === pt.turnId)
        && !snapshot.messages.some(m => m.turnId === pt.turnId && m.role === 'assistant')
      ));
      pendingAcceptedTurnsRef.current = stillPendingTurns;
      const mergedTurns: readonly VoiceChatTurnItem[] = stillPendingTurns.length > 0
        ? [
          ...visibleServerTurns,
          ...stillPendingTurns.map(pt => ({ turnId: pt.turnId, state: pt.state, messageId: pt.messageId })),
        ]
        : visibleServerTurns;
      const visibleApprovals = snapshot.approvals.filter(
        a => !estopSuppressedApprovalIdsRef.current.has(a.approvalId) && !estopSuppressedTurnIdsRef.current.has(a.turnId),
      );
      approvalsRef.current = visibleApprovals;
      turnsRef.current = mergedTurns;
      hasActiveTurnRef.current = mergedTurns.some(t => t.state === 'running' || t.state === 'queued');
      setMessages(mergedMessages);
      setTurns(mergedTurns);
      setApprovals(visibleApprovals);
      if (snapshot.statusPatch) {
        applyXiaosuanStatusPatch(snapshot.statusPatch, expectedEpochs);
      } else if (snapshot.status) {
        applyXiaosuanStatus(snapshot.status, expectedEpochs);
      }

      const rememberSpoken = (id: string, seq?: number) => {
        const set = spokenIdsRef.current;
        set.add(id);
        while (set.size > 200) {
          const oldest = set.values().next().value;
          if (oldest === undefined) break;
          set.delete(oldest);
        }
        if (typeof seq === 'number' && Number.isFinite(seq) && seq > lastSpokenSeqRef.current) {
          lastSpokenSeqRef.current = seq;
        }
      };

      const turnMap = new Map(snapshot.turns.map(t => [t.turnId, t]));

      if (!seededInitialHistoryRef.current) {
        let maxCompletedSeq = lastSpokenSeqRef.current;
        for (const msg of mergedMessages) {
          if (msg.role !== 'assistant') continue;
          const turn = turnMap.get(msg.turnId);
          if (!turn || turn.state === 'completed') {
            rememberSpoken(msg.id);
            if (typeof msg.seq === 'number' && Number.isFinite(msg.seq) && msg.seq > maxCompletedSeq) {
              maxCompletedSeq = msg.seq;
            }
          }
        }
        lastSpokenSeqRef.current = maxCompletedSeq;
        seededInitialHistoryRef.current = true;
        return;
      }

      if (!allowAutoSpeak) return;
      // Only genuinely active turns hold back the spoken seq watermark; historical terminal
      // states (cancelled/failed/interrupted) must never freeze lastSpokenSeqRef across >200 messages.
      const hasInFlightTurn = snapshot.turns.some(
        t => t.state === 'queued' || t.state === 'running',
      );
      for (const msg of mergedMessages) {
        if (msg.role !== 'assistant' || !msg.text.trim()) continue;
        if (spokenIdsRef.current.has(msg.id)) continue;
        const turn = turnMap.get(msg.turnId);
        if (turn && turn.state !== 'completed') continue;
        if (msg.turnId && estopSuppressedTurnIdsRef.current.has(msg.turnId)) {
          rememberSpoken(msg.id, hasInFlightTurn ? undefined : msg.seq);
          continue;
        }
        if (typeof msg.seq === 'number' && Number.isFinite(msg.seq) && msg.seq <= lastSpokenSeqRef.current) {
          continue;
        }
        rememberSpoken(msg.id, hasInFlightTurn ? undefined : msg.seq);
        speakRobotVoiceReply(msg.text, volumePercent, voiceReplyEnabled);
      }
    },
    [applyXiaosuanStatus, applyXiaosuanStatusPatch, reconcileOptimisticMessages, voiceReplyEnabled, volumePercent],
  );

  // Silent presence discovery on connect so HUD dock pill reflects live Xiaosuan state immediately.
  useEffect(() => {
    if (!scopeReady || !appActive || !resolvedOrigin || open) return;
    if (serviceState !== 'idle' || autoProbedOriginRef.current === resolvedOrigin) return;
    autoProbedOriginRef.current = resolvedOrigin;

    const controller = new AbortController();
    const probeEpoch = estopEpochRef.current;
    const probeCapSyncSeq = capabilitiesSyncSeqRef.current;
    const probeScopeGen = renderScopeGen;
    const probeScopeKey = activeDraftScopeKey;
    const probeSessionEpoch = sessionEpochRef.current;
    void (async () => {
      try {
        const cachedProbe = autoProbedResultRef.current?.origin === resolvedOrigin
          ? autoProbedResultRef.current.probe
          : null;
        autoProbedResultRef.current = null;
        const probe = cachedProbe ?? await probeLingtuVoiceService({
          origin: resolvedOrigin,
          viewerToken,
          allowLocalHttp,
          signal: controller.signal,
        });
        if (
          !isScopeCurrent(probeScopeGen, probeScopeKey, probeSessionEpoch)
          || controller.signal.aborted
          || probeEpoch !== estopEpochRef.current
        ) return;
        const targetOrigin = probe.serviceOrigin || resolvedOrigin;
        autoProbedResultRef.current = { origin: resolvedOrigin, probe };
        setActiveServiceOrigin(targetOrigin);
        setServiceMode(probe.mode);
        defaultModelRef.current = probe.defaultModel;
        setDefaultModel(probe.defaultModel);
        if (probe.mode === 'xiaosuan') {
          if (probe.initialStatus) {
            applyXiaosuanStatus(probe.initialStatus, { capabilitiesEpoch: probeCapSyncSeq });
          }
          serviceStateRef.current = 'ready';
          serviceModeRef.current = 'xiaosuan';
          activeOriginRef.current = targetOrigin;
          setServiceState('ready');
        }
      } catch {
        /* Stay idle until user opens the voice panel explicitly. */
      }
    })();
    return () => controller.abort();
  }, [activeDraftScopeKey, allowLocalHttp, appActive, applyXiaosuanStatus, isScopeCurrent, open, renderScopeGen, resolvedOrigin, scopeReady, serviceState, viewerToken]);

  const ensureConnected = useCallback(
    (params: {
      owner: 'panel' | 'submit';
      origin: string;
      opScopeGen: number;
      opScopeKey: string;
      opSessionEpoch: number;
    }): {
      connectSeq: number;
      reused: boolean;
      promise: Promise<Readonly<{
        origin: string;
        mode: VoiceChatServiceMode;
        conversationId: string | null;
        defaultModel: string | null;
      }> | null>;
    } => {
      const curState = serviceStateRef.current;
      const curMode = serviceModeRef.current;
      const curConvId = conversationIdRef.current;
      const curOrigin = activeOriginRef.current ?? params.origin;
      const curDefaultModel = defaultModelRef.current;
      const connectEstopEpoch = estopEpochRef.current;
      const connectCapSyncSeq = capabilitiesSyncSeqRef.current;
      if (
        curState === 'ready'
        && (curMode === 'instruction' || curMode === 'xiaosuan' || Boolean(curConvId))
      ) {
        return {
          connectSeq: connectRequestSeqRef.current,
          reused: true,
          promise: Promise.resolve({
            origin: curOrigin,
            mode: curMode,
            conversationId: curConvId,
            defaultModel: curDefaultModel,
          }),
        };
      }
      const existing = inFlightConnectRef.current;
      if (
        existing
        && existing.scopeGen === params.opScopeGen
        && existing.scopeKey === params.opScopeKey
        && existing.sessionEpoch === params.opSessionEpoch
        && existing.estopEpoch === connectEstopEpoch
        && existing.origin === params.origin
        && !existing.controller.signal.aborted
      ) {
        if (params.owner === 'submit') {
          existing.submitWaiters += 1;
        }
        return { connectSeq: existing.connectSeq, reused: true, promise: existing.promise };
      }
      if (existing) {
        existing.controller.abort();
        inFlightConnectRef.current = null;
      }

      const controller = new AbortController();
      const connectReqSeq = ++connectRequestSeqRef.current;
      activeConnectSeqRef.current = connectReqSeq;
      serviceStateRef.current = 'connecting';
      setServiceState('connecting');
      setErrorText(null);

      const isConnectCurrent = () => (
        isScopeCurrent(params.opScopeGen, params.opScopeKey, params.opSessionEpoch)
        && estopEpochRef.current === connectEstopEpoch
        && !controller.signal.aborted
        && connectRequestSeqRef.current === connectReqSeq
      );

      const entry: NonNullable<typeof inFlightConnectRef.current> = {
        scopeGen: params.opScopeGen,
        scopeKey: params.opScopeKey,
        sessionEpoch: params.opSessionEpoch,
        estopEpoch: connectEstopEpoch,
        connectSeq: connectReqSeq,
        origin: params.origin,
        controller,
        owner: params.owner,
        submitWaiters: params.owner === 'submit' ? 1 : 0,
        promise: Promise.resolve(null),
      };

      entry.promise = (async () => {
        try {
          const cachedProbe = autoProbedResultRef.current?.origin === params.origin
            ? autoProbedResultRef.current.probe
            : null;
          autoProbedResultRef.current = null;
          const probe = cachedProbe ?? await probeLingtuVoiceService({
            origin: params.origin,
            viewerToken,
            allowLocalHttp,
            signal: controller.signal,
          });
          if (!isConnectCurrent()) return null;
          const targetOrigin = probe.serviceOrigin || params.origin;

          let nextConversationId: string | null = null;
          let initialSnap: Awaited<ReturnType<typeof readLingtuVoiceConversation>> | null = null;
          let initialReadSeq: number | undefined;
          const connectStartedWhileCapMutating = activeCapabilitiesAbortRef.current !== null;

          if (probe.mode === 'conversation') {
            nextConversationId = await createLingtuVoiceConversation(
              { origin: targetOrigin, viewerToken, allowLocalHttp, signal: controller.signal },
              'lingtu-default',
            );
            if (!isConnectCurrent()) return null;
            if (entry.owner === 'panel') {
              initialReadSeq = ++conversationReadSeqRef.current;
              initialSnap = await readLingtuVoiceConversation(
                { origin: targetOrigin, viewerToken, allowLocalHttp, signal: controller.signal },
                nextConversationId,
              );
              if (!isConnectCurrent()) return null;
            }
          } else if (probe.mode === 'xiaosuan') {
            if (entry.owner === 'panel') {
              initialSnap = await readXiaosuanVoiceTranscript({
                origin: targetOrigin,
                viewerToken,
                allowLocalHttp,
                signal: controller.signal,
              }).catch(() => null);
              if (!isConnectCurrent()) return null;
            }
          }

          // Commit all discovered session fields atomically only for the owning connect request.
          if (activeConnectSeqRef.current === connectReqSeq) {
            activeConnectSeqRef.current = null;
          }
          if (inFlightConnectRef.current === entry) {
            inFlightConnectRef.current = null;
          }
          activeOriginRef.current = targetOrigin;
          serviceModeRef.current = probe.mode;
          conversationIdRef.current = nextConversationId;
          defaultModelRef.current = probe.defaultModel;
          spokenIdsRef.current.clear();
          lastSpokenSeqRef.current = 0;
          lastAppliedConversationReadSeqRef.current = 0;
          spokenScopeKeyRef.current = `${deviceSessionKeyRef.current}::${targetOrigin}::${nextConversationId ?? ''}`;
          seededInitialHistoryRef.current = entry.owner !== 'panel';
          serviceStateRef.current = 'ready';
          setActiveServiceOrigin(targetOrigin);
          setServiceMode(probe.mode);
          setDefaultModel(probe.defaultModel);
          if (nextConversationId) setConversationId(nextConversationId);
          const connectCapEpochs = {
            capabilitiesEpoch: connectCapSyncSeq,
            startedWhileCapMutating: connectStartedWhileCapMutating,
          };
          if (probe.mode === 'xiaosuan' && probe.initialStatus) {
            applyXiaosuanStatus(probe.initialStatus, connectCapEpochs);
          }
          const guard = {
            expectedEpoch: params.opSessionEpoch,
            expectedEstopEpoch: connectEstopEpoch,
            expectedOrigin: targetOrigin,
            expectedConversationId: nextConversationId,
            expectedScopeGen: params.opScopeGen,
            expectedScopeKey: params.opScopeKey,
            isInitialHistory: true,
            ...(initialReadSeq !== undefined ? { snapshotReadSeq: initialReadSeq } : {}),
          };
          if (probe.mode === 'conversation' && initialSnap) {
            applySnapshot(initialSnap, false, false, connectCapEpochs, guard);
          } else if (probe.mode === 'xiaosuan') {
            if (initialSnap) applySnapshot(initialSnap, false, true, connectCapEpochs, guard);
            else seededInitialHistoryRef.current = true;
          } else {
            seededInitialHistoryRef.current = true;
          }
          setServiceState('ready');
          return {
            origin: targetOrigin,
            mode: probe.mode,
            conversationId: nextConversationId,
            defaultModel: probe.defaultModel,
          };
        } catch (err) {
          if (inFlightConnectRef.current === entry) {
            inFlightConnectRef.current = null;
          }
          if (!isConnectCurrent()) return null;
          if (activeConnectSeqRef.current === connectReqSeq) {
            activeConnectSeqRef.current = null;
          }
          serviceStateRef.current = 'unavailable';
          setServiceState('unavailable');
          setErrorText(err instanceof LingtuVoiceChatError ? err.message : '未就绪');
          return null;
        }
      })();

      inFlightConnectRef.current = entry;
      return { connectSeq: connectReqSeq, reused: false, promise: entry.promise };
    },
    [allowLocalHttp, applySnapshot, applyXiaosuanStatus, isScopeCurrent, viewerToken],
  );

  // Connect & create conversation or load initial Xiaosuan transcript when the voice panel opens.
  // Never list serviceState/activeServiceOrigin/serviceMode/conversationId in deps (mutating them inside
  // the effect previously aborted itself mid-flight and triggered infinite conversation/retry loops).
  useEffect(() => {
    if (!scopeReady || !open || !appActive || !resolvedOrigin) return;
    const currentState = serviceStateRef.current;
    const currentMode = serviceModeRef.current;
    if (currentState === 'ready' && (currentMode === 'instruction' || currentMode === 'xiaosuan' || conversationIdRef.current)) {
      if (currentMode === 'xiaosuan' && !seededInitialHistoryRef.current) {
        const targetOrigin = activeOriginRef.current ?? resolvedOrigin;
        const controller = new AbortController();
        const loadEpoch = estopEpochRef.current;
        const loadSessionEpoch = sessionEpochRef.current;
        const loadCapSyncSeq = capabilitiesSyncSeqRef.current;
        void readXiaosuanVoiceTranscript({
          origin: targetOrigin,
          viewerToken,
          allowLocalHttp,
          signal: controller.signal,
        })
          .then(snap => {
            if (mountedRef.current && !controller.signal.aborted && loadEpoch === estopEpochRef.current && loadSessionEpoch === sessionEpochRef.current) {
              applySnapshot(snap, false, true, { capabilitiesEpoch: loadCapSyncSeq }, {
                expectedEpoch: loadSessionEpoch,
                expectedEstopEpoch: loadEpoch,
                expectedOrigin: targetOrigin,
                isInitialHistory: true,
              });
            }
          })
          .catch(() => {
            if (loadSessionEpoch === sessionEpochRef.current) {
              seededInitialHistoryRef.current = true;
            }
          });
        return () => controller.abort();
      }
      return;
    }
    const existing = inFlightConnectRef.current;
    if (
      existing
      && existing.scopeGen === renderScopeGen
      && existing.scopeKey === activeDraftScopeKey
      && existing.sessionEpoch === sessionEpochRef.current
      && existing.estopEpoch === estopEpochRef.current
      && existing.origin === resolvedOrigin
      && !existing.controller.signal.aborted
    ) {
      return;
    }
    if (currentState !== 'idle') return;

    const { connectSeq, reused } = ensureConnected({
      owner: 'panel',
      origin: resolvedOrigin,
      opScopeGen: renderScopeGen,
      opScopeKey: activeDraftScopeKey,
      opSessionEpoch: sessionEpochRef.current,
    });
    if (reused) return;

    return () => {
      const currentEntry = inFlightConnectRef.current;
      if (
        currentEntry
        && currentEntry.connectSeq === connectSeq
        && currentEntry.owner === 'panel'
        && currentEntry.submitWaiters === 0
      ) {
        currentEntry.controller.abort();
        inFlightConnectRef.current = null;
        if (activeConnectSeqRef.current === connectSeq && connectRequestSeqRef.current === connectSeq) {
          activeConnectSeqRef.current = null;
          connectRequestSeqRef.current += 1;
          if (serviceStateRef.current === 'connecting') {
            serviceStateRef.current = 'idle';
          }
          if (mountedRef.current) {
            setServiceState(prev => (prev === 'connecting' ? 'idle' : prev));
          }
        }
      }
    };
  }, [
    activeDraftScopeKey,
    allowLocalHttp,
    appActive,
    applySnapshot,
    connectRetrySeq,
    deviceSessionKey,
    ensureConnected,
    open,
    renderScopeGen,
    resolvedOrigin,
    scopeReady,
    viewerToken,
  ]);

  // Load persona presets when entering Xiaosuan mode or opening style drawer.
  useEffect(() => {
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!scopeReady || !appActive || !targetOrigin || serviceMode !== 'xiaosuan' || serviceState !== 'ready') return;
    if (personaLoaded || (!open && !styleDrawerOpen)) return;

    const controller = new AbortController();
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    void fetchXiaosuanPersona({
      origin: targetOrigin,
      viewerToken,
      allowLocalHttp,
      signal: controller.signal,
    })
      .then(snap => {
        if (!isScopeCurrent(opScopeGen, opScopeKey) || controller.signal.aborted) return;
        setRoleOptions(snap.roles);
        setVoiceOptions(snap.voices);
        setPersonaLoaded(true);
        setXiaosuanStatus(prev => ({
          ...prev,
          role: snap.roleId,
          roleName: snap.roleName,
          voice: snap.voiceId,
          voiceName: snap.voiceName,
        }));
      })
      .catch(() => {
        /* Degrade gracefully to built-in default presets. */
      });
    return () => controller.abort();
  }, [
    activeDraftScopeKey,
    allowLocalHttp,
    appActive,
    isScopeCurrent,
    open,
    personaLoaded,
    renderScopeGen,
    resolvedOrigin,
    scopeReady,
    scopedServiceOrigin,
    serviceMode,
    serviceState,
    styleDrawerOpen,
    viewerToken,
  ]);

  // Load full capability manifest once on Xiaosuan ready/open (degrades cleanly on older firmware).
  useEffect(() => {
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!scopeReady || !appActive || !targetOrigin || serviceMode !== 'xiaosuan' || serviceState !== 'ready') return;
    if (!open) return;
    if (capabilitiesLoadedRef.current || capabilitiesUnsupportedRef.current) return;

    const controller = new AbortController();
    const syncSeq = capabilitiesSyncSeqRef.current;
    const startedWhileCapMutating = activeCapabilitiesAbortRef.current !== null;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    void readXiaosuanCapabilities({
      origin: targetOrigin,
      viewerToken,
      allowLocalHttp,
      signal: controller.signal,
    })
      .then(snap => {
        if (!isScopeCurrent(opScopeGen, opScopeKey) || controller.signal.aborted) return;
        if (
          startedWhileCapMutating
          || activeCapabilitiesAbortRef.current !== null
          || syncSeq !== capabilitiesSyncSeqRef.current
        ) return;
        capabilitiesLoadedRef.current = true;
        setCapabilitiesState(snap);
        setXiaosuanStatus(prev => ({
          ...prev,
          profile: snap.profile,
          profileName: snap.profileName,
          capabilities: snap,
        }));
      })
      .catch(err => {
        if (!isScopeCurrent(opScopeGen, opScopeKey) || controller.signal.aborted) return;
        // Only permanently mark capabilities unsupported on explicit 404/501 — never on transient LAN blips.
        if (err instanceof LingtuVoiceChatError && (err.httpStatus === 404 || err.httpStatus === 501)) {
          capabilitiesUnsupportedRef.current = true;
        }
      });
    return () => controller.abort();
  }, [
    activeDraftScopeKey,
    allowLocalHttp,
    appActive,
    isScopeCurrent,
    open,
    renderScopeGen,
    resolvedOrigin,
    scopeReady,
    scopedServiceOrigin,
    serviceMode,
    serviceState,
    viewerToken,
  ]);

  // Refresh capabilities when opening the capability view so server-side auto-disarm is reflected immediately.
  useEffect(() => {
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!scopeReady || !appActive || !targetOrigin || serviceMode !== 'xiaosuan' || serviceState !== 'ready') return;
    if (!open || (activeTab !== 'config' && (!styleDrawerOpen || drawerTab !== 'capabilities'))) return;
    if (!capabilitiesLoadedRef.current || capabilitiesUnsupportedRef.current) return;

    const controller = new AbortController();
    const syncSeq = capabilitiesSyncSeqRef.current;
    const startedWhileCapMutating = activeCapabilitiesAbortRef.current !== null;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    void readXiaosuanCapabilities({
      origin: targetOrigin,
      viewerToken,
      allowLocalHttp,
      signal: controller.signal,
    })
      .then(snap => {
        if (
          !isScopeCurrent(opScopeGen, opScopeKey)
          || controller.signal.aborted
          || startedWhileCapMutating
          || activeCapabilitiesAbortRef.current !== null
          || syncSeq !== capabilitiesSyncSeqRef.current
        ) return;
        setCapabilitiesState(snap);
        setXiaosuanStatus(prev => ({
          ...prev,
          profile: snap.profile,
          profileName: snap.profileName,
          capabilities: snap,
        }));
      })
      .catch(() => {
        /* Keep last known snapshot on transient poll failure. */
      });
    return () => controller.abort();
  }, [
    activeDraftScopeKey,
    activeTab,
    allowLocalHttp,
    appActive,
    drawerTab,
    isScopeCurrent,
    open,
    renderScopeGen,
    resolvedOrigin,
    scopeReady,
    scopedServiceOrigin,
    serviceMode,
    serviceState,
    styleDrawerOpen,
    viewerToken,
  ]);

  // Auto-fallback active tab and memory room filters when capability gates change.
  useEffect(() => {
    if (!scopeReady || !isXiaosuanMode) return;
    if (activeTab === 'memory' && !modMemory) {
      setActiveTabState('chat');
    } else if (activeTab === 'reminders' && !modInfoReminders) {
      setActiveTabState('chat');
    }
  }, [activeTab, isXiaosuanMode, modInfoReminders, modMemory, scopeReady]);

  useEffect(() => {
    if (!scopeReady || !capabilitiesSupported) return;
    const allowedRead = capabilities.memoryAcl.readRooms;
    if (allowedRead.length > 0 && memoryFilter !== 'all' && !allowedRead.includes(memoryFilter)) {
      setMemoryFilterState('all');
    }
    const allowedWrite = capabilities.memoryAcl.writeRooms;
    if (allowedWrite.length === 0) {
      if (editingMemoryId) {
        setMemoryEditSession(null);
      }
      return;
    }
    if (!allowedWrite.includes(memoryRoomDraft)) {
      setMemoryRoomDraftState(allowedWrite[0]);
    }
    if (editingMemoryId && !allowedWrite.includes(editingMemoryRoom)) {
      setMemoryEditSession(prev => (
        prev && prev.scopeGen === renderScopeGen ? { ...prev, room: allowedWrite[0] } : prev
      ));
    }
  }, [
    capabilities.memoryAcl.readRooms,
    capabilities.memoryAcl.writeRooms,
    capabilitiesSupported,
    editingMemoryId,
    editingMemoryRoom,
    memoryFilter,
    memoryRoomDraft,
    renderScopeGen,
    scopeReady,
  ]);

  const activeTurn = useMemo(
    () => turns.find(t => t.state === 'running' || t.state === 'queued') ?? null,
    [turns],
  );
  const hasActiveTurn = Boolean(activeTurn);
  const pendingApprovals = useMemo(
    () => approvals.filter(a => a.state === 'pending'),
    [approvals],
  );
  const hasPendingApprovals = pendingApprovals.length > 0;
  const activeMoveLive = Boolean(xiaosuanStatus.activeMove?.active);

  // Single serialized poll loop (zero overlapping request pileups or out-of-order snapshot regressions).
  useEffect(() => {
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    const isXiaosuanReady = serviceMode === 'xiaosuan' && serviceState === 'ready';
    const pollFastMove = isXiaosuanReady && (activeMoveLive || sending);
    const pollXiaosuanTranscript = open && isXiaosuanReady;
    const pollXiaosuanPresenceOnly = !open && isXiaosuanReady;
    const pollConversation =
      serviceMode === 'conversation'
      && Boolean(conversationId)
      && (hasActiveTurn || hasPendingApprovals || sending);

    if (
      !scopeReady
      || !appActive
      || !targetOrigin
      || (!pollFastMove && !pollXiaosuanTranscript && !pollXiaosuanPresenceOnly && !pollConversation)
    ) {
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let currentController: AbortController | null = null;
    const intervalMs = pollFastMove
      ? 350
      : pollXiaosuanPresenceOnly
        ? 2_500
        : pollXiaosuanTranscript
          ? 1_200
          : 650;
    let fastTickCount = 0;

    const scheduleNext = () => {
      if (cancelled || !mountedRef.current) return;
      timerId = setTimeout(() => {
        timerId = null;
        void runOnce();
      }, intervalMs);
    };

    const runOnce = async () => {
      if (cancelled || !mountedRef.current) return;
      const controller = new AbortController();
      currentController = controller;
      const pollEpoch = estopEpochRef.current;
      const pollSessionEpoch = sessionEpochRef.current;
      const pollAudioEpochs = captureAudioPollEpochs();
      try {
        // While moving/sending in open Xiaosuan mode, fetch lightweight status at 350ms and full transcript every ~3 ticks.
        const useLightweightStatus = pollXiaosuanPresenceOnly || (pollFastMove && (!pollXiaosuanTranscript || (++fastTickCount % 3 !== 0)));
        if (useLightweightStatus) {
          const status = await fetchXiaosuanStatus({
            origin: targetOrigin,
            viewerToken,
            allowLocalHttp,
            signal: controller.signal,
          });
          if (!cancelled && mountedRef.current && pollEpoch === estopEpochRef.current && pollSessionEpoch === sessionEpochRef.current) {
            applyXiaosuanStatus(status, pollAudioEpochs);
          }
        } else if (pollXiaosuanTranscript) {
          const snap = await readXiaosuanVoiceTranscript({
            origin: targetOrigin,
            viewerToken,
            allowLocalHttp,
            signal: controller.signal,
          });
          if (!cancelled && mountedRef.current && pollEpoch === estopEpochRef.current && pollSessionEpoch === sessionEpochRef.current) {
            applySnapshot(snap, false, true, pollAudioEpochs, {
              expectedEpoch: pollSessionEpoch,
              expectedEstopEpoch: pollEpoch,
              expectedOrigin: targetOrigin,
            });
          }
        } else if (pollConversation && conversationId) {
          const pollReadSeq = ++conversationReadSeqRef.current;
          const snap = await readLingtuVoiceConversation(
            { origin: targetOrigin, viewerToken, allowLocalHttp, signal: controller.signal },
            conversationId,
          );
          if (!cancelled && mountedRef.current && pollEpoch === estopEpochRef.current && pollSessionEpoch === sessionEpochRef.current) {
            applySnapshot(snap, true, false, pollAudioEpochs, {
              expectedEpoch: pollSessionEpoch,
              expectedEstopEpoch: pollEpoch,
              expectedOrigin: targetOrigin,
              expectedConversationId: conversationId,
              snapshotReadSeq: pollReadSeq,
            });
          }
        }
      } catch {
        /* Transient poll drop; next tick retries cleanly. */
      } finally {
        if (currentController === controller) currentController = null;
        scheduleNext();
      }
    };

    scheduleNext();

    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
      currentController?.abort();
    };
  }, [
    activeMoveLive,
    allowLocalHttp,
    appActive,
    applySnapshot,
    applyXiaosuanStatus,
    captureAudioPollEpochs,
    conversationId,
    hasActiveTurn,
    hasPendingApprovals,
    open,
    resolvedOrigin,
    scopeReady,
    scopedServiceOrigin,
    sending,
    serviceMode,
    serviceState,
    viewerToken,
  ]);

  const sendBroadcastText = useCallback(
    (overrideText?: string) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      const text = (overrideText ?? draft).trim();
      if (!text || sending || activeSendSeqRef.current !== null || resettingConversationRef.current) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) {
        setErrorText('未连接');
        return;
      }
      const mySendSeq = ++sendRequestSeqRef.current;
      activeSendSeqRef.current = mySendSeq;
      const sendController = new AbortController();
      activeSendAbortRef.current?.abort();
      activeSendAbortRef.current = sendController;
      stopListening(true);
      stopRobotVoiceReply();
      setErrorText(null);
      setDraft('');

      const messageId = `bcast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const baseSeq = messages.reduce((acc, m) => Math.max(acc, m.seq), 0);
      const optimisticSeq = baseSeq + 1;
      optimisticPendingRef.current = [
        ...optimisticPendingRef.current,
        { id: messageId, text, createdAt: Date.now(), baseSeq: Math.max(baseSeq, latestServerSeqRef.current), dispatched: true, source: 'broadcast' },
      ];
      setMessages(prev => [
        ...prev,
        {
          id: messageId,
          seq: optimisticSeq,
          role: 'user',
          text,
          turnId: `pending_${messageId}`,
          source: 'broadcast',
        },
      ]);
      const bcastSessionEpoch = sessionEpochRef.current;
      const bcastEstopEpoch = estopEpochRef.current;
      const bcastScopeGen = renderScopeGen;
      const bcastScopeKey = activeDraftScopeKey;
      const isBcastCurrent = () => (
        isScopeCurrent(bcastScopeGen, bcastScopeKey, bcastSessionEpoch)
        && estopEpochRef.current === bcastEstopEpoch
        && sendRequestSeqRef.current === mySendSeq
        && !sendController.signal.aborted
      );
      setSending(true);
      void sendBroadcast({ origin: targetOrigin, viewerToken, allowLocalHttp, signal: sendController.signal }, text)
        .then(async res => {
          if (!isBcastCurrent()) return;
          showNotice(res.message);
          const bcastReadEpochs = captureAudioPollEpochs();
          const snap = await readXiaosuanVoiceTranscript({
            origin: targetOrigin,
            viewerToken,
            allowLocalHttp,
            signal: sendController.signal,
          }).catch(() => null);
          if (snap && isBcastCurrent()) {
            applySnapshot(snap, false, true, bcastReadEpochs, {
              expectedEpoch: bcastSessionEpoch,
              expectedEstopEpoch: bcastEstopEpoch,
              expectedOrigin: targetOrigin,
              expectedScopeGen: bcastScopeGen,
              expectedScopeKey: bcastScopeKey,
            });
          }
        })
        .catch(err => {
          if (!isBcastCurrent()) return;
          optimisticPendingRef.current = optimisticPendingRef.current.filter(p => p.id !== messageId);
          setMessages(prev => prev.filter(m => m.id !== messageId));
          setErrorText(err instanceof LingtuVoiceChatError ? err.message : '传话失败');
        })
        .finally(() => {
          if (activeSendAbortRef.current === sendController) {
            activeSendAbortRef.current = null;
          }
          if (activeSendSeqRef.current === mySendSeq) {
            activeSendSeqRef.current = null;
          }
          if (isBcastCurrent()) {
            setSending(false);
          }
        });
    },
    [
      activeDraftScopeKey,
      allowLocalHttp,
      applySnapshot,
      captureAudioPollEpochs,
      draft,
      isScopeCurrent,
      messages,
      renderScopeGen,
      resolvedOrigin,
      scopeReady,
      scopedServiceOrigin,
      sending,
      setDraft,
      showNotice,
      stopListening,
      viewerToken,
    ],
  );

  const evaluateCanSubmit = useCallback((): boolean => {
    if (!resolvedOrigin || !scopeReady) return false;
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return false;
    if (sending || activeSendSeqRef.current !== null || resettingConversationRef.current) return false;
    if (hasActiveTurnRef.current || Boolean(activeTurn)) return false;
    if (serviceStateRef.current === 'connecting') {
      const existingConnect = inFlightConnectRef.current;
      const canJoinConnect = Boolean(
        existingConnect
        && existingConnect.scopeGen === renderScopeGen
        && existingConnect.scopeKey === activeDraftScopeKey
        && existingConnect.sessionEpoch === sessionEpochRef.current
        && existingConnect.estopEpoch === estopEpochRef.current
        && existingConnect.origin === resolvedOrigin
        && !existingConnect.controller.signal.aborted,
      );
      if (!canJoinConnect) return false;
    }
    return true;
  }, [activeDraftScopeKey, activeTurn, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, sending]);

  const submitMessage = useCallback(
    (overrideText?: string) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      if (broadcastMode && serviceMode === 'xiaosuan' && overrideText === undefined) {
        sendBroadcastText();
        return;
      }
      const text = (overrideText ?? draft).trim();
      if (!text) return;
      if (!resolvedOrigin) {
        setErrorText('未连接');
        return;
      }
      if (!evaluateCanSubmit()) return;
      const mySendSeq = ++sendRequestSeqRef.current;
      activeSendSeqRef.current = mySendSeq;
      const sendController = new AbortController();
      activeSendAbortRef.current?.abort();
      activeSendAbortRef.current = sendController;
      stopListening(true);
      stopRobotVoiceReply();
      setErrorText(null);
      setDraft('');

      const messageId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const baseSeq = messages.reduce((acc, m) => Math.max(acc, m.seq), 0);
      const optimisticSeq = baseSeq + 1;
      setMemorySessionCleared(false);
      const pendingEntry: PendingOptimisticMessage = {
        id: messageId,
        text,
        createdAt: Date.now(),
        baseSeq: Math.max(baseSeq, latestServerSeqRef.current),
        dispatched: false,
        turnId: null,
        source: 'app',
      };
      optimisticPendingRef.current = [
        ...optimisticPendingRef.current,
        pendingEntry,
      ];
      setMessages(prev => [
        ...prev,
        {
          id: messageId,
          seq: optimisticSeq,
          role: 'user',
          text,
          turnId: `pending_${messageId}`,
          source: 'app',
        },
      ]);
      const submitSessionEpoch = sessionEpochRef.current;
      const submitEstopEpoch = estopEpochRef.current;
      const submitScopeGen = renderScopeGen;
      const submitScopeKey = activeDraftScopeKey;
      const isSubmitCurrent = () => (
        isScopeCurrent(submitScopeGen, submitScopeKey, submitSessionEpoch)
        && estopEpochRef.current === submitEstopEpoch
        && sendRequestSeqRef.current === mySendSeq
        && !sendController.signal.aborted
      );
      setSending(true);

      // Synchronously claim/reuse the shared connection init BEFORE yielding so a panel open
      // effect running in the same commit shares the exact same probe & conversation.
      let pendingConnect: ReturnType<typeof ensureConnected> | null = null;
      if (
        serviceStateRef.current !== 'ready'
        || (serviceModeRef.current === 'conversation' && !conversationIdRef.current)
      ) {
        pendingConnect = ensureConnected({
          owner: 'submit',
          origin: resolvedOrigin,
          opScopeGen: submitScopeGen,
          opScopeKey: submitScopeKey,
          opSessionEpoch: submitSessionEpoch,
        });
      }

      void (async () => {
        try {
          let activeConvId = conversationIdRef.current;
          let mode = serviceModeRef.current;
          let targetOrigin = activeOriginRef.current ?? resolvedOrigin;
          let activeModel = defaultModelRef.current;
          if (pendingConnect) {
            const connectedInfo = await pendingConnect.promise;
            if (!isSubmitCurrent()) return;
            if (!connectedInfo) {
              optimisticPendingRef.current = optimisticPendingRef.current.filter(p => p.id !== messageId);
              setMessages(prev => prev.filter(m => m.id !== messageId));
              return;
            }
            targetOrigin = connectedInfo.origin;
            mode = connectedInfo.mode;
            activeConvId = connectedInfo.conversationId;
            activeModel = connectedInfo.defaultModel;
          }
          if (!isSubmitCurrent()) return;
          // Anchor optimistic reconciliation to the latest known server seq right as we actually
          // dispatch the message, so earlier historical messages with identical text never consume it.
          pendingEntry.baseSeq = Math.max(pendingEntry.baseSeq, latestServerSeqRef.current);
          pendingEntry.dispatched = true;

          const result = await sendLingtuVoiceMessage(
            { origin: targetOrigin, viewerToken, allowLocalHttp, signal: sendController.signal },
            {
              conversationId: activeConvId,
              messageId,
              text,
              mode,
              model: activeModel,
            },
          );
          if (!isSubmitCurrent()) return;

          if (result.kind === 'instruction') {
            if (mode === 'xiaosuan') {
              const submitReadEpochs = captureAudioPollEpochs();
              const snap = await readXiaosuanVoiceTranscript({
                origin: targetOrigin,
                viewerToken,
                allowLocalHttp,
                signal: sendController.signal,
              }).catch(() => null);
              if (!isSubmitCurrent()) return;
              if (snap && snap.messages.length > 0) {
                const hasReply = snap.messages.some(
                  m => m.role === 'assistant'
                    && ((result.turnId && m.turnId === result.turnId) || m.seq > pendingEntry.baseSeq),
                );
                if (hasReply) {
                  optimisticPendingRef.current = optimisticPendingRef.current.filter(p => p.id !== messageId);
                  applySnapshot(snap, false, true, submitReadEpochs, {
                    expectedEpoch: submitSessionEpoch,
                    expectedEstopEpoch: submitEstopEpoch,
                    expectedOrigin: targetOrigin,
                    expectedScopeGen: submitScopeGen,
                    expectedScopeKey: submitScopeKey,
                  });
                  return;
                }
              }
            }
            optimisticPendingRef.current = optimisticPendingRef.current.filter(p => p.id !== messageId);
            const replyId = result.turnId ? `xs_assistant_${result.turnId}` : `inst_${messageId}`;
            spokenIdsRef.current.add(replyId);
            while (spokenIdsRef.current.size > 200) {
              const oldest = spokenIdsRef.current.values().next().value;
              if (oldest === undefined) break;
              spokenIdsRef.current.delete(oldest);
            }
            const confirmedTurnId = result.turnId ?? `turn_${messageId}`;
            setMessages(prev => {
              const hasUserMsg = prev.some(m => m.id === messageId);
              const nextSeq = prev.reduce((acc, m) => Math.max(acc, m.seq), optimisticSeq);
              const updated = hasUserMsg
                ? prev.map(m => (m.id === messageId ? { ...m, turnId: confirmedTurnId } : m))
                : [
                  ...prev,
                  {
                    id: messageId,
                    seq: nextSeq + 1,
                    role: 'user' as const,
                    text,
                    turnId: confirmedTurnId,
                    source: 'app' as const,
                  },
                ];
              const replySeq = updated.reduce((acc, m) => Math.max(acc, m.seq), optimisticSeq) + 1;
              return [
                ...updated,
                {
                  id: replyId,
                  seq: replySeq,
                  role: 'assistant',
                  text: result.replyText,
                  turnId: confirmedTurnId,
                  emotion: result.emotion,
                  tools: result.tools,
                },
              ];
            });
            if (result.emotion) {
              setXiaosuanStatus(prev => ({ ...prev, emotion: result.emotion! }));
            }
            if (!result.boardSpoke) {
              speakRobotVoiceReply(result.replyText, volumePercent, voiceReplyEnabled);
            }
          } else if (activeConvId) {
            // Keep the accepted user message & active turn protected until a server snapshot
            // actually confirms them (handles lagging/eventually-consistent GET reads & GET timeouts).
            pendingEntry.turnId = result.turnId;
            if (result.state === 'queued' || result.state === 'running') {
              hasActiveTurnRef.current = true;
              pendingAcceptedTurnsRef.current = [
                ...pendingAcceptedTurnsRef.current.filter(pt => pt.turnId !== result.turnId),
                {
                  turnId: result.turnId,
                  state: result.state,
                  messageId,
                  createdAt: Date.now(),
                },
              ];
            }
            setTurns(prev => {
              const nextTurns = [
                ...prev.filter(t => t.turnId !== result.turnId),
                { turnId: result.turnId, state: result.state, messageId },
              ];
              turnsRef.current = nextTurns;
              hasActiveTurnRef.current = nextTurns.some(t => t.state === 'running' || t.state === 'queued');
              return nextTurns;
            });
            try {
              const submitReadSeq = ++conversationReadSeqRef.current;
              const snap = await readLingtuVoiceConversation(
                { origin: targetOrigin, viewerToken, allowLocalHttp, signal: sendController.signal },
                activeConvId,
              );
              if (isSubmitCurrent()) {
                applySnapshot(snap, true, false, undefined, {
                  expectedEpoch: submitSessionEpoch,
                  expectedEstopEpoch: submitEstopEpoch,
                  expectedOrigin: targetOrigin,
                  expectedConversationId: activeConvId,
                  expectedScopeGen: submitScopeGen,
                  expectedScopeKey: submitScopeKey,
                  snapshotReadSeq: submitReadSeq,
                });
              }
            } catch {
              /* Server already accepted the turn; preserve user message & active turn and let polling confirm. */
            }
          }
        } catch (err) {
          if (!isSubmitCurrent()) return;
          optimisticPendingRef.current = optimisticPendingRef.current.filter(p => p.id !== messageId);
          setMessages(prev => prev.filter(m => m.id !== messageId));
          const msg = err instanceof LingtuVoiceChatError ? err.message : '发送失败';
          setErrorText(msg);
        } finally {
          if (activeSendAbortRef.current === sendController) {
            activeSendAbortRef.current = null;
          }
          if (activeSendSeqRef.current === mySendSeq) {
            activeSendSeqRef.current = null;
          }
          if (isSubmitCurrent()) {
            setSending(false);
          }
        }
      })();
    },
    [
      activeDraftScopeKey,
      activeServiceOrigin,
      allowLocalHttp,
      applySnapshot,
      broadcastMode,
      captureAudioPollEpochs,
      conversationId,
      defaultModel,
      draft,
      ensureConnected,
      evaluateCanSubmit,
      isScopeCurrent,
      messages,
      renderScopeGen,
      resolvedOrigin,
      scopeReady,
      sendBroadcastText,
      sending,
      serviceMode,
      serviceState,
      setDraft,
      stopListening,
      viewerToken,
      voiceReplyEnabled,
      volumePercent,
    ],
  );

  submitRef.current = overrideText => {
    if (broadcastMode && serviceMode === 'xiaosuan') {
      sendBroadcastText(overrideText);
      return;
    }
    submitMessage(overrideText);
  };

  const onWakeDog = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin || hardwareBusy || activeHardwareTokensRef.current.size > 0 || activeWakeAbortRef.current !== null) return;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    const opEstopEpoch = estopEpochRef.current;
    const opCapSyncSeq = capabilitiesSyncSeqRef.current;
    const opStartedWhileCapMutating = activeCapabilitiesAbortRef.current !== null;
    const hwToken = beginHardwareOp('wake');
    const wakeController = new AbortController();
    activeWakeAbortRef.current = wakeController;
    const isWakeCurrent = () => (
      isScopeCurrent(opScopeGen, opScopeKey)
      && opEstopEpoch === estopEpochRef.current
      && !wakeController.signal.aborted
    );
    setErrorText(null);
    setXiaosuanStatus(prev => ({ ...prev, liveState: 'listening' }));
    void wakeXiaosuanVoice({ origin: targetOrigin, viewerToken, allowLocalHttp, signal: wakeController.signal })
      .then(res => {
        if (!isWakeCurrent()) return;
        const capsCurrent = !opStartedWhileCapMutating
          && opCapSyncSeq === capabilitiesSyncSeqRef.current
          && activeCapabilitiesAbortRef.current === null;
        setXiaosuanStatus(prev => ({
          ...res.status,
          liveState: res.status.liveState === 'idle' ? 'listening' : res.status.liveState,
          quietMode: res.status.quietMode ?? prev.quietMode,
          profile: capsCurrent && res.status.capabilities ? res.status.profile : prev.profile,
          profileName: capsCurrent && res.status.capabilities ? res.status.profileName : prev.profileName,
          capabilities: capsCurrent ? (res.status.capabilities ?? prev.capabilities) : prev.capabilities,
        }));
        if (capsCurrent && res.status.capabilities) {
          setCapabilitiesState(prev => mergeCapabilitiesSnapshot(prev, res.status.capabilities!));
        }
        showNotice(res.message);
      })
      .catch(err => {
        if (!isWakeCurrent()) return;
        setXiaosuanStatus(prev => ({ ...prev, liveState: 'idle' }));
        setErrorText(err instanceof LingtuVoiceChatError ? err.message : '唤醒失败');
      })
      .finally(() => {
        if (activeWakeAbortRef.current === wakeController) {
          activeWakeAbortRef.current = null;
        }
        endHardwareOp(hwToken, isScopeCurrent(opScopeGen, opScopeKey));
      });
  }, [activeDraftScopeKey, allowLocalHttp, beginHardwareOp, endHardwareOp, hardwareBusy, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, showNotice, viewerToken]);

  const onStartHoldVoice = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    if (listeningRef.current) return;
    if (speechMode === 'none') {
      if (isXiaosuanMode) {
        onWakeDog();
      } else {
        setErrorText('不支持语音');
      }
      return;
    }
    stopRobotVoiceReply();
    setErrorText(null);
    listeningRef.current = true;
    setListening(true);
    const captureSeq = ++speechSessionSeqRef.current;
    speechFinishingSeqRef.current = null;
    const captureGen = renderScopeGen;
    const captureScopeKey = activeDraftScopeKey;
    let finalDelivered = false;
    const session = startSpeechInputCapture({
      mode: speechMode,
      onInterim: partial => {
        if (
          isScopeCurrent(captureGen, captureScopeKey)
          && speechSessionSeqRef.current === captureSeq
          && speechFinishingSeqRef.current !== captureSeq
        ) {
          setDraft(partial);
        }
      },
      onFinal: finalTranscript => {
        if (
          finalDelivered
          || !isScopeCurrent(captureGen, captureScopeKey)
          || speechSessionSeqRef.current !== captureSeq
        ) return;
        finalDelivered = true;
        speechSessionSeqRef.current += 1;
        speechFinishingSeqRef.current = null;
        speechCaptureRef.current = null;
        listeningRef.current = false;
        setListening(false);
        const clean = finalTranscript.trim();
        if (clean) {
          submitRef.current(clean);
        }
      },
      onError: reason => {
        if (isScopeCurrent(captureGen, captureScopeKey) && speechSessionSeqRef.current === captureSeq) {
          speechSessionSeqRef.current += 1;
          speechFinishingSeqRef.current = null;
          speechCaptureRef.current = null;
          listeningRef.current = false;
          setListening(false);
          setErrorText(reason);
        }
      },
      onEnd: () => {
        if (isScopeCurrent(captureGen, captureScopeKey) && speechSessionSeqRef.current === captureSeq) {
          speechSessionSeqRef.current += 1;
          speechFinishingSeqRef.current = null;
          speechCaptureRef.current = null;
          listeningRef.current = false;
          setListening(false);
        }
      },
    });
    if (isScopeCurrent(captureGen, captureScopeKey) && speechSessionSeqRef.current === captureSeq) {
      speechCaptureRef.current = session;
    } else {
      session?.cancel();
    }
  }, [activeDraftScopeKey, isScopeCurrent, isXiaosuanMode, onWakeDog, renderScopeGen, scopeReady, setDraft, speechMode]);

  const onFinishHoldVoice = useCallback(
    (cancelled = false) => {
      if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      if (!listeningRef.current) return;
      if (speechMode === 'native' && !cancelled) return;
      stopListening(Boolean(cancelled));
    },
    [activeDraftScopeKey, isScopeCurrent, renderScopeGen, speechMode, stopListening],
  );

  const onToggleListening = useCallback(() => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    if (listeningRef.current) {
      stopListening(false);
      return;
    }
    onStartHoldVoice();
  }, [activeDraftScopeKey, isScopeCurrent, onStartHoldVoice, renderScopeGen, stopListening]);

  const onCancelTurn = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    stopRobotVoiceReply();
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin) return;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    const cancelSessionEpoch = sessionEpochRef.current;
    const cancelEstopEpoch = estopEpochRef.current;

    if (serviceMode === 'xiaosuan') {
      const cancelController = new AbortController();
      activeCancelAbortRef.current?.abort();
      activeCancelAbortRef.current = cancelController;
      if (cancelHardwareTokenRef.current !== null) {
        endHardwareOp(cancelHardwareTokenRef.current, false);
      }
      const hwToken = beginHardwareOp('cancel_xiaosuan');
      cancelHardwareTokenRef.current = hwToken;
      const isCancelCurrent = () => (
        isScopeCurrent(opScopeGen, opScopeKey, cancelSessionEpoch)
        && estopEpochRef.current === cancelEstopEpoch
        && !cancelController.signal.aborted
      );
      setErrorText(null);
      setXiaosuanStatus(prev => ({ ...prev, liveState: 'idle', activeMove: null }));
      void stopXiaosuanVoice({ origin: targetOrigin, viewerToken, allowLocalHttp, signal: cancelController.signal })
        .then(res => {
          if (!isCancelCurrent()) return;
          showNotice(res.message);
        })
        .catch(err => {
          if (isCancelCurrent()) {
            setErrorText(err instanceof LingtuVoiceChatError ? err.message : '停止失败');
          }
        })
        .finally(() => {
          if (activeCancelAbortRef.current === cancelController) {
            activeCancelAbortRef.current = null;
          }
          if (cancelHardwareTokenRef.current === hwToken) {
            cancelHardwareTokenRef.current = null;
          }
          endHardwareOp(hwToken, mountedRef.current);
        });
      return;
    }

    if (!conversationId || !activeTurn) return;
    if (conversationIdRef.current !== conversationId) return;
    const targetConvId = conversationId;
    const cancelController = new AbortController();
    activeCancelAbortRef.current?.abort();
    activeCancelAbortRef.current = cancelController;
    const isCancelCurrent = () => (
      isScopeCurrent(opScopeGen, opScopeKey, cancelSessionEpoch)
      && estopEpochRef.current === cancelEstopEpoch
      && !cancelController.signal.aborted
      && conversationIdRef.current === targetConvId
    );
    let cancelReadSeq = 0;
    void cancelLingtuVoiceTurn(
      { origin: targetOrigin, viewerToken, allowLocalHttp, signal: cancelController.signal },
      targetConvId,
      activeTurn.turnId,
    )
      .then(() => {
        if (!isCancelCurrent()) return null;
        cancelReadSeq = ++conversationReadSeqRef.current;
        return readLingtuVoiceConversation(
          { origin: targetOrigin, viewerToken, allowLocalHttp, signal: cancelController.signal },
          targetConvId,
        );
      })
      .then(snap => {
        if (snap && isCancelCurrent()) {
          applySnapshot(snap, false, false, undefined, {
            expectedEpoch: cancelSessionEpoch,
            expectedEstopEpoch: cancelEstopEpoch,
            expectedOrigin: targetOrigin,
            expectedConversationId: targetConvId,
            expectedScopeGen: opScopeGen,
            expectedScopeKey: opScopeKey,
            snapshotReadSeq: cancelReadSeq,
          });
        }
      })
      .catch(() => {
        if (isCancelCurrent()) setErrorText('停止失败');
      })
      .finally(() => {
        if (activeCancelAbortRef.current === cancelController) {
          activeCancelAbortRef.current = null;
        }
      });
  }, [
    activeDraftScopeKey,
    activeTurn,
    allowLocalHttp,
    applySnapshot,
    beginHardwareOp,
    conversationId,
    endHardwareOp,
    isScopeCurrent,
    renderScopeGen,
    resolvedOrigin,
    scopeReady,
    scopedServiceOrigin,
    serviceMode,
    showNotice,
    viewerToken,
  ]);

  const onBrakeMove = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    stopRobotVoiceReply();
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin) {
      setErrorText('未连接');
      showNotice('未连接');
      return;
    }
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    const brakeSeq = ++brakeRequestSeqRef.current;
    const isBrakeCurrent = () => (
      mountedRef.current
      && brakeRequestSeqRef.current === brakeSeq
      && activeOriginRef.current === targetOrigin
      && isScopeCurrent(opScopeGen, opScopeKey)
    );
    const hwToken = beginHardwareOp('brake');
    setErrorText(null);
    void stopXiaosuanVoice({ origin: targetOrigin, viewerToken, allowLocalHttp })
      .then(res => {
        if (!isBrakeCurrent()) return;
        setXiaosuanStatus(prev => ({ ...prev, liveState: 'idle', activeMove: null }));
        showNotice(res.message || '已刹停');
      })
      .catch(err => {
        if (!isBrakeCurrent()) return;
        const msg = err instanceof LingtuVoiceChatError ? err.message : '刹停失败';
        setErrorText(msg);
        showNotice(msg);
      })
      .finally(() => {
        endHardwareOp(hwToken, isScopeCurrent(opScopeGen, opScopeKey));
      });
  }, [activeDraftScopeKey, allowLocalHttp, beginHardwareOp, endHardwareOp, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, showNotice, viewerToken]);

  const onEstopVoice = useCallback(() => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    const estopEpoch = ++estopEpochRef.current;
    capabilitiesSyncSeqRef.current += 1;
    // Invalidate and abort any in-flight voice submission/broadcast, capability/wake mutation,
    // or panel/submit connect probe immediately so an E-Stop can never be followed by a delayed
    // instruction dispatch or stale pre-E-Stop state commit.
    sendRequestSeqRef.current += 1;
    activeSendSeqRef.current = null;
    activeSendAbortRef.current?.abort();
    activeSendAbortRef.current = null;
    activeCapabilitiesAbortRef.current?.abort();
    activeCapabilitiesAbortRef.current = null;
    activeWakeAbortRef.current?.abort();
    activeWakeAbortRef.current = null;
    activeApprovalAbortRef.current?.abort();
    activeApprovalAbortRef.current = null;
    activeCancelAbortRef.current?.abort();
    activeCancelAbortRef.current = null;
    approvalBusyIdRef.current = null;
    setApprovalBusyId(null);
    for (const ap of approvalsRef.current) {
      estopSuppressedApprovalIdsRef.current.add(ap.approvalId);
      if (ap.turnId) estopSuppressedTurnIdsRef.current.add(ap.turnId);
    }
    for (const turn of turnsRef.current) {
      if (turn.state === 'queued' || turn.state === 'running') {
        estopSuppressedTurnIdsRef.current.add(turn.turnId);
      }
    }
    for (const pt of pendingAcceptedTurnsRef.current) {
      estopSuppressedTurnIdsRef.current.add(pt.turnId);
    }
    pendingAcceptedTurnsRef.current = [];
    approvalsRef.current = EMPTY_VOICE_APPROVALS;
    setApprovals([]);
    const remainingTurns = turnsRef.current.filter(
      t => !((t.state === 'queued' || t.state === 'running') && estopSuppressedTurnIdsRef.current.has(t.turnId)),
    );
    turnsRef.current = remainingTurns;
    hasActiveTurnRef.current = false;
    setTurns(remainingTurns);
    activeHardwareTokensRef.current.clear();
    cancelHardwareTokenRef.current = null;
    setCapabilitiesBusy(false);
    setHardwareBusy(false);
    if (inFlightConnectRef.current) {
      const pendingConnectSeq = inFlightConnectRef.current.connectSeq;
      inFlightConnectRef.current.controller.abort();
      inFlightConnectRef.current = null;
      if (activeConnectSeqRef.current === pendingConnectSeq) {
        activeConnectSeqRef.current = null;
      }
      connectRequestSeqRef.current += 1;
      if (serviceStateRef.current === 'connecting') {
        serviceStateRef.current = 'idle';
        setServiceState(prev => (prev === 'connecting' ? 'idle' : prev));
      }
    }
    const pendingIds = new Set(optimisticPendingRef.current.map(p => p.id));
    optimisticPendingRef.current = [];
    if (pendingIds.size > 0) {
      setMessages(prev => prev.filter(m => !pendingIds.has(m.id)));
    }
    setSending(false);
    stopListening(true);
    stopRobotVoiceReply();
    setOpenPopoverState('none');
    setXiaosuanStatus(prev => ({ ...prev, liveState: 'idle', activeMove: null }));
    setCapabilitiesState(prev => {
      if (!prev) return prev;
      const { voice_walk: _dropped, ...restOverrides } = prev.overrides;
      return {
        ...prev,
        modules: { ...prev.modules, voice_walk: false },
        moduleList: prev.moduleList.map(m => (
          m.id === 'voice_walk'
            ? { ...m, enabled: false, statusLabel: prev.modules.robot_control ? '已锁定' : '需开控狗' }
            : m
        )),
        overrides: restOverrides,
      };
    });
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (resolvedOrigin) {
      void triggerLingtuMotionStop({ origin: resolvedOrigin, viewerToken, allowLocalHttp }).catch(() => false);
    }
    if (!targetOrigin) return;
    if (scopeReady && serviceMode === 'conversation' && conversationId && activeTurn) {
      void cancelLingtuVoiceTurn(
        { origin: targetOrigin, viewerToken, allowLocalHttp },
        conversationId,
        activeTurn.turnId,
      ).catch(() => undefined);
    }
    void triggerXiaosuanEstop({ origin: targetOrigin, viewerToken, allowLocalHttp })
      .then(res => {
        if (!isScopeCurrent(opScopeGen, opScopeKey) || estopEpoch !== estopEpochRef.current) return;
        if (res.capabilities) {
          setCapabilitiesState(prev => mergeCapabilitiesSnapshot(prev, res.capabilities!));
          setXiaosuanStatus(prev => ({ ...prev, capabilities: res.capabilities, activeMove: null, liveState: 'idle' }));
        }
      })
      .catch(() => {
        /* Brainstem primary E-Stop already executed; tolerate offline voice service silently. */
      });
  }, [activeDraftScopeKey, activeTurn, allowLocalHttp, conversationId, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, serviceMode, stopListening, viewerToken]);

  const onRetryConnect = useCallback(() => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    if (!resolvedOrigin) {
      onOpenConnection?.();
      return;
    }
    setErrorText(null);
    autoProbedOriginRef.current = null;
    autoProbedResultRef.current = null;
    connectRequestSeqRef.current += 1;
    activeConnectSeqRef.current = null;
    inFlightConnectRef.current?.controller.abort();
    inFlightConnectRef.current = null;
    serviceStateRef.current = 'idle';
    setServiceState('idle');
    setConnectRetrySeq(n => n + 1);
  }, [activeDraftScopeKey, isScopeCurrent, onOpenConnection, renderScopeGen, resolvedOrigin]);

  const onToggleQuietMode = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin || hardwareBusy || activeHardwareTokensRef.current.size > 0 || activeWakeAbortRef.current !== null) return;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    const prevQuiet = xiaosuanStatus.quietMode;
    const nextQuiet = !prevQuiet;
    quietModeEpochRef.current += 1;
    quietModeInFlightRef.current = true;
    const sendEpoch = quietModeEpochRef.current;
    const hwToken = beginHardwareOp('quiet_mode');
    setErrorText(null);
    setXiaosuanStatus(prev => ({ ...prev, quietMode: nextQuiet }));
    void setXiaosuanQuietMode({ origin: targetOrigin, viewerToken, allowLocalHttp }, nextQuiet)
      .then(res => {
        if (!isScopeCurrent(opScopeGen, opScopeKey) || sendEpoch !== quietModeEpochRef.current) return;
        const keepVolume = dogVolumePendingRef.current !== null || dogVolumeInFlightRef.current;
        setXiaosuanStatus(prev => ({
          ...prev,
          quietMode: res.enabled,
          volume: keepVolume ? prev.volume : (res.volume !== null ? res.volume : prev.volume),
        }));
        showNotice(res.message);
      })
      .catch(err => {
        if (!isScopeCurrent(opScopeGen, opScopeKey) || sendEpoch !== quietModeEpochRef.current) return;
        setXiaosuanStatus(prev => ({ ...prev, quietMode: prevQuiet }));
        setErrorText(err instanceof LingtuVoiceChatError ? err.message : '设置失败');
      })
      .finally(() => {
        if (sendEpoch === quietModeEpochRef.current) {
          quietModeInFlightRef.current = false;
        }
        endHardwareOp(hwToken, isScopeCurrent(opScopeGen, opScopeKey));
      });
  }, [
    activeDraftScopeKey,
    allowLocalHttp,
    beginHardwareOp,
    endHardwareOp,
    hardwareBusy,
    isScopeCurrent,
    renderScopeGen,
    resolvedOrigin,
    scopeReady,
    scopedServiceOrigin,
    showNotice,
    viewerToken,
    xiaosuanStatus.quietMode,
  ]);

  const flushDogVolume = useCallback(async () => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    if (dogVolumeInFlightRef.current) return;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin) {
      dogVolumePendingRef.current = null;
      dogVolumeBaselineRef.current = undefined;
      return;
    }

    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    dogVolumeInFlightRef.current = true;
    const hwToken = beginHardwareOp('dog_volume');
    try {
      while (dogVolumePendingRef.current !== null && isScopeCurrent(opScopeGen, opScopeKey)) {
        if (activeOriginRef.current !== targetOrigin) break;
        const targetVol = dogVolumePendingRef.current;
        dogVolumePendingRef.current = null;
        const sendEpoch = dogVolumeEpochRef.current;
        try {
          const res = await setXiaosuanVolume(
            { origin: targetOrigin, viewerToken, allowLocalHttp },
            { volume: targetVol },
          );
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          if (dogVolumePendingRef.current === null && sendEpoch === dogVolumeEpochRef.current) {
            dogVolumeBaselineRef.current = undefined;
            const keepQuiet = quietModeInFlightRef.current;
            setXiaosuanStatus(prev => ({
              ...prev,
              volume: res.volume !== null ? res.volume : targetVol,
              quietMode: keepQuiet ? prev.quietMode : (typeof res.quietMode === 'boolean' ? res.quietMode : prev.quietMode),
            }));
            showNotice(res.message);
          }
        } catch (err) {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          if (dogVolumePendingRef.current === null && sendEpoch === dogVolumeEpochRef.current) {
            const baseline = dogVolumeBaselineRef.current;
            dogVolumeBaselineRef.current = undefined;
            setXiaosuanStatus(prev => ({ ...prev, volume: baseline !== undefined ? baseline : prev.volume }));
            setErrorText(err instanceof LingtuVoiceChatError ? err.message : '调节失败');
          }
        }
      }
    } finally {
      if (isScopeCurrent(opScopeGen, opScopeKey)) {
        dogVolumeInFlightRef.current = false;
        if (dogVolumePendingRef.current === null) {
          dogVolumeBaselineRef.current = undefined;
        }
        endHardwareOp(hwToken);
      } else {
        endHardwareOp(hwToken, false);
      }
    }
  }, [activeDraftScopeKey, allowLocalHttp, beginHardwareOp, endHardwareOp, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, showNotice, viewerToken]);

  const onSetDogVolume = useCallback(
    (volume: number) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) return;
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const clamped = Math.max(0, Math.min(100, Math.round(volume)));
      if (dogVolumeBaselineRef.current === undefined) {
        dogVolumeBaselineRef.current = xiaosuanVolumeRef.current;
      }
      dogVolumeEpochRef.current += 1;
      dogVolumePendingRef.current = clamped;
      setErrorText(null);
      setXiaosuanStatus(prev => ({ ...prev, volume: clamped }));
      if (dogVolumeDebounceRef.current) {
        clearTimeout(dogVolumeDebounceRef.current);
      }
      dogVolumeDebounceRef.current = setTimeout(() => {
        dogVolumeDebounceRef.current = null;
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
        void flushDogVolume();
      }, 120);
    },
    [activeDraftScopeKey, flushDogVolume, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin],
  );

  const onRefreshSoundConfig = useCallback(async (): Promise<XiaosuanSoundConfigSnapshot | null> => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return null;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin) return null;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    const reqEpoch = soundConfigEpochRef.current;
    try {
      const cfg = await fetchXiaosuanSoundConfig({ origin: targetOrigin, viewerToken, allowLocalHttp });
      if (
        !isScopeCurrent(opScopeGen, opScopeKey)
        || reqEpoch !== soundConfigEpochRef.current
        || soundConfigInFlightRef.current
      ) {
        return null;
      }
      setXiaosuanStatus(prev => ({ ...prev, soundConfig: cfg }));
      return cfg;
    } catch {
      return null;
    }
  }, [activeDraftScopeKey, allowLocalHttp, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, viewerToken]);

  const onUpdateSoundConfig = useCallback(
    async (patch: XiaosuanSoundConfigPatch): Promise<boolean> => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return false;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin || soundConfigBusy) return false;
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const prevConfig = xiaosuanStatus.soundConfig;
      const optimistic: XiaosuanSoundConfigSnapshot = {
        ...(prevConfig ?? DEFAULT_XIAOSUAN_SOUND_CONFIG),
        ...patch,
      };
      soundConfigEpochRef.current += 1;
      soundConfigInFlightRef.current = true;
      const sendEpoch = soundConfigEpochRef.current;
      setSoundConfigBusy(true);
      setErrorText(null);
      setXiaosuanStatus(prev => ({ ...prev, soundConfig: optimistic }));
      try {
        const res = await updateXiaosuanSoundConfig(
          { origin: targetOrigin, viewerToken, allowLocalHttp },
          patch,
        );
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return false;
        if (sendEpoch === soundConfigEpochRef.current) {
          setXiaosuanStatus(prev => ({ ...prev, soundConfig: res.config }));
          showNotice(res.message);
        }
        return true;
      } catch (err) {
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return false;
        if (sendEpoch === soundConfigEpochRef.current) {
          setXiaosuanStatus(prev => ({ ...prev, soundConfig: prevConfig }));
          setErrorText(err instanceof LingtuVoiceChatError ? err.message : '设置失败');
        }
        return false;
      } finally {
        if (sendEpoch === soundConfigEpochRef.current) {
          soundConfigInFlightRef.current = false;
        }
        if (isScopeCurrent(opScopeGen, opScopeKey)) setSoundConfigBusy(false);
      }
    },
    [
      activeDraftScopeKey,
      allowLocalHttp,
      isScopeCurrent,
      renderScopeGen,
      resolvedOrigin,
      scopeReady,
      scopedServiceOrigin,
      showNotice,
      soundConfigBusy,
      viewerToken,
      xiaosuanStatus.soundConfig,
    ],
  );

  const onPreviewEarcon = useCallback(
    async (earconId: string): Promise<boolean> => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return false;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) return false;
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      setErrorText(null);
      try {
        const res = await playXiaosuanEarcon(
          { origin: targetOrigin, viewerToken, allowLocalHttp },
          earconId,
          { preview: true },
        );
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return false;
        showNotice(res.message);
        return res.ok;
      } catch (err) {
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return false;
        setErrorText(err instanceof LingtuVoiceChatError ? err.message : '试听失败');
        return false;
      }
    },
    [activeDraftScopeKey, allowLocalHttp, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, showNotice, viewerToken],
  );

  const onSelectRole = useCallback(
    (roleId: string) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin || personaBusy) return;
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const prevRole = xiaosuanStatus.role;
      const prevRoleName = xiaosuanStatus.roleName;
      const nextShort = roleOptions.find(r => r.id === roleId)?.shortName ?? formatXiaosuanRoleShortName(roleId);
      setPersonaBusy(true);
      setErrorText(null);
      setXiaosuanStatus(prev => ({ ...prev, role: roleId, roleName: nextShort }));
      void updateXiaosuanPersona({ origin: targetOrigin, viewerToken, allowLocalHttp }, { role: roleId })
        .then(res => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          setXiaosuanStatus(prev => ({ ...prev, role: res.roleId, roleName: res.roleName }));
          showNotice(res.message);
        })
        .catch(err => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          setXiaosuanStatus(prev => ({ ...prev, role: prevRole, roleName: prevRoleName }));
          setErrorText(err instanceof LingtuVoiceChatError ? err.message : '切换失败');
        })
        .finally(() => {
          if (isScopeCurrent(opScopeGen, opScopeKey)) setPersonaBusy(false);
        });
    },
    [
      activeDraftScopeKey,
      allowLocalHttp,
      isScopeCurrent,
      personaBusy,
      renderScopeGen,
      resolvedOrigin,
      roleOptions,
      scopeReady,
      scopedServiceOrigin,
      showNotice,
      viewerToken,
      xiaosuanStatus.role,
      xiaosuanStatus.roleName,
    ],
  );

  const onSelectVoice = useCallback(
    (voiceId: string) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin || personaBusy) return;
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const prevVoice = xiaosuanStatus.voice;
      const prevVoiceName = xiaosuanStatus.voiceName;
      const nextShort = voiceOptions.find(v => v.id === voiceId)?.shortName ?? formatXiaosuanVoiceShortName(voiceId);
      setPersonaBusy(true);
      setErrorText(null);
      setXiaosuanStatus(prev => ({ ...prev, voice: voiceId, voiceName: nextShort }));
      void updateXiaosuanPersona({ origin: targetOrigin, viewerToken, allowLocalHttp }, { voice: voiceId })
        .then(res => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          setXiaosuanStatus(prev => ({ ...prev, voice: res.voiceId, voiceName: res.voiceName }));
          showNotice(res.message);
        })
        .catch(err => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          setXiaosuanStatus(prev => ({ ...prev, voice: prevVoice, voiceName: prevVoiceName }));
          setErrorText(err instanceof LingtuVoiceChatError ? err.message : '切换失败');
        })
        .finally(() => {
          if (isScopeCurrent(opScopeGen, opScopeKey)) setPersonaBusy(false);
        });
    },
    [
      activeDraftScopeKey,
      allowLocalHttp,
      isScopeCurrent,
      personaBusy,
      renderScopeGen,
      resolvedOrigin,
      scopeReady,
      scopedServiceOrigin,
      showNotice,
      viewerToken,
      voiceOptions,
      xiaosuanStatus.voice,
      xiaosuanStatus.voiceName,
    ],
  );

  const onDecideApproval = useCallback(
    (approvalId: string, approved: boolean) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      if (!resolvedOrigin || !conversationId || approvalBusyId || approvalBusyIdRef.current) return;
      if (conversationIdRef.current !== conversationId) return;
      const isStillPending = approvalsRef.current.some(
        item => item.approvalId === approvalId && item.state === 'pending',
      );
      if (!isStillPending) return;
      const targetOrigin = resolvedOrigin;
      const targetConvId = conversationId;
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const approvalSessionEpoch = sessionEpochRef.current;
      const approvalEstopEpoch = estopEpochRef.current;
      const approvalController = new AbortController();
      activeApprovalAbortRef.current?.abort();
      activeApprovalAbortRef.current = approvalController;
      const isApprovalCurrent = () => (
        isScopeCurrent(opScopeGen, opScopeKey, approvalSessionEpoch)
        && estopEpochRef.current === approvalEstopEpoch
        && !approvalController.signal.aborted
        && conversationIdRef.current === targetConvId
      );
      approvalBusyIdRef.current = approvalId;
      setApprovalBusyId(approvalId);
      setErrorText(null);
      let approvalReadSeq = 0;
      void decideLingtuVoiceApproval(
        { origin: targetOrigin, viewerToken, allowLocalHttp, signal: approvalController.signal },
        targetConvId,
        approvalId,
        approved,
      )
        .then(() => {
          if (!isApprovalCurrent()) {
            return null;
          }
          approvalReadSeq = ++conversationReadSeqRef.current;
          return readLingtuVoiceConversation(
            { origin: targetOrigin, viewerToken, allowLocalHttp, signal: approvalController.signal },
            targetConvId,
          );
        })
        .then(snap => {
          if (snap && isApprovalCurrent()) {
            applySnapshot(snap, true, false, undefined, {
              expectedEpoch: approvalSessionEpoch,
              expectedEstopEpoch: approvalEstopEpoch,
              expectedOrigin: targetOrigin,
              expectedConversationId: targetConvId,
              expectedScopeGen: opScopeGen,
              expectedScopeKey: opScopeKey,
              snapshotReadSeq: approvalReadSeq,
            });
          }
        })
        .catch(err => {
          if (isApprovalCurrent()) {
            setErrorText(err instanceof LingtuVoiceChatError ? err.message : '确认失败');
          }
        })
        .finally(() => {
          if (activeApprovalAbortRef.current === approvalController) {
            activeApprovalAbortRef.current = null;
          }
          if (isApprovalCurrent()) {
            if (approvalBusyIdRef.current === approvalId) approvalBusyIdRef.current = null;
            setApprovalBusyId(null);
          }
        });
    },
    [activeDraftScopeKey, allowLocalHttp, applySnapshot, approvalBusyId, conversationId, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, viewerToken],
  );

  const onResetConversation = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    stopListening(true);
    stopRobotVoiceReply();
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    const resetSessionEpoch = ++sessionEpochRef.current;
    sendRequestSeqRef.current += 1;
    activeSendSeqRef.current = null;
    activeSendAbortRef.current?.abort();
    activeSendAbortRef.current = null;
    activeApprovalAbortRef.current?.abort();
    activeApprovalAbortRef.current = null;
    activeCancelAbortRef.current?.abort();
    activeCancelAbortRef.current = null;
    if (cancelHardwareTokenRef.current !== null) {
      const cancelTok = cancelHardwareTokenRef.current;
      cancelHardwareTokenRef.current = null;
      endHardwareOp(cancelTok, mountedRef.current);
    }
    connectRequestSeqRef.current += 1;
    activeConnectSeqRef.current = null;
    inFlightConnectRef.current?.controller.abort();
    inFlightConnectRef.current = null;
    setSending(false);
    approvalBusyIdRef.current = null;
    setApprovalBusyId(null);
    setErrorText(null);
    setMessages([]);
    turnsRef.current = EMPTY_VOICE_TURNS;
    hasActiveTurnRef.current = false;
    setTurns([]);
    approvalsRef.current = EMPTY_VOICE_APPROVALS;
    setApprovals([]);
    optimisticPendingRef.current = [];
    pendingAcceptedTurnsRef.current = [];
    latestServerSeqRef.current = 0;
    conversationReadSeqRef.current = 0;
    lastAppliedConversationReadSeqRef.current = 0;
    estopSuppressedTurnIdsRef.current.clear();
    estopSuppressedApprovalIdsRef.current.clear();
    spokenIdsRef.current.clear();
    lastSpokenSeqRef.current = 0;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    conversationIdRef.current = null;
    setConversationId(null);
    spokenScopeKeyRef.current = `${deviceSessionKeyRef.current}::${targetOrigin ?? ''}::`;
    seededInitialHistoryRef.current = true;
    if (!targetOrigin) return;
    if (serviceMode === 'xiaosuan') {
      void clearVoiceSessionMemory({ origin: targetOrigin, viewerToken, allowLocalHttp })
        .then(() => {
          if (isScopeCurrent(opScopeGen, opScopeKey, resetSessionEpoch)) showNotice('已清空');
        })
        .catch(() => undefined);
      return;
    }
    if (serviceMode !== 'conversation') return;
    resettingConversationRef.current = true;
    serviceStateRef.current = 'connecting';
    setServiceState('connecting');
    void createLingtuVoiceConversation(
      { origin: targetOrigin, viewerToken, allowLocalHttp },
      'lingtu-default',
    )
      .then(id => {
        if (!isScopeCurrent(opScopeGen, opScopeKey, resetSessionEpoch)) return;
        resettingConversationRef.current = false;
        conversationIdRef.current = id;
        spokenIdsRef.current.clear();
        lastSpokenSeqRef.current = 0;
        spokenScopeKeyRef.current = `${deviceSessionKeyRef.current}::${targetOrigin}::${id}`;
        seededInitialHistoryRef.current = true;
        serviceStateRef.current = 'ready';
        setConversationId(id);
        setServiceState('ready');
      })
      .catch(err => {
        if (!isScopeCurrent(opScopeGen, opScopeKey, resetSessionEpoch)) return;
        resettingConversationRef.current = false;
        serviceStateRef.current = 'unavailable';
        setServiceState('unavailable');
        setErrorText(err instanceof LingtuVoiceChatError ? err.message : '未就绪');
      });
  }, [activeDraftScopeKey, allowLocalHttp, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, serviceMode, showNotice, stopListening, viewerToken]);

  const setActiveTab = useCallback(
    (tab: RobotVoiceTab) => {
      if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      let resolvedTab = tab;
      if (isXiaosuanMode) {
        if (tab === 'memory' && !modMemory) resolvedTab = 'chat';
        else if (tab === 'reminders' && !modInfoReminders) resolvedTab = 'chat';
      }
      if (resolvedTab !== 'chat') {
        stopListening(true);
      }
      setOpenPopoverState('none');
      if (resolvedTab === 'memory') setMemoryError(null);
      if (resolvedTab === 'reminders') setRemindersError(null);
      setActiveTabState(resolvedTab);
    },
    [activeDraftScopeKey, isScopeCurrent, isXiaosuanMode, modInfoReminders, modMemory, renderScopeGen, stopListening],
  );

  const setMemoryFilter = useCallback((next: VoiceMemoryFilter) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setMemoryFilterState(next);
    if (next !== 'all') {
      setMemoryRoomDraftState(next);
    }
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);

  const loadMemories = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      if (isXiaosuanMode && !modMemory) {
        setMemoryLoading(false);
        return;
      }
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) {
        setMemoryError('未连接');
        setMemoryLoading(false);
        return;
      }
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const seq = ++memoryFetchSeqRef.current;
      if (!opts?.silent) setMemoryLoading(true);
      setMemoryError(null);
      try {
        const snap = await fetchVoiceMemories({
          origin: targetOrigin,
          viewerToken,
          allowLocalHttp,
        });
        if (!isScopeCurrent(opScopeGen, opScopeKey) || seq !== memoryFetchSeqRef.current) return;
        memoryMutationSeqRef.current += 1;
        setMemoryItems(snap.memories);
        setMemoryRoomCounts(snap.roomCounts);
        setMemorySummary(snap.rollingSummary);
        setMemoryWorkingTurnCount(snap.workingTurnCount);
        if (snap.rollingSummary || snap.workingTurnCount > 0) {
          setMemorySessionCleared(false);
        }
      } catch (err) {
        if (!isScopeCurrent(opScopeGen, opScopeKey) || seq !== memoryFetchSeqRef.current) return;
        setMemoryError(err instanceof LingtuVoiceChatError ? err.message : '读取失败');
      } finally {
        if (isScopeCurrent(opScopeGen, opScopeKey) && seq === memoryFetchSeqRef.current) {
          setMemoryLoading(false);
        }
      }
    },
    [activeDraftScopeKey, allowLocalHttp, isScopeCurrent, isXiaosuanMode, modMemory, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, viewerToken],
  );

  const onRefreshMemories = useCallback(() => {
    void loadMemories({ silent: false });
  }, [loadMemories]);

  useEffect(() => {
    if (!scopeReady || !open || !appActive || activeTab !== 'memory' || (isXiaosuanMode && !modMemory)) return;
    if (!scopedServiceOrigin && !resolvedOrigin) {
      setMemoryError(null);
      return;
    }
    void loadMemories({ silent: false });
  }, [activeTab, appActive, capabilities.profile, isXiaosuanMode, loadMemories, modMemory, open, resolvedOrigin, scopeReady, scopedServiceOrigin]);

  const loadReminders = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      if (isXiaosuanMode && !modInfoReminders) {
        setRemindersLoading(false);
        return;
      }
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) {
        setRemindersError('未连接');
        setRemindersLoading(false);
        return;
      }
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const seq = ++remindersFetchSeqRef.current;
      if (!opts?.silent) setRemindersLoading(true);
      setRemindersError(null);
      try {
        const [list, timerSnap] = await Promise.all([
          fetchVoiceReminders({
            origin: targetOrigin,
            viewerToken,
            allowLocalHttp,
          }),
          getTimers({
            origin: targetOrigin,
            viewerToken,
            allowLocalHttp,
          }).catch(() => undefined),
        ]);
        if (!isScopeCurrent(opScopeGen, opScopeKey) || seq !== remindersFetchSeqRef.current) return;
        reminderMutationSeqRef.current += 1;
        setReminders(list);
        const pending = list.filter(item => item.status === 'pending').length;
        setXiaosuanStatus(prev => ({ ...prev, pendingReminders: pending }));
        if (timerSnap !== undefined) {
          syncActiveTimer(timerSnap);
        }
      } catch (err) {
        if (!isScopeCurrent(opScopeGen, opScopeKey) || seq !== remindersFetchSeqRef.current) return;
        setRemindersError(err instanceof LingtuVoiceChatError ? err.message : '读取失败');
      } finally {
        if (isScopeCurrent(opScopeGen, opScopeKey) && seq === remindersFetchSeqRef.current) {
          setRemindersLoading(false);
        }
      }
    },
    [activeDraftScopeKey, allowLocalHttp, isScopeCurrent, isXiaosuanMode, modInfoReminders, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, syncActiveTimer, viewerToken],
  );

  const onRefreshReminders = useCallback(() => {
    void loadReminders({ silent: false });
  }, [loadReminders]);

  useEffect(() => {
    if (!scopeReady || !open || !appActive || activeTab !== 'reminders' || (isXiaosuanMode && !modInfoReminders)) return;
    if (!scopedServiceOrigin && !resolvedOrigin) {
      setRemindersError(null);
      return;
    }
    void loadReminders({ silent: false });
  }, [activeTab, appActive, isXiaosuanMode, loadReminders, modInfoReminders, open, resolvedOrigin, scopeReady, scopedServiceOrigin]);

  const onToggleMemoryPanel = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    if (isXiaosuanMode && !modMemory) return;
    setActiveTabState(prev => {
      const next: RobotVoiceTab = prev === 'memory' ? 'chat' : 'memory';
      if (next === 'memory') {
        stopListening(true);
        setMemoryError(null);
      }
      return next;
    });
  }, [activeDraftScopeKey, isScopeCurrent, isXiaosuanMode, modMemory, renderScopeGen, scopeReady, stopListening]);

  const onToggleMemoryPinOnAdd = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setMemoryPinOnAddState(prev => !prev);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen, scopeReady]);

  const onStartEditMemory = useCallback((item: VoiceMemoryItem) => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    const nextEditSeq = ++memoryEditSessionSeqRef.current;
    setMemoryEditSession({
      scopeGen: renderScopeGen,
      editSeq: nextEditSeq,
      id: item.id,
      text: item.text,
      room: item.room,
    });
    setMemoryError(null);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen, scopeReady]);

  const onCancelEditMemory = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    if (renderedMemoryEditSeq <= 0 || memoryEditSessionSeqRef.current !== renderedMemoryEditSeq) return;
    memoryEditSessionSeqRef.current += 1;
    setMemoryEditSession(prev => (
      prev && prev.scopeGen === renderScopeGen && prev.editSeq === renderedMemoryEditSeq ? null : prev
    ));
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen, renderedMemoryEditSeq, scopeReady]);

  const onSaveEditMemory = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    if (!activeMemoryEdit || !activeMemoryEdit.id) return;
    if (renderedMemoryEditSeq <= 0 || memoryEditSessionSeqRef.current !== renderedMemoryEditSeq) return;
    const cleanText = activeMemoryEdit.text.trim();
    if (!cleanText || memoryBusyId) return;
    const targetId = activeMemoryEdit.id;
    const targetRoom = activeMemoryEdit.room;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin) {
      setMemoryError('未连接');
      return;
    }
    memoryEditSessionSeqRef.current += 1;
    setMemoryEditSession(prev => (
      prev && prev.scopeGen === renderScopeGen && prev.editSeq === renderedMemoryEditSeq ? null : prev
    ));
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    const opOwnerGen = scopedStateOwnerGen;
    const opMutationSeq = ++memoryMutationSeqRef.current;
    const prevItems = memoryItems;
    setMemoryBusyId(targetId);
    setMemoryError(null);
    setMemoryItems(prev => prev.map(item => (
      item.id === targetId ? { ...item, text: cleanText, room: targetRoom } : item
    )));
    void updateVoiceMemory(
      { origin: targetOrigin, viewerToken, allowLocalHttp },
      { id: targetId, text: cleanText, room: targetRoom },
    )
      .then(async res => {
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
        showNotice(res.message);
        await loadMemories({ silent: true });
      })
      .catch(err => {
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
        if (opOwnerGen === scopeGenRef.current && memoryMutationSeqRef.current === opMutationSeq) {
          setMemoryItems(prevItems);
        }
        setMemoryError(err instanceof LingtuVoiceChatError ? err.message : '更新失败');
      })
      .finally(() => {
        if (isScopeCurrent(opScopeGen, opScopeKey)) setMemoryBusyId(null);
      });
  }, [
    activeDraftScopeKey,
    activeMemoryEdit,
    allowLocalHttp,
    isScopeCurrent,
    loadMemories,
    memoryBusyId,
    memoryItems,
    renderScopeGen,
    renderedMemoryEditSeq,
    resolvedOrigin,
    scopeReady,
    scopedServiceOrigin,
    scopedStateOwnerGen,
    showNotice,
    viewerToken,
  ]);

  const onAddMemory = useCallback(
    (text: string, room?: VoiceMemoryRoom, pinned?: boolean) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      const clean = text.trim();
      if (!clean || memoryActionBusy) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) {
        setMemoryError('未连接');
        return;
      }
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const resolvedPinned = typeof pinned === 'boolean' ? pinned : memoryPinOnAdd;
      setMemoryActionBusy(true);
      setMemoryError(null);
      void addVoiceMemory(
        { origin: targetOrigin, viewerToken, allowLocalHttp },
        { text: clean, room: room ?? memoryRoomDraft, pinned: resolvedPinned },
      )
        .then(async res => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          setMemoryDraftState('');
          setMemoryPinOnAddState(false);
          showNotice(res.message);
          await loadMemories({ silent: true });
        })
        .catch(err => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          setMemoryError(err instanceof LingtuVoiceChatError ? err.message : '写入失败');
        })
        .finally(() => {
          if (isScopeCurrent(opScopeGen, opScopeKey)) setMemoryActionBusy(false);
        });
    },
    [
      activeDraftScopeKey,
      allowLocalHttp,
      isScopeCurrent,
      loadMemories,
      memoryActionBusy,
      memoryPinOnAdd,
      memoryRoomDraft,
      renderScopeGen,
      resolvedOrigin,
      scopeReady,
      scopedServiceOrigin,
      showNotice,
      viewerToken,
    ],
  );

  const onEditMemory = useCallback(
    (id: string, text: string, room?: VoiceMemoryRoom) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      const cleanId = id.trim();
      const cleanText = text.trim();
      if (!cleanId || !cleanText || memoryBusyId) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) {
        setMemoryError('未连接');
        return;
      }
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const opOwnerGen = scopedStateOwnerGen;
      const opMutationSeq = ++memoryMutationSeqRef.current;
      const prevItems = memoryItems;
      setMemoryBusyId(cleanId);
      setMemoryError(null);
      setMemoryItems(prev => prev.map(item => (
        item.id === cleanId ? { ...item, text: cleanText, room: room ?? item.room } : item
      )));
      void updateVoiceMemory(
        { origin: targetOrigin, viewerToken, allowLocalHttp },
        { id: cleanId, text: cleanText, room },
      )
        .then(async res => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          showNotice(res.message);
          await loadMemories({ silent: true });
        })
        .catch(err => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          if (opOwnerGen === scopeGenRef.current && memoryMutationSeqRef.current === opMutationSeq) {
            setMemoryItems(prevItems);
          }
          setMemoryError(err instanceof LingtuVoiceChatError ? err.message : '更新失败');
        })
        .finally(() => {
          if (isScopeCurrent(opScopeGen, opScopeKey)) setMemoryBusyId(null);
        });
    },
    [
      activeDraftScopeKey,
      allowLocalHttp,
      isScopeCurrent,
      loadMemories,
      memoryBusyId,
      memoryItems,
      renderScopeGen,
      resolvedOrigin,
      scopeReady,
      scopedServiceOrigin,
      scopedStateOwnerGen,
      showNotice,
      viewerToken,
    ],
  );

  const onTogglePinMemory = useCallback(
    (id: string, pinned: boolean) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      if (!id.trim() || memoryBusyId) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) {
        setMemoryError('未连接');
        return;
      }
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const opOwnerGen = scopedStateOwnerGen;
      const opMutationSeq = ++memoryMutationSeqRef.current;
      const prevItems = memoryItems;
      setMemoryBusyId(id);
      setMemoryError(null);
      setMemoryItems(prev => prev.map(item => (item.id === id ? { ...item, pinned } : item)));
      void updateVoiceMemory(
        { origin: targetOrigin, viewerToken, allowLocalHttp },
        { id, pinned },
      )
        .then(async () => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          showNotice(pinned ? '已置顶' : '已取消置顶');
          await loadMemories({ silent: true });
        })
        .catch(err => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          if (opOwnerGen === scopeGenRef.current && memoryMutationSeqRef.current === opMutationSeq) {
            setMemoryItems(prevItems);
          }
          setMemoryError(err instanceof LingtuVoiceChatError ? err.message : '更新失败');
        })
        .finally(() => {
          if (isScopeCurrent(opScopeGen, opScopeKey)) setMemoryBusyId(null);
        });
    },
    [
      activeDraftScopeKey,
      allowLocalHttp,
      isScopeCurrent,
      loadMemories,
      memoryBusyId,
      memoryItems,
      renderScopeGen,
      resolvedOrigin,
      scopeReady,
      scopedServiceOrigin,
      scopedStateOwnerGen,
      showNotice,
      viewerToken,
    ],
  );

  const onDeleteMemory = useCallback(
    (id: string) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      if (!id.trim() || memoryBusyId) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) {
        setMemoryError('未连接');
        return;
      }
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const opOwnerGen = scopedStateOwnerGen;
      const opMutationSeq = ++memoryMutationSeqRef.current;
      const prevItems = memoryItems;
      const prevCounts = memoryRoomCounts;
      const removed = prevItems.find(item => item.id === id);
      setMemoryBusyId(id);
      setMemoryError(null);
      setMemoryItems(prev => prev.filter(item => item.id !== id));
      if (removed) {
        setMemoryRoomCounts(prev => ({
          ...prev,
          [removed.room]: Math.max(0, prev[removed.room] - 1),
        }));
      }
      void deleteVoiceMemory(
        { origin: targetOrigin, viewerToken, allowLocalHttp },
        id,
      )
        .then(async res => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          showNotice(res.message);
          await loadMemories({ silent: true });
        })
        .catch(err => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          if (opOwnerGen === scopeGenRef.current && memoryMutationSeqRef.current === opMutationSeq) {
            setMemoryItems(prevItems);
            setMemoryRoomCounts(prevCounts);
          }
          setMemoryError(err instanceof LingtuVoiceChatError ? err.message : '删除失败');
        })
        .finally(() => {
          if (isScopeCurrent(opScopeGen, opScopeKey)) setMemoryBusyId(null);
        });
    },
    [
      activeDraftScopeKey,
      allowLocalHttp,
      isScopeCurrent,
      loadMemories,
      memoryBusyId,
      memoryItems,
      memoryRoomCounts,
      renderScopeGen,
      resolvedOrigin,
      scopeReady,
      scopedServiceOrigin,
      scopedStateOwnerGen,
      showNotice,
      viewerToken,
    ],
  );

  const onClearMemorySession = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    if (memoryActionBusy) return;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin) {
      setMemoryError('未连接');
      return;
    }
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    setMemoryActionBusy(true);
    setMemoryError(null);
    void clearVoiceSessionMemory({ origin: targetOrigin, viewerToken, allowLocalHttp })
      .then(async res => {
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
        setMemorySummary('');
        setMemoryWorkingTurnCount(0);
        setMemorySessionCleared(true);
        showNotice(res.message);
        await loadMemories({ silent: true });
      })
      .catch(err => {
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
        setMemoryError(err instanceof LingtuVoiceChatError ? err.message : '清空失败');
      })
      .finally(() => {
        if (isScopeCurrent(opScopeGen, opScopeKey)) setMemoryActionBusy(false);
      });
  }, [activeDraftScopeKey, allowLocalHttp, isScopeCurrent, loadMemories, memoryActionBusy, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, showNotice, viewerToken]);

  const onAddReminder = useCallback(
    (content: string, timeExpr: string, repeat?: VoiceReminderRepeat) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      const cleanContent = content.trim();
      const cleanTime = timeExpr.trim();
      if (!cleanContent || !cleanTime || remindersActionBusy) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) {
        setRemindersError('未连接');
        return;
      }
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const resolvedRepeat = repeat ?? reminderRepeatDraft;
      setRemindersActionBusy(true);
      setRemindersError(null);
      void addVoiceReminder(
        { origin: targetOrigin, viewerToken, allowLocalHttp },
        { content: cleanContent, timeExpr: cleanTime, repeat: resolvedRepeat },
      )
        .then(async res => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          setReminderContentDraftState('');
          setReminderRepeatDraftState('');
          showNotice(res.message);
          await loadReminders({ silent: true });
        })
        .catch(err => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          setRemindersError(err instanceof LingtuVoiceChatError ? err.message : '添加失败');
        })
        .finally(() => {
          if (isScopeCurrent(opScopeGen, opScopeKey)) setRemindersActionBusy(false);
        });
    },
    [
      activeDraftScopeKey,
      allowLocalHttp,
      isScopeCurrent,
      loadReminders,
      reminderRepeatDraft,
      remindersActionBusy,
      renderScopeGen,
      resolvedOrigin,
      scopeReady,
      scopedServiceOrigin,
      showNotice,
      viewerToken,
    ],
  );

  const onSnoozeReminder = useCallback(
    (id: string, minutes = 10) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      if (!id.trim() || remindersBusyId) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) {
        setRemindersError('未连接');
        return;
      }
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      setRemindersBusyId(id);
      setRemindersError(null);
      void snoozeVoiceReminder(
        { origin: targetOrigin, viewerToken, allowLocalHttp },
        { id, minutes },
      )
        .then(async res => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          showNotice(res.message);
          await loadReminders({ silent: true });
        })
        .catch(err => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          setRemindersError(err instanceof LingtuVoiceChatError ? err.message : '延后失败');
        })
        .finally(() => {
          if (isScopeCurrent(opScopeGen, opScopeKey)) setRemindersBusyId(null);
        });
    },
    [activeDraftScopeKey, allowLocalHttp, isScopeCurrent, loadReminders, remindersBusyId, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, showNotice, viewerToken],
  );

  const onDeleteReminder = useCallback(
    (id: string) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      if (!id.trim() || remindersBusyId) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin) {
        setRemindersError('未连接');
        return;
      }
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const opOwnerGen = scopedStateOwnerGen;
      const opMutationSeq = ++reminderMutationSeqRef.current;
      const prevList = reminders;
      const targetItem = prevList.find(item => item.id === id);
      const nextList = prevList.filter(item => item.id !== id);
      const prevPending = prevList.filter(item => item.status === 'pending').length;
      const nextPending = nextList.filter(item => item.status === 'pending').length;
      setRemindersBusyId(id);
      setRemindersError(null);
      setReminders(nextList);
      if (targetItem?.status === 'pending') {
        setXiaosuanStatus(prev => ({
          ...prev,
          pendingReminders: nextPending,
        }));
      }
      void deleteVoiceReminder({ origin: targetOrigin, viewerToken, allowLocalHttp }, id)
        .then(async res => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          showNotice(res.message);
          await loadReminders({ silent: true });
        })
        .catch(err => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          if (opOwnerGen === scopeGenRef.current && reminderMutationSeqRef.current === opMutationSeq) {
            setReminders(prevList);
            if (targetItem?.status === 'pending') {
              setXiaosuanStatus(prev => ({
                ...prev,
                pendingReminders: prevPending,
              }));
            }
          }
          setRemindersError(err instanceof LingtuVoiceChatError ? err.message : '删除失败');
        })
        .finally(() => {
          if (isScopeCurrent(opScopeGen, opScopeKey)) setRemindersBusyId(null);
        });
    },
    [
      activeDraftScopeKey,
      allowLocalHttp,
      isScopeCurrent,
      loadReminders,
      reminders,
      remindersBusyId,
      renderScopeGen,
      resolvedOrigin,
      scopeReady,
      scopedServiceOrigin,
      scopedStateOwnerGen,
      showNotice,
      viewerToken,
    ],
  );

  // Broadcast, Briefing, and Timers
  const onToggleBroadcastMode = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setBroadcastMode(prev => !prev);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen, scopeReady]);

  const onRunBriefing = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin || actionRailBusy) return;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    setActionRailBusy(true);
    setErrorText(null);
    void runBriefing({ origin: targetOrigin, viewerToken, allowLocalHttp }, { speak: true })
      .then(res => {
        if (isScopeCurrent(opScopeGen, opScopeKey)) showNotice(res.message);
      })
      .catch(err => {
        if (isScopeCurrent(opScopeGen, opScopeKey)) {
          setErrorText(err instanceof LingtuVoiceChatError ? err.message : '早报失败');
        }
      })
      .finally(() => {
        if (isScopeCurrent(opScopeGen, opScopeKey)) setActionRailBusy(false);
      });
  }, [actionRailBusy, activeDraftScopeKey, allowLocalHttp, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, showNotice, viewerToken]);

  const onStartTimer = useCallback(
    (opts: { kind?: XiaosuanTimerKind; durationSec: number; label?: string; autoQuiet?: boolean }) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin || timerBusy) return;
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      setTimerBusy(true);
      setRemindersError(null);
      void startTimer({ origin: targetOrigin, viewerToken, allowLocalHttp }, opts)
        .then(res => {
          if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
          syncActiveTimer(res.timer);
          setXiaosuanStatus(prev => ({ ...prev, activeTimer: res.timer }));
          showNotice(res.message);
        })
        .catch(err => {
          if (isScopeCurrent(opScopeGen, opScopeKey)) {
            setRemindersError(err instanceof LingtuVoiceChatError ? err.message : '启动失败');
          }
        })
        .finally(() => {
          if (isScopeCurrent(opScopeGen, opScopeKey)) setTimerBusy(false);
        });
    },
    [activeDraftScopeKey, allowLocalHttp, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, showNotice, syncActiveTimer, timerBusy, viewerToken],
  );

  const onPauseTimer = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin || timerBusy || !activeTimer) return;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    setTimerBusy(true);
    setRemindersError(null);
    void pauseTimer({ origin: targetOrigin, viewerToken, allowLocalHttp })
      .then(res => {
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
        const nextTimer = res.timer ?? {
          ...activeTimer,
          remainingSec: timerDisplaySec ?? activeTimer.remainingSec,
          state: 'paused' as const,
        };
        syncActiveTimer(nextTimer);
        setXiaosuanStatus(prev => ({ ...prev, activeTimer: nextTimer }));
        showNotice(res.message);
      })
      .catch(err => {
        if (isScopeCurrent(opScopeGen, opScopeKey)) {
          setRemindersError(err instanceof LingtuVoiceChatError ? err.message : '暂停失败');
        }
      })
      .finally(() => {
        if (isScopeCurrent(opScopeGen, opScopeKey)) setTimerBusy(false);
      });
  }, [
    activeDraftScopeKey,
    activeTimer,
    allowLocalHttp,
    isScopeCurrent,
    renderScopeGen,
    resolvedOrigin,
    scopeReady,
    scopedServiceOrigin,
    showNotice,
    syncActiveTimer,
    timerBusy,
    timerDisplaySec,
    viewerToken,
  ]);

  const onResumeTimer = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin || timerBusy || !activeTimer) return;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    setTimerBusy(true);
    setRemindersError(null);
    void resumeTimer({ origin: targetOrigin, viewerToken, allowLocalHttp })
      .then(res => {
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
        const nextTimer = res.timer ?? {
          ...activeTimer,
          remainingSec: timerDisplaySec ?? activeTimer.remainingSec,
          state: 'running' as const,
        };
        syncActiveTimer(nextTimer);
        setXiaosuanStatus(prev => ({ ...prev, activeTimer: nextTimer }));
        showNotice(res.message);
      })
      .catch(err => {
        if (isScopeCurrent(opScopeGen, opScopeKey)) {
          setRemindersError(err instanceof LingtuVoiceChatError ? err.message : '恢复失败');
        }
      })
      .finally(() => {
        if (isScopeCurrent(opScopeGen, opScopeKey)) setTimerBusy(false);
      });
  }, [
    activeDraftScopeKey,
    activeTimer,
    allowLocalHttp,
    isScopeCurrent,
    renderScopeGen,
    resolvedOrigin,
    scopeReady,
    scopedServiceOrigin,
    showNotice,
    syncActiveTimer,
    timerBusy,
    timerDisplaySec,
    viewerToken,
  ]);

  const onCancelTimer = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin || timerBusy) return;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    setTimerBusy(true);
    setRemindersError(null);
    void cancelTimer({ origin: targetOrigin, viewerToken, allowLocalHttp })
      .then(res => {
        if (!isScopeCurrent(opScopeGen, opScopeKey)) return;
        syncActiveTimer(null);
        setXiaosuanStatus(prev => ({ ...prev, activeTimer: null }));
        showNotice(res.message);
      })
      .catch(err => {
        if (isScopeCurrent(opScopeGen, opScopeKey)) {
          setRemindersError(err instanceof LingtuVoiceChatError ? err.message : '结束失败');
        }
      })
      .finally(() => {
        if (isScopeCurrent(opScopeGen, opScopeKey)) setTimerBusy(false);
      });
  }, [activeDraftScopeKey, allowLocalHttp, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, showNotice, syncActiveTimer, timerBusy, viewerToken]);

  const applyCapabilitiesMutation = useCallback(
    (next: RobotCapabilitiesSnapshot, noticeMessage: string) => {
      setCapabilitiesState(next);
      setXiaosuanStatus(prev => ({
        ...prev,
        profile: next.profile,
        profileName: next.profileName,
        capabilities: next,
        ...(next.modules.info_reminders ? {} : { activeTimer: null }),
      }));
      if (!next.modules.info_reminders) {
        syncActiveTimer(null);
      }
      showNotice(noticeMessage);
    },
    [showNotice, syncActiveTimer],
  );

  const setDutyProfile = useCallback(
    (profileId: DutyProfileId) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin || capabilitiesBusy) return;
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const opEstopEpoch = estopEpochRef.current;
      const opCapSyncSeq = ++capabilitiesSyncSeqRef.current;
      let committedCapSeq: number | null = null;
      const capController = new AbortController();
      activeCapabilitiesAbortRef.current?.abort();
      activeCapabilitiesAbortRef.current = capController;
      const isCapCurrent = () => (
        isScopeCurrent(opScopeGen, opScopeKey)
        && opEstopEpoch === estopEpochRef.current
        && (committedCapSeq !== null
          ? capabilitiesSyncSeqRef.current === committedCapSeq
          : capabilitiesSyncSeqRef.current === opCapSyncSeq)
        && !capController.signal.aborted
      );
      setCapabilitiesBusy(true);
      setErrorText(null);
      void updateXiaosuanCapabilities(
        { origin: targetOrigin, viewerToken, allowLocalHttp, signal: capController.signal },
        { profile: profileId },
      )
        .then(res => {
          if (!isCapCurrent()) return;
          committedCapSeq = ++capabilitiesSyncSeqRef.current;
          applyCapabilitiesMutation(res.capabilities, res.message);
        })
        .catch(err => {
          if (isCapCurrent()) {
            setErrorText(err instanceof LingtuVoiceChatError ? err.message : '切换失败');
          }
        })
        .finally(() => {
          if (activeCapabilitiesAbortRef.current === capController) {
            activeCapabilitiesAbortRef.current = null;
          }
          if (isCapCurrent()) setCapabilitiesBusy(false);
        });
    },
    [activeDraftScopeKey, allowLocalHttp, applyCapabilitiesMutation, capabilitiesBusy, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, viewerToken],
  );

  const setCapabilityEnabled = useCallback(
    (moduleId: CapabilityModuleId, enabled: boolean) => {
      if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
      const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
      if (!targetOrigin || capabilitiesBusy) return;
      const targetMod = capabilities.moduleList.find(m => m.id === moduleId);
      if (targetMod && !targetMod.available) return;
      if (moduleId === 'voice_walk' && enabled && !capabilities.modules.robot_control) return;
      const opScopeGen = renderScopeGen;
      const opScopeKey = activeDraftScopeKey;
      const opEstopEpoch = estopEpochRef.current;
      const opCapSyncSeq = ++capabilitiesSyncSeqRef.current;
      let committedCapSeq: number | null = null;
      const capController = new AbortController();
      activeCapabilitiesAbortRef.current?.abort();
      activeCapabilitiesAbortRef.current = capController;
      const isCapCurrent = () => (
        isScopeCurrent(opScopeGen, opScopeKey)
        && opEstopEpoch === estopEpochRef.current
        && (committedCapSeq !== null
          ? capabilitiesSyncSeqRef.current === committedCapSeq
          : capabilitiesSyncSeqRef.current === opCapSyncSeq)
        && !capController.signal.aborted
      );
      const prevCaps = capabilitiesState;
      setCapabilitiesBusy(true);
      setErrorText(null);
      if (prevCaps) {
        const disarmingWalk = moduleId === 'robot_control' && !enabled;
        const nextModules: CapabilityModuleMap = {
          ...prevCaps.modules,
          [moduleId]: enabled,
          ...(disarmingWalk ? { voice_walk: false } : {}),
        };
        const nextModuleList = prevCaps.moduleList.map(m => {
          if (m.id === moduleId) {
            const isLock = m.safetyLock === true || m.id === 'voice_walk';
            return {
              ...m,
              enabled,
              statusLabel: isLock ? (enabled ? '已解锁' : '已锁定') : (enabled ? '已开' : '已关'),
            };
          }
          if (moduleId === 'robot_control' && m.id === 'voice_walk') {
            return {
              ...m,
              available: enabled,
              enabled: enabled ? m.enabled : false,
              statusLabel: enabled ? (m.enabled ? '已解锁' : '已锁定') : '需开控狗',
            };
          }
          return m;
        });
        const nextOverrides: Partial<Record<CapabilityModuleId, boolean>> = { ...prevCaps.overrides };
        if (moduleId === 'voice_walk') {
          if (enabled) nextOverrides.voice_walk = true;
          else delete nextOverrides.voice_walk;
        } else {
          nextOverrides[moduleId] = enabled;
          if (disarmingWalk) delete nextOverrides.voice_walk;
        }
        setCapabilitiesState({
          ...prevCaps,
          modules: nextModules,
          moduleList: nextModuleList,
          overrides: nextOverrides,
          hasOverrides: moduleId === 'voice_walk'
            ? (prevCaps.hasOverrides || Object.keys(nextOverrides).length > 0)
            : true,
        });
      }
      void updateXiaosuanCapabilities(
        { origin: targetOrigin, viewerToken, allowLocalHttp, signal: capController.signal },
        { overrides: { [moduleId]: enabled } },
      )
        .then(res => {
          if (!isCapCurrent()) return;
          committedCapSeq = ++capabilitiesSyncSeqRef.current;
          applyCapabilitiesMutation(res.capabilities, res.message);
        })
        .catch(err => {
          if (!isCapCurrent()) return;
          setCapabilitiesState(prevCaps);
          setErrorText(err instanceof LingtuVoiceChatError ? err.message : '设置失败');
        })
        .finally(() => {
          if (activeCapabilitiesAbortRef.current === capController) {
            activeCapabilitiesAbortRef.current = null;
          }
          if (isCapCurrent()) setCapabilitiesBusy(false);
        });
    },
    [
      activeDraftScopeKey,
      allowLocalHttp,
      applyCapabilitiesMutation,
      capabilities.moduleList,
      capabilities.modules.robot_control,
      capabilitiesBusy,
      capabilitiesState,
      isScopeCurrent,
      renderScopeGen,
      resolvedOrigin,
      scopeReady,
      scopedServiceOrigin,
      viewerToken,
    ],
  );

  const resetCapabilities = useCallback(() => {
    if (!scopeReady || !isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    const targetOrigin = scopedServiceOrigin ?? resolvedOrigin;
    if (!targetOrigin || capabilitiesBusy) return;
    const opScopeGen = renderScopeGen;
    const opScopeKey = activeDraftScopeKey;
    const opEstopEpoch = estopEpochRef.current;
    const opCapSyncSeq = ++capabilitiesSyncSeqRef.current;
    let committedCapSeq: number | null = null;
    const capController = new AbortController();
    activeCapabilitiesAbortRef.current?.abort();
    activeCapabilitiesAbortRef.current = capController;
    const isCapCurrent = () => (
      isScopeCurrent(opScopeGen, opScopeKey)
      && opEstopEpoch === estopEpochRef.current
      && (committedCapSeq !== null
        ? capabilitiesSyncSeqRef.current === committedCapSeq
        : capabilitiesSyncSeqRef.current === opCapSyncSeq)
      && !capController.signal.aborted
    );
    setCapabilitiesBusy(true);
    setErrorText(null);
    void updateXiaosuanCapabilities(
      { origin: targetOrigin, viewerToken, allowLocalHttp, signal: capController.signal },
      { reset: true },
    )
      .then(res => {
        if (!isCapCurrent()) return;
        committedCapSeq = ++capabilitiesSyncSeqRef.current;
        applyCapabilitiesMutation(res.capabilities, res.message);
      })
      .catch(err => {
        if (isCapCurrent()) {
          setErrorText(err instanceof LingtuVoiceChatError ? err.message : '恢复失败');
        }
      })
      .finally(() => {
        if (activeCapabilitiesAbortRef.current === capController) {
          activeCapabilitiesAbortRef.current = null;
        }
        if (isCapCurrent()) setCapabilitiesBusy(false);
      });
  }, [activeDraftScopeKey, allowLocalHttp, applyCapabilitiesMutation, capabilitiesBusy, isScopeCurrent, renderScopeGen, resolvedOrigin, scopeReady, scopedServiceOrigin, viewerToken]);

  const setOpen = useCallback((next: boolean) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    if (!next) {
      stopListening(true);
      setStyleDrawerOpenState(false);
      setDrawerTabState('style');
      setOpenPopoverState('none');
      setBroadcastMode(false);
      setActiveTabState('chat');
    }
    setOpenState(next);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen, stopListening]);

  const toggleOpen = useCallback(() => {
    setOpen(!open);
  }, [open, setOpen]);

  const setOpenPopover = useCallback((next: VoicePanelPopover) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setOpenPopoverState(next);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);

  const togglePopover = useCallback((kind: Exclude<VoicePanelPopover, 'none'>) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setOpenPopoverState(prev => (prev === kind ? 'none' : kind));
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);

  const onToggleStyleDrawer = useCallback(() => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setStyleDrawerOpenState(prev => {
      const next = !prev;
      if (next) setOpenPopoverState('none');
      return next;
    });
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);

  const setDrawerTab = useCallback((tab: VoiceDrawerTab) => {
    if (!isScopeCurrent(renderScopeGen, activeDraftScopeKey)) return;
    setDrawerTabState(tab);
  }, [activeDraftScopeKey, isScopeCurrent, renderScopeGen]);

  const scopedServiceMode: VoiceChatServiceMode = scopeReady ? serviceMode : 'conversation';
  const scopedServiceState = effectiveRenderServiceState;
  const scopedIsXiaosuanMode = scopeReady ? isXiaosuanMode : false;
  const scopedListening = scopeReady ? listening : false;
  const scopedSending = scopeReady ? sending : false;
  const scopedActiveTurn = scopeReady ? activeTurn : null;
  const scopedPendingApprovals = scopeReady ? pendingApprovals : EMPTY_VOICE_APPROVALS;
  const scopedXiaosuanStatus = scopeReady ? xiaosuanStatus : DEFAULT_XIAOSUAN_STATUS;
  const scopedCapabilities = scopeReady ? capabilities : DEFAULT_LEGACY_CAPABILITIES;
  const scopedCapabilitiesSupported = scopeReady ? capabilitiesSupported : false;
  const scopedRoleOptions = scopeReady ? roleOptions : DEFAULT_XIAOSUAN_ROLES;
  const scopedVoiceOptions = scopeReady ? voiceOptions : DEFAULT_XIAOSUAN_VOICES;

  const phase: RobotVoicePhase = !resolvedOrigin
    ? 'disconnected'
    : !scopeReady
      ? 'connecting'
      : scopedListening
        ? 'listening'
        : scopedPendingApprovals.length > 0
          ? 'awaiting'
          : scopedSending || Boolean(scopedActiveTurn)
            ? 'thinking'
            : scopedIsXiaosuanMode && scopedServiceState === 'ready'
              ? scopedXiaosuanStatus.liveState === 'listening'
                ? 'listening'
                : scopedXiaosuanStatus.liveState === 'thinking'
                  ? 'thinking'
                  : scopedXiaosuanStatus.liveState === 'speaking'
                    ? 'speaking'
                    : 'ready'
              : scopedServiceState === 'connecting'
                ? 'connecting'
                : scopedServiceState === 'unavailable'
                  ? 'unavailable'
                  : 'ready';

  const resolvedStatusLabel = (() => {
    if (scopedIsXiaosuanMode && scopedServiceState === 'ready' && resolvedOrigin) {
      if (scopedListening) return '聆听中';
      if (scopedSending) return '思考中';
      return formatXiaosuanLiveStateLabel(scopedXiaosuanStatus.liveState);
    }
    const labels: Record<RobotVoicePhase, string> = {
      disconnected: '未连接',
      connecting: '连接中',
      ready: '就绪',
      listening: '聆听中',
      thinking: '思考中',
      speaking: '播报中',
      awaiting: '待确认',
      unavailable: '未就绪',
    };
    return labels[phase];
  })();

  const emotionLabel = scopedIsXiaosuanMode && scopedServiceState === 'ready'
    ? formatXiaosuanEmotionLabel(scopedXiaosuanStatus.emotion)
    : null;

  const canStop = scopedIsXiaosuanMode
    ? (scopedXiaosuanStatus.liveState === 'speaking' || scopedXiaosuanStatus.liveState === 'thinking' || scopedSending || Boolean(scopedXiaosuanStatus.activeMove?.active))
    : Boolean(scopedActiveTurn);

  const canSubmit = evaluateCanSubmit();

  const memoryHasSessionContext =
    Boolean(memorySummary.trim())
    || memoryWorkingTurnCount > 0
    || (!memorySessionCleared && messages.length > 0);

  const exposedPendingRemindersCount = !scopeReady || (scopedIsXiaosuanMode && !modInfoReminders)
    ? 0
    : scopedXiaosuanStatus.pendingReminders;
  const exposedActiveTimer = !scopeReady || (scopedIsXiaosuanMode && !modInfoReminders) ? null : activeTimer;
  const timerRemainingSec = exposedActiveTimer
    ? (timerDisplaySec !== null ? timerDisplaySec : exposedActiveTimer.remainingSec)
    : null;
  const timerDisplayLabel = exposedActiveTimer && timerRemainingSec !== null
    ? `${exposedActiveTimer.label} ${formatTimerCountdown(timerRemainingSec)}`
    : null;

  return {
    open,
    setOpen,
    toggleOpen,
    activeTab: scopeReady ? activeTab : 'chat',
    setActiveTab,
    serviceMode: scopedServiceMode,
    isXiaosuanMode: scopedIsXiaosuanMode,
    phase,
    statusLabel: resolvedStatusLabel,
    liveState: scopedXiaosuanStatus.liveState,
    emotion: scopedXiaosuanStatus.emotion,
    emotionLabel,
    quietMode: scopedXiaosuanStatus.quietMode,
    soundConfig: scopedXiaosuanStatus.soundConfig,
    soundConfigBusy: scopeReady ? soundConfigBusy : false,
    dogVolume: scopedXiaosuanStatus.volume,
    pendingRemindersCount: exposedPendingRemindersCount,
    hardwareBusy: scopeReady ? hardwareBusy : false,
    styleDrawerOpen: scopeReady ? styleDrawerOpen : false,
    setStyleDrawerOpen,
    onToggleStyleDrawer,
    drawerTab: scopeReady ? drawerTab : 'style',
    setDrawerTab,
    openPopover: scopeReady ? openPopover : 'none',
    setOpenPopover,
    togglePopover,
    activeMove: scopeReady ? xiaosuanStatus.activeMove : null,
    capabilities: scopedCapabilities,
    capabilitiesSupported: scopedCapabilitiesSupported,
    capabilitiesBusy: scopeReady ? capabilitiesBusy : false,
    dutyProfile: scopedCapabilities.profile,
    dutyProfileName: scopedCapabilities.profileName,
    setDutyProfile,
    setCapabilityEnabled,
    resetCapabilities,
    activeRoleId: scopedXiaosuanStatus.role,
    activeRoleName: scopedXiaosuanStatus.roleName,
    activeVoiceId: scopedXiaosuanStatus.voice,
    activeVoiceName: scopedXiaosuanStatus.voiceName,
    roleOptions: scopedRoleOptions,
    voiceOptions: scopedVoiceOptions,
    personaBusy: scopeReady ? personaBusy : false,
    noticeText: scopeReady ? noticeText : null,
    errorText: scopeReady ? errorText : null,
    messages: scopeReady ? messages : EMPTY_VOICE_MESSAGES,
    pendingApprovals: scopedPendingApprovals,
    draft,
    setDraft,
    listening: scopedListening,
    speechSupported: speechMode !== 'none',
    busy: scopeReady ? (sending || Boolean(activeTurn)) : false,
    canSubmit,
    canStop: scopeReady ? canStop : false,
    activeTurnId: scopeReady ? (activeTurn?.turnId ?? null) : null,
    approvalBusyId: scopeReady ? approvalBusyId : null,
    voiceReplyEnabled,
    onToggleVoiceReply: () => {
      if (voiceReplyEnabled) stopRobotVoiceReply();
      onToggleVoiceReply();
    },
    onToggleListening,
    onStartHoldVoice,
    onFinishHoldVoice,
    onSubmit: submitMessage,
    onCancelTurn,
    onBrakeMove,
    onEstopVoice,
    onRetryConnect,
    onWakeDog,
    onToggleQuietMode,
    onSetDogVolume,
    onRefreshSoundConfig,
    onUpdateSoundConfig,
    onPreviewEarcon,
    onSelectRole,
    onSelectVoice,
    onDecideApproval,
    onResetConversation,
    memoryPanelOpen: scopeReady && activeTab === 'memory',
    onToggleMemoryPanel,
    memoryFilter: scopeReady ? memoryFilter : 'all',
    setMemoryFilter,
    memoryQuery: scopeReady ? memoryQuery : '',
    setMemoryQuery,
    memoryDraft: scopeReady ? memoryDraft : '',
    setMemoryDraft,
    memoryRoomDraft: scopeReady ? memoryRoomDraft : 'user_long_term',
    setMemoryRoomDraft,
    memoryPinOnAdd: scopeReady ? memoryPinOnAdd : false,
    onToggleMemoryPinOnAdd,
    editingMemoryId,
    editingMemoryText,
    setEditingMemoryText,
    editingMemoryRoom,
    setEditingMemoryRoom,
    onStartEditMemory,
    onCancelEditMemory,
    onSaveEditMemory,
    memoryItems: scopeReady ? memoryItems : EMPTY_VOICE_MEMORY_ITEMS,
    memoryRoomCounts: scopeReady ? memoryRoomCounts : EMPTY_VOICE_MEMORY_ROOM_COUNTS,
    memorySummary: scopeReady ? memorySummary : '',
    memoryHasSessionContext: scopeReady ? memoryHasSessionContext : false,
    memoryLoading: scopeReady ? memoryLoading : false,
    memoryBusyId: scopeReady ? memoryBusyId : null,
    memoryActionBusy: scopeReady ? memoryActionBusy : false,
    memoryError: scopeReady ? memoryError : null,
    onRefreshMemories,
    onAddMemory,
    onEditMemory,
    onTogglePinMemory,
    onDeleteMemory,
    onClearMemorySession,
    reminders: scopeReady ? reminders : EMPTY_VOICE_REMINDERS,
    reminderContentDraft: scopeReady ? reminderContentDraft : '',
    setReminderContentDraft,
    reminderTimeDraft: scopeReady ? reminderTimeDraft : '10分钟后',
    setReminderTimeDraft,
    reminderRepeatDraft: scopeReady ? reminderRepeatDraft : '',
    setReminderRepeatDraft,
    remindersLoading: scopeReady ? remindersLoading : false,
    remindersBusyId: scopeReady ? remindersBusyId : null,
    remindersActionBusy: scopeReady ? remindersActionBusy : false,
    remindersError: scopeReady ? remindersError : null,
    onRefreshReminders,
    onAddReminder,
    onSnoozeReminder,
    onDeleteReminder,
    broadcastMode: scopeReady ? broadcastMode : false,
    onToggleBroadcastMode,
    onSendBroadcast: sendBroadcastText,
    actionRailBusy: scopeReady ? actionRailBusy : false,
    onRunBriefing,
    activeTimer: scopeReady ? exposedActiveTimer : null,
    timerRemainingSec: scopeReady ? timerRemainingSec : null,
    timerDisplayLabel: scopeReady ? timerDisplayLabel : null,
    timerBusy: scopeReady ? timerBusy : false,
    onStartTimer,
    onPauseTimer,
    onResumeTimer,
    onCancelTimer,
  };
}
