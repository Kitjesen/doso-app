import { Ionicons } from '@expo/vector-icons';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  controlRobotServiceOverHotspot,
  DEFAULT_ROBOT_HW_REV,
  DEFAULT_ROBOT_MODEL,
  describeRobotServiceLabel,
  DIRECT_OTA_STAGE_STEPS,
  downloadFirmwareToPhone,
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
  getRequiredAppVersionForReleases,
  getRobotInstalledVersionForRelease,
  inspectRobotServicesOverHotspot,
  isAlreadyAdvancingInstallError,
  isCachedPackageCompatibleWithRobot,
  isCachedPackageExpired,
  isReleaseNewerThanRobot,
  isReleaseSupportedByApp,
  isRestartingOtaPhase,
  isSignedManifestCompatibleWithRobot,
  isUniversalHardwareRevision,
  loadCachedFirmwarePackages,
  packagesRequireSafetyGate,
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
  initialDeviceId?: string | null;
  embedded?: boolean;
  wizardStep?: FirmwareWizardStep;
  onWizardStepChange?: (step: FirmwareWizardStep) => void;
  onStepOneReadyChange?: (ready: boolean) => void;
  onEnterSafeState?: (onStep?: (step: SafePrepStep) => void, targetHost?: string | null) => Promise<void>;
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

function evaluateFreshSafetyForGatedOta(
  status: RobotLocalOtaStatus | null,
): { ok: boolean; reason: string | null } {
  if (!status || !status.safety) {
    return { ok: false, reason: '安全状态未确认' };
  }
  const checks = buildRobotSafetyChecks(status);
  const failedPower = checks.find((item) => item.key === 'power' && !item.ok);
  const failedPostureOrMotor = checks.find((item) => (item.key === 'posture' || item.key === 'motor') && !item.ok);
  if (failedPower) {
    return {
      ok: false,
      reason: status.safety.reason ? formatDirectOtaError(status.safety.reason) : failedPower.label,
    };
  }
  if (failedPostureOrMotor || !status.safety.ready) {
    return {
      ok: false,
      reason: formatDirectOtaError(status.safety.reason || 'cms_state_not_grounded'),
    };
  }
  return { ok: true, reason: null };
}

export function FirmwareUpdateScreen({
  deviceName,
  robotHost,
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
  const [checkingCloud, setCheckingCloud] = useState(true);
  const [cloudLatest, setCloudLatest] = useState<PublicFirmwareLatestPayload | null>(null);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudOffline, setCloudOffline] = useState(false);

  const [cachedPackages, setCachedPackages] = useState<Record<string, CachedFirmwarePackage>>({});
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<TransferProgress | null>(null);
  const [downloadBatchInfo, setDownloadBatchInfo] = useState<{ currentIndex: number; totalCount: number; currentTitle: string } | null>(null);

  const [checkingRobot, setCheckingRobot] = useState(Boolean(robotHost));
  const [robotStatus, setRobotStatus] = useState<RobotLocalOtaStatus | null>(null);
  const [robotError, setRobotError] = useState<string | null>(null);

  const [pushing, setPushing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<TransferProgress | null>(null);
  const [pushBatchInfo, setPushBatchInfo] = useState<{ currentIndex: number; totalCount: number; currentTitle: string } | null>(null);
  const [activeJob, setActiveJob] = useState<RobotLocalOtaJob | null>(null);
  const activeJobRef = useRef(activeJob);
  activeJobRef.current = activeJob;
  const [jobUnreachable, setJobUnreachable] = useState(false);
  const [completedBatchLabels, setCompletedBatchLabels] = useState<string[]>([]);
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
  ) => Promise<void>) | null>(null);

  // One-time inline verification drawer, inline connect drawer & compact service panel.
  const [firstInitPromptOpen, setFirstInitPromptOpen] = useState(false);
  const [servicesPanelOpen, setServicesPanelOpen] = useState(false);
  const [connectDrawerOpen, setConnectDrawerOpen] = useState(!robotHost);
  const [connectingInline, setConnectingInline] = useState(false);
  const [connectedOverrideHost, setConnectedOverrideHost] = useState<string | null>(null);
  const [servicesBusyUnit, setServicesBusyUnit] = useState<string | null>(null);
  const [robotServices, setRobotServices] = useState<RobotServiceStatus[] | null>(null);
  const [robotServicesHost, setRobotServicesHost] = useState<string | null>(null);
  const [serviceInitializing, setServiceInitializing] = useState(false);
  const [serviceInitProgress, setServiceInitProgress] = useState<TransferProgress | null>(null);
  const [deviceHost, setDeviceHost] = useState(robotHost ?? '');
  const [deviceAccount, setDeviceAccount] = useState('');
  const [devicePasscode, setDevicePasscode] = useState('');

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
  const inFlightRobotRefreshRef = useRef<{
    host: string;
    seq: number;
    syncCloud: boolean;
    promise: Promise<RobotLocalOtaStatus | null>;
  } | null>(null);
  const missingJobPollsRef = useRef<{ jobId: string; count: number }>({ jobId: '', count: 0 });
  const refreshAllSeqRef = useRef(0);
  const cloudRefreshSeqRef = useRef(0);
  const cloudTargetRef = useRef<{ model: string; hw: string } | null>(null);
  const inFlightCloudRefreshRef = useRef<{ key: string; promise: Promise<void> } | null>(null);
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

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [stopPolling]);

  const refreshCloud = useCallback(async (
    profile?: RobotLocalOtaStatus['profile'] | null,
    releaseId?: string | null,
  ) => {
    const targetModel = (profile?.model?.trim() || DEFAULT_ROBOT_MODEL).toLowerCase();
    const targetHw = (profile?.hardwareRevision?.trim() || DEFAULT_ROBOT_HW_REV).toLowerCase();
    const requestKey = `${targetModel}|${targetHw}|${releaseId ?? ''}`;
    const existing = inFlightCloudRefreshRef.current;
    if (existing && existing.key === requestKey) {
      return existing.promise;
    }
    const seq = ++cloudRefreshSeqRef.current;
    const targetChanged = Boolean(
      cloudTargetRef.current
      && (cloudTargetRef.current.model !== targetModel || cloudTargetRef.current.hw !== targetHw),
    );
    if (targetChanged) {
      cloudTargetRef.current = null;
      setCloudLatest(null);
    }
    setCheckingCloud(true);
    setCloudError(null);
    setCloudOffline(false);
    const promise = (async () => {
      try {
        const latest = await fetchPublicStableFirmware({
          model: profile?.model,
          hardwareRevision: profile?.hardwareRevision,
          releaseId: releaseId ?? undefined,
        });
        if (!mountedRef.current || cloudRefreshSeqRef.current !== seq) return;
        cloudTargetRef.current = { model: targetModel, hw: targetHw };
        setCloudLatest(latest);
        if (latest && !hasUserEditedSelectionRef.current) {
          setSelectedGroupIds((prev) => (prev.length > 0 ? prev : [latest.release.releaseId]));
        }
      } catch (err) {
        if (!mountedRef.current || cloudRefreshSeqRef.current !== seq) return;
        const msg = formatDirectOtaError(err);
        if (msg === '当前无外网连接' || msg === '连接超时') {
          setCloudOffline(true);
        } else {
          if (targetChanged) {
            cloudTargetRef.current = null;
            setCloudLatest(null);
          }
          setCloudError(msg);
        }
      } finally {
        if (inFlightCloudRefreshRef.current?.key === requestKey) {
          inFlightCloudRefreshRef.current = null;
        }
        if (mountedRef.current && cloudRefreshSeqRef.current === seq) setCheckingCloud(false);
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
    const hostChanged = verifiedHost !== pending.host;
    // Require matching deviceId before continuing; across host changes (e.g. hotspot -> Wi-Fi),
    // require positive non-empty deviceId equality and always push to the host that confirmed status.
    const deviceMatches = hostChanged
      ? Boolean(pendingId && liveId && pendingId === liveId)
      : pendingId
        ? liveId === pendingId
        : true;
    if (!deviceMatches || activeRobotHostRef.current !== verifiedHost) {
      setRobotError('设备地址变化，请确认后继续');
      return;
    }
    const finishedLabel = formatDirectOtaJobStatusMessage(job, { knownReleases: knownReleasesRef.current }).targetLabel;
    const nextCompleted = finishedLabel && !pending.completedLabels.includes(finishedLabel)
      ? [...pending.completedLabels, finishedLabel]
      : pending.completedLabels;
    setCompletedBatchLabels(nextCompleted);
    void runPushBatchRef.current?.(pending.remaining, verifiedHost, nextCompleted);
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
          void runPushBatchRef.current?.(pending.remaining, verifiedHost, nextCompleted);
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
    // Deduplicate concurrent probes for the same host (e.g. handleInlineConnect + refreshAll effect)
    // so neither caller treats same-host supersession as an unreachable robot.
    const existing = inFlightRobotRefreshRef.current;
    if (existing && existing.host === targetHost) {
      if (options?.syncCloud) existing.syncCloud = true;
      return existing.promise;
    }
    const seq = ++robotRefreshSeqRef.current;
    setCheckingRobot(true);
    setRobotError(null);
    const entry: {
      host: string;
      seq: number;
      syncCloud: boolean;
      promise: Promise<RobotLocalOtaStatus | null>;
    } = {
      host: targetHost,
      seq,
      syncCloud: Boolean(options?.syncCloud),
      promise: Promise.resolve(null),
    };
    entry.promise = (async () => {
      try {
        const status = await readRobotLocalOtaStatus(targetHost);
        if (!mountedRef.current || robotRefreshSeqRef.current !== seq) return null;
        if (activeRobotHostRef.current && activeRobotHostRef.current !== targetHost) {
          return null;
        }
        setRobotStatus(status);
        setJobUnreachable(false);
        if (status.job) {
          missingJobPollsRef.current = { jobId: '', count: 0 };
          setActiveJob(status.job);
          if (!isTerminalOtaPhase(status.job.phase)) {
            setWizardStep('device');
          } else {
            reconcileTerminalJobBatch(status.job, status.profile, targetHost);
          }
        } else {
          const prevJob = activeJobRef.current;
          if (prevJob && !isTerminalOtaPhase(prevJob.phase)) {
            const keepActive = reconcileMissingJob(prevJob.jobId, status.profile, targetHost);
            if (!keepActive) {
              setActiveJob(null);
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
  }, [connectedOverrideHost, reconcileMissingJob, reconcileTerminalJobBatch, refreshCloud, robotHost, setWizardStep]);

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
      setActiveJob(null);
      setRobotStatus(null);
    }
    // Claim ownership of the robot status + cloud catalog refresh for cleanHost so the
    // connectedOverrideHost -> refreshAll() effect does not issue duplicate probes/fetches.
    inlineConnectHostRef.current = cleanHost;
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
      const status = await refreshRobot(cleanHost, { syncCloud: true });
      if (!mountedRef.current) return false;
      if (status || controlConnected) {
        setConnectDrawerOpen(false);
        return true;
      }
      return false;
    } finally {
      if (inlineConnectHostRef.current === cleanHost) {
        inlineConnectHostRef.current = null;
      }
      if (mountedRef.current) setConnectingInline(false);
    }
  }, [onQuickConnectRobot, otaTransferActive, refreshRobot, stopPolling]);

  const refreshAll = useCallback(async () => {
    const allSeq = ++refreshAllSeqRef.current;
    // Publish cached firmware immediately without waiting for network checks (robot hotspots lack internet).
    const cachePromise = loadCachedFirmwarePackages()
      .then((cachedMap) => {
        if (mountedRef.current) setCachedPackages(cachedMap);
      })
      .catch(() => undefined);

    const targetHost = connectedOverrideHost ?? robotHost;
    if (targetHost) {
      if (inlineConnectHostRef.current === targetHost) {
        // handleInlineConnect owns the robot probe + cloud sync for this target host.
        await cachePromise;
        return;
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
      ) {
        return;
      }
      await refreshCloud(robot?.profile ?? null, null);
    } else {
      await Promise.all([
        refreshRobot(null),
        refreshCloud(null, null),
      ]);
    }
    await cachePromise;
  }, [connectedOverrideHost, refreshCloud, refreshRobot, robotHost]);

  const refreshAllRef = useRef(refreshAll);
  refreshAllRef.current = refreshAll;
  const refreshTargetKey = `${connectedOverrideHost ?? ''}|${robotHost ?? ''}`;

  useEffect(() => {
    void refreshAllRef.current();
  }, [refreshTargetKey]);

  useEffect(() => {
    stopPolling();
    if (!activeRobotHost || !activeJob || isTerminalOtaPhase(activeJob.phase)) {
      return;
    }
    const polledHost = activeRobotHost;
    let unreachableSinceMs: number | null = null;
    const isRestarting = isRestartingOtaPhase(activeJob.phase);
    const unreachableThresholdMs = isRestarting ? 90_000 : 20_000;
    pollRef.current = setInterval(() => {
      void readRobotLocalOtaStatus(polledHost)
        .then((status) => {
          if (!mountedRef.current || activeRobotHostRef.current !== polledHost) return;
          const wasUnreachable = unreachableSinceMs !== null;
          unreachableSinceMs = null;
          setJobUnreachable(false);
          if (wasUnreachable) {
            setRobotError((prev) => (prev === '设备失联，待重连确认' ? null : prev));
          }
          setRobotStatus(status);
          if (status.job) {
            missingJobPollsRef.current = { jobId: '', count: 0 };
            setActiveJob(status.job);
            if (isTerminalOtaPhase(status.job.phase)) {
              stopPolling();
              reconcileTerminalJobBatch(status.job, status.profile, polledHost);
            }
          } else {
            const keepActive = reconcileMissingJob(activeJob.jobId, status.profile, polledHost);
            if (!keepActive) {
              stopPolling();
              setActiveJob(null);
            }
          }
        })
        .catch(() => {
          if (!mountedRef.current || activeRobotHostRef.current !== polledHost) return;
          unreachableSinceMs ??= Date.now();
          if (Date.now() - unreachableSinceMs > unreachableThresholdMs) {
            // Keep activeJob, pendingBatchRef, and polling alive until a fresh read confirms the
            // job's real outcome on the robot; mark the connection stale so no second push can start.
            setRobotStatus(null);
            setJobUnreachable(true);
            setRobotError('设备失联，待重连确认');
          }
        });
    }, 1500);
    return stopPolling;
  }, [activeJob, activeRobotHost, reconcileMissingJob, reconcileTerminalJobBatch, stopPolling]);

  const validCachedPackages = useMemo(() => {
    const out: Record<string, CachedFirmwarePackage> = {};
    for (const [id, pkg] of Object.entries(cachedPackages)) {
      if (!isCachedPackageExpired(pkg)) {
        out[id] = pkg;
      }
    }
    return out;
  }, [cachedPackages]);

  const cachedExpired = useMemo(
    () => Object.values(cachedPackages).some((pkg) => isCachedPackageExpired(pkg)),
    [cachedPackages],
  );

  const { selectableReleases, archivedReleases } = useMemo(() => {
    const rawList = cloudLatest
      ? (cloudLatest.availableReleases.length > 0 ? cloudLatest.availableReleases : [cloudLatest.release])
      : Object.values(validCachedPackages).map((pkg) => pkg.release);
    return partitionCatalogForFirmwareScreen(rawList);
  }, [cloudLatest, validCachedPackages]);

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
  ) => {
    const targetHost = overrideHost ?? activeRobotHost;
    if (!targetHost || pkgs.length === 0) return;
    targetIntentGenRef.current += 1;
    otaTransferActiveRef.current = true;
    pendingBatchRef.current = null;
    const ordered = [...pkgs].sort(
      (a, b) => (releasePushOrder(a.release) - releasePushOrder(b.release)) || (a.release.sequence - b.release.sequence),
    );
    const completedLabels = [...priorCompletedLabels];
    setCompletedBatchLabels(completedLabels);
    setPushing(true);
    setRobotError(null);
    let installedCount = 0;
    let skippedLatestCount = 0;
    let currentPkg: CachedFirmwarePackage | null = null;
    try {
      let liveProfile = (!overrideHost || overrideHost === activeRobotHost) ? (robotStatus?.profile ?? null) : null;
      let batchDeviceId: string | null = null;
      const verifyGatedTargetSafety = async (): Promise<boolean> => {
        const freshTargetStatus = await readRobotLocalOtaStatus(targetHost);
        if (!mountedRef.current || activeRobotHostRef.current !== targetHost) return false;
        const freshDeviceId = freshTargetStatus.profile?.deviceId?.trim() || null;
        if (batchDeviceId && freshDeviceId && freshDeviceId !== batchDeviceId) {
          setRobotError('目标设备已变更');
          return false;
        }
        if (freshDeviceId) {
          batchDeviceId = freshDeviceId;
        }
        setRobotStatus(freshTargetStatus);
        liveProfile = freshTargetStatus.profile ?? liveProfile;
        const safetyVerdict = evaluateFreshSafetyForGatedOta(freshTargetStatus);
        if (!safetyVerdict.ok) {
          setRobotError(safetyVerdict.reason || '安全状态未确认');
          return false;
        }
        return true;
      };
      for (let i = 0; i < ordered.length; i += 1) {
        let pkg = ordered[i];
        currentPkg = pkg;
        if (!mountedRef.current || activeRobotHostRef.current !== targetHost) return;
        const requiresSafetyGate = packagesRequireSafetyGate([pkg]);
        setPushBatchInfo(
          ordered.length > 1
            ? { currentIndex: i + 1, totalCount: ordered.length, currentTitle: describeReleaseTitle(pkg.release) }
            : null,
        );
        // Hardware safety gate: re-read fresh status from the target right before
        // each gated package so conditions that changed while waiting on an earlier
        // item never slip past the client gate.
        if (requiresSafetyGate && !(await verifyGatedTargetSafety())) {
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
          if (!mountedRef.current || activeRobotHostRef.current !== targetHost) return;
          if (refreshed) {
            const saved = await updateCachedPackageManifest(
              pkg.release.releaseId,
              refreshed.manifest,
              refreshed.manifestExpiresAtMs,
            );
            pkg = saved ?? { ...pkg, manifest: refreshed.manifest, manifestExpiresAtMs: refreshed.manifestExpiresAtMs };
            setCachedPackages((prev) => ({ ...prev, [pkg.release.releaseId]: pkg }));
          }
          if (requiresSafetyGate && !(await verifyGatedTargetSafety())) {
            return;
          }
        }
        const total = totalCachedPackageBytes(pkg);
        setUploadProgress({ transferredBytes: 0, totalBytes: total });
        let job: RobotLocalOtaJob;
        try {
          job = await pushCachedFirmwareToRobot(targetHost, pkg, {
            onUploadProgress: (progress) => {
              if (mountedRef.current) setUploadProgress(progress);
            },
          });
        } catch (itemErr) {
          const msg = (itemErr instanceof Error ? itemErr.message : String(itemErr ?? '')).toLowerCase();
          if (
            msg.includes('target_hardware_mismatch')
            && targetProfile?.hardwareRevision
            && isUniversalHardwareRevision(pkg.release.hardwareRevision)
          ) {
            const boardSigned = await fetchPublicStableFirmware({
              model: targetProfile.model,
              hardwareRevision: targetProfile.hardwareRevision,
              releaseId: pkg.release.releaseId,
            }).catch(() => null);
            if (!mountedRef.current || activeRobotHostRef.current !== targetHost) return;
            if (boardSigned) {
              const saved = await updateCachedPackageManifest(
                pkg.release.releaseId,
                boardSigned.manifest,
                boardSigned.manifestExpiresAtMs,
              );
              pkg = saved ?? { ...pkg, manifest: boardSigned.manifest, manifestExpiresAtMs: boardSigned.manifestExpiresAtMs };
              setCachedPackages((prev) => ({ ...prev, [pkg.release.releaseId]: pkg }));
              if (requiresSafetyGate && !(await verifyGatedTargetSafety())) {
                return;
              }
              job = await pushCachedFirmwareToRobot(targetHost, pkg, {
                onUploadProgress: (progress) => {
                  if (mountedRef.current) setUploadProgress(progress);
                },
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
        installedCount += 1;
        if (!mountedRef.current) return;
        setActiveJob(job);
        if (ordered.length > 1 && i < ordered.length - 1) {
          // Wait for current item to finish on robot before pushing next item in queue.
          let currentJob = job;
          batchDeviceId = targetProfile?.deviceId?.trim() || batchDeviceId;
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
          while (mountedRef.current && activeRobotHostRef.current === targetHost && !isTerminalOtaPhase(currentJob.phase) && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            const status = await readRobotLocalOtaStatus(targetHost).catch(() => null);
            if (!mountedRef.current || activeRobotHostRef.current !== targetHost) return;
            if (status) {
              setRobotStatus(status);
              liveProfile = status.profile ?? liveProfile;
              if (status.profile?.deviceId?.trim()) {
                batchDeviceId = status.profile.deviceId.trim();
              }
              if (status.job && status.job.jobId === currentJob.jobId) {
                currentJob = status.job;
                setActiveJob(status.job);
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
      if (installedCount > 0 && skippedLatestCount > 0 && mountedRef.current) {
        const refreshed = await readRobotLocalOtaStatus(targetHost).catch(() => null);
        if (refreshed && mountedRef.current) {
          setRobotStatus(refreshed);
        }
      }
      if (installedCount === 0 && skippedLatestCount > 0 && mountedRef.current) {
        setRobotError('机器狗已是最新');
      }
    } catch (err) {
      console.warn('[FirmwareUpdate] runPushBatch failed:', err);
      if (!mountedRef.current) return;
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
      if (mountedRef.current) {
        setPushing(false);
        setUploadProgress(null);
        setPushBatchInfo(null);
      }
    }
  }, [activeRobotHost, robotStatus?.profile]);
  runPushBatchRef.current = runPushBatch;

  const handleConfirmFirstInitUpgrade = useCallback(async () => {
    const targetHost = activeRobotHost;
    if (selectedCachedPackages.length === 0 || !sharedBootstrapAgent || serviceInitializing || pushing || downloading) return;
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
          if (mountedRef.current) setServiceInitProgress(progress);
        },
      });
      if (!mountedRef.current) return;
      if (bootRes.services?.length) {
        setRobotServices(bootRes.services);
        setRobotServicesHost(targetHost);
      }
      setFirstInitPromptOpen(false);
      setServiceInitializing(false);
      setServiceInitProgress(null);
      const fresh = await refreshRobot(targetHost, { syncCloud: true });
      if (!mountedRef.current) return;
      if (fresh?.lanDirectOta) {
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
          await runPushBatch(eligible, targetHost);
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setRobotError(formatDirectOtaError(err));
      setServiceInitializing(false);
      setServiceInitProgress(null);
    }
  }, [
    activeRobotHost,
    deviceAccount,
    devicePasscode,
    downloading,
    pushing,
    refreshRobot,
    runPushBatch,
    selectedCachedPackages,
    serviceInitializing,
    sharedBootstrapAgent,
  ]);

  const switchActiveTargetForServiceHost = useCallback((targetHost: string, expectedIntentGen?: number): boolean => {
    if (activeRobotHostRef.current === targetHost) return true;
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
    activeRobotHostRef.current = targetHost;
    setConnectedOverrideHost(targetHost);
    setJobUnreachable(false);
    setActiveJob(null);
    setRobotStatus(null);
    return true;
  }, [stopPolling]);

  const handleInspectServices = useCallback(async () => {
    const targetHost = deviceHost.trim() || activeRobotHost;
    if (servicesBusyUnit || serviceInitializing) return;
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
    setServicesBusyUnit('inspect');
    setRobotError(null);
    try {
      const snap = await inspectRobotServicesOverHotspot(targetHost, {
        username: deviceAccount.trim(),
        password: devicePasscode,
      });
      if (!mountedRef.current) return;
      const canSyncTarget = switchActiveTargetForServiceHost(targetHost, intentGen);
      if (canSyncTarget || activeRobotHostRef.current === targetHost) {
        setRobotServices(snap.services);
        setRobotServicesHost(targetHost);
      }
      if (snap.lanDirectOta && canSyncTarget) {
        void refreshRobot(targetHost, { syncCloud: true });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setRobotError(formatDirectOtaError(err));
    } finally {
      if (mountedRef.current) setServicesBusyUnit(null);
    }
  }, [
    activeRobotHost,
    deviceAccount,
    deviceHost,
    devicePasscode,
    refreshRobot,
    serviceInitializing,
    servicesBusyUnit,
    switchActiveTargetForServiceHost,
  ]);

  const handleControlService = useCallback(async (unit: string, action: RobotServiceAction) => {
    const targetHost = deviceHost.trim() || activeRobotHost;
    if (servicesBusyUnit || serviceInitializing) return;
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
          if (!mountedRef.current) return;
          const canSyncTarget = switchActiveTargetForServiceHost(targetHost, intentGen);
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
      if (!mountedRef.current) return;
      const canSyncTarget = switchActiveTargetForServiceHost(targetHost, intentGen);
      if (canSyncTarget || activeRobotHostRef.current === targetHost) {
        setRobotServices(snap.services);
        setRobotServicesHost(targetHost);
      }
      if (canSyncTarget && (snap.lanDirectOta || unit === ROBOT_OTA_SERVICE_UNIT || unit === 'all')) {
        void refreshRobot(targetHost, { syncCloud: true });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setRobotError(formatDirectOtaError(err));
    } finally {
      if (mountedRef.current) setServicesBusyUnit(null);
    }
  }, [
    activeRobotHost,
    deviceAccount,
    deviceHost,
    devicePasscode,
    refreshRobot,
    robotServices,
    robotServicesHost,
    serviceInitializing,
    servicesBusyUnit,
    sharedBootstrapAgent,
    switchActiveTargetForServiceHost,
  ]);

  const handleRetrySafeInstall = useCallback(async () => {
    if (!activeRobotHost || !activeJob || jobActionBusy) return;
    const expectedHost = activeRobotHost;
    setJobActionBusy(true);
    setRobotError(null);
    try {
      const freshStatus = await readRobotLocalOtaStatus(expectedHost).catch(() => null);
      if (!mountedRef.current || activeRobotHostRef.current !== expectedHost) return;
      if (freshStatus) {
        setRobotStatus(freshStatus);
        if (freshStatus.job && freshStatus.job.jobId === activeJob.jobId && freshStatus.job.phase !== 'waiting_safe_window') {
          setActiveJob(freshStatus.job);
          return;
        }
      }
      const verdict = evaluateFreshSafetyForGatedOta(freshStatus);
      if (!verdict.ok) {
        setRobotError(verdict.reason || '安全状态未确认');
        return;
      }
      const job = await retryRobotLocalOtaInstall(expectedHost, activeJob.jobId);
      if (mountedRef.current && activeRobotHostRef.current === expectedHost) setActiveJob(job);
    } catch (err) {
      if (isAlreadyAdvancingInstallError(err)) {
        const fresh = await readRobotLocalOtaStatus(expectedHost).catch(() => null);
        if (mountedRef.current && activeRobotHostRef.current === expectedHost && fresh?.job && fresh.job.jobId === activeJob.jobId && fresh.job.phase !== 'waiting_safe_window') {
          setRobotStatus(fresh);
          setActiveJob(fresh.job);
          return;
        }
      }
      if (mountedRef.current) setRobotError(formatDirectOtaError(err));
    } finally {
      if (mountedRef.current) setJobActionBusy(false);
    }
  }, [activeJob, activeRobotHost, jobActionBusy]);

  const handleCancelJob = useCallback(async () => {
    if (!activeRobotHost || !activeJob || jobActionBusy) return;
    setJobActionBusy(true);
    pendingBatchRef.current = null;
    try {
      const job = await cancelRobotLocalOtaJob(activeRobotHost, activeJob.jobId);
      if (mountedRef.current) setActiveJob(job);
    } catch (err) {
      if (mountedRef.current) setRobotError(formatDirectOtaError(err));
    } finally {
      if (mountedRef.current) setJobActionBusy(false);
    }
  }, [activeJob, activeRobotHost, jobActionBusy]);

  const waitForSafeRobotStatus = useCallback(async (
    targetHost: string | null,
    waitingJobId?: string | null,
  ): Promise<RobotLocalOtaStatus | null> => {
    if (!targetHost) return null;
    let latest: RobotLocalOtaStatus | null = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, 750));
      }
      if (!mountedRef.current) return null;
      const status = await readRobotLocalOtaStatus(targetHost).catch(() => null);
      if (!mountedRef.current) return null;
      if (status) {
        latest = status;
        setRobotStatus(status);
        if (
          waitingJobId
          && status.job
          && status.job.jobId === waitingJobId
          && status.job.phase !== 'waiting_safe_window'
        ) {
          setActiveJob(status.job);
          return status;
        }
        const ready = evaluateFreshSafetyForGatedOta(status).ok;
        if (ready) {
          return status;
        }
      }
    }
    return latest;
  }, []);

  const handleEnterSafeState = useCallback(async () => {
    if (!canControlActiveTarget || !onEnterSafeState || !activeRobotHost || safeStateBusy) return;
    const expectedHost = activeRobotHost;
    targetIntentGenRef.current += 1;
    otaTransferActiveRef.current = true;
    setSafeStateBusy(true);
    setSafePrepStep('sitting');
    setRobotError(null);
    try {
      await onEnterSafeState((step) => {
        if (mountedRef.current) setSafePrepStep(step);
      }, expectedHost);
      if (mountedRef.current) setSafePrepStep('verifying');
      const waitingId = activeJob?.phase === 'waiting_safe_window' ? activeJob.jobId : null;
      const fresh = await waitForSafeRobotStatus(expectedHost, waitingId);
      if (!mountedRef.current || activeRobotHostRef.current !== expectedHost) return;
      if (waitingId && fresh?.job && fresh.job.jobId === waitingId && fresh.job.phase !== 'waiting_safe_window') {
        setActiveJob(fresh.job);
        return;
      }
      const safetyVerdict = evaluateFreshSafetyForGatedOta(fresh);
      if (expectedHost && waitingId && safetyVerdict.ok) {
        try {
          const retried = await retryRobotLocalOtaInstall(expectedHost, waitingId);
          if (mountedRef.current) setActiveJob(retried);
        } catch (retryErr) {
          if (isAlreadyAdvancingInstallError(retryErr)) {
            const latest = await readRobotLocalOtaStatus(expectedHost).catch(() => null);
            if (mountedRef.current && latest?.job && latest.job.jobId === waitingId) {
              setRobotStatus(latest);
              setActiveJob(latest.job);
              return;
            }
          }
          throw retryErr;
        }
      } else if (!safetyVerdict.ok) {
        setRobotError(safetyVerdict.reason || '安全状态未确认');
      }
    } catch (err) {
      if (mountedRef.current) setRobotError(formatDirectOtaError(err));
    } finally {
      if (mountedRef.current) {
        setSafeStateBusy(false);
        setSafePrepStep(null);
      }
    }
  }, [activeJob, activeRobotHost, canControlActiveTarget, onEnterSafeState, safeStateBusy, waitForSafeRobotStatus]);

  const handleSafePrepAndPush = useCallback(async (pkgs: CachedFirmwarePackage[], overrideHost?: string | null) => {
    const targetHost = overrideHost ?? activeRobotHost;
    if (
      !canControlActiveTarget
      || !onEnterSafeState
      || !targetHost
      || !robotHost
      || targetHost.trim() !== robotHost.trim()
      || pkgs.length === 0
      || safeStateBusy
      || pushing
      || serviceInitializing
    ) return;
    targetIntentGenRef.current += 1;
    otaTransferActiveRef.current = true;
    setSafeStateBusy(true);
    setSafePrepStep('sitting');
    setRobotError(null);
    try {
      await onEnterSafeState((step) => {
        if (mountedRef.current) setSafePrepStep(step);
      }, targetHost);
      if (mountedRef.current) setSafePrepStep('verifying');
      const fresh = await waitForSafeRobotStatus(targetHost);
      if (!mountedRef.current || activeRobotHostRef.current !== targetHost) return;
      if (packagesRequireSafetyGate(pkgs)) {
        const safetyVerdict = evaluateFreshSafetyForGatedOta(fresh);
        if (!safetyVerdict.ok) {
          setRobotError(safetyVerdict.reason || '安全状态未确认');
          return;
        }
      }
      setSafeStateBusy(false);
      setSafePrepStep(null);
      if (activeRobotHostRef.current !== targetHost) return;
      await runPushBatch(pkgs, targetHost);
    } catch (err) {
      if (mountedRef.current) setRobotError(formatDirectOtaError(err));
    } finally {
      if (mountedRef.current) {
        setSafeStateBusy(false);
        setSafePrepStep(null);
      }
    }
  }, [activeRobotHost, canControlActiveTarget, onEnterSafeState, pushing, robotHost, runPushBatch, safeStateBusy, serviceInitializing, waitForSafeRobotStatus]);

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

  const busy = downloading || pushing || serviceInitializing || jobBusy || safeStateBusy || checkingAppUpdate;
  const transferBusy = downloading || pushing || serviceInitializing || jobBusy || safeStateBusy;
  const refreshBusy = checkingCloud || checkingRobot || busy;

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
        label: checkingCloud ? '检查中…' : '重新检查',
        disabled: checkingCloud,
        onPress: () => { void refreshAll(); },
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
      label: checkingCloud ? '检查中…' : '重新检查',
      disabled: checkingCloud,
      onPress: () => { void refreshAll(); },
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
    refreshAll,
    requiredAppVersion,
    selectedCachedPackages.length,
    selectedGroups.length,
    selectedToDownload.length,
  ]);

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
    if (activeJob?.phase === 'waiting_safe_window') {
      if (postureOrMotorBlocked && canControlActiveTarget) {
        return {
          label: '趴下失能并继续',
          disabled: false,
          onPress: () => { void handleEnterSafeState(); },
        };
      }
      if (powerBlocked && !postureOrMotorBlocked) {
        return { label: '继续安装', disabled: true, onPress: () => undefined };
      }
      return {
        label: jobActionBusy ? '处理中…' : '继续安装',
        disabled: jobActionBusy,
        onPress: () => { void handleRetrySafeInstall(); },
      };
    }
    if (jobBusy) {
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
      if (needsSafePrep) {
        if (canControlActiveTarget) {
          return {
            label: '趴下失能并升级',
            disabled: false,
            onPress: () => { void handleSafePrepAndPush(eligibleCachedForRobot, activeRobotHost); },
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
        onPress: () => { void runPushBatch(eligibleCachedForRobot, activeRobotHost); },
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
    jobUnreachable,
    needsFirstInit,
    needsSafePrep,
    postureOrMotorBlocked,
    powerBlocked,
    pushBatchInfo,
    pushing,
    refreshRobot,
    requiredAppVersion,
    restartingPhase,
    robotConnected,
    robotStatus?.lanDirectOta,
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
                  onPress={() => { void refreshAll(); }}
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
                        onPress={() => { void handleEnterSafeState(); }}
                        style={({ pressed }) => [st.ghostBtn, safeStateBusy && st.disabled, pressed && st.pressed]}
                        testID="firmware-enter-safe-state"
                      >
                        <Text style={st.ghostBtnText}>{safeStateBusy ? '处理中…' : '趴下并失能'}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}

                {robotError && !restartingPhase ? <Text style={st.errorText}>{robotError}</Text> : null}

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

                    {activeJob.phase === 'waiting_safe_window' || canCancelOtaPhase(activeJob.phase) ? (
                      <View style={st.jobActions}>
                        {activeJob.phase === 'waiting_safe_window' ? (
                          <Pressable
                            disabled={jobActionBusy}
                            onPress={() => { void handleRetrySafeInstall(); }}
                            style={({ pressed }) => [st.ghostBtn, jobActionBusy && st.disabled, pressed && st.pressed]}
                          >
                            <Text style={st.ghostBtnText}>重试</Text>
                          </Pressable>
                        ) : null}
                        {canCancelOtaPhase(activeJob.phase) ? (
                          <Pressable
                            disabled={jobActionBusy}
                            onPress={() => { void handleCancelJob(); }}
                            style={({ pressed }) => [st.ghostBtn, jobActionBusy && st.disabled, pressed && st.pressed]}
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
              onPress={() => { void refreshAll(); }}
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
}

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
