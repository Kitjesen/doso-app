import { Ionicons } from '@expo/vector-icons';
import { type RefObject, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text, TextInput } from '../components/AppText';
import { controlSettingsColors as c } from '../components/ControlReferenceUi';
import { INSTALLED_APP_VERSION_NAME } from '../features/app-update/appVersion';
import { checkAndPromptAppUpdate, formatAppUpdateCheckError } from '../features/app-update/promptAppUpdate';
import { WifiDiscoveryPanel } from './WifiDiscoveryPanel';
import {
  bootstrapRobotOtaService,
  buildRobotSafetyChecks,
  cancelRobotLocalOtaJob,
  clearCachedFirmwarePackage,
  computeNextCacheExpiryDelayMs,
  controlRobotServiceOverHotspot,
  DEFAULT_ROBOT_HW_REV,
  DEFAULT_ROBOT_MODEL,
  describeRobotServiceLabel,
  DIRECT_OTA_STAGE_STEPS,
  downloadFirmwareToPhone,
  evaluateFreshSafetyForGatedOta,
  fetchPublicStableFirmware,
  formatDirectOtaError,
  formatDirectOtaJobStatusMessage,
  formatDirectOtaPhaseLabel,
  formatDirectOtaTargetLabel,
  formatRobotServiceState,
  formatSafePrepStepLabel,
  formatTransferSpeed,
  getBundleCoveredCategoryKeys,
  getDirectOtaStageIndex,
  getPublicFirmwareRateLimitRemainingMs,
  getRequiredAppVersionForReleases,
  getRobotInstalledVersionForRelease,
  inspectRobotServicesOverHotspot,
  isAlreadyAdvancingInstallError,
  isCachedPackageCompatibleWithRobot,
  isCachedPackageExpired,
  isCanonicalOtaId,
  isKnownOtaPhase,
  isMalformedDirectOtaError,
  isPostInstallOtaPhase,
  isPublicFirmwareManifestFresh,
  isReleaseNewerThanRobot,
  isReleaseSupportedByApp,
  isRestartingOtaPhase,
  isSignedManifestCompatibleWithRobot,
  isUniversalHardwareRevision,
  isUploadInProgressOtaPhase,
  loadCachedFirmwarePackages,
  mergeMonotonicOtaJob,
  packagesRequireSafetyGate,
  parseRobotLocalOtaJobReceipt,
  partitionCatalogForFirmwareScreen,
  pushCachedFirmwareToRobot,
  readRobotLocalOtaStatus,
  releaseCategoryKey,
  resolveDownloadHardwareRevision,
  retryRobotLocalOtaInstall,
  ROBOT_OTA_SERVICE_UNIT,
  selectNonConflictingGroupIds,
  shouldDisplayRobotService,
  totalCachedPackageBytes,
  tryParseRobotLocalOtaStatusPayload,
  updateCachedPackageManifest,
  type CachedFirmwarePackage,
  type PublicFirmwareLatestPayload,
  type RobotLocalOtaJob,
  type RobotLocalOtaStatus,
  type RobotServiceAction,
  type RobotServiceStatus,
  type SafePrepStep,
  type TransferProgress,
} from '../services/directFirmwareOta';
import {
  canCancelOtaPhase,
  describeBundleItemLabel,
  describeReleaseTitle,
  formatFirmwareBytes,
  formatFirmwareDate,
  isTerminalOtaPhase,
  type CloudOtaRelease,
} from '../services/firmwareOtaCore';

export type FirmwareWizardStep = 'firmware' | 'device';

export function FirmwareHeaderSteps({
  step,
  stepOneDone = false,
  disabled = false,
  onSelectStep,
}: {
  step: FirmwareWizardStep;
  stepOneDone?: boolean;
  disabled?: boolean;
  onSelectStep: (next: FirmwareWizardStep) => void;
}) {
  return (
    <View style={st.headerStepRow} testID="firmware-step-bar">
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected: step === 'firmware' }}
        disabled={disabled}
        onPress={() => onSelectStep('firmware')}
        style={({ pressed }) => [
          st.headerStepPill,
          step === 'firmware' && st.headerStepPillActive,
          pressed && !disabled && st.pressed,
        ]}
        testID="firmware-step-select"
      >
        <View
          style={[
            st.stepBadge,
            step === 'firmware'
              ? st.stepBadgeActive
              : stepOneDone
                ? st.stepBadgeDone
                : st.stepBadgeIdle,
          ]}
        >
          {stepOneDone && step === 'device' ? (
            <Ionicons color={c.graphiteAccentInk} name="checkmark" size={10} />
          ) : (
            <Text
              style={[
                st.stepBadgeText,
                step === 'firmware' ? st.stepBadgeTextActive : st.stepBadgeTextIdle,
              ]}
            >
              1
            </Text>
          )}
        </View>
        <Text numberOfLines={1} style={[st.headerStepText, step === 'firmware' && st.headerStepTextActive]}>
          选固件
        </Text>
      </Pressable>

      <Ionicons color="rgba(255, 255, 255, 0.28)" name="chevron-forward" size={12} />

      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected: step === 'device' }}
        disabled={disabled}
        onPress={() => onSelectStep('device')}
        style={({ pressed }) => [
          st.headerStepPill,
          step === 'device' && st.headerStepPillActive,
          pressed && !disabled && st.pressed,
        ]}
        testID="firmware-step-device"
      >
        <View style={[st.stepBadge, step === 'device' ? st.stepBadgeActive : st.stepBadgeIdle]}>
          <Text
            style={[
              st.stepBadgeText,
              step === 'device' ? st.stepBadgeTextActive : st.stepBadgeTextIdle,
            ]}
          >
            2
          </Text>
        </View>
        <Text numberOfLines={1} style={[st.headerStepText, step === 'device' && st.headerStepTextActive]}>
          目标设备
        </Text>
      </Pressable>
    </View>
  );
}

type Props = {
  deviceName: string;
  robotHost?: string | null;
  connectionEpoch?: number | null;
  initialDeviceId?: string | null;
  embedded?: boolean;
  wizardStep?: FirmwareWizardStep;
  onWizardStepChange?: (step: FirmwareWizardStep) => void;
  onStepOneReadyChange?: (ready: boolean) => void;
  onEnterSafeState?: (
    onStep?: (step: SafePrepStep) => void,
    targetHost?: string | null,
    expectedDeviceId?: string | null,
    expectedConnectionEpoch?: number | null,
  ) => Promise<void>;
  onQuickConnectRobot?: (host: string, port?: number, meta?: { id?: string; idVerified?: boolean; name?: string; model?: string; channel?: 'wifi' | 'hotspot'; hotspotSsid?: string | null; firmwareVersion?: string | null }) => Promise<boolean | void> | void;
  onBusyChange?: (busy: boolean) => void;
  backPressRef?: RefObject<(() => void) | null>;
  onOpenConnection?: () => void;
  onBack: () => void;
};

function releasePushOrder(release: Pick<CloudOtaRelease, 'artifactType' | 'component'>): number {
  if (release.artifactType === 'release_bundle') return 0;
  if (release.artifactType === 'brainstem_release') return 1;
  if (release.artifactType === 'component_release') return 2;
  return 3;
}

type FirmwareGroup = {
  id: string;
  title: string;
  version: string;
  totalBytes: number;
  publishedAtMs?: number;
  bundleSummary?: string;
  releases: CloudOtaRelease[];
};

function formatBundleItemsSummary(release: CloudOtaRelease): string | undefined {
  if (release.artifactType !== 'release_bundle' || !release.bundleItems?.length) return undefined;
  const labels = release.bundleItems.map((item) => describeBundleItemLabel(item));
  return `含 ${labels.join(' · ')}`;
}

function latestPublishedAt(releases: readonly CloudOtaRelease[]): number | undefined {
  let best = 0;
  for (const r of releases) {
    if (typeof r.publishedAtMs === 'number' && Number.isFinite(r.publishedAtMs) && r.publishedAtMs > best) {
      best = r.publishedAtMs;
    }
  }
  return best > 0 ? best : undefined;
}

function formatChangelogText(raw: string): string {
  return raw
    .replace(/\r/g, '')
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(/^[0-9a-f]{7,40}\s+/i, '')
        .replace(/^(?:feat|fix|chore|refactor|perf|docs|style|test|build|ci)(?:\([^)]+\))?!?:\s*/i, '')
        .trim(),
    )
    .filter((line) => line.length > 0)
    .join('\n')
    .trim();
}

function buildFirmwareGroups(releases: CloudOtaRelease[]): FirmwareGroup[] {
  const bundles = releases.filter((r) => r.artifactType === 'release_bundle');
  const brainstem = releases.find((r) => r.artifactType === 'brainstem_release');
  const policies = releases.filter((r) => r.artifactType === 'policy_package');
  const others = releases.filter(
    (r) =>
      r.artifactType !== 'release_bundle'
      && r.artifactType !== 'brainstem_release'
      && r.artifactType !== 'policy_package',
  );
  const groups: FirmwareGroup[] = [];
  for (const bundle of bundles) {
    const computedBytes = bundle.artifactSizeBytes > 0
      ? bundle.artifactSizeBytes
      : (bundle.bundleItems ?? []).reduce((sum, it) => sum + Math.max(0, it.artifactSizeBytes ?? 0), 0);
    groups.push({
      id: bundle.releaseId,
      title: describeReleaseTitle(bundle),
      version: bundle.version,
      totalBytes: computedBytes,
      publishedAtMs: bundle.publishedAtMs,
      bundleSummary: formatBundleItemsSummary(bundle),
      releases: [bundle],
    });
  }
  if (brainstem) {
    groups.push({
      id: brainstem.releaseId,
      title: describeReleaseTitle(brainstem),
      version: brainstem.version,
      totalBytes: brainstem.artifactSizeBytes,
      publishedAtMs: brainstem.publishedAtMs,
      releases: [brainstem],
    });
  }
  for (const policy of policies) {
    groups.push({
      id: policy.releaseId,
      title: describeReleaseTitle(policy),
      version: policy.version,
      totalBytes: policy.artifactSizeBytes,
      publishedAtMs: policy.publishedAtMs,
      releases: [policy],
    });
  }
  for (const item of others) {
    groups.push({
      id: item.releaseId,
      title: describeReleaseTitle(item),
      version: item.version,
      totalBytes: item.artifactSizeBytes,
      publishedAtMs: item.publishedAtMs,
      releases: [item],
    });
  }
  return groups;
}

const EMPTY_STRING_ARRAY: string[] = [];

function getPackageManifestFingerprint(pkg: Pick<CachedFirmwarePackage, 'release' | 'manifest'>): string {
  return `${pkg.release.releaseId}::${pkg.manifest.signature || pkg.manifest.payload}`;
}

export const FirmwareUpdateScreen = memo(function FirmwareUpdateScreen({
  deviceName,
  robotHost,
  connectionEpoch = null,
  embedded = false,
  wizardStep: wizardStepProp,
  onWizardStepChange,
  onStepOneReadyChange,
  onBusyChange,
  backPressRef,
  onEnterSafeState,
  onQuickConnectRobot,
  onOpenConnection,
  onBack,
}: Props) {
  const { width, height } = useWindowDimensions();
  const compact = height < 460;
  const narrowCols = width < 520;

  const [internalWizardStep, setInternalWizardStep] = useState<FirmwareWizardStep>('firmware');
  const headerControlledSteps = embedded && wizardStepProp !== undefined && typeof onWizardStepChange === 'function';
  const wizardStep = headerControlledSteps ? wizardStepProp : internalWizardStep;
  const onWizardStepChangeRef = useRef(onWizardStepChange);
  onWizardStepChangeRef.current = onWizardStepChange;
  const setWizardStep = useCallback((next: FirmwareWizardStep) => {
    setInternalWizardStep(next);
    onWizardStepChangeRef.current?.(next);
  }, []);
  const normalizedConnectionEpoch = connectionEpoch ?? null;
  const [connectedOverrideHost, setConnectedOverrideHost] = useState<string | null>(null);
  const effectiveScopeHost = (connectedOverrideHost || robotHost || '').trim();
  const connectionScopeKey = `${effectiveScopeHost}|${normalizedConnectionEpoch ?? ''}`;
  const connectionScopeKeyRef = useRef(connectionScopeKey);
  connectionScopeKeyRef.current = connectionScopeKey;

  const [checkingCloud, setCheckingCloud] = useState(true);
  const [cloudLatestState, setCloudLatestState] = useState<{ scopeKey: string; value: PublicFirmwareLatestPayload | null }>(() => ({
    scopeKey: connectionScopeKey,
    value: null,
  }));
  const setCloudLatest = useCallback((next: PublicFirmwareLatestPayload | null) => {
    setCloudLatestState({ scopeKey: connectionScopeKeyRef.current, value: next });
  }, []);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [cloudErrorState, setCloudErrorState] = useState<{ scopeKey: string; value: string | null }>(() => ({
    scopeKey: connectionScopeKey,
    value: null,
  }));
  const setCloudError = useCallback((next: string | null | ((prev: string | null) => string | null)) => {
    setCloudErrorState((prev) => {
      const scopedPrev = prev.scopeKey === connectionScopeKeyRef.current ? prev.value : null;
      const value = typeof next === 'function' ? next(scopedPrev) : next;
      return { scopeKey: connectionScopeKeyRef.current, value };
    });
  }, []);
  const [cloudOffline, setCloudOffline] = useState(false);
  const [rateLimitCooldownSec, setRateLimitCooldownSec] = useState(() =>
    Math.ceil(getPublicFirmwareRateLimitRemainingMs() / 1000),
  );

  const [cachedPackages, setCachedPackages] = useState<Record<string, CachedFirmwarePackage>>({});
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<TransferProgress | null>(null);
  const [downloadBatchInfo, setDownloadBatchInfo] = useState<{ currentIndex: number; totalCount: number; currentTitle: string } | null>(null);

  const [checkingRobot, setCheckingRobot] = useState(Boolean(robotHost));
  const [robotStatusState, setRobotStatusState] = useState<{ scopeKey: string; value: RobotLocalOtaStatus | null }>(() => ({
    scopeKey: connectionScopeKey,
    value: null,
  }));
  const setRobotStatus = useCallback((next: RobotLocalOtaStatus | null) => {
    setRobotStatusState({ scopeKey: connectionScopeKeyRef.current, value: next });
  }, []);
  const [robotErrorState, setRobotErrorState] = useState<{ scopeKey: string; value: string | null }>(() => ({
    scopeKey: connectionScopeKey,
    value: null,
  }));
  const setRobotError = useCallback((next: string | null | ((prev: string | null) => string | null)) => {
    setRobotErrorState((prev) => {
      const scopedPrev = prev.scopeKey === connectionScopeKeyRef.current ? prev.value : null;
      const value = typeof next === 'function' ? next(scopedPrev) : next;
      return { scopeKey: connectionScopeKeyRef.current, value };
    });
  }, []);

  const [pushing, setPushing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<TransferProgress | null>(null);
  const [pushBatchInfo, setPushBatchInfo] = useState<{ currentIndex: number; totalCount: number; currentTitle: string } | null>(null);
  const [activeJobState, setActiveJobState] = useState<{ scopeKey: string; value: RobotLocalOtaJob | null }>(() => ({
    scopeKey: connectionScopeKey,
    value: null,
  }));
  const setActiveJob = useCallback((next: RobotLocalOtaJob | null | ((prev: RobotLocalOtaJob | null) => RobotLocalOtaJob | null)) => {
    setActiveJobState((prev) => {
      const prevNonTerminal = Boolean(prev.value && !isTerminalOtaPhase(prev.value.phase));
      const scopedPrev = prev.value && (prevNonTerminal || prev.scopeKey === connectionScopeKeyRef.current) ? prev.value : null;
      const value = typeof next === 'function' ? next(scopedPrev) : next;
      return { scopeKey: connectionScopeKeyRef.current, value };
    });
  }, []);
  const activeJobRaw = activeJobState.value;
  const activeJobIsNonTerminal = Boolean(activeJobRaw && !isTerminalOtaPhase(activeJobRaw.phase));
  const activeJob = activeJobRaw && (activeJobIsNonTerminal || activeJobState.scopeKey === connectionScopeKey)
    ? activeJobRaw
    : null;
  const activeJobRef = useRef(activeJob);
  activeJobRef.current = activeJob;
  const [jobUnreachable, setJobUnreachable] = useState(false);
  const [jobTargetMismatch, setJobTargetMismatch] = useState(false);
  const jobTargetMismatchRef = useRef(jobTargetMismatch);
  jobTargetMismatchRef.current = jobTargetMismatch;
  const targetMismatchEpochRef = useRef(0);
  const setJobTargetMismatchSynced = useCallback((next: boolean) => {
    if (next) {
      targetMismatchEpochRef.current += 1;
    }
    jobTargetMismatchRef.current = next;
    setJobTargetMismatch(next);
  }, []);
  const connectionEpochRef = useRef<number | null>(normalizedConnectionEpoch);
  const prevConnectionEpochRef = useRef<number | null>(normalizedConnectionEpoch);
  const activeJobConnectionEpochRef = useRef<number | null>(normalizedConnectionEpoch);
  if (prevConnectionEpochRef.current !== normalizedConnectionEpoch) {
    prevConnectionEpochRef.current = normalizedConnectionEpoch;
    connectionEpochRef.current = normalizedConnectionEpoch;
    // Always advance the mismatch epoch on any connectionEpoch transition so in-flight pushes,
    // safe-preps, or retained action closures immediately detect target-connection changes.
    targetMismatchEpochRef.current += 1;
    if (activeJobRef.current && !isTerminalOtaPhase(activeJobRef.current.phase)) {
      jobTargetMismatchRef.current = true;
    }
  } else {
    connectionEpochRef.current = normalizedConnectionEpoch;
  }
  const [serverExpiredManifestKeys, setServerExpiredManifestKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [completedBatchLabelsState, setCompletedBatchLabelsState] = useState<{ scopeKey: string; value: string[] }>(() => ({
    scopeKey: connectionScopeKey,
    value: [],
  }));
  const setCompletedBatchLabels = useCallback((next: string[]) => {
    setCompletedBatchLabelsState({ scopeKey: connectionScopeKeyRef.current, value: next });
  }, []);
  const cloudLatest = cloudLatestState.scopeKey === connectionScopeKey ? cloudLatestState.value : null;
  const cloudError = cloudErrorState.scopeKey === connectionScopeKey ? cloudErrorState.value : null;
  const robotStatus = robotStatusState.scopeKey === connectionScopeKey ? robotStatusState.value : null;
  const robotError = robotErrorState.scopeKey === connectionScopeKey
    ? robotErrorState.value
    : (activeJobIsNonTerminal && (jobTargetMismatch || jobTargetMismatchRef.current) ? '目标设备已变更' : null);
  const completedBatchLabels = (activeJobIsNonTerminal || completedBatchLabelsState.scopeKey === connectionScopeKey)
    ? completedBatchLabelsState.value
    : EMPTY_STRING_ARRAY;
  const [jobActionBusy, setJobActionBusy] = useState(false);
  const [safeStateBusy, setSafeStateBusy] = useState(false);
  const [safePrepStep, setSafePrepStep] = useState<SafePrepStep | null>(null);
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const hasUserEditedSelectionRef = useRef(false);
  const pendingBatchRef = useRef<{
    host: string;
    deviceId: string | null;
    jobId: string;
    currentPkg: CachedFirmwarePackage;
    remaining: CachedFirmwarePackage[];
    completedLabels: string[];
  } | null>(null);
  const runPushBatchRef = useRef<((
    pkgs: CachedFirmwarePackage[],
    overrideHost?: string | null,
    priorCompletedLabels?: string[],
    expectedDeviceId?: string | null,
  ) => Promise<void>) | null>(null);

  // One-time inline verification drawer, inline connect drawer & compact service panel.
  const [firstInitPromptState, setFirstInitPromptState] = useState<{ scopeKey: string; open: boolean }>(() => ({
    scopeKey: connectionScopeKey,
    open: false,
  }));
  const setFirstInitPromptOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setFirstInitPromptState((prev) => {
      const scopedPrev = prev.scopeKey === connectionScopeKeyRef.current ? prev.open : false;
      const open = typeof next === 'function' ? next(scopedPrev) : next;
      return { scopeKey: connectionScopeKeyRef.current, open };
    });
  }, []);
  const firstInitPromptOpen = firstInitPromptState.open && firstInitPromptState.scopeKey === connectionScopeKey;
  const [servicesPanelState, setServicesPanelState] = useState<{ scopeKey: string; open: boolean }>(() => ({
    scopeKey: connectionScopeKey,
    open: false,
  }));
  const setServicesPanelOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setServicesPanelState((prev) => {
      const scopedPrev = prev.scopeKey === connectionScopeKeyRef.current ? prev.open : false;
      const open = typeof next === 'function' ? next(scopedPrev) : next;
      return { scopeKey: connectionScopeKeyRef.current, open };
    });
  }, []);
  const servicesPanelOpen = servicesPanelState.open && servicesPanelState.scopeKey === connectionScopeKey;
  const [connectDrawerOpen, setConnectDrawerOpen] = useState(!robotHost);
  const [connectingInline, setConnectingInline] = useState(false);
  const [servicesBusyUnit, setServicesBusyUnit] = useState<string | null>(null);
  const [robotServicesState, setRobotServicesState] = useState<{ scopeKey: string; value: RobotServiceStatus[] | null }>(() => ({
    scopeKey: connectionScopeKey,
    value: null,
  }));
  const setRobotServices = useCallback((next: RobotServiceStatus[] | null) => {
    setRobotServicesState({ scopeKey: connectionScopeKeyRef.current, value: next });
  }, []);
  const robotServices = robotServicesState.scopeKey === connectionScopeKey ? robotServicesState.value : null;
  const [robotServicesHost, setRobotServicesHost] = useState<string | null>(null);
  const [serviceInitializingState, setServiceInitializingState] = useState<{ scopeKey: string; value: boolean }>(() => ({
    scopeKey: connectionScopeKey,
    value: false,
  }));
  const setServiceInitializing = useCallback((next: boolean) => {
    setServiceInitializingState({ scopeKey: connectionScopeKeyRef.current, value: next });
  }, []);
  const serviceInitializing = serviceInitializingState.scopeKey === connectionScopeKey ? serviceInitializingState.value : false;
  const [serviceInitProgressState, setServiceInitProgressState] = useState<{ scopeKey: string; value: TransferProgress | null }>(() => ({
    scopeKey: connectionScopeKey,
    value: null,
  }));
  const setServiceInitProgress = useCallback((next: TransferProgress | null) => {
    setServiceInitProgressState({ scopeKey: connectionScopeKeyRef.current, value: next });
  }, []);
  const serviceInitProgress = serviceInitProgressState.scopeKey === connectionScopeKey ? serviceInitProgressState.value : null;
  const [deviceHost, setDeviceHost] = useState(robotHost ?? '');
  const [deviceAccountState, setDeviceAccountState] = useState<{ scopeKey: string; value: string }>(() => ({
    scopeKey: connectionScopeKey,
    value: '',
  }));
  const setDeviceAccount = useCallback((next: string) => {
    setDeviceAccountState({ scopeKey: connectionScopeKeyRef.current, value: next });
  }, []);
  const deviceAccount = deviceAccountState.scopeKey === connectionScopeKey ? deviceAccountState.value : '';
  const [devicePasscodeState, setDevicePasscodeState] = useState<{ scopeKey: string; value: string }>(() => ({
    scopeKey: connectionScopeKey,
    value: '',
  }));
  const setDevicePasscode = useCallback((next: string) => {
    setDevicePasscodeState({ scopeKey: connectionScopeKeyRef.current, value: next });
  }, []);
  const devicePasscode = devicePasscodeState.scopeKey === connectionScopeKey ? devicePasscodeState.value : '';

  const knownReleases = useMemo(() => {
    const map = new Map<string, CloudOtaRelease>();
    if (cloudLatest?.release) {
      map.set(cloudLatest.release.releaseId, cloudLatest.release);
    }
    for (const rel of cloudLatest?.availableReleases ?? []) {
      map.set(rel.releaseId, rel);
    }
    for (const pkg of Object.values(cachedPackages)) {
      map.set(pkg.release.releaseId, pkg.release);
    }
    return Array.from(map.values());
  }, [cachedPackages, cloudLatest]);
  const knownReleasesRef = useRef(knownReleases);
  knownReleasesRef.current = knownReleases;

  useEffect(() => {
    if (robotHost) {
      targetIntentGenRef.current += 1;
      setDeviceHost(robotHost);
      setConnectedOverrideHost(null);
      setConnectDrawerOpen(false);
    }
  }, [robotHost]);

  useEffect(() => {
    const trimmed = deviceHost.trim();
    if (robotServicesHost && trimmed !== robotServicesHost) {
      setRobotServices(null);
      setRobotServicesHost(null);
    }
  }, [deviceHost, robotServicesHost]);

  useEffect(() => {
    if (wizardStep === 'device' && !connectedOverrideHost && !robotHost && !robotStatus && !servicesPanelOpen && !firstInitPromptOpen) {
      setConnectDrawerOpen(true);
    }
  }, [wizardStep, connectedOverrideHost, robotHost, robotStatus, servicesPanelOpen, firstInitPromptOpen]);

  const activeRobotHost = connectedOverrideHost || robotHost || deviceHost.trim() || null;
  const activeRobotHostRef = useRef(activeRobotHost);
  activeRobotHostRef.current = activeRobotHost;
  const robotRefreshSeqRef = useRef(0);
  const inlineConnectHostRef = useRef<string | null>(null);
  const inlineConnectEpochRef = useRef<number | null>(null);
  const inFlightRobotRefreshRef = useRef<{
    host: string;
    connectionEpoch: number | null;
    scopeKey: string;
    seq: number;
    syncCloud: boolean;
    promise: Promise<RobotLocalOtaStatus | null>;
  } | null>(null);
  const missingJobPollsRef = useRef<{ jobId: string; count: number }>({ jobId: '', count: 0 });
  const refreshAllSeqRef = useRef(0);
  const cloudRefreshSeqRef = useRef(0);
  const cloudTargetRef = useRef<{ model: string; hw: string } | null>(null);
  const lastRequestedCloudTargetRef = useRef<{ model: string; hw: string } | null>(null);
  const inFlightCloudRefreshRef = useRef<{ key: string; promise: Promise<void> } | null>(null);
  const otaCapabilityRevokeEpochRef = useRef(0);
  const otaSafetyUnsafeEpochRef = useRef(0);
  const otaStatusReadSeqRef = useRef(0);
  const latestCommittedStatusSeqRef = useRef(0);
  const lastSafeVerifyCapabilityEpochRef = useRef(0);
  const lastSafeVerifySafetyEpochRef = useRef(0);
  const firstInitScopeGenRef = useRef(0);
  const firstInitActiveGenRef = useRef<number | null>(null);
  const serviceActionGenRef = useRef(0);
  const prevConnectionScopeKeyRef = useRef(connectionScopeKey);
  if (prevConnectionScopeKeyRef.current !== connectionScopeKey) {
    prevConnectionScopeKeyRef.current = connectionScopeKey;
    cloudRefreshSeqRef.current += 1;
    inFlightCloudRefreshRef.current = null;
    cloudTargetRef.current = null;
    lastRequestedCloudTargetRef.current = null;
    otaCapabilityRevokeEpochRef.current += 1;
    otaSafetyUnsafeEpochRef.current += 1;
    otaStatusReadSeqRef.current += 1;
    latestCommittedStatusSeqRef.current = otaStatusReadSeqRef.current;
    firstInitScopeGenRef.current += 1;
    firstInitActiveGenRef.current = null;
    serviceActionGenRef.current += 1;
  }
  const otaTransferActive = pushing || serviceInitializing || safeStateBusy || Boolean(activeJob && !isTerminalOtaPhase(activeJob.phase));
  const otaTransferActiveRef = useRef(otaTransferActive);
  otaTransferActiveRef.current = otaTransferActive;
  const targetIntentGenRef = useRef(0);
  const canControlActiveTarget = Boolean(
    onEnterSafeState
    && robotHost
    && activeRobotHost
    && activeRobotHost.trim() === robotHost.trim(),
  );

  const [cacheExpiryTick, setCacheExpiryTick] = useState(0);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollRunSeqRef = useRef(0);
  const jobEpochRef = useRef(0);
  const renderJobEpoch = jobEpochRef.current;
  const renderMismatchEpoch = targetMismatchEpochRef.current;
  type BoundOtaJobTarget = Readonly<{
    jobId: string;
    jobEpoch: number;
    host: string;
    deviceId: string | null;
    connectionEpoch: number | null;
    mismatchEpoch: number;
  }>;
  type BoundStandaloneSafeTarget = Readonly<{
    standalone: true;
    jobEpoch: number;
    host: string;
    connectionEpoch: number | null;
    mismatchEpoch: number;
  }>;
  type BoundInitialUpgradeTarget = Readonly<{
    host: string;
    deviceId: string | null;
    jobEpoch: number;
    connectionEpoch: number | null;
    mismatchEpoch: number;
    expectNoActiveJob: true;
  }>;
  const transferSeqRef = useRef(0);
  const activeTransferRef = useRef<{
    seq: number;
    host: string;
    deviceId: string;
    connectionEpoch: number | null;
    mismatchEpoch: number;
    scheduledJobId: string | null;
    installTriggered: boolean;
    invalidated: boolean;
    invalidationReason: string | null;
  } | null>(null);
  const renderedActiveJobTarget: BoundOtaJobTarget | null = activeJob && isCanonicalOtaId(activeJob.jobId) && activeRobotHost
    ? {
      jobId: activeJob.jobId,
      jobEpoch: renderJobEpoch,
      host: activeRobotHost,
      deviceId: activeJob.deviceId?.trim() || null,
      connectionEpoch: normalizedConnectionEpoch,
      mismatchEpoch: renderMismatchEpoch,
    }
    : null;
  const renderedStandaloneSafeTarget: BoundStandaloneSafeTarget | null = activeRobotHost
    ? {
      standalone: true,
      jobEpoch: renderJobEpoch,
      host: activeRobotHost,
      connectionEpoch: normalizedConnectionEpoch,
      mismatchEpoch: renderMismatchEpoch,
    }
    : null;
  const pushActionLockRef = useRef(false);
  const safePrepLockRef = useRef(false);
  const jobActionLockRef = useRef(false);
  const activeSafePrepDeviceIdRef = useRef<string | null>(null);
  const activeSafePrepConnectionEpochRef = useRef<number | null>(null);
  const activeSafePrepMismatchEpochRef = useRef<number | null>(null);
  const readSafeDeviceId = (value: unknown): string | null => (
    typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
  );
  const robotStatusDeviceIdRef = useRef<string | null>(null);
  robotStatusDeviceIdRef.current = readSafeDeviceId(robotStatus?.profile?.deviceId);
  const mountedRef = useRef(true);

  const doesJobMatchDevice = useCallback((
    job: RobotLocalOtaJob | null | undefined,
    expectedDeviceId?: string | null,
    profileDeviceId?: string | null,
  ): boolean => {
    if (job === null || job === undefined) return true;
    if (typeof job !== 'object' || Array.isArray(job)) return false;
    const expected = readSafeDeviceId(expectedDeviceId);
    const profileId = readSafeDeviceId(profileDeviceId);
    const jobDev = isCanonicalOtaId(job.deviceId) ? job.deviceId : null;
    if (!jobDev) return false;
    if (expected && profileId && profileId !== expected) return false;
    if (expected && jobDev !== expected) return false;
    if (profileId && jobDev !== profileId) return false;
    return true;
  }, []);

  const commitActiveJob = useCallback((nextJob: RobotLocalOtaJob | null, expectedJobId?: string | null) => {
    const prevSync = activeJobRef.current;
    const mergedSync = mergeMonotonicOtaJob(prevSync, nextJob, expectedJobId ? { expectedJobId } : undefined);
    if (mergedSync?.jobId !== prevSync?.jobId) {
      jobEpochRef.current += 1;
    }
    const transfer = activeTransferRef.current;
    if (transfer && !transfer.invalidated && mergedSync) {
      const differentScheduled = transfer.scheduledJobId
        ? mergedSync.jobId !== transfer.scheduledJobId
        : !isTerminalOtaPhase(mergedSync.phase);
      const sameJobLeftUploadPhase = Boolean(
        transfer.scheduledJobId
        && mergedSync.jobId === transfer.scheduledJobId
        && !transfer.installTriggered
        && !isUploadInProgressOtaPhase(mergedSync.phase),
      );
      const wrongDev = !doesJobMatchDevice(mergedSync, transfer.deviceId, transfer.deviceId);
      if (differentScheduled || sameJobLeftUploadPhase || wrongDev) {
        transfer.invalidated = true;
        targetMismatchEpochRef.current += 1;
      }
    }
    activeJobRef.current = mergedSync;
    setActiveJob((prev) => mergeMonotonicOtaJob(prev, nextJob, expectedJobId ? { expectedJobId } : undefined));
  }, [doesJobMatchDevice]);

  const clearActiveJob = useCallback(() => {
    if (activeJobRef.current !== null) {
      jobEpochRef.current += 1;
    }
    activeJobRef.current = null;
    setActiveJob(null);
  }, []);

  const markServerExpiredManifest = useCallback((pkg: Pick<CachedFirmwarePackage, 'release' | 'manifest'>) => {
    const key = getPackageManifestFingerprint(pkg);
    setServerExpiredManifestKeys((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    setCacheExpiryTick((n) => n + 1);
  }, []);

  const clearServerExpiredRelease = useCallback((releaseId: string) => {
    const prefix = `${releaseId}::`;
    setServerExpiredManifestKeys((prev) => {
      let found = false;
      for (const k of prev) {
        if (k.startsWith(prefix)) {
          found = true;
          break;
        }
      }
      if (!found) return prev;
      const next = new Set<string>();
      for (const k of prev) {
        if (!k.startsWith(prefix)) next.add(k);
      }
      return next;
    });
  }, []);

  const observeRobotOtaStatusCapability = useCallback((
    status: RobotLocalOtaStatus,
    readSeq?: number,
  ): boolean => {
    if (readSeq !== undefined && readSeq < latestCommittedStatusSeqRef.current) {
      return false;
    }
    if (readSeq !== undefined) {
      latestCommittedStatusSeqRef.current = readSeq;
    }
    if (status.lanDirectOta !== true) {
      otaCapabilityRevokeEpochRef.current += 1;
    }
    if (!evaluateFreshSafetyForGatedOta(status).ok) {
      otaSafetyUnsafeEpochRef.current += 1;
    }
    return true;
  }, []);

  const stopPolling = useCallback(() => {
    pollRunSeqRef.current += 1;
    if (pollRef.current) {
      clearTimeout(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const reconcileStatusAgainstActiveTransfer = useCallback((
    observedHost: string,
    status: RobotLocalOtaStatus,
    observedConnectionEpoch?: number | null,
  ): boolean => {
    const transfer = activeTransferRef.current;
    if (!transfer || transfer.invalidated || transfer.host !== observedHost) return true;
    if (observedConnectionEpoch !== undefined && transfer.connectionEpoch !== observedConnectionEpoch) {
      return true;
    }
    const parsed = tryParseRobotLocalOtaStatusPayload(status);
    if (!parsed.ok) {
      const reason = formatDirectOtaError(parsed.error);
      transfer.invalidated = true;
      transfer.invalidationReason = reason;
      stopPolling();
      pendingBatchRef.current = null;
      setJobTargetMismatchSynced(true);
      setRobotError(reason);
      return false;
    }
    const cleanStatus = parsed.value;
    const liveDev = readSafeDeviceId(cleanStatus.profile.deviceId);
    if (!liveDev || liveDev !== transfer.deviceId) {
      transfer.invalidated = true;
      transfer.invalidationReason = '目标设备已变更';
      stopPolling();
      pendingBatchRef.current = null;
      setJobTargetMismatchSynced(true);
      setRobotError('目标设备已变更');
      return false;
    }
    if (cleanStatus.lanDirectOta !== true) {
      transfer.invalidated = true;
      transfer.invalidationReason = '设备未开启直连升级';
      otaCapabilityRevokeEpochRef.current += 1;
      stopPolling();
      pendingBatchRef.current = null;
      setRobotStatus(cleanStatus);
      if (cleanStatus.job && doesJobMatchDevice(cleanStatus.job, transfer.deviceId, liveDev)) {
        commitActiveJob(cleanStatus.job);
      }
      setRobotError('设备未开启直连升级');
      return false;
    }
    if (cleanStatus.job) {
      const typedJob = cleanStatus.job;
      if (!doesJobMatchDevice(typedJob, transfer.deviceId, liveDev)) {
        transfer.invalidated = true;
        transfer.invalidationReason = '目标设备已变更';
        stopPolling();
        pendingBatchRef.current = null;
        setJobTargetMismatchSynced(true);
        setRobotError('目标设备已变更');
        return false;
      }
      const differentJob = transfer.scheduledJobId
        ? typedJob.jobId !== transfer.scheduledJobId
        : !isTerminalOtaPhase(typedJob.phase);
      const sameJobLeftUploadPhase = Boolean(
        transfer.scheduledJobId
        && typedJob.jobId === transfer.scheduledJobId
        && !transfer.installTriggered
        && !isUploadInProgressOtaPhase(typedJob.phase),
      );
      if (differentJob || sameJobLeftUploadPhase) {
        transfer.invalidated = true;
        transfer.invalidationReason = '升级任务已变更';
        targetMismatchEpochRef.current += 1;
        commitActiveJob(typedJob);
        setRobotError('升级任务已变更');
        return false;
      }
    }
    return true;
  }, [commitActiveJob, doesJobMatchDevice, setJobTargetMismatchSynced, stopPolling]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [stopPolling]);

  const prevEffectConnectionScopeRef = useRef<string>(connectionScopeKey);
  useEffect(() => {
    const scopeChanged = prevEffectConnectionScopeRef.current !== connectionScopeKey;
    prevEffectConnectionScopeRef.current = connectionScopeKey;
    if (!scopeChanged) return;
    // Invalidate any in-flight cloud catalog from the previous robot/connection so a stale
    // catalog can never publish onto the new target before its model/hardware is confirmed.
    cloudRefreshSeqRef.current += 1;
    inFlightCloudRefreshRef.current = null;
    cloudTargetRef.current = null;
    lastRequestedCloudTargetRef.current = null;
    hasUserEditedSelectionRef.current = false;
    setCloudLatest(null);
    setSelectedGroupIds([]);
    setCloudError(null);
    setCheckingCloud(false);
    setFirstInitPromptOpen(false);
    setDeviceAccount('');
    setDevicePasscode('');
    setServicesPanelOpen(false);
    setRobotServices(null);
    setRobotServicesHost(null);
    setServicesBusyUnit(null);
    setServiceInitializing(false);
    setServiceInitProgress(null);
    if (
      activeJobRef.current
      && !isTerminalOtaPhase(activeJobRef.current.phase)
      && normalizedConnectionEpoch !== null
      && activeJobConnectionEpochRef.current !== null
      && activeJobConnectionEpochRef.current !== normalizedConnectionEpoch
    ) {
      stopPolling();
      pendingBatchRef.current = null;
      setJobTargetMismatchSynced(true);
      setRobotError('目标设备已变更');
    } else if (!activeJobRef.current || isTerminalOtaPhase(activeJobRef.current.phase)) {
      missingJobPollsRef.current = { jobId: '', count: 0 };
      clearActiveJob();
      setJobUnreachable(false);
      setJobTargetMismatchSynced(false);
      setCompletedBatchLabels([]);
      setRobotStatus(null);
      setRobotError(null);
    }
  }, [clearActiveJob, connectionScopeKey, normalizedConnectionEpoch, setCloudError, setCloudLatest, setCompletedBatchLabels, setDeviceAccount, setDevicePasscode, setFirstInitPromptOpen, setJobTargetMismatchSynced, setRobotError, setRobotServices, setRobotStatus, setServiceInitProgress, setServiceInitializing, setServicesPanelOpen, stopPolling]);

  const advanceScopeForTargetHost = useCallback((
    targetHost: string,
    options?: { preserveServicesPanel?: boolean },
  ): string => {
    const nextScopeKey = `${targetHost.trim()}|${connectionEpochRef.current ?? ''}`;
    if (nextScopeKey !== connectionScopeKeyRef.current) {
      connectionScopeKeyRef.current = nextScopeKey;
      prevConnectionScopeKeyRef.current = nextScopeKey;
      prevEffectConnectionScopeRef.current = nextScopeKey;
      cloudRefreshSeqRef.current += 1;
      inFlightCloudRefreshRef.current = null;
      cloudTargetRef.current = null;
      lastRequestedCloudTargetRef.current = null;
      hasUserEditedSelectionRef.current = false;
      otaCapabilityRevokeEpochRef.current += 1;
      otaSafetyUnsafeEpochRef.current += 1;
      otaStatusReadSeqRef.current += 1;
      latestCommittedStatusSeqRef.current = otaStatusReadSeqRef.current;
      firstInitScopeGenRef.current += 1;
      firstInitActiveGenRef.current = null;
      setCloudLatest(null);
      setSelectedGroupIds([]);
      setCloudError(null);
      setCheckingCloud(false);
      setFirstInitPromptOpen(false);
      setServiceInitializing(false);
      setServiceInitProgress(null);
      setCompletedBatchLabels([]);
      if (options?.preserveServicesPanel) {
        // Keep the active services drawer and credentials anchored to the newly selected host.
        setServicesPanelState((prev) => ({ scopeKey: nextScopeKey, open: prev.open }));
        setDeviceAccountState((prev) => ({ scopeKey: nextScopeKey, value: prev.value }));
        setDevicePasscodeState((prev) => ({ scopeKey: nextScopeKey, value: prev.value }));
      } else {
        serviceActionGenRef.current += 1;
        setDeviceAccount('');
        setDevicePasscode('');
        setServicesPanelOpen(false);
        setRobotServices(null);
        setRobotServicesHost(null);
        setServicesBusyUnit(null);
      }
    }
    return nextScopeKey;
  }, [setCloudError, setCloudLatest, setCompletedBatchLabels, setDeviceAccount, setDevicePasscode, setFirstInitPromptOpen, setRobotServices, setServiceInitProgress, setServiceInitializing, setServicesPanelOpen]);

  useEffect(() => {
    if (rateLimitCooldownSec <= 0) return undefined;
    const timer = setInterval(() => {
      const remaining = Math.ceil(getPublicFirmwareRateLimitRemainingMs() / 1000);
      setRateLimitCooldownSec(remaining);
      if (remaining <= 0) {
        setCloudError((prev) => (prev === '请求频繁，请稍后重试' ? null : prev));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [rateLimitCooldownSec > 0]);

  const refreshCloud = useCallback(async (
    profile?: RobotLocalOtaStatus['profile'] | null,
    releaseId?: string | null,
    options?: { force?: boolean },
  ) => {
    const startHost = activeRobotHostRef.current;
    const startConnectionEpoch = connectionEpochRef.current;
    const targetModel = (profile?.model?.trim() || DEFAULT_ROBOT_MODEL).toLowerCase();
    const targetHw = (profile?.hardwareRevision?.trim() || DEFAULT_ROBOT_HW_REV).toLowerCase();
    const requestKey = `${startHost ?? ''}|${startConnectionEpoch ?? ''}|${targetModel}|${targetHw}|${releaseId ?? ''}`;
    const prevTarget = cloudTargetRef.current ?? lastRequestedCloudTargetRef.current;
    const targetChanged = Boolean(
      prevTarget && (prevTarget.model !== targetModel || prevTarget.hw !== targetHw),
    );
    lastRequestedCloudTargetRef.current = { model: targetModel, hw: targetHw };
    if (targetChanged) {
      cloudRefreshSeqRef.current += 1;
      cloudTargetRef.current = null;
      hasUserEditedSelectionRef.current = false;
      setCloudLatest(null);
      setSelectedGroupIds([]);
    }
    const existing = inFlightCloudRefreshRef.current;
    if (existing && existing.key === requestKey) {
      return existing.promise;
    }
    const cooldownMs = getPublicFirmwareRateLimitRemainingMs();
    if (cooldownMs > 0) {
      setRateLimitCooldownSec(Math.ceil(cooldownMs / 1000));
      setCheckingCloud(false);
      if (!cloudTargetRef.current || targetChanged) {
        setCloudError('请求频繁，请稍后重试');
      }
      return;
    }
    const seq = ++cloudRefreshSeqRef.current;
    setCheckingCloud(true);
    setCloudOffline(false);
    const isCloudCurrent = () => (
      mountedRef.current
      && cloudRefreshSeqRef.current === seq
      && activeRobotHostRef.current === startHost
      && connectionEpochRef.current === startConnectionEpoch
    );
    let promise!: Promise<void>;
    promise = (async () => {
      try {
        const latest = await fetchPublicStableFirmware({
          model: profile?.model,
          hardwareRevision: profile?.hardwareRevision,
          releaseId: releaseId ?? undefined,
          force: options?.force,
        });
        if (!isCloudCurrent()) return;
        const nextCooldown = Math.ceil(getPublicFirmwareRateLimitRemainingMs() / 1000);
        setRateLimitCooldownSec(nextCooldown);
        cloudTargetRef.current = { model: targetModel, hw: targetHw };
        setCloudError(null);
        setCloudLatest(latest);
        if (latest && !hasUserEditedSelectionRef.current) {
          setSelectedGroupIds((prev) => (prev.length > 0 ? prev : [latest.release.releaseId]));
        }
      } catch (err) {
        if (!isCloudCurrent()) return;
        const nextCooldown = Math.ceil(getPublicFirmwareRateLimitRemainingMs() / 1000);
        if (nextCooldown > 0) {
          setRateLimitCooldownSec(nextCooldown);
        }
        const msg = formatDirectOtaError(err);
        if (msg === '当前无外网连接' || msg === '连接超时') {
          setCloudError(null);
          setCloudOffline(true);
        } else {
          if (targetChanged) {
            cloudTargetRef.current = null;
            setCloudLatest(null);
          }
          setCloudError(msg);
        }
      } finally {
        if (inFlightCloudRefreshRef.current?.promise === promise) {
          inFlightCloudRefreshRef.current = null;
        }
        if (isCloudCurrent()) setCheckingCloud(false);
      }
    })();
    inFlightCloudRefreshRef.current = { key: requestKey, promise };
    return promise;
  }, []);

  const reconcileTerminalJobBatch = useCallback((
    job: RobotLocalOtaJob,
    profile: RobotLocalOtaStatus['profile'] | null | undefined,
    verifiedHost: string,
  ) => {
    const pending = pendingBatchRef.current;
    if (!pending || pending.jobId !== job.jobId) return;
    pendingBatchRef.current = null;
    if (job.phase !== 'succeeded' || pending.remaining.length === 0) return;
    const pendingId = pending.deviceId?.trim() || null;
    const liveId = profile?.deviceId?.trim() || null;
    const jobDeviceId = job.deviceId?.trim() || null;
    const hostChanged = verifiedHost !== pending.host;
    // Require matching deviceId across pending batch, live profile, AND job receipt before continuing;
    // across host changes (e.g. hotspot -> Wi-Fi), require positive non-empty deviceId equality.
    const profileMatches = hostChanged
      ? Boolean(pendingId && liveId && pendingId === liveId)
      : pendingId
        ? liveId === pendingId
        : true;
    const jobReceiptMatches = (!jobDeviceId || !pendingId || jobDeviceId === pendingId)
      && (!jobDeviceId || !liveId || jobDeviceId === liveId);
    if (!profileMatches || !jobReceiptMatches || activeRobotHostRef.current !== verifiedHost) {
      if (!jobReceiptMatches) {
        setJobTargetMismatchSynced(true);
        setRobotError('目标设备已变更');
      } else {
        setRobotError('设备地址变化，请确认后继续');
      }
      return;
    }
    const finishedLabel = formatDirectOtaJobStatusMessage(job, { knownReleases: knownReleasesRef.current }).targetLabel;
    const nextCompleted = finishedLabel && !pending.completedLabels.includes(finishedLabel)
      ? [...pending.completedLabels, finishedLabel]
      : pending.completedLabels;
    setCompletedBatchLabels(nextCompleted);
    void runPushBatchRef.current?.(pending.remaining, verifiedHost, nextCompleted, pending.deviceId);
  }, [setJobTargetMismatchSynced]);

  const commitAndReconcileJob = useCallback((
    job: RobotLocalOtaJob,
    profile: RobotLocalOtaStatus['profile'] | null | undefined,
    verifiedHost: string,
    expectedJobId?: string | null,
    expectedDeviceId?: string | null,
  ): boolean => {
    if (!isCanonicalOtaId(job.jobId) || !isKnownOtaPhase(job.phase)) {
      return false;
    }
    if (!doesJobMatchDevice(job, expectedDeviceId, profile?.deviceId)) {
      stopPolling();
      pendingBatchRef.current = null;
      setJobTargetMismatchSynced(true);
      setRobotError('目标设备已变更');
      return false;
    }
    commitActiveJob(job, expectedJobId);
    const effective = activeJobRef.current;
    if (effective && effective.jobId === job.jobId && isTerminalOtaPhase(effective.phase)) {
      stopPolling();
      reconcileTerminalJobBatch(effective, profile, verifiedHost);
    }
    return true;
  }, [commitActiveJob, doesJobMatchDevice, reconcileTerminalJobBatch, setJobTargetMismatchSynced, stopPolling]);

  const canStillRetryJob = useCallback((
    expectedHost: string,
    targetJobId: string,
    expectedJobEpoch: number,
    expectedConnectionEpoch?: number | null,
    expectedMismatchEpoch?: number,
    expectedCapabilityEpoch?: number,
    expectedSafetyEpoch?: number,
  ): boolean => {
    if (!mountedRef.current || activeRobotHostRef.current !== expectedHost) return false;
    if (jobTargetMismatchRef.current) return false;
    if (expectedConnectionEpoch !== undefined && connectionEpochRef.current !== expectedConnectionEpoch) return false;
    if (expectedMismatchEpoch !== undefined && targetMismatchEpochRef.current !== expectedMismatchEpoch) return false;
    if (expectedCapabilityEpoch !== undefined && otaCapabilityRevokeEpochRef.current !== expectedCapabilityEpoch) return false;
    if (expectedSafetyEpoch !== undefined && otaSafetyUnsafeEpochRef.current !== expectedSafetyEpoch) return false;
    if (jobEpochRef.current !== expectedJobEpoch) return false;
    const live = activeJobRef.current;
    if (!live || live.jobId !== targetJobId) return false;
    if (isTerminalOtaPhase(live.phase) || live.phase !== 'waiting_safe_window') return false;
    return true;
  }, []);

  const reconcileMissingJob = useCallback((
    prevJobId: string,
    profile: RobotLocalOtaStatus['profile'] | null | undefined,
    verifiedHost: string,
    options?: { allowSilentPending?: boolean },
  ): boolean => {
    const pending = pendingBatchRef.current;
    // Check independent installed-version proof first; if confirmed on the same device, resume immediately.
    if (pending && pending.jobId === prevJobId) {
      const pendingDeviceId = pending.deviceId?.trim() || null;
      const liveDeviceId = profile?.deviceId?.trim() || null;
      const sameDeviceConfirmed = Boolean(pendingDeviceId && liveDeviceId && pendingDeviceId === liveDeviceId);
      const confirmedInstalled = sameDeviceConfirmed
        && Boolean(profile)
        && isCachedPackageCompatibleWithRobot(pending.currentPkg, profile!)
        && !isReleaseNewerThanRobot(pending.currentPkg.release, profile!);
      if (confirmedInstalled) {
        missingJobPollsRef.current = { jobId: '', count: 0 };
        pendingBatchRef.current = null;
        if (pending.remaining.length > 0 && activeRobotHostRef.current === verifiedHost) {
          const finishedLabel = formatDirectOtaJobStatusMessage(
            {
              releaseId: pending.currentPkg.release.releaseId,
              version: pending.currentPkg.release.version,
              phase: 'succeeded',
              error: null,
            },
            { knownReleases: knownReleasesRef.current },
          ).targetLabel;
          const nextCompleted = finishedLabel && !pending.completedLabels.includes(finishedLabel)
            ? [...pending.completedLabels, finishedLabel]
            : pending.completedLabels;
          setCompletedBatchLabels(nextCompleted);
          void runPushBatchRef.current?.(pending.remaining, verifiedHost, nextCompleted, pending.deviceId);
        }
        return false; // Job resolved; clear activeJob.
      }
    }
    // When activeJob has already cleared after >=2 missing observations, a later manual refresh
    // only checks whether installed-version proof has finally arrived without resetting counters.
    if (options?.allowSilentPending) {
      return false;
    }
    // Require at least two missing observations across both manual refresh and interval polling
    // before concluding a restarting job is gone, and retain pendingBatchRef while outcome is unknown
    // so later status returning the same jobId as succeeded (or the installed version) can still resume.
    const nextCount = missingJobPollsRef.current.jobId === prevJobId
      ? missingJobPollsRef.current.count + 1
      : 1;
    missingJobPollsRef.current = { jobId: prevJobId, count: nextCount };
    if (nextCount < 2) {
      return true; // Transient miss: keep activeJob and pendingBatchRef intact.
    }
    missingJobPollsRef.current = { jobId: '', count: 0 };
    if (pending && pending.jobId === prevJobId) {
      setRobotError('升级结果未确认，请检查版本后重试');
    }
    return false; // Confirmed missing across >=2 observations; unlock UI while preserving pendingBatchRef.
  }, []);

  const refreshRobot = useCallback(async (
    overrideHost?: string | null,
    options?: { syncCloud?: boolean },
  ): Promise<RobotLocalOtaStatus | null> => {
    const targetHost = (overrideHost ?? connectedOverrideHost ?? robotHost)?.trim() || null;
    if (!targetHost) {
      inFlightRobotRefreshRef.current = null;
      robotRefreshSeqRef.current += 1;
      setRobotStatus(null);
      setRobotError(null);
      setCheckingRobot(false);
      return null;
    }
    // Deduplicate concurrent probes for the same host and connectionEpoch (e.g. handleInlineConnect + refreshAll effect)
    // so neither caller treats same-host supersession as an unreachable robot while cross-connection probes stay isolated.
    const currentConnectionEpoch = connectionEpochRef.current;
    const currentScopeKey = connectionScopeKeyRef.current;
    const existing = inFlightRobotRefreshRef.current;
    if (existing && existing.host === targetHost) {
      if (existing.connectionEpoch === currentConnectionEpoch && existing.scopeKey === currentScopeKey) {
        if (options?.syncCloud) existing.syncCloud = true;
        return existing.promise;
      }
    }
    const seq = ++robotRefreshSeqRef.current;
    setCheckingRobot(true);
    setRobotError(null);
    const entry: {
      host: string;
      connectionEpoch: number | null;
      scopeKey: string;
      seq: number;
      syncCloud: boolean;
      promise: Promise<RobotLocalOtaStatus | null>;
    } = {
      host: targetHost,
      connectionEpoch: currentConnectionEpoch,
      scopeKey: currentScopeKey,
      seq,
      syncCloud: Boolean(options?.syncCloud),
      promise: Promise.resolve(null),
    };
    entry.promise = (async () => {
      const startJobEpoch = jobEpochRef.current;
      const startConnectionEpoch = currentConnectionEpoch;
      const startMismatchEpoch = targetMismatchEpochRef.current;
      const statusReadSeq = ++otaStatusReadSeqRef.current;
      try {
        const rawStatus = await readRobotLocalOtaStatus(targetHost);
        if (!mountedRef.current || robotRefreshSeqRef.current !== seq) return null;
        if (activeRobotHostRef.current && activeRobotHostRef.current !== targetHost) {
          return null;
        }
        // Discard responses from a superseded connectionEpoch BEFORE touching activeTransferRef.
        if (connectionEpochRef.current !== startConnectionEpoch) {
          return null;
        }
        // Any live status read on the CURRENT connection observing a different device, different active job,
        // or malformed payload MUST immediately revoke any in-flight push batch on this host.
        if (!reconcileStatusAgainstActiveTransfer(targetHost, rawStatus, startConnectionEpoch)) {
          const parsedRevoke = tryParseRobotLocalOtaStatusPayload(rawStatus);
          if (parsedRevoke.ok) {
            observeRobotOtaStatusCapability(parsedRevoke.value, statusReadSeq);
            setRobotStatus(parsedRevoke.value);
            return parsedRevoke.value;
          }
          setRobotStatus(null);
          return null;
        }
        // If a newer job or target mismatch occurred while this refresh was in flight,
        // discard the stale snapshot completely so it can never clear a confirmed mismatch lock.
        if (
          jobEpochRef.current !== startJobEpoch
          || connectionEpochRef.current !== startConnectionEpoch
          || targetMismatchEpochRef.current !== startMismatchEpoch
        ) {
          return null;
        }
        const parsedStatus = tryParseRobotLocalOtaStatusPayload(rawStatus);
        if (!parsedStatus.ok) {
          stopPolling();
          pendingBatchRef.current = null;
          setJobTargetMismatchSynced(true);
          setRobotStatus(null);
          setRobotError(formatDirectOtaError(parsedStatus.error));
          return null;
        }
        const status = parsedStatus.value;
        const liveJob = activeJobRef.current;
        const liveJobDeviceId = liveJob && !isTerminalOtaPhase(liveJob.phase)
          ? (readSafeDeviceId(liveJob.deviceId) || readSafeDeviceId(pendingBatchRef.current?.deviceId) || null)
          : null;
        const statusDeviceId = readSafeDeviceId(status.profile.deviceId);
        if (
          (liveJobDeviceId && (!statusDeviceId || statusDeviceId !== liveJobDeviceId))
          || (status.job && !doesJobMatchDevice(status.job, liveJobDeviceId ?? statusDeviceId, statusDeviceId))
        ) {
          stopPolling();
          pendingBatchRef.current = null;
          setJobTargetMismatchSynced(true);
          setRobotError('目标设备已变更');
          return status;
        }
        if (!observeRobotOtaStatusCapability(status, statusReadSeq)) {
          return status;
        }
        activeJobConnectionEpochRef.current = startConnectionEpoch;
        setRobotStatus(status);
        setJobUnreachable(false);
        setJobTargetMismatchSynced(false);
        if (status.job) {
          missingJobPollsRef.current = { jobId: '', count: 0 };
          commitAndReconcileJob(
            status.job,
            status.profile,
            targetHost,
            liveJob && status.job.jobId === liveJob.jobId ? liveJob.jobId : undefined,
            liveJobDeviceId ?? statusDeviceId,
          );
          if (isCanonicalOtaId(status.job.jobId) && isKnownOtaPhase(status.job.phase) && !isTerminalOtaPhase(status.job.phase)) {
            setWizardStep('device');
          }
        } else {
          const prevJob = activeJobRef.current;
          if (prevJob && !isTerminalOtaPhase(prevJob.phase)) {
            const keepActive = reconcileMissingJob(prevJob.jobId, status.profile, targetHost);
            if (!keepActive) {
              clearActiveJob();
            }
          } else if (pendingBatchRef.current) {
            // Reconcile a retained pending batch even after the visible job cleared on >=2 misses
            // once a subsequent status response publishes the installed component version.
            reconcileMissingJob(pendingBatchRef.current.jobId, status.profile, targetHost, { allowSilentPending: true });
          }
        }
        if (entry.syncCloud) {
          void refreshCloud(status.profile ?? null, null);
        }
        return status;
      } catch (err) {
        console.warn('[FirmwareUpdate] refreshRobot failed:', err);
        if (!mountedRef.current || robotRefreshSeqRef.current !== seq) return null;
        if (activeRobotHostRef.current && activeRobotHostRef.current !== targetHost) {
          return null;
        }
        if (connectionEpochRef.current !== startConnectionEpoch) {
          return null;
        }
        if (isMalformedDirectOtaError(err)) {
          const transfer = activeTransferRef.current;
          if (
            transfer
            && !transfer.invalidated
            && transfer.host === targetHost
            && transfer.connectionEpoch === startConnectionEpoch
          ) {
            transfer.invalidated = true;
            stopPolling();
            pendingBatchRef.current = null;
            setJobTargetMismatchSynced(true);
          }
        }
        if (jobEpochRef.current !== startJobEpoch && !isMalformedDirectOtaError(err)) {
          return null;
        }
        setRobotStatus(null);
        setRobotError(formatDirectOtaError(err));
        if (entry.syncCloud) {
          void refreshCloud(null, null);
        }
        return null;
      } finally {
        if (inFlightRobotRefreshRef.current === entry) {
          inFlightRobotRefreshRef.current = null;
        }
        if (mountedRef.current && robotRefreshSeqRef.current === seq) setCheckingRobot(false);
      }
    })();
    inFlightRobotRefreshRef.current = entry;
    return entry.promise;
  }, [clearActiveJob, commitAndReconcileJob, connectedOverrideHost, doesJobMatchDevice, reconcileMissingJob, reconcileStatusAgainstActiveTransfer, refreshCloud, robotHost, setJobTargetMismatchSynced, setWizardStep, stopPolling]);

  const handleInlineConnect = useCallback(async (
    rawHost: string,
    port = 13145,
    meta?: { id?: string; idVerified?: boolean; name?: string; model?: string; channel?: 'wifi' | 'hotspot'; hotspotSsid?: string | null; firmwareVersion?: string | null },
  ): Promise<boolean> => {
    const cleanHost = rawHost.trim();
    if (!cleanHost) {
      setRobotError('地址无效');
      return false;
    }
    const switchingHost = Boolean(activeRobotHostRef.current && activeRobotHostRef.current !== cleanHost);
    if (switchingHost && otaTransferActiveRef.current) {
      setRobotError('设备正在更新中');
      return false;
    }
    targetIntentGenRef.current += 1;
    if (switchingHost) {
      stopPolling();
      pendingBatchRef.current = null;
      missingJobPollsRef.current = { jobId: '', count: 0 };
      setJobUnreachable(false);
      setJobTargetMismatchSynced(false);
      clearActiveJob();
      setRobotStatus(null);
    }
    // Advance connection scope synchronously BEFORE calling refreshRobot() so the queued
    // connectedOverrideHost render does not bump latestCommittedStatusSeqRef past this probe.
    advanceScopeForTargetHost(cleanHost);
    // Claim ownership of the robot status + cloud catalog refresh for cleanHost & its current epoch
    // so same-epoch refreshAll() does not issue duplicate probes, while a newer connectionEpoch still refreshes.
    inlineConnectHostRef.current = cleanHost;
    inlineConnectEpochRef.current = connectionEpochRef.current;
    activeRobotHostRef.current = cleanHost;
    setDeviceHost(cleanHost);
    setConnectedOverrideHost(cleanHost);
    setConnectingInline(true);
    setRobotError(null);
    let controlConnected = false;
    try {
      if (onQuickConnectRobot) {
        try {
          const result = await Promise.resolve(onQuickConnectRobot(cleanHost, port, meta));
          controlConnected = result === true;
        } catch {
          // Keep probing device upgrade service directly even if control handshake is unavailable.
        }
      }
      let probeEpoch = connectionEpochRef.current;
      inlineConnectEpochRef.current = probeEpoch;
      let status = await refreshRobot(cleanHost, { syncCloud: true });
      if (
        !status
        && mountedRef.current
        && activeRobotHostRef.current === cleanHost
        && connectionEpochRef.current !== probeEpoch
      ) {
        // Parent advanced connectionEpoch while our first probe was in flight: re-probe (or join) on the new epoch.
        probeEpoch = connectionEpochRef.current;
        inlineConnectEpochRef.current = probeEpoch;
        status = await refreshRobot(cleanHost, { syncCloud: true });
      }
      if (!mountedRef.current) return false;
      if (status || controlConnected) {
        setConnectDrawerOpen(false);
        return true;
      }
      return false;
    } finally {
      if (inlineConnectHostRef.current === cleanHost) {
        inlineConnectEpochRef.current = null;
      }
      if (inlineConnectHostRef.current === cleanHost) {
        inlineConnectHostRef.current = null;
      }
      if (mountedRef.current) setConnectingInline(false);
    }
  }, [advanceScopeForTargetHost, clearActiveJob, onQuickConnectRobot, otaTransferActive, refreshRobot, setJobTargetMismatchSynced, stopPolling]);

  const refreshAll = useCallback(async (options?: { force?: boolean }) => {
    const allSeq = ++refreshAllSeqRef.current;
    const startConnectionEpoch = connectionEpochRef.current;
    // Publish cached firmware immediately without waiting for network checks (robot hotspots lack internet).
    const cachePromise = loadCachedFirmwarePackages()
      .then((cachedMap) => {
        if (mountedRef.current) setCachedPackages(cachedMap);
      })
      .catch(() => undefined);

    const targetHost = connectedOverrideHost ?? robotHost;
    if (targetHost) {
      if (inlineConnectHostRef.current === targetHost) {
        if (inlineConnectEpochRef.current === startConnectionEpoch) {
          // handleInlineConnect owns the robot probe + cloud sync for this target host & epoch.
          await cachePromise;
          return;
        }
      }
      // Resolve the connected robot's model/hardware before publishing cloud releases so a
      // default-model catalog is never shown or left selectable for another model.
      const robotPromise = refreshRobot(targetHost);
      const expectedRobotSeq = robotRefreshSeqRef.current;
      const robot = await robotPromise;
      if (
        !mountedRef.current
        || refreshAllSeqRef.current !== allSeq
        || robotRefreshSeqRef.current !== expectedRobotSeq
        || activeRobotHostRef.current !== targetHost
        || connectionEpochRef.current !== startConnectionEpoch
      ) {
        return;
      }
      await refreshCloud(robot?.profile ?? null, null, options);
    } else {
      await Promise.all([
        refreshRobot(null),
        refreshCloud(null, null, options),
      ]);
    }
    await cachePromise;
  }, [connectedOverrideHost, refreshCloud, refreshRobot, robotHost]);

  const refreshAllRef = useRef(refreshAll);
  refreshAllRef.current = refreshAll;
  const refreshTargetKey = `${connectedOverrideHost ?? ''}|${robotHost ?? ''}|${normalizedConnectionEpoch ?? ''}`;
  const prevRefreshHostKeyRef = useRef<string>(`${connectedOverrideHost ?? ''}|${robotHost ?? ''}`);

  useEffect(() => {
    const nextHostKey = refreshTargetKey.split('|').slice(0, 2).join('|');
    const hostChanged = prevRefreshHostKeyRef.current !== nextHostKey;
    prevRefreshHostKeyRef.current = nextHostKey;
    if (
      !hostChanged
      && jobTargetMismatchRef.current
      && activeJobRef.current
      && !isTerminalOtaPhase(activeJobRef.current.phase)
    ) {
      return;
    }
    void refreshAllRef.current();
  }, [refreshTargetKey]);

  useEffect(() => {
    stopPolling();
    if (
      pushing
      || jobTargetMismatch
      || jobTargetMismatchRef.current
      || !activeRobotHost
      || !activeJob
      || isTerminalOtaPhase(activeJob.phase)
    ) {
      return;
    }
    const polledHost = activeRobotHost;
    const polledJobId = activeJob.jobId;
    const polledConnectionEpoch = connectionEpochRef.current;
    const polledMismatchEpoch = targetMismatchEpochRef.current;
    const polledDeviceId = pendingBatchRef.current?.deviceId?.trim()
      || activeJob.deviceId?.trim()
      || robotStatusDeviceIdRef.current
      || null;
    const myPollSeq = ++pollRunSeqRef.current;
    let unreachableSinceMs: number | null = null;
    const isRestarting = isRestartingOtaPhase(activeJob.phase);
    const unreachableThresholdMs = isRestarting ? 90_000 : 20_000;

    const scheduleNext = () => {
      if (
        !mountedRef.current
        || pollRunSeqRef.current !== myPollSeq
        || activeRobotHostRef.current !== polledHost
        || connectionEpochRef.current !== polledConnectionEpoch
        || targetMismatchEpochRef.current !== polledMismatchEpoch
        || jobTargetMismatchRef.current
      ) {
        return;
      }
      pollRef.current = setTimeout(() => {
        pollRef.current = null;
        void runPoll();
      }, 1500);
    };

    const runPoll = async () => {
      if (
        !mountedRef.current
        || pollRunSeqRef.current !== myPollSeq
        || activeRobotHostRef.current !== polledHost
        || connectionEpochRef.current !== polledConnectionEpoch
        || targetMismatchEpochRef.current !== polledMismatchEpoch
        || jobTargetMismatchRef.current
      ) {
        return;
      }
      let pollErr: unknown = null;
      const pollStatusSeq = ++otaStatusReadSeqRef.current;
      try {
        const status = await readRobotLocalOtaStatus(polledHost).catch((err) => {
          pollErr = err;
          throw err;
        });
        if (
          !mountedRef.current
          || pollRunSeqRef.current !== myPollSeq
          || activeRobotHostRef.current !== polledHost
          || connectionEpochRef.current !== polledConnectionEpoch
          || targetMismatchEpochRef.current !== polledMismatchEpoch
          || jobTargetMismatchRef.current
        ) {
          return;
        }
        if (!reconcileStatusAgainstActiveTransfer(polledHost, status, polledConnectionEpoch)) {
          return;
        }
        const parsedPoll = tryParseRobotLocalOtaStatusPayload(status);
        if (!parsedPoll.ok) {
          stopPolling();
          pendingBatchRef.current = null;
          setJobTargetMismatchSynced(true);
          setRobotError(formatDirectOtaError(parsedPoll.error));
          return;
        }
        const cleanPollStatus = parsedPoll.value;
        const liveDeviceId = readSafeDeviceId(cleanPollStatus.profile.deviceId);
        if (
          (polledDeviceId && (!liveDeviceId || liveDeviceId !== polledDeviceId))
          || (cleanPollStatus.job && !doesJobMatchDevice(cleanPollStatus.job, polledDeviceId ?? liveDeviceId, liveDeviceId))
        ) {
          stopPolling();
          pendingBatchRef.current = null;
          setJobTargetMismatchSynced(true);
          setRobotError('目标设备已变更');
          return;
        }
        if (!observeRobotOtaStatusCapability(cleanPollStatus, pollStatusSeq)) {
          scheduleNext();
          return;
        }
        const wasUnreachable = unreachableSinceMs !== null;
        unreachableSinceMs = null;
        setJobUnreachable(false);
        if (wasUnreachable) {
          setRobotError((prev) => (prev === '设备失联，待重连确认' ? null : prev));
        }
        setRobotStatus(cleanPollStatus);
        if (cleanPollStatus.job) {
          const typedPollJob = cleanPollStatus.job;
          if (typedPollJob.jobId === polledJobId) {
            missingJobPollsRef.current = { jobId: '', count: 0 };
            commitAndReconcileJob(typedPollJob, cleanPollStatus.profile, polledHost, polledJobId, polledDeviceId ?? liveDeviceId);
            if (isTerminalOtaPhase(typedPollJob.phase)) {
              return;
            }
          } else {
            missingJobPollsRef.current = { jobId: '', count: 0 };
            commitAndReconcileJob(typedPollJob, cleanPollStatus.profile, polledHost, undefined, polledDeviceId ?? liveDeviceId);
            if (isTerminalOtaPhase(typedPollJob.phase)) {
              return;
            }
          }
        } else {
          const keepActive = reconcileMissingJob(polledJobId, cleanPollStatus.profile, polledHost);
          if (!keepActive) {
            stopPolling();
            clearActiveJob();
            return;
          }
        }
      } catch {
        if (!mountedRef.current || pollRunSeqRef.current !== myPollSeq || activeRobotHostRef.current !== polledHost) {
          return;
        }
        unreachableSinceMs ??= Date.now();
        if (Date.now() - unreachableSinceMs > unreachableThresholdMs) {
          // Keep activeJob, pendingBatchRef, and polling alive until a fresh read confirms the
          // job's real outcome on the robot; mark the connection stale so no second push can start.
          setRobotStatus(null);
          setJobUnreachable(true);
          setRobotError('设备失联，待重连确认');
        }
        if (isMalformedDirectOtaError(pollErr)) {
          stopPolling();
          pendingBatchRef.current = null;
          setJobTargetMismatchSynced(true);
          setRobotError(formatDirectOtaError(pollErr));
          return;
        }
      }
      scheduleNext();
    };

    scheduleNext();
    return stopPolling;
  }, [activeJob, activeRobotHost, clearActiveJob, commitAndReconcileJob, doesJobMatchDevice, jobTargetMismatch, normalizedConnectionEpoch, pushing, reconcileMissingJob, reconcileStatusAgainstActiveTransfer, setJobTargetMismatchSynced, stopPolling]);

  useEffect(() => {
    const delayMs = computeNextCacheExpiryDelayMs(Object.values(cachedPackages));
    if (delayMs === null) return undefined;
    const boundedDelay = Math.min(delayMs, 2_147_483_647);
    const timer = setTimeout(() => {
      if (mountedRef.current) setCacheExpiryTick((n) => n + 1);
    }, boundedDelay);
    return () => clearTimeout(timer);
  }, [cachedPackages, cacheExpiryTick]);

  const validCachedPackages = useMemo(() => {
    void cacheExpiryTick;
    const out: Record<string, CachedFirmwarePackage> = {};
    for (const [id, pkg] of Object.entries(cachedPackages)) {
      if (!isCachedPackageExpired(pkg) && !serverExpiredManifestKeys.has(getPackageManifestFingerprint(pkg))) {
        out[id] = pkg;
      }
    }
    return out;
  }, [cachedPackages, cacheExpiryTick, serverExpiredManifestKeys]);

  const cachedExpired = useMemo(() => {
    void cacheExpiryTick;
    return Object.values(cachedPackages).some(
      (pkg) => isCachedPackageExpired(pkg) || serverExpiredManifestKeys.has(getPackageManifestFingerprint(pkg)),
    );
  }, [cachedPackages, cacheExpiryTick, serverExpiredManifestKeys]);

  const { selectableReleases, archivedReleases } = useMemo(() => {
    const rawList = cloudLatest
      ? (cloudLatest.availableReleases.length > 0 ? cloudLatest.availableReleases : [cloudLatest.release])
      : Object.values(validCachedPackages)
          .filter((pkg) => !robotStatus?.profile || isCachedPackageCompatibleWithRobot(pkg, robotStatus.profile))
          .map((pkg) => pkg.release);
    return partitionCatalogForFirmwareScreen(rawList);
  }, [cloudLatest, robotStatus?.profile, validCachedPackages]);

  const firmwareGroups = useMemo(
    () => buildFirmwareGroups(selectableReleases),
    [selectableReleases],
  );

  const hasPrimaryBundle = useMemo(
    () => firmwareGroups.some((g) => g.releases[0]?.artifactType === 'release_bundle'),
    [firmwareGroups],
  );

  const archivedGroups: FirmwareGroup[] = useMemo(
    () => archivedReleases.map((item) => {
      const computedBytes = item.artifactType === 'release_bundle' && item.artifactSizeBytes <= 0
        ? (item.bundleItems ?? []).reduce((sum, it) => sum + Math.max(0, it.artifactSizeBytes ?? 0), 0)
        : item.artifactSizeBytes;
      return {
        id: item.releaseId,
        title: describeReleaseTitle(item),
        version: item.version,
        totalBytes: computedBytes,
        publishedAtMs: item.publishedAtMs,
        bundleSummary: formatBundleItemsSummary(item),
        releases: [item],
      };
    }),
    [archivedReleases],
  );

  const allSelectableGroups = useMemo(
    () => [...firmwareGroups, ...archivedGroups],
    [archivedGroups, firmwareGroups],
  );

  const effectiveSelectedGroupIds = useMemo(() => {
    const validIds = new Set(allSelectableGroups.map((g) => g.id));
    const filtered = selectedGroupIds.filter((id) => validIds.has(id));
    if (filtered.length > 0 || hasUserEditedSelectionRef.current) {
      return filtered;
    }
    return firmwareGroups.length > 0 ? [firmwareGroups[0].id] : [];
  }, [allSelectableGroups, firmwareGroups, selectedGroupIds]);

  const selectedGroupSet = useMemo(() => new Set(effectiveSelectedGroupIds), [effectiveSelectedGroupIds]);

  const selectedGroups = useMemo(
    () => allSelectableGroups.filter((g) => selectedGroupSet.has(g.id)),
    [allSelectableGroups, selectedGroupSet],
  );

  const selectedItems = useMemo(
    () => selectedGroups.flatMap((g) => g.releases),
    [selectedGroups],
  );

  const selectedToDownload = useMemo(
    () => selectedItems.filter((item) => !validCachedPackages[item.releaseId]),
    [selectedItems, validCachedPackages],
  );

  const selectedCachedPackages = useMemo(
    () => selectedItems
      .map((item) => validCachedPackages[item.releaseId])
      .filter((pkg): pkg is CachedFirmwarePackage => Boolean(pkg)),
    [selectedItems, validCachedPackages],
  );

  const bulkSelectableGroupIds = useMemo(
    () => selectNonConflictingGroupIds(firmwareGroups),
    [firmwareGroups],
  );

  const allSelected = bulkSelectableGroupIds.length > 0
    && bulkSelectableGroupIds.every((id) => selectedGroupSet.has(id));

  const validCached = selectedCachedPackages[0] ?? null;
  const sharedBootstrapAgent = useMemo(
    () => validCached?.bootstrapAgent ?? Object.values(validCachedPackages).find((p) => p.bootstrapAgent)?.bootstrapAgent ?? null,
    [validCached, validCachedPackages],
  );

  const handleToggleGroup = useCallback((groupId: string) => {
    if (downloading || pushing || serviceInitializing) return;
    const wasEdited = hasUserEditedSelectionRef.current;
    hasUserEditedSelectionRef.current = true;
    const targetGroup = allSelectableGroups.find((g) => g.id === groupId);
    const targetPrimary = targetGroup?.releases[0] ?? null;
    const targetCategory = targetPrimary ? releaseCategoryKey(targetPrimary) : null;
    const targetCoveredByBundle = targetPrimary?.artifactType === 'release_bundle'
      ? getBundleCoveredCategoryKeys(targetPrimary)
      : null;
    const targetCategories = new Set(
      (targetGroup?.releases ?? []).map((r) => releaseCategoryKey(r)),
    );
    setSelectedGroupIds((prev) => {
      const base = prev.length > 0 || wasEdited ? prev : effectiveSelectedGroupIds;
      const exists = base.includes(groupId);
      if (exists) {
        return base.filter((id) => id !== groupId);
      }
      // Replace same-category selections AND avoid overlapping bundle + individual component pushes.
      const pruned = base.filter((id) => {
        const g = allSelectableGroups.find((item) => item.id === id);
        const rel = g?.releases[0];
        if (!rel) return true;
        if (targetCategory && releaseCategoryKey(rel) === targetCategory) return false;
        if (targetCoveredByBundle && g.releases.some((r) => targetCoveredByBundle.has(releaseCategoryKey(r)))) {
          return false;
        }
        if (rel.artifactType === 'release_bundle') {
          const existingCovered = getBundleCoveredCategoryKeys(rel);
          for (const cat of targetCategories) {
            if (existingCovered.has(cat)) return false;
          }
        }
        return true;
      });
      return [...pruned, groupId];
    });
  }, [allSelectableGroups, downloading, effectiveSelectedGroupIds, pushing, serviceInitializing]);

  const handleToggleSelectAll = useCallback(() => {
    if (downloading || pushing || serviceInitializing || bulkSelectableGroupIds.length === 0) return;
    hasUserEditedSelectionRef.current = true;
    if (allSelected) {
      setSelectedGroupIds([]);
    } else {
      setSelectedGroupIds(bulkSelectableGroupIds);
    }
  }, [allSelected, bulkSelectableGroupIds, downloading, pushing, serviceInitializing]);

  const handleDownloadSelected = useCallback(async () => {
    if (selectedToDownload.length === 0 || downloading || pushing || serviceInitializing) return;
    setDownloading(true);
    setCloudError(null);
    setCloudOffline(false);
    const resolveItemBytes = (item: (typeof selectedToDownload)[number]) => (
      item.artifactType === 'release_bundle' && item.artifactSizeBytes <= 0
        ? (item.bundleItems ?? []).reduce((sum, it) => sum + Math.max(0, it.artifactSizeBytes ?? 0), 0)
        : Math.max(0, item.artifactSizeBytes)
    );
    const totalCount = selectedToDownload.length;
    let batchTotalBytes = selectedToDownload.reduce((sum, item) => sum + resolveItemBytes(item), 0);
    let completedBytes = 0;
    setDownloadProgress({ transferredBytes: 0, totalBytes: batchTotalBytes });
    try {
      for (let i = 0; i < totalCount; i += 1) {
        const item = selectedToDownload[i];
        if (!mountedRef.current) return;
        setDownloadBatchInfo({
          currentIndex: i + 1,
          totalCount,
          currentTitle: describeReleaseTitle(item),
        });
        const downloadHwRev = resolveDownloadHardwareRevision(
          item.hardwareRevision,
          robotStatus?.profile?.hardwareRevision,
        );
        const canReuseLatest = Boolean(
          cloudLatest
          && cloudLatest.release.releaseId === item.releaseId
          && isPublicFirmwareManifestFresh(cloudLatest)
          && (!isUniversalHardwareRevision(item.hardwareRevision)
            || isSignedManifestCompatibleWithRobot(cloudLatest.manifest, { hardwareRevision: '__universal_probe__' })),
        );
        const payload = canReuseLatest && cloudLatest
          ? cloudLatest
          : await fetchPublicStableFirmware({
              model: robotStatus?.profile?.model ?? item.model,
              hardwareRevision: downloadHwRev,
              releaseId: item.releaseId,
            });
        if (!payload) {
          throw new Error('云端版本信息异常');
        }
        if (!isPublicFirmwareManifestFresh(payload)) {
          throw new Error('manifest_expired');
        }
        const estimatedItemBytes = resolveItemBytes(item);
        const payloadBytes = payload.artifacts.reduce((sum, a) => sum + Math.max(0, a.artifactSizeBytes), 0);
        const itemBytes = estimatedItemBytes > 0 ? estimatedItemBytes : payloadBytes;
        if (estimatedItemBytes === 0 && itemBytes > 0) {
          batchTotalBytes += itemBytes;
        }
        const saved = await downloadFirmwareToPhone(payload, (progress) => {
          if (!mountedRef.current) return;
          const effectiveTotal = batchTotalBytes > 0 ? batchTotalBytes : progress.totalBytes;
          const itemRatio = progress.totalBytes > 0
            ? Math.min(1, Math.max(0, progress.transferredBytes / progress.totalBytes))
            : 0;
          const transferred = batchTotalBytes > 0
            ? Math.min(batchTotalBytes, completedBytes + Math.round(itemRatio * itemBytes))
            : progress.transferredBytes;
          setDownloadProgress({
            transferredBytes: transferred,
            totalBytes: effectiveTotal,
            bytesPerSec: progress.bytesPerSec,
          });
        });
        if (!mountedRef.current) return;
        completedBytes += itemBytes;
        setDownloadProgress({ transferredBytes: Math.min(batchTotalBytes, completedBytes), totalBytes: batchTotalBytes });
        setCachedPackages((prev) => ({
          ...prev,
          [saved.release.releaseId]: saved,
        }));
        clearServerExpiredRelease(saved.release.releaseId);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setCloudError(formatDirectOtaError(err));
    } finally {
      if (mountedRef.current) {
        setDownloading(false);
        setDownloadProgress(null);
        setDownloadBatchInfo(null);
      }
    }
  }, [cloudLatest, downloading, pushing, robotStatus?.profile?.hardwareRevision, robotStatus?.profile?.model, selectedToDownload, serviceInitializing]);

  const handleClearGroupCache = useCallback(async (group: FirmwareGroup) => {
    if (downloading || pushing || serviceInitializing) return;
    for (const rel of group.releases) {
      await clearCachedFirmwarePackage(rel.releaseId);
    }
    if (mountedRef.current) {
      setCachedPackages((prev) => {
        const next = { ...prev };
        for (const rel of group.releases) {
          delete next[rel.releaseId];
        }
        return next;
      });
      setFirstInitPromptOpen(false);
    }
  }, [downloading, pushing, serviceInitializing]);

  const runPushBatch = useCallback(async (
    pkgs: CachedFirmwarePackage[],
    overrideHost?: string | null,
    priorCompletedLabels: string[] = [],
    expectedDeviceId?: string | null,
    boundTarget?: BoundInitialUpgradeTarget | null,
  ) => {
    const targetHost = boundTarget ? boundTarget.host : (overrideHost ?? activeRobotHost);
    if (!targetHost || pkgs.length === 0 || pushActionLockRef.current) return;
    if (boundTarget) {
      if (
        activeRobotHostRef.current !== boundTarget.host
        || connectionEpochRef.current !== boundTarget.connectionEpoch
        || targetMismatchEpochRef.current !== boundTarget.mismatchEpoch
        || jobTargetMismatchRef.current
      ) {
        setRobotError('目标设备已变更');
        return;
      }
      if (
        jobEpochRef.current !== boundTarget.jobEpoch
        || (activeJobRef.current && !isTerminalOtaPhase(activeJobRef.current.phase))
      ) {
        setRobotError('升级任务已变更');
        return;
      }
    }
    let liveProfile = (!overrideHost || overrideHost === activeRobotHost) ? (robotStatus?.profile ?? null) : null;
    // Freeze the user-confirmed robot deviceId at batch start so a shared IP (e.g. 192.168.50.1)
    // can never silently switch to a different robot mid-batch or on the very first push.
    let batchDeviceId: string | null = expectedDeviceId?.trim() || liveProfile?.deviceId?.trim() || null;
    if (boundTarget?.deviceId?.trim()) {
      batchDeviceId = boundTarget.deviceId.trim();
    }
    if (!batchDeviceId) {
      setRobotError('目标设备身份未确认');
      return;
    }
    pushActionLockRef.current = true;
    targetIntentGenRef.current += 1;
    otaTransferActiveRef.current = true;
    pendingBatchRef.current = null;
    const ordered = [...pkgs].sort(
      (a, b) => (releasePushOrder(a.release) - releasePushOrder(b.release)) || (a.release.sequence - b.release.sequence),
    );
    const completedLabels = [...priorCompletedLabels];
    setCompletedBatchLabels(completedLabels);
    const frozenConnectionEpoch = boundTarget ? boundTarget.connectionEpoch : connectionEpochRef.current;
    activeJobConnectionEpochRef.current = frozenConnectionEpoch;
    setPushing(true);
    setJobTargetMismatchSynced(false);
    const frozenMismatchEpoch = boundTarget ? boundTarget.mismatchEpoch : targetMismatchEpochRef.current;
    const transferRecord = {
      seq: ++transferSeqRef.current,
      host: targetHost,
      deviceId: batchDeviceId,
      connectionEpoch: frozenConnectionEpoch,
      mismatchEpoch: frozenMismatchEpoch,
      scheduledJobId: null as string | null,
      installTriggered: false,
      invalidated: false,
      invalidationReason: null as string | null,
    };
    activeTransferRef.current = transferRecord;
    const isFrozenBatchCurrent = (): boolean => (
      mountedRef.current
      && activeTransferRef.current === transferRecord
      && !transferRecord.invalidated
      && activeRobotHostRef.current === targetHost
      && connectionEpochRef.current === frozenConnectionEpoch
      && targetMismatchEpochRef.current === frozenMismatchEpoch
      && !jobTargetMismatchRef.current
    );
    setRobotError(null);
    let installedCount = 0;
    let skippedLatestCount = 0;
    let currentPkg: CachedFirmwarePackage | null = null;
    try {
      const verifyTargetIdentity = (profile: RobotLocalOtaStatus['profile'] | null | undefined): boolean => {
        const rawDev = (profile as { deviceId?: unknown } | null | undefined)?.deviceId;
        const freshDeviceId = readSafeDeviceId(rawDev);
        if (!batchDeviceId || !freshDeviceId || freshDeviceId !== batchDeviceId) {
          setRobotError('目标设备已变更');
          return false;
        }
        return true;
      };
      const verifyGatedTargetSafety = async (requireSafetyGate: boolean): Promise<boolean> => {
        const verifyCapEpoch = otaCapabilityRevokeEpochRef.current;
        const verifySafetyEpoch = otaSafetyUnsafeEpochRef.current;
        const verifyReadSeq = ++otaStatusReadSeqRef.current;
        const rawFreshTargetStatus = await readRobotLocalOtaStatus(targetHost);
        if (!mountedRef.current || activeRobotHostRef.current !== targetHost || !isFrozenBatchCurrent()) {
          if (
            mountedRef.current
            && activeTransferRef.current === transferRecord
            && activeRobotHostRef.current === targetHost
            && connectionEpochRef.current === frozenConnectionEpoch
            && !(transferRecord.invalidated && transferRecord.invalidationReason)
          ) {
            setRobotError('目标设备已变更');
          }
          return false;
        }
        const parsedFresh = tryParseRobotLocalOtaStatusPayload(rawFreshTargetStatus);
        if (!parsedFresh.ok) {
          const reason = formatDirectOtaError(parsedFresh.error);
          transferRecord.invalidated = true;
          transferRecord.invalidationReason = reason;
          setRobotError(reason);
          return false;
        }
        const freshTargetStatus = parsedFresh.value;
        const freshDevId = readSafeDeviceId(freshTargetStatus.profile.deviceId);
        if (
          !verifyTargetIdentity(freshTargetStatus.profile)
          || (freshTargetStatus.job && !doesJobMatchDevice(freshTargetStatus.job, batchDeviceId, freshDevId))
        ) {
          transferRecord.invalidated = true;
          transferRecord.invalidationReason = '目标设备已变更';
          setRobotError('目标设备已变更');
          return false;
        }
        if (
          otaCapabilityRevokeEpochRef.current !== verifyCapEpoch
          || (requireSafetyGate && otaSafetyUnsafeEpochRef.current !== verifySafetyEpoch)
          || !observeRobotOtaStatusCapability(freshTargetStatus, verifyReadSeq)
        ) {
          const reason = otaCapabilityRevokeEpochRef.current !== verifyCapEpoch
            ? '设备未开启直连升级'
            : '安全状态未确认';
          transferRecord.invalidated = true;
          transferRecord.invalidationReason = reason;
          setRobotError(reason);
          return false;
        }
        if (freshTargetStatus.lanDirectOta !== true) {
          transferRecord.invalidated = true;
          transferRecord.invalidationReason = '设备未开启直连升级';
          setRobotStatus(freshTargetStatus);
          setRobotError('设备未开启直连升级');
          return false;
        }
        if (
          boundTarget?.expectNoActiveJob
          && installedCount === 0
          && freshTargetStatus.job
          && !isTerminalOtaPhase(freshTargetStatus.job.phase)
        ) {
          transferRecord.invalidated = true;
          transferRecord.invalidationReason = '升级任务已变更';
          setRobotStatus(freshTargetStatus);
          commitActiveJob(freshTargetStatus.job);
          setRobotError('升级任务已变更');
          return false;
        }
        setRobotStatus(freshTargetStatus);
        liveProfile = freshTargetStatus.profile ?? liveProfile;
        if (requireSafetyGate) {
          const safetyVerdict = evaluateFreshSafetyForGatedOta(freshTargetStatus);
          if (!safetyVerdict.ok) {
            setRobotError(safetyVerdict.reason || '安全状态未确认');
            return false;
          }
        }
        return true;
      };
      for (let i = 0; i < ordered.length; i += 1) {
        let pkg = ordered[i];
        currentPkg = pkg;
        if (!isFrozenBatchCurrent()) return;
        const requiresSafetyGate = packagesRequireSafetyGate([pkg]);
        setPushBatchInfo(
          ordered.length > 1
            ? { currentIndex: i + 1, totalCount: ordered.length, currentTitle: describeReleaseTitle(pkg.release) }
            : null,
        );
        // Hardware safety & target-identity gate: re-read fresh status from the target right before
        // each gated package (or whenever a frozen deviceId must be verified) so conditions or
        // devices that changed while waiting never slip past the client gate.
        if ((requiresSafetyGate || batchDeviceId) && !(await verifyGatedTargetSafety(requiresSafetyGate))) {
          return;
        }
        const targetProfile = liveProfile ?? robotStatus?.profile ?? null;
        if (
          targetProfile
          && isUniversalHardwareRevision(pkg.release.hardwareRevision)
          && !isSignedManifestCompatibleWithRobot(pkg.manifest, targetProfile)
        ) {
          const refreshed = await fetchPublicStableFirmware({
            model: targetProfile.model,
            hardwareRevision: resolveDownloadHardwareRevision(pkg.release.hardwareRevision, targetProfile.hardwareRevision),
            releaseId: pkg.release.releaseId,
          }).catch(() => null);
          if (!isFrozenBatchCurrent()) return;
          if (refreshed && isPublicFirmwareManifestFresh(refreshed)) {
            const saved = await updateCachedPackageManifest(
              pkg.release.releaseId,
              refreshed.manifest,
              refreshed.manifestExpiresAtMs,
            );
            if (!isFrozenBatchCurrent()) return;
            pkg = saved ?? { ...pkg, manifest: refreshed.manifest, manifestExpiresAtMs: refreshed.manifestExpiresAtMs };
            setCachedPackages((prev) => ({ ...prev, [pkg.release.releaseId]: pkg }));
            clearServerExpiredRelease(pkg.release.releaseId);
          }
          if ((requiresSafetyGate || batchDeviceId) && !(await verifyGatedTargetSafety(requiresSafetyGate))) {
            return;
          }
        }
        if (isCachedPackageExpired(pkg) || serverExpiredManifestKeys.has(getPackageManifestFingerprint(pkg))) {
          setCacheExpiryTick((n) => n + 1);
          setRobotError('固件签名已过期，请重新下载');
          return;
        }
        if (!isFrozenBatchCurrent()) return;
        const total = totalCachedPackageBytes(pkg);
        setUploadProgress({ transferredBytes: 0, totalBytes: total });
        const handleTransferStatusObserved = (observed: RobotLocalOtaStatus) => {
          if (
            !mountedRef.current
            || activeTransferRef.current !== transferRecord
            || activeRobotHostRef.current !== targetHost
            || connectionEpochRef.current !== frozenConnectionEpoch
          ) {
            return;
          }
          const parsedObs = tryParseRobotLocalOtaStatusPayload(observed);
          if (!parsedObs.ok) return;
          observeRobotOtaStatusCapability(parsedObs.value);
          setRobotStatus(parsedObs.value);
          if (
            parsedObs.value.job
            && doesJobMatchDevice(parsedObs.value.job, transferRecord.deviceId, parsedObs.value.profile.deviceId)
          ) {
            commitActiveJob(parsedObs.value.job);
          }
        };
        const handleScopedUploadProgress = (progress: TransferProgress) => {
          if (
            mountedRef.current
            && activeTransferRef.current === transferRecord
            && !transferRecord.invalidated
            && activeRobotHostRef.current === targetHost
            && connectionEpochRef.current === frozenConnectionEpoch
          ) {
            setUploadProgress(progress);
          }
        };
        let job: RobotLocalOtaJob;
        try {
          transferRecord.scheduledJobId = null;
          transferRecord.installTriggered = false;
          job = await pushCachedFirmwareToRobot(targetHost, pkg, {
            expectedDeviceId: batchDeviceId,
            isStillAuthorized: isFrozenBatchCurrent,
            onStatusObserved: handleTransferStatusObserved,
            onJobScheduled: (scheduledJob) => {
              if (activeTransferRef.current === transferRecord && !transferRecord.invalidated) {
                if (
                  !isCanonicalOtaId(scheduledJob?.jobId)
                  || !isUploadInProgressOtaPhase(scheduledJob?.phase)
                  || !doesJobMatchDevice(scheduledJob, transferRecord.deviceId, transferRecord.deviceId)
                ) {
                  transferRecord.invalidated = true;
                  targetMismatchEpochRef.current += 1;
                  return;
                }
                transferRecord.scheduledJobId = scheduledJob.jobId;
              }
            },
            onBeforeInstall: () => {
              if (activeTransferRef.current === transferRecord && !transferRecord.invalidated) {
                transferRecord.installTriggered = true;
              }
            },
            onUploadProgress: handleScopedUploadProgress,
          });
        } catch (itemErr) {
          const msg = (itemErr instanceof Error ? itemErr.message : String(itemErr ?? '')).toLowerCase();
          if (
            msg.includes('manifest_expired')
            && activeTransferRef.current === transferRecord
            && activeRobotHostRef.current === targetHost
            && connectionEpochRef.current === frozenConnectionEpoch
          ) {
            markServerExpiredManifest(pkg);
          }
          if (
            msg.includes('target_hardware_mismatch')
            && targetProfile?.hardwareRevision
            && isUniversalHardwareRevision(pkg.release.hardwareRevision)
            && isFrozenBatchCurrent()
          ) {
            const boardSigned = await fetchPublicStableFirmware({
              model: targetProfile.model,
              hardwareRevision: targetProfile.hardwareRevision,
              releaseId: pkg.release.releaseId,
            }).catch(() => null);
            if (!isFrozenBatchCurrent()) return;
            if (boardSigned && isPublicFirmwareManifestFresh(boardSigned)) {
              const saved = await updateCachedPackageManifest(
                pkg.release.releaseId,
                boardSigned.manifest,
                boardSigned.manifestExpiresAtMs,
              );
              if (!isFrozenBatchCurrent()) return;
              pkg = saved ?? { ...pkg, manifest: boardSigned.manifest, manifestExpiresAtMs: boardSigned.manifestExpiresAtMs };
              currentPkg = pkg;
              setCachedPackages((prev) => ({ ...prev, [pkg.release.releaseId]: pkg }));
              clearServerExpiredRelease(pkg.release.releaseId);
              if ((requiresSafetyGate || batchDeviceId) && !(await verifyGatedTargetSafety(requiresSafetyGate))) {
                return;
              }
              transferRecord.scheduledJobId = null;
              transferRecord.installTriggered = false;
              job = await pushCachedFirmwareToRobot(targetHost, pkg, {
                expectedDeviceId: batchDeviceId,
                isStillAuthorized: isFrozenBatchCurrent,
                onStatusObserved: handleTransferStatusObserved,
                onJobScheduled: (scheduledJob) => {
                  if (activeTransferRef.current === transferRecord && !transferRecord.invalidated) {
                    if (
                      !isCanonicalOtaId(scheduledJob?.jobId)
                      || !isUploadInProgressOtaPhase(scheduledJob?.phase)
                      || !doesJobMatchDevice(scheduledJob, transferRecord.deviceId, transferRecord.deviceId)
                    ) {
                      transferRecord.invalidated = true;
                      targetMismatchEpochRef.current += 1;
                      return;
                    }
                    transferRecord.scheduledJobId = scheduledJob.jobId;
                  }
                },
                onBeforeInstall: () => {
                  if (activeTransferRef.current === transferRecord && !transferRecord.invalidated) {
                    transferRecord.installTriggered = true;
                  }
                },
                onUploadProgress: handleScopedUploadProgress,
              });
            } else {
              throw itemErr;
            }
          } else {
            const alreadyInstalledPolicy = pkg.release.artifactType === 'policy_package'
              && !isCachedPackageExpired(pkg)
              && (!robotStatus?.profile || isCachedPackageCompatibleWithRobot(pkg, robotStatus.profile))
              && msg.includes('validate ota manifest');
            if (
              ordered.length > 1
              && (msg.includes('version_not_newer') || msg.includes('release_sequence_not_new') || alreadyInstalledPolicy)
            ) {
              skippedLatestCount += 1;
              continue;
            }
            throw itemErr;
          }
        }
        if (!isFrozenBatchCurrent()) {
          if (
            mountedRef.current
            && activeTransferRef.current === transferRecord
            && activeRobotHostRef.current === targetHost
            && connectionEpochRef.current === frozenConnectionEpoch
            && !(transferRecord.invalidated && transferRecord.invalidationReason)
          ) {
            setRobotError('目标设备已变更');
          }
          return;
        }
        let normalizedJob: RobotLocalOtaJob;
        try {
          normalizedJob = parseRobotLocalOtaJobReceipt(job, 'install');
        } catch (parseErr) {
          transferRecord.invalidated = true;
          stopPolling();
          pendingBatchRef.current = null;
          setJobTargetMismatchSynced(true);
          setRobotError(formatDirectOtaError(parseErr));
          return;
        }
        job = normalizedJob;
        if (!doesJobMatchDevice(job, batchDeviceId, targetProfile?.deviceId)) {
          transferRecord.invalidated = true;
          stopPolling();
          pendingBatchRef.current = null;
          setJobTargetMismatchSynced(true);
          setRobotError('目标设备已变更');
          return;
        }
        installedCount += 1;
        transferRecord.scheduledJobId = job.jobId;
        transferRecord.installTriggered = true;
        activeJobConnectionEpochRef.current = frozenConnectionEpoch;
        commitActiveJob(job);
        if (ordered.length > 1 && i < ordered.length - 1) {
          // Wait for current item to finish on robot before pushing next item in queue.
          let currentJob = job;
          const profileDev = readSafeDeviceId(targetProfile?.deviceId);
          if (!batchDeviceId && profileDev) {
            batchDeviceId = profileDev;
          }
          if (currentJob.phase === 'waiting_safe_window') {
            pendingBatchRef.current = {
              host: targetHost,
              deviceId: batchDeviceId,
              jobId: currentJob.jobId,
              currentPkg: pkg,
              remaining: ordered.slice(i + 1),
              completedLabels: [...completedLabels],
            };
            return;
          }
          const deadline = Date.now() + 180_000;
          while (isFrozenBatchCurrent() && !isTerminalOtaPhase(currentJob.phase) && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            if (!isFrozenBatchCurrent()) return;
            let waitErr: unknown = null;
            const status = await readRobotLocalOtaStatus(targetHost).catch((err) => {
              waitErr = err;
              return null;
            });
            if (!isFrozenBatchCurrent()) return;
            if (isMalformedDirectOtaError(waitErr)) {
              transferRecord.invalidated = true;
              pendingBatchRef.current = null;
              setJobTargetMismatchSynced(true);
              setRobotError(formatDirectOtaError(waitErr));
              return;
            }
            if (status) {
              const parsedWait = tryParseRobotLocalOtaStatusPayload(status);
              if (!parsedWait.ok) {
                transferRecord.invalidated = true;
                pendingBatchRef.current = null;
                setJobTargetMismatchSynced(true);
                setRobotError(formatDirectOtaError(parsedWait.error));
                return;
              }
              const cleanWaitStatus = parsedWait.value;
              if (!verifyTargetIdentity(cleanWaitStatus.profile) || (cleanWaitStatus.job && !doesJobMatchDevice(cleanWaitStatus.job, batchDeviceId, cleanWaitStatus.profile.deviceId))) {
                pendingBatchRef.current = null;
                setJobTargetMismatchSynced(true);
                setRobotError('目标设备已变更');
                return;
              }
              setRobotStatus(cleanWaitStatus);
              liveProfile = cleanWaitStatus.profile ?? liveProfile;
              if (cleanWaitStatus.job && cleanWaitStatus.job.jobId === currentJob.jobId) {
                const merged = mergeMonotonicOtaJob(currentJob, cleanWaitStatus.job, { expectedJobId: currentJob.jobId });
                if (merged) {
                  currentJob = merged;
                  commitActiveJob(merged, currentJob.jobId);
                }
              }
            }
            if (currentJob.phase === 'waiting_safe_window') {
              pendingBatchRef.current = {
                host: targetHost,
                deviceId: batchDeviceId,
                jobId: currentJob.jobId,
                currentPkg: pkg,
                remaining: ordered.slice(i + 1),
                completedLabels: [...completedLabels],
              };
              return;
            }
          }
          if (!isFrozenBatchCurrent()) {
            return;
          }
          if (!isTerminalOtaPhase(currentJob.phase)) {
            // 180s inline wait elapsed while the robot is still installing/rebooting: hand off the
            // remaining batch queue to the periodic status poller instead of dropping remaining items.
            pendingBatchRef.current = {
              host: targetHost,
              deviceId: batchDeviceId,
              jobId: currentJob.jobId,
              currentPkg: pkg,
              remaining: ordered.slice(i + 1),
              completedLabels: [...completedLabels],
            };
            return;
          }
          if (currentJob.phase !== 'succeeded') {
            return;
          }
          const doneLabel = formatDirectOtaTargetLabel(describeReleaseTitle(pkg.release), pkg.release.version);
          if (!completedLabels.includes(doneLabel)) {
            completedLabels.push(doneLabel);
            if (mountedRef.current) setCompletedBatchLabels([...completedLabels]);
          }
        }
      }
      if (installedCount > 0 && skippedLatestCount > 0 && isFrozenBatchCurrent()) {
        const rawRefreshed = await readRobotLocalOtaStatus(targetHost).catch(() => null);
        if (rawRefreshed && isFrozenBatchCurrent()) {
          const parsedRefreshed = tryParseRobotLocalOtaStatusPayload(rawRefreshed);
          if (
            parsedRefreshed.ok
            && verifyTargetIdentity(parsedRefreshed.value.profile)
            && (!parsedRefreshed.value.job || doesJobMatchDevice(parsedRefreshed.value.job, batchDeviceId, parsedRefreshed.value.profile.deviceId))
          ) {
            setRobotStatus(parsedRefreshed.value);
          }
        }
      }
      if (installedCount === 0 && skippedLatestCount > 0 && isFrozenBatchCurrent()) {
        setRobotError('机器狗已是最新');
      }
    } catch (err) {
      console.warn('[FirmwareUpdate] runPushBatch failed:', err);
      if (!mountedRef.current) return;
      if (
        activeTransferRef.current !== transferRecord
        || activeRobotHostRef.current !== targetHost
        || connectionEpochRef.current !== frozenConnectionEpoch
      ) {
        return;
      }
      const rawErrMsg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
      if (rawErrMsg.includes('manifest_expired') && currentPkg) {
        markServerExpiredManifest(currentPkg);
      }
      if (transferRecord.invalidated && transferRecord.invalidationReason) {
        // Preserve the truthful invalidation reason already committed (e.g. lanDirectOta revoked or job changed)
        // instead of overwriting it with target_device_mismatch from assertAuthorized().
        return;
      }
      const baseMsg = formatDirectOtaError(err);
      const targetLabel = currentPkg
        ? formatDirectOtaTargetLabel(describeReleaseTitle(currentPkg.release), currentPkg.release.version)
        : '';
      const scopedMsg = targetLabel ? `「${targetLabel}」${baseMsg}` : baseMsg;
      const withCompleted = completedLabels.length > 0
        ? `${scopedMsg}（已成功升级：${completedLabels.join('、')}）`
        : scopedMsg;
      setRobotError(withCompleted);
    } finally {
      if (activeTransferRef.current === transferRecord) {
        activeTransferRef.current = null;
      }
      pushActionLockRef.current = false;
      if (mountedRef.current) {
        setPushing(false);
        setUploadProgress(null);
        setPushBatchInfo(null);
      }
    }
  }, [activeRobotHost, clearServerExpiredRelease, commitActiveJob, doesJobMatchDevice, markServerExpiredManifest, observeRobotOtaStatusCapability, robotStatus?.profile, serverExpiredManifestKeys, setCompletedBatchLabels, setJobTargetMismatchSynced, setRobotError, setRobotStatus, stopPolling]);
  runPushBatchRef.current = runPushBatch;

  const handleConfirmFirstInitUpgrade = useCallback(async () => {
    const targetHost = activeRobotHost;
    const capturedScopeKey = connectionScopeKey;
    const capturedFirstInitGen = firstInitScopeGenRef.current;
    if (
      firstInitActiveGenRef.current !== null
      || !firstInitPromptOpen
      || selectedCachedPackages.length === 0
      || !sharedBootstrapAgent
      || serviceInitializing
      || pushing
      || downloading
    ) return;
    if (connectionScopeKeyRef.current !== capturedScopeKey || firstInitScopeGenRef.current !== capturedFirstInitGen) {
      return;
    }
    if (!targetHost) {
      setRobotError('请输入设备地址');
      return;
    }
    if (!deviceAccount.trim()) {
      setRobotError('请输入用户名');
      return;
    }
    if (!devicePasscode) {
      setRobotError('请输入密码');
      return;
    }
    const preInitDeviceId = robotStatus?.profile?.deviceId?.trim() || null;
    const frozenConnectionEpoch = normalizedConnectionEpoch;
    const frozenMismatchEpoch = renderMismatchEpoch;
    const frozenJobEpoch = renderJobEpoch;
    const isFirstInitCurrent = (): boolean => (
      mountedRef.current
      && connectionScopeKeyRef.current === capturedScopeKey
      && firstInitScopeGenRef.current === capturedFirstInitGen
      && activeRobotHostRef.current === targetHost
      && connectionEpochRef.current === frozenConnectionEpoch
    );
    if (
      activeRobotHostRef.current !== targetHost
      || connectionEpochRef.current !== frozenConnectionEpoch
      || targetMismatchEpochRef.current !== frozenMismatchEpoch
      || jobTargetMismatchRef.current
    ) {
      setRobotError('目标设备已变更');
      return;
    }
    if (
      jobEpochRef.current !== frozenJobEpoch
      || (activeJobRef.current && !isTerminalOtaPhase(activeJobRef.current.phase))
    ) {
      setRobotError('升级任务已变更');
      return;
    }
    firstInitActiveGenRef.current = capturedFirstInitGen;
    targetIntentGenRef.current += 1;
    otaTransferActiveRef.current = true;
    setServiceInitializing(true);
    setRobotError(null);
    setServiceInitProgress({
      transferredBytes: 0,
      totalBytes: sharedBootstrapAgent.sizeBytes,
    });
    try {
      const bootRes = await bootstrapRobotOtaService(targetHost, {
        username: deviceAccount.trim(),
        password: devicePasscode,
        agent: sharedBootstrapAgent,
        onProgress: (progress) => {
          if (isFirstInitCurrent()) setServiceInitProgress(progress);
        },
      });
      if (!isFirstInitCurrent()) return;
      if (bootRes.services?.length) {
        setRobotServices(bootRes.services);
        setRobotServicesHost(targetHost);
      }
      setFirstInitPromptOpen(false);
      setServiceInitializing(false);
      setServiceInitProgress(null);
      const fresh = await refreshRobot(targetHost, { syncCloud: true });
      if (!isFirstInitCurrent()) return;
      if (
        targetMismatchEpochRef.current !== frozenMismatchEpoch
        || jobTargetMismatchRef.current
      ) {
        setRobotError('目标设备已变更');
        return;
      }
      if (fresh?.job && !isTerminalOtaPhase(fresh.job.phase)) {
        setRobotError('升级任务已变更');
        return;
      }
      if (fresh?.lanDirectOta) {
        const freshDeviceId = fresh.profile?.deviceId?.trim() || null;
        // Never silently adopt a newly discovered or changed robot identity right after first-init:
        // - If target deviceId was unknown before init, stop after service setup so the user sees
        //   the newly identified robot and explicitly confirms the upgrade.
        // - If target deviceId was already known before init and changed, abort with mismatch.
        if (!preInitDeviceId) {
          return;
        }
        if (!freshDeviceId || freshDeviceId !== preInitDeviceId) {
          setRobotError('目标设备已变更');
          return;
        }
        const eligible = selectedCachedPackages.filter(
          (pkg) => isReleaseSupportedByApp(pkg.release, INSTALLED_APP_VERSION_NAME)
            && isCachedPackageCompatibleWithRobot(pkg, fresh.profile)
            && isReleaseNewerThanRobot(pkg.release, fresh.profile),
        );
        if (eligible.length > 0) {
          if (packagesRequireSafetyGate(eligible)) {
            const safetyVerdict = evaluateFreshSafetyForGatedOta(fresh);
            if (!safetyVerdict.ok) {
              setRobotError(safetyVerdict.reason || '安全状态未确认');
              return;
            }
          }
          await runPushBatch(eligible, targetHost, [], preInitDeviceId);
        }
      }
    } catch (err) {
      if (!isFirstInitCurrent()) return;
      setRobotError(formatDirectOtaError(err));
      setServiceInitializing(false);
      setServiceInitProgress(null);
    } finally {
      if (firstInitActiveGenRef.current === capturedFirstInitGen) {
        firstInitActiveGenRef.current = null;
      }
    }
  }, [
    activeRobotHost,
    connectionScopeKey,
    deviceAccount,
    devicePasscode,
    downloading,
    firstInitPromptOpen,
    normalizedConnectionEpoch,
    pushing,
    refreshRobot,
    renderJobEpoch,
    renderMismatchEpoch,
    robotStatus?.profile?.deviceId,
    runPushBatch,
    selectedCachedPackages,
    serviceInitializing,
    setFirstInitPromptOpen,
    setRobotError,
    setRobotServices,
    setServiceInitProgress,
    setServiceInitializing,
    sharedBootstrapAgent,
  ]);

  const switchActiveTargetForServiceHost = useCallback((targetHost: string, expectedIntentGen?: number): boolean => {
    const expectedScopeKey = `${targetHost.trim()}|${connectionEpochRef.current ?? ''}`;
    if (activeRobotHostRef.current === targetHost && connectionScopeKeyRef.current === expectedScopeKey) return true;
    // Always read live refs after async service inspection/control so a late response for B
    // can never preempt an OTA transfer or target switch started for A in the meantime.
    if (otaTransferActiveRef.current) {
      return false;
    }
    if (expectedIntentGen !== undefined && targetIntentGenRef.current !== expectedIntentGen) {
      return false;
    }
    stopPolling();
    pendingBatchRef.current = null;
    missingJobPollsRef.current = { jobId: '', count: 0 };
    advanceScopeForTargetHost(targetHost, { preserveServicesPanel: true });
    activeRobotHostRef.current = targetHost;
    setConnectedOverrideHost(targetHost);
    setJobUnreachable(false);
    setJobTargetMismatchSynced(false);
    clearActiveJob();
    setRobotStatus(null);
    return true;
  }, [advanceScopeForTargetHost, clearActiveJob, setJobTargetMismatchSynced, setRobotStatus, stopPolling]);

  const handleInspectServices = useCallback(async () => {
    const targetHost = deviceHost.trim() || activeRobotHost;
    let activeScopeKey = connectionScopeKey;
    const capturedServiceGen = serviceActionGenRef.current;
    if (servicesBusyUnit || serviceInitializing) return;
    if (connectionScopeKeyRef.current !== activeScopeKey || serviceActionGenRef.current !== capturedServiceGen) return;
    if (!targetHost) {
      setRobotError('请输入设备地址');
      return;
    }
    if (!deviceAccount.trim()) {
      setRobotError('请输入用户名');
      return;
    }
    if (!devicePasscode) {
      setRobotError('请输入密码');
      return;
    }
    const intentGen = targetIntentGenRef.current;
    const isServiceOpCurrent = (): boolean => (
      mountedRef.current
      && connectionScopeKeyRef.current === activeScopeKey
      && serviceActionGenRef.current === capturedServiceGen
    );
    setServicesBusyUnit('inspect');
    setRobotError(null);
    try {
      const snap = await inspectRobotServicesOverHotspot(targetHost, {
        username: deviceAccount.trim(),
        password: devicePasscode,
      });
      if (!isServiceOpCurrent()) return;
      const canSyncTarget = switchActiveTargetForServiceHost(targetHost, intentGen);
      if (canSyncTarget) {
        activeScopeKey = connectionScopeKeyRef.current;
      }
      if (canSyncTarget || activeRobotHostRef.current === targetHost) {
        setRobotServices(snap.services);
        setRobotServicesHost(targetHost);
      }
      if (snap.lanDirectOta && canSyncTarget) {
        void refreshRobot(targetHost, { syncCloud: true });
      }
    } catch (err) {
      if (!isServiceOpCurrent()) return;
      setRobotError(formatDirectOtaError(err));
    } finally {
      if (isServiceOpCurrent()) setServicesBusyUnit(null);
    }
  }, [
    activeRobotHost,
    connectionScopeKey,
    deviceAccount,
    deviceHost,
    devicePasscode,
    refreshRobot,
    serviceInitializing,
    servicesBusyUnit,
    setRobotError,
    setRobotServices,
    switchActiveTargetForServiceHost,
  ]);

  const handleControlService = useCallback(async (unit: string, action: RobotServiceAction) => {
    const targetHost = deviceHost.trim() || activeRobotHost;
    let activeScopeKey = connectionScopeKey;
    const capturedServiceGen = serviceActionGenRef.current;
    if (servicesBusyUnit || serviceInitializing) return;
    if (connectionScopeKeyRef.current !== activeScopeKey || serviceActionGenRef.current !== capturedServiceGen) return;
    if (!targetHost || !deviceAccount.trim() || !devicePasscode) {
      setRobotError('请输入用户名、地址和密码');
      return;
    }
    const servicesForTarget = robotServicesHost === targetHost ? robotServices : null;
    if (!servicesForTarget) {
      setRobotError('请先读取服务状态');
      return;
    }
    const intentGen = targetIntentGenRef.current;
    const isServiceOpCurrent = (): boolean => (
      mountedRef.current
      && connectionScopeKeyRef.current === activeScopeKey
      && serviceActionGenRef.current === capturedServiceGen
    );
    setServicesBusyUnit(unit);
    setRobotError(null);
    try {
      const otaMissing = unit === 'all'
        && Boolean(servicesForTarget.some((s) => s.unit === ROBOT_OTA_SERVICE_UNIT && !s.installed));
      if ((unit === ROBOT_OTA_SERVICE_UNIT && action === 'start' && !servicesForTarget.find((s) => s.unit === ROBOT_OTA_SERVICE_UNIT)?.installed) || otaMissing) {
        if (sharedBootstrapAgent) {
          const bootRes = await bootstrapRobotOtaService(targetHost, {
            username: deviceAccount.trim(),
            password: devicePasscode,
            agent: sharedBootstrapAgent,
          });
          if (!isServiceOpCurrent()) return;
          const canSyncTarget = switchActiveTargetForServiceHost(targetHost, intentGen);
          if (canSyncTarget) {
            activeScopeKey = connectionScopeKeyRef.current;
          }
          if ((canSyncTarget || activeRobotHostRef.current === targetHost) && bootRes.services?.length) {
            setRobotServices(bootRes.services);
            setRobotServicesHost(targetHost);
          }
          if (canSyncTarget) {
            await refreshRobot(targetHost, { syncCloud: true });
          }
          return;
        }
      }
      const snap = await controlRobotServiceOverHotspot(targetHost, {
        username: deviceAccount.trim(),
        password: devicePasscode,
        unit,
        action,
      });
      if (!isServiceOpCurrent()) return;
      const canSyncTarget = switchActiveTargetForServiceHost(targetHost, intentGen);
      if (canSyncTarget) {
        activeScopeKey = connectionScopeKeyRef.current;
      }
      if (canSyncTarget || activeRobotHostRef.current === targetHost) {
        setRobotServices(snap.services);
        setRobotServicesHost(targetHost);
      }
      if (canSyncTarget && (snap.lanDirectOta || unit === ROBOT_OTA_SERVICE_UNIT || unit === 'all')) {
        void refreshRobot(targetHost, { syncCloud: true });
      }
    } catch (err) {
      if (!isServiceOpCurrent()) return;
      setRobotError(formatDirectOtaError(err));
    } finally {
      if (isServiceOpCurrent()) setServicesBusyUnit(null);
    }
  }, [
    activeRobotHost,
    connectionScopeKey,
    deviceAccount,
    deviceHost,
    devicePasscode,
    refreshRobot,
    robotServices,
    robotServicesHost,
    serviceInitializing,
    servicesBusyUnit,
    setRobotError,
    setRobotServices,
    sharedBootstrapAgent,
    switchActiveTargetForServiceHost,
  ]);

  const handleRetrySafeInstall = useCallback(async (boundTarget?: BoundOtaJobTarget | null) => {
    if (!activeRobotHost || !activeJob || jobActionBusy || safeStateBusy || jobActionLockRef.current || safePrepLockRef.current) return;
    if (jobTargetMismatch || jobTargetMismatchRef.current) {
      setRobotError('目标设备已变更');
      return;
    }
    const expectedHost = boundTarget ? boundTarget.host : activeRobotHost;
    const frozenConnectionEpoch = boundTarget ? boundTarget.connectionEpoch : connectionEpochRef.current;
    const frozenMismatchEpoch = boundTarget ? boundTarget.mismatchEpoch : targetMismatchEpochRef.current;
    const targetJobId = boundTarget ? boundTarget.jobId : activeJob.jobId;
    if (!isCanonicalOtaId(targetJobId)) {
      setRobotError('升级任务异常');
      return;
    }
    const myJobEpoch = boundTarget ? boundTarget.jobEpoch : jobEpochRef.current;
    if (
      activeRobotHostRef.current !== expectedHost
      || connectionEpochRef.current !== frozenConnectionEpoch
      || targetMismatchEpochRef.current !== frozenMismatchEpoch
      || jobTargetMismatchRef.current
    ) {
      setRobotError('目标设备已变更');
      return;
    }
    if (
      jobEpochRef.current !== myJobEpoch
      || activeJobRef.current?.jobId !== targetJobId
      || activeJobRef.current?.phase !== 'waiting_safe_window'
    ) {
      setRobotError('升级任务已变更');
      return;
    }
    if (
      frozenConnectionEpoch !== null
      && activeJobConnectionEpochRef.current !== null
      && activeJobConnectionEpochRef.current !== frozenConnectionEpoch
    ) {
      stopPolling();
      pendingBatchRef.current = null;
      setJobTargetMismatchSynced(true);
      setRobotError('目标设备已变更');
      return;
    }
    const expectedDeviceId = pendingBatchRef.current?.deviceId?.trim()
      || boundTarget?.deviceId?.trim()
      || activeJob.deviceId?.trim()
      || robotStatus?.profile?.deviceId?.trim()
      || null;
    if (!expectedDeviceId) {
      setRobotError('目标设备身份未确认');
      return;
    }
    const isFrozenRetryTargetCurrent = (): boolean => (
      mountedRef.current
      && activeRobotHostRef.current === expectedHost
      && connectionEpochRef.current === frozenConnectionEpoch
      && targetMismatchEpochRef.current === frozenMismatchEpoch
      && !jobTargetMismatchRef.current
    );
    const frozenCapEpoch = otaCapabilityRevokeEpochRef.current;
    const frozenSafetyEpoch = otaSafetyUnsafeEpochRef.current;
    const retryReadSeq = ++otaStatusReadSeqRef.current;
    jobActionLockRef.current = true;
    setJobActionBusy(true);
    setRobotError(null);
    try {
      const rawFreshStatus = await readRobotLocalOtaStatus(expectedHost).catch(() => null);
      if (!isFrozenRetryTargetCurrent()) return;
      if (
        otaCapabilityRevokeEpochRef.current !== frozenCapEpoch
        || otaSafetyUnsafeEpochRef.current !== frozenSafetyEpoch
        || retryReadSeq < latestCommittedStatusSeqRef.current
      ) {
        setRobotError(
          otaCapabilityRevokeEpochRef.current !== frozenCapEpoch
            ? '设备未开启直连升级'
            : '安全状态未确认',
        );
        return;
      }
      if (jobEpochRef.current !== myJobEpoch || activeJobRef.current?.jobId !== targetJobId) {
        setRobotError('升级任务已变更');
        return;
      }
      if (!rawFreshStatus) {
        setRobotError('安全状态未确认');
        return;
      }
      const parsedRetry = tryParseRobotLocalOtaStatusPayload(rawFreshStatus);
      if (!parsedRetry.ok) {
        stopPolling();
        pendingBatchRef.current = null;
        setJobTargetMismatchSynced(true);
        setRobotError(formatDirectOtaError(parsedRetry.error));
        return;
      }
      const freshStatus = parsedRetry.value;
      const freshDeviceId = readSafeDeviceId(freshStatus.profile.deviceId);
      if (!freshDeviceId || freshDeviceId !== expectedDeviceId) {
        stopPolling();
        pendingBatchRef.current = null;
        setJobTargetMismatchSynced(true);
        setRobotError('目标设备已变更');
        return;
      }
      if (freshStatus.job && !doesJobMatchDevice(freshStatus.job, expectedDeviceId, freshDeviceId)) {
        stopPolling();
        pendingBatchRef.current = null;
        setJobTargetMismatchSynced(true);
        setRobotError('目标设备已变更');
        return;
      }
      if (!observeRobotOtaStatusCapability(freshStatus, retryReadSeq)) {
        return;
      }
      setRobotStatus(freshStatus);
      if (freshStatus.lanDirectOta !== true) {
        setRobotError('设备未开启直连升级');
        return;
      }
      if (!freshStatus.job || freshStatus.job.jobId !== targetJobId) {
        if (freshStatus.job) {
          commitAndReconcileJob(freshStatus.job, freshStatus.profile, expectedHost, undefined, expectedDeviceId);
        }
        setRobotError('升级任务已变更');
        return;
      }
      if (freshStatus.job.phase !== 'waiting_safe_window') {
        commitAndReconcileJob(freshStatus.job, freshStatus.profile, expectedHost, targetJobId, expectedDeviceId);
        return;
      }
      const verdict = evaluateFreshSafetyForGatedOta(freshStatus);
      if (!verdict.ok) {
        setRobotError(verdict.reason || '安全状态未确认');
        return;
      }
      if (!canStillRetryJob(expectedHost, targetJobId, myJobEpoch, frozenConnectionEpoch, frozenMismatchEpoch, frozenCapEpoch, frozenSafetyEpoch)) {
        return;
      }
      const rawJob = await retryRobotLocalOtaInstall(expectedHost, targetJobId);
      if (
        isFrozenRetryTargetCurrent()
        && jobEpochRef.current === myJobEpoch
        && activeJobRef.current?.jobId === targetJobId
      ) {
        let job: RobotLocalOtaJob;
        try {
          job = parseRobotLocalOtaJobReceipt(rawJob, 'install');
        } catch (parseErr) {
          setRobotError(formatDirectOtaError(parseErr));
          return;
        }
        if (job.jobId !== targetJobId) {
          setRobotError('升级任务已变更');
          return;
        }
        commitAndReconcileJob(job, freshStatus.profile, expectedHost, targetJobId, expectedDeviceId);
      }
    } catch (err) {
      if (isAlreadyAdvancingInstallError(err)) {
        const rawFresh = await readRobotLocalOtaStatus(expectedHost).catch(() => null);
        const parsedFresh = rawFresh ? tryParseRobotLocalOtaStatusPayload(rawFresh) : null;
        const fresh = parsedFresh?.ok ? parsedFresh.value : null;
        const freshId = readSafeDeviceId(fresh?.profile?.deviceId);
        if (
          isFrozenRetryTargetCurrent()
          && jobEpochRef.current === myJobEpoch
          && activeJobRef.current?.jobId === targetJobId
          && fresh?.job
          && fresh.job.jobId === targetJobId
          && fresh.job.phase !== 'waiting_safe_window'
          && freshId === expectedDeviceId
          && doesJobMatchDevice(fresh.job, expectedDeviceId, freshId)
        ) {
          setRobotStatus(fresh);
          commitAndReconcileJob(fresh.job, fresh.profile, expectedHost, targetJobId, expectedDeviceId);
          return;
        }
      }
      if (mountedRef.current && isFrozenRetryTargetCurrent()) setRobotError(formatDirectOtaError(err));
    } finally {
      jobActionLockRef.current = false;
      if (mountedRef.current) setJobActionBusy(false);
    }
  }, [activeJob, activeRobotHost, canStillRetryJob, commitAndReconcileJob, doesJobMatchDevice, jobActionBusy, jobTargetMismatch, robotStatus?.profile?.deviceId, safeStateBusy, setJobTargetMismatchSynced, stopPolling]);

  const handleCancelJob = useCallback(async (boundTarget?: BoundOtaJobTarget | null) => {
    if (!activeRobotHost || !activeJob || jobActionBusy || safeStateBusy || jobActionLockRef.current || safePrepLockRef.current) return;
    if (jobTargetMismatch || jobTargetMismatchRef.current) {
      setRobotError('目标设备已变更');
      return;
    }
    const expectedHost = boundTarget ? boundTarget.host : activeRobotHost;
    const frozenConnectionEpoch = boundTarget ? boundTarget.connectionEpoch : connectionEpochRef.current;
    const frozenMismatchEpoch = boundTarget ? boundTarget.mismatchEpoch : targetMismatchEpochRef.current;
    const targetJobId = boundTarget ? boundTarget.jobId : activeJob.jobId;
    if (!isCanonicalOtaId(targetJobId)) {
      setRobotError('升级任务异常');
      return;
    }
    const myJobEpoch = boundTarget ? boundTarget.jobEpoch : jobEpochRef.current;
    if (
      activeRobotHostRef.current !== expectedHost
      || connectionEpochRef.current !== frozenConnectionEpoch
      || targetMismatchEpochRef.current !== frozenMismatchEpoch
      || jobTargetMismatchRef.current
    ) {
      setRobotError('目标设备已变更');
      return;
    }
    if (
      jobEpochRef.current !== myJobEpoch
      || activeJobRef.current?.jobId !== targetJobId
      || !canCancelOtaPhase(activeJobRef.current.phase)
    ) {
      setRobotError('升级任务已变更');
      return;
    }
    if (
      frozenConnectionEpoch !== null
      && activeJobConnectionEpochRef.current !== null
      && activeJobConnectionEpochRef.current !== frozenConnectionEpoch
    ) {
      stopPolling();
      pendingBatchRef.current = null;
      setJobTargetMismatchSynced(true);
      setRobotError('目标设备已变更');
      return;
    }
    const expectedDeviceId = pendingBatchRef.current?.deviceId?.trim()
      || boundTarget?.deviceId?.trim()
      || activeJob.deviceId?.trim()
      || robotStatus?.profile?.deviceId?.trim()
      || null;
    if (!expectedDeviceId) {
      setRobotError('目标设备身份未确认');
      return;
    }
    const isFrozenCancelSessionCurrent = (): boolean => (
      mountedRef.current
      && activeRobotHostRef.current === expectedHost
      && connectionEpochRef.current === frozenConnectionEpoch
      && targetMismatchEpochRef.current === frozenMismatchEpoch
      && !jobTargetMismatchRef.current
      && jobEpochRef.current === myJobEpoch
      && activeJobRef.current?.jobId === targetJobId
    );
    const isFrozenCancelTargetCurrent = (): boolean => (
      isFrozenCancelSessionCurrent()
      && Boolean(activeJobRef.current && canCancelOtaPhase(activeJobRef.current.phase))
    );
    jobActionLockRef.current = true;
    setJobActionBusy(true);
    setRobotError(null);
    const applyTerminalCancelOutcome = (
      job: RobotLocalOtaJob,
      profile: RobotLocalOtaStatus['profile'] | null | undefined,
    ) => {
      if (!isFrozenCancelSessionCurrent() || job.jobId !== targetJobId) {
        return;
      }
      if (!doesJobMatchDevice(job, expectedDeviceId, profile?.deviceId)) {
        stopPolling();
        pendingBatchRef.current = null;
        setJobTargetMismatchSynced(true);
        setRobotError('目标设备已变更');
        return;
      }
      commitActiveJob(job, targetJobId);
      if (job.phase === 'cancelled') {
        if (pendingBatchRef.current?.jobId === targetJobId) {
          pendingBatchRef.current = null;
        }
        stopPolling();
      } else if (isTerminalOtaPhase(job.phase)) {
        stopPolling();
        reconcileTerminalJobBatch(job, profile, expectedHost);
      }
    };
    try {
      const preStatus = await readRobotLocalOtaStatus(expectedHost).catch(() => null);
      if (!isFrozenCancelTargetCurrent()) return;
      if (!preStatus) {
        setRobotError('目标设备身份未确认');
        return;
      }
      const preDeviceId = preStatus.profile?.deviceId?.trim() || null;
      if (
        !preDeviceId
        || preDeviceId !== expectedDeviceId
        || (preStatus.job && !doesJobMatchDevice(preStatus.job, expectedDeviceId, preDeviceId))
      ) {
        stopPolling();
        pendingBatchRef.current = null;
        setJobTargetMismatchSynced(true);
        setRobotError('目标设备已变更');
        return;
      }
      setRobotStatus(preStatus);
      if (!preStatus.job || preStatus.job.jobId !== targetJobId) {
        if (preStatus.job) {
          commitAndReconcileJob(preStatus.job, preStatus.profile, expectedHost, undefined, expectedDeviceId);
        }
        setRobotError('升级任务已变更');
        return;
      }
      if (isTerminalOtaPhase(preStatus.job.phase)) {
        applyTerminalCancelOutcome(preStatus.job, preStatus.profile);
        return;
      }
      if (!canCancelOtaPhase(preStatus.job.phase)) {
        commitAndReconcileJob(preStatus.job, preStatus.profile, expectedHost, targetJobId, expectedDeviceId);
        return;
      }
      // Re-verify live activeJobRef.current.phase right before POST /cancel so an earlier hung
      // pre-check returning waiting_safe_window cannot cancel a job that poll already saw installing.
      if (!isFrozenCancelTargetCurrent()) {
        return;
      }
      const job = await cancelRobotLocalOtaJob(expectedHost, targetJobId);
      if (!isFrozenCancelSessionCurrent()) {
        return;
      }
      applyTerminalCancelOutcome(job, preStatus.profile);
    } catch (err) {
      if (!isFrozenCancelSessionCurrent()) {
        return;
      }
      setRobotError(formatDirectOtaError(err));
      // Keep pendingBatchRef and automatic polling alive when cancel fails (e.g. timeout or
      // already installing); immediately reconcile live status so UI stays truthful.
      const fresh = await readRobotLocalOtaStatus(expectedHost).catch(() => null);
      if (!isFrozenCancelSessionCurrent()) {
        return;
      }
      if (fresh) {
        const freshDev = fresh.profile?.deviceId?.trim() || null;
        if (
          !freshDev
          || freshDev !== expectedDeviceId
          || (fresh.job && !doesJobMatchDevice(fresh.job, expectedDeviceId, freshDev))
        ) {
          stopPolling();
          pendingBatchRef.current = null;
          setJobTargetMismatchSynced(true);
          setRobotError('目标设备已变更');
          return;
        }
        setRobotStatus(fresh);
        if (fresh.job && fresh.job.jobId === targetJobId) {
          applyTerminalCancelOutcome(fresh.job, fresh.profile);
        }
      }
    } finally {
      jobActionLockRef.current = false;
      if (mountedRef.current) setJobActionBusy(false);
    }
  }, [activeJob, activeRobotHost, commitActiveJob, commitAndReconcileJob, doesJobMatchDevice, jobActionBusy, jobTargetMismatch, reconcileTerminalJobBatch, robotStatus?.profile?.deviceId, safeStateBusy, setJobTargetMismatchSynced, stopPolling]);

  const waitForSafeRobotStatus = useCallback(async (
    targetHost: string | null,
    waitingJobId?: string | null,
    expectedJobEpoch?: number,
  ): Promise<RobotLocalOtaStatus | null> => {
    if (!targetHost) return null;
    let latest: RobotLocalOtaStatus | null = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, 750));
      }
      if (!mountedRef.current || activeRobotHostRef.current !== targetHost) return null;
      if (
        activeSafePrepConnectionEpochRef.current !== null
        && connectionEpochRef.current !== activeSafePrepConnectionEpochRef.current
      ) {
        return null;
      }
      if (
        activeSafePrepMismatchEpochRef.current !== null
        && (targetMismatchEpochRef.current !== activeSafePrepMismatchEpochRef.current || jobTargetMismatchRef.current)
      ) {
        return null;
      }
      const attemptReadSeq = ++otaStatusReadSeqRef.current;
      const status = await readRobotLocalOtaStatus(targetHost).catch(() => null);
      if (!mountedRef.current || activeRobotHostRef.current !== targetHost) return null;
      if (
        activeSafePrepConnectionEpochRef.current !== null
        && connectionEpochRef.current !== activeSafePrepConnectionEpochRef.current
      ) {
        return null;
      }
      if (
        activeSafePrepMismatchEpochRef.current !== null
        && (targetMismatchEpochRef.current !== activeSafePrepMismatchEpochRef.current || jobTargetMismatchRef.current)
      ) {
        return null;
      }
      if (status) {
        const expectedDev = activeSafePrepDeviceIdRef.current;
        const liveDev = status.profile?.deviceId?.trim() || null;
        if (
          (expectedDev && (!liveDev || liveDev !== expectedDev))
          || (status.job && !doesJobMatchDevice(status.job, expectedDev ?? liveDev, liveDev))
        ) {
          return status;
        }
        if (attemptReadSeq < latestCommittedStatusSeqRef.current) {
          continue;
        }
        const parsedAttempt = tryParseRobotLocalOtaStatusPayload(status);
        if (parsedAttempt.ok) {
          observeRobotOtaStatusCapability(parsedAttempt.value, attemptReadSeq);
        } else {
          latestCommittedStatusSeqRef.current = attemptReadSeq;
        }
        latest = status;
        setRobotStatus(status);
        if (
          waitingJobId
          && status.job
          && status.job.jobId === waitingJobId
          && status.job.phase !== 'waiting_safe_window'
        ) {
          if (expectedJobEpoch === undefined || jobEpochRef.current === expectedJobEpoch) {
            commitAndReconcileJob(status.job, status.profile, targetHost, waitingJobId, expectedDev ?? liveDev);
          }
          lastSafeVerifyCapabilityEpochRef.current = otaCapabilityRevokeEpochRef.current;
          lastSafeVerifySafetyEpochRef.current = otaSafetyUnsafeEpochRef.current;
          return status;
        }
        const ready = evaluateFreshSafetyForGatedOta(status).ok;
        if (ready) {
          lastSafeVerifyCapabilityEpochRef.current = otaCapabilityRevokeEpochRef.current;
          lastSafeVerifySafetyEpochRef.current = otaSafetyUnsafeEpochRef.current;
          return status;
        }
      }
    }
    lastSafeVerifyCapabilityEpochRef.current = otaCapabilityRevokeEpochRef.current;
    lastSafeVerifySafetyEpochRef.current = otaSafetyUnsafeEpochRef.current;
    return latest;
  }, [commitAndReconcileJob, doesJobMatchDevice, observeRobotOtaStatusCapability, setRobotStatus]);

  const handleEnterSafeState = useCallback(async (
    boundTarget?: BoundOtaJobTarget | BoundStandaloneSafeTarget | null,
  ) => {
    if (
      !canControlActiveTarget
      || !onEnterSafeState
      || !activeRobotHost
      || safeStateBusy
      || jobActionBusy
      || safePrepLockRef.current
      || jobActionLockRef.current
    ) return;
    if (jobTargetMismatch || jobTargetMismatchRef.current) {
      setRobotError('目标设备已变更');
      return;
    }
    const hasBoundJob = Boolean(boundTarget && 'jobId' in boundTarget);
    const hasBoundStandalone = Boolean(boundTarget && 'standalone' in boundTarget);
    const expectedHost = boundTarget ? boundTarget.host : activeRobotHost;
    const frozenConnectionEpoch = boundTarget ? boundTarget.connectionEpoch : connectionEpochRef.current;
    const frozenMismatchEpoch = boundTarget ? boundTarget.mismatchEpoch : targetMismatchEpochRef.current;
    const myJobEpoch = boundTarget ? boundTarget.jobEpoch : jobEpochRef.current;
    if (
      activeRobotHostRef.current !== expectedHost
      || connectionEpochRef.current !== frozenConnectionEpoch
      || targetMismatchEpochRef.current !== frozenMismatchEpoch
      || jobTargetMismatchRef.current
    ) {
      setRobotError('目标设备已变更');
      return;
    }
    let waitingId: string | null = null;
    if (hasBoundJob) {
      const boundJob = boundTarget as BoundOtaJobTarget;
      if (
        jobEpochRef.current !== myJobEpoch
        || activeJobRef.current?.jobId !== boundJob.jobId
        || activeJobRef.current?.phase !== 'waiting_safe_window'
      ) {
        setRobotError('升级任务已变更');
        return;
      }
      waitingId = boundJob.jobId;
    } else if (hasBoundStandalone) {
      if (
        jobEpochRef.current !== myJobEpoch
        || (activeJobRef.current && !isTerminalOtaPhase(activeJobRef.current.phase))
      ) {
        setRobotError('升级任务已变更');
        return;
      }
      waitingId = null;
    } else {
      waitingId = activeJobRef.current?.phase === 'waiting_safe_window' ? activeJobRef.current.jobId : null;
    }
    if (
      waitingId
      && frozenConnectionEpoch !== null
      && activeJobConnectionEpochRef.current !== null
      && activeJobConnectionEpochRef.current !== frozenConnectionEpoch
    ) {
      stopPolling();
      pendingBatchRef.current = null;
      setJobTargetMismatchSynced(true);
      setRobotError('目标设备已变更');
      return;
    }
    const expectedDeviceId = pendingBatchRef.current?.deviceId?.trim()
      || (hasBoundJob ? (boundTarget as BoundOtaJobTarget).deviceId?.trim() : null)
      || activeJob?.deviceId?.trim()
      || robotStatus?.profile?.deviceId?.trim()
      || null;
    if (!expectedDeviceId) {
      setRobotError('目标设备身份未确认');
      return;
    }
    const isFrozenSafeTargetCurrent = (): boolean => (
      mountedRef.current
      && activeRobotHostRef.current === expectedHost
      && connectionEpochRef.current === frozenConnectionEpoch
      && targetMismatchEpochRef.current === frozenMismatchEpoch
      && !jobTargetMismatchRef.current
    );
    const preSafeCapEpoch = otaCapabilityRevokeEpochRef.current;
    const preSafeReadSeq = ++otaStatusReadSeqRef.current;
    safePrepLockRef.current = true;
    targetIntentGenRef.current += 1;
    otaTransferActiveRef.current = true;
    setSafeStateBusy(true);
    setSafePrepStep('sitting');
    setRobotError(null);
    try {
      const rawPreStatus = await readRobotLocalOtaStatus(expectedHost);
      if (!isFrozenSafeTargetCurrent()) return;
      if (otaCapabilityRevokeEpochRef.current !== preSafeCapEpoch || preSafeReadSeq < latestCommittedStatusSeqRef.current) {
        setRobotError(
          otaCapabilityRevokeEpochRef.current !== preSafeCapEpoch
            ? '设备未开启直连升级'
            : '安全状态未确认',
        );
        return;
      }
      const parsedPre = tryParseRobotLocalOtaStatusPayload(rawPreStatus);
      if (!parsedPre.ok) {
        setRobotError(formatDirectOtaError(parsedPre.error));
        return;
      }
      const preStatus = parsedPre.value;
      const preDeviceId = readSafeDeviceId(preStatus.profile.deviceId);
      if (
        !preDeviceId
        || preDeviceId !== expectedDeviceId
        || (preStatus.job && !doesJobMatchDevice(preStatus.job, expectedDeviceId, preDeviceId))
      ) {
        stopPolling();
        pendingBatchRef.current = null;
        setJobTargetMismatchSynced(true);
        setRobotError('目标设备已变更');
        return;
      }
      if (!observeRobotOtaStatusCapability(preStatus, preSafeReadSeq)) {
        setRobotError('安全状态未确认');
        return;
      }
      if (preStatus.lanDirectOta !== true) {
        setRobotStatus(preStatus);
        setRobotError('设备未开启直连升级');
        return;
      }
      if (waitingId) {
        if (jobEpochRef.current !== myJobEpoch || activeJobRef.current?.jobId !== waitingId) {
          setRobotError('升级任务已变更');
          return;
        }
        if (!preStatus.job || preStatus.job.jobId !== waitingId) {
          setRobotStatus(preStatus);
          if (preStatus.job) {
            commitAndReconcileJob(preStatus.job, preStatus.profile, expectedHost, undefined, expectedDeviceId);
          }
          setRobotError('升级任务已变更');
          return;
        }
        if (preStatus.job.phase !== 'waiting_safe_window') {
          setRobotStatus(preStatus);
          commitAndReconcileJob(preStatus.job, preStatus.profile, expectedHost, waitingId, expectedDeviceId);
          return;
        }
        if (!canStillRetryJob(expectedHost, waitingId, myJobEpoch, frozenConnectionEpoch, frozenMismatchEpoch)) {
          return;
        }
      } else {
        // Standalone safe-prep expects no live nonterminal OTA job; abort BEFORE hardware action
        // if an active job appeared on the robot before or during the pre-check GET.
        if (
          (hasBoundStandalone && jobEpochRef.current !== myJobEpoch)
          || (activeJobRef.current && !isTerminalOtaPhase(activeJobRef.current.phase))
          || (preStatus.job && !isTerminalOtaPhase(preStatus.job.phase))
        ) {
          setRobotStatus(preStatus);
          if (preStatus.job) {
            commitAndReconcileJob(preStatus.job, preStatus.profile, expectedHost, undefined, expectedDeviceId);
          }
          setRobotError('升级任务已变更');
          return;
        }
      }
      const verifiedDeviceId = expectedDeviceId;
      activeSafePrepDeviceIdRef.current = verifiedDeviceId;
      activeSafePrepConnectionEpochRef.current = frozenConnectionEpoch;
      activeSafePrepMismatchEpochRef.current = frozenMismatchEpoch;
      setRobotStatus(preStatus);
      await onEnterSafeState((step) => {
        if (mountedRef.current) setSafePrepStep(step);
      }, expectedHost, verifiedDeviceId, frozenConnectionEpoch);
      if (!isFrozenSafeTargetCurrent()) return;
      if (mountedRef.current) setSafePrepStep('verifying');
      const rawFresh = await waitForSafeRobotStatus(expectedHost, waitingId, myJobEpoch);
      if (!isFrozenSafeTargetCurrent()) return;
      const parsedFresh = rawFresh ? tryParseRobotLocalOtaStatusPayload(rawFresh) : null;
      if (parsedFresh && !parsedFresh.ok) {
        setRobotError(formatDirectOtaError(parsedFresh.error));
        return;
      }
      const fresh = parsedFresh?.ok ? parsedFresh.value : null;
      const freshDeviceId = readSafeDeviceId(fresh?.profile?.deviceId);
      if (
        !freshDeviceId
        || freshDeviceId !== verifiedDeviceId
        || (fresh?.job && !doesJobMatchDevice(fresh.job, verifiedDeviceId, freshDeviceId))
      ) {
        stopPolling();
        pendingBatchRef.current = null;
        setJobTargetMismatchSynced(true);
        setRobotError('目标设备已变更');
        return;
      }
      if (waitingId) {
        if (jobEpochRef.current !== myJobEpoch || activeJobRef.current?.jobId !== waitingId) {
          setRobotError('升级任务已变更');
          return;
        }
        if (fresh?.job && fresh.job.jobId === waitingId && fresh.job.phase !== 'waiting_safe_window') {
          commitAndReconcileJob(fresh.job, fresh.profile, expectedHost, waitingId, verifiedDeviceId);
          return;
        }
        if (!canStillRetryJob(expectedHost, waitingId, myJobEpoch, frozenConnectionEpoch, frozenMismatchEpoch)) {
          return;
        }
      } else {
        // Standalone safe-prep expects no live nonterminal OTA job; abort if an active job
        // appeared on the robot during safe-prep verification.
        if (
          (hasBoundStandalone && jobEpochRef.current !== myJobEpoch)
          || (activeJobRef.current && !isTerminalOtaPhase(activeJobRef.current.phase))
          || (fresh?.job && !isTerminalOtaPhase(fresh.job.phase))
        ) {
          if (fresh) {
            setRobotStatus(fresh);
          }
          if (fresh?.job) {
            commitAndReconcileJob(fresh.job, fresh.profile, expectedHost, undefined, verifiedDeviceId);
          }
          setRobotError('升级任务已变更');
          return;
        }
      }
      const safetyVerdict = evaluateFreshSafetyForGatedOta(fresh);
      const verifiedPostCapEpoch = lastSafeVerifyCapabilityEpochRef.current;
      const verifiedPostSafetyEpoch = lastSafeVerifySafetyEpochRef.current;
      if (expectedHost && waitingId && safetyVerdict.ok) {
        if (
          otaCapabilityRevokeEpochRef.current !== verifiedPostCapEpoch
          || otaSafetyUnsafeEpochRef.current !== verifiedPostSafetyEpoch
        ) {
          setRobotError(
            otaCapabilityRevokeEpochRef.current !== verifiedPostCapEpoch
              ? '设备未开启直连升级'
              : '安全状态未确认',
          );
          return;
        }
        if (fresh?.lanDirectOta !== true) {
          if (fresh) setRobotStatus(fresh);
          setRobotError('设备未开启直连升级');
          return;
        }
        if (!fresh?.job || fresh.job.jobId !== waitingId) {
          if (fresh?.job && jobEpochRef.current === myJobEpoch) {
            commitAndReconcileJob(fresh.job, fresh.profile, expectedHost, undefined, verifiedDeviceId);
          }
          setRobotError('升级任务已变更');
          return;
        }
        if (!canStillRetryJob(expectedHost, waitingId, myJobEpoch, frozenConnectionEpoch, frozenMismatchEpoch, verifiedPostCapEpoch, verifiedPostSafetyEpoch)) {
          return;
        }
        try {
          const retried = await retryRobotLocalOtaInstall(expectedHost, waitingId);
          if (
            isFrozenSafeTargetCurrent()
            && jobEpochRef.current === myJobEpoch
            && activeJobRef.current?.jobId === waitingId
          ) {
            if (retried.jobId !== waitingId) {
              setRobotError('升级任务已变更');
              return;
            }
            commitAndReconcileJob(retried, fresh.profile, expectedHost, waitingId, verifiedDeviceId);
          }
        } catch (retryErr) {
          if (isAlreadyAdvancingInstallError(retryErr)) {
            const latest = await readRobotLocalOtaStatus(expectedHost).catch(() => null);
            const latestDev = latest?.profile?.deviceId?.trim() || null;
            if (
              isFrozenSafeTargetCurrent()
              && jobEpochRef.current === myJobEpoch
              && activeJobRef.current?.jobId === waitingId
              && latestDev === verifiedDeviceId
              && latest?.job
              && latest.job.jobId === waitingId
              && doesJobMatchDevice(latest.job, verifiedDeviceId, latestDev)
            ) {
              setRobotStatus(latest);
              commitAndReconcileJob(latest.job, latest.profile, expectedHost, waitingId, verifiedDeviceId);
              return;
            }
          }
          throw retryErr;
        }
      } else if (!safetyVerdict.ok) {
        setRobotError(safetyVerdict.reason || '安全状态未确认');
      }
    } catch (err) {
      if (mountedRef.current && isFrozenSafeTargetCurrent()) setRobotError(formatDirectOtaError(err));
    } finally {
      safePrepLockRef.current = false;
      activeSafePrepDeviceIdRef.current = null;
      activeSafePrepConnectionEpochRef.current = null;
      activeSafePrepMismatchEpochRef.current = null;
      if (mountedRef.current) {
        setSafeStateBusy(false);
        setSafePrepStep(null);
      }
    }
  }, [activeJob, activeRobotHost, canControlActiveTarget, canStillRetryJob, commitAndReconcileJob, doesJobMatchDevice, jobActionBusy, jobTargetMismatch, onEnterSafeState, robotStatus?.profile?.deviceId, safeStateBusy, setJobTargetMismatchSynced, stopPolling, waitForSafeRobotStatus]);

  const handleSafePrepAndPush = useCallback(async (
    pkgs: CachedFirmwarePackage[],
    overrideHost?: string | null,
    boundTarget?: BoundInitialUpgradeTarget | null,
  ) => {
    const targetHost = boundTarget ? boundTarget.host : (overrideHost ?? activeRobotHost);
    if (
      !canControlActiveTarget
      || !onEnterSafeState
      || !targetHost
      || !robotHost
      || targetHost.trim() !== robotHost.trim()
      || pkgs.length === 0
      || safeStateBusy
      || jobActionBusy
      || safePrepLockRef.current
      || jobActionLockRef.current
      || pushing
      || pushActionLockRef.current
      || serviceInitializing
    ) return;
    if (boundTarget) {
      if (
        activeRobotHostRef.current !== boundTarget.host
        || connectionEpochRef.current !== boundTarget.connectionEpoch
        || targetMismatchEpochRef.current !== boundTarget.mismatchEpoch
        || jobTargetMismatchRef.current
      ) {
        setRobotError('目标设备已变更');
        return;
      }
      if (
        jobEpochRef.current !== boundTarget.jobEpoch
        || (activeJobRef.current && !isTerminalOtaPhase(activeJobRef.current.phase))
      ) {
        setRobotError('升级任务已变更');
        return;
      }
    }
    const frozenConnectionEpoch = boundTarget ? boundTarget.connectionEpoch : connectionEpochRef.current;
    const frozenMismatchEpoch = boundTarget ? boundTarget.mismatchEpoch : targetMismatchEpochRef.current;
    const myJobEpoch = boundTarget ? boundTarget.jobEpoch : jobEpochRef.current;
    const expectedDeviceId = boundTarget?.deviceId?.trim()
      || ((!overrideHost || overrideHost === activeRobotHost)
        ? (robotStatus?.profile?.deviceId?.trim() || null)
        : null);
    if (!expectedDeviceId) {
      setRobotError('目标设备身份未确认');
      return;
    }
    const isSafePrepPushCurrent = (): boolean => (
      mountedRef.current
      && activeRobotHostRef.current === targetHost
      && (frozenConnectionEpoch === null || connectionEpochRef.current === frozenConnectionEpoch)
      && targetMismatchEpochRef.current === frozenMismatchEpoch
      && !jobTargetMismatchRef.current
    );
    const prePushCapEpoch = otaCapabilityRevokeEpochRef.current;
    const prePushReadSeq = ++otaStatusReadSeqRef.current;
    safePrepLockRef.current = true;
    targetIntentGenRef.current += 1;
    otaTransferActiveRef.current = true;
    setSafeStateBusy(true);
    setSafePrepStep('sitting');
    setRobotError(null);
    try {
      // Verify live target deviceId, frozen connection epoch, lanDirectOta capability, and absence of
      // another active job BEFORE commanding sit/disableMotor so a swapped or ineligible robot is never commanded.
      const rawPreStatus = await readRobotLocalOtaStatus(targetHost);
      if (!isSafePrepPushCurrent()) return;
      if (otaCapabilityRevokeEpochRef.current !== prePushCapEpoch || prePushReadSeq < latestCommittedStatusSeqRef.current) {
        setRobotError(
          otaCapabilityRevokeEpochRef.current !== prePushCapEpoch
            ? '设备未开启直连升级'
            : '安全状态未确认',
        );
        return;
      }
      const parsedPre = tryParseRobotLocalOtaStatusPayload(rawPreStatus);
      if (!parsedPre.ok) {
        setRobotError(formatDirectOtaError(parsedPre.error));
        return;
      }
      const preStatus = parsedPre.value;
      const preDeviceId = readSafeDeviceId(preStatus.profile.deviceId);
      if (
        !preDeviceId
        || preDeviceId !== expectedDeviceId
        || (preStatus.job && !doesJobMatchDevice(preStatus.job, expectedDeviceId, preDeviceId))
      ) {
        setRobotError('目标设备已变更');
        return;
      }
      if (!observeRobotOtaStatusCapability(preStatus, prePushReadSeq)) {
        setRobotError('安全状态未确认');
        return;
      }
      if (preStatus.lanDirectOta !== true) {
        setRobotStatus(preStatus);
        setRobotError('设备未开启直连升级');
        return;
      }
      if (
        (boundTarget && jobEpochRef.current !== myJobEpoch)
        || (activeJobRef.current && !isTerminalOtaPhase(activeJobRef.current.phase))
        || (preStatus.job && !isTerminalOtaPhase(preStatus.job.phase))
      ) {
        setRobotStatus(preStatus);
        if (preStatus.job) {
          commitAndReconcileJob(preStatus.job, preStatus.profile, targetHost, undefined, expectedDeviceId);
        }
        setRobotError('升级任务已变更');
        return;
      }
      const verifiedDeviceId = expectedDeviceId;
      activeSafePrepDeviceIdRef.current = verifiedDeviceId;
      activeSafePrepConnectionEpochRef.current = frozenConnectionEpoch;
      activeSafePrepMismatchEpochRef.current = frozenMismatchEpoch;
      setRobotStatus(preStatus);
      await onEnterSafeState((step) => {
        if (mountedRef.current) setSafePrepStep(step);
      }, targetHost, verifiedDeviceId, frozenConnectionEpoch);
      if (!isSafePrepPushCurrent()) return;
      if (mountedRef.current) setSafePrepStep('verifying');
      const rawFresh = await waitForSafeRobotStatus(targetHost);
      if (!mountedRef.current || activeRobotHostRef.current !== targetHost || !isSafePrepPushCurrent()) return;
      const parsedFresh = rawFresh ? tryParseRobotLocalOtaStatusPayload(rawFresh) : null;
      if (parsedFresh && !parsedFresh.ok) {
        setRobotError(formatDirectOtaError(parsedFresh.error));
        return;
      }
      const fresh = parsedFresh?.ok ? parsedFresh.value : null;
      const freshDeviceId = readSafeDeviceId(fresh?.profile?.deviceId);
      if (
        !freshDeviceId
        || freshDeviceId !== verifiedDeviceId
        || (fresh?.job && !doesJobMatchDevice(fresh.job, verifiedDeviceId, freshDeviceId))
      ) {
        setRobotError('目标设备已变更');
        return;
      }
      if (fresh?.lanDirectOta !== true) {
        if (fresh) setRobotStatus(fresh);
        setRobotError('设备未开启直连升级');
        return;
      }
      if (
        (boundTarget && jobEpochRef.current !== myJobEpoch)
        || (activeJobRef.current && !isTerminalOtaPhase(activeJobRef.current.phase))
        || (fresh?.job && !isTerminalOtaPhase(fresh.job.phase))
      ) {
        if (fresh?.job) {
          commitAndReconcileJob(fresh.job, fresh.profile, targetHost, undefined, verifiedDeviceId);
        }
        setRobotError('升级任务已变更');
        return;
      }
      if (packagesRequireSafetyGate(pkgs)) {
        const safetyVerdict = evaluateFreshSafetyForGatedOta(fresh);
        if (!safetyVerdict.ok) {
          setRobotError(safetyVerdict.reason || '安全状态未确认');
          return;
        }
      }
      if (
        otaCapabilityRevokeEpochRef.current !== lastSafeVerifyCapabilityEpochRef.current
        || (packagesRequireSafetyGate(pkgs) && otaSafetyUnsafeEpochRef.current !== lastSafeVerifySafetyEpochRef.current)
      ) {
        setRobotError(
          otaCapabilityRevokeEpochRef.current !== lastSafeVerifyCapabilityEpochRef.current
            ? '设备未开启直连升级'
            : '安全状态未确认',
        );
        return;
      }
      setSafeStateBusy(false);
      setSafePrepStep(null);
      if (!isSafePrepPushCurrent()) {
        return;
      }
      await runPushBatch(pkgs, targetHost, [], verifiedDeviceId, boundTarget ?? {
        host: targetHost,
        deviceId: verifiedDeviceId,
        jobEpoch: myJobEpoch,
        connectionEpoch: frozenConnectionEpoch,
        mismatchEpoch: frozenMismatchEpoch,
        expectNoActiveJob: true,
      });
    } catch (err) {
      if (isSafePrepPushCurrent()) setRobotError(formatDirectOtaError(err));
    } finally {
      safePrepLockRef.current = false;
      activeSafePrepDeviceIdRef.current = null;
      activeSafePrepConnectionEpochRef.current = null;
      activeSafePrepMismatchEpochRef.current = null;
      if (mountedRef.current) {
        setSafeStateBusy(false);
        setSafePrepStep(null);
      }
    }
  }, [activeRobotHost, canControlActiveTarget, commitAndReconcileJob, doesJobMatchDevice, jobActionBusy, onEnterSafeState, pushing, robotHost, robotStatus?.profile?.deviceId, runPushBatch, safeStateBusy, serviceInitializing, waitForSafeRobotStatus]);

  const handleBackPress = useCallback(() => {
    const activeJobBusy = Boolean(activeJob && !isTerminalOtaPhase(activeJob.phase));
    if (pushing || downloading || serviceInitializing || safeStateBusy || activeJobBusy) {
      const title = serviceInitializing
        ? '正在准备设备服务'
        : pushing || activeJobBusy || safeStateBusy
          ? '正在更新固件'
          : '正在下载固件';
      if (Platform.OS === 'web') {
        const confirmFn = typeof globalThis !== 'undefined'
          ? (globalThis as { confirm?: (message?: string) => boolean }).confirm
          : undefined;
        if (typeof confirmFn !== 'function' || confirmFn(`${title}，确认离开？`)) {
          onBack();
        }
        return;
      }
      Alert.alert(
        title,
        '确认离开当前页面？',
        [
          { text: '继续等待', style: 'cancel' },
          { text: '确定离开', style: 'destructive', onPress: onBack },
        ],
      );
      return;
    }
    onBack();
  }, [activeJob, downloading, onBack, pushing, safeStateBusy, serviceInitializing]);

  useEffect(() => {
    if (!backPressRef) return undefined;
    backPressRef.current = handleBackPress;
    return () => {
      if (backPressRef.current === handleBackPress) {
        backPressRef.current = null;
      }
    };
  }, [backPressRef, handleBackPress]);

  const batchDownloadBytes = useMemo(
    () => selectedToDownload.reduce((sum, item) => {
      const bytes = item.artifactType === 'release_bundle' && item.artifactSizeBytes <= 0
        ? (item.bundleItems ?? []).reduce((acc, it) => acc + Math.max(0, it.artifactSizeBytes ?? 0), 0)
        : Math.max(0, item.artifactSizeBytes);
      return sum + bytes;
    }, 0),
    [selectedToDownload],
  );

  const robotConnected = Boolean(robotStatus);
  const robotProfile = robotStatus?.profile ?? null;
  const safetyChecks = useMemo(() => buildRobotSafetyChecks(robotStatus), [robotStatus]);
  const singleSelectedGroup = selectedGroups.length === 1 ? selectedGroups[0] : null;
  const singleCached = selectedCachedPackages.length === 1 ? selectedCachedPackages[0] : null;
  const singleAlreadyLatest = Boolean(
    robotProfile
    && singleSelectedGroup
    && singleSelectedGroup.releases.every((rel) => !isReleaseNewerThanRobot(rel, robotProfile)),
  );

  const eligibleCachedForRobot = useMemo(() => {
    if (!robotProfile) return selectedCachedPackages;
    return selectedCachedPackages.filter(
      (pkg) => isCachedPackageCompatibleWithRobot(pkg, robotProfile)
        && isReleaseNewerThanRobot(pkg.release, robotProfile),
    );
  }, [robotProfile, selectedCachedPackages]);

  const postureOrMotorBlocked = safetyChecks.some((item) => !item.ok && (item.key === 'motor' || item.key === 'posture'));
  const powerBlocked = safetyChecks.some((item) => !item.ok && item.key === 'power');
  const selectedNeedsSafety = useMemo(
    () => packagesRequireSafetyGate(eligibleCachedForRobot),
    [eligibleCachedForRobot],
  );
  const needsSafePrep = Boolean(
    robotConnected
    && postureOrMotorBlocked
    && (activeJob?.phase === 'waiting_safe_window' || selectedNeedsSafety),
  );
  const selectedChangelogs = useMemo(() => {
    const entries: { id: string; label: string; text: string }[] = [];
    const seen = new Set<string>();
    for (const group of selectedGroups) {
      const note = group.releases
        .map((r) => formatChangelogText(r.changelog ?? ''))
        .find((text) => text.length > 0);
      if (!note || seen.has(note)) continue;
      seen.add(note);
      entries.push({
        id: group.id,
        label: selectedGroups.length > 1 ? `${group.title} v${group.version}` : '',
        text: note,
      });
    }
    return entries;
  }, [selectedGroups]);

  const anySelectedCompatible = useMemo(() => {
    if (!robotProfile) return true;
    return selectedCachedPackages.some((pkg) => isCachedPackageCompatibleWithRobot(pkg, robotProfile));
  }, [robotProfile, selectedCachedPackages]);

  const jobBusy = Boolean(activeJob && !isTerminalOtaPhase(activeJob.phase));
  const restartingPhase = Boolean(activeJob && isRestartingOtaPhase(activeJob.phase));
  const activeJobStatus = useMemo(
    () => (activeJob
      ? formatDirectOtaJobStatusMessage(activeJob, {
          restartingPhase,
          knownReleases,
          completedBatchLabels,
        })
      : null),
    [activeJob, completedBatchLabels, knownReleases, restartingPhase],
  );
  const hasConnectedRobot = Boolean(robotHost && activeRobotHost === robotHost);
  const needsFirstInit = Boolean(
    selectedCachedPackages.length > 0
    && Boolean(activeRobotHost)
    && sharedBootstrapAgent
    && (!robotConnected || !robotStatus?.lanDirectOta),
  );

  const stageIndex = getDirectOtaStageIndex(activeJob?.phase, pushing);
  const showStageRail = pushing || Boolean(activeJob && stageIndex >= 0);

  const downloadRatio = downloadProgress && downloadProgress.totalBytes > 0
    ? Math.min(1, Math.max(0, downloadProgress.transferredBytes / downloadProgress.totalBytes))
    : 0;
  const initRatio = serviceInitProgress && serviceInitProgress.totalBytes > 0
    ? Math.min(1, Math.max(0, serviceInitProgress.transferredBytes / serviceInitProgress.totalBytes))
    : 0;
  const uploadRatio = uploadProgress && uploadProgress.totalBytes > 0
    ? Math.min(1, Math.max(0, uploadProgress.transferredBytes / uploadProgress.totalBytes))
    : 0;
  const jobRatio = activeJob && activeJob.totalBytes > 0
    ? Math.min(1, Math.max(0, activeJob.downloadedBytes / activeJob.totalBytes))
    : 0;

  const requiredAppVersion = useMemo(
    () => getRequiredAppVersionForReleases(selectedItems, INSTALLED_APP_VERSION_NAME),
    [selectedItems],
  );

  const handlePromptAppUpgrade = useCallback(async () => {
    if (checkingAppUpdate) return;
    setCheckingAppUpdate(true);
    setCloudError(null);
    setRobotError(null);
    try {
      const info = await checkAndPromptAppUpdate({
        onDownloadError: (reason) => {
          if (mountedRef.current) setCloudError(reason || '下载 App 更新失败');
        },
      });
      if (!mountedRef.current) return;
      if (!info?.updateAvailable && requiredAppVersion) {
        setCloudError(`请先升级 App 至 v${requiredAppVersion}`);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setCloudError(requiredAppVersion ? `请先升级 App 至 v${requiredAppVersion}` : formatAppUpdateCheckError(err));
    } finally {
      if (mountedRef.current) setCheckingAppUpdate(false);
    }
  }, [checkingAppUpdate, requiredAppVersion]);

  const busy = downloading || pushing || serviceInitializing || (jobBusy && !jobTargetMismatch) || safeStateBusy || checkingAppUpdate;
  const transferBusy = downloading || pushing || serviceInitializing || (jobBusy && !jobTargetMismatch) || safeStateBusy;
  const refreshBusy = checkingCloud || checkingRobot || busy || rateLimitCooldownSec > 0;

  useEffect(() => {
    onBusyChange?.(transferBusy);
  }, [onBusyChange, transferBusy]);

  const selectedSummaryLabel = useMemo(() => {
    if (selectedGroups.length === 0) return '未选择固件';
    if (selectedGroups.length === 1) return `${selectedGroups[0].title} v${selectedGroups[0].version}`;
    return `已选 ${selectedGroups.length} 项固件`;
  }, [selectedGroups]);

  // Step 1 CTA: download selected groups -> proceed to Step 2.
  const stepOneAction = useMemo(() => {
    if (downloading) {
      const pct = Math.round(downloadRatio * 100);
      const label = downloadBatchInfo && downloadBatchInfo.totalCount > 1
        ? `下载中 ${downloadBatchInfo.currentIndex}/${downloadBatchInfo.totalCount} · ${pct}%`
        : `下载中 ${pct}%`;
      return { label, disabled: true, onPress: () => undefined };
    }
    if (firmwareGroups.length === 0) {
      return {
        label: checkingCloud ? '检查中…' : rateLimitCooldownSec > 0 ? `稍后重试 (${rateLimitCooldownSec}s)` : '重新检查',
        disabled: refreshBusy,
        onPress: () => { void refreshAll({ force: true }); },
      };
    }
    if (selectedGroups.length === 0) {
      return { label: '请选择固件', disabled: true, onPress: () => undefined };
    }
    if (requiredAppVersion) {
      return {
        label: checkingAppUpdate ? '检查 App 更新…' : `先升级 App (v${requiredAppVersion})`,
        disabled: checkingAppUpdate,
        onPress: () => { void handlePromptAppUpgrade(); },
      };
    }
    if (selectedToDownload.length > 0 && cloudLatest) {
      const label = selectedGroups.length > 1
        ? `下载已选 (${formatFirmwareBytes(batchDownloadBytes)})`
        : `下载固件 (${formatFirmwareBytes(batchDownloadBytes)})`;
      return {
        label,
        disabled: false,
        onPress: () => { void handleDownloadSelected(); },
      };
    }
    if (selectedCachedPackages.length > 0) {
      return {
        label: '下一步',
        disabled: downloading,
        onPress: () => {
          setRobotError(null);
          setWizardStep('device');
        },
      };
    }
    return {
      label: checkingCloud ? '检查中…' : rateLimitCooldownSec > 0 ? `稍后重试 (${rateLimitCooldownSec}s)` : '重新检查',
      disabled: refreshBusy,
      onPress: () => { void refreshAll({ force: true }); },
    };
  }, [
    batchDownloadBytes,
    checkingAppUpdate,
    checkingCloud,
    cloudLatest,
    downloadBatchInfo,
    downloadRatio,
    downloading,
    firmwareGroups.length,
    handleDownloadSelected,
    handlePromptAppUpgrade,
    rateLimitCooldownSec,
    refreshAll,
    refreshBusy,
    requiredAppVersion,
    selectedCachedPackages.length,
    selectedGroups.length,
    selectedToDownload.length,
  ]);

  const effectiveJobTargetMismatch = Boolean(
    jobTargetMismatch
    || jobTargetMismatchRef.current
    || (
      activeJob
      && !isTerminalOtaPhase(activeJob.phase)
      && normalizedConnectionEpoch !== null
      && activeJobConnectionEpochRef.current !== null
      && activeJobConnectionEpochRef.current !== normalizedConnectionEpoch
    ),
  );

  // Step 2 CTA: push cached packages to target device.
  const stepTwoAction = useMemo(() => {
    if (safeStateBusy) {
      return { label: formatSafePrepStepLabel(safePrepStep), disabled: true, onPress: () => undefined };
    }
    if (serviceInitializing) {
      return { label: `准备服务 ${Math.round(initRatio * 100)}%`, disabled: true, onPress: () => undefined };
    }
    if (pushing) {
      const pct = Math.round(uploadRatio * 100);
      const label = pushBatchInfo && pushBatchInfo.totalCount > 1
        ? `推送中 ${pushBatchInfo.currentIndex}/${pushBatchInfo.totalCount} · ${pct}%`
        : `推送中 ${pct}%`;
      return { label, disabled: true, onPress: () => undefined };
    }
    if (effectiveJobTargetMismatch && activeJob?.phase && !isTerminalOtaPhase(activeJob.phase)) {
      return {
        label: checkingRobot ? '核验中…' : '重新核验',
        disabled: checkingRobot,
        onPress: () => { void refreshRobot(activeRobotHost); },
      };
    }
    if (activeJob?.phase === 'waiting_safe_window') {
      const boundWaitingJob: BoundOtaJobTarget | null = activeRobotHost
        ? {
          jobId: activeJob.jobId,
          jobEpoch: renderJobEpoch,
          host: activeRobotHost,
          deviceId: activeJob.deviceId?.trim() || null,
          connectionEpoch: normalizedConnectionEpoch,
          mismatchEpoch: renderMismatchEpoch,
        }
        : null;
      if (postureOrMotorBlocked && canControlActiveTarget) {
        return {
          label: '趴下失能并继续',
          disabled: jobActionBusy || safeStateBusy,
          onPress: () => { void handleEnterSafeState(boundWaitingJob); },
        };
      }
      if (powerBlocked && !postureOrMotorBlocked) {
        return { label: '继续安装', disabled: true, onPress: () => undefined };
      }
      return {
        label: jobActionBusy ? '处理中…' : '继续安装',
        disabled: jobActionBusy || safeStateBusy,
        onPress: () => { void handleRetrySafeInstall(boundWaitingJob); },
      };
    }
    if (jobBusy) {
      if (effectiveJobTargetMismatch) {
        return {
          label: checkingRobot ? '核验中…' : '重新核验',
          disabled: checkingRobot,
          onPress: () => { void refreshRobot(activeRobotHost); },
        };
      }
      if (jobUnreachable) {
        return {
          label: checkingRobot ? '确认中…' : '重连确认',
          disabled: checkingRobot,
          onPress: () => { void refreshRobot(activeRobotHost); },
        };
      }
      return {
        label: restartingPhase ? '重启自检中…' : formatDirectOtaPhaseLabel(activeJob?.phase, false),
        disabled: true,
        onPress: () => undefined,
      };
    }
    if (requiredAppVersion) {
      return {
        label: checkingAppUpdate ? '检查 App 更新…' : `先升级 App (v${requiredAppVersion})`,
        disabled: checkingAppUpdate,
        onPress: () => { void handlePromptAppUpgrade(); },
      };
    }
    if (selectedGroups.length === 0 || selectedToDownload.length > 0 || selectedCachedPackages.length === 0) {
      return {
        label: '返回选择固件',
        disabled: false,
        onPress: () => setWizardStep('firmware'),
      };
    }
    if (singleAlreadyLatest && (!singleCached || eligibleCachedForRobot.length === 0)) {
      return { label: '已是最新版本', disabled: true, onPress: () => undefined };
    }
    if (robotConnected && robotStatus?.lanDirectOta) {
      if (!anySelectedCompatible) return { label: '机型不匹配', disabled: true, onPress: () => undefined };
      if (eligibleCachedForRobot.length === 0) return { label: '已是最新版本', disabled: true, onPress: () => undefined };
      if (selectedNeedsSafety && powerBlocked) {
        return {
          label: selectedGroups.length > 1 ? `升级已选 ${selectedGroups.length} 项` : '立即升级',
          disabled: true,
          onPress: () => undefined,
        };
      }
      const boundInitialTarget: BoundInitialUpgradeTarget | null = activeRobotHost
        ? {
          host: activeRobotHost,
          deviceId: robotStatus?.profile?.deviceId?.trim() || null,
          jobEpoch: renderJobEpoch,
          connectionEpoch: normalizedConnectionEpoch,
          mismatchEpoch: renderMismatchEpoch,
          expectNoActiveJob: true,
        }
        : null;
      if (needsSafePrep) {
        if (canControlActiveTarget) {
          return {
            label: '趴下失能并升级',
            disabled: false,
            onPress: () => { void handleSafePrepAndPush(eligibleCachedForRobot, activeRobotHost, boundInitialTarget); },
          };
        }
        return {
          label: selectedGroups.length > 1 ? `升级已选 ${selectedGroups.length} 项` : '立即升级',
          disabled: true,
          onPress: () => undefined,
        };
      }
      return {
        label: selectedGroups.length > 1 ? `升级已选 ${selectedGroups.length} 项` : '立即升级',
        disabled: false,
        onPress: () => {
          void runPushBatch(
            eligibleCachedForRobot,
            activeRobotHost,
            [],
            robotStatus?.profile?.deviceId?.trim() || null,
            boundInitialTarget,
          );
        },
      };
    }
    if (needsFirstInit) {
      return {
        label: selectedGroups.length > 1 ? `升级已选 ${selectedGroups.length} 项` : '立即升级',
        disabled: false,
        onPress: () => {
          setRobotError(null);
          setConnectDrawerOpen(false);
          setServicesPanelOpen(false);
          setFirstInitPromptOpen(true);
        },
      };
    }
    return {
      label: connectDrawerOpen ? '收起连接面板' : '连接设备',
      disabled: false,
      onPress: () => {
        setRobotError(null);
        setServicesPanelOpen(false);
        setFirstInitPromptOpen(false);
        setConnectDrawerOpen((open) => !open);
      },
    };
  }, [
    activeJob?.deviceId,
    activeJob?.jobId,
    activeJob?.phase,
    activeRobotHost,
    anySelectedCompatible,
    canControlActiveTarget,
    checkingAppUpdate,
    checkingRobot,
    connectDrawerOpen,
    eligibleCachedForRobot,
    handleEnterSafeState,
    handlePromptAppUpgrade,
    handleRetrySafeInstall,
    handleSafePrepAndPush,
    initRatio,
    jobActionBusy,
    jobBusy,
    effectiveJobTargetMismatch,
    jobUnreachable,
    needsFirstInit,
    needsSafePrep,
    normalizedConnectionEpoch,
    postureOrMotorBlocked,
    powerBlocked,
    pushBatchInfo,
    pushing,
    refreshRobot,
    renderJobEpoch,
    renderMismatchEpoch,
    requiredAppVersion,
    restartingPhase,
    robotConnected,
    robotStatus?.lanDirectOta,
    robotStatus?.profile?.deviceId,
    runPushBatch,
    safePrepStep,
    safeStateBusy,
    selectedCachedPackages.length,
    selectedGroups.length,
    selectedNeedsSafety,
    selectedToDownload.length,
    serviceInitializing,
    setWizardStep,
    singleAlreadyLatest,
    singleCached,
    uploadRatio,
  ]);

  const stepOneReady = selectedGroups.length > 0
    && !requiredAppVersion
    && selectedToDownload.length === 0
    && selectedCachedPackages.length > 0;
  const offlineReady = stepOneReady && Boolean(sharedBootstrapAgent);

  useEffect(() => {
    onStepOneReadyChange?.(stepOneReady);
  }, [onStepOneReadyChange, stepOneReady]);

  const primaryAction = wizardStep === 'firmware' ? stepOneAction : stepTwoAction;

  const bodyContent = (
    <View style={embedded ? st.embeddedBody : st.body}>
      {/* Standalone fallback step bar (embedded mode merges steps directly into Settings title bar) */}
      {!headerControlledSteps ? (
        <View style={st.standaloneStepWrap}>
          <FirmwareHeaderSteps
            disabled={busy}
            onSelectStep={setWizardStep}
            step={wizardStep}
            stepOneDone={stepOneReady}
          />
        </View>
      ) : null}

      {/* Step 1: Select & Cache Firmware (Aligned Table Columns) */}
      {wizardStep === 'firmware' ? (
        <View style={st.sectionBlock}>
          <View style={st.sectionHeader}>
            <Text style={st.sectionLabel}>可用固件</Text>
            <View style={st.sectionHeaderRight}>
              {offlineReady ? (
                <View style={st.cachedBadge} testID="firmware-offline-ready">
                  <View style={[st.dot, st.dotLive]} />
                  <Text numberOfLines={1} style={st.cachedBadgeText}>离线可升</Text>
                </View>
              ) : null}
              {firmwareGroups.length > 1 ? (
                <Pressable
                  accessibilityLabel={allSelected ? '取消全选' : '全选固件'}
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={handleToggleSelectAll}
                  style={({ pressed }) => [st.selectAllBtn, busy && st.disabled, pressed && st.pressed]}
                  testID="firmware-select-all"
                >
                  <Text numberOfLines={1} style={st.selectAllText}>
                    {allSelected ? '取消全选' : '全选'}
                  </Text>
                </Pressable>
              ) : null}
              {firmwareGroups.length > 0 ? (
                <Text style={st.sectionMeta}>
                  {effectiveSelectedGroupIds.length > 0
                    ? `已选 ${effectiveSelectedGroupIds.length}/${firmwareGroups.length}`
                    : `${firmwareGroups.length} 项`}
                </Text>
              ) : null}
              {embedded ? (
                <Pressable
                  accessibilityLabel="重新检查"
                  accessibilityRole="button"
                  disabled={refreshBusy}
                  onPress={() => { void refreshAll({ force: true }); }}
                  style={({ pressed }) => [st.inlineRefreshBtn, refreshBusy && st.disabled, pressed && st.pressed]}
                  testID="firmware-refresh"
                >
                  <Ionicons color={c.muted} name="refresh-outline" size={14} />
                </Pressable>
              ) : null}
            </View>
          </View>
          <View style={st.well} testID="firmware-phone-cache-card">
            {firmwareGroups.length > 0 ? (
              <>
                <View style={st.tableHeaderRow}>
                  <Text numberOfLines={1} style={[st.colHeaderText, st.colNameHeader]}>固件</Text>
                  <Text numberOfLines={1} style={[st.colHeaderText, narrowCols ? st.colVerNarrow : st.colVer]}>版本</Text>
                  <Text numberOfLines={1} style={[st.colHeaderText, narrowCols ? st.colSizeNarrow : st.colSize]}>大小</Text>
                  <Text numberOfLines={1} style={[st.colHeaderText, narrowCols ? st.colDateNarrow : st.colDate]}>更新日期</Text>
                  <View style={st.trashSlot} />
                  {allSelectableGroups.length > 1 ? <View style={st.checkSlot} /> : null}
                </View>
                {firmwareGroups.map((group, index) => {
                  const checked = selectedGroupSet.has(group.id);
                  const isCachedGroup = group.releases.every((rel) => Boolean(validCachedPackages[rel.releaseId]));
                  const showCheckbox = allSelectableGroups.length > 1;
                  const installedVer = getRobotInstalledVersionForRelease(group.releases[0], robotProfile);
                  const rowRequiredApp = getRequiredAppVersionForReleases(group.releases, INSTALLED_APP_VERSION_NAME);
                  const rowAlreadyLatest = Boolean(
                    robotProfile && group.releases.every((rel) => !isReleaseNewerThanRobot(rel, robotProfile)),
                  );
                  return (
                    <Pressable
                      key={group.id}
                      disabled={busy}
                      onPress={() => handleToggleGroup(group.id)}
                      style={({ pressed }) => [
                        st.firmwareRow,
                        st.rowDivider,
                        checked && showCheckbox && st.firmwareRowSelected,
                        pressed && st.pressed,
                      ]}
                      testID={index === 0 ? 'firmware-release-chips' : undefined}
                    >
                      <View style={st.colName}>
                        <View style={[st.dot, isCachedGroup ? st.dotLive : st.dotIdle]} />
                        <View style={st.rowMain}>
                          <Text numberOfLines={1} style={st.itemTitle}>{group.title}</Text>
                          {rowRequiredApp ? (
                            <Text numberOfLines={1} style={st.versionDiffWarn}>需 App v{rowRequiredApp}</Text>
                          ) : robotProfile && rowAlreadyLatest ? (
                            <Text numberOfLines={1} style={st.versionDiffLatest}>已是最新</Text>
                          ) : group.bundleSummary ? (
                            <Text numberOfLines={1} style={st.versionDiffText}>{group.bundleSummary}</Text>
                          ) : installedVer && installedVer !== group.version ? (
                            <Text numberOfLines={1} style={st.versionDiffText}>
                              v{installedVer} → v{group.version}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                      <Text numberOfLines={1} style={[st.versionTag, narrowCols ? st.colVerNarrow : st.colVer]}>
                        v{group.version}
                      </Text>
                      <Text numberOfLines={1} style={[st.itemSub, narrowCols ? st.colSizeNarrow : st.colSize]}>
                        {formatFirmwareBytes(group.totalBytes)}
                      </Text>
                      <Text numberOfLines={1} style={[st.itemSub, narrowCols ? st.colDateNarrow : st.colDate]}>
                        {formatFirmwareDate(group.publishedAtMs, narrowCols)}
                      </Text>
                      <View style={st.trashSlot}>
                        {isCachedGroup && !busy ? (
                          <Pressable
                            accessibilityLabel="清除缓存"
                            accessibilityRole="button"
                            onPress={() => { void handleClearGroupCache(group); }}
                            style={({ pressed }) => [st.clearBtn, pressed && st.pressed]}
                            testID="firmware-clear-cache"
                          >
                            <Ionicons color={c.muted} name="trash-outline" size={14} />
                          </Pressable>
                        ) : null}
                      </View>
                      {showCheckbox ? (
                        <View style={st.checkSlot}>
                          <View style={[st.checkbox, checked && st.checkboxChecked]}>
                            {checked ? <Ionicons color={c.graphiteAccentInk} name="checkmark" size={12} /> : null}
                          </View>
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}

                {archivedGroups.length > 0 ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => setHistoryExpanded((open) => !open)}
                      style={({ pressed }) => [st.historyToggleRow, st.rowDivider, pressed && st.pressed]}
                      testID="firmware-history-toggle"
                    >
                      <View style={st.historyToggleLeft}>
                        <Ionicons color={c.muted} name="time-outline" size={13} />
                        <Text numberOfLines={1} style={st.historyToggleText}>
                          {hasPrimaryBundle ? `单项与历史 (${archivedGroups.length})` : `历史版本 (${archivedGroups.length})`}
                        </Text>
                      </View>
                      <Ionicons
                        color={c.muted}
                        name={historyExpanded ? 'chevron-up' : 'chevron-down'}
                        size={14}
                      />
                    </Pressable>
                    {historyExpanded ? archivedGroups.map((group) => {
                      const checked = selectedGroupSet.has(group.id);
                      const isCachedGroup = group.releases.every((rel) => Boolean(validCachedPackages[rel.releaseId]));
                      const rowRequiredApp = getRequiredAppVersionForReleases(group.releases, INSTALLED_APP_VERSION_NAME);
                      return (
                        <Pressable
                          key={group.id}
                          disabled={busy}
                          onPress={() => handleToggleGroup(group.id)}
                          style={({ pressed }) => [
                            st.firmwareRow,
                            st.rowDivider,
                            !checked && st.historyRowDim,
                            checked && st.firmwareRowSelected,
                            pressed && st.pressed,
                          ]}
                        >
                          <View style={st.colName}>
                            <View style={[st.dot, isCachedGroup ? st.dotLive : st.dotIdle]} />
                            <View style={st.rowMain}>
                              <Text numberOfLines={1} style={st.itemTitle}>{group.title}</Text>
                              {rowRequiredApp ? (
                                <Text numberOfLines={1} style={st.versionDiffWarn}>需 App v{rowRequiredApp}</Text>
                              ) : group.bundleSummary ? (
                                <Text numberOfLines={1} style={st.versionDiffText}>{group.bundleSummary}</Text>
                              ) : null}
                            </View>
                          </View>
                          <Text numberOfLines={1} style={[st.versionTag, narrowCols ? st.colVerNarrow : st.colVer]}>
                            v{group.version}
                          </Text>
                          <Text numberOfLines={1} style={[st.itemSub, narrowCols ? st.colSizeNarrow : st.colSize]}>
                            {formatFirmwareBytes(group.totalBytes)}
                          </Text>
                          <Text numberOfLines={1} style={[st.itemSub, narrowCols ? st.colDateNarrow : st.colDate]}>
                            {formatFirmwareDate(group.publishedAtMs, narrowCols)}
                          </Text>
                          <View style={st.trashSlot}>
                            {isCachedGroup && !busy ? (
                              <Pressable
                                accessibilityLabel="清除缓存"
                                accessibilityRole="button"
                                onPress={() => { void handleClearGroupCache(group); }}
                                style={({ pressed }) => [st.clearBtn, pressed && st.pressed]}
                              >
                                <Ionicons color={c.muted} name="trash-outline" size={14} />
                              </Pressable>
                            ) : null}
                          </View>
                          <View style={st.checkSlot}>
                            <View style={[st.checkbox, checked && st.checkboxChecked]}>
                              {checked ? <Ionicons color={c.graphiteAccentInk} name="checkmark" size={12} /> : null}
                            </View>
                          </View>
                        </Pressable>
                      );
                    }) : null}
                  </>
                ) : null}
              </>
            ) : (
              <View style={st.emptyRow}>
                <Text style={st.itemSub}>
                  {checkingCloud
                    ? '检查中…'
                    : cloudOffline
                      ? '无外网连接'
                      : '暂无可用更新'}
                </Text>
              </View>
            )}

            {selectedChangelogs.length > 0 && !downloading ? (
              <View style={st.changelogWrap} testID="firmware-changelog">
                {selectedChangelogs.slice(0, 3).map((entry) => (
                  <Text key={entry.id} numberOfLines={selectedChangelogs.length > 1 ? 2 : 3} style={st.changelogText}>
                    {entry.label ? `${entry.label}：${entry.text}` : entry.text}
                  </Text>
                ))}
              </View>
            ) : null}

            {downloading && downloadProgress ? (
              <View style={st.progressWrap}>
                <View style={st.progressTrack}>
                  <View style={[st.progressFill, { width: `${Math.round(downloadRatio * 100)}%` }]} />
                </View>
                <View style={st.rowBetween}>
                  <Text numberOfLines={1} style={st.itemSub}>
                    {downloadBatchInfo && downloadBatchInfo.totalCount > 1
                      ? `${downloadBatchInfo.currentTitle} (${downloadBatchInfo.currentIndex}/${downloadBatchInfo.totalCount})`
                      : `${formatFirmwareBytes(downloadProgress.transferredBytes)} / ${formatFirmwareBytes(downloadProgress.totalBytes)}`}
                  </Text>
                  <Text style={st.itemSub}>
                    {formatTransferSpeed(downloadProgress.bytesPerSec) || `${Math.round(downloadRatio * 100)}%`}
                  </Text>
                </View>
              </View>
            ) : null}

            {cachedExpired && Object.keys(validCachedPackages).length === 0 ? (
              <Text style={st.warnText}>缓存已过期</Text>
            ) : null}

            {cloudError ? (
              <Text style={st.errorText}>{cloudError}</Text>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Step 2: Target Device & Upgrade */}
      {wizardStep === 'device' ? (
        <View style={st.sectionBlock}>
          <View style={st.sectionHeader}>
            <Text numberOfLines={1} style={st.sectionLabel}>{selectedSummaryLabel}</Text>
            <View style={st.sectionHeaderRight}>
              {offlineReady ? (
                <View style={st.cachedBadge}>
                  <View style={[st.dot, st.dotLive]} />
                  <Text numberOfLines={1} style={st.cachedBadgeText}>离线可升</Text>
                </View>
              ) : null}
              {!busy ? (
                <Pressable
                  accessibilityLabel="重选固件"
                  accessibilityRole="button"
                  onPress={() => setWizardStep('firmware')}
                  style={({ pressed }) => [st.selectAllBtn, pressed && st.pressed]}
                  testID="firmware-reselect"
                >
                  <Text numberOfLines={1} style={st.selectAllText}>重选</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
          <View style={st.well} testID="firmware-robot-push-card">
                <View style={st.robotRow}>
                  <View style={st.robotLeft}>
                    <View style={[st.dot, robotConnected ? st.dotLive : hasConnectedRobot ? st.dotWarn : null]} />
                    <View style={st.rowMain}>
                      <Text numberOfLines={1} style={st.itemTitle}>
                        {robotProfile
                          ? `${robotProfile.model} · v${robotProfile.currentVersion}`
                          : connectedOverrideHost || robotHost || (deviceName !== '机器狗 Wi-Fi' && deviceName !== 'DOSO 机器狗' ? deviceName : '未连接')}
                      </Text>
                      {checkingRobot || connectingInline || robotConnected || hasConnectedRobot ? (
                        <Text numberOfLines={1} style={st.itemSub}>
                          {checkingRobot || connectingInline
                            ? '连接检测中…'
                            : robotConnected
                              ? (activeRobotHost ?? '已连接')
                              : '已连机器狗 · 需开启更新服务'}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  <View style={st.robotActions}>
                    <Pressable
                      accessibilityLabel="机端服务"
                      accessibilityRole="button"
                      onPress={() => {
                        setRobotError(null);
                        setFirstInitPromptOpen(false);
                        setConnectDrawerOpen(false);
                        setServicesPanelOpen((open) => !open);
                      }}
                      style={({ pressed }) => [
                        st.ghostBtn,
                        servicesPanelOpen && st.ghostBtnActive,
                        pressed && st.pressed,
                      ]}
                      testID="firmware-services-toggle"
                    >
                      <Ionicons color={c.ink} name="layers-outline" size={13} />
                      <Text numberOfLines={1} style={st.ghostBtnText}>服务</Text>
                    </Pressable>
                    <Pressable
                      accessibilityLabel="页内连接目标设备"
                      accessibilityRole="button"
                      onPress={() => {
                        setRobotError(null);
                        setServicesPanelOpen(false);
                        setFirstInitPromptOpen(false);
                        setConnectDrawerOpen((open) => !open);
                      }}
                      style={({ pressed }) => [
                        st.ghostBtn,
                        connectDrawerOpen && st.ghostBtnActive,
                        pressed && st.pressed,
                      ]}
                      testID="firmware-open-connection"
                    >
                      <Ionicons color={c.ink} name="wifi-outline" size={13} />
                      <Text numberOfLines={1} style={st.ghostBtnText}>
                        {connectDrawerOpen ? '收起' : (robotConnected || hasConnectedRobot) ? '切换' : '连接'}
                      </Text>
                    </Pressable>
                  </View>
                </View>

                {/* Unified Auto-Scan Discovery Drawer (Zero page jump, zero hardcoded presets) */}
                {connectDrawerOpen ? (
                  <View style={st.authDrawer} testID="firmware-connect-drawer">
                    <WifiDiscoveryPanel
                      connectedRobot={activeRobotHost && (robotConnected || hasConnectedRobot) ? {
                        id: robotProfile?.deviceId ?? undefined,
                        name: robotProfile?.deviceId || robotProfile?.model || deviceName,
                        model: robotProfile?.model ?? undefined,
                        host: activeRobotHost,
                        port: 13145,
                        channel: activeRobotHost === '192.168.50.1' ? 'hotspot' : 'wifi',
                      } : null}
                      currentHost={deviceHost}
                      currentPort="13145"
                      disabled={connectingInline || otaTransferActive}
                      embedded
                      onApplyAddress={(host) => setDeviceHost(host)}
                      onQuickConnect={(host, port, meta) => handleInlineConnect(host, port, meta)}
                      surfaceTone="dark"
                      testID="firmware-wifi-discovery"
                      variant="compact"
                    />
                  </View>
                ) : null}

                {robotProfile && safetyChecks.length > 0 ? (
                  <View style={st.safetyRow} testID="firmware-safety-checks">
                    {safetyChecks.map((item) => (
                      <View
                        key={item.key}
                        style={[st.safetyChip, item.ok ? st.safetyChipOk : st.safetyChipWarn]}
                      >
                        <Ionicons
                          color={item.ok ? c.green : '#F59E0B'}
                          name={item.ok ? 'checkmark-circle' : 'alert-circle'}
                          size={12}
                        />
                        <Text numberOfLines={1} style={[st.safetyText, item.ok ? st.safetyTextOk : st.safetyTextWarn]}>
                          {item.label}
                        </Text>
                      </View>
                    ))}
                    {needsSafePrep && canControlActiveTarget ? (
                      <Pressable
                        disabled={safeStateBusy}
                        onPress={() => {
                          void handleEnterSafeState(
                            activeJob?.phase === 'waiting_safe_window'
                              ? renderedActiveJobTarget
                              : renderedStandaloneSafeTarget,
                          );
                        }}
                        style={({ pressed }) => [st.ghostBtn, safeStateBusy && st.disabled, pressed && st.pressed]}
                        testID="firmware-enter-safe-state"
                      >
                        <Text style={st.ghostBtnText}>{safeStateBusy ? '处理中…' : '趴下并失能'}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}

                {robotError && (!restartingPhase || jobTargetMismatch || jobUnreachable) ? <Text style={st.errorText}>{robotError}</Text> : null}

                {/* Compact Allowlisted Service Control Panel */}
                {servicesPanelOpen ? (
                  <View style={st.authDrawer} testID="firmware-services-panel">
                    <View style={st.rowBetween}>
                      <Text style={st.authTitle}>机端服务</Text>
                      <Pressable
                        disabled={Boolean(servicesBusyUnit)}
                        onPress={() => setServicesPanelOpen(false)}
                        style={({ pressed }) => [pressed && st.pressed]}
                      >
                        <Text style={st.itemSub}>收起</Text>
                      </Pressable>
                    </View>

                    <View style={st.inputRow}>
                      <TextInput
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!servicesBusyUnit}
                        onChangeText={setDeviceAccount}
                        placeholder="用户名"
                        placeholderTextColor="#6B6B6B"
                        style={[st.inputField, { flex: 0.9 }]}
                        value={deviceAccount}
                      />
                      <Text style={st.atSep}>@</Text>
                      <TextInput
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!servicesBusyUnit}
                        onChangeText={setDeviceHost}
                        placeholder="机器狗地址"
                        placeholderTextColor="#6B6B6B"
                        style={[st.inputField, { flex: 1.4 }]}
                        value={deviceHost}
                      />
                    </View>

                    <View style={st.inputRow}>
                      <TextInput
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!servicesBusyUnit}
                        onChangeText={setDevicePasscode}
                        placeholder="密码"
                        placeholderTextColor="#6B6B6B"
                        secureTextEntry
                        style={[st.inputField, { flex: 1 }]}
                        value={devicePasscode}
                      />
                      <Pressable
                        disabled={Boolean(servicesBusyUnit) || !deviceHost.trim() || !deviceAccount.trim() || !devicePasscode}
                        onPress={() => { void handleInspectServices(); }}
                        style={({ pressed }) => [
                          st.confirmMiniBtn,
                          (Boolean(servicesBusyUnit) || !deviceHost.trim() || !deviceAccount.trim() || !devicePasscode) && st.disabled,
                          pressed && st.pressed,
                        ]}
                        testID="firmware-services-inspect"
                      >
                        <Text numberOfLines={1} style={st.confirmMiniBtnText}>
                          {servicesBusyUnit === 'inspect'
                            ? '读取中…'
                            : robotServices && robotServicesHost === (deviceHost.trim() || activeRobotHost)
                              ? '刷新'
                              : '读取'}
                        </Text>
                      </Pressable>
                    </View>

                    {robotServices && robotServicesHost === (deviceHost.trim() || activeRobotHost) ? (
                      <View style={st.serviceList}>
                        {robotServices.filter(shouldDisplayRobotService).map((svc) => {
                          const isOtaMissing = svc.unit === ROBOT_OTA_SERVICE_UNIT && !svc.installed;
                          const canInstallOta = isOtaMissing && Boolean(sharedBootstrapAgent);
                          const canAct = svc.installed || canInstallOta;
                          const unitBusy = servicesBusyUnit === svc.unit || servicesBusyUnit === 'all';
                          return (
                            <View key={svc.unit} style={st.serviceRow}>
                              <View style={st.serviceLeft}>
                                <View
                                  style={[
                                    st.dot,
                                    svc.active ? st.dotLive : svc.installed ? st.dotWarn : null,
                                  ]}
                                />
                                <Text numberOfLines={1} style={st.serviceName}>{describeRobotServiceLabel(svc.unit)}</Text>
                                <Text numberOfLines={1} style={st.serviceState}>{formatRobotServiceState(svc)}</Text>
                              </View>
                              {canAct ? (
                                <Pressable
                                  disabled={Boolean(servicesBusyUnit)}
                                  onPress={() => {
                                    void handleControlService(svc.unit, svc.active ? 'restart' : 'start');
                                  }}
                                  style={({ pressed }) => [
                                    st.serviceActionBtn,
                                    Boolean(servicesBusyUnit) && st.disabled,
                                    pressed && st.pressed,
                                  ]}
                                >
                                  <Text numberOfLines={1} style={st.serviceActionText}>
                                    {unitBusy ? '…' : isOtaMissing ? '安装拉起' : svc.active ? '重启' : '拉起'}
                                  </Text>
                                </Pressable>
                              ) : null}
                            </View>
                          );
                        })}

                        <Pressable
                          disabled={Boolean(servicesBusyUnit) || !deviceHost.trim() || !deviceAccount.trim() || !devicePasscode}
                          onPress={() => { void handleControlService('all', 'start'); }}
                          style={({ pressed }) => [
                            st.startAllBtn,
                            Boolean(servicesBusyUnit) && st.disabled,
                            pressed && st.pressed,
                          ]}
                          testID="firmware-services-start-all"
                        >
                          <Text numberOfLines={1} style={st.startAllBtnText}>
                            {servicesBusyUnit === 'all' ? '正在拉起…' : '一键拉起全部服务'}
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {/* On-demand One-Time Verification Drawer */}
                {firstInitPromptOpen && needsFirstInit ? (
                  <View style={st.authDrawer} testID="firmware-service-init">
                    <View style={st.rowBetween}>
                      <Text style={st.authTitle}>{hasConnectedRobot ? '首次开启更新服务' : '首次登录验证'}</Text>
                      {!serviceInitializing ? (
                        <Pressable
                          onPress={() => setFirstInitPromptOpen(false)}
                          style={({ pressed }) => [pressed && st.pressed]}
                        >
                          <Text style={st.itemSub}>取消</Text>
                        </Pressable>
                      ) : null}
                    </View>

                    {hasConnectedRobot ? (
                      <View style={st.inputRow}>
                        <TextInput
                          autoCapitalize="none"
                          autoCorrect={false}
                          editable={!serviceInitializing}
                          onChangeText={setDeviceAccount}
                          placeholder="用户名"
                          placeholderTextColor="#6B6B6B"
                          style={[st.inputField, { flex: 0.72 }]}
                          testID="firmware-init-account"
                          value={deviceAccount}
                        />
                        <TextInput
                          autoCapitalize="none"
                          autoCorrect={false}
                          editable={!serviceInitializing}
                          onChangeText={setDevicePasscode}
                          placeholder="密码"
                          placeholderTextColor="#6B6B6B"
                          secureTextEntry
                          style={[st.inputField, { flex: 1 }]}
                          testID="firmware-init-passcode"
                          value={devicePasscode}
                        />
                        <Pressable
                          accessibilityLabel="确认并升级"
                          accessibilityRole="button"
                          disabled={serviceInitializing || !deviceAccount.trim() || !devicePasscode}
                          onPress={() => { void handleConfirmFirstInitUpgrade(); }}
                          style={({ pressed }) => [
                            st.confirmMiniBtn,
                            (serviceInitializing || !deviceAccount.trim() || !devicePasscode) && st.disabled,
                            pressed && st.pressed,
                          ]}
                          testID="firmware-init-and-upgrade"
                        >
                          <Text numberOfLines={1} style={st.confirmMiniBtnText}>
                            {serviceInitializing ? '处理中…' : '确认升级'}
                          </Text>
                        </Pressable>
                      </View>
                    ) : (
                      <>
                        <View style={st.inputRow}>
                          <TextInput
                            autoCapitalize="none"
                            autoCorrect={false}
                            editable={!serviceInitializing}
                            onChangeText={setDeviceAccount}
                            placeholder="用户名"
                            placeholderTextColor="#6B6B6B"
                            style={[st.inputField, { flex: 0.9 }]}
                            testID="firmware-init-account"
                            value={deviceAccount}
                          />
                          <Text style={st.atSep}>@</Text>
                          <TextInput
                            autoCapitalize="none"
                            autoCorrect={false}
                            editable={!serviceInitializing}
                            onChangeText={setDeviceHost}
                            placeholder="机器狗地址"
                            placeholderTextColor="#6B6B6B"
                            style={[st.inputField, { flex: 1.4 }]}
                            testID="firmware-init-host"
                            value={deviceHost}
                          />
                        </View>

                        <View style={st.inputRow}>
                          <TextInput
                            autoCapitalize="none"
                            autoCorrect={false}
                            editable={!serviceInitializing}
                            onChangeText={setDevicePasscode}
                            placeholder="密码"
                            placeholderTextColor="#6B6B6B"
                            secureTextEntry
                            style={[st.inputField, { flex: 1 }]}
                            testID="firmware-init-passcode"
                            value={devicePasscode}
                          />
                          <Pressable
                            accessibilityLabel="确认并升级"
                            accessibilityRole="button"
                            disabled={serviceInitializing || !deviceHost.trim() || !deviceAccount.trim() || !devicePasscode}
                            onPress={() => { void handleConfirmFirstInitUpgrade(); }}
                            style={({ pressed }) => [
                              st.confirmMiniBtn,
                              (serviceInitializing || !deviceHost.trim() || !deviceAccount.trim() || !devicePasscode) && st.disabled,
                              pressed && st.pressed,
                            ]}
                            testID="firmware-init-and-upgrade"
                          >
                            <Text numberOfLines={1} style={st.confirmMiniBtnText}>
                              {serviceInitializing ? '处理中…' : '确认升级'}
                            </Text>
                          </Pressable>
                        </View>
                      </>
                    )}

                    {serviceInitializing && serviceInitProgress ? (
                      <View style={st.progressWrap}>
                        <View style={st.progressTrack}>
                          <View style={[st.progressFill, { width: `${Math.round(initRatio * 100)}%` }]} />
                        </View>
                        <View style={st.rowBetween}>
                          <Text style={st.itemSub}>正在安装升级服务…</Text>
                          <Text style={st.itemSub}>
                            {formatTransferSpeed(serviceInitProgress.bytesPerSec) || `${Math.round(initRatio * 100)}%`}
                          </Text>
                        </View>
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {showStageRail ? (
                  <View style={st.stageRail} testID="firmware-stage-rail">
                    {DIRECT_OTA_STAGE_STEPS.map((label, idx) => {
                      const done = stageIndex > idx || activeJob?.phase === 'succeeded';
                      const current = stageIndex === idx && activeJob?.phase !== 'succeeded';
                      return (
                        <View key={label} style={st.stageItem}>
                          <View style={[st.stageDot, done && st.stageDotDone, current && st.stageDotCurrent]} />
                          <Text style={[st.stageLabel, (done || current) && st.stageLabelActive]}>{label}</Text>
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                {pushing && uploadProgress ? (
                  <View style={st.progressWrap}>
                    <View style={st.progressTrack}>
                      <View style={[st.progressFill, { width: `${Math.round(uploadRatio * 100)}%` }]} />
                    </View>
                    <View style={st.rowBetween}>
                      <Text style={st.itemSub}>
                        {formatFirmwareBytes(uploadProgress.transferredBytes)} / {formatFirmwareBytes(uploadProgress.totalBytes)}
                      </Text>
                      <Text style={st.itemSub}>
                        {formatTransferSpeed(uploadProgress.bytesPerSec) || `${Math.round(uploadRatio * 100)}%`}
                      </Text>
                    </View>
                    <Text style={st.warnText}>正在推送固件，请勿断电</Text>
                  </View>
                ) : null}

                {activeJob && activeJobStatus && !pushing ? (
                  <View style={st.jobWrap} testID="firmware-active-job">
                    <View style={st.rowBetween}>
                      <Text numberOfLines={1} style={[st.itemTitle, { flex: 1 }]}>
                        {activeJobStatus.headerTitle}
                      </Text>
                      <Text style={st.versionTag}>v{activeJob.version}</Text>
                    </View>
                    {activeJob.totalBytes > 0 && !isTerminalOtaPhase(activeJob.phase) ? (
                      <View style={st.progressTrack}>
                        <View style={[st.progressFill, { width: `${Math.round(jobRatio * 100)}%` }]} />
                      </View>
                    ) : null}
                    {activeJobStatus.detailText ? (
                      <Text
                        style={
                          restartingPhase || activeJob.phase === 'cancelled'
                            ? st.itemSub
                            : activeJob.phase === 'succeeded'
                              ? st.okText
                              : activeJob.phase === 'waiting_safe_window'
                                || activeJob.phase === 'rollback_pending'
                                || activeJob.phase === 'rolling_back'
                                || activeJob.phase === 'rolled_back'
                                ? st.warnText
                                : st.errorText
                        }
                      >
                        {activeJobStatus.detailText}
                      </Text>
                    ) : null}
                    {activeJobStatus.batchNote ? (
                      <Text style={st.okText} testID="firmware-batch-completed-note">
                        {activeJobStatus.batchNote}
                      </Text>
                    ) : null}

                    {!effectiveJobTargetMismatch && (activeJob.phase === 'waiting_safe_window' || canCancelOtaPhase(activeJob.phase)) ? (
                      <View style={st.jobActions}>
                        {activeJob.phase === 'waiting_safe_window' ? (
                          <Pressable
                            disabled={jobActionBusy || safeStateBusy}
                            onPress={() => { void handleRetrySafeInstall(renderedActiveJobTarget); }}
                            style={({ pressed }) => [st.ghostBtn, (jobActionBusy || safeStateBusy) && st.disabled, pressed && st.pressed]}
                          >
                            <Text style={st.ghostBtnText}>重试</Text>
                          </Pressable>
                        ) : null}
                        {canCancelOtaPhase(activeJob.phase) ? (
                          <Pressable
                            disabled={jobActionBusy || safeStateBusy}
                            onPress={() => { void handleCancelJob(renderedActiveJobTarget); }}
                            style={({ pressed }) => [st.ghostBtn, (jobActionBusy || safeStateBusy) && st.disabled, pressed && st.pressed]}
                          >
                            <Text style={st.ghostBtnText}>取消</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
        </View>
      ) : null}

      {/* Single Unified Primary Action Button (hidden while inline auth confirm is open on step 2) */}
      {!(wizardStep === 'device' && firstInitPromptOpen && needsFirstInit) ? (
              <Pressable
                accessibilityLabel={primaryAction.label}
                accessibilityRole="button"
                disabled={primaryAction.disabled}
                onPress={primaryAction.onPress}
                style={({ pressed }) => [
                  st.primaryCta,
                  primaryAction.disabled && st.disabled,
                  pressed && st.pressed,
                ]}
                testID="firmware-primary-cta"
              >
                <Text numberOfLines={1} style={st.primaryCtaText}>{primaryAction.label}</Text>
              </Pressable>
            ) : null}
    </View>
  );

  if (embedded) {
    return bodyContent;
  }

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={st.backdrop}>
      <ScrollView
        contentContainerStyle={[st.centerCanvas, compact && st.centerCanvasCompact]}
        keyboardShouldPersistTaps="handled"
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
      >
        <View style={st.cardShell}>
          {/* Minimal Header */}
          <View style={st.header}>
            <View style={st.headerLeft}>
              <Pressable
                accessibilityLabel="返回"
                accessibilityRole="button"
                onPress={handleBackPress}
                style={({ pressed }) => [st.iconBtn, pressed && st.pressed]}
                testID="firmware-update-back"
              >
                <Ionicons color={c.ink} name="chevron-back" size={16} />
              </Pressable>
              <Text accessibilityRole="header" numberOfLines={1} style={st.headerTitle}>固件更新</Text>
            </View>
            <Pressable
              accessibilityLabel="重新检查"
              accessibilityRole="button"
              disabled={refreshBusy}
              onPress={() => { void refreshAll({ force: true }); }}
              style={({ pressed }) => [st.iconBtn, refreshBusy && st.disabled, pressed && st.pressed]}
              testID="firmware-refresh"
            >
              <Ionicons color={c.muted} name="refresh-outline" size={15} />
            </Pressable>
          </View>
          {bodyContent}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
});

const st = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: '#141414',
  },
  centerCanvas: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  centerCanvasCompact: {
    paddingVertical: 10,
  },
  cardShell: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: c.glass,
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 18,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 46,
    paddingHorizontal: 14,
    backgroundColor: c.sidebar,
    borderBottomColor: c.lineSoft,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerTitle: {
    color: c.ink,
    fontSize: 14.5,
    fontWeight: '600',
    lineHeight: 20,
  },
  iconBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
    borderColor: c.lineSoft,
    borderWidth: 1,
  },
  body: {
    padding: 14,
    gap: 12,
  },
  embeddedBody: {
    gap: 12,
    paddingBottom: 6,
  },
  standaloneStepWrap: {
    alignItems: 'center',
    paddingVertical: 2,
  },
  headerStepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerStepPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingLeft: 5,
    paddingRight: 9,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  headerStepPillActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  headerStepText: {
    color: c.muted,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 15,
  },
  headerStepTextActive: {
    color: c.ink,
    fontWeight: '600',
  },
  stepBadge: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBadgeActive: {
    backgroundColor: c.graphiteAccent,
  },
  stepBadgeDone: {
    backgroundColor: c.green,
  },
  stepBadgeIdle: {
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    backgroundColor: 'transparent',
  },
  stepBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    lineHeight: 12,
  },
  stepBadgeTextActive: {
    color: c.graphiteAccentInk,
  },
  stepBadgeTextIdle: {
    color: c.muted,
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 4,
  },
  colHeaderText: {
    color: 'rgba(255, 255, 255, 0.36)',
    fontSize: 10.5,
    fontWeight: '500',
    lineHeight: 14,
  },
  colNameHeader: {
    flex: 1,
    minWidth: 0,
    paddingLeft: 14,
  },
  colName: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  colVer: {
    width: 58,
    textAlign: 'right',
  },
  colVerNarrow: {
    width: 48,
    textAlign: 'right',
  },
  colSize: {
    width: 66,
    textAlign: 'right',
  },
  colSizeNarrow: {
    width: 56,
    textAlign: 'right',
  },
  colDate: {
    width: 82,
    textAlign: 'right',
  },
  colDateNarrow: {
    width: 46,
    textAlign: 'right',
  },
  trashSlot: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkSlot: {
    width: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineDiscoveryWrap: {
    paddingTop: 4,
    borderTopColor: c.lineSoft,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sectionBlock: {
    gap: 6,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  sectionHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  inlineRefreshBtn: {
    width: 24,
    height: 24,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
    borderColor: c.lineSoft,
    borderWidth: 1,
  },
  selectAllBtn: {
    height: 24,
    paddingHorizontal: 9,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
    borderColor: c.lineSoft,
    borderWidth: 1,
  },
  selectAllText: {
    color: c.ink,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  sectionLabel: {
    color: c.muted,
    fontSize: 11.5,
    fontWeight: '600',
    lineHeight: 15,
    paddingHorizontal: 2,
  },
  sectionMeta: {
    color: c.muted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    lineHeight: 14,
  },
  atSep: {
    color: c.muted,
    fontSize: 13,
    fontWeight: '600',
  },
  well: {
    backgroundColor: c.surface,
    borderColor: c.lineSoft,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 5,
  },
  firmwareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 3,
  },
  firmwareRowSelected: {
    borderRadius: 8,
  },
  rowDivider: {
    borderTopColor: c.lineSoft,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 7,
  },
  firmwareIcon: {
    width: 26,
    height: 26,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.track,
    borderColor: c.lineSoft,
    borderWidth: 1,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowMainInline: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  titleInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  itemTitle: {
    color: c.ink,
    fontSize: 13.5,
    fontWeight: '600',
    lineHeight: 18,
  },
  versionTag: {
    color: c.muted,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    fontWeight: '500',
    lineHeight: 16,
  },
  itemSub: {
    color: c.muted,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    lineHeight: 16,
  },
  versionDiffText: {
    color: c.green,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
    lineHeight: 14,
  },
  versionDiffLatest: {
    color: 'rgba(255, 255, 255, 0.38)',
    fontSize: 10.5,
    lineHeight: 14,
  },
  versionDiffWarn: {
    color: '#F59E0B',
    fontSize: 10.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    lineHeight: 14,
  },
  historyToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 5,
  },
  historyToggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  historyToggleText: {
    color: c.muted,
    fontSize: 11.5,
    fontWeight: '500',
    lineHeight: 15,
  },
  historyRowDim: {
    opacity: 0.72,
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cachedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 7,
    backgroundColor: 'rgba(52, 211, 153, 0.10)',
    borderColor: 'rgba(52, 211, 153, 0.24)',
    borderWidth: 1,
  },
  cachedBadgeText: {
    color: c.green,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  uncachedBadge: {
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.track,
    borderColor: c.lineSoft,
    borderWidth: 1,
  },
  uncachedBadgeText: {
    color: c.muted,
    fontSize: 11,
    fontWeight: '500',
    lineHeight: 14,
  },
  clearBtn: {
    width: 24,
    height: 24,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.track,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: c.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    borderColor: c.graphiteAccent,
    backgroundColor: c.graphiteAccent,
  },
  emptyRow: {
    paddingVertical: 4,
  },
  changelogWrap: {
    paddingTop: 8,
    borderTopColor: c.lineSoft,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  changelogText: {
    color: c.muted,
    fontSize: 12,
    lineHeight: 17,
  },
  robotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  robotLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flex: 1,
    minWidth: 0,
  },
  robotActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#6B6B6B',
  },
  dotIdle: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  dotLive: {
    backgroundColor: c.green,
  },
  dotWarn: {
    backgroundColor: '#F59E0B',
  },
  ghostBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: c.track,
    borderColor: c.line,
    borderWidth: 1,
  },
  ghostBtnActive: {
    backgroundColor: c.pill,
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  ghostBtnText: {
    color: c.ink,
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },
  serviceList: {
    gap: 6,
    paddingTop: 2,
  },
  serviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: c.track,
    borderColor: c.lineSoft,
    borderWidth: 1,
  },
  serviceLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  serviceName: {
    color: c.ink,
    fontSize: 12.5,
    fontWeight: '500',
    lineHeight: 16,
  },
  serviceState: {
    color: c.muted,
    fontSize: 11.5,
    lineHeight: 15,
  },
  serviceActionBtn: {
    height: 24,
    paddingHorizontal: 9,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceElevated,
    borderColor: c.line,
    borderWidth: 1,
  },
  serviceActionText: {
    color: c.ink,
    fontSize: 11.5,
    fontWeight: '500',
    lineHeight: 14,
  },
  startAllBtn: {
    height: 34,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.graphiteAccent,
    marginTop: 2,
  },
  startAllBtnText: {
    color: c.graphiteAccentInk,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 16,
  },
  safetyRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  safetyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: 1,
  },
  safetyChipOk: {
    backgroundColor: 'rgba(52, 211, 153, 0.10)',
    borderColor: 'rgba(52, 211, 153, 0.24)',
  },
  safetyChipWarn: {
    backgroundColor: 'rgba(245, 158, 11, 0.10)',
    borderColor: 'rgba(245, 158, 11, 0.26)',
  },
  safetyText: {
    fontSize: 11,
    fontWeight: '500',
    lineHeight: 14,
  },
  safetyTextOk: { color: c.green },
  safetyTextWarn: { color: '#F59E0B' },
  authDrawer: {
    paddingTop: 10,
    borderTopColor: c.lineSoft,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  authTitle: {
    color: c.ink,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 17,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  inputField: {
    backgroundColor: c.track,
    borderColor: c.line,
    borderRadius: 8,
    borderWidth: 1,
    color: c.ink,
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
    height: 36,
    includeFontPadding: false,
    paddingHorizontal: 10,
    paddingVertical: 0,
    textAlignVertical: 'center',
  },
  presetRow: {
    flexDirection: 'row',
    gap: 6,
  },
  presetChip: {
    flex: 1,
    height: 25,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.track,
    borderColor: c.lineSoft,
    borderWidth: 1,
  },
  presetChipActive: {
    backgroundColor: c.pill,
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  presetChipText: {
    color: c.muted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    lineHeight: 14,
  },
  presetChipTextActive: {
    color: c.ink,
    fontWeight: '600',
  },
  confirmMiniBtn: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.graphiteAccent,
  },
  confirmMiniBtnText: {
    color: c.graphiteAccentInk,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 17,
  },
  stageRail: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderTopColor: c.lineSoft,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  stageItem: {
    alignItems: 'center',
    gap: 4,
    flex: 1,
  },
  stageDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#4A4A4A',
  },
  stageDotDone: { backgroundColor: c.green },
  stageDotCurrent: { backgroundColor: c.graphiteAccent, transform: [{ scale: 1.25 }] },
  stageLabel: { color: c.muted, fontSize: 11, lineHeight: 14 },
  stageLabelActive: { color: c.ink, fontWeight: '600' },
  progressWrap: { gap: 5 },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: c.sidebar,
    overflow: 'hidden',
  },
  progressFill: {
    height: 4,
    borderRadius: 2,
    backgroundColor: c.graphiteAccent,
  },
  jobWrap: {
    gap: 6,
    paddingTop: 8,
    borderTopColor: c.lineSoft,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  jobActions: {
    flexDirection: 'row',
    gap: 8,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  okText: { color: c.green, fontSize: 12, lineHeight: 16 },
  warnText: { color: '#F59E0B', fontSize: 12, lineHeight: 16 },
  errorText: { color: '#F87171', fontSize: 12, lineHeight: 16 },
  primaryCta: {
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.graphiteAccent,
  },
  primaryCtaText: {
    color: c.graphiteAccentInk,
    fontSize: 13.5,
    fontWeight: '600',
    lineHeight: 18,
  },
  disabled: { opacity: 0.42 },
  pressed: { opacity: 0.72 },
});
