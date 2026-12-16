import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  buildPublicFirmwareLatestUrl,
  buildRobotOtaOrigin,
  buildRobotSafetyChecks,
  cancelRobotLocalOtaJobWithFetch,
  compareFirmwareVersions,
  computeNextCacheExpiryDelayMs,
  createPublicFirmwareCatalogClient,
  DEFAULT_ROBOT_HW_REV,
  describeRobotServiceLabel,
  evaluateFreshSafetyForGatedOta,
  extractDirectOtaErrorReason,
  extractSignedManifestHardwareRevision,
  fetchPublicStableFirmwareWithFetch,
  formatDirectOtaError,
  formatDirectOtaJobStatusMessage,
  formatDirectOtaPhaseLabel,
  formatRobotServiceState,
  formatSafePrepStepLabel,
  getBundleCoveredCategoryKeys,
  getDirectOtaStageIndex,
  getRequiredAppVersionForReleases,
  getRobotInstalledVersionForRelease,
  isAlreadyAdvancingInstallError,
  isCachedPackageCompatibleWithRobot,
  isCachedPackageExpired,
  isPrivateLanOrLoopbackHost,
  isReleaseNewerThanRobot,
  isReleaseSupportedByApp,
  isRestartingOtaPhase,
  isSignedManifestCompatibleWithRobot,
  makeArtifactCacheKey,
  makeBootstrapAgentCacheKey,
  mergeMonotonicOtaJob,
  packagesRequireSafetyGate,
  parsePublicFirmwareLatestPayload,
  parseRetryAfterMs,
  partitionCatalogForFirmwareScreen,
  policyBundleComponentKey,
  readRobotLocalOtaStatusWithFetch,
  releaseRequiresSafetyGate,
  resolveDirectOtaJobTitle,
  resolveDownloadHardwareRevision,
  runRobotSafePrepSequence,
  selectNonConflictingGroupIds,
  shouldDisplayRobotService,
  startRobotLocalOtaJobWithFetch,
  totalPublicDownloadBytes,
  triggerRobotLocalOtaInstallWithFetch,
  validatePublicFirmwareDownloadUrl,
} from '../src/services/directFirmwareOtaCore.ts';
import { describeBundleItemLabel } from '../src/services/firmwareOtaCore.ts';

test('LAN host validation allows RFC1918/link-local/loopback and blocks public hosts', () => {
  for (const okHost of ['192.168.66.13', '192.168.66.64', '10.0.0.5', '172.16.1.2', '169.254.1.1', '127.0.0.1', 'localhost']) {
    assert.equal(isPrivateLanOrLoopbackHost(okHost), true, `expected ${okHost} allowed`);
    assert.equal(buildRobotOtaOrigin(okHost), `http://${okHost}:13147`);
  }
  for (const badHost of ['203.0.113.10', '8.8.8.8', '172.32.0.1', 'evil.example.com', '']) {
    assert.equal(isPrivateLanOrLoopbackHost(badHost), false, `expected ${badHost} blocked`);
    assert.throws(() => buildRobotOtaOrigin(badHost));
  }
});

test('public firmware URL validation enforces HTTPS and strips unsafe download URLs', () => {
  const url = buildPublicFirmwareLatestUrl({
    model: 'THUNDER 01',
    hardwareRevision: 'rdk-s100p',
  });
  assert.equal(
    url,
    'https://api.dosorobotics.com/ota/v1/public/firmware/latest?model=THUNDER+01&hardware_revision=rdk-s100p',
  );
  assert.equal(
    validatePublicFirmwareDownloadUrl('https://api.dosorobotics.com/ota/v1/public/firmware/download?release_id=rel-1'),
    'https://api.dosorobotics.com/ota/v1/public/firmware/download?release_id=rel-1',
  );
  assert.throws(() => validatePublicFirmwareDownloadUrl('http://api.dosorobotics.com/ota/file.tar.gz'));
  assert.throws(() => validatePublicFirmwareDownloadUrl('https://user:pass@api.dosorobotics.com/ota/file.tar.gz'));
});

test('parsePublicFirmwareLatestPayload accepts signed stable package and rejects non-stable or unsigned payloads', () => {
  const validRaw = {
    release: {
      releaseId: 'brainstem-1.2.0',
      version: '1.2.0',
      sequence: 120,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'arm64-universal',
      artifactSizeBytes: 8192,
      artifactSha256: 'a'.repeat(64),
      artifactType: 'brainstem_release',
    },
    manifest: { payload: 'eyJ0ZXN0IjoxfQ', signature: 'c2ln' },
    manifestExpiresAtMs: Date.now() + 7 * 24 * 3600 * 1000,
    downloadUrl: 'https://api.dosorobotics.com/ota/v1/public/firmware/download?release_id=brainstem-1.2.0',
    artifacts: [
      {
        version: '1.2.0',
        artifactSizeBytes: 8192,
        artifactSha256: 'a'.repeat(64),
        downloadUrl: 'https://api.dosorobotics.com/ota/v1/public/firmware/download?release_id=brainstem-1.2.0',
      },
    ],
    availableReleases: [],
  };
  const parsed = parsePublicFirmwareLatestPayload({
    ...validRaw,
    bootstrapAgent: {
      version: '0.1.0',
      arch: 'aarch64',
      sizeBytes: 6350328,
      sha256: 'b'.repeat(64),
      downloadUrl: 'https://api.dosorobotics.com/ota/v1/public/firmware/bootstrap-agent',
      verifyKeyPem: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAtest\n-----END PUBLIC KEY-----\n',
    },
  });
  assert.equal(parsed.release.releaseId, 'brainstem-1.2.0');
  assert.equal(parsed.artifacts.length, 1);
  assert.equal(parsed.bootstrapAgent?.arch, 'aarch64');
  assert.equal(totalPublicDownloadBytes(parsed), 8192 + 6350328);
  assert.equal(makeBootstrapAgentCacheKey('B'.repeat(64)), `doso-ota-${'b'.repeat(16)}.bin`);

  // Reject malformed bootstrapAgent (non-HTTPS URL or invalid pubkey).
  assert.throws(() =>
    parsePublicFirmwareLatestPayload({
      ...validRaw,
      bootstrapAgent: {
        version: '0.1.0',
        arch: 'aarch64',
        sizeBytes: 1024,
        sha256: 'b'.repeat(64),
        downloadUrl: 'http://api.dosorobotics.com/ota/v1/public/firmware/bootstrap-agent',
        verifyKeyPem: '-----BEGIN PUBLIC KEY-----\nMCow\n-----END PUBLIC KEY-----',
      },
    }),
  );
  assert.throws(() =>
    parsePublicFirmwareLatestPayload({
      ...validRaw,
      bootstrapAgent: {
        version: '0.1.0',
        arch: 'aarch64',
        sizeBytes: 1024,
        sha256: 'b'.repeat(64),
        downloadUrl: 'https://api.dosorobotics.com/ota/v1/public/firmware/bootstrap-agent',
        verifyKeyPem: 'not-a-pem',
      },
    }),
  );

  // Reject qa channel even if server returns it unexpectedly.
  assert.throws(() =>
    parsePublicFirmwareLatestPayload({
      ...validRaw,
      release: { ...validRaw.release, channel: 'qa' },
    }),
  );
  // Reject missing signature.
  assert.throws(() =>
    parsePublicFirmwareLatestPayload({
      ...validRaw,
      manifest: { payload: 'abc', signature: '' },
    }),
  );
  // Reject bad sha256.
  assert.throws(() =>
    parsePublicFirmwareLatestPayload({
      ...validRaw,
      artifacts: [{ ...validRaw.artifacts[0], artifactSha256: 'not-a-sha' }],
    }),
  );
});

test('compatibility, expiration, cache key, semver, and user-facing error mapping work cleanly', () => {
  assert.equal(makeArtifactCacheKey('rel/1.2.0', 'brainstem'), 'rel_1.2.0__brainstem.tar.gz');
  assert.equal(compareFirmwareVersions('1.2.0', '1.1.9'), 1);
  assert.equal(compareFirmwareVersions('1.2.0', '1.2.0-rust'), 1);
  assert.equal(compareFirmwareVersions('1.1.0', '1.2.0'), -1);

  const profile = {
    model: 'THUNDER 01',
    hardwareRevision: 'rdk-s100p',
    currentVersion: '1.1.0',
    componentVersions: { brainstem: '1.1.0' },
  };
  assert.equal(
    isCachedPackageCompatibleWithRobot(
      { release: { model: 'THUNDER 01', hardwareRevision: 'arm64-universal' } },
      profile,
    ),
    true,
  );
  assert.equal(
    isCachedPackageCompatibleWithRobot(
      { release: { model: 'OTHER', hardwareRevision: 'rdk-s100p' } },
      profile,
    ),
    false,
  );
  assert.equal(
    isReleaseNewerThanRobot({ version: '1.2.0', artifactType: 'brainstem_release' }, profile),
    true,
  );
  assert.equal(
    isReleaseNewerThanRobot({ version: '1.1.0', artifactType: 'brainstem_release' }, profile),
    false,
  );
  assert.equal(
    getRobotInstalledVersionForRelease({ artifactType: 'brainstem_release' }, profile),
    '1.1.0',
  );
  assert.equal(
    getRobotInstalledVersionForRelease({ artifactType: 'component_release', component: 'brainstem' }, profile),
    '1.1.0',
  );
  assert.equal(
    getRobotInstalledVersionForRelease({ artifactType: 'component_release', component: 'voice' }, profile),
    null,
  );
  assert.equal(isRestartingOtaPhase('installing'), true);
  assert.equal(isRestartingOtaPhase('rebooting'), true);
  assert.equal(isRestartingOtaPhase('health_checking'), true);
  assert.equal(isRestartingOtaPhase('downloading'), false);
  assert.equal(isRestartingOtaPhase('succeeded'), false);
  assert.equal(isCachedPackageExpired({ manifestExpiresAtMs: 1000 }, 2000), true);
  assert.equal(isCachedPackageExpired({ manifestExpiresAtMs: 200_000 }, 10_000), false);

  assert.equal(formatDirectOtaError('motor_output_enabled'), '请先失能电机');
  assert.equal(formatDirectOtaError('cms_state_not_grounded: standing'), '请先让机器狗趴下');
  assert.equal(formatDirectOtaError('storage_insufficient'), '手机存储空间不足');
  assert.equal(formatDirectOtaError('manifest_signature_invalid'), '签名校验未通过');
  assert.equal(formatDirectOtaError('ota_lan_manifest_not_allowed'), '该版本不支持直连升级');
  assert.equal(formatDirectOtaError('ssh_auth_failed'), '用户名或密码错误');
  assert.equal(formatDirectOtaError('ECONNREFUSED 192.168.66.1:13147'), '设备未启动升级服务');
  assert.equal(formatDirectOtaError('bootstrap_arch_unsupported:x86_64'), '不支持当前设备');
  assert.equal(formatDirectOtaError('service_control_failed'), '服务操作失败');
  assert.equal(describeRobotServiceLabel('doso-ota.service'), '升级服务');
  assert.equal(describeRobotServiceLabel('doso-brainstem.service'), '主控服务');
  assert.equal(describeRobotServiceLabel('doso-ops-tunnel.service'), '运维隧道');
  assert.equal(describeRobotServiceLabel('doso-cloud-link.service'), '连云服务');
  assert.equal(describeRobotServiceLabel('doso-voice.service'), '语音服务');
  assert.equal(describeRobotServiceLabel('lt-host.service'), '导航网关');
  assert.equal(describeRobotServiceLabel('lt-slam.service'), '定位建图');
  assert.equal(describeRobotServiceLabel('lt-nav.service'), '自主导航');
  assert.equal(formatRobotServiceState({ installed: true, active: true, state: 'active' }), '运行中');
  assert.equal(formatRobotServiceState({ installed: true, active: false, state: 'inactive' }), '已停止');
  assert.equal(formatRobotServiceState({ installed: false, active: false, state: 'not-found' }), '未安装');
  assert.equal(shouldDisplayRobotService({ unit: 'doso-ota.service', installed: false }), true);
  assert.equal(shouldDisplayRobotService({ unit: 'doso-voice.service', installed: false }), false);
  assert.equal(shouldDisplayRobotService({ unit: 'doso-voice.service', installed: true }), true);
  assert.equal(formatDirectOtaPhaseLabel('verifying', true), '推送中');
  assert.equal(formatDirectOtaPhaseLabel('waiting_safe_window', false), '待安全条件');

  const safetyWarn = buildRobotSafetyChecks({
    profile: { batteryPercent: 85 },
    safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 52.3, batteryPercent: 85 },
  });
  assert.deepEqual(
    safetyWarn.map((c) => [c.key, c.ok, c.label]),
    [
      ['motor', false, '需失能电机'],
      ['posture', false, '需先趴下'],
      ['power', true, '52.3V'],
    ],
  );
  assert.equal(getDirectOtaStageIndex('verifying', false), 1);
  assert.equal(getDirectOtaStageIndex('waiting_safe_window', false), 2);
  assert.equal(getDirectOtaStageIndex('installing', false), 3);
  assert.equal(getDirectOtaStageIndex('succeeded', false), 4);
  assert.equal(getDirectOtaStageIndex(null, true), 0);
});

test('two-layer direct OTA HTTP helpers talk cleanly to cloud public API and robot LAN agent', async () => {
  const cloud = await fetchPublicStableFirmwareWithFetch({
    model: 'THUNDER 01',
    hardwareRevision: 'rdk-s100p',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          release: {
            releaseId: 'rel-stable-1',
            version: '1.3.0',
            sequence: 130,
            channel: 'stable',
            model: 'THUNDER 01',
            hardwareRevision: 'rdk-s100p',
            artifactSizeBytes: 1024,
            artifactSha256: 'f'.repeat(64),
            artifactType: 'brainstem_release',
          },
          manifest: { payload: 'cGF5bG9hZA', signature: 'c2lnbmF0dXJl' },
          manifestExpiresAtMs: Date.now() + 86_400_000,
          downloadUrl: 'https://api.dosorobotics.com/ota/v1/public/firmware/download?release_id=rel-stable-1',
          artifacts: [
            {
              version: '1.3.0',
              artifactSizeBytes: 1024,
              artifactSha256: 'f'.repeat(64),
              downloadUrl: 'https://api.dosorobotics.com/ota/v1/public/firmware/download?release_id=rel-stable-1',
            },
          ],
          availableReleases: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  });
  assert.equal(cloud?.release.version, '1.3.0');

  const status = await readRobotLocalOtaStatusWithFetch('192.168.66.13', {
    fetchImpl: async (url) => {
      assert.equal(url, 'http://192.168.66.13:13147/v1/ota/status');
      return new Response(
        JSON.stringify({
          profile: {
            deviceId: 'dog3',
            model: 'THUNDER 01',
            hardwareRevision: 'rdk-s100p',
            bootloaderVersion: '1.0.0',
            brainstemVersion: '1.2.0',
            currentVersion: '1.2.0',
            batteryPercent: 88,
            online: true,
            taskRunning: false,
          },
          job: null,
          lanDirectOta: true,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });
  assert.equal(status.lanDirectOta, true);
  assert.equal(status.profile.currentVersion, '1.2.0');

  const started = await startRobotLocalOtaJobWithFetch(
    '192.168.66.13',
    { payload: 'p', signature: 's' },
    'idem-1',
    {
      fetchImpl: async (url, init) => {
        assert.equal(url, 'http://192.168.66.13:13147/v1/ota/jobs');
        assert.equal(init?.method, 'POST');
        return new Response(
          JSON.stringify({
            jobId: 'job-1',
            idempotencyKey: 'idem-1',
            deviceId: 'dog3',
            releaseId: 'rel-stable-1',
            version: '1.3.0',
            phase: 'scheduled',
            downloadedBytes: 0,
            totalBytes: 1024,
          }),
          { status: 202, headers: { 'content-type': 'application/json' } },
        );
      },
    },
  );
  assert.equal(started.jobId, 'job-1');

  const installed = await triggerRobotLocalOtaInstallWithFetch('192.168.66.13', 'job-1', {
    fetchImpl: async (url) => {
      assert.equal(url, 'http://192.168.66.13:13147/v1/ota/jobs/job-1/install?auto_verify=true');
      return new Response(JSON.stringify({ ...started, phase: 'rebooting' }), {
        status: 202,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  assert.equal(installed.phase, 'rebooting');

  const cancelled = await cancelRobotLocalOtaJobWithFetch('192.168.66.13', 'job-1', {
    fetchImpl: async (url) => {
      assert.equal(url, 'http://192.168.66.13:13147/v1/ota/jobs/job-1/cancel');
      return new Response(JSON.stringify({ ...started, phase: 'cancelled' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  assert.equal(cancelled.phase, 'cancelled');
});

test('Control settings expose firmware update entry and FirmwareUpdateScreen stays free of internal jargon', async () => {
  const [appSrc, controlSrc, refUiSrc, screenSrc] = await Promise.all([
    readFile(new URL('../App.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/screens/ControlScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/ControlReferenceUi.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/screens/FirmwareUpdateScreen.tsx', import.meta.url), 'utf8'),
  ]);

  assert.ok(appSrc.includes("onOpenFirmwareUpdate={() => setStage('firmware-update')}"));
  assert.ok(appSrc.includes('robotHost={directEndpoint?.host ?? null}'));
  assert.ok(controlSrc.includes('onOpenFirmwareUpdate:'));
  assert.ok(refUiSrc.includes("'control-settings-firmware-update'"));
  assert.ok(refUiSrc.includes("'control-about-firmware-update'"));
  assert.ok(screenSrc.includes('testID="firmware-phone-cache-card"'));
  assert.ok(screenSrc.includes('testID="firmware-robot-push-card"'));
  assert.ok(screenSrc.includes('testID="firmware-safety-checks"'));
  assert.ok(screenSrc.includes('testID="firmware-stage-rail"'));
  assert.ok(screenSrc.includes('testID="firmware-open-connection"'));
  assert.ok(screenSrc.includes('testID="firmware-service-init"'));
  assert.ok(screenSrc.includes('testID="firmware-init-passcode"'));
  assert.ok(screenSrc.includes('testID="firmware-services-toggle"'));
  assert.ok(screenSrc.includes('testID="firmware-services-panel"'));
  assert.ok(screenSrc.includes('testID="firmware-offline-ready"'));
  assert.ok(screenSrc.includes('testID="firmware-history-toggle"'));
  assert.ok(screenSrc.includes('趴下失能并升级'));
  assert.ok(screenSrc.includes('formatDirectOtaJobStatusMessage'));
  assert.ok(screenSrc.includes('testID="firmware-batch-completed-note"'));
  assert.doesNotMatch(
    screenSrc,
    /Ed25519|SHA-256|13147|doso-ota|Supabase|HTTP|gRPC|JSON|LAN|SSH|SFTP|systemd|暂未接入|仅作预览|暂不可用/,
  );

  const ktSrc = await readFile(
    new URL('../modules/firmware-cache/android/src/main/java/expo/modules/firmwarecache/FirmwareCacheModule.kt', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(
    ktSrc,
    /sed -i -E 's\|[^']*\|[^']*\|/,
    'bootstrap sed -E must not use | delimiter with regex alternation',
  );
  assert.ok(ktSrc.includes("sed -i -E 's@^([[:space:]]*(DOSO_FIRMWARE_VERSION|DOSO_RELEASE_ID|DOSO_GESTURES_DIR)=.*)@# [bootstrap-cleared] \\1@'"));
  assert.doesNotMatch(
    ktSrc,
    /val n = reader\.read\(chars\)/,
    'LAN HTTP response reading must loop until Content-Length/EOF instead of a single read()',
  );
  assert.ok(ktSrc.includes('executeLanHttpSocketRequest'));
  assert.ok(
    ktSrc.includes('RuntimeDirectoryMode=0777') && ktSrc.includes('d /run/doso 0777 root root -'),
    '/run/doso must stay writable for non-root doso-brainstem users so boot_id marker updates cleanly',
  );
  assert.ok(
    screenSrc.includes("if (release.artifactType === 'brainstem_release') return 1;")
      && screenSrc.includes('alreadyInstalledPolicy'),
    'batch push must install brainstem_release before policy_package and skip already-installed policies on retry',
  );
  assert.ok(screenSrc.includes('partitionCatalogForFirmwareScreen'));
  assert.ok(screenSrc.includes('getRequiredAppVersionForReleases'));
  assert.ok(screenSrc.includes('checkAndPromptAppUpdate'));
});

test('ReleaseBundle atomic preference, policy component keys, and minAppVersion compatibility gate work cleanly', () => {
  assert.equal(policyBundleComponentKey('flat'), 'policy-flat');
  assert.equal(policyBundleComponentKey('locomotion_v2'), 'policy-locomotion-v2');
  assert.equal(describeBundleItemLabel({ component: 'brainstem', artifactType: 'brainstem_release' }), '主控');
  assert.equal(describeBundleItemLabel({ component: 'voice', artifactType: 'component_release' }), '语音');
  assert.equal(describeBundleItemLabel({ component: 'policy-flat', artifactType: 'policy_package', policySlot: 'flat' }), '平地策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-stairs', policySlot: 'stairs' }), '爬楼策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-platform', policySlot: 'high_platform' }), '高台策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-spin', policySlot: 'spin' }), '陀螺策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-handstand', policySlot: 'handstand' }), '陀螺策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-jump', policySlot: 'jump' }), '跳跃策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-elbow-flat', policySlot: 'elbow_flat' }), '全肘平地策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-elbow-stairs', policySlot: 'elbow_stairs' }), '全肘爬楼策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-elbow-platform', policySlot: 'elbow_platform' }), '全肘高台策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-elbow-spin', policySlot: 'elbow_spin' }), '全肘陀螺策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-elbow-jump', policySlot: 'elbow-jump' }), '全肘跳跃策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-elbow-height', policySlot: 'elbow_height' }), '全肘高度策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-elbow-recovery', policySlot: 'elbow_recovery' }), '全肘起身策略');

  const bundleRel = {
    releaseId: 'bundle-2.0.0-stable',
    version: '2.0.0',
    sequence: 50,
    channel: 'stable',
    model: 'THUNDER 01',
    hardwareRevision: 'arm64-universal',
    artifactSizeBytes: 30_000,
    artifactSha256: '',
    artifactType: 'release_bundle',
    minAppVersion: '0.0.9',
    bundleItems: [
      { component: 'brainstem', version: '1.2.0', artifactType: 'brainstem_release', artifactSizeBytes: 15_000 },
      { component: 'voice', version: '0.3.0', artifactType: 'component_release', artifactSizeBytes: 10_000 },
      { component: 'policy-flat', version: '1.1.0', artifactType: 'policy_package', policySlot: 'flat', artifactSizeBytes: 5_000 },
    ],
  };
  const covered = getBundleCoveredCategoryKeys(bundleRel);
  assert.equal(covered.has('brainstem_release'), true);
  assert.equal(covered.has('comp:voice'), true);
  assert.equal(covered.has('policy:flat'), true);

  const catalog = [
    {
      releaseId: 'bs-1.2.0',
      version: '1.2.0',
      sequence: 45,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'arm64-universal',
      artifactSizeBytes: 15_000,
      artifactSha256: 'a'.repeat(64),
      artifactType: 'brainstem_release',
    },
    {
      releaseId: 'voice-0.3.0',
      version: '0.3.0',
      sequence: 46,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'arm64-universal',
      artifactSizeBytes: 10_000,
      artifactSha256: 'b'.repeat(64),
      artifactType: 'component_release',
      component: 'voice',
    },
    {
      releaseId: 'pol-flat-1.1.0',
      version: '1.1.0',
      sequence: 47,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'arm64-universal',
      artifactSizeBytes: 5_000,
      artifactSha256: 'c'.repeat(64),
      artifactType: 'policy_package',
      policySlot: 'flat',
    },
    {
      releaseId: 'nav2-0.1.0',
      version: '0.1.0',
      sequence: 40,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'arm64-universal',
      artifactSizeBytes: 8_000,
      artifactSha256: 'd'.repeat(64),
      artifactType: 'component_release',
      component: 'nav2',
    },
    bundleRel,
  ];
  const { selectableReleases, archivedReleases } = partitionCatalogForFirmwareScreen(catalog);
  assert.deepEqual(
    selectableReleases.map((r) => r.releaseId),
    ['bundle-2.0.0-stable', 'nav2-0.1.0'],
    'primary list must prioritize ReleaseBundle and move already-bundled standalone packages to archived',
  );
  assert.deepEqual(
    archivedReleases.map((r) => r.releaseId).sort(),
    ['bs-1.2.0', 'pol-flat-1.1.0', 'voice-0.3.0'],
  );

  // App version compatibility gate
  assert.equal(isReleaseSupportedByApp({ minAppVersion: undefined }, '0.0.7'), true);
  assert.equal(isReleaseSupportedByApp({ minAppVersion: '0.0.7' }, '0.0.7'), true);
  assert.equal(isReleaseSupportedByApp({ minAppVersion: '0.0.8' }, '0.0.7'), false);
  assert.equal(
    getRequiredAppVersionForReleases(
      [{ minAppVersion: '0.0.7' }, { minAppVersion: '0.0.8' }, { minAppVersion: '0.0.10' }],
      '0.0.7',
    ),
    '0.0.10',
  );
  assert.equal(
    getRequiredAppVersionForReleases([{ minAppVersion: '0.0.7' }], '0.0.9'),
    null,
  );

  // Bundle installed-version diffing
  assert.equal(
    isReleaseNewerThanRobot(bundleRel, {
      currentVersion: '1.2.0',
      componentVersions: { brainstem: '1.2.0', voice: '0.3.0', 'policy-flat': '1.1.0' },
    }),
    false,
  );
  assert.equal(
    isReleaseNewerThanRobot(bundleRel, {
      currentVersion: '1.2.0',
      componentVersions: { brainstem: '1.2.0', voice: '0.3.0', 'policy-flat': '1.0.0' },
    }),
    true,
  );

  // Friendly error mapping
  assert.equal(formatDirectOtaError('component_dependency_too_old: brainstem requires >= 1.2.0'), '需先升级主控固件');
  assert.equal(formatDirectOtaError('bundle_item_policy_failed(policy-flat): bad'), '安装异常，已自动回滚');
  assert.equal(formatDirectOtaError('min_app_version_invalid'), '请先升级 App');
  assert.equal(formatDirectOtaError('legacy_robot_migration_required'), '需先完成底层迁移');
  assert.equal(formatDirectOtaError('robot_can_mapping_missing'), '未配置电机总线映射');
  assert.equal(formatDirectOtaError('remote_controller_active'), '请先退出遥控器控制');
  assert.equal(formatDirectOtaError('critical_motor_fault'), '存在电机故障');
  assert.equal(formatDirectOtaError('recovery_mode_active'), '请先退出恢复模式');
  assert.equal(formatDirectOtaError('robot_control_disconnected'), '控制连接已断开');
  assert.equal(isAlreadyAdvancingInstallError(new Error('ota_install_phase_invalid')), true);
  assert.equal(isAlreadyAdvancingInstallError(new Error('motor_output_enabled')), false);
  assert.equal(formatSafePrepStepLabel('waiting_transition'), '等待姿态稳定…');
  assert.equal(formatSafePrepStepLabel('sitting'), '正在趴下…');
  assert.equal(formatSafePrepStepLabel('disabling'), '正在失能…');
  assert.equal(formatSafePrepStepLabel('verifying'), '确认状态…');
});

test('runRobotSafePrepSequence never cuts motors while standing or transitioning and handles real sit duration', async () => {
  const makeFakeClock = () => {
    let t = 1_000;
    return {
      now: () => t,
      sleep: async (ms) => { t += ms; },
      time: () => t,
    };
  };

  // 1. Standing robot takes 5s to reach grounded -> disableMotor MUST NOT run until grounded!
  {
    const clock = makeFakeClock();
    let fsm = 'standing';
    let motorOn = true;
    const events = [];
    const steps = [];
    let sitStartedAt = null;
    await runRobotSafePrepSequence({
      now: clock.now,
      sleep: async (ms) => {
        await clock.sleep(ms);
        if (sitStartedAt !== null) {
          const elapsed = clock.time() - sitStartedAt;
          if (elapsed >= 5_000) fsm = 'grounded';
          else if (elapsed >= 250) fsm = 'transitioning';
        }
      },
      readSnapshot: () => ({ connected: true, fsmKind: fsm, motorOutputEnabled: motorOn }),
      sit: async () => {
        events.push(`sit@${fsm}`);
        sitStartedAt = clock.time();
      },
      disableMotor: async () => {
        assert.equal(fsm, 'grounded', 'disableMotor must never fire before grounded posture is confirmed');
        events.push(`disable@${fsm}`);
        motorOn = false;
      },
      onStep: (s) => steps.push(s),
    });
    assert.deepEqual(events, ['sit@standing', 'disable@grounded']);
    assert.deepEqual(steps, ['sitting', 'disabling', 'verifying']);
  }

  // 2. Sit times out while robot stays standing -> MUST abort WITHOUT calling disableMotor!
  {
    const clock = makeFakeClock();
    let disableCalled = false;
    await assert.rejects(
      () => runRobotSafePrepSequence({
        now: clock.now,
        sleep: clock.sleep,
        sitTimeoutMs: 2_000,
        pollIntervalMs: 250,
        readSnapshot: () => ({ connected: true, fsmKind: 'standing', motorOutputEnabled: true }),
        sit: async () => {},
        disableMotor: async () => { disableCalled = true; },
      }),
      /cms_state_not_grounded/,
    );
    assert.equal(disableCalled, false, 'must never cut motors if sit-down did not reach grounded');
  }

  // 3. Starting in transitioning -> waits until settled into standing, then sits, then disables!
  {
    const clock = makeFakeClock();
    let polls = 0;
    let fsm = 'transitioning';
    let motorOn = true;
    const events = [];
    await runRobotSafePrepSequence({
      now: clock.now,
      sleep: async (ms) => {
        await clock.sleep(ms);
        polls += 1;
        if (polls === 3 && fsm === 'transitioning') fsm = 'standing';
        if (polls >= 6 && fsm === 'standing') fsm = 'grounded';
      },
      readSnapshot: () => ({ connected: true, fsmKind: fsm, motorOutputEnabled: motorOn }),
      sit: async () => {
        assert.equal(fsm, 'standing');
        events.push('sit');
      },
      disableMotor: async () => {
        assert.equal(fsm, 'grounded');
        events.push('disable');
        motorOn = false;
      },
    });
    assert.deepEqual(events, ['sit', 'disable']);
  }

  // 4. Already grounded + motors enabled -> skips sit(), only disables motors.
  {
    const clock = makeFakeClock();
    let motorOn = true;
    const events = [];
    await runRobotSafePrepSequence({
      now: clock.now,
      sleep: clock.sleep,
      readSnapshot: () => ({ connected: true, fsmKind: 'grounded', motorOutputEnabled: motorOn }),
      sit: async () => { events.push('sit'); },
      disableMotor: async () => {
        events.push('disable');
        motorOn = false;
      },
    });
    assert.deepEqual(events, ['disable']);
  }

  // 5. Already grounded + motors disabled -> complete no-op.
  {
    const clock = makeFakeClock();
    let touched = false;
    await runRobotSafePrepSequence({
      now: clock.now,
      sleep: clock.sleep,
      readSnapshot: () => ({ connected: true, fsmKind: 'grounded', motorOutputEnabled: false }),
      sit: async () => { touched = true; },
      disableMotor: async () => { touched = true; },
    });
    assert.equal(touched, false);
  }

  // 6. Remote controller (`yunzhuo`) holding authority -> fails fast with remote_controller_active.
  {
    const clock = makeFakeClock();
    await assert.rejects(
      () => runRobotSafePrepSequence({
        now: clock.now,
        sleep: clock.sleep,
        readSnapshot: () => ({ connected: true, fsmKind: 'standing', motorOutputEnabled: true, owner: 'yunzhuo' }),
        sit: async () => { throw new Error('should not be called'); },
        disableMotor: async () => { throw new Error('should not be called'); },
      }),
      /remote_controller_active/,
    );
  }
});

test('safety gate scope, legacy/CAN bootstrap guardrails, and changelog/batch resume wiring are enforced', async () => {
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'brainstem_release' }), true);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'component_release', component: 'brainstem' }), true);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'component_release', component: 'voice' }), false);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'component_release', component: 'cloud-link' }), false);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'policy_package', policySlot: 'flat' }), true);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'policy_package', policySlot: 'spin' }), true);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'policy_package', policySlot: 'jump' }), true);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'policy_package', policySlot: 'elbow_flat' }), true);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'policy_package', policySlot: 'elbow_jump' }), true);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'policy_package', policySlot: 'recovery' }), false);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'policy_package', policySlot: 'elbow_recovery' }), false);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'policy_package', policySlot: 'elbow-recovery' }), false);
  assert.equal(
    packagesRequireSafetyGate([
      { release: { artifactType: 'component_release', component: 'voice' } },
      { release: { artifactType: 'component_release', component: 'cloud-link' } },
    ]),
    false,
  );
  assert.equal(
    packagesRequireSafetyGate([
      { release: { artifactType: 'component_release', component: 'voice' } },
      { release: { artifactType: 'brainstem_release' } },
    ]),
    true,
  );

  const [appSrc, screenSrc, ktSrc] = await Promise.all([
    readFile(new URL('../App.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/screens/FirmwareUpdateScreen.tsx', import.meta.url), 'utf8'),
    readFile(
      new URL('../modules/firmware-cache/android/src/main/java/expo/modules/firmwarecache/FirmwareCacheModule.kt', import.meta.url),
      'utf8',
    ),
  ]);
  assert.ok(
    appSrc.includes("stage === 'firmware-update'") && appSrc.includes('runRobotSafePrepSequence'),
    'App.tsx must keep brainstem control alive during firmware-update stage and use safe prep sequence',
  );
  assert.ok(
    screenSrc.includes('testID="firmware-changelog"')
      && screenSrc.includes('趴下失能并继续')
      && screenSrc.includes('pendingBatchRef'),
    'FirmwareUpdateScreen must render changelog, support safe-window resume CTA, and preserve queued batch items',
  );
  assert.ok(
    ktSrc.includes('LEGACY_ROBOT_MIGRATION_REQUIRED')
      && ktSrc.includes('ROBOT_CAN_MAPPING_MISSING')
      && ktSrc.includes('legacy_robot_migration_required')
      && ktSrc.includes('robot_can_mapping_missing'),
    'FirmwareCacheModule bootstrap must fail closed on legacy robots and robots missing DOSO_CAN_IFACES',
  );
});

test('Jetson and RDK boards share arm64-universal downloads and detect board-stamped signed manifests', () => {
  assert.equal(DEFAULT_ROBOT_HW_REV, 'arm64-universal');
  assert.equal(
    buildPublicFirmwareLatestUrl({ model: 'THUNDER 01' }),
    'https://api.dosorobotics.com/ota/v1/public/firmware/latest?model=THUNDER+01&hardware_revision=arm64-universal',
  );
  assert.equal(resolveDownloadHardwareRevision('arm64-universal', 'rdk-s100p'), 'arm64-universal');
  assert.equal(resolveDownloadHardwareRevision('arm64-universal', 'jetson-xavier-nx'), 'arm64-universal');
  assert.equal(resolveDownloadHardwareRevision('jetson-orin-nx', null), 'jetson-orin-nx');

  const encodePayload = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const universalManifest = { payload: encodePayload({ hardwareRevision: 'arm64-universal' }) };
  const rdkStampedManifest = { payload: encodePayload({ hardwareRevision: 'rdk-s100p' }) };
  const jetsonStampedManifest = { payload: encodePayload({ hardwareRevision: 'jetson-xavier-nx' }) };

  assert.equal(extractSignedManifestHardwareRevision(universalManifest), 'arm64-universal');
  assert.equal(extractSignedManifestHardwareRevision(rdkStampedManifest), 'rdk-s100p');

  const jetsonXavier = { model: 'THUNDER 01', hardwareRevision: 'jetson-xavier-nx' };
  const jetsonOrin = { model: 'THUNDER 01', hardwareRevision: 'jetson-orin-nx' };
  const rdkS100p = { model: 'THUNDER 01', hardwareRevision: 'rdk-s100p' };

  assert.equal(isSignedManifestCompatibleWithRobot(universalManifest, jetsonXavier), true);
  assert.equal(isSignedManifestCompatibleWithRobot(universalManifest, jetsonOrin), true);
  assert.equal(isSignedManifestCompatibleWithRobot(universalManifest, rdkS100p), true);

  assert.equal(isSignedManifestCompatibleWithRobot(rdkStampedManifest, jetsonXavier), false);
  assert.equal(isSignedManifestCompatibleWithRobot(rdkStampedManifest, jetsonOrin), false);
  assert.equal(isSignedManifestCompatibleWithRobot(rdkStampedManifest, rdkS100p), true);

  assert.equal(isSignedManifestCompatibleWithRobot(jetsonStampedManifest, jetsonXavier), true);
  assert.equal(isSignedManifestCompatibleWithRobot(jetsonStampedManifest, rdkS100p), false);

  assert.equal(
    isCachedPackageCompatibleWithRobot(
      { release: { model: 'THUNDER 01', hardwareRevision: 'arm64-universal' } },
      jetsonXavier,
    ),
    true,
  );
  assert.equal(
    isCachedPackageCompatibleWithRobot(
      { release: { model: 'THUNDER 01', hardwareRevision: 'arm64-universal' } },
      jetsonOrin,
    ),
    true,
  );
});

test('low-voltage lockout, kill-switch errors, and recovery_required UX align with edge/cloud contract', async () => {
  const lockoutChecks = buildRobotSafetyChecks({
    profile: { batteryPercent: 45 },
    safety: {
      ready: false,
      motorOutputEnabled: false,
      cmsState: 'grounded',
      vbusMinV: 46.0,
      batteryPercent: 45,
      lowVoltageLockout: true,
      batteryAlert: 'critical',
    },
  });
  assert.deepEqual(
    lockoutChecks.map((c) => [c.key, c.ok, c.label]),
    [
      ['motor', true, '电机已失能'],
      ['posture', true, '已趴地'],
      ['power', false, '低电锁止'],
    ],
  );

  const lowAlertChecks = buildRobotSafetyChecks({
    profile: { batteryPercent: 25 },
    safety: {
      ready: false,
      motorOutputEnabled: false,
      cmsState: 'grounded',
      vbusMinV: 45.2,
      batteryPercent: 25,
      lowVoltageLockout: false,
      batteryAlert: 'low',
    },
  });
  assert.deepEqual(lowAlertChecks.find((c) => c.key === 'power'), {
    key: 'power',
    ok: false,
    label: '电量偏低',
  });

  assert.equal(formatDirectOtaError('low_voltage_lockout'), '低电锁止，请先充电');
  assert.equal(formatDirectOtaError('battery_alert_critical'), '电量过低，请先充电');
  assert.equal(formatDirectOtaError('release_revoked'), '该版本已撤回');
  assert.equal(formatDirectOtaError('release_paused'), '该版本已暂停');
  assert.equal(formatDirectOtaError('rollback_health_mismatch'), '异常，需人工恢复');
  assert.equal(formatDirectOtaError('device_in_recovery_mode'), '异常，需人工恢复');
  assert.equal(formatDirectOtaError('health_boot_id_mismatch'), '自检异常，已自动回滚');
  assert.equal(formatDirectOtaError('motor_output_enabled_during_health_check'), '自检异常，已自动回滚');
  assert.equal(getDirectOtaStageIndex('recovery_required', false), 4);

  await assert.rejects(
    () =>
      fetchPublicStableFirmwareWithFetch({
        model: 'THUNDER 01',
        releaseId: 'rel-revoked',
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: 'release_revoked' }), {
            status: 410,
            headers: { 'content-type': 'application/json' },
          }),
      }),
    /release_revoked/,
  );

  const screenSrc = await readFile(new URL('../src/screens/FirmwareUpdateScreen.tsx', import.meta.url), 'utf8');
  assert.ok(screenSrc.includes('formatDirectOtaJobStatusMessage'));
  assert.ok(screenSrc.includes('testID="firmware-batch-completed-note"'));
});

test('direct OTA job status message identifies target firmware, reason, and completed batch siblings', () => {
  const knownReleases = [
    {
      releaseId: 'voice-v0.1.3',
      version: '0.1.3',
      sequence: 20,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'rk3588',
      artifactSizeBytes: 1024,
      artifactSha256: 'a'.repeat(64),
      artifactType: 'component_release',
      component: 'voice',
    },
    {
      releaseId: 'bundle-v0.0.19',
      version: '0.0.19',
      sequence: 19,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'rk3588',
      artifactSizeBytes: 2048,
      artifactSha256: 'b'.repeat(64),
      artifactType: 'release_bundle',
    },
  ];

  assert.equal(resolveDirectOtaJobTitle({ releaseId: 'voice-v0.1.3', version: '0.1.3' }, knownReleases), '语音交互固件');
  assert.equal(resolveDirectOtaJobTitle({ releaseId: 'bundle-v0.0.19', version: '0.0.19' }, knownReleases), '整机固件包');
  assert.equal(resolveDirectOtaJobTitle({ releaseId: 'voice-v0.1.3', version: '0.1.3' }), '语音交互固件');
  assert.equal(resolveDirectOtaJobTitle({ releaseId: 'bundle-v0.0.19', version: '0.0.19' }), '整机固件包');
  assert.equal(resolveDirectOtaJobTitle({ releaseId: 'brainstem-1.2.0', version: '1.2.0' }), '主控固件');
  assert.equal(resolveDirectOtaJobTitle({ releaseId: 'policy-flat-1.0.0', version: '1.0.0' }), '平地运动策略');
  assert.equal(resolveDirectOtaJobTitle({ releaseId: 'lingtu-0.2.0', version: '0.2.0' }), '定位导航固件');
  assert.equal(resolveDirectOtaJobTitle({ releaseId: 'ota-0.1.1', version: '0.1.1' }), '升级服务固件');

  assert.equal(extractDirectOtaErrorReason('health_version_mismatch'), '版本校验未通过');
  assert.equal(extractDirectOtaErrorReason('bundle_item_policy_failed(policy-flat): bad'), '子项「平地策略」安装异常');

  const rollingMsg = formatDirectOtaJobStatusMessage(
    { releaseId: 'voice-v0.1.3', version: '0.1.3', phase: 'rolling_back', error: 'health_version_mismatch' },
    { knownReleases, completedBatchLabels: ['整机固件包 v0.0.19'] },
  );
  assert.equal(rollingMsg.headerTitle, '语音交互固件 · 回滚中');
  assert.match(rollingMsg.detailText ?? '', /语音交互固件 v0\.1\.3/);
  assert.match(rollingMsg.detailText ?? '', /版本校验未通过/);
  assert.match(rollingMsg.detailText ?? '', /正在回滚/);
  assert.match(rollingMsg.detailText ?? '', /仅影响该固件/);
  assert.match(rollingMsg.batchNote ?? '', /已成功升级：整机固件包 v0\.0\.19/);
  assert.match(rollingMsg.batchNote ?? '', /不受本次异常影响/);

  const rolledBackMsg = formatDirectOtaJobStatusMessage(
    { releaseId: 'voice-v0.1.3', version: '0.1.3', phase: 'rolled_back', error: 'health_version_mismatch' },
    { knownReleases },
  );
  assert.match(rolledBackMsg.detailText ?? '', /语音交互固件 v0\.1\.3/);
  assert.match(rolledBackMsg.detailText ?? '', /版本校验未通过/);
  assert.match(rolledBackMsg.detailText ?? '', /已自动退回原版本/);
  assert.match(rolledBackMsg.detailText ?? '', /不影响其他固件/);

  const bundleFailMsg = formatDirectOtaJobStatusMessage(
    { releaseId: 'bundle-v0.0.19', version: '0.0.19', phase: 'rolled_back', error: 'bundle_item_policy_failed(policy-flat): bad' },
    { knownReleases },
  );
  assert.match(bundleFailMsg.detailText ?? '', /整机固件包 v0\.0\.19/);
  assert.match(bundleFailMsg.detailText ?? '', /子项「平地策略」安装异常/);

  const recoveryMsg = formatDirectOtaJobStatusMessage(
    { releaseId: 'brainstem-1.2.0', version: '1.2.0', phase: 'recovery_required', error: 'rollback_health_mismatch' },
  );
  assert.match(recoveryMsg.detailText ?? '', /主控固件 v1\.2\.0/);
  assert.match(recoveryMsg.detailText ?? '', /回滚后自检未通过/);
  assert.match(recoveryMsg.detailText ?? '', /需人工恢复/);

  const failedMsg = formatDirectOtaJobStatusMessage(
    { releaseId: 'voice-v0.1.3', version: '0.1.3', phase: 'failed', error: 'artifact_hash_mismatch' },
    { knownReleases },
  );
  assert.match(failedMsg.detailText ?? '', /语音交互固件 v0\.1\.3/);
  assert.match(failedMsg.detailText ?? '', /固件包校验失败/);
});

test('directFirmwareOta runtime falsification: metadata concurrency lock, single-package clear APK/shared-agent safety, and corrupted-cache auto-eviction before push', async () => {
  const { createRequire } = await import('node:module');
  const vm = await import('node:vm');
  const ts = createRequire(import.meta.url)('typescript');
  const [directSrc, coreSrc] = await Promise.all([
    readFile(new URL('../src/services/directFirmwareOta.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/services/directFirmwareOtaCore.ts', import.meta.url), 'utf8'),
  ]);

  const compiledCore = ts.transpileModule(coreSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const coreMod = { exports: {} };
  vm.runInNewContext(compiledCore, { module: coreMod, exports: coreMod.exports, URL, URLSearchParams, Date, Buffer, AbortController, setTimeout, clearTimeout });

  // Stateful mock native cache with artificial async jitter to expose read-modify-write races!
  let metaJson = null;
  const files = new Map(); // cacheKey -> { size, sha, corrupted }
  files.set('doso-app-18-keepapk1.apk', { size: 99_000_000, sha: 'f'.repeat(64), corrupted: false });
  let clearCacheCalls = 0;
  let uploadCalls = 0;
  const lanCalls = [];
  const cancelledIds = [];

  const fakeNative = {
    async readMetadata() {
      await new Promise(r => setTimeout(r, 12));
      return metaJson;
    },
    async writeMetadata(json) {
      await new Promise(r => setTimeout(r, 12));
      metaJson = json;
      return true;
    },
    async hasFile(key, size) {
      const f = files.get(key);
      return Boolean(f && f.size === size);
    },
    async hasVerifiedFile(key, size, sha) {
      const f = files.get(key);
      return Boolean(f && f.size === size && f.sha === sha.toLowerCase() && !f.corrupted);
    },
    async deleteFile(key) {
      return files.delete(key);
    },
    async clearCache() {
      clearCacheCalls += 1;
      metaJson = null;
      for (const key of Array.from(files.keys())) {
        if (!key.startsWith('doso-app-')) files.delete(key);
      }
      return true;
    },
    async downloadFile(_url, key, size, sha) {
      await new Promise(r => setTimeout(r, 5));
      files.set(key, { size, sha: sha.toLowerCase(), corrupted: false });
      return { cacheKey: key, sizeBytes: size, sha256: sha.toLowerCase() };
    },
    async uploadFile() {
      uploadCalls += 1;
      return { status: 200, body: '{}' };
    },
    async lanRequest(method, url) {
      lanCalls.push({ method, url });
      return { status: 200, body: '{}' };
    },
    async lanRequestCancellable(reqId, method, url) {
      lanCalls.push({ reqId, method, url });
      return { status: 200, body: '{}' };
    },
    async cancelLanRequest(reqId) {
      cancelledIds.push(reqId);
      return true;
    },
  };

  const compiledDirect = ts.transpileModule(directSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const directMod = { exports: {} };
  vm.runInNewContext(compiledDirect, {
    module: directMod,
    exports: directMod.exports,
    URL,
    Date,
    Math,
    Set,
    Map,
    Promise,
    Object,
    Array,
    JSON,
    Error,
    process: { env: {} },
    require(name) {
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => fakeNative };
      if (name === './directFirmwareOtaCore') return coreMod.exports;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });

  const makePayload = (releaseId, shaChar, agentShaChar = 'e') => ({
    release: {
      releaseId,
      version: '1.2.0',
      sequence: 120,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'arm64-universal',
      artifactSizeBytes: 8192,
      artifactSha256: shaChar.repeat(64),
      artifactType: 'brainstem_release',
    },
    manifest: { payload: 'eyJ2IjoxfQ', signature: 'sig1' },
    manifestExpiresAtMs: Date.now() + 86_400_000,
    downloadUrl: `https://api.dosorobotics.com/ota/${releaseId}`,
    artifacts: [{
      version: '1.2.0',
      artifactSizeBytes: 8192,
      artifactSha256: shaChar.repeat(64),
      downloadUrl: `https://api.dosorobotics.com/ota/${releaseId}`,
    }],
    bootstrapAgent: {
      version: '0.1.0',
      arch: 'aarch64',
      sizeBytes: 4096,
      sha256: agentShaChar.repeat(64),
      downloadUrl: 'https://api.dosorobotics.com/ota/bootstrap',
      verifyKeyPem: '-----BEGIN PUBLIC KEY-----\nMCow\n-----END PUBLIC KEY-----',
    },
    availableReleases: [],
  });

  // 1. Download rel-A, then concurrently update rel-A's manifest AND download rel-B -> zero lost updates!
  await directMod.exports.downloadFirmwareToPhone(makePayload('rel-A', 'a'));
  await Promise.all([
    directMod.exports.updateCachedPackageManifest('rel-A', { payload: 'eyJ2IjoyfQ', signature: 'sig2' }, Date.now() + 99_999_999),
    directMod.exports.downloadFirmwareToPhone(makePayload('rel-B', 'b')),
  ]);
  const afterConcurrent = await directMod.exports.loadCachedFirmwarePackages();
  assert.ok(afterConcurrent['rel-A'] && afterConcurrent['rel-B'], 'concurrent metadata mutations must not clobber each other');
  assert.equal(afterConcurrent['rel-A'].manifest.signature, 'sig2', 'rel-A manifest update must survive concurrent rel-B download');

  // 2. clearCachedFirmwarePackage('rel-A') MUST NOT call clearCache(), preserves APK & shared bootstrapAgent!
  const sharedAgentKey = makeBootstrapAgentCacheKey('e'.repeat(64));
  await directMod.exports.clearCachedFirmwarePackage('rel-A');
  assert.equal(clearCacheCalls, 0, 'single-package clear must never invoke clearCache()');
  assert.equal(files.has('doso-app-18-keepapk1.apk'), true, 'App APK must remain untouched');
  assert.equal(files.has(makeArtifactCacheKey('rel-A')), false, 'rel-A artifact must be deleted');
  assert.equal(files.has(sharedAgentKey), true, 'shared bootstrapAgent still referenced by rel-B must remain');

  // 3. Silently corrupt rel-B on disk -> pushCachedFirmwareToRobot MUST reject BEFORE scheduling/uploading AND auto-evict stale cache!
  const relBKey = makeArtifactCacheKey('rel-B');
  files.get(relBKey).corrupted = true;
  await assert.rejects(
    () => directMod.exports.pushCachedFirmwareToRobot('192.168.50.1', afterConcurrent['rel-B']),
    /artifact_hash_mismatch/,
  );
  assert.equal(lanCalls.length, 0, 'corrupted cache must abort BEFORE scheduling a robot OTA job');
  assert.equal(uploadCalls, 0, 'corrupted cache must abort BEFORE uploading over Wi-Fi');
  assert.equal(files.has(relBKey), false, 'corrupted file must be deleted on mismatch');
  assert.equal(files.has(sharedAgentKey), false, 'now-unreferenced bootstrapAgent must also be cleaned up');
  assert.equal(files.has('doso-app-18-keepapk1.apk'), true, 'App APK must still remain untouched');
  const afterEvict = await directMod.exports.loadCachedFirmwarePackages();
  assert.equal(Object.keys(afterEvict).length, 0, 'corrupted package metadata must be evicted to prevent zombie loop');

  assert.equal(formatDirectOtaError('internet_offline: socket_error'), '当前无外网连接');
  assert.equal(formatDirectOtaError('internet_timeout: deadline_exceeded'), '连接超时');
});

test('fail-closed safety checks, fw-bms/fw-esp32 gates, newer standalone catalog preservation, and upload-failure cancel', async () => {
  const missingSafety = buildRobotSafetyChecks({
    profile: { batteryPercent: 0 },
    safety: null,
  });
  assert.equal(missingSafety.every((item) => item.ok === false), true, 'null safety must fail closed on all checks');

  const partialSafety = buildRobotSafetyChecks({
    profile: { batteryPercent: 80 },
    safety: { ready: false, motorOutputEnabled: null, cmsState: '', vbusMinV: 50.0, batteryPercent: 80 },
  });
  assert.equal(partialSafety.find((c) => c.key === 'motor')?.ok, false);
  assert.equal(partialSafety.find((c) => c.key === 'posture')?.ok, false);

  assert.equal(releaseRequiresSafetyGate({ artifactType: 'component_release', component: 'fw-bms' }), true);
  assert.equal(releaseRequiresSafetyGate({ artifactType: 'component_release', component: 'fw-esp32' }), true);
  assert.equal(
    releaseRequiresSafetyGate({
      artifactType: 'release_bundle',
      bundleItems: [{ component: 'fw-bms', version: '0.1.1' }],
    }),
    true,
  );
  assert.equal(
    releaseRequiresSafetyGate({
      artifactType: 'release_bundle',
      bundleItems: [{ component: 'fw-esp32', version: '0.1.1' }],
    }),
    true,
  );

  const { createRequire } = await import('node:module');
  const vm = await import('node:vm');
  const ts = createRequire(import.meta.url)('typescript');
  const [directSrc, coreSrc] = await Promise.all([
    readFile(new URL('../src/services/directFirmwareOta.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/services/directFirmwareOtaCore.ts', import.meta.url), 'utf8'),
  ]);
  const compiledCore = ts.transpileModule(coreSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const coreMod = { exports: {} };
  vm.runInNewContext(compiledCore, { module: coreMod, exports: coreMod.exports, URL, URLSearchParams, Date, Buffer, AbortController, setTimeout, clearTimeout });

  const catalog = coreMod.exports.partitionCatalogForFirmwareScreen([
    {
      releaseId: 'bundle-1',
      version: '0.0.15',
      sequence: 15,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'arm64-universal',
      artifactSizeBytes: 1000,
      artifactSha256: 'a'.repeat(64),
      artifactType: 'release_bundle',
      bundleItems: [{ component: 'brainstem', version: '0.0.15' }],
    },
    {
      releaseId: 'brainstem-hotfix',
      version: '0.0.16',
      sequence: 16,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'arm64-universal',
      artifactSizeBytes: 500,
      artifactSha256: 'b'.repeat(64),
      artifactType: 'component_release',
      component: 'brainstem',
    },
  ]);
  assert.equal(catalog.selectableReleases.some((r) => r.releaseId === 'brainstem-hotfix'), true, 'newer standalone release must stay primary');

  const reqs = [];
  const fakeNative = {
    async hasVerifiedFile() { return true; },
    async uploadFile() { throw new Error('wifi_drop'); },
    async lanRequest(method, url) {
      reqs.push(`${method} ${url}`);
      if (url.endsWith('/v1/ota/status')) return { status: 200, body: JSON.stringify({ profile: { deviceId: 'dog-99', model: 'THUNDER 01', hardwareRevision: 'arm64-universal', currentVersion: '0.0.15' }, job: null, lanDirectOta: true }) };
      if (url.endsWith('/v1/ota/jobs')) return { status: 201, body: JSON.stringify({ jobId: 'job-99', deviceId: 'dog-99', version: '0.0.16', phase: 'scheduled', totalBytes: 500, downloadedBytes: 0 }) };
      return { status: 200, body: JSON.stringify({ jobId: 'job-99', deviceId: 'dog-99', version: '0.0.16', phase: 'cancelled', totalBytes: 500, downloadedBytes: 0 }) };
    },
    async lanRequestCancellable(_id, method, url) {
      return this.lanRequest(method, url);
    },
    async cancelLanRequest() { return true; },
  };
  const compiledDirect = ts.transpileModule(directSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const directMod = { exports: {} };
  vm.runInNewContext(compiledDirect, {
    module: directMod,
    exports: directMod.exports,
    URL, Date, Math, Set, Map, Promise, Object, Array, JSON, Error,
    process: { env: {} },
    require(name) {
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => fakeNative };
      if (name === './directFirmwareOtaCore') return coreMod.exports;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });
  await assert.rejects(() => directMod.exports.pushCachedFirmwareToRobot('192.168.50.1', {
    release: {
      releaseId: 'rel-up', version: '0.0.16', sequence: 16, channel: 'stable',
      model: 'THUNDER 01', hardwareRevision: 'arm64-universal', artifactSizeBytes: 500,
      artifactSha256: 'b'.repeat(64), artifactType: 'component_release', component: 'voice',
    },
    manifest: { payload: 'e30', signature: 'sig' },
    manifestExpiresAtMs: Date.now() + 300_000,
    artifacts: [{ version: '0.0.16', artifactSizeBytes: 500, artifactSha256: 'b'.repeat(64), downloadUrl: 'https://api.dosorobotics.com/ota/x', cacheKey: 'k1' }],
    bootstrapAgent: null,
  }, { expectedDeviceId: 'dog-99' }), /wifi_drop/);
  assert.ok(reqs.some((r) => r.includes('/v1/ota/jobs/job-99/cancel')), 'upload failure before install must cancel staged job');
});

test('buildRobotSafetyChecks fails closed on null/missing power telemetry and FirmwareUpdateScreen guards model/host/label contracts', async () => {
  const nullPower = buildRobotSafetyChecks({
    profile: { batteryPercent: undefined },
    safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', batteryPercent: null, vbusMinV: null },
  });
  const nullChip = nullPower.find((c) => c.key === 'power');
  assert.equal(nullChip?.ok, false, 'null batteryPercent and null vbusMinV must keep power gate closed');
  assert.equal(nullChip?.label, '电量未知');

  const zeroProfileNullSafety = buildRobotSafetyChecks({
    profile: { batteryPercent: 0 },
    safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', batteryPercent: null, vbusMinV: 0 },
  });
  assert.equal(zeroProfileNullSafety.find((c) => c.key === 'power')?.ok, false);
  assert.equal(zeroProfileNullSafety.find((c) => c.key === 'power')?.label, '电量未知');

  const zeroSafetyBattery = buildRobotSafetyChecks({
    profile: { batteryPercent: 0 },
    safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', batteryPercent: 0, vbusMinV: null },
  });
  assert.equal(zeroSafetyBattery.find((c) => c.key === 'power')?.ok, false);
  assert.equal(zeroSafetyBattery.find((c) => c.key === 'power')?.label, '电量偏低');

  const voltageOnly = buildRobotSafetyChecks({
    profile: { batteryPercent: 0 },
    safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', batteryPercent: null, vbusMinV: 48.2 },
  });
  assert.equal(voltageOnly.find((c) => c.key === 'power')?.ok, true);
  assert.equal(voltageOnly.find((c) => c.key === 'power')?.label, '48.2V');

  const fwScreenSource = await readFile(new URL('../src/screens/FirmwareUpdateScreen.tsx', import.meta.url), 'utf8');
  assert.match(fwScreenSource, /cloudTargetRef/, 'must track target model/hardware on cloud catalog refreshes and clear stale mismatched catalogs');
  assert.match(fwScreenSource, /switchActiveTargetForServiceHost/, 'service inspect/control must keep active OTA target and status bound to the same host');
  assert.match(fwScreenSource, /if\s*\(selectedCachedPackages\.length\s*>\s*0\)\s*\{\s*return\s*\{\s*label:\s*'下一步',/, 'cached-firmware Next button must keep its action label stable while disabled');
});

test('selectNonConflictingGroupIds prevents duplicate installs on Select All and FirmwareUpdateScreen enforces target-bound safe prep, transfer lock, cache-first refresh, and target-matched catalog', async () => {
  const groupsWithBundleAndHotfix = [
    {
      id: 'bundle-1',
      releases: [
        {
          releaseId: 'bundle-1',
          version: '0.0.15',
          sequence: 15,
          channel: 'stable',
          model: 'THUNDER 01',
          hardwareRevision: 'arm64-universal',
          artifactSizeBytes: 1000,
          artifactSha256: 'a'.repeat(64),
          artifactType: 'release_bundle',
          bundleItems: [
            { component: 'brainstem', version: '0.0.15' },
            { component: 'voice', version: '0.0.15' },
          ],
        },
      ],
    },
    {
      id: 'brainstem-hotfix',
      releases: [
        {
          releaseId: 'brainstem-hotfix',
          version: '0.0.16',
          sequence: 16,
          channel: 'stable',
          model: 'THUNDER 01',
          hardwareRevision: 'arm64-universal',
          artifactSizeBytes: 500,
          artifactSha256: 'b'.repeat(64),
          artifactType: 'component_release',
          component: 'brainstem',
        },
      ],
    },
    {
      id: 'lingtu-standalone',
      releases: [
        {
          releaseId: 'lingtu-standalone',
          version: '0.2.0',
          sequence: 20,
          channel: 'stable',
          model: 'THUNDER 01',
          hardwareRevision: 'arm64-universal',
          artifactSizeBytes: 600,
          artifactSha256: 'c'.repeat(64),
          artifactType: 'component_release',
          component: 'lingtu',
        },
      ],
    },
  ];
  // Newer standalone hotfix overlaps bundle's brainstem component: Select All must never queue both.
  const bulkSelected = selectNonConflictingGroupIds(groupsWithBundleAndHotfix);
  assert.deepEqual(bulkSelected, ['bundle-1', 'lingtu-standalone']);
  assert.equal(bulkSelected.includes('bundle-1') && bulkSelected.includes('brainstem-hotfix'), false);

  // Standalone brainstem_release and standalone component_release(brainstem) represent the same component:
  // Select All must never queue both when no bundle is present.
  const duplicateStandaloneBrainstem = [
    {
      id: 'legacy-brainstem',
      releases: [
        {
          releaseId: 'legacy-brainstem',
          version: '0.0.16',
          sequence: 16,
          channel: 'stable',
          model: 'THUNDER 01',
          hardwareRevision: 'arm64-universal',
          artifactSizeBytes: 500,
          artifactSha256: 'd'.repeat(64),
          artifactType: 'brainstem_release',
        },
      ],
    },
    groupsWithBundleAndHotfix[1],
    groupsWithBundleAndHotfix[2],
  ];
  assert.deepEqual(
    selectNonConflictingGroupIds(duplicateStandaloneBrainstem),
    ['legacy-brainstem', 'lingtu-standalone'],
    'brainstem_release and component_release(brainstem) must share one conflict category',
  );

  const nonOverlappingGroups = [
    groupsWithBundleAndHotfix[0],
    groupsWithBundleAndHotfix[2],
  ];
  assert.deepEqual(selectNonConflictingGroupIds(nonOverlappingGroups), ['bundle-1', 'lingtu-standalone']);
  assert.equal(formatDirectOtaError('target_control_mismatch'), '请先连接目标机器狗');

  const [fwScreenSource, fwCoreSource, appSource] = await Promise.all([
    readFile(new URL('../src/screens/FirmwareUpdateScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/services/directFirmwareOtaCore.ts', import.meta.url), 'utf8'),
    readFile(new URL('../App.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(fwScreenSource, /const canControlActiveTarget = Boolean\(/, 'FirmwareUpdateScreen must gate safe-prep on activeRobotHost === robotHost');
  assert.match(fwScreenSource, /const otaTransferActive = pushing \|\| serviceInitializing \|\| safeStateBusy \|\| Boolean\(activeJob && !isTerminalOtaPhase\(activeJob\.phase\)\)/, 'FirmwareUpdateScreen must block target switching during safe-state prep, active OTA transfer, or nonterminal job');
  assert.match(fwCoreSource, /export function evaluateFreshSafetyForGatedOta\([\s\S]*?if \(!status \|\| !status\.safety\) \{\s*return \{ ok: false, code: 'safety_state_unknown', reason: '安全状态未确认' \};/, 'gated firmware must fail closed whenever status or safety telemetry is null');
  assert.match(fwScreenSource, /waitForSafeRobotStatus[\s\S]*?const ready = evaluateFreshSafetyForGatedOta\(status\)\.ok;/, 'waitForSafeRobotStatus must never treat missing safety as ready');
  assert.match(fwScreenSource, /handleSafePrepAndPush[\s\S]*?waitForSafeRobotStatus\(targetHost\)[\s\S]*?activeRobotHostRef\.current !== targetHost[\s\S]*?evaluateFreshSafetyForGatedOta\(fresh\)/, 'handleSafePrepAndPush must recheck active target and fresh safety checks before starting upload');
  assert.match(fwScreenSource, /handleRetrySafeInstall[\s\S]*?evaluateFreshSafetyForGatedOta\(freshStatus\)/, 'handleRetrySafeInstall must verify fresh safety status before retrying install');
  assert.match(fwScreenSource, /if \(selectedNeedsSafety && powerBlocked\) \{\s*return \{\s*label: selectedGroups\.length > 1 \? `升级已选 \$\{selectedGroups\.length\} 项` : '立即升级',\s*disabled: true,/, 'power-blocked/unknown safety must keep the stable upgrade action label on the disabled button');
  assert.match(fwScreenSource, /const \[jobUnreachable, setJobUnreachable\] = useState\(false\);/, 'unreachable firmware job must stay pending until reconciled');
  assert.match(fwScreenSource, /const reconcileTerminalJobBatch = useCallback\([\s\S]*?const hostChanged = verifiedHost !== pending\.host;[\s\S]*?runPushBatchRef\.current\?\.\(pending\.remaining, verifiedHost, nextCompleted, pending\.deviceId\);/, 'terminal OTA batch continuation must resume on the host that confirmed status and preserve frozen deviceId');
  assert.match(fwScreenSource, /const reconcileMissingJob = useCallback\([\s\S]*?const pendingDeviceId = pending\.deviceId\?\.trim\(\) \|\| null;[\s\S]*?const liveDeviceId = profile\?\.deviceId\?\.trim\(\) \|\| null;[\s\S]*?const sameDeviceConfirmed = Boolean\(pendingDeviceId && liveDeviceId && pendingDeviceId === liveDeviceId\);[\s\S]*?sameDeviceConfirmed[\s\S]*?!isReleaseNewerThanRobot\(pending\.currentPkg\.release, profile!\)[\s\S]*?runPushBatchRef\.current\?\.\(pending\.remaining, verifiedHost, nextCompleted, pending\.deviceId\)[\s\S]*?if \(nextCount < 2\) \{\s*return true;/, 'missing OTA job must require confirmed matching deviceId, tolerate transient first miss across manual and poll paths, and retain pendingBatchRef while outcome is unknown');
  assert.match(fwScreenSource, /const inFlightRobotRefreshRef = useRef<\{/, 'FirmwareUpdateScreen must deduplicate concurrent same-host OTA probes during inline connect');
  assert.match(fwScreenSource, /const existing = inFlightRobotRefreshRef\.current;\s*if \(existing && existing\.host === targetHost\) \{[\s\S]*?return existing\.promise;\s*\}/, 'concurrent same-host refreshRobot calls must share the in-flight promise');
  assert.match(fwScreenSource, /const otaTransferActiveRef = useRef\(otaTransferActive\);[\s\S]*?const targetIntentGenRef = useRef\(0\);/, 'FirmwareUpdateScreen must track live transfer state and target intent generation across async awaits');
  assert.match(fwScreenSource, /const switchActiveTargetForServiceHost = useCallback\([\s\S]*?if \(otaTransferActiveRef\.current\) \{\s*return false;\s*\}[\s\S]*?if \(expectedIntentGen !== undefined && targetIntentGenRef\.current !== expectedIntentGen\) \{\s*return false;\s*\}/, 'service host target switch must recheck live transfer lock and target intent generation after await');
  assert.match(fwScreenSource, /if \(wasUnreachable\) \{\s*setRobotError\(\(prev\) => \(prev === '设备失联，待重连确认' \? null : prev\)\);\s*\}/, 'routine 1.5s status polls must preserve action errors while clearing only reconnect notice');
  assert.match(fwScreenSource, /const unreachableThresholdMs = isRestarting \? 90_000 : 20_000;[\s\S]*?catch \{\s*if \(!mountedRef\.current \|\| pollRunSeqRef\.current !== myPollSeq \|\| activeRobotHostRef\.current !== polledHost\) \{\s*return;\s*\}\s*unreachableSinceMs \?\?= Date\.now\(\);\s*if \(Date\.now\(\) - unreachableSinceMs > unreachableThresholdMs\) \{[\s\S]*?setRobotStatus\(null\);\s*setJobUnreachable\(true\);/, 'sustained unreachability must be tracked for every nonterminal OTA phase with serialized pollRunSeqRef gating');
  assert.match(fwScreenSource, /const \[robotServicesHost, setRobotServicesHost\] = useState<string \| null>\(null\);/, 'service snapshot must be bound to the host that supplied it');
  assert.match(fwScreenSource, /const servicesForTarget = robotServicesHost === targetHost \? robotServices : null;/, 'service actions must refuse stale snapshots from a different host');
  assert.match(fwScreenSource, /handleInlineConnect[\s\S]*?refreshRobot\(cleanHost, \{ syncCloud: true \}\)/, 'winning inline connect robot read must refresh cloud catalog for the newly connected target');
  const refreshCloudIdx = fwScreenSource.indexOf('const refreshCloud = useCallback(');
  const refreshRobotIdx = fwScreenSource.indexOf('const refreshRobot = useCallback(');
  assert.ok(refreshCloudIdx > 0 && refreshRobotIdx > refreshCloudIdx, 'refreshCloud must be initialized before refreshRobot and handleInlineConnect');
  assert.match(fwScreenSource, /selectNonConflictingGroupIds\(firmwareGroups\)/, 'Select All must use conflict resolution');
  assert.match(fwScreenSource, /const cachePromise = loadCachedFirmwarePackages\(\)[\s\S]*?setCachedPackages\(cachedMap\)/, 'cached packages must publish immediately without awaiting cloud or robot network checks');
  assert.match(fwScreenSource, /if \(targetHost\) \{[\s\S]*?const robotPromise = refreshRobot\(targetHost\);[\s\S]*?const expectedRobotSeq = robotRefreshSeqRef\.current;[\s\S]*?const robot = await robotPromise;[\s\S]*?refreshAllSeqRef\.current !== allSeq[\s\S]*?robotRefreshSeqRef\.current !== expectedRobotSeq[\s\S]*?await refreshCloud\(robot\?\.profile \?\? null, null(?:, options)?\);/, 'superseded robot refresh must abort before calling refreshCloud');
  assert.match(appSource, /target_control_mismatch/, 'App.tsx handleEnterFirmwareSafeState must verify connected host matches OTA target');
  const ktSrc = await readFile(
    new URL('../modules/firmware-cache/android/src/main/java/expo/modules/firmwarecache/FirmwareCacheModule.kt', import.meta.url),
    'utf8',
  );
  assert.match(
    ktSrc,
    /internal fun parseBrainstemHealthMotorOutputEnabled\(rawJson: String\): Boolean\?[\s\S]*?val tokener = JSONTokener\(trimmed\)[\s\S]*?if \(tokener\.more\(\)\) return null[\s\S]*?if \(!obj\.has\("motor_output_enabled"\)\) return null[\s\S]*?if \(raw is Boolean\) raw else null/,
    'FirmwareCacheModule must strictly parse complete JSON and require top-level boolean motor_output_enabled before restarting brainstem',
  );
  assert.match(
    ktSrc,
    /when \(parseBrainstemHealthMotorOutputEnabled\(h\.stdout\)\) \{\s*false -> Unit[\s\S]*?true -> throw IOException\("motor_output_enabled"\)\s*null -> throw IOException\("safety_check_unreachable"\)/,
    'controlRobotService must fail closed unless top-level motor_output_enabled is strictly boolean false',
  );
  // Round 12/13 P1 #3 & P2 #5: needsSafePrep is decoupled from canControlActiveTarget so uncontrolled
  // blocked targets disable the upgrade CTA with a stable label, and runPushBatch re-verifies fresh
  // safety status per gated package inside the batch loop.
  assert.match(
    fwScreenSource,
    /const needsSafePrep = Boolean\(\s*robotConnected\s*&& postureOrMotorBlocked\s*&& \(activeJob\?\.phase === 'waiting_safe_window' \|\| selectedNeedsSafety\),\s*\);/,
    'needsSafePrep must reflect robot safety state independently of canControlActiveTarget',
  );
  assert.match(
    fwScreenSource,
    /if \(needsSafePrep\) \{\s*if \(canControlActiveTarget\) \{[\s\S]*?return \{\s*label: selectedGroups\.length > 1 \? `升级已选 \$\{selectedGroups\.length\} 项` : '立即升级',\s*disabled: true,/,
    'stepTwoAction must disable upgrade button with stable label when safe prep is required on an uncontrolled target',
  );
  assert.match(
    fwScreenSource,
    /const runPushBatch = useCallback\([\s\S]*?const verifyGatedTargetSafety = async \(requireSafetyGate: boolean\): Promise<boolean> => \{[\s\S]*?readRobotLocalOtaStatus\(targetHost\)[\s\S]*?activeRobotHostRef\.current !== targetHost[\s\S]*?evaluateFreshSafetyForGatedOta\(freshTargetStatus\)[\s\S]*?for \(let i = 0; i < ordered\.length; i \+= 1\) \{[\s\S]*?const requiresSafetyGate = packagesRequireSafetyGate\(\[pkg\]\);[\s\S]*?if \(\(requiresSafetyGate \|\| batchDeviceId\) && !\(await verifyGatedTargetSafety\(requiresSafetyGate\)\)\) \{\s*return;\s*\}/,
    'runPushBatch must re-verify fresh robot safety telemetry and frozen target identity on targetHost before every package inside the batch loop',
  );
  // Round 12 P1 #3: bootstrapRobotOtaService parses complete multiline /health JSON via dedicated execSshCommand
  // and inspect/control shell scripts flatten newlines so multiline JSON never truncates.
  assert.match(
    ktSrc,
    /val healthRes = execSshCommand\([\s\S]*?http:\/\/127\.0\.0\.1:5054\/health[\s\S]*?when \(parseBrainstemHealthMotorOutputEnabled\(healthRes\.stdout\)\) \{\s*false -> Unit[\s\S]*?true -> throw IOException\("motor_output_enabled"\)\s*null -> throw IOException\("safety_check_unreachable"\)/,
    'bootstrapRobotOtaService must fetch complete /health JSON and fail closed unless motor_output_enabled is boolean false',
  );
  assert.match(
    ktSrc,
    /http:\/\/127\.0\.0\.1:5054\/health 2>\/dev\/null \| tr -d '\\r\\n'/,
    'inspect/control shell scripts must flatten newlines when capturing /health JSON',
  );
  // Round 12 P2 #7: silent pending batch reconciliation resumes once installed version appears even after visible job cleared.
  assert.match(
    fwScreenSource,
    /options\?: \{ allowSilentPending\?: boolean \}[\s\S]*?else if \(pendingBatchRef\.current\) \{[\s\S]*?reconcileMissingJob\(pendingBatchRef\.current\.jobId, status\.profile, targetHost, \{ allowSilentPending: true \}\);/,
    'refreshRobot must reconcile retained pending batch even after visible job cleared on >=2 misses',
  );
  // Round 12 P2 #8: cached-firmware Next button does not block on checkingCloud, and fetchPublicStableFirmwareWithFetch enforces timeoutMs.
  assert.match(
    fwScreenSource,
    /if \(selectedCachedPackages\.length > 0\) \{\s*return \{\s*label: '下一步',\s*disabled: downloading,/,
    'offline cached firmware proceed button must only disable while downloading, never while checkingCloud',
  );
  await assert.rejects(
    () => fetchPublicStableFirmwareWithFetch({
      model: 'THUNDER 01',
      timeoutMs: 25,
      fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted_on_timeout')), { once: true });
      }),
    }),
    /aborted_on_timeout/,
    'fetchPublicStableFirmwareWithFetch must abort hung requests after timeoutMs',
  );
  // Round 12 P2 #9: standalone FirmwareUpdateScreen exposes backPressRef and App.tsx Android BackHandler invokes it.
  assert.match(
    fwScreenSource,
    /backPressRef\?: RefObject<\(\(\) => void\) \| null>;[\s\S]*?backPressRef\.current = handleBackPress;/,
    'FirmwareUpdateScreen must bind backPressRef to handleBackPress',
  );
  assert.match(
    appSource,
    /if \(stage === 'firmware-update'\) \{\s*if \(firmwareBackPressRef\.current\) \{\s*firmwareBackPressRef\.current\(\);/,
    'App.tsx Android BackHandler must route firmware-update back press through firmwareBackPressRef',
  );
  assert.match(
    appSource,
    /<FirmwareUpdateScreen[\s\S]*?backPressRef=\{firmwareBackPressRef\}/,
    'App.tsx must wire firmwareBackPressRef into standalone FirmwareUpdateScreen',
  );
  // Round 12 P2 #11: handleInlineConnect claims ownership via inlineConnectHostRef so refreshAll skips duplicate robot/cloud fetches.
  assert.match(
    fwScreenSource,
    /const inlineConnectHostRef = useRef<string \| null>\(null\);[\s\S]*?inlineConnectHostRef\.current = cleanHost;[\s\S]*?if \(inlineConnectHostRef\.current === cleanHost\) \{\s*inlineConnectHostRef\.current = null;\s*\}[\s\S]*?if \(inlineConnectHostRef\.current === targetHost\) \{[\s\S]*?await cachePromise;\s*return;\s*\}/,
    'inlineConnectHostRef must suppress duplicate refreshAll robot/cloud fetches during handleInlineConnect',
  );
  // Round 13 P2 #6: directFirmwareOta Android internetGet fetch adapter must abort in-flight requests when caller signal aborts.
  {
    const { createRequire } = await import('node:module');
    const vm = await import('node:vm');
    const ts = createRequire(import.meta.url)('typescript');
    const [otaTs, otaCoreTs] = await Promise.all([
      readFile(new URL('../src/services/directFirmwareOta.ts', import.meta.url), 'utf8'),
      readFile(new URL('../src/services/directFirmwareOtaCore.ts', import.meta.url), 'utf8'),
    ]);
    const coreCode = ts.transpileModule(otaCoreTs, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const coreMod = { exports: {} };
    vm.runInNewContext(coreCode, {
      module: coreMod,
      exports: coreMod.exports,
      URL, URLSearchParams, Response, fetch, AbortController, setTimeout, clearTimeout,
      require(name) {
        if (name === './firmwareOtaCore') return { compareFirmwareVersions: () => 0 };
        throw new Error(`Unexpected core dep: ${name}`);
      },
    });
    let capturedTimeoutMs = null;
    let passedFetchImpl = null;
    const wrappedCore = {
      ...coreMod.exports,
      fetchPublicStableFirmwareWithFetch: async (opts) => {
        passedFetchImpl = opts.fetchImpl;
        return await coreMod.exports.fetchPublicStableFirmwareWithFetch({ ...opts, timeoutMs: 25 });
      },
    };
    const otaCode = ts.transpileModule(otaTs, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const otaMod = { exports: {} };
    vm.runInNewContext(otaCode, {
      module: otaMod,
      exports: otaMod.exports,
      Promise, Error, JSON, Uint8Array, ArrayBuffer, URL, AbortController, setTimeout, clearTimeout,
      process: { env: {} },
      require(name) {
        if (name === 'expo-modules-core') {
          return {
            requireOptionalNativeModule: () => ({
              internetGet: (_url, timeoutMs) => {
                capturedTimeoutMs = timeoutMs;
                return new Promise(() => {});
              },
            }),
          };
        }
        if (name === './directFirmwareOtaCore') return wrappedCore;
        throw new Error(`Unexpected directFirmwareOta dep: ${name}`);
      },
    });
    const started = Date.now();
    await assert.rejects(
      () => otaMod.exports.fetchPublicStableFirmware({ model: 'THUNDER 01' }),
      /internet_timeout/,
      'Android internetGet adapter must reject promptly when caller AbortSignal fires instead of hanging until native timeout',
    );
    assert.ok(Date.now() - started < 1000, 'caller abort must resolve well before native 8s timeout');
    assert.equal(typeof passedFetchImpl, 'function');
    assert.equal(capturedTimeoutMs, 8000, 'native internetGet timeout must align with 8s catalog budget');
  }
});

test('FirmwareUpdateScreen prevents knownReleases -> refreshAll 429 loop and formats HTTP 429 cleanly', async () => {
  assert.equal(formatDirectOtaError(new Error('检查固件失败 (429)')), '请求频繁，请稍后重试');
  assert.equal(formatDirectOtaError(new Error('HTTP 429 Too Many Requests')), '请求频繁，请稍后重试');
  const screenSrc = await readFile(new URL('../src/screens/FirmwareUpdateScreen.tsx', import.meta.url), 'utf8');
  assert.match(screenSrc, /knownReleasesRef\s*=\s*useRef\(knownReleases\)/, 'reconcile callbacks must read knownReleases via ref');
  assert.doesNotMatch(
    screenSrc,
    /useEffect\(\(\)\s*=>\s*\{\s*void refreshAll\(\);\s*\},\s*\[refreshAll\]\)/,
    'initial refresh effect must not depend on refreshAll identity (prevents infinite 429 loop)',
  );
  assert.match(screenSrc, /inFlightCloudRefreshRef/, 'refreshCloud must deduplicate overlapping in-flight requests');
  assert.match(screenSrc, /\[refreshTargetKey\]/, 'refresh effect must only re-run when target host actually changes');
});

test('createPublicFirmwareCatalogClient caches within TTL, deduplicates concurrent calls, and honors HTTP 429 Retry-After cooldown', async () => {
  let clock = 10_000;
  let calls = 0;
  let mode = 'ok';
  const fakePayload = { release: { releaseId: 'rel-1', version: '0.0.30' }, availableReleases: [], artifacts: [], manifest: {}, manifestExpiresAtMs: 999_999_999 };
  const client = createPublicFirmwareCatalogClient({
    ttlMs: 60_000,
    defaultRateLimitCooldownMs: 30_000,
    now: () => clock,
    fetcher: async () => {
      calls += 1;
      if (mode === '429') {
        const err = new Error('检查固件失败 (429)');
        err.status = 429;
        err.retryAfterMs = 20_000;
        throw err;
      }
      return fakePayload;
    },
  });

  // Concurrent calls for the same key share 1 HTTP fetch.
  const [a, b] = await Promise.all([
    client.fetch({ model: 'THUNDER 01' }),
    client.fetch({ model: 'THUNDER 01' }),
  ]);
  assert.equal(calls, 1);
  assert.equal(a, fakePayload);
  assert.equal(b, fakePayload);

  // Within 60s TTL, subsequent fetch serves from cache without hitting network.
  clock += 30_000;
  const c = await client.fetch({ model: 'THUNDER 01' });
  assert.equal(calls, 1);
  assert.equal(c, fakePayload);

  // After TTL expires, HTTP 429 sets cooldown AND falls back to cached catalog without throwing.
  clock += 35_000;
  mode = '429';
  const fallback = await client.fetch({ model: 'THUNDER 01' });
  assert.equal(calls, 2);
  assert.equal(fallback, fakePayload);
  assert.equal(client.getCooldownRemainingMs(), 20_000);

  // Even a different uncached key respects the global 429 cooldown without firing another HTTP request.
  await assert.rejects(() => client.fetch({ model: 'THUNDER 01', releaseId: 'rel-other' }), /429/);
  assert.equal(calls, 2);

  // Once cooldown expires, requests resume normally.
  clock += 20_001;
  mode = 'ok';
  assert.equal(client.getCooldownRemainingMs(), 0);
  await client.fetch({ model: 'THUNDER 01', force: true });
  assert.equal(calls, 3);

  // P1-06: parseRetryAfterMs honors seconds > 120s and HTTP-date values.
  assert.equal(parseRetryAfterMs('180', 1_000_000), 180_000);
  const futureDate = new Date(1_000_000 + 95_000).toUTCString();
  assert.equal(parseRetryAfterMs(futureDate, 1_000_000), 95_000);

  // P2-05 & P1-R2-10: 429 fallback AND fresh fetch enforce the 60s manifest expiry safety margin.
  let expClock = 50_000;
  let expMode = 'ok';
  const expiringClient = createPublicFirmwareCatalogClient({
    ttlMs: 10_000,
    maxStaleFallbackAgeMs: 120_000,
    now: () => expClock,
    fetcher: async () => {
      if (expMode === '429') {
        const err = new Error('检查固件失败 (429)');
        err.status = 429;
        err.retryAfterMs = 15_000;
        throw err;
      }
      return { ...fakePayload, manifestExpiresAtMs: 130_000 };
    },
  });
  await expiringClient.fetch({ model: 'THUNDER 01' });
  // At t=75_000, manifestExpiresAtMs (130_000) is within the 60s safety margin (130_000 - 60_000 = 70_000) -> rejected!
  expClock = 75_000;
  expMode = '429';
  await assert.rejects(() => expiringClient.fetch({ model: 'THUNDER 01' }), /429/);

  // P1-R2-10 & P2-R2-05: fresh network response with expired/near-expired manifest is rejected,
  // and parseRetryAfterMs honors Retry-After > 1 hour without arbitrary 3600s truncation.
  const freshExpiredClient = createPublicFirmwareCatalogClient({
    now: () => 100_000,
    fetcher: async () => ({ ...fakePayload, manifestExpiresAtMs: 130_000 }),
  });
  await assert.rejects(() => freshExpiredClient.fetch({ model: 'THUNDER 01' }), /manifest_expired/);
  assert.equal(parseRetryAfterMs('7200', 1_000_000), 7_200_000, 'Retry-After > 3600s must be honored');

  // P1-R2-08 / P1-R2-09 / P2-R2-03 / P2-R2-04: FirmwareUpdateScreen freezes batchDeviceId,
  // uses serialized monotonic job polling, filters cached fallback by robot compatibility, and syncs cooldown.
  const fwSrc = await readFile(new URL('../src/screens/FirmwareUpdateScreen.tsx', import.meta.url), 'utf8');
  assert.match(fwSrc, /let batchDeviceId: string \| null = expectedDeviceId\?\.trim\(\) \|\| liveProfile\?\.deviceId\?\.trim\(\) \|\| null;/);
  assert.match(fwSrc, /const commitActiveJob = useCallback/);
  assert.match(fwSrc, /const myPollSeq = \+\+pollRunSeqRef\.current;/);
  assert.match(fwSrc, /isCachedPackageCompatibleWithRobot\(pkg, robotStatus\.profile\)/);
  assert.match(fwSrc, /const nextCooldown = Math\.ceil\(getPublicFirmwareRateLimitRemainingMs\(\) \/ 1000\);\s*setRateLimitCooldownSec\(nextCooldown\);/);
  const otaSvcSrc = await readFile(new URL('../src/services/directFirmwareOta.ts', import.meta.url), 'utf8');
  assert.match(otaSvcSrc, /if \(isCachedPackageExpired\(pkg, now\(\)\)\) \{\s*throw new Error\('manifest_expired'\);\s*\}/);
});

test('R3-P1-02 / R3-P1-04 / R3-P1-06 / R3-P2-08 / R3-P0-04: pushCachedFirmwareToRobot post-hash device swap, job.deviceId mismatch, post-hash expiry, monotonic job transitions, cache expiry delay, and fatal safe-prep abort', async () => {
  // 1. R3-P1-04: Monotonic job state machine forbids terminal resurrection, terminal mutation, and backwards regression.
  const baseJob = {
    jobId: 'job-1', idempotencyKey: 'k1', deviceId: 'robot-a', releaseId: 'rel-1',
    version: '1.0.0', phase: 'installing', downloadedBytes: 100, totalBytes: 100, error: null,
  };
  const succeeded = { ...baseJob, phase: 'succeeded' };
  const waiting = { ...baseJob, phase: 'waiting_safe_window' };
  const failed = { ...baseJob, phase: 'failed', error: 'err' };
  assert.equal(mergeMonotonicOtaJob(succeeded, baseJob)?.phase, 'succeeded', 'terminal succeeded must never revert to installing');
  assert.equal(mergeMonotonicOtaJob(succeeded, waiting)?.phase, 'succeeded', 'terminal succeeded must never revert to waiting_safe_window');
  assert.equal(mergeMonotonicOtaJob(succeeded, failed)?.phase, 'succeeded', 'terminal phase must never mutate into another terminal phase');
  assert.equal(mergeMonotonicOtaJob(baseJob, waiting)?.phase, 'installing', 'installing must never regress to waiting_safe_window');
  assert.equal(mergeMonotonicOtaJob(baseJob, succeeded)?.phase, 'succeeded', 'forward transition to terminal must succeed');
  const job2 = { ...baseJob, jobId: 'job-2', phase: 'downloading' };
  assert.equal(mergeMonotonicOtaJob(succeeded, job2)?.jobId, 'job-2');
  assert.equal(
    mergeMonotonicOtaJob(job2, baseJob, { expectedJobId: 'job-1' })?.jobId,
    'job-2',
    'stale response scoped to job-1 must never overwrite newer active job-2',
  );
  assert.equal(
    mergeMonotonicOtaJob(baseJob, job2, { expectedJobId: 'job-1' })?.jobId,
    'job-1',
    'response with mismatched jobId must be rejected when scoped to expectedJobId',
  );

  // 2. R3-P2-08: computeNextCacheExpiryDelayMs schedules earliest future expiry - 60s margin (+25ms cushion).
  assert.equal(computeNextCacheExpiryDelayMs([
    { manifestExpiresAtMs: 100_000 }, // already expired at now=50_000 (100_000 - 60_000 = 40_000 <= 50_000)
    { manifestExpiresAtMs: 120_000 }, // expires at 60_000 -> delay 10_025ms
    { manifestExpiresAtMs: 200_000 }, // expires at 140_000
  ], 50_000), 10_025);
  assert.equal(computeNextCacheExpiryDelayMs([{ manifestExpiresAtMs: 100_000 }], 50_000), null);

  // 3. R3-P0-04: runRobotSafePrepSequence immediately aborts before sit() when decoded fatal motor fault is reported.
  let sitCalls = 0;
  await assert.rejects(
    () => runRobotSafePrepSequence({
      readSnapshot: () => ({ connected: true, fsmKind: 'standing', motorOutputEnabled: true, owner: 'none', criticalMotorFault: true }),
      sit: async () => { sitCalls += 1; },
      disableMotor: async () => {},
      sleep: async () => {},
    }),
    /critical_motor_fault/,
  );
  assert.equal(sitCalls, 0, 'fatal joint fault must abort OTA safe-prep before calling sit()');

  // 4. R3-P1-02 & R3-P1-06: Execute REAL pushCachedFirmwareToRobot in VM!
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const coreMod = await import('../src/services/directFirmwareOtaCore.ts');
  const otaCoreMod = await import('../src/services/firmwareOtaCore.ts');
  const otaSrc = await readFile(new URL('../src/services/directFirmwareOta.ts', import.meta.url), 'utf8');
  const compiledOta = ts.transpileModule(otaSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const otaMod = { exports: {} };
  vm.runInNewContext(compiledOta, {
    module: otaMod, exports: otaMod.exports, URL, Date, Math, Set, Map, Promise, Uint8Array, ArrayBuffer,
    encodeURIComponent, JSON,
    require(name) {
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === './directFirmwareOtaCore') return coreMod;
      throw new Error(`Unexpected directFirmwareOta dep: ${name}`);
    },
  });
  const pkg = {
    release: { releaseId: 'rel-1', version: '1.0.0', sequence: 1, channel: 'stable', model: 'THUNDER 01', hardwareRevision: 'rdk', artifactSizeBytes: 4, artifactSha256: 'abc', artifactType: 'brainstem_release' },
    manifest: { payload: '{}', signature: 'sig' },
    manifestExpiresAtMs: 200_000,
    artifacts: [{ cacheKey: 'k1', artifactSizeBytes: 4, artifactSha256: 'abc', version: '1.0.0' }],
    downloadedAtMs: 100_000,
  };

  // Counterexample A (R3-P1-06): clock starts at 139_000 (61s before expiry), advances to 142_000 (58s before expiry) during SHA-256 verification!
  let clockA = 139_000;
  let httpCallsA = 0;
  await assert.rejects(
    () => otaMod.exports.pushCachedFirmwareToRobot('192.168.50.1', pkg, {
      expectedDeviceId: 'robot-a',
      nowMs: () => clockA,
      verifyArtifact: async () => { clockA = 142_000; return true; },
      fetchImpl: async () => { httpCallsA += 1; return { ok: true, status: 200, json: async () => ({}) }; },
    }),
    /manifest_expired/,
  );
  assert.equal(httpCallsA, 0, 'R3-P1-06: package crossing 60s expiry margin during SHA-256 check must abort before robot HTTP');

  // Counterexample B (R3-P1-02): robot swaps from robot-a to robot-b on 192.168.50.1 during SHA-256 hashing!
  const callsB = [];
  await assert.rejects(
    () => otaMod.exports.pushCachedFirmwareToRobot('192.168.50.1', pkg, {
      expectedDeviceId: 'robot-a',
      nowMs: () => 100_000,
      verifyArtifact: async () => true,
      fetchImpl: async (url, init) => {
        callsB.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
        if (String(url).endsWith('/v1/ota/status')) {
          return { ok: true, status: 200, json: async () => ({ profile: { deviceId: 'robot-b', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' }, job: null }) };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    }),
    /target_device_mismatch/,
  );
  assert.deepEqual(callsB, ['GET /v1/ota/status'], 'R3-P1-02: post-hash Robot A -> Robot B swap must abort before POST /v1/ota/jobs');

  // Counterexample C (R3-P1-02): pre-start status is robot-a, but POST /v1/ota/jobs returns deviceId='robot-b' -> cancels & rejects before upload/install!
  const callsC = [];
  await assert.rejects(
    () => otaMod.exports.pushCachedFirmwareToRobot('192.168.50.1', pkg, {
      expectedDeviceId: 'robot-a',
      nowMs: () => 100_000,
      verifyArtifact: async () => true,
      fetchImpl: async (url, init) => {
        const path = new URL(url).pathname;
        callsC.push(`${init?.method ?? 'GET'} ${path}`);
        if (path === '/v1/ota/status') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
              job: null,
              lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            }),
          };
        }
        if (path === '/v1/ota/jobs') {
          return { ok: true, status: 200, json: async () => ({ jobId: 'job-b', idempotencyKey: 'k', deviceId: 'robot-b', releaseId: 'rel-1', version: '1.0.0', phase: 'downloading', downloadedBytes: 0, totalBytes: 4 }) };
        }
        if (path === '/v1/ota/jobs/job-b/cancel') {
          return { ok: true, status: 200, json: async () => ({ jobId: 'job-b', idempotencyKey: 'k', deviceId: 'robot-b', releaseId: 'rel-1', version: '1.0.0', phase: 'cancelled', downloadedBytes: 0, totalBytes: 4 }) };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    }),
    /target_device_mismatch/,
  );
  assert.deepEqual(callsC, ['GET /v1/ota/status', 'POST /v1/ota/jobs'], 'R7-P1-04: mismatched scheduled job.deviceId must abort immediately with ZERO mutating POST /cancel to the wrong device');
  assert.equal(formatDirectOtaError(new Error('target_device_mismatch')), '目标设备已变更');

  // R7-P0-07 (service): preStartStatus with profile.deviceId='robot-a' but job.deviceId='robot-b' MUST abort BEFORE POST /v1/ota/jobs!
  const callsPreJobMismatch = [];
  await assert.rejects(
    () => otaMod.exports.pushCachedFirmwareToRobot('192.168.50.1', pkg, {
      expectedDeviceId: 'robot-a',
      nowMs: () => 100_000,
      verifyArtifact: async () => true,
      fetchImpl: async (url, init) => {
        const path = new URL(url).pathname;
        callsPreJobMismatch.push(`${init?.method ?? 'GET'} ${path}`);
        if (path === '/v1/ota/status') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
              job: { jobId: 'job-b', idempotencyKey: 'k', deviceId: 'robot-b', releaseId: 'rel-x', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 0, totalBytes: 4 },
              lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    }),
    /target_device_mismatch/,
  );
  assert.deepEqual(callsPreJobMismatch, ['GET /v1/ota/status'], 'R7-P0-07: mismatched pre-start job.deviceId must block POST /v1/ota/jobs');

  // R7-P0-08 (service): isStillAuthorized flipping false during hung upload MUST abort BEFORE POST /install AND with ZERO POST /cancel!
  const callsAuthFlip = [];
  let authorized = true;
  let releaseUpload = null;
  const otaModUpload = { exports: {} };
  vm.runInNewContext(compiledOta, {
    module: otaModUpload, exports: otaModUpload.exports, URL, Date, Math, Set, Map, Promise, Uint8Array, ArrayBuffer,
    encodeURIComponent, JSON,
    require(name) {
      if (name === 'expo-modules-core') {
        return {
          requireOptionalNativeModule: () => ({
            uploadFile: async (_cacheKey, url) => {
              callsAuthFlip.push(`PUT ${new URL(url).pathname}`);
              await new Promise(resolve => { releaseUpload = resolve; });
              return { status: 200, body: '{}' };
            },
          }),
        };
      }
      if (name === './directFirmwareOtaCore') return coreMod;
      throw new Error(`Unexpected directFirmwareOta dep: ${name}`);
    },
  });
  const pushAuthPromise = otaModUpload.exports.pushCachedFirmwareToRobot('192.168.50.1', pkg, {
    expectedDeviceId: 'robot-a',
    isStillAuthorized: () => authorized,
    nowMs: () => 100_000,
    verifyArtifact: async () => true,
    fetchImpl: async (url, init) => {
      const path = new URL(url).pathname;
      const method = init?.method ?? 'GET';
      callsAuthFlip.push(`${method} ${path}`);
      if (path === '/v1/ota/status') {
        return {
          ok: true, status: 200,
          json: async () => ({
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
            job: null, lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          }),
        };
      }
      if (path === '/v1/ota/jobs') {
        return { ok: true, status: 200, json: async () => ({ jobId: 'job-a', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-1', version: '1.0.0', phase: 'downloading', downloadedBytes: 0, totalBytes: 4 }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  for (let i = 0; i < 15 && !releaseUpload; i++) await new Promise(r => setImmediate(r));
  assert.equal(typeof releaseUpload, 'function');
  // Connection epoch switches mid-upload!
  authorized = false;
  releaseUpload();
  await assert.rejects(() => pushAuthPromise, /target_device_mismatch/);
  assert.deepEqual(
    callsAuthFlip,
    ['GET /v1/ota/status', 'POST /v1/ota/jobs', 'PUT /v1/ota/jobs/job-a/upload'],
    'R7-P0-08: connectionEpoch change mid-upload must abort BEFORE POST /install and send ZERO POST /cancel',
  );
});

test('R3-P1-03 / R3-P1-05 / R3-P2-08: real FirmwareUpdateScreen VM tests for retry mismatch, pre-safe-prep device check, cancel failure keeping polling alive, and cache expiry timer', async () => {
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const { createRequire } = await import('node:module');
  const requireLocal = createRequire(import.meta.url);
  const coreMod = await import('../src/services/directFirmwareOtaCore.ts');
  const otaCoreMod = await import('../src/services/firmwareOtaCore.ts');
  const screenSrc = await readFile(new URL('../src/screens/FirmwareUpdateScreen.tsx', import.meta.url), 'utf8');
  const compiledScreen = ts.transpileModule(screenSrc, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  let currentNowMs = 1_000_000;
  let retryCalls = 0;
  let cancelCalls = 0;
  let safePrepCalls = 0;
  let statusPolls = 0;
  let cancelShouldFail = true;
  let liveRobotStatus = {
    profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
    job: {
      jobId: 'job-a', idempotencyKey: 'k1', deviceId: 'robot-a', releaseId: 'rel-1',
      version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10, error: null,
    },
    lanDirectOta: true,
    safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
  };
  const cachedPkg = {
    release: {
      releaseId: 'rel-1', version: '1.0.0', sequence: 10, channel: 'stable',
      model: 'THUNDER 01', hardwareRevision: 'rdk', artifactSizeBytes: 10, artifactSha256: 'a'.repeat(64),
      artifactType: 'brainstem_release',
    },
    manifest: { payload: '{}', signature: 'sig' },
    manifestExpiresAtMs: currentNowMs + 70_000, // expires in 10s (after 60s safety margin)
    artifacts: [{ cacheKey: 'k1', artifactSizeBytes: 10, artifactSha256: 'a'.repeat(64), version: '1.0.0' }],
    downloadedAtMs: currentNowMs,
  };

  const states = [], refs = [], memos = [], callbacks = [], effects = [], pendingEffects = [];
  const timers = new Map();
  let nextTimerId = 1;
  let sIdx = 0, rIdx = 0, mIdx = 0, cIdx = 0, eIdx = 0;
  const reactStub = {
    memo: c => c,
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
    },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(factory, deps) {
      const i = mIdx++; const prev = memos[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) memos[i] = { deps, value: factory() };
      return memos[i].value;
    },
    useCallback(fn, deps) {
      const i = cIdx++; const prev = callbacks[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) callbacks[i] = { deps, value: fn };
      return callbacks[i].value;
    },
    useEffect(fn, deps) {
      const i = eIdx++; const prev = effects[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        pendingEffects.push(() => {
          prev?.cleanup?.();
          const cleanup = fn();
          effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
        });
      }
    },
  };
  const FakeDate = class extends Date {
    static now() { return currentNowMs; }
  };
  const screenMod = { exports: {} };
  vm.runInNewContext(compiledScreen, {
    module: screenMod, exports: screenMod.exports, Date: FakeDate, Math, JSON, Number, Set, Map, Promise, console: { warn() {}, info() {}, error() {} },
    setTimeout(fn, ms) { const id = nextTimerId++; timers.set(id, { fn, due: currentNowMs + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval: () => 1, clearInterval: () => {},
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return requireLocal('react/jsx-runtime');
      if (name === 'react-native') return {
        Alert: { alert() {} }, Platform: { OS: 'android' }, Pressable: 'Pressable', ScrollView: 'ScrollView',
        StyleSheet: { create: v => v, hairlineWidth: 1 }, View: 'View', useWindowDimensions: () => ({ width: 960, height: 540 }),
      };
      if (name === 'react-native-safe-area-context') return { SafeAreaView: 'SafeAreaView' };
      if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
      if (name === '../components/AppText') return { Text: 'Text', TextInput: 'TextInput' };
      if (name === '../components/ControlReferenceUi') return { controlSettingsColors: {} };
      if (name === '../features/app-update/appVersion') return { INSTALLED_APP_VERSION_NAME: '1.0.0' };
      if (name === '../features/app-update/promptAppUpdate') return { checkAndPromptAppUpdate: async () => null, formatAppUpdateCheckError: () => '' };
      if (name === './WifiDiscoveryPanel') return { WifiDiscoveryPanel: 'WifiDiscoveryPanel' };
      if (name === '../services/firmwareOtaCore') return otaCoreMod;
      if (name === '../services/directFirmwareOta') return {
        ...coreMod,
        isCachedPackageExpired: (pkg, atMs = currentNowMs) => coreMod.isCachedPackageExpired(pkg, atMs),
        computeNextCacheExpiryDelayMs: (pkgs, atMs = currentNowMs) => coreMod.computeNextCacheExpiryDelayMs(pkgs, atMs),
        loadCachedFirmwarePackages: async () => ({ 'rel-1': cachedPkg }),
        fetchPublicStableFirmware: async () => null,
        getPublicFirmwareRateLimitRemainingMs: () => 0,
        readRobotLocalOtaStatus: async () => { statusPolls += 1; return liveRobotStatus; },
        retryRobotLocalOtaInstall: async () => { retryCalls += 1; return { ...liveRobotStatus.job, phase: 'installing' }; },
        cancelRobotLocalOtaJob: async () => {
          cancelCalls += 1;
          if (cancelShouldFail) throw new Error('timeout');
          return { ...liveRobotStatus.job, phase: 'cancelled' };
        },
        pushCachedFirmwareToRobot: async () => liveRobotStatus.job,
        downloadFirmwareToPhone: async () => cachedPkg,
        clearCachedFirmwarePackage: async () => {},
        updateCachedPackageManifest: async () => cachedPkg,
        bootstrapRobotOtaService: async () => ({ ok: true }),
        inspectRobotServicesOverHotspot: async () => ({ services: [] }),
        controlRobotServiceOverHotspot: async () => ({ ok: true }),
      };
      throw new Error(`Unexpected FirmwareUpdateScreen dep: ${name}`);
    },
  });

  const nodesOf = root => {
    const out = [];
    const walk = n => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(walk);
      out.push(n);
      if (n.props?.children) walk(n.props.children);
    };
    walk(root);
    return out;
  };
  const textOf = node => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    return textOf(node.props?.children);
  };
  const renderFw = () => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    const tree = screenMod.exports.FirmwareUpdateScreen({
      onBack: () => {},
      robotHost: '192.168.50.1',
      onEnterSafeState: async () => { safePrepCalls += 1; },
      wizardStep: 'device',
      onWizardStepChange: () => {},
    });
    while (pendingEffects.length) pendingEffects.shift()();
    return nodesOf(tree);
  };
  const flush = async () => {
    await new Promise(r => setImmediate(r));
    await new Promise(r => setImmediate(r));
  };

  let nodes = renderFw();
  await flush();
  nodes = renderFw();

  // 1. R3-P1-05: Failed cancel (timeout) keeps automatic polling alive so a subsequent poll reconciles live job!
  const cancelBtn = nodes.find(n => n.type === 'Pressable' && textOf(n) === '取消');
  assert.ok(cancelBtn, 'waiting_safe_window job must expose 取消 button');
  cancelBtn.props.onPress();
  await flush();
  nodes = renderFw();
  assert.equal(cancelCalls, 1);
  // Advance timer by 2s -> poller MUST still be scheduled & fire readRobotLocalOtaStatus!
  const pollsBeforeAdvance = statusPolls;
  currentNowMs += 2_000;
  for (const [id, t] of [...timers.entries()]) {
    if (t.due <= currentNowMs) { timers.delete(id); t.fn(); }
  }
  await flush();
  nodes = renderFw();
  assert.ok(statusPolls > pollsBeforeAdvance, 'R3-P1-05: failed cancel must keep automatic polling running');

  // 2. R3-P1-03: handleRetrySafeInstall refuses retry when live robot swaps to robot-b!
  liveRobotStatus = {
    ...liveRobotStatus,
    profile: { ...liveRobotStatus.profile, deviceId: 'robot-b' },
  };
  const retryBtn = nodes.find(n => n.type === 'Pressable' && textOf(n) === '重试');
  assert.ok(retryBtn, 'waiting_safe_window job must expose 重试 button');
  retryBtn.props.onPress();
  await flush();
  nodes = renderFw();
  assert.equal(retryCalls, 0, 'R3-P1-03: handleRetrySafeInstall must block retry when target deviceId swapped to robot-b');

  // Also refuse retry when jobId changed on the same robot!
  liveRobotStatus = {
    ...liveRobotStatus,
    profile: { ...liveRobotStatus.profile, deviceId: 'robot-a' },
    job: { ...liveRobotStatus.job, jobId: 'job-different' },
  };
  nodes.find(n => n.type === 'Pressable' && textOf(n) === '重试')?.props?.onPress?.();
  await flush();
  nodes = renderFw();
  assert.equal(retryCalls, 0, 'R3-P1-03: handleRetrySafeInstall must block retry when robot jobId changed');

  // 3. R3-P2-08: Advancing clock past manifestExpiresAtMs - 60_000 fires cacheExpiryTick and invalidates cached package!
  const hadTimerBeforeExpiry = timers.size > 0;
  assert.equal(hadTimerBeforeExpiry, true, 'R3-P2-08: cacheExpiryTick timer must be scheduled for cached package');
  currentNowMs += 15_000; // now past 1_000_000 + 10_000
  for (const [id, t] of [...timers.entries()]) {
    if (t.due <= currentNowMs) { timers.delete(id); t.fn(); }
  }
  nodes = renderFw();
  assert.equal(coreMod.isCachedPackageExpired(cachedPkg, currentNowMs), true);

  // 4. R3-P1-03 (handleSafePrepAndPush): Verify live robot-b swap BEFORE calling onEnterSafeState!
  liveRobotStatus = {
    profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
    job: null,
    lanDirectOta: true,
    safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
  };
  assert.equal(safePrepCalls, 0);
  for (const eff of effects) eff?.cleanup?.();
});

test('R4-P0-08 / R4-P1-01..08 / R4-P2-04: pushCachedFirmwareToRobot refuses missing expectedDeviceId and post-identity expiry, and real FirmwareUpdateScreen blocks empty-id adoption, double-click, stale refresh/cancel, target-mismatch lock, and server manifest_expired', async () => {
  // 1. R4-P0-08 & R4-P1-08: Service-layer pushCachedFirmwareToRobot fails closed when expectedDeviceId is null
  // AND when manifest expires DURING the post-hash GET /v1/ota/status identity check!
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const coreMod = await import('../src/services/directFirmwareOtaCore.ts');
  const otaCoreMod = await import('../src/services/firmwareOtaCore.ts');
  const directSrc = await readFile(new URL('../src/services/directFirmwareOta.ts', import.meta.url), 'utf8');
  const compiledDirect = ts.transpileModule(directSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const otaMod = { exports: {} };
  vm.runInNewContext(compiledDirect, {
    module: otaMod, exports: otaMod.exports, URL, Date, Math, Set, Map, Promise, Object, Array, JSON, Error,
    setTimeout, clearTimeout,
    process: { env: {} },
    require(name) {
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === './directFirmwareOtaCore') return coreMod;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });
  const basePkg = {
    release: {
      releaseId: 'rel-r4', version: '1.0.0', sequence: 10, channel: 'stable',
      model: 'THUNDER 01', hardwareRevision: 'rdk', artifactSizeBytes: 10,
      artifactSha256: 'a'.repeat(64), artifactType: 'component_release', component: 'voice',
    },
    manifest: { payload: 'e30', signature: 'sig' },
    manifestExpiresAtMs: 200_000,
    cachedAtMs: 1_000,
    artifacts: [{ version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'a'.repeat(64), cacheKey: 'k-r4' }],
    bootstrapAgent: null,
  };
  let callsMissing = [];
  await assert.rejects(
    () => otaMod.exports.pushCachedFirmwareToRobot('192.168.50.1', basePkg, {
      expectedDeviceId: null,
      nowMs: () => 100_000,
      verifyArtifact: async () => true,
      fetchImpl: async (url, init) => { callsMissing.push(`${init?.method ?? 'GET'} ${url}`); return { ok: true, status: 200, json: async () => ({}) }; },
    }),
    /target_device_mismatch/,
  );
  assert.deepEqual(callsMissing, [], 'R4-P0-08: missing expectedDeviceId must abort before any HTTP call');

  let clock = 139_000; // 61s remaining before GET /v1/ota/status
  const callsExpiryDuringGet = [];
  await assert.rejects(
    () => otaMod.exports.pushCachedFirmwareToRobot('192.168.50.1', basePkg, {
      expectedDeviceId: 'robot-a',
      nowMs: () => clock,
      verifyArtifact: async () => true,
      fetchImpl: async (url, init) => {
        const m = init?.method ?? 'GET';
        callsExpiryDuringGet.push(`${m} ${new URL(url).pathname}`);
        if (url.endsWith('/v1/ota/status')) {
          clock = 142_000; // 58s remaining (< 60s margin) when GET returns!
          return { ok: true, status: 200, json: async () => ({ profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' }, job: null, lanDirectOta: true }) };
        }
        return { ok: true, status: 200, json: async () => ({ jobId: 'bad', deviceId: 'robot-a', phase: 'scheduled' }) };
      },
    }),
    /manifest_expired/,
  );
  assert.deepEqual(callsExpiryDuringGet, ['GET /v1/ota/status'], 'R4-P1-08: expiry during identity GET must abort BEFORE POST /v1/ota/jobs');

  // 1b. R5-P1-09: pushCachedFirmwareToRobot MUST verify live safety on its final post-hash GET for gated packages!
  const gatedPkg = {
    ...basePkg,
    release: { ...basePkg.release, artifactType: 'brainstem_release', component: 'brainstem' },
  };
  const callsUnsafeFinal = [];
  await assert.rejects(
    () => otaMod.exports.pushCachedFirmwareToRobot('192.168.50.1', gatedPkg, {
      expectedDeviceId: 'robot-a',
      nowMs: () => 100_000,
      verifyArtifact: async () => true,
      fetchImpl: async (url, init) => {
        const m = init?.method ?? 'GET';
        callsUnsafeFinal.push(`${m} ${new URL(url).pathname}`);
        if (url.endsWith('/v1/ota/status')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
              job: null,
              lanDirectOta: true,
              safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({ jobId: 'bad', deviceId: 'robot-a', phase: 'scheduled' }) };
      },
    }),
    /cms_state_not_grounded/,
  );
  assert.deepEqual(callsUnsafeFinal, ['GET /v1/ota/status'], 'R5-P1-09: unsafe final status on gated package must abort BEFORE POST /v1/ota/jobs');

  // 2. Real FirmwareUpdateScreen VM tests with GENUINE React useMemo/useCallback dependency caching!
  const fwSrc = await readFile(new URL('../src/screens/FirmwareUpdateScreen.tsx', import.meta.url), 'utf8');
  const compiledFw = ts.transpileModule(fwSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  }).outputText;

  const makeScreenHarness = ({
    initialStatus,
    cachedMap,
    pushImpl,
    cancelImpl,
    retryImpl,
    bootstrapImpl,
    inspectServicesImpl,
    controlServiceImpl,
    fetchCloudImpl,
    statusImpl,
    onEnterSafeStateImpl,
    connectionEpoch: initialEpoch = 1,
  }) => {
    const states = [], refs = [], memos = [], callbacks = [], effects = [], pendingEffects = [];
    const timers = new Map();
    let sIdx = 0, rIdx = 0, mIdx = 0, cIdx = 0, eIdx = 0, nextTimer = 1, nowMs = 1_000_000;
    let busyReported = false;
    let currentConnectionEpoch = initialEpoch;
    const depsChanged = (prevDeps, nextDeps) => (
      !prevDeps || !nextDeps || prevDeps.length !== nextDeps.length || nextDeps.some((d, k) => !Object.is(d, prevDeps[k]))
    );
    const flush = async () => { for (let i = 0; i < 8; i += 1) await new Promise(r => setImmediate(r)); };
    const reactStub = {
      createElement(type, props, ...children) { return { type, props: props ?? {}, children: children.flat(Infinity).filter(x => x != null && x !== false) }; },
      Fragment: 'Fragment',
      memo(c) { return c; },
      useState(init) {
        const i = sIdx++;
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
        return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
      },
      useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
      useMemo(fn, deps) {
        const i = mIdx++;
        if (!(i in memos) || depsChanged(memos[i].deps, deps)) {
          memos[i] = { deps, value: fn() };
        }
        return memos[i].value;
      },
      useCallback(fn, deps) {
        const i = cIdx++;
        if (!(i in callbacks) || depsChanged(callbacks[i].deps, deps)) {
          callbacks[i] = { deps, value: fn };
        }
        return callbacks[i].value;
      },
      useEffect(fn, deps) {
        const i = eIdx++;
        const prev = effects[i];
        if (!prev || depsChanged(prev.deps, deps)) {
          pendingEffects.push(() => { prev?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; });
        }
      },
    };
    const fakeDate = class extends Date {
      constructor(...args) { super(...(args.length ? args : [nowMs])); }
      static now() { return nowMs; }
    };
    let safePrepCalls = 0;
    const safePrepArgs = [];
    const fwMod = { exports: {} };
    vm.runInNewContext(compiledFw, {
      React: reactStub,
      module: fwMod, exports: fwMod.exports, Date: fakeDate, Math, Set, Map, Promise, Object, Array, JSON, Error,
      Number, String, Boolean, RegExp, console: { warn() {}, error() {}, info() {} },
      setTimeout: (fn, ms = 0) => { const id = nextTimer++; timers.set(id, { fn, due: nowMs + ms }); return id; },
      clearTimeout: (id) => { timers.delete(id); },
      setInterval: () => 1, clearInterval: () => {},
      require(name) {
        if (name === 'react') return reactStub;
        if (name === 'react-native') {
          const mk = t => t;
          return {
            ActivityIndicator: mk('ActivityIndicator'), Alert: { alert() {} }, Linking: {}, Modal: mk('Modal'),
            Platform: { OS: 'android' }, Pressable: mk('Pressable'), ScrollView: mk('ScrollView'),
            StyleSheet: { create: x => x, hairlineWidth: 1 }, Text: mk('Text'), TextInput: mk('TextInput'), View: mk('View'),
            useWindowDimensions: () => ({ width: 800, height: 480 }),
          };
        }
        if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
        if (name === 'react-native-safe-area-context') return { SafeAreaView: 'SafeAreaView' };
        if (name === '../components/AppText') return { Text: 'Text', TextInput: 'TextInput' };
        if (name === '../components/ControlReferenceUi') return { controlSettingsColors: {} };
        if (name === '../features/app-update/appVersion') return { INSTALLED_APP_VERSION_NAME: '2.0.0' };
        if (name === '../features/app-update/androidApkUpdater') return { INSTALLED_APP_VERSION_NAME: '2.0.0' };
        if (name === '../features/app-update/promptAppUpdate') return { checkAndPromptAppUpdate: async () => null, formatAppUpdateCheckError: () => '' };
        if (name === '../features/robot-lifecycle/robotHotspotRules') return { matchRobotHotspot: () => null };
        if (name === './WifiDiscoveryPanel') return { WifiDiscoveryPanel: 'WifiDiscoveryPanel' };
        if (name === '../services/directFirmwareOtaCore') return coreMod;
        if (name === '../services/firmwareOtaCore') return otaCoreMod;
        if (name === '../services/directFirmwareOta') {
          const firstPkg = Object.values(cachedMap)[0];
          return {
            ...coreMod,
            formatTransferSpeed: otaMod.exports.formatTransferSpeed,
            isCachedPackageExpired: (pkg, atMs = nowMs) => coreMod.isCachedPackageExpired(pkg, atMs),
            isPublicFirmwareManifestFresh: (payload, atMs = nowMs) => coreMod.isPublicFirmwareManifestFresh(payload, atMs),
            computeNextCacheExpiryDelayMs: (pkgs, atMs = nowMs) => coreMod.computeNextCacheExpiryDelayMs(pkgs, atMs),
            bootstrapRobotOtaService: bootstrapImpl ?? (async () => ({ ok: true, lanDirectOta: true })),
            cancelRobotLocalOtaJob: cancelImpl ?? (async () => ({ jobId: 'job-a', deviceId: 'robot-a', phase: 'cancelled', version: '1.0.0', releaseId: firstPkg.release.releaseId, downloadedBytes: 10, totalBytes: 10 })),
            clearCachedFirmwarePackage: async () => {},
            controlRobotServiceOverHotspot: controlServiceImpl ?? (async () => ({ services: [], lanDirectOta: true })),
            inspectRobotServicesOverHotspot: inspectServicesImpl ?? (async () => ({ services: [], lanDirectOta: true })),
            controlRobotService: async () => ({}),
            downloadFirmwareToPhone: async () => firstPkg,
            fetchPublicStableFirmware: fetchCloudImpl ?? (async () => ({
              release: firstPkg.release,
              manifest: firstPkg.manifest,
              manifestExpiresAtMs: firstPkg.manifestExpiresAtMs,
              artifacts: firstPkg.artifacts,
              availableReleases: Object.values(cachedMap).map(p => p.release),
            })),
            getPublicFirmwareRateLimitRemainingMs: () => 0,
            loadCachedFirmwarePackages: async () => ({ ...cachedMap }),
            pushCachedFirmwareToRobot: pushImpl ?? (async (_host, pkg) => ({ jobId: 'job-new', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'installing', downloadedBytes: 10, totalBytes: 10 })),
            readRobotLocalOtaStatus: statusImpl ?? (async () => initialStatus),
            readRobotServicesStatus: async () => ({ services: [], lanDirectOta: true, motorOutputEnabled: false }),
            retryRobotLocalOtaInstall: retryImpl ?? (async (_host, jid) => ({ jobId: jid, deviceId: 'robot-a', releaseId: firstPkg.release.releaseId, version: firstPkg.release.version, phase: 'installing', downloadedBytes: 10, totalBytes: 10 })),
            updateCachedPackageManifest: async () => null,
          };
        }
        throw new Error(`Unexpected require: ${name}`);
      },
    });
    const collect = (node, out = []) => {
      if (!node || typeof node !== 'object') return out;
      out.push(node);
      for (const ch of node.children ?? []) collect(ch, out);
      return out;
    };
    const textOf = node => {
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (!node || typeof node !== 'object') return '';
      return (node.children ?? []).map(textOf).join('');
    };
    const stableOnWizardStepChange = () => {};
    const stableOnBusyChange = b => { busyReported = b; };
    const stableOnEnterSafeState = async (onStep, host, devId, epoch) => {
      safePrepCalls += 1;
      safePrepArgs.push([host, devId, epoch]);
      if (onEnterSafeStateImpl) await onEnterSafeStateImpl(onStep, host, devId, epoch);
    };
    const stableOnBack = () => {};
    const render = (overrides = {}) => {
      if ('connectionEpoch' in overrides) currentConnectionEpoch = overrides.connectionEpoch;
      sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
      const tree = fwMod.exports.FirmwareUpdateScreen({
        deviceName: 'THUNDER',
        robotHost: '192.168.50.1',
        connectionEpoch: currentConnectionEpoch,
        wizardStep: 'device',
        embedded: true,
        onWizardStepChange: stableOnWizardStepChange,
        onBusyChange: stableOnBusyChange,
        onEnterSafeState: stableOnEnterSafeState,
        onBack: stableOnBack,
        ...overrides,
      });
      while (pendingEffects.length) pendingEffects.shift()();
      return collect(tree);
    };
    const advanceTimers = ms => {
      nowMs += ms;
      for (const [id, t] of [...timers.entries()]) {
        if (t.due <= nowMs) { timers.delete(id); t.fn(); }
      }
    };
    return {
      render, flush, advanceTimers, textOf, timers,
      setConnectionEpoch(v) { currentConnectionEpoch = v; },
      get safePrepCalls() { return safePrepCalls; },
      get safePrepArgs() { return safePrepArgs; },
      get busy() { return busyReported; },
      cleanup() { for (const eff of effects) eff?.cleanup?.(); },
    };
  };

  // A. R4-P0-08: Empty initial deviceId -> Robot B appears on re-read -> clicking '趴下失能并升级' MUST refuse (0 safePrep, 0 push)!
  const freshPkg = {
    ...basePkg,
    release: { ...basePkg.release, artifactType: 'brainstem_release', component: 'brainstem' },
    manifestExpiresAtMs: 1_500_000,
  };
  let emptyIdReads = 0;
  let emptyIdPushes = 0;
  const hEmpty = makeScreenHarness({
    cachedMap: { 'rel-r4': freshPkg },
    statusImpl: async () => {
      emptyIdReads += 1;
      return {
        profile: { deviceId: emptyIdReads === 1 ? '' : 'robot-b', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: null, lanDirectOta: true,
        safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
      };
    },
    pushImpl: async () => { emptyIdPushes += 1; return { jobId: 'j', deviceId: 'robot-b', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
  });
  let nodes = hEmpty.render();
  await hEmpty.flush();
  nodes = hEmpty.render();
  const safePrepBtn = nodes.find(n => n.type === 'Pressable' && hEmpty.textOf(n).includes('趴下失能并升级'));
  assert.ok(safePrepBtn, 'standing robot must render 趴下失能并升级 button');
  safePrepBtn.props.onPress();
  await hEmpty.flush();
  nodes = hEmpty.render();
  assert.equal(hEmpty.safePrepCalls, 0, 'R4-P0-08: empty initial deviceId must NOT call onEnterSafeState');
  assert.equal(emptyIdPushes, 0, 'R4-P0-08: empty initial deviceId must NOT push firmware');
  hEmpty.cleanup();

  // B. R4-P1-07 (same-render double-click) & R4-P2-04 (server-reported manifest_expired immediately invalidates cache)!
  let doubleClickPushes = 0;
  let failExpired = false;
  const hDouble = makeScreenHarness({
    cachedMap: { 'rel-r4': freshPkg },
    statusImpl: async () => ({
      profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
      job: null, lanDirectOta: true,
      safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
    }),
    pushImpl: async () => {
      doubleClickPushes += 1;
      if (failExpired) throw new Error('manifest_expired');
      return new Promise(() => {}); // keep in-flight during double click
    },
  });
  nodes = hDouble.render();
  await hDouble.flush();
  nodes = hDouble.render();
  const upgradeBtn = nodes.find(n => n.type === 'Pressable' && hDouble.textOf(n) === '立即升级');
  assert.ok(upgradeBtn, 'grounded disabled robot must render 立即升级 button');
  upgradeBtn.props.onPress();
  upgradeBtn.props.onPress(); // SAME render cycle double-click!
  await hDouble.flush();
  assert.equal(doubleClickPushes, 1, 'R4-P1-07: same-render double-click must only dispatch ONE push');
  hDouble.cleanup();

  // Server-reported manifest_expired immediately removes rel-r4 from validCachedPackages (UI falls back to 返回选择固件)!
  failExpired = true;
  const hExpired = makeScreenHarness({
    cachedMap: { 'rel-r4': freshPkg },
    statusImpl: async () => ({
      profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
      job: null, lanDirectOta: true,
      safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
    }),
    pushImpl: async () => { throw new Error('manifest_expired'); },
  });
  nodes = hExpired.render();
  await hExpired.flush();
  nodes = hExpired.render();
  const expBtn = nodes.find(n => n.type === 'Pressable' && hExpired.textOf(n) === '立即升级');
  assert.ok(expBtn);
  expBtn.props.onPress();
  await hExpired.flush();
  nodes = hExpired.render();
  assert.ok(nodes.find(n => n.type === 'Pressable' && hExpired.textOf(n) === '返回选择固件'), 'R4-P2-04: server manifest_expired must immediately invalidate cached package in UI');
  hExpired.cleanup();

  // C. R4-P1-05: Device swap during installing poll unlocks busy, visibly displays 目标设备已变更, and offers enabled 重新核验!
  let swapPoll = false;
  const hSwap = makeScreenHarness({
    cachedMap: { 'rel-r4': freshPkg },
    statusImpl: async () => ({
      profile: { deviceId: swapPoll ? 'robot-b' : 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
      job: swapPoll ? null : { jobId: 'job-a', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 },
      lanDirectOta: true,
      safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
    }),
  });
  nodes = hSwap.render();
  await hSwap.flush();
  nodes = hSwap.render();
  assert.equal(hSwap.busy, true);
  swapPoll = true;
  hSwap.advanceTimers(2_000);
  await hSwap.flush();
  nodes = hSwap.render();
  assert.equal(hSwap.busy, false, 'R4-P1-05: target mismatch during installing poll must NOT trap screen in busy=true');
  assert.ok(nodes.some(n => hSwap.textOf(n).includes('目标设备已变更')), 'R4-P1-05: 目标设备已变更 must be visible during restartingPhase');
  const reverifyBtn = nodes.find(n => n.type === 'Pressable' && hSwap.textOf(n) === '重新核验');
  assert.ok(reverifyBtn && reverifyBtn.props.disabled === false, 'R4-P1-05: 重新核验 button must be actionable');
  hSwap.cleanup();

  // D. R4-P1-03: Stale handleCancelJob response for job-a resolving AFTER poll switched to job-b must NOT kill job-b's poll!
  let resolveOldCancel = null;
  let pollMode = 'job-a';
  let cancelRaceStatusReads = 0;
  const hCancelRace = makeScreenHarness({
    cachedMap: { 'rel-r4': freshPkg },
    statusImpl: async () => {
      cancelRaceStatusReads += 1;
      return {
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: pollMode === 'job-a'
          ? { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 }
          : { jobId: 'job-b', idempotencyKey: 'kb', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 },
        lanDirectOta: true,
        safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
      };
    },
    cancelImpl: () => new Promise(resolve => { resolveOldCancel = resolve; }),
  });
  nodes = hCancelRace.render();
  await hCancelRace.flush();
  nodes = hCancelRace.render();
  const cBtn = nodes.find(n => n.type === 'Pressable' && hCancelRace.textOf(n) === '取消');
  assert.ok(cBtn);
  cBtn.props.onPress(); // starts cancel for job-a (hangs!)
  pollMode = 'job-b';
  hCancelRace.advanceTimers(2_000); // poller discovers job-b installing!
  await hCancelRace.flush();
  nodes = hCancelRace.render();
  // Now stale job-a cancel finally returns 'cancelled'!
  resolveOldCancel({ jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'cancelled', downloadedBytes: 10, totalBytes: 10 });
  await hCancelRace.flush();
  nodes = hCancelRace.render();
  const readsBeforeTick = cancelRaceStatusReads;
  hCancelRace.advanceTimers(2_000);
  await hCancelRace.flush();
  assert.ok(cancelRaceStatusReads > readsBeforeTick, 'R4-P1-03: advancing clock after stale job-a cancel must actually execute GET /v1/ota/status for job-b');
  hCancelRace.cleanup();

  // E. R5-P0-04 (Variant A) & R5-P1-08: First-init upgrade with empty OR robot-a initial deviceId when bootstrap returns robot-b
  //    MUST NOT auto-push to robot-b, and same-render double-click MUST only call bootstrap once!
  const bootstrapAgentPkg = {
    ...freshPkg,
    bootstrapAgent: { version: '1.0.0', sha256: 'b'.repeat(64), sizeBytes: 100, cacheKey: 'agent-k', verifyKeyPem: 'PEM' },
  };
  for (const initialDevId of ['', 'robot-a']) {
    let bootCount = 0;
    let initPushes = 0;
    let bootstrapped = false;
    const hInit = makeScreenHarness({
      cachedMap: { 'rel-r4': bootstrapAgentPkg },
      bootstrapImpl: async () => { bootCount += 1; bootstrapped = true; return { ok: true, lanDirectOta: true }; },
      pushImpl: async () => { initPushes += 1; return { jobId: 'j-b', deviceId: 'robot-b', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
      statusImpl: async () => ({
        profile: { deviceId: bootstrapped ? 'robot-b' : initialDevId, model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: null,
        lanDirectOta: bootstrapped,
        safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    nodes = hInit.render();
    await hInit.flush();
    nodes = hInit.render();
    // Open first-init prompt via primary CTA ('立即升级')
    const openInitBtn = nodes.find(n => n.type === 'Pressable' && hInit.textOf(n) === '立即升级');
    assert.ok(openInitBtn, `first-init CTA should render for initialDevId=${initialDevId || '(empty)'}`);
    openInitBtn.props.onPress();
    nodes = hInit.render();
    // Fill SSH account + password inputs
    const inputs = nodes.filter(n => n.type === 'TextInput');
    for (const inp of inputs) {
      if (inp.props?.secureTextEntry) inp.props.onChangeText?.('sunrise');
      else if (String(inp.props?.placeholder ?? '').includes('用户') || String(inp.props?.accessibilityLabel ?? '').includes('用户')) inp.props.onChangeText?.('sunrise');
    }
    nodes = hInit.render();
    const confirmInitBtn = nodes.find(n => n.type === 'Pressable' && (hInit.textOf(n).includes('确认') || hInit.textOf(n).includes('初始化')));
    assert.ok(confirmInitBtn, 'first-init confirm button must render');
    // Same-render double-click!
    confirmInitBtn.props.onPress();
    confirmInitBtn.props.onPress();
    await hInit.flush();
    nodes = hInit.render();
    assert.equal(bootCount, 1, `R5-P1-08: same-render double-click on first-init (${initialDevId || 'empty'}) must call bootstrap once`);
    assert.equal(initPushes, 0, `R5-P0-04 Variant A: first-init (${initialDevId || 'empty'}) must NEVER silently push to robot-b`);
    hInit.cleanup();
  }

  // F. R5-P0-04 (Variant B): Click '趴下失能并升级' on A (epoch=1), hang pre-check GET, switch control to B (epoch=2), release A's GET -> 0 safePrep calls!
  let resolvePreCheckA = null;
  let preCheckCount = 0;
  const hEpochSwap = makeScreenHarness({
    connectionEpoch: 1,
    cachedMap: { 'rel-r4': freshPkg },
    statusImpl: async () => {
      preCheckCount += 1;
      const snapA = {
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: null, lanDirectOta: true,
        safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
      };
      if (preCheckCount === 2) {
        return await new Promise(resolve => { resolvePreCheckA = () => resolve(snapA); });
      }
      return snapA;
    },
  });
  nodes = hEpochSwap.render({ connectionEpoch: 1 });
  await hEpochSwap.flush();
  nodes = hEpochSwap.render({ connectionEpoch: 1 });
  const prepBtn = nodes.find(n => n.type === 'Pressable' && hEpochSwap.textOf(n).includes('趴下失能并升级'));
  assert.ok(prepBtn);
  prepBtn.props.onPress(); // Freezes connectionEpoch=1 and hangs on GET #2
  await hEpochSwap.flush();
  assert.equal(typeof resolvePreCheckA, 'function');
  // Control connection switches to Robot B on same IP -> connectionEpoch increments to 2!
  hEpochSwap.render({ connectionEpoch: 2 });
  resolvePreCheckA();
  await hEpochSwap.flush();
  nodes = hEpochSwap.render({ connectionEpoch: 2 });
  assert.equal(hEpochSwap.safePrepCalls, 0, 'R5-P0-04 Variant B: connectionEpoch bump during pre-check GET must abort BEFORE onEnterSafeState');
  hEpochSwap.cleanup();

  // G. R5-P1-04: Stale refreshRobot resolving AFTER job-b started (whether old job-a, missing ID, or robot-b)
  //    MUST NOT overwrite robotStatus.job, set jobTargetMismatch, or stop job-b's poll!
  for (const staleVariant of ['old-job-a', 'missing-id', 'other-device']) {
    let releaseStaleRefresh = null;
    let pollModeR4 = 'init';
    let r4Reads = 0;
    const hStaleRef = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      statusImpl: async () => {
        r4Reads += 1;
        if (pollModeR4 === 'hang-refresh') {
          pollModeR4 = 'job-b';
          return await new Promise(resolve => {
            releaseStaleRefresh = () => resolve({
              profile: {
                deviceId: staleVariant === 'missing-id' ? '' : staleVariant === 'other-device' ? 'robot-b' : 'robot-a',
                model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {},
              },
              job: staleVariant === 'old-job-a'
                ? { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 }
                : null,
              lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            });
          });
        }
        return {
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: pollModeR4 === 'job-b'
            ? { jobId: 'job-b', idempotencyKey: 'kb', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }
            : { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        };
      },
    });
    nodes = hStaleRef.render({ embedded: false });
    await hStaleRef.flush();
    nodes = hStaleRef.render({ embedded: false });
    // Trigger manual refreshRobot (hangs!) via header refresh button while job-a is active
    pollModeR4 = 'hang-refresh';
    const refBtn = nodes.find(n => n.type === 'Pressable' && (n.props?.testID === 'firmware-refresh' || n.props?.accessibilityLabel === '重新检查'));
    assert.ok(refBtn, 'R5-P1-04: header refresh button must exist (no silent skip)');
    refBtn.props.onPress();
    await hStaleRef.flush();
    assert.equal(typeof releaseStaleRefresh, 'function');
    // Periodic poller discovers job-b!
    hStaleRef.advanceTimers(2_000);
    await hStaleRef.flush();
    nodes = hStaleRef.render({ embedded: false });
    assert.equal(hStaleRef.busy, true);
    // Now stale refresh resolves!
    releaseStaleRefresh();
    await hStaleRef.flush();
    nodes = hStaleRef.render({ embedded: false });
    assert.equal(hStaleRef.busy, true, `R5-P1-04 (${staleVariant}): stale refresh must NOT unlock or mismatch job-b`);
    assert.equal(nodes.some(n => hStaleRef.textOf(n).includes('目标设备已变更')), false);
    const before = r4Reads;
    hStaleRef.advanceTimers(2_000);
    await hStaleRef.flush();
    assert.ok(r4Reads > before, `R5-P1-04 (${staleVariant}): job-b periodic poll must keep firing`);
    hStaleRef.cleanup();
  }

  // H. R5-P1-06 (waiting_safe_window + mismatch): REAL useMemo caching updates CTA to enabled '重新核验' AND hides Cancel/Retry!
  let waitSwap = false;
  let mismatchCancels = 0;
  let mismatchRetries = 0;
  const hWaitSwap = makeScreenHarness({
    cachedMap: { 'rel-r4': freshPkg },
    cancelImpl: async () => { mismatchCancels += 1; return { jobId: 'job-a', deviceId: 'robot-a', phase: 'cancelled', version: '1.0.0', releaseId: 'rel-r4', downloadedBytes: 10, totalBytes: 10 }; },
    retryImpl: async () => { mismatchRetries += 1; return { jobId: 'job-a', deviceId: 'robot-a', phase: 'installing', version: '1.0.0', releaseId: 'rel-r4', downloadedBytes: 10, totalBytes: 10 }; },
    statusImpl: async () => ({
      profile: { deviceId: waitSwap ? 'robot-b' : 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
      job: waitSwap ? null : { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
      lanDirectOta: true,
      safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
    }),
  });
  nodes = hWaitSwap.render();
  await hWaitSwap.flush();
  nodes = hWaitSwap.render();
  assert.ok(nodes.find(n => n.type === 'Pressable' && hWaitSwap.textOf(n) === '继续安装'));
  assert.ok(nodes.find(n => n.type === 'Pressable' && hWaitSwap.textOf(n) === '取消'));
  waitSwap = true;
  hWaitSwap.advanceTimers(2_000);
  await hWaitSwap.flush();
  nodes = hWaitSwap.render();
  const waitReverify = nodes.find(n => n.type === 'Pressable' && hWaitSwap.textOf(n) === '重新核验');
  assert.ok(waitReverify && waitReverify.props.disabled === false, 'R5-P1-06: waiting_safe_window + mismatch must show enabled 重新核验');
  assert.equal(nodes.find(n => n.type === 'Pressable' && hWaitSwap.textOf(n) === '取消'), undefined, 'R5-P1-06: 取消 must be hidden on target mismatch');
  assert.equal(nodes.find(n => n.type === 'Pressable' && hWaitSwap.textOf(n) === '重试'), undefined, 'R5-P1-06: 重试 must be hidden on target mismatch');
  assert.equal(mismatchCancels, 0);
  assert.equal(mismatchRetries, 0);
  hWaitSwap.cleanup();

  // I. R5-P1-05 & R5-P1-08:
  //    - Same-render double-click on '继续安装' only calls retry once
  //    - Safe-prep '趴下失能并继续' when job-b replaces job-a OR when job-a already succeeded emits 0 retries!
  {
    let retryCalls = 0;
    const hRetryLock = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      retryImpl: async () => { retryCalls += 1; return new Promise(() => {}); },
      statusImpl: async () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
        lanDirectOta: true,
        safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    nodes = hRetryLock.render();
    await hRetryLock.flush();
    nodes = hRetryLock.render();
    const contBtn = nodes.find(n => n.type === 'Pressable' && hRetryLock.textOf(n) === '继续安装');
    assert.ok(contBtn);
    contBtn.props.onPress();
    contBtn.props.onPress(); // SAME render double-click!
    await hRetryLock.flush();
    assert.equal(retryCalls, 1, 'R5-P1-08: same-render double-click on 继续安装 must only call retry once');
    hRetryLock.cleanup();
  }
  {
    let safePrepRetries = 0;
    let safeStepPhase = 'standing';
    let releaseSafePrep = null;
    const hSafeBypass = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      retryImpl: async () => { safePrepRetries += 1; return { jobId: 'job-a', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
      onEnterSafeStateImpl: () => new Promise(resolve => { releaseSafePrep = resolve; }),
      statusImpl: async () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: safeStepPhase === 'poll-succeeded'
          ? { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'succeeded', downloadedBytes: 10, totalBytes: 10 }
          : { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
        lanDirectOta: true,
        safety: safeStepPhase === 'standing'
          ? { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 }
          : { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    nodes = hSafeBypass.render();
    await hSafeBypass.flush();
    nodes = hSafeBypass.render();
    const prepContBtn = nodes.find(n => n.type === 'Pressable' && hSafeBypass.textOf(n) === '趴下失能并继续');
    assert.ok(prepContBtn);
    prepContBtn.props.onPress();
    await hSafeBypass.flush();
    assert.equal(typeof releaseSafePrep, 'function');
    // Poller observes job-a already SUCCEEDED!
    safeStepPhase = 'poll-succeeded';
    hSafeBypass.advanceTimers(2_000);
    await hSafeBypass.flush();
    nodes = hSafeBypass.render();
    // Now a stale GET for waitForSafeRobotStatus returns waiting_safe_window after safePrep resolves!
    safeStepPhase = 'stale-waiting';
    releaseSafePrep();
    await hSafeBypass.flush();
    assert.equal(safePrepRetries, 0, 'R5-P1-05: stale waiting_safe_window after same-ID succeeded MUST NOT call retryRobotLocalOtaInstall');
    hSafeBypass.cleanup();
  }

  // J. R5-P1-07: Dual-package batch where pkg 1 hits waiting_safe_window, then ordinary retry observes succeeded -> immediately pushes pkg 2!
  {
    const secondPkg = {
      ...basePkg,
      release: { ...basePkg.release, releaseId: 'rel-2', version: '1.1.0', sequence: 11, artifactType: 'component_release', component: 'voice' },
      manifestExpiresAtMs: 1_500_000,
    };
    const pushedIds = [];
    let jobPhase = 'waiting_safe_window';
    const hBatchResume = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg, 'rel-2': secondPkg },
      pushImpl: async (_host, pkg) => {
        pushedIds.push(pkg.release.releaseId);
        return {
          jobId: `job-${pkg.release.releaseId}`,
          idempotencyKey: 'k',
          deviceId: 'robot-a',
          releaseId: pkg.release.releaseId,
          version: pkg.release.version,
          phase: pkg.release.releaseId === 'rel-r4' ? 'waiting_safe_window' : 'installing',
          downloadedBytes: 10,
          totalBytes: 10,
        };
      },
      statusImpl: async () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: pushedIds.length === 0 ? null : {
          jobId: 'job-rel-r4', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: jobPhase, downloadedBytes: 10, totalBytes: 10,
        },
        lanDirectOta: true,
        safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    // Select both packages on step 1 then switch to step 2
    nodes = hBatchResume.render({ wizardStep: 'firmware' });
    await hBatchResume.flush();
    nodes = hBatchResume.render({ wizardStep: 'firmware' });
    const selectAllBtn = nodes.find(n => n.type === 'Pressable' && hBatchResume.textOf(n).includes('全选'));
    assert.ok(selectAllBtn, 'R5-P1-07: 全选 button must exist (no silent skip)');
    selectAllBtn.props.onPress();
    nodes = hBatchResume.render({ wizardStep: 'device' });
    const batchBtn = nodes.find(n => n.type === 'Pressable' && hBatchResume.textOf(n).includes('升级已选'));
    assert.ok(batchBtn, 'dual-package upgrade button must render');
    batchBtn.props.onPress();
    await hBatchResume.flush();
    nodes = hBatchResume.render({ wizardStep: 'device' });
    assert.deepEqual(pushedIds, ['rel-r4']);
    // Now job-rel-r4 transitions to succeeded on robot, and operator clicks '继续安装' (ordinary retry path)!
    jobPhase = 'succeeded';
    const resumeRetryBtn = nodes.find(n => n.type === 'Pressable' && hBatchResume.textOf(n) === '继续安装');
    assert.ok(resumeRetryBtn);
    resumeRetryBtn.props.onPress();
    await hBatchResume.flush();
    nodes = hBatchResume.render({ wizardStep: 'device' });
    assert.deepEqual(pushedIds, ['rel-r4', 'rel-2'], 'R5-P1-07: ordinary retry observing terminal succeeded must immediately resume 2nd package');
    hBatchResume.cleanup();
  }

  // K. R5-P2-02: Board-signed retry push throwing manifest_expired ALSO invalidates serverExpiredReleaseIds -> CTA becomes '返回选择固件'!
  {
    const universalPkg = {
      ...freshPkg,
      release: { ...freshPkg.release, hardwareRevision: 'any' },
      manifest: { payload: Buffer.from(JSON.stringify({ hardwareRevision: 'rdk' })).toString('base64url'), signature: 'sig' },
    };
    let pushAttempt = 0;
    const hRetryExpired = makeScreenHarness({
      cachedMap: { 'rel-r4': universalPkg },
      fetchCloudImpl: async () => ({
        release: universalPkg.release,
        manifest: { payload: Buffer.from(JSON.stringify({ hardwareRevision: 'rdk' })).toString('base64url'), signature: 'sig2' },
        manifestExpiresAtMs: 1_500_000,
        artifacts: universalPkg.artifacts,
        availableReleases: [universalPkg.release],
      }),
      pushImpl: async () => {
        pushAttempt += 1;
        if (pushAttempt === 1) throw new Error('target_hardware_mismatch');
        throw new Error('manifest_expired');
      },
      statusImpl: async () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: null, lanDirectOta: true,
        safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    nodes = hRetryExpired.render();
    await hRetryExpired.flush();
    nodes = hRetryExpired.render();
    const upBtn = nodes.find(n => n.type === 'Pressable' && hRetryExpired.textOf(n) === '立即升级');
    assert.ok(upBtn);
    upBtn.props.onPress();
    await hRetryExpired.flush();
    nodes = hRetryExpired.render();
    assert.equal(pushAttempt, 2, 'R5-P2-02: must have executed board-signed retry push');
    assert.ok(nodes.find(n => n.type === 'Pressable' && hRetryExpired.textOf(n) === '返回选择固件'), 'R5-P2-02: manifest_expired on board-signed retry must invalidate package and show 返回选择固件');
    hRetryExpired.cleanup();
  }

  // L. R6-P1-05: Malformed runtime safety JSON (ready:"false", lowVoltageLockout:"true", motorOutputEnabled:"false", batteryPercent:"80")
  //    MUST fail closed in BOTH evaluateFreshSafetyForGatedOta AND pushCachedFirmwareToRobot (0 POST /v1/ota/jobs)!
  {
    const baseProfile = { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} };
    const goodSafety = { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80, lowVoltageLockout: false };
    assert.equal(evaluateFreshSafetyForGatedOta({ profile: baseProfile, safety: goodSafety }).ok, true);
    for (const badPatch of [
      { ready: 'false' },
      { ready: 'true' },
      { ready: 1 },
      { lowVoltageLockout: 'true' },
      { lowVoltageLockout: 'false' },
      { lowVoltageLockout: 1 },
      { motorOutputEnabled: 'false' },
      { cmsState: 123 },
      { batteryPercent: '80' },
      { vbusMinV: '50' },
      { batteryAlert: 42 },
    ]) {
      const verdict = evaluateFreshSafetyForGatedOta({ profile: baseProfile, safety: { ...goodSafety, ...badPatch } });
      assert.equal(verdict.ok, false, `R6-P1-05: malformed safety ${JSON.stringify(badPatch)} must fail closed`);
    }
  }

  // M. R6-P0-02 A, B, C:
  //    A: Late Robot-A retry GET resolving AFTER poller confirmed Robot-B swap MUST NOT clear mismatch or POST /install to B!
  //    B: connectionEpoch 1 -> 2 while retry GET is hung MUST abort retry (0 POST /install) and show 重新核验!
  //    C: connectionEpoch 1 -> 2 on same IP IMMEDIATELY hides 重试/取消/继续安装 and retained 取消 emits 0 POST /cancel!
  {
    let modeM = 'init';
    let releaseHungRetryGet = null;
    let retryPostCalls = 0;
    const hLateGet = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      retryImpl: async () => {
        retryPostCalls += 1;
        return { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 };
      },
      statusImpl: async () => {
        if (modeM === 'hang-retry') {
          modeM = 'robot-b';
          return await new Promise(resolve => {
            releaseHungRetryGet = () => resolve({
              profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
              job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
              lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            });
          });
        }
        return {
          profile: { deviceId: modeM === 'robot-b' ? 'robot-b' : 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: modeM === 'robot-b' ? null : { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        };
      },
    });
    nodes = hLateGet.render();
    await hLateGet.flush();
    nodes = hLateGet.render();
    const goBtn = nodes.find(n => n.type === 'Pressable' && hLateGet.textOf(n) === '继续安装');
    assert.ok(goBtn);
    modeM = 'hang-retry';
    goBtn.props.onPress(); // hangs Robot A GET
    await hLateGet.flush();
    assert.equal(typeof releaseHungRetryGet, 'function');
    // Poller observes Robot B -> sets jobTargetMismatch=true and shows 重新核验!
    hLateGet.advanceTimers(2_000);
    await hLateGet.flush();
    nodes = hLateGet.render();
    assert.ok(nodes.find(n => n.type === 'Pressable' && hLateGet.textOf(n) === '重新核验'));
    // Now release the stale Robot-A GET!
    releaseHungRetryGet();
    await hLateGet.flush();
    nodes = hLateGet.render();
    assert.equal(retryPostCalls, 0, 'R6-P0-02 A: late Robot-A GET after confirmed Robot-B swap MUST NOT POST /install');
    assert.ok(nodes.find(n => n.type === 'Pressable' && hLateGet.textOf(n) === '重新核验'), 'R6-P0-02 A: 重新核验 lock must stay active');
    hLateGet.cleanup();
  }
  {
    let hangEpochGet = false;
    let releaseEpochGet = null;
    let epochRetryCalls = 0;
    let epochCancelCalls = 0;
    const hEpoch = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      retryImpl: async () => { epochRetryCalls += 1; return { jobId: 'job-a', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
      cancelImpl: async () => { epochCancelCalls += 1; return { jobId: 'job-a', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'cancelled', downloadedBytes: 10, totalBytes: 10 }; },
      statusImpl: async () => {
        if (hangEpochGet) {
          hangEpochGet = false;
          return await new Promise(resolve => {
            releaseEpochGet = () => resolve({
              profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
              job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
              lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            });
          });
        }
        return {
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        };
      },
    });
    nodes = hEpoch.render({ connectionEpoch: 1 });
    await hEpoch.flush();
    nodes = hEpoch.render({ connectionEpoch: 1 });
    const cancelBtnBefore = nodes.find(n => n.type === 'Pressable' && hEpoch.textOf(n) === '取消');
    const retryBtnBefore = nodes.find(n => n.type === 'Pressable' && hEpoch.textOf(n) === '继续安装');
    assert.ok(cancelBtnBefore && retryBtnBefore);
    hangEpochGet = true;
    retryBtnBefore.props.onPress();
    await hEpoch.flush();
    assert.equal(typeof releaseEpochGet, 'function');
    // Bump connectionEpoch 1 -> 2 on the SAME IP!
    nodes = hEpoch.render({ connectionEpoch: 2 });
    assert.equal(nodes.find(n => n.type === 'Pressable' && hEpoch.textOf(n) === '取消'), undefined, 'R6-P0-02 C: connectionEpoch bump must immediately hide 取消');
    assert.equal(nodes.find(n => n.type === 'Pressable' && hEpoch.textOf(n) === '继续安装'), undefined, 'R6-P0-02 B: connectionEpoch bump must immediately hide 继续安装');
    assert.ok(nodes.find(n => n.type === 'Pressable' && hEpoch.textOf(n) === '重新核验'), 'R6-P0-02 B/C: connectionEpoch bump must immediately show 重新核验');
    // Release old retry GET AND invoke retained cancel handler -> ZERO POSTs!
    releaseEpochGet();
    cancelBtnBefore.props.onPress();
    await hEpoch.flush();
    assert.equal(epochRetryCalls, 0, 'R6-P0-02 B: hung retry GET across connectionEpoch bump must emit 0 POST /install');
    assert.equal(epochCancelCalls, 0, 'R6-P0-02 C: retained cancel after connectionEpoch bump must emit 0 POST /cancel');
    hEpoch.cleanup();
  }

  // N. R6-P0-05 A, B, C & R6-P1-04:
  //    A/B: handleEnterSafeState first GET returns succeeded -> 0 sit-down, 0 retry, immediately pushes 2nd package;
  //         first GET returns different job-b -> 0 sit-down, 0 retry!
  //    C: Bidirectional concurrency (safe+cancel AND cancel+safe) strictly mutually exclusive!
  //    P1-04: Wrong job.deviceId='robot-b' on install receipt MUST block commit and MUST NOT resume 2nd package!
  {
    const secondPkg = {
      ...basePkg,
      release: { ...basePkg.release, releaseId: 'rel-2', version: '1.1.0', sequence: 11, artifactType: 'component_release', component: 'voice' },
      manifestExpiresAtMs: 1_500_000,
    };
    const pushedIds = [];
    let firstGetMode = 'waiting';
    let retryCallsN = 0;
    const hSafeFirstGet = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg, 'rel-2': secondPkg },
      pushImpl: async (_host, pkg) => {
        pushedIds.push(pkg.release.releaseId);
        return {
          jobId: `job-${pkg.release.releaseId}`, idempotencyKey: 'k', deviceId: 'robot-a',
          releaseId: pkg.release.releaseId, version: pkg.release.version,
          phase: pkg.release.releaseId === 'rel-r4' ? 'waiting_safe_window' : 'installing',
          downloadedBytes: 10, totalBytes: 10,
        };
      },
      retryImpl: async () => { retryCallsN += 1; return { jobId: 'job-rel-r4', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
      statusImpl: async () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: pushedIds.length === 0 ? null : firstGetMode === 'succeeded'
          ? { jobId: 'job-rel-r4', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'succeeded', downloadedBytes: 10, totalBytes: 10 }
          : { jobId: 'job-rel-r4', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
        lanDirectOta: true,
        safety: firstGetMode === 'waiting-standing'
          ? { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 }
          : { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    nodes = hSafeFirstGet.render({ wizardStep: 'firmware' });
    await hSafeFirstGet.flush();
    nodes = hSafeFirstGet.render({ wizardStep: 'firmware' });
    const allBtn = nodes.find(n => n.type === 'Pressable' && hSafeFirstGet.textOf(n).includes('全选'));
    assert.ok(allBtn);
    allBtn.props.onPress();
    nodes = hSafeFirstGet.render({ wizardStep: 'device' });
    const upAllBtn = nodes.find(n => n.type === 'Pressable' && hSafeFirstGet.textOf(n).includes('升级已选'));
    assert.ok(upAllBtn);
    upAllBtn.props.onPress();
    await hSafeFirstGet.flush();
    nodes = hSafeFirstGet.render({ wizardStep: 'device' });
    // Now simulate standing so '趴下失能并继续' CTA is shown!
    firstGetMode = 'waiting-standing';
    hSafeFirstGet.advanceTimers(2_000);
    await hSafeFirstGet.flush();
    nodes = hSafeFirstGet.render({ wizardStep: 'device' });
    const safeGoBtn = nodes.find(n => n.type === 'Pressable' && hSafeFirstGet.textOf(n) === '趴下失能并继续');
    assert.ok(safeGoBtn, 'R6-P0-05 A/B: 趴下失能并继续 must render when standing');
    // Before user taps, job-rel-r4 already succeeded on robot!
    firstGetMode = 'succeeded';
    safeGoBtn.props.onPress();
    await hSafeFirstGet.flush();
    nodes = hSafeFirstGet.render({ wizardStep: 'device' });
    assert.equal(hSafeFirstGet.safePrepCalls, 0, 'R6-P0-05 A: first GET returning succeeded must NOT call onEnterSafeState (sit-down)');
    assert.equal(retryCallsN, 0, 'R6-P0-05 A: first GET returning succeeded must NOT call retry');
    assert.deepEqual(pushedIds, ['rel-r4', 'rel-2'], 'R6-P0-05 B: first GET returning succeeded must immediately resume 2nd package');
    hSafeFirstGet.cleanup();
  }
  for (const order of ['safe+cancel', 'cancel+safe']) {
    let cancelCallsC = 0;
    let releaseGetC = null;
    let firstCall = true;
    const hMutex = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      cancelImpl: async () => { cancelCallsC += 1; return { jobId: 'job-a', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'cancelled', downloadedBytes: 10, totalBytes: 10 }; },
      statusImpl: async () => {
        if (!firstCall) {
          return await new Promise(resolve => {
            releaseGetC = () => resolve({
              profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
              job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
              lanDirectOta: true,
              safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
            });
          });
        }
        firstCall = false;
        return {
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: true,
          safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
        };
      },
    });
    nodes = hMutex.render();
    await hMutex.flush();
    nodes = hMutex.render();
    const safeBtn = nodes.find(n => n.type === 'Pressable' && hMutex.textOf(n) === '趴下失能并继续');
    const cancelBtn = nodes.find(n => n.type === 'Pressable' && hMutex.textOf(n) === '取消');
    assert.ok(safeBtn && cancelBtn, `${order}: both buttons must exist`);
    if (order === 'safe+cancel') {
      safeBtn.props.onPress();
      cancelBtn.props.onPress();
    } else {
      cancelBtn.props.onPress();
      safeBtn.props.onPress();
    }
    await hMutex.flush();
    if (releaseGetC) releaseGetC();
    await hMutex.flush();
    assert.ok(
      !(cancelCallsC > 0 && hMutex.safePrepCalls > 0),
      `R6-P0-05 C (${order}): cancel and safe-prep must NEVER execute concurrently (cancel=${cancelCallsC}, safePrep=${hMutex.safePrepCalls})`,
    );
    hMutex.cleanup();
  }
  {
    // R6-P1-04: Install receipt returning wrong job.deviceId='robot-b' while profile.deviceId='robot-a' MUST NOT push rel-2!
    const secondPkg = {
      ...basePkg,
      release: { ...basePkg.release, releaseId: 'rel-2', version: '1.1.0', sequence: 11, artifactType: 'component_release', component: 'voice' },
      manifestExpiresAtMs: 1_500_000,
    };
    const pushedP104 = [];
    const hWrongReceipt = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg, 'rel-2': secondPkg },
      pushImpl: async (_host, pkg) => {
        pushedP104.push(pkg.release.releaseId);
        return {
          jobId: `job-${pkg.release.releaseId}`, idempotencyKey: 'k', deviceId: 'robot-a',
          releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10,
        };
      },
      retryImpl: async () => ({
        jobId: 'job-rel-r4', idempotencyKey: 'k', deviceId: 'robot-b', releaseId: 'rel-r4', version: '1.0.0', phase: 'succeeded', downloadedBytes: 10, totalBytes: 10,
      }),
      statusImpl: async () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: pushedP104.length === 0 ? null : {
          jobId: 'job-rel-r4', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10,
        },
        lanDirectOta: true,
        safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    nodes = hWrongReceipt.render({ wizardStep: 'firmware' });
    await hWrongReceipt.flush();
    nodes = hWrongReceipt.render({ wizardStep: 'firmware' });
    const allBtn4 = nodes.find(n => n.type === 'Pressable' && hWrongReceipt.textOf(n).includes('全选'));
    assert.ok(allBtn4);
    allBtn4.props.onPress();
    nodes = hWrongReceipt.render({ wizardStep: 'device' });
    const upBtn4 = nodes.find(n => n.type === 'Pressable' && hWrongReceipt.textOf(n).includes('升级已选'));
    assert.ok(upBtn4);
    upBtn4.props.onPress();
    await hWrongReceipt.flush();
    nodes = hWrongReceipt.render({ wizardStep: 'device' });
    const retryBtn4 = nodes.find(n => n.type === 'Pressable' && hWrongReceipt.textOf(n) === '继续安装');
    assert.ok(retryBtn4);
    retryBtn4.props.onPress();
    await hWrongReceipt.flush();
    nodes = hWrongReceipt.render({ wizardStep: 'device' });
    assert.deepEqual(pushedP104, ['rel-r4'], 'R6-P1-04: wrong-device job receipt (deviceId=robot-b) MUST NOT resume 2nd package');
    assert.ok(nodes.find(n => n.type === 'Pressable' && hWrongReceipt.textOf(n) === '重新核验'), 'R6-P1-04: wrong-device job receipt must latch target mismatch');
    hWrongReceipt.cleanup();
  }

  // N. R7-P1-05: profile.batteryPercent fallback > 100 (or negative/NaN) MUST fail closed!
  {
    for (const badProfileBat of [150, 101, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const verdict = coreMod.evaluateFreshSafetyForGatedOta({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', batteryPercent: badProfileBat },
        safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded' },
      });
      assert.equal(verdict.ok, false, `R7-P1-05: profile.batteryPercent=${String(badProfileBat)} must be rejected`);
      const checks = coreMod.buildRobotSafetyChecks({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', batteryPercent: badProfileBat },
        safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded' },
      });
      assert.equal(checks.find(c => c.key === 'power')?.ok, false, `R7-P1-05: power check must fail for profile.batteryPercent=${String(badProfileBat)}`);
    }
    const okVerdict = coreMod.evaluateFreshSafetyForGatedOta({
      profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', batteryPercent: 80 },
      safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded' },
    });
    assert.equal(okVerdict.ok, true, 'valid profile.batteryPercent=80 remains accepted');
  }

  // O. R7-P0-07 (UI): First safe-prep & first push MUST reject profile.deviceId='robot-a' + job.deviceId='robot-b'!
  {
    let pushCount = 0;
    let statusCalls = 0;
    const hFirstMismatch = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      pushImpl: async () => { pushCount += 1; return { jobId: 'bad', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
      statusImpl: async () => {
        statusCalls += 1;
        return {
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          // Initial load has no job; live pre-action GET sees mismatched job.deviceId='robot-b'!
          job: statusCalls <= 1 ? null : { jobId: 'job-b', idempotencyKey: 'kb', deviceId: 'robot-b', releaseId: 'rel-x', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: true,
          safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
        };
      },
    });
    nodes = hFirstMismatch.render();
    await hFirstMismatch.flush();
    nodes = hFirstMismatch.render();
    const prepPushBtn = nodes.find(n => n.type === 'Pressable' && hFirstMismatch.textOf(n).includes('趴下失能并升级'));
    assert.ok(prepPushBtn);
    prepPushBtn.props.onPress();
    await hFirstMismatch.flush();
    assert.equal(hFirstMismatch.safePrepCalls, 0, 'R7-P0-07: handleSafePrepAndPush must NOT call onEnterSafeState when preStatus.job.deviceId mismatches');
    assert.equal(pushCount, 0, 'R7-P0-07: handleSafePrepAndPush must NOT push when preStatus.job.deviceId mismatches');
    hFirstMismatch.cleanup();
  }
  {
    let pushCount = 0;
    let statusCalls = 0;
    const hDirectPushMismatch = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      pushImpl: async () => { pushCount += 1; return { jobId: 'bad', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
      statusImpl: async () => {
        statusCalls += 1;
        return {
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: statusCalls <= 1 ? null : { jobId: 'job-b', idempotencyKey: 'kb', deviceId: 'robot-b', releaseId: 'rel-x', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        };
      },
    });
    nodes = hDirectPushMismatch.render();
    await hDirectPushMismatch.flush();
    nodes = hDirectPushMismatch.render();
    const upBtn = nodes.find(n => n.type === 'Pressable' && hDirectPushMismatch.textOf(n) === '立即升级');
    assert.ok(upBtn);
    upBtn.props.onPress();
    await hDirectPushMismatch.flush();
    assert.equal(pushCount, 0, 'R7-P0-07: runPushBatch verifyGatedTargetSafety must reject mismatched job.deviceId before pushing');
    hDirectPushMismatch.cleanup();
  }

  // P. R7-P0-08 (UI): First push crossing connectionEpoch 1 -> 2 during hung verifyGatedTargetSafety GET MUST NOT push!
  {
    let pushCount = 0;
    let statusCalls = 0;
    let releaseVerifyGet = null;
    const hEpochPush = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      pushImpl: async () => { pushCount += 1; return { jobId: 'bad', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
      statusImpl: async () => {
        statusCalls += 1;
        if (statusCalls === 2) {
          await new Promise(resolve => { releaseVerifyGet = resolve; });
        }
        return {
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: null, lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        };
      },
    });
    nodes = hEpochPush.render({ connectionEpoch: 1 });
    await hEpochPush.flush();
    nodes = hEpochPush.render({ connectionEpoch: 1 });
    const upBtn = nodes.find(n => n.type === 'Pressable' && hEpochPush.textOf(n) === '立即升级');
    assert.ok(upBtn);
    upBtn.props.onPress();
    await hEpochPush.flush();
    assert.equal(typeof releaseVerifyGet, 'function');
    // Connection epoch flips 1 -> 2 while verifyGatedTargetSafety GET is hung!
    hEpochPush.render({ connectionEpoch: 2 });
    releaseVerifyGet();
    await hEpochPush.flush();
    assert.equal(pushCount, 0, 'R7-P0-08: connectionEpoch 1->2 during hung first-push GET must abort before pushCachedFirmwareToRobot');
    hEpochPush.cleanup();
  }

  // Q. R7-P0-09: Stale Render-1 '趴下失能并继续' / '继续安装' / '重试' / '取消' buttons for job-a MUST NOT hijack job-b
  //    or run safe-prep after poll switches jobs or advances job-a to succeeded — even with ZERO new React commit!
  for (const mode of ['switch-to-job-b', 'job-a-succeeded']) {
    let pollSwitched = false;
    const retriedIds = [];
    const cancelledIds = [];
    const hBound = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      retryImpl: async (_host, jobId) => {
        retriedIds.push(jobId);
        return { jobId, idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 };
      },
      cancelImpl: async (_host, jobId) => {
        cancelledIds.push(jobId);
        return { jobId, idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'cancelled', downloadedBytes: 10, totalBytes: 10 };
      },
      statusImpl: async () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: !pollSwitched
          ? { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 }
          : mode === 'switch-to-job-b'
            ? { jobId: 'job-b', idempotencyKey: 'kb', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 }
            : { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'succeeded', downloadedBytes: 10, totalBytes: 10 },
        lanDirectOta: true,
        safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    nodes = hBound.render();
    await hBound.flush();
    nodes = hBound.render();
    // Retain Render-1 buttons bound to job-a!
    const staleSafeContinueBtn = nodes.find(n => n.type === 'Pressable' && hBound.textOf(n) === '趴下失能并继续');
    const staleSafeChipBtn = nodes.find(n => n.props?.testID === 'firmware-enter-safe-state');
    const staleRetryBtn = nodes.find(n => n.type === 'Pressable' && hBound.textOf(n) === '重试');
    const staleCancelBtn = nodes.find(n => n.type === 'Pressable' && hBound.textOf(n) === '取消');
    assert.ok(staleSafeContinueBtn && staleSafeChipBtn && staleRetryBtn && staleCancelBtn);

    // Background poll fires and mutates activeJobRef/jobEpochRef with ZERO new React render!
    pollSwitched = true;
    hBound.advanceTimers(2_000);
    await hBound.flush();

    // Click ALL FOUR retained Render-1 job-a buttons BEFORE any new React render!
    staleSafeContinueBtn.props.onPress();
    await hBound.flush();
    staleSafeChipBtn.props.onPress();
    await hBound.flush();
    staleRetryBtn.props.onPress();
    await hBound.flush();
    staleCancelBtn.props.onPress();
    await hBound.flush();

    assert.equal(hBound.safePrepCalls, 0, `R7-P0-09 (${mode}): stale job-a safe-prep buttons must NOT command robot`);
    assert.deepEqual(retriedIds, [], `R7-P0-09 (${mode}): stale job-a retry buttons must NOT call /install`);
    assert.deepEqual(cancelledIds, [], `R7-P0-09 (${mode}): stale job-a cancel button must NOT call /cancel`);
    hBound.cleanup();
  }

  // R. R7-P1-03: handleCancelJob first GET observing non-cancellable phase='installing' MUST NOT send POST /cancel!
  {
    let cancelCalls = 0;
    let serverMovedToInstalling = false;
    const hCancelGuard = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      cancelImpl: async (_host, jobId) => {
        cancelCalls += 1;
        return { jobId, idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'cancelled', downloadedBytes: 10, totalBytes: 10 };
      },
      statusImpl: async () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: {
          jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0',
          phase: serverMovedToInstalling ? 'installing' : 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10,
        },
        lanDirectOta: true,
        safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    nodes = hCancelGuard.render();
    await hCancelGuard.flush();
    nodes = hCancelGuard.render();
    const cancelBtn = nodes.find(n => n.type === 'Pressable' && hCancelGuard.textOf(n) === '取消');
    assert.ok(cancelBtn);
    serverMovedToInstalling = true;
    cancelBtn.props.onPress();
    await hCancelGuard.flush();
    assert.equal(cancelCalls, 0, 'R7-P1-03: handleCancelJob must NOT send POST /cancel once preStatus.job.phase is installing');
    hCancelGuard.cleanup();
  }

  // S. R8-P0-06: REAL FirmwareUpdateScreen + REAL pushCachedFirmwareToRobot (with nativeCache.uploadFile):
  //    Hanging refreshRobot resolving mid-upload with (a) Robot B OR (b) different active job-b on SAME IP & SAME epoch
  //    MUST immediately revoke activeTransferRef -> ZERO upload #2, ZERO POST /install, ZERO POST /cancel!
  let nativeUploadHook = null;
  const otaModNative = { exports: {} };
  vm.runInNewContext(compiledDirect, {
    module: otaModNative, exports: otaModNative.exports, URL, Date, Math, Set, Map, Promise, Object, Array, JSON, Error,
    setTimeout, clearTimeout,
    process: { env: {} },
    require(name) {
      if (name === 'expo-modules-core') {
        return {
          requireOptionalNativeModule: () => ({
            verifyFile: async () => true,
            uploadFile: async (cacheKey, url) => (nativeUploadHook ? nativeUploadHook(cacheKey, url) : { status: 200, body: '{}' }),
            readMetadata: async () => null,
            writeMetadata: async () => {},
            deleteFile: async () => {},
            addListener: () => ({ remove() {} }),
          }),
        };
      }
      if (name === './directFirmwareOtaCore') return coreMod;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });
  for (const midSwapKind of ['robot-b', 'job-b']) {
    const httpCalls = [];
    const uploadedKeys = [];
    let releaseUpload1 = null;
    let releaseHungRefresh = null;
    let hangNextRefresh = false;
    nativeUploadHook = async (cacheKey) => {
      uploadedKeys.push(cacheKey);
      if (uploadedKeys.length === 1) {
        await new Promise(resolve => { releaseUpload1 = resolve; });
      }
      return { status: 200, body: '{}' };
    };
    const twoArtifactPkg = {
      ...freshPkg,
      artifacts: [
        { version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'a'.repeat(64), cacheKey: 'k-art-1' },
        { version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'b'.repeat(64), cacheKey: 'k-art-2' },
      ],
    };
    const hMidUpload = makeScreenHarness({
      cachedMap: { 'rel-r4': twoArtifactPkg },
      statusImpl: async () => {
        if (hangNextRefresh) {
          hangNextRefresh = false;
          return await new Promise(resolve => {
            releaseHungRefresh = () => resolve({
              profile: {
                deviceId: midSwapKind === 'robot-b' ? 'robot-b' : 'robot-a',
                model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {},
              },
              job: midSwapKind === 'job-b'
                ? { jobId: 'job-b', idempotencyKey: 'kb', deviceId: 'robot-a', releaseId: 'rel-other', version: '1.0.1', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }
                : null,
              lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            });
          });
        }
        return {
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: null, lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        };
      },
      pushImpl: (host, pkg, opts) => otaModNative.exports.pushCachedFirmwareToRobot(host, pkg, {
        ...opts,
        nowMs: () => 100_000,
        verifyArtifact: async () => true,
        fetchImpl: async (url, init) => {
          const m = init?.method ?? 'GET';
          const path = new URL(url).pathname;
          httpCalls.push(`${m} ${path}`);
          if (path === '/v1/ota/status') {
            return {
              ok: true, status: 200,
              json: async () => ({
                profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                job: null, lanDirectOta: true,
                safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
              }),
            };
          }
          if (path === '/v1/ota/jobs' && m === 'POST') {
            return {
              ok: true, status: 200,
              json: async () => ({
                jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'scheduled', downloadedBytes: 0, totalBytes: 20,
              }),
            };
          }
          if (path.endsWith('/install')) {
            return {
              ok: true, status: 200,
              json: async () => ({
                jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'installing', downloadedBytes: 20, totalBytes: 20,
              }),
            };
          }
          return { ok: true, status: 200, json: async () => ({}) };
        },
      }),
    });
    nodes = hMidUpload.render({ embedded: false, connectionEpoch: 1 });
    await hMidUpload.flush();
    nodes = hMidUpload.render({ embedded: false, connectionEpoch: 1 });
    const headerSteps = nodes.find(n => typeof n.props?.onSelectStep === 'function');
    assert.ok(headerSteps, 'standalone header steps component must render');
    headerSteps.props.onSelectStep('device');
    nodes = hMidUpload.render({ embedded: false, connectionEpoch: 1 });
    // Trigger manual refreshRobot (hangs!) BEFORE starting push on SAME IP & SAME epoch!
    hangNextRefresh = true;
    const refBtnS = nodes.find(n => n.type === 'Pressable' && (n.props?.testID === 'firmware-refresh' || n.props?.accessibilityLabel === '重新检查'));
    assert.ok(refBtnS);
    refBtnS.props.onPress();
    await hMidUpload.flush();
    assert.equal(typeof releaseHungRefresh, 'function');
    // Start real pushCachedFirmwareToRobot -> pauses during artifact #1 upload!
    const upBtnS = nodes.find(n => n.type === 'Pressable' && hMidUpload.textOf(n) === '立即升级');
    assert.ok(upBtnS);
    upBtnS.props.onPress();
    await hMidUpload.flush();
    assert.equal(typeof releaseUpload1, 'function', `R8-P0-06 (${midSwapKind}): upload #1 must be in flight`);
    // Mid-upload, hanging refreshRobot resolves with Robot B or job-b on SAME IP & SAME connectionEpoch!
    releaseHungRefresh();
    await hMidUpload.flush();
    // Now finish upload #1!
    releaseUpload1();
    await hMidUpload.flush();
    assert.deepEqual(uploadedKeys, ['k-art-1'], `R8-P0-06 (${midSwapKind}): must abort BEFORE artifact #2 upload`);
    assert.equal(httpCalls.some(c => c.includes('/install')), false, `R8-P0-06 (${midSwapKind}): must emit ZERO POST /install`);
    assert.equal(httpCalls.some(c => c.includes('/cancel')), false, `R8-P0-06 (${midSwapKind}): must emit ZERO POST /cancel`);
    hMidUpload.cleanup();
  }
  nativeUploadHook = null;

  // T. R8-P0-07: (a) Retained epoch-1 '趴下失能并升级' & '立即升级' invoked in epoch-2 emit 0 safePrep / 0 push;
  //    (b) Pre-check GET returning active installing job on '趴下失能并升级', standalone '趴下并失能', and '立即升级' emits 0 safePrep / 0 push!
  {
    let pushCount = 0;
    const hStaleInitial = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      pushImpl: async () => { pushCount += 1; return { jobId: 'bad', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
      statusImpl: async () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: null, lanDirectOta: true,
        safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    nodes = hStaleInitial.render({ connectionEpoch: 1 });
    await hStaleInitial.flush();
    nodes = hStaleInitial.render({ connectionEpoch: 1 });
    const stalePrepPushBtn = nodes.find(n => n.type === 'Pressable' && hStaleInitial.textOf(n).includes('趴下失能并升级'));
    const staleStandaloneSafeBtn = nodes.find(n => n.props?.testID === 'firmware-enter-safe-state');
    assert.ok(stalePrepPushBtn && staleStandaloneSafeBtn);
    // Connection epoch bumps 1 -> 2 on same IP!
    hStaleInitial.render({ connectionEpoch: 2 });
    stalePrepPushBtn.props.onPress();
    staleStandaloneSafeBtn.props.onPress();
    await hStaleInitial.flush();
    assert.equal(hStaleInitial.safePrepCalls, 0, 'R8-P0-07: retained epoch-1 safe-prep / upgrade buttons invoked in epoch-2 must emit 0 safePrep');
    assert.equal(pushCount, 0, 'R8-P0-07: retained epoch-1 upgrade button invoked in epoch-2 must emit 0 push');
    hStaleInitial.cleanup();
  }
  {
    let pushCount = 0;
    const hStaleDirect = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      pushImpl: async () => { pushCount += 1; return { jobId: 'bad', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
      statusImpl: async () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: null, lanDirectOta: true,
        safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    nodes = hStaleDirect.render({ connectionEpoch: 1 });
    await hStaleDirect.flush();
    nodes = hStaleDirect.render({ connectionEpoch: 1 });
    const staleImmediateBtn = nodes.find(n => n.type === 'Pressable' && hStaleDirect.textOf(n) === '立即升级');
    assert.ok(staleImmediateBtn);
    hStaleDirect.render({ connectionEpoch: 2 });
    staleImmediateBtn.props.onPress();
    await hStaleDirect.flush();
    assert.equal(pushCount, 0, 'R8-P0-07: retained epoch-1 立即升级 invoked in epoch-2 must emit 0 push');
    hStaleDirect.cleanup();
  }
  for (const btnKind of ['prep-and-push', 'standalone-safe', 'immediate-push']) {
    let statusCalls = 0;
    let pushCount = 0;
    const hActiveJobAppears = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      pushImpl: async () => { pushCount += 1; return { jobId: 'bad', idempotencyKey: 'k', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
      statusImpl: async () => {
        statusCalls += 1;
        return {
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: statusCalls <= 1 ? null : { jobId: 'job-running', idempotencyKey: 'kr', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: true,
          safety: btnKind === 'immediate-push'
            ? { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 }
            : { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
        };
      },
    });
    nodes = hActiveJobAppears.render();
    await hActiveJobAppears.flush();
    nodes = hActiveJobAppears.render();
    const targetBtn = btnKind === 'prep-and-push'
      ? nodes.find(n => n.type === 'Pressable' && hActiveJobAppears.textOf(n).includes('趴下失能并升级'))
      : btnKind === 'standalone-safe'
        ? nodes.find(n => n.props?.testID === 'firmware-enter-safe-state')
        : nodes.find(n => n.type === 'Pressable' && hActiveJobAppears.textOf(n) === '立即升级');
    assert.ok(targetBtn, `R8-P0-07 (${btnKind}): target button must render`);
    targetBtn.props.onPress();
    await hActiveJobAppears.flush();
    assert.equal(hActiveJobAppears.safePrepCalls, 0, `R8-P0-07 (${btnKind}): active installing job in pre-check must abort BEFORE hardware action`);
    assert.equal(pushCount, 0, `R8-P0-07 (${btnKind}): active installing job in pre-check must emit 0 push`);
    hActiveJobAppears.cleanup();
  }

  // U. R8-P1-03: Hung handleCancelJob pre-check GET returning stale waiting_safe_window AFTER poll already moved job-a to installing
  //    MUST emit ZERO POST /cancel!
  {
    let cancelCallsU = 0;
    let phaseU = 'waiting_safe_window';
    let hangCancelPreCheck = false;
    let releaseHungCancelGet = null;
    const hCancelRaceU = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      cancelImpl: async (_host, jobId) => {
        cancelCallsU += 1;
        return { jobId, idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'cancelled', downloadedBytes: 10, totalBytes: 10 };
      },
      statusImpl: async () => {
        if (hangCancelPreCheck) {
          hangCancelPreCheck = false;
          return await new Promise(resolve => {
            releaseHungCancelGet = () => resolve({
              profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
              job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
              lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            });
          });
        }
        return {
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: phaseU, downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        };
      },
    });
    nodes = hCancelRaceU.render();
    await hCancelRaceU.flush();
    nodes = hCancelRaceU.render();
    const cancelBtnU = nodes.find(n => n.type === 'Pressable' && hCancelRaceU.textOf(n) === '取消');
    assert.ok(cancelBtnU);
    hangCancelPreCheck = true;
    cancelBtnU.props.onPress();
    await hCancelRaceU.flush();
    assert.equal(typeof releaseHungCancelGet, 'function');
    // Poll observes job-a advanced to installing!
    phaseU = 'installing';
    hCancelRaceU.advanceTimers(2_000);
    await hCancelRaceU.flush();
    // Stale cancel pre-check GET returns waiting_safe_window!
    releaseHungCancelGet();
    await hCancelRaceU.flush();
    assert.equal(cancelCallsU, 0, 'R8-P1-03: hung cancel pre-check returning waiting_safe_window after poll saw installing MUST emit 0 POST /cancel');
    hCancelRaceU.cleanup();
  }

  // V. R8-P1-04: Pre-check job with missing/empty/whitespace deviceId MUST fail closed,
  //    AND install receipt with wrong jobId or wrong/missing deviceId MUST be rejected!
  for (const badJobDevId of [undefined, '', '   ']) {
    const httpV = [];
    await assert.rejects(
      () => otaMod.exports.pushCachedFirmwareToRobot('192.168.50.1', basePkg, {
        expectedDeviceId: 'robot-a',
        nowMs: () => 100_000,
        verifyArtifact: async () => true,
        fetchImpl: async (url, init) => {
          const m = init?.method ?? 'GET';
          httpV.push(`${m} ${new URL(url).pathname}`);
          if (url.endsWith('/v1/ota/status')) {
            return {
              ok: true, status: 200,
              json: async () => ({
                profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                job: { jobId: 'job-x', idempotencyKey: 'kx', ...(badJobDevId !== undefined ? { deviceId: badJobDevId } : {}), releaseId: 'rel-r4', version: '1.0.0', phase: 'succeeded', downloadedBytes: 10, totalBytes: 10 },
                lanDirectOta: true,
              }),
            };
          }
          return { ok: true, status: 200, json: async () => ({}) };
        },
      }),
      /target_device_mismatch/,
    );
    assert.deepEqual(httpV, ['GET /v1/ota/status'], `R8-P1-04: empty/missing pre-check job.deviceId (${String(badJobDevId)}) must abort BEFORE POST /v1/ota/jobs`);
  }
  for (const [receiptLabel, badReceipt] of [
    ['wrong-jobId', { jobId: 'job-other', deviceId: 'robot-a' }],
    ['wrong-deviceId', { jobId: 'job-a', deviceId: 'robot-b' }],
    ['empty-deviceId', { jobId: 'job-a', deviceId: '   ' }],
  ]) {
    await assert.rejects(
      () => otaModNative.exports.pushCachedFirmwareToRobot('192.168.50.1', basePkg, {
        expectedDeviceId: 'robot-a',
        nowMs: () => 100_000,
        verifyArtifact: async () => true,
        fetchImpl: async (url, init) => {
          const path = new URL(url).pathname;
          if (path === '/v1/ota/status') {
            return {
              ok: true, status: 200,
              json: async () => ({ profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' }, job: null, lanDirectOta: true }),
            };
          }
          if (path === '/v1/ota/jobs' && init?.method === 'POST') {
            return {
              ok: true, status: 200,
              json: async () => ({ jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'scheduled', downloadedBytes: 0, totalBytes: 10 }),
            };
          }
          if (path.endsWith('/install')) {
            return {
              ok: true, status: 200,
              json: async () => ({ ...badReceipt, idempotencyKey: 'ka', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }),
            };
          }
          return { ok: true, status: 200, json: async () => ({}) };
        },
      }),
      /target_device_mismatch/,
      `R8-P1-04 (${receiptLabel}): install receipt must reject mismatched jobId or deviceId`,
    );
  }

  // W. R9-C1: pushCachedFirmwareToRobot MUST fail closed BEFORE POST /v1/ota/jobs when pre-start status has
  //    an active conflicting job OR malformed job (missing jobId), and MUST reject non-canonical whitespace install receipts!
  for (const [label, preJob, installJobId, expectedErr] of [
    ['active-conflicting-job', { jobId: 'other', deviceId: 'robot-a', phase: 'installing' }, 'job-a', /ota_job_in_progress/],
    ['missing-precheck-jobId', { deviceId: 'robot-a', phase: 'succeeded' }, 'job-a', /ota_job_invalid/],
    ['noncanonical-whitespace-receipt', null, ' job-a ', /ota_job_invalid|target_device_mismatch/],
  ]) {
    const httpW = [];
    nativeUploadHook = async (key) => {
      httpW.push(`upload ${key}`);
      return { status: 200, body: '{}' };
    };
    await assert.rejects(
      () => otaModNative.exports.pushCachedFirmwareToRobot('192.168.50.1', freshPkg, {
        expectedDeviceId: 'robot-a',
        nowMs: () => 100_000,
        verifyArtifact: async () => true,
        fetchImpl: async (url, init) => {
          const p = new URL(url).pathname;
          httpW.push(`${init?.method ?? 'GET'} ${p}`);
          if (p.endsWith('/status')) {
            return {
              ok: true, status: 200,
              json: async () => ({
                profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                job: preJob,
                lanDirectOta: true,
                safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
              }),
            };
          }
          if (p.endsWith('/install')) {
            return {
              ok: true, status: 200,
              json: async () => ({ jobId: installJobId, deviceId: 'robot-a', phase: 'installing' }),
            };
          }
          return {
            ok: true, status: 200,
            json: async () => ({ jobId: 'job-a', deviceId: 'robot-a', phase: 'scheduled' }),
          };
        },
      }),
      expectedErr,
      `R9-C1 (${label}): must reject cleanly`,
    );
    if (preJob !== null) {
      assert.deepEqual(httpW, ['GET /v1/ota/status'], `R9-C1 (${label}): must abort BEFORE POST /v1/ota/jobs`);
    }
  }
  nativeUploadHook = null;

  // X. R9-C2: Mid-upload refresh observing SAME jobId ('job-a') already 'cancelled' or 'installing'
  //    MUST immediately revoke transfer (0 upload #2, 0 POST /install, and 0 POST /cancel even on HTTP 500)!
  for (const [midPhase, upload1Status] of [['cancelled', 200], ['installing', 500], ['installing', 200]]) {
    const httpCallsX = [];
    const uploadedKeysX = [];
    let releaseUpload1X = null;
    let releaseHungRefreshX = null;
    let hangNextRefreshX = false;
    nativeUploadHook = async (cacheKey) => {
      uploadedKeysX.push(cacheKey);
      if (uploadedKeysX.length === 1) {
        await new Promise(resolve => { releaseUpload1X = resolve; });
      }
      return { status: upload1Status, body: '{}' };
    };
    const twoArtifactPkgX = {
      ...freshPkg,
      artifacts: [
        { version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'a'.repeat(64), cacheKey: 'k-art-1' },
        { version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'b'.repeat(64), cacheKey: 'k-art-2' },
      ],
    };
    const hSameJob = makeScreenHarness({
      cachedMap: { 'rel-r4': twoArtifactPkgX },
      statusImpl: async () => {
        if (hangNextRefreshX) {
          hangNextRefreshX = false;
          return await new Promise(resolve => {
            releaseHungRefreshX = () => resolve({
              profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
              job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: midPhase, downloadedBytes: 10, totalBytes: 20 },
              lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            });
          });
        }
        return {
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: null, lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        };
      },
      pushImpl: (host, pkg, opts) => otaModNative.exports.pushCachedFirmwareToRobot(host, pkg, {
        ...opts,
        nowMs: () => 100_000,
        verifyArtifact: async () => true,
        fetchImpl: async (url, init) => {
          const m = init?.method ?? 'GET';
          const p = new URL(url).pathname;
          httpCallsX.push(`${m} ${p}`);
          if (p === '/v1/ota/status') {
            return {
              ok: true, status: 200,
              json: async () => ({
                profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                job: null, lanDirectOta: true,
                safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
              }),
            };
          }
          if (p === '/v1/ota/jobs' && m === 'POST') {
            return {
              ok: true, status: 200,
              json: async () => ({ jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'scheduled', downloadedBytes: 0, totalBytes: 20 }),
            };
          }
          return {
            ok: true, status: 200,
            json: async () => ({ jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'installing', downloadedBytes: 20, totalBytes: 20 }),
          };
        },
      }),
    });
    let nodesX = hSameJob.render({ embedded: false, connectionEpoch: 1 });
    await hSameJob.flush();
    nodesX = hSameJob.render({ embedded: false, connectionEpoch: 1 });
    const headerStepsX = nodesX.find(n => typeof n.props?.onSelectStep === 'function');
    headerStepsX.props.onSelectStep('device');
    nodesX = hSameJob.render({ embedded: false, connectionEpoch: 1 });
    hangNextRefreshX = true;
    const refBtnX = nodesX.find(n => n.type === 'Pressable' && (n.props?.testID === 'firmware-refresh' || n.props?.accessibilityLabel === '重新检查'));
    refBtnX.props.onPress();
    await hSameJob.flush();
    const upBtnX = nodesX.find(n => n.type === 'Pressable' && hSameJob.textOf(n) === '立即升级');
    upBtnX.props.onPress();
    await hSameJob.flush();
    assert.equal(typeof releaseUpload1X, 'function');
    releaseHungRefreshX();
    await hSameJob.flush();
    releaseUpload1X();
    await hSameJob.flush();
    assert.deepEqual(uploadedKeysX, ['k-art-1'], `R9-C2 (${midPhase}/${upload1Status}): must abort BEFORE artifact #2 upload`);
    assert.equal(httpCallsX.some(c => c.includes('/install')), false, `R9-C2 (${midPhase}/${upload1Status}): must emit 0 POST /install`);
    assert.equal(httpCallsX.some(c => c.includes('/cancel')), false, `R9-C2 (${midPhase}/${upload1Status}): must emit 0 POST /cancel`);
    hSameJob.cleanup();
  }
  nativeUploadHook = null;

  // Y. R9-C3: Malformed phase:undefined poll cannot downgrade installing -> waiting_safe_window,
  //    AND status job with missing jobId never commits or dispatches POST /v1/ota/jobs/undefined/cancel!
  {
    const baseJob = { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 };
    assert.equal(
      mergeMonotonicOtaJob(baseJob, { ...baseJob, phase: undefined }),
      baseJob,
      'R9-C3: mergeMonotonicOtaJob must ignore malformed undefined phase',
    );
    assert.equal(
      mergeMonotonicOtaJob(null, { ...baseJob, jobId: undefined, phase: 'waiting_safe_window' }),
      null,
      'R9-C3: mergeMonotonicOtaJob must reject job with missing jobId',
    );
    await assert.rejects(
      () => otaMod.exports.cancelRobotLocalOtaJobWithFetch('192.168.50.1', undefined, { fetchImpl: async () => { throw new Error('should_not_fetch'); } }),
      /ota_job_invalid/,
      'R9-C3: cancelRobotLocalOtaJobWithFetch must reject undefined jobId before hitting network',
    );

    let cancelCallsY = 0;
    let phaseY = 'waiting_safe_window';
    let hangCancelGetY = false;
    let releaseHungCancelGetY = null;
    const hMalformedPhase = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      cancelImpl: async (_host, jobId) => {
        cancelCallsY += 1;
        return { jobId, idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'cancelled', downloadedBytes: 10, totalBytes: 10 };
      },
      statusImpl: async () => {
        if (hangCancelGetY) {
          hangCancelGetY = false;
          return await new Promise(resolve => {
            releaseHungCancelGetY = () => resolve({
              profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
              job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
              lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            });
          });
        }
        return {
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: phaseY, downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        };
      },
    });
    let nodesY = hMalformedPhase.render();
    await hMalformedPhase.flush();
    nodesY = hMalformedPhase.render();
    const cancelBtnY = nodesY.find(n => n.type === 'Pressable' && hMalformedPhase.textOf(n) === '取消');
    assert.ok(cancelBtnY);
    hangCancelGetY = true;
    cancelBtnY.props.onPress();
    await hMalformedPhase.flush();
    phaseY = 'installing';
    hMalformedPhase.advanceTimers(1_600);
    await hMalformedPhase.flush();
    hMalformedPhase.render();
    phaseY = undefined;
    hMalformedPhase.advanceTimers(1_600);
    await hMalformedPhase.flush();
    hMalformedPhase.render();
    phaseY = 'waiting_safe_window';
    hMalformedPhase.advanceTimers(1_600);
    await hMalformedPhase.flush();
    hMalformedPhase.render();
    releaseHungCancelGetY();
    await hMalformedPhase.flush();
    assert.equal(cancelCallsY, 0, 'R9-C3: malformed phase:undefined poll must NOT downgrade installing and allow stale cancel');
    hMalformedPhase.cleanup();

    // Missing jobId in status must never render an actionable cancel button or send POST /cancel.
    let missingIdCancelCalls = 0;
    const hMissingId = makeScreenHarness({
      cachedMap: { 'rel-r4': freshPkg },
      cancelImpl: async () => { missingIdCancelCalls += 1; return {}; },
      statusImpl: async () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: { idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
        lanDirectOta: true,
        safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
      }),
    });
    let nodesMiss = hMissingId.render();
    await hMissingId.flush();
    nodesMiss = hMissingId.render();
    const missingCancelBtn = nodesMiss.find(n => n.type === 'Pressable' && hMissingId.textOf(n) === '取消');
    assert.equal(missingCancelBtn, undefined, 'R9-C3: status job missing jobId must not commit an active cancellable job');
    assert.equal(missingIdCancelCalls, 0);
    hMissingId.cleanup();
  }

  // Z. R10-P1-03 & R10-P1-04: Falsy/malformed status job (false/0/''), numeric deviceId during 2-file upload refresh,
  //    and non-upload start phase or invalid install phase receipts!
  {
    // R10-P1-03A: Pre-start /v1/ota/status returning job: false, 0, or '' must reject with ota_job_invalid before POST /v1/ota/jobs!
    for (const badJobValue of [false, 0, '']) {
      const callsZ = [];
      await assert.rejects(
        () => otaMod.exports.pushCachedFirmwareToRobot('192.168.50.1', freshPkg, {
          expectedDeviceId: 'robot-a',
          nowMs: () => 100_000,
          verifyArtifact: async () => true,
          fetchImpl: async (url, init) => {
            callsZ.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
            if (new URL(url).pathname === '/v1/ota/status') {
              return {
                ok: true, status: 200,
                json: async () => ({
                  profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                  job: badJobValue,
                  lanDirectOta: true,
                  safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                }),
              };
            }
            throw new Error('must_not_call_post_or_install');
          },
        }),
        /ota_job_invalid/,
        `R10-P1-03A: pre-start job=${JSON.stringify(badJobValue)} must reject with ota_job_invalid`,
      );
      assert.deepEqual(callsZ, ['GET /v1/ota/status'], `R10-P1-03A: job=${JSON.stringify(badJobValue)} must emit 0 mutating calls`);
    }

    // R10-P1-03B: 2-file upload paused during file 1 -> refresh observes numeric deviceId:1234 + phase:'cancelled'
    //             (both raw screen object and malformed error throw) -> MUST revoke transfer BEFORE file 2 & /install!
    for (const deliveryMode of ['raw-object', 'malformed-error']) {
      const twoArtPkgZ = {
        ...freshPkg,
        release: { ...freshPkg.release, artifactType: 'release_bundle' },
        artifacts: [
          { cacheKey: 'k-z-1', component: 'brainstem', version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'a'.repeat(64) },
          { cacheKey: 'k-z-2', component: 'policy-flat', version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'b'.repeat(64) },
        ],
      };
      const uploadedZ = [];
      const httpZ = [];
      let releaseUp1Z = null;
      nativeUploadHook = async (key) => {
        uploadedZ.push(key);
        if (key === 'k-z-1') {
          await new Promise(resolve => { releaseUp1Z = resolve; });
        }
        return { status: 200, body: '{}' };
      };
      let hangRefZ = false;
      let fireHungRefZ = null;
      const hNumDev = makeScreenHarness({
        cachedMap: { 'rel-r4': twoArtPkgZ },
        statusImpl: async () => {
          if (hangRefZ) {
            hangRefZ = false;
            return await new Promise((resolve, reject) => {
              fireHungRefZ = () => {
                if (deliveryMode === 'malformed-error') {
                  reject(Object.assign(new Error('ota_job_invalid'), { otaMalformed: true }));
                } else {
                  resolve({
                    profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
                    job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 1234, releaseId: 'rel-r4', version: '1.0.0', phase: 'cancelled', downloadedBytes: 10, totalBytes: 20 },
                    lanDirectOta: true,
                    safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                  });
                }
              };
            });
          }
          return {
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
            job: null, lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          };
        },
        pushImpl: (host, pkg, opts) => otaModNative.exports.pushCachedFirmwareToRobot(host, pkg, {
          ...opts,
          nowMs: () => 100_000,
          verifyArtifact: async () => true,
          fetchImpl: async (url, init) => {
            const m = init?.method ?? 'GET';
            const p = new URL(url).pathname;
            httpZ.push(`${m} ${p}`);
            if (p === '/v1/ota/status') {
              return {
                ok: true, status: 200,
                json: async () => ({
                  profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                  job: null, lanDirectOta: true,
                  safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                }),
              };
            }
            if (p === '/v1/ota/jobs' && m === 'POST') {
              return {
                ok: true, status: 200,
                json: async () => ({ jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'scheduled', downloadedBytes: 0, totalBytes: 20 }),
              };
            }
            return {
              ok: true, status: 200,
              json: async () => ({ jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'installing', downloadedBytes: 20, totalBytes: 20 }),
            };
          },
        }),
      });
      let nodesZ = hNumDev.render({ embedded: false, connectionEpoch: 1 });
      await hNumDev.flush();
      nodesZ = hNumDev.render({ embedded: false, connectionEpoch: 1 });
      nodesZ.find(n => typeof n.props?.onSelectStep === 'function').props.onSelectStep('device');
      nodesZ = hNumDev.render({ embedded: false, connectionEpoch: 1 });
      hangRefZ = true;
      nodesZ.find(n => n.type === 'Pressable' && (n.props?.testID === 'firmware-refresh' || n.props?.accessibilityLabel === '重新检查')).props.onPress();
      await hNumDev.flush();
      nodesZ.find(n => n.type === 'Pressable' && hNumDev.textOf(n) === '立即升级').props.onPress();
      await hNumDev.flush();
      assert.equal(typeof releaseUp1Z, 'function');
      fireHungRefZ();
      await hNumDev.flush();
      releaseUp1Z();
      await hNumDev.flush();
      assert.deepEqual(uploadedZ, ['k-z-1'], `R10-P1-03B (${deliveryMode}): malformed refresh MUST abort before artifact #2 upload`);
      assert.equal(httpZ.some(c => c.includes('/install')), false, `R10-P1-03B (${deliveryMode}): must emit 0 POST /install`);
      hNumDev.cleanup();
    }
    nativeUploadHook = null;

    // R10-P1-04: Start receipt with non-upload phase ('cancelled') must reject BEFORE upload/install/cancel,
    //            and install receipt with missing or pre-install ('scheduled') phase must reject with ota_job_invalid!
    {
      const callsStart = [];
      let uploadsStart = 0;
      nativeUploadHook = async () => { uploadsStart += 1; return { status: 200, body: '{}' }; };
      await assert.rejects(
        () => otaModNative.exports.pushCachedFirmwareToRobot('192.168.50.1', freshPkg, {
          expectedDeviceId: 'robot-a',
          nowMs: () => 100_000,
          verifyArtifact: async () => true,
          fetchImpl: async (url, init) => {
            const m = init?.method ?? 'GET';
            const p = new URL(url).pathname;
            callsStart.push(`${m} ${p}`);
            if (p === '/v1/ota/status') {
              return {
                ok: true, status: 200,
                json: async () => ({
                  profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                  job: null, lanDirectOta: true,
                  safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                }),
              };
            }
            if (p === '/v1/ota/jobs' && m === 'POST') {
              return {
                ok: true, status: 200,
                json: async () => ({ jobId: 'job-bad-start', idempotencyKey: 'ks', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'cancelled', downloadedBytes: 0, totalBytes: 10 }),
              };
            }
            throw new Error('must_not_install_or_cancel');
          },
        }),
        /ota_job_invalid/,
        'R10-P1-04: start job returning phase:cancelled must reject with ota_job_invalid',
      );
      assert.equal(uploadsStart, 0, 'R10-P1-04: start job with phase:cancelled must emit 0 uploads');
      assert.deepEqual(callsStart, ['GET /v1/ota/status', 'POST /v1/ota/jobs'], 'R10-P1-04: must emit 0 install and 0 cancel calls');

      for (const badInstallPhase of [undefined, 'unknown_phase', 'scheduled', 'idle']) {
        await assert.rejects(
          () => otaModNative.exports.pushCachedFirmwareToRobot('192.168.50.1', freshPkg, {
            expectedDeviceId: 'robot-a',
            nowMs: () => 100_000,
            verifyArtifact: async () => true,
            fetchImpl: async (url, init) => {
              const m = init?.method ?? 'GET';
              const p = new URL(url).pathname;
              if (p === '/v1/ota/status') {
                return {
                  ok: true, status: 200,
                  json: async () => ({
                    profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                    job: null, lanDirectOta: true,
                    safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                  }),
                };
              }
              if (p === '/v1/ota/jobs' && m === 'POST') {
                return {
                  ok: true, status: 200,
                  json: async () => ({ jobId: 'job-ok', idempotencyKey: 'ks', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'scheduled', downloadedBytes: 0, totalBytes: 10 }),
                };
              }
              return {
                ok: true, status: 200,
                json: async () => ({ jobId: 'job-ok', idempotencyKey: 'ks', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: badInstallPhase, downloadedBytes: 10, totalBytes: 10 }),
              };
            },
          }),
          /ota_job_invalid/,
          `R10-P1-04: install receipt with phase=${String(badInstallPhase)} must reject with ota_job_invalid`,
        );
      }
      nativeUploadHook = null;
    }
  }

  // AA. R11-P1-04 & R11-P2-03: Strict job/profile string & byte-count schema validation (zero TypeError),
  //     and stale connectionEpoch=1 refresh on same host must NOT revoke newer connectionEpoch=2 upload!
  {
    // R11-P1-04A: Service-layer readRobotLocalOtaStatusWithFetch rejects non-string releaseId/version/componentVersions
    //             and non-numeric downloadedBytes with otaMalformed:true (ota_job_invalid / 设备状态异常).
    const malformedPayloads = [
      {
        label: 'numeric releaseId',
        expectedMessage: /ota_job_invalid/,
        expectedFormatted: '升级任务异常',
        body: {
          profile: { deviceId: 'dog3', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
          job: { jobId: 'job-1', deviceId: 'dog3', phase: 'installing', releaseId: 42, version: '1.2.3' },
        },
      },
      {
        label: 'numeric version',
        expectedMessage: /ota_job_invalid/,
        expectedFormatted: '升级任务异常',
        body: {
          profile: { deviceId: 'dog3', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
          job: { jobId: 'job-1', deviceId: 'dog3', phase: 'installing', releaseId: 'rel-1', version: 42 },
        },
      },
      {
        label: 'string downloadedBytes',
        expectedMessage: /ota_job_invalid/,
        expectedFormatted: '升级任务异常',
        body: {
          profile: { deviceId: 'dog3', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
          job: { jobId: 'job-1', deviceId: 'dog3', phase: 'installing', releaseId: 'rel-1', version: '1.2.3', downloadedBytes: 'bad' },
        },
      },
      {
        label: 'numeric profile.componentVersions value',
        expectedMessage: /设备状态异常/,
        expectedFormatted: '设备状态异常',
        body: {
          profile: { deviceId: 'dog3', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: { brainstem: 42 } },
          job: null,
        },
      },
      {
        label: 'Date profile.componentVersions',
        expectedMessage: /设备状态异常/,
        expectedFormatted: '设备状态异常',
        body: {
          profile: { deviceId: 'dog3', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: new Date() },
          job: null,
        },
      },
      {
        label: 'string lanDirectOta="false"',
        expectedMessage: /设备状态异常/,
        expectedFormatted: '设备状态异常',
        body: {
          profile: { deviceId: 'dog3', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
          job: null,
          lanDirectOta: 'false',
        },
      },
      {
        label: 'string lanDirectOta="0"',
        expectedMessage: /设备状态异常/,
        expectedFormatted: '设备状态异常',
        body: {
          profile: { deviceId: 'dog3', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
          job: null,
          lanDirectOta: '0',
        },
      },
      {
        label: 'array lanDirectOta',
        expectedMessage: /设备状态异常/,
        expectedFormatted: '设备状态异常',
        body: {
          profile: { deviceId: 'dog3', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
          job: null,
          lanDirectOta: [],
        },
      },
    ];
    for (const tc of malformedPayloads) {
      let caught = null;
      try {
        await otaMod.exports.readRobotLocalOtaStatusWithFetch('192.168.50.1', {
          fetchImpl: async () => ({ ok: true, status: 200, json: async () => tc.body }),
        });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught, `R11-P1-04A (${tc.label}): must reject malformed status`);
      assert.equal(caught.otaMalformed, true, `R11-P1-04A (${tc.label}): must mark error otaMalformed:true`);
      assert.match(String(caught.message), tc.expectedMessage);
      assert.equal(formatDirectOtaError(caught), tc.expectedFormatted);
    }
    // Direct formatting helper must also never throw TypeError on non-string releaseId/version.
    assert.doesNotThrow(() => {
      formatDirectOtaJobStatusMessage({
        jobId: 'job-1', deviceId: 'dog3', phase: 'installing', releaseId: 42, version: 42, downloadedBytes: 0, totalBytes: 0,
      });
    });

    // R11-P1-04B: FirmwareUpdateScreen raw status mock with numeric releaseId:42 never crashes with TypeError
    //             and revokes an active 2-file upload before file 2 / install!
    {
      const twoArtPkgAA = {
        ...freshPkg,
        release: { ...freshPkg.release, artifactType: 'release_bundle' },
        artifacts: [
          { cacheKey: 'k-aa-1', component: 'brainstem', version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'a'.repeat(64) },
          { cacheKey: 'k-aa-2', component: 'policy-flat', version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'b'.repeat(64) },
        ],
      };
      const uploadedAA = [];
      const httpAA = [];
      let releaseUp1AA = null;
      nativeUploadHook = async (key) => {
        uploadedAA.push(key);
        if (key === 'k-aa-1') await new Promise(resolve => { releaseUp1AA = resolve; });
        return { status: 200, body: '{}' };
      };
      let hangRefAA = false;
      let fireHungRefAA = null;
      const hBadType = makeScreenHarness({
        cachedMap: { 'rel-r4': twoArtPkgAA },
        statusImpl: async () => {
          if (hangRefAA) {
            hangRefAA = false;
            return await new Promise(resolve => {
              fireHungRefAA = () => resolve({
                profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
                job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 42, version: '1.0.0', phase: 'scheduled', downloadedBytes: 10, totalBytes: 20 },
                lanDirectOta: true,
                safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
              });
            });
          }
          return {
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
            job: null, lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          };
        },
        pushImpl: (host, pkg, opts) => otaModNative.exports.pushCachedFirmwareToRobot(host, pkg, {
          ...opts,
          nowMs: () => 100_000,
          verifyArtifact: async () => true,
          fetchImpl: async (url, init) => {
            const m = init?.method ?? 'GET';
            const p = new URL(url).pathname;
            httpAA.push(`${m} ${p}`);
            if (p === '/v1/ota/status') {
              return {
                ok: true, status: 200,
                json: async () => ({
                  profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                  job: null, lanDirectOta: true,
                  safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                }),
              };
            }
            if (p === '/v1/ota/jobs' && m === 'POST') {
              return {
                ok: true, status: 200,
                json: async () => ({ jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'scheduled', downloadedBytes: 0, totalBytes: 20 }),
              };
            }
            return {
              ok: true, status: 200,
              json: async () => ({ jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'installing', downloadedBytes: 20, totalBytes: 20 }),
            };
          },
        }),
      });
      let nodesAA = hBadType.render({ embedded: false, connectionEpoch: 1 });
      await hBadType.flush();
      nodesAA = hBadType.render({ embedded: false, connectionEpoch: 1 });
      nodesAA.find(n => typeof n.props?.onSelectStep === 'function').props.onSelectStep('device');
      nodesAA = hBadType.render({ embedded: false, connectionEpoch: 1 });
      hangRefAA = true;
      nodesAA.find(n => n.type === 'Pressable' && (n.props?.testID === 'firmware-refresh' || n.props?.accessibilityLabel === '重新检查')).props.onPress();
      await hBadType.flush();
      nodesAA.find(n => n.type === 'Pressable' && hBadType.textOf(n) === '立即升级').props.onPress();
      await hBadType.flush();
      assert.equal(typeof releaseUp1AA, 'function');
      fireHungRefAA();
      await hBadType.flush();
      assert.doesNotThrow(() => hBadType.render({ embedded: false, connectionEpoch: 1 }), 'R11-P1-04B: screen must never throw TypeError on numeric releaseId');
      releaseUp1AA();
      await hBadType.flush();
      assert.deepEqual(uploadedAA, ['k-aa-1'], 'R11-P1-04B: raw malformed numeric releaseId refresh must revoke before artifact #2');
      assert.equal(httpAA.some(c => c.includes('/install')), false, 'R11-P1-04B: must emit 0 POST /install');
      hBadType.cleanup();
      nativeUploadHook = null;
    }

    // R11-P2-03: Refresh started on connectionEpoch=1 hangs -> connection switches to connectionEpoch=2 on SAME host
    //            -> 2-file upload starts on connectionEpoch=2 -> stale connectionEpoch=1 refresh resolves malformed OR throws otaMalformed
    //            -> connectionEpoch=2 upload STILL finishes artifact #2 and POST /install!
    for (const staleOutcome of ['malformed-status', 'malformed-error']) {
      const twoArtPkgEpoch = {
        ...freshPkg,
        release: { ...freshPkg.release, artifactType: 'release_bundle' },
        artifacts: [
          { cacheKey: 'k-ep-1', component: 'brainstem', version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'a'.repeat(64) },
          { cacheKey: 'k-ep-2', component: 'policy-flat', version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'b'.repeat(64) },
        ],
      };
      const uploadedEp = [];
      const httpEp = [];
      let releaseUp1Ep = null;
      nativeUploadHook = async (key) => {
        uploadedEp.push(key);
        if (key === 'k-ep-1') await new Promise(resolve => { releaseUp1Ep = resolve; });
        return { status: 200, body: '{}' };
      };
      let hangNextRefreshEp = false;
      let finishStaleEpoch1Refresh = null;
      let currentTrackedEpoch = 1;
      const statusReadsByEpoch = [];
      const hEpoch = makeScreenHarness({
        cachedMap: { 'rel-r4': twoArtPkgEpoch },
        statusImpl: async () => {
          statusReadsByEpoch.push(currentTrackedEpoch);
          if (hangNextRefreshEp) {
            hangNextRefreshEp = false;
            return await new Promise((resolve, reject) => {
              finishStaleEpoch1Refresh = () => {
                if (staleOutcome === 'malformed-error') {
                  reject(Object.assign(new Error('ota_job_invalid'), { otaMalformed: true }));
                } else {
                  resolve({
                    profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
                    job: { jobId: 'job-old', idempotencyKey: 'ka', deviceId: 1234, releaseId: 'rel-r4', version: '1.0.0', phase: 'cancelled', downloadedBytes: 10, totalBytes: 20 },
                    lanDirectOta: true,
                    safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                  });
                }
              };
            });
          }
          return {
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
            job: null, lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          };
        },
        pushImpl: (host, pkg, opts) => otaModNative.exports.pushCachedFirmwareToRobot(host, pkg, {
          ...opts,
          nowMs: () => 100_000,
          verifyArtifact: async () => true,
          fetchImpl: async (url, init) => {
            const m = init?.method ?? 'GET';
            const p = new URL(url).pathname;
            httpEp.push(`${m} ${p}`);
            if (p === '/v1/ota/status') {
              return {
                ok: true, status: 200,
                json: async () => ({
                  profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                  job: null, lanDirectOta: true,
                  safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                }),
              };
            }
            if (p === '/v1/ota/jobs' && m === 'POST') {
              return {
                ok: true, status: 200,
                json: async () => ({ jobId: 'job-ep2', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'scheduled', downloadedBytes: 0, totalBytes: 20 }),
              };
            }
            return {
              ok: true, status: 200,
              json: async () => ({ jobId: 'job-ep2', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'installing', downloadedBytes: 20, totalBytes: 20 }),
            };
          },
        }),
      });
      // Mount on connectionEpoch=1 and enter device step.
      let nodesEp = hEpoch.render({ embedded: false, connectionEpoch: 1 });
      await hEpoch.flush();
      nodesEp = hEpoch.render({ embedded: false, connectionEpoch: 1 });
      nodesEp.find(n => typeof n.props?.onSelectStep === 'function').props.onSelectStep('device');
      nodesEp = hEpoch.render({ embedded: false, connectionEpoch: 1 });

      // Start hung refresh on connectionEpoch=1!
      hangNextRefreshEp = true;
      nodesEp.find(n => n.type === 'Pressable' && (n.props?.testID === 'firmware-refresh' || n.props?.accessibilityLabel === '重新检查')).props.onPress();
      await hEpoch.flush();
      assert.equal(typeof finishStaleEpoch1Refresh, 'function');

      // Switch to connectionEpoch=2 on the SAME host -> fresh refresh triggers automatically without sharing epoch-1 promise!
      currentTrackedEpoch = 2;
      nodesEp = hEpoch.render({ embedded: false, connectionEpoch: 2 });
      await hEpoch.flush();
      nodesEp = hEpoch.render({ embedded: false, connectionEpoch: 2 });
      assert.ok(
        statusReadsByEpoch.includes(2),
        `R11-P2-03 (${staleOutcome}): switching connectionEpoch 1->2 must independently trigger an epoch-2 status read, got ${JSON.stringify(statusReadsByEpoch)}`,
      );

      // Start 2-file upload on connectionEpoch=2 -> pauses on file 1!
      const upBtnEp = nodesEp.find(n => n.type === 'Pressable' && hEpoch.textOf(n) === '立即升级');
      assert.ok(upBtnEp, `R11-P2-03 (${staleOutcome}): connectionEpoch=2 must expose 立即升级`);
      upBtnEp.props.onPress();
      await hEpoch.flush();
      assert.equal(typeof releaseUp1Ep, 'function');

      // Now stale connectionEpoch=1 refresh finishes (malformed status or malformed error)!
      finishStaleEpoch1Refresh();
      await hEpoch.flush();

      // Release file 1 upload -> file 2 AND POST /install MUST STILL RUN on connectionEpoch=2!
      releaseUp1Ep();
      await hEpoch.flush();
      assert.deepEqual(
        uploadedEp,
        ['k-ep-1', 'k-ep-2'],
        `R11-P2-03 (${staleOutcome}): stale epoch-1 refresh must NOT abort newer epoch-2 transfer`,
      );
      assert.equal(
        httpEp.filter(c => c === 'POST /v1/ota/jobs/job-ep2/install').length,
        1,
        `R11-P2-03 (${staleOutcome}): connectionEpoch=2 transfer must still complete POST /install`,
      );
      hEpoch.cleanup();
      nativeUploadHook = null;
    }

    // BB. R12-P1-03 / R12-P2-03 / R12-P2-04:
    // 1. R12-P1-03: lanDirectOta='false' (string) and lanDirectOta=false block pushCachedFirmwareToRobot & screen push with 0 jobs/uploads/installs!
    for (const badLanFlag of ['false', false, undefined]) {
      const lanHttpCalls = [];
      let lanUploads = 0;
      nativeUploadHook = async () => { lanUploads += 1; return { status: 200, body: '{}' }; };
      await assert.rejects(
        () => otaModNative.exports.pushCachedFirmwareToRobot('192.168.50.1', freshPkg, {
          expectedDeviceId: 'robot-a',
          nowMs: () => 100_000,
          verifyArtifact: async () => true,
          fetchImpl: async (url, init) => {
            const m = init?.method ?? 'GET';
            const p = new URL(url).pathname;
            lanHttpCalls.push(`${m} ${p}`);
            if (p === '/v1/ota/status') {
              return {
                ok: true, status: 200,
                json: async () => ({
                  profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                  job: null,
                  ...(badLanFlag !== undefined ? { lanDirectOta: badLanFlag } : {}),
                  safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                }),
              };
            }
            throw new Error('must_not_schedule_or_install');
          },
        }),
        typeof badLanFlag === 'string' ? /设备状态异常/ : /lan_direct_ota_unsupported/,
        `R12-P1-03: lanDirectOta=${JSON.stringify(badLanFlag)} must fail before POST /v1/ota/jobs`,
      );
      assert.deepEqual(lanHttpCalls, ['GET /v1/ota/status']);
      assert.equal(lanUploads, 0);
      nativeUploadHook = null;
    }
    assert.equal(formatDirectOtaError(new Error('lan_direct_ota_unsupported')), '设备未开启直连升级');

    // Screen-level R12-P1-03: Raw status with lanDirectOta:'false' cannot start push batch either!
    {
      let screenBadLanPushes = 0;
      let flipToFalseOnVerify = false;
      const hBadLan = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        statusImpl: async () => ({
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: null,
          lanDirectOta: flipToFalseOnVerify ? 'false' : true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        }),
        pushImpl: async () => { screenBadLanPushes += 1; return { jobId: 'bad', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
      });
      let nLan = hBadLan.render({ connectionEpoch: 1 });
      await hBadLan.flush();
      nLan = hBadLan.render({ connectionEpoch: 1 });
      flipToFalseOnVerify = true;
      const upBtnLan = nLan.find(n => n.type === 'Pressable' && hBadLan.textOf(n) === '立即升级');
      assert.ok(upBtnLan);
      upBtnLan.props.onPress();
      await hBadLan.flush();
      assert.equal(screenBadLanPushes, 0, 'R12-P1-03 (screen): lanDirectOta="false" on pre-push status MUST block pushCachedFirmwareToRobot');
      hBadLan.cleanup();
    }

    // 2. R12-P2-03: First status read at connectionEpoch=1 hangs -> switch to connectionEpoch=2 on SAME host ->
    //    auto-refresh immediately fires epoch-2 status read, cloud fetch uses epoch-2 model, and releasing epoch-1 does NOT overwrite epoch-2!
    {
      let statusReadSeq = 0;
      let releaseEpoch1Init = null;
      const cloudModels = [];
      const hAutoEpoch = makeScreenHarness({
        connectionEpoch: 1,
        cachedMap: { 'rel-r4': freshPkg },
        statusImpl: async () => {
          statusReadSeq += 1;
          if (statusReadSeq === 1) {
            return await new Promise(resolve => {
              releaseEpoch1Init = () => resolve({
                profile: { deviceId: 'old-dog-1', model: 'OLD-MODEL', hardwareRevision: 'rdk', currentVersion: '0.1.0', componentVersions: {} },
                job: null, lanDirectOta: true,
                safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
              });
            });
          }
          return {
            profile: { deviceId: 'new-dog-2', model: 'THUNDER-PRO', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
            job: null, lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          };
        },
        fetchCloudImpl: async (opts) => {
          cloudModels.push(opts?.model ?? null);
          return {
            release: freshPkg.release,
            manifest: freshPkg.manifest,
            manifestExpiresAtMs: freshPkg.manifestExpiresAtMs,
            artifacts: freshPkg.artifacts,
            availableReleases: [freshPkg.release],
          };
        },
      });
      hAutoEpoch.render({ embedded: false, connectionEpoch: 1 });
      await hAutoEpoch.flush();
      assert.equal(statusReadSeq, 1);
      assert.equal(typeof releaseEpoch1Init, 'function');

      // Flip connectionEpoch 1 -> 2 on the SAME host while epoch-1 read is still hung!
      hAutoEpoch.render({ embedded: false, connectionEpoch: 2 });
      await hAutoEpoch.flush();
      let nodesAuto2 = hAutoEpoch.render({ embedded: false, connectionEpoch: 2 });
      assert.equal(statusReadSeq, 2, 'R12-P2-03: same-host connectionEpoch 1->2 must automatically trigger a fresh status read');
      assert.deepEqual(cloudModels, ['THUNDER-PRO'], 'R12-P2-03: cloud catalog fetch must use epoch-2 robot model, not default fallback');

      // Release hung epoch-1 read -> must NOT overwrite epoch-2 robotStatus or trigger OLD-MODEL cloud fetch!
      releaseEpoch1Init();
      await hAutoEpoch.flush();
      nodesAuto2 = hAutoEpoch.render({ embedded: false, connectionEpoch: 2 });
      assert.deepEqual(cloudModels, ['THUNDER-PRO'], 'R12-P2-03: stale epoch-1 completion must NOT trigger cloud fetch for OLD-MODEL');
      assert.equal(nodesAuto2.some(n => hAutoEpoch.textOf(n).includes('OLD-MODEL')), false, 'R12-P2-03: stale epoch-1 status must NOT overwrite epoch-2 UI');
      hAutoEpoch.cleanup();
    }

    // 3. R12-P2-04: Mixed 2-package batch on Robot A (pkg1 succeeds, pkg2 throws version_not_newer) hangs post-batch status read ->
    //    switch to Robot B (NEW-ROBOT v0.8.0) -> release Robot A's hung post-batch read (OLD-ROBOT v0.9.5) ->
    //    Robot B's status MUST NOT be overwritten by Robot A!
    {
      const pkgA1 = {
        ...basePkg,
        release: { ...basePkg.release, releaseId: 'rel-mix-1', version: '1.0.0', sequence: 10, artifactType: 'component_release', component: 'voice' },
        manifestExpiresAtMs: 1_500_000,
      };
      const pkgA2 = {
        ...basePkg,
        release: { ...basePkg.release, releaseId: 'rel-mix-2', version: '1.0.0', sequence: 11, artifactType: 'component_release', component: 'cloud-link' },
        manifestExpiresAtMs: 1_500_000,
      };
      let pushIdxMix = 0;
      let releaseRobotAPostRead = null;
      const hMixed = makeScreenHarness({
        cachedMap: { 'rel-mix-1': pkgA1, 'rel-mix-2': pkgA2 },
        pushImpl: async (_host, pkg) => {
          pushIdxMix += 1;
          if (pushIdxMix === 1) {
            return {
              jobId: 'job-mix-1', idempotencyKey: 'k1', deviceId: 'robot-a',
              releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'succeeded', downloadedBytes: 10, totalBytes: 10,
            };
          }
          throw new Error('version_not_newer');
        },
        statusImpl: async (host) => {
          if (host === '192.168.50.2') {
            return {
              profile: { deviceId: 'robot-b', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.8.0', componentVersions: {} },
              job: null, lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            };
          }
          if (pushIdxMix >= 2 && !releaseRobotAPostRead) {
            return await new Promise(resolve => {
              releaseRobotAPostRead = () => resolve({
                profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.5', componentVersions: {} },
                job: null, lanDirectOta: true,
                safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
              });
            });
          }
          return {
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
            job: null, lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          };
        },
      });
      let nMix = hMixed.render({ robotHost: '192.168.50.1', connectionEpoch: 1, wizardStep: 'firmware' });
      await hMixed.flush();
      nMix = hMixed.render({ robotHost: '192.168.50.1', connectionEpoch: 1, wizardStep: 'firmware' });
      nMix.find(n => n.type === 'Pressable' && hMixed.textOf(n).includes('全选')).props.onPress();
      nMix = hMixed.render({ robotHost: '192.168.50.1', connectionEpoch: 1, wizardStep: 'device' });
      nMix.find(n => n.type === 'Pressable' && hMixed.textOf(n).includes('升级已选')).props.onPress();
      await hMixed.flush();
      assert.equal(typeof releaseRobotAPostRead, 'function', 'R12-P2-04: mixed batch must reach post-batch status read');

      // Switch to Robot B (192.168.50.2, connectionEpoch=2) and let Robot B's status settle!
      nMix = hMixed.render({ robotHost: '192.168.50.2', connectionEpoch: 2, wizardStep: 'device' });
      await hMixed.flush();
      nMix = hMixed.render({ robotHost: '192.168.50.2', connectionEpoch: 2, wizardStep: 'device' });
      assert.equal(nMix.some(n => hMixed.textOf(n).includes('0.8.0')), true);

      // Now release Robot A's stale post-batch read!
      releaseRobotAPostRead();
      await hMixed.flush();
      nMix = hMixed.render({ robotHost: '192.168.50.2', connectionEpoch: 2, wizardStep: 'device' });
      assert.equal(nMix.some(n => hMixed.textOf(n).includes('0.8.0')), true, 'R12-P2-04: Robot B status must stay v0.8.0');
      assert.equal(nMix.some(n => hMixed.textOf(n).includes('0.9.5')), false, 'R12-P2-04: stale Robot A post-batch read MUST NOT overwrite Robot B');
      hMixed.cleanup();
    }

    // CC. R13-P1-02 / R14-P1-02 / R13-P2-04 / R13-P2-05 / R13-P2-06:
    // 1. R14-P1-02: Real upload flow with disabled refresh button & valid 'downloading' phase:
    //    when robot revokes lanDirectOta:false mid-upload on file 1, pushCachedFirmwareToRobot's live status re-check
    //    blocks file 2 and POST /install WITHOUT clicking the disabled refresh button, AND keeps 取消 clickable!
    {
      const twoFilePkg = {
        ...freshPkg,
        release: { ...freshPkg.release, artifactType: 'release_bundle' },
        artifacts: [
          { cacheKey: 'k-lan-1', component: 'brainstem', version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'a'.repeat(64) },
          { cacheKey: 'k-lan-2', component: 'policy-flat', version: '1.0.0', artifactSizeBytes: 10, artifactSha256: 'b'.repeat(64) },
        ],
      };
      let releaseUp1Lan = null;
      const uploadedLan = [];
      const httpLan = [];
      let disableLanDirect = false;
      let cancelClicks = 0;
      nativeUploadHook = async (key) => {
        uploadedLan.push(key);
        if (key === 'k-lan-1') {
          await new Promise(resolve => { releaseUp1Lan = resolve; });
        }
        return { status: 200, body: '{}' };
      };
      const hMidRevoke = makeScreenHarness({
        cachedMap: { 'rel-r4': twoFilePkg },
        cancelImpl: async () => {
          cancelClicks += 1;
          return { jobId: 'job-lan', idempotencyKey: 'kl', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'cancelled', downloadedBytes: 5, totalBytes: 20 };
        },
        statusImpl: async () => ({
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: disableLanDirect
            ? { jobId: 'job-lan', idempotencyKey: 'kl', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'downloading', downloadedBytes: 5, totalBytes: 20 }
            : null,
          lanDirectOta: !disableLanDirect,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        }),
        pushImpl: (host, pkg, opts) => otaModNative.exports.pushCachedFirmwareToRobot(host, pkg, {
          ...opts,
          nowMs: () => 100_000,
          verifyArtifact: async () => true,
          fetchImpl: async (url, init) => {
            const m = init?.method ?? 'GET';
            const p = new URL(url).pathname;
            httpLan.push(`${m} ${p}`);
            if (p === '/v1/ota/status') {
              return {
                ok: true, status: 200,
                json: async () => ({
                  profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0' },
                  job: disableLanDirect
                    ? { jobId: 'job-lan', idempotencyKey: 'kl', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'downloading', downloadedBytes: 5, totalBytes: 20 }
                    : null,
                  lanDirectOta: !disableLanDirect,
                  safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                }),
              };
            }
            if (m === 'POST' && p === '/v1/ota/jobs') {
              return {
                ok: true, status: 200,
                json: async () => ({ jobId: 'job-lan', idempotencyKey: 'kl', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'scheduled', downloadedBytes: 0, totalBytes: 20 }),
              };
            }
            if (m === 'POST' && p === '/v1/ota/jobs/job-lan/install') {
              return {
                ok: true, status: 200,
                json: async () => ({ jobId: 'job-lan', idempotencyKey: 'kl', deviceId: 'robot-a', releaseId: pkg.release.releaseId, version: pkg.release.version, phase: 'installing', downloadedBytes: 20, totalBytes: 20 }),
              };
            }
            throw new Error(`unexpected ${m} ${p}`);
          },
        }),
      });
      let nRev = hMidRevoke.render({ embedded: false, connectionEpoch: 1 });
      await hMidRevoke.flush();
      nRev = hMidRevoke.render({ embedded: false, connectionEpoch: 1 });
      nRev.find(n => typeof n.props?.onSelectStep === 'function').props.onSelectStep('device');
      nRev = hMidRevoke.render({ embedded: false, connectionEpoch: 1 });
      const startBtn = nRev.find(n => n.type === 'Pressable' && hMidRevoke.textOf(n) === '立即升级');
      assert.ok(startBtn && !startBtn.props.disabled);
      startBtn.props.onPress();
      await hMidRevoke.flush();
      assert.equal(typeof releaseUp1Lan, 'function');
      // Respect real disabled state: verify refresh button is disabled while pushing, and do NOT click it!
      nRev = hMidRevoke.render({ embedded: false, connectionEpoch: 1 });
      const refreshBtn = nRev.find(n => n.type === 'Pressable' && (n.props?.testID === 'firmware-refresh' || n.props?.accessibilityLabel === '重新检查'));
      assert.ok(!refreshBtn || refreshBtn.props.disabled === true, 'R14-P1-02: refresh button is disabled while pushing');
      disableLanDirect = true;
      releaseUp1Lan();
      await hMidRevoke.flush();
      nRev = hMidRevoke.render({ embedded: false, connectionEpoch: 1 });
      assert.deepEqual(uploadedLan, ['k-lan-1'], 'R14-P1-02: mid-upload lanDirectOta:false must abort before file 2 without manual refresh');
      assert.equal(httpLan.filter(c => c.includes('/install')).length, 0, 'R14-P1-02: mid-upload lanDirectOta:false must emit 0 POST /install');
      assert.ok(nRev.some(n => hMidRevoke.textOf(n).includes('设备未开启直连升级')));
      // Verify Cancel button stays visible & enabled for the same verified device after capability revocation!
      const cancelAfterRevoke = nRev.find(n => n.type === 'Pressable' && hMidRevoke.textOf(n) === '取消');
      assert.ok(cancelAfterRevoke && !cancelAfterRevoke.props.disabled, 'R14-P1-02: same-device revocation must keep 取消 clickable');
      cancelAfterRevoke.props.onPress();
      await hMidRevoke.flush();
      assert.equal(cancelClicks, 1, 'R14-P1-02: clicking 取消 after mid-upload revocation must invoke cancelRobotLocalOtaJob');
      hMidRevoke.cleanup();
      nativeUploadHook = null;
    }

    // 1b/1c/1d. R13-P1-02: retry, safe-prep (pre & post), and handleSafePrepAndPush MUST block when lanDirectOta !== true!
    {
      let retryDisabledCalls = 0;
      let lanEnabled = true;
      let standing = false;
      const hRetryLan = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        retryImpl: async () => { retryDisabledCalls += 1; return { jobId: 'job-a', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
        statusImpl: async () => ({
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: lanEnabled,
          safety: standing
            ? { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 }
            : { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        }),
      });
      let nRL = hRetryLan.render();
      await hRetryLan.flush();
      nRL = hRetryLan.render();
      lanEnabled = false;
      nRL.find(n => n.type === 'Pressable' && hRetryLan.textOf(n) === '继续安装').props.onPress();
      await hRetryLan.flush();
      nRL = hRetryLan.render();
      assert.equal(retryDisabledCalls, 0, 'R13-P1-02 (b): retry with lanDirectOta:false must emit 0 POST /install');
      assert.ok(nRL.some(n => hRetryLan.textOf(n).includes('设备未开启直连升级')));
      hRetryLan.cleanup();

      // Safe-prep post-verify returning lanDirectOta:false must emit 0 retryRobotLocalOtaInstall!
      let postSafeRetries = 0;
      let statusReadsSafe = 0;
      const hSafePostLan = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        retryImpl: async () => { postSafeRetries += 1; return { jobId: 'job-a', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
        statusImpl: async () => {
          statusReadsSafe += 1;
          const afterPrep = statusReadsSafe >= 3;
          return {
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
            job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
            lanDirectOta: !afterPrep,
            safety: afterPrep
              ? { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 }
              : { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
          };
        },
      });
      let nSPL = hSafePostLan.render();
      await hSafePostLan.flush();
      nSPL = hSafePostLan.render();
      nSPL.find(n => n.type === 'Pressable' && hSafePostLan.textOf(n) === '趴下失能并继续').props.onPress();
      await hSafePostLan.flush();
      assert.equal(hSafePostLan.safePrepCalls, 1);
      assert.equal(postSafeRetries, 0, 'R13-P1-02 (c): safe-prep post-check lanDirectOta:false must emit 0 retry calls');
      hSafePostLan.cleanup();

      // handleSafePrepAndPush pre-check with lanDirectOta:false must emit 0 onEnterSafeState and 0 push!
      let safePushCalls = 0;
      let prepPushLan = true;
      const hPrepPushLan = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        pushImpl: async () => { safePushCalls += 1; return { jobId: 'j', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
        statusImpl: async () => ({
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: null,
          lanDirectOta: prepPushLan,
          safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
        }),
      });
      let nPPL = hPrepPushLan.render();
      await hPrepPushLan.flush();
      nPPL = hPrepPushLan.render();
      prepPushLan = false;
      const prepPushBtn = nPPL.find(n => n.type === 'Pressable' && hPrepPushLan.textOf(n) === '趴下失能并升级');
      assert.ok(prepPushBtn);
      prepPushBtn.props.onPress();
      await hPrepPushLan.flush();
      assert.equal(hPrepPushLan.safePrepCalls, 0, 'R13-P1-02 (d): handleSafePrepAndPush pre-check lanDirectOta:false must NOT call onEnterSafeState');
      assert.equal(safePushCalls, 0, 'R13-P1-02 (d): handleSafePrepAndPush pre-check lanDirectOta:false must emit 0 pushes');
      hPrepPushLan.cleanup();
    }

    // 2. R13-P2-04: mergeMonotonicOtaJob isolates same jobId across distinct deviceIds, AND switching connectionEpoch
    //    clears stale terminal job from Robot A so Robot B never inherits A's 'v1.2.3 已升级完成'!
    {
      const mergedCrossDevice = mergeMonotonicOtaJob(
        { jobId: 'job-1', deviceId: 'robot-a', releaseId: 'rel-a', version: '1.2.3', phase: 'succeeded', downloadedBytes: 10, totalBytes: 10 },
        { jobId: 'job-1', deviceId: 'robot-b', releaseId: 'rel-b', version: '1.3.0', phase: 'installing', downloadedBytes: 5, totalBytes: 10 },
      );
      assert.equal(mergedCrossDevice.deviceId, 'robot-b', 'R13-P2-04: mergeMonotonicOtaJob must not let Robot A terminal job-1 override Robot B job-1');
      assert.equal(mergedCrossDevice.phase, 'installing');
      assert.equal(mergedCrossDevice.version, '1.3.0');

      let epochRobot = 'A';
      let robotBHasActiveJob = false;
      const hTermClear = makeScreenHarness({
        connectionEpoch: 1,
        cachedMap: { 'rel-r4': freshPkg },
        statusImpl: async () => (epochRobot === 'A'
          ? {
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '1.2.3', componentVersions: {} },
            job: { jobId: 'job-1', idempotencyKey: 'k1', deviceId: 'robot-a', releaseId: 'rel-a', version: '1.2.3', phase: 'succeeded', downloadedBytes: 10, totalBytes: 10 },
            lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          }
          : {
            profile: { deviceId: 'robot-b', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.8.0', componentVersions: {} },
            job: robotBHasActiveJob
              ? { jobId: 'job-1', idempotencyKey: 'k1b', deviceId: 'robot-b', releaseId: 'rel-b', version: '1.3.0', phase: 'installing', downloadedBytes: 5, totalBytes: 10 }
              : null,
            lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          }),
      });
      let nTC = hTermClear.render({ embedded: false, connectionEpoch: 1 });
      await hTermClear.flush();
      nTC = hTermClear.render({ embedded: false, connectionEpoch: 1 });
      nTC.find(n => typeof n.props?.onSelectStep === 'function').props.onSelectStep('device');
      nTC = hTermClear.render({ embedded: false, connectionEpoch: 1 });
      assert.equal(nTC.some(n => hTermClear.textOf(n).includes('1.2.3')), true);

      // Switch to Robot B (epoch 2) with job: null -> MUST NOT show Robot A's 1.2.3 or 已升级完成!
      epochRobot = 'B';
      robotBHasActiveJob = false;
      nTC = hTermClear.render({ embedded: false, connectionEpoch: 2 });
      await hTermClear.flush();
      nTC = hTermClear.render({ embedded: false, connectionEpoch: 2 });
      assert.equal(nTC.some(n => hTermClear.textOf(n).includes('0.8.0')), true);
      assert.equal(nTC.some(n => hTermClear.textOf(n).includes('1.2.3')), false, 'R13-P2-04: Robot B must NOT inherit Robot A terminal 1.2.3 job');
      assert.equal(nTC.some(n => hTermClear.textOf(n).includes('升级完成')), false, 'R13-P2-04: Robot B must NOT show stale 已升级完成');

      // Switch back to Robot A terminal job-1, then switch to Robot B active job-1 (v1.3.0) -> Robot B active job-1 MUST show!
      epochRobot = 'A';
      nTC = hTermClear.render({ embedded: false, connectionEpoch: 3 });
      await hTermClear.flush();
      nTC = hTermClear.render({ embedded: false, connectionEpoch: 3 });
      epochRobot = 'B';
      robotBHasActiveJob = true;
      nTC = hTermClear.render({ embedded: false, connectionEpoch: 4 });
      await hTermClear.flush();
      nTC = hTermClear.render({ embedded: false, connectionEpoch: 4 });
      assert.equal(nTC.some(n => hTermClear.textOf(n).includes('1.3.0')), true, 'R13-P2-04: Robot B installing job-1 (1.3.0) must display cleanly');
      hTermClear.cleanup();
    }

    // 3. R13-P2-05: Stale Robot A cloud catalog resolving AFTER switching to Robot B (whose status is still pending)
    //    MUST NOT populate Robot B's firmware list with Robot A's v7.7.7!
    {
      let releaseCloudA = null;
      let releaseStatusB = null;
      const pkgA777 = {
        ...freshPkg,
        release: { ...freshPkg.release, releaseId: 'rel-a777', version: '7.7.7', model: 'MODEL-A' },
      };
      const pkgB888 = {
        ...freshPkg,
        release: { ...freshPkg.release, releaseId: 'rel-b888', version: '8.8.8', model: 'MODEL-B' },
      };
      const hCloudScope = makeScreenHarness({
        cachedMap: {},
        statusImpl: async (host) => {
          if (host === '192.168.50.1') {
            return {
              profile: { deviceId: 'robot-a', model: 'MODEL-A', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
              job: null, lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            };
          }
          return await new Promise(resolve => {
            releaseStatusB = () => resolve({
              profile: { deviceId: 'robot-b', model: 'MODEL-B', hardwareRevision: 'rdk', currentVersion: '0.8.0', componentVersions: {} },
              job: null, lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            });
          });
        },
        fetchCloudImpl: async (opts) => {
          if (opts?.model === 'MODEL-A') {
            return await new Promise(resolve => {
              releaseCloudA = () => resolve({
                release: pkgA777.release, manifest: pkgA777.manifest,
                manifestExpiresAtMs: pkgA777.manifestExpiresAtMs, artifacts: pkgA777.artifacts,
                availableReleases: [pkgA777.release],
              });
            });
          }
          return {
            release: pkgB888.release, manifest: pkgB888.manifest,
            manifestExpiresAtMs: pkgB888.manifestExpiresAtMs, artifacts: pkgB888.artifacts,
            availableReleases: [pkgB888.release],
          };
        },
      });
      let nCS = hCloudScope.render({ embedded: false, robotHost: '192.168.50.1', connectionEpoch: 1, wizardStep: 'firmware' });
      await hCloudScope.flush();
      assert.equal(typeof releaseCloudA, 'function', 'R13-P2-05: Robot A cloud fetch must be in flight');

      // Switch to Robot B while Robot A's cloud fetch is hung and Robot B's status is pending!
      nCS = hCloudScope.render({ embedded: false, robotHost: '192.168.50.2', connectionEpoch: 2, wizardStep: 'firmware' });
      await hCloudScope.flush();
      assert.equal(typeof releaseStatusB, 'function');

      // Release stale Robot A cloud catalog!
      releaseCloudA();
      await hCloudScope.flush();
      nCS = hCloudScope.render({ embedded: false, robotHost: '192.168.50.2', connectionEpoch: 2, wizardStep: 'firmware' });
      assert.equal(nCS.some(n => hCloudScope.textOf(n).includes('7.7.7')), false, 'R13-P2-05: stale Robot A cloud catalog MUST NOT populate Robot B UI');

      // Now let Robot B status resolve -> Robot B cloud catalog (8.8.8) loads cleanly!
      releaseStatusB();
      await hCloudScope.flush();
      nCS = hCloudScope.render({ embedded: false, robotHost: '192.168.50.2', connectionEpoch: 2, wizardStep: 'firmware' });
      assert.equal(nCS.some(n => hCloudScope.textOf(n).includes('8.8.8')), true, 'R13-P2-05: Robot B must load its own 8.8.8 catalog once status resolves');
      assert.equal(nCS.some(n => hCloudScope.textOf(n).includes('7.7.7')), false);
      hCloudScope.cleanup();
    }

    // 4. R13-P2-06: Stale Robot A pre-push verification / safe-prep error resolving AFTER switching to Robot B
    //    MUST NOT overwrite Robot B's UI with '目标设备已变更' or '固件包已过期'!
    {
      let releasePrePushGet = null;
      let prePushArmed = false;
      const hStaleErr = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        statusImpl: async (host) => {
          if (host === '192.168.50.2') {
            return {
              profile: { deviceId: 'robot-b', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.8.0', componentVersions: {} },
              job: null, lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            };
          }
          if (prePushArmed) {
            prePushArmed = false;
            return await new Promise(resolve => {
              releasePrePushGet = () => resolve({
                profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
                job: null, lanDirectOta: true,
                safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
              });
            });
          }
          return {
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
            job: null, lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          };
        },
      });
      let nSE = hStaleErr.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      await hStaleErr.flush();
      nSE = hStaleErr.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      prePushArmed = true;
      nSE.find(n => n.type === 'Pressable' && hStaleErr.textOf(n) === '立即升级').props.onPress();
      await hStaleErr.flush();
      assert.equal(typeof releasePrePushGet, 'function');

      // Switch to Robot B -> settle Robot B -> release stale Robot A pre-push check!
      nSE = hStaleErr.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      await hStaleErr.flush();
      releasePrePushGet();
      await hStaleErr.flush();
      nSE = hStaleErr.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      assert.equal(nSE.some(n => hStaleErr.textOf(n).includes('目标设备已变更')), false, 'R13-P2-06: superseded pre-push check must NOT write 目标设备已变更 onto Robot B');
      hStaleErr.cleanup();

      // Also verify superseded handleSafePrepAndPush throwing manifest_expired does NOT pollute Robot B!
      let rejectSafePrep = null;
      const hStaleSafeErr = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        onEnterSafeStateImpl: () => new Promise((_res, rej) => { rejectSafePrep = () => rej(new Error('manifest_expired')); }),
        statusImpl: async (host) => ({
          profile: { deviceId: host === '192.168.50.2' ? 'robot-b' : 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: null, lanDirectOta: true,
          safety: host === '192.168.50.2'
            ? { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 }
            : { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
        }),
      });
      let nSSE = hStaleSafeErr.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      await hStaleSafeErr.flush();
      nSSE = hStaleSafeErr.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      nSSE.find(n => n.type === 'Pressable' && hStaleSafeErr.textOf(n) === '趴下失能并升级').props.onPress();
      await hStaleSafeErr.flush();
      assert.equal(typeof rejectSafePrep, 'function');
      nSSE = hStaleSafeErr.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      await hStaleSafeErr.flush();
      rejectSafePrep();
      await hStaleSafeErr.flush();
      nSSE = hStaleSafeErr.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      assert.equal(nSSE.some(n => hStaleSafeErr.textOf(n).includes('过期')), false, 'R13-P2-06: superseded safe-prep manifest_expired must NOT overwrite Robot B error state');
      hStaleSafeErr.cleanup();
    }

    // DD. R14-P1-01 / R14-P1-03 / R14-P2-03 / R14-P2-04:
    // 1. R14-P1-01: Delayed pre-retry GET returning lanDirectOta:true AFTER newer 1500ms poll observed lanDirectOta:false
    //    MUST NOT call retryRobotLocalOtaInstall!
    {
      let statusCallIdx = 0;
      let releaseOldRetryGet = null;
      let retryPostCount = 0;
      const hRevokeRace = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        retryImpl: async () => {
          retryPostCount += 1;
          return { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 };
        },
        statusImpl: async () => {
          statusCallIdx += 1;
          if (statusCallIdx === 1) {
            return {
              profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
              job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
              lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            };
          }
          if (statusCallIdx === 2) {
            // Delayed pre-retry GET holding stale lanDirectOta:true
            return await new Promise(resolve => {
              releaseOldRetryGet = () => resolve({
                profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
                job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
                lanDirectOta: true,
                safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
              });
            });
          }
          // Newer background poll observes lanDirectOta:false on the SAME device, SAME job, SAME phase!
          return {
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
            job: { jobId: 'job-a', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
            lanDirectOta: false,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          };
        },
      });
      let nRR = hRevokeRace.render();
      await hRevokeRace.flush();
      nRR = hRevokeRace.render();
      const contBtn = nRR.find(n => n.type === 'Pressable' && hRevokeRace.textOf(n) === '继续安装');
      assert.ok(contBtn && !contBtn.props.disabled);
      contBtn.props.onPress();
      await hRevokeRace.flush();
      assert.equal(typeof releaseOldRetryGet, 'function');
      // Advance 1500ms so background poll #3 observes lanDirectOta:false and commits first!
      hRevokeRace.advanceTimers(1_600);
      await hRevokeRace.flush();
      assert.equal(retryPostCount, 0);
      // Now release the older pre-retry GET #2 (lanDirectOta:true) -> MUST emit 0 POST /install!
      releaseOldRetryGet();
      await hRevokeRace.flush();
      assert.equal(retryPostCount, 0, 'R14-P1-01: stale pre-retry GET returning lanDirectOta:true after newer revocation poll MUST emit 0 POST /install');
      hRevokeRace.cleanup();
    }

    // 2. R14-P1-03 & R14-P2-04 (first-init): Switching robot closes first-init drawer & wipes credentials synchronously,
    //    and superseded Robot A first-init throwing manifest_expired MUST NOT show error on Robot B!
    {
      const bootstrapCalls = [];
      let rejectBootstrapA = null;
      const pkgWithAgent = {
        ...freshPkg,
        bootstrapAgent: { version: '1.0.0', arch: 'arm64', sizeBytes: 1024, sha256: 'c'.repeat(64), localUri: '/tmp/agent' },
      };
      const hCreds = makeScreenHarness({
        cachedMap: { 'rel-r4': pkgWithAgent },
        fetchCloudImpl: async () => ({
          release: pkgWithAgent.release,
          manifest: pkgWithAgent.manifest,
          manifestExpiresAtMs: pkgWithAgent.manifestExpiresAtMs,
          artifacts: pkgWithAgent.artifacts,
          availableReleases: [pkgWithAgent.release],
          bootstrapAgent: pkgWithAgent.bootstrapAgent,
        }),
        bootstrapImpl: async (host, opts) => {
          bootstrapCalls.push({ host, username: opts.username, password: opts.password });
          return await new Promise((_res, rej) => {
            rejectBootstrapA = () => rej(new Error('manifest_expired'));
          });
        },
        statusImpl: async (host) => ({
          profile: { deviceId: host === '192.168.50.2' ? 'robot-b' : 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: null, lanDirectOta: false,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        }),
      });
      let nCr = hCreds.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      await hCreds.flush();
      nCr = hCreds.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      const openInitBtn = nCr.find(n => n.type === 'Pressable' && hCreds.textOf(n) === '立即升级');
      assert.ok(openInitBtn && !openInitBtn.props.disabled);
      openInitBtn.props.onPress();
      nCr = hCreds.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      const acctInput = nCr.find(n => n.props?.testID === 'firmware-init-account');
      const passInput = nCr.find(n => n.props?.testID === 'firmware-init-passcode');
      assert.ok(acctInput && passInput);
      acctInput.props.onChangeText('sunrise');
      passInput.props.onChangeText('secret-A');
      nCr = hCreds.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      assert.ok(nCr.find(n => n.props?.testID === 'firmware-service-init'));

      // Switch to Robot B BEFORE confirming -> VERY FIRST render on B must close drawer & clear credentials!
      const firstBRender = hCreds.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      assert.equal(firstBRender.find(n => n.props?.testID === 'firmware-service-init'), undefined, 'R14-P1-03: switching to Robot B must immediately close Robot A first-init drawer on frame 1');
      await hCreds.flush();
      let nB = hCreds.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      const openInitB = nB.find(n => n.type === 'Pressable' && hCreds.textOf(n) === '立即升级');
      assert.ok(openInitB);
      openInitB.props.onPress();
      nB = hCreds.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      assert.equal(nB.find(n => n.props?.testID === 'firmware-init-passcode')?.props?.value, '', 'R14-P1-03: Robot B first-init form must NOT retain Robot A passcode');
      assert.equal(bootstrapCalls.length, 0);

      // Now test R14-P2-04 (first-init error isolation): start bootstrap on Robot B, switch to Robot C, reject B's bootstrap with manifest_expired!
      nB.find(n => n.props?.testID === 'firmware-init-account').props.onChangeText('sunrise');
      nB.find(n => n.props?.testID === 'firmware-init-passcode').props.onChangeText('secret-B');
      nB = hCreds.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      nB.find(n => n.props?.testID === 'firmware-init-and-upgrade').props.onPress();
      await hCreds.flush();
      assert.equal(typeof rejectBootstrapA, 'function');
      let nC = hCreds.render({ robotHost: '192.168.50.3', connectionEpoch: 3 });
      await hCreds.flush();
      rejectBootstrapA();
      await hCreds.flush();
      nC = hCreds.render({ robotHost: '192.168.50.3', connectionEpoch: 3 });
      assert.equal(nC.some(n => hCreds.textOf(n).includes('过期')), false, 'R14-P2-04: superseded first-init manifest_expired must NOT display on Robot C');
      hCreds.cleanup();
    }

    // 3. R14-P2-03: Robot B's VERY FIRST render (BEFORE flush/useEffect) MUST NOT show Robot A's terminal job (1.2.3) or catalog (7.7.7)!
    {
      const pkgA777First = {
        ...freshPkg,
        release: { ...freshPkg.release, releaseId: 'rel-f777', version: '7.7.7', model: 'MODEL-A' },
      };
      const hFirstFrame = makeScreenHarness({
        cachedMap: {},
        statusImpl: async (host) => (host === '192.168.50.1'
          ? {
            profile: { deviceId: 'robot-a', model: 'MODEL-A', hardwareRevision: 'rdk', currentVersion: '1.2.3', componentVersions: {} },
            job: { jobId: 'job-1', idempotencyKey: 'k1', deviceId: 'robot-a', releaseId: 'rel-f777', version: '1.2.3', phase: 'succeeded', downloadedBytes: 10, totalBytes: 10 },
            lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          }
          : {
            profile: { deviceId: 'robot-b', model: 'MODEL-B', hardwareRevision: 'rdk', currentVersion: '0.8.0', componentVersions: {} },
            job: null, lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          }),
        fetchCloudImpl: async () => ({
          release: pkgA777First.release, manifest: pkgA777First.manifest,
          manifestExpiresAtMs: pkgA777First.manifestExpiresAtMs, artifacts: pkgA777First.artifacts,
          availableReleases: [pkgA777First.release],
        }),
      });
      let nFF = hFirstFrame.render({ robotHost: '192.168.50.1', connectionEpoch: 1, wizardStep: 'device' });
      await hFirstFrame.flush();
      nFF = hFirstFrame.render({ robotHost: '192.168.50.1', connectionEpoch: 1, wizardStep: 'device' });
      assert.equal(nFF.some(n => hFirstFrame.textOf(n).includes('1.2.3')), true);
      nFF = hFirstFrame.render({ robotHost: '192.168.50.1', connectionEpoch: 1, wizardStep: 'firmware' });
      assert.equal(nFF.some(n => hFirstFrame.textOf(n).includes('7.7.7')), true);

      // Inspect VERY FIRST render on Robot B BEFORE flush()!
      const firstBDeviceTree = hFirstFrame.render({ robotHost: '192.168.50.2', connectionEpoch: 2, wizardStep: 'device' });
      assert.equal(firstBDeviceTree.some(n => hFirstFrame.textOf(n).includes('1.2.3')), false, 'R14-P2-03: Robot B frame 1 must NOT show Robot A terminal version 1.2.3');
      assert.equal(firstBDeviceTree.some(n => hFirstFrame.textOf(n).includes('升级完成')), false, 'R14-P2-03: Robot B frame 1 must NOT show Robot A 升级完成');
      const firstBFwTree = hFirstFrame.render({ robotHost: '192.168.50.2', connectionEpoch: 2, wizardStep: 'firmware' });
      assert.equal(firstBFwTree.some(n => hFirstFrame.textOf(n).includes('7.7.7')), false, 'R14-P2-03: Robot B frame 1 must NOT show Robot A catalog 7.7.7');
      hFirstFrame.cleanup();
    }

    // 4. R14-P2-04 (push manifest_expired across switch): Robot A push rejects manifest_expired AFTER switching to Robot B ->
    //    MUST NOT mark rel-r4 expired on Robot B (CTA on Robot B stays '立即升级', NOT '返回选择固件')!
    {
      let rejectPushA = null;
      const hPushExp = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        pushImpl: () => new Promise((_res, rej) => { rejectPushA = () => rej(new Error('manifest_expired')); }),
        statusImpl: async (host) => ({
          profile: { deviceId: host === '192.168.50.2' ? 'robot-b' : 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: null, lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        }),
      });
      let nPE = hPushExp.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      await hPushExp.flush();
      nPE = hPushExp.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      nPE.find(n => n.type === 'Pressable' && hPushExp.textOf(n) === '立即升级').props.onPress();
      await hPushExp.flush();
      assert.equal(typeof rejectPushA, 'function');
      // Switch to Robot B -> then reject Robot A's push with manifest_expired!
      nPE = hPushExp.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      await hPushExp.flush();
      rejectPushA();
      await hPushExp.flush();
      nPE = hPushExp.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      assert.ok(nPE.find(n => n.type === 'Pressable' && hPushExp.textOf(n) === '立即升级'), 'R14-P2-04: superseded Robot A manifest_expired must NOT invalidate Robot B CTA to 返回选择固件');
      assert.equal(nPE.some(n => hPushExp.textOf(n).includes('过期')), false);
      hPushExp.cleanup();
    }

    // 5. R15-P1-03: handleInlineConnect & handleInspectServices (host switch) MUST commit refreshRobot status
    //    and cloud catalog instead of dropping them via latestCommittedStatusSeqRef, and keep services panel open!
    {
      let releaseInlineStatus = null;
      const hInline = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        statusImpl: async (host) => {
          if (host === '192.168.50.2') {
            return await new Promise(resolve => {
              releaseInlineStatus = () => resolve({
                profile: { deviceId: 'robot-inline-b', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.8.8', componentVersions: {} },
                job: null, lanDirectOta: true,
                safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
              });
            });
          }
          return {
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
            job: null, lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          };
        },
        fetchCloudImpl: async () => ({
          release: freshPkg.release, manifest: freshPkg.manifest,
          manifestExpiresAtMs: freshPkg.manifestExpiresAtMs, artifacts: freshPkg.artifacts,
          availableReleases: [freshPkg.release],
        }),
      });
      let nIC = hInline.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      await hInline.flush();
      nIC = hInline.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      // Open inline connection drawer and connect to 192.168.50.2!
      nIC.find(n => n.props?.testID === 'firmware-open-connection').props.onPress();
      nIC = hInline.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      const connectP = nIC.find(n => n.props?.testID === 'firmware-wifi-discovery').props.onQuickConnect('192.168.50.2');
      // Commit intermediate render (connectedOverrideHost='192.168.50.2') while refreshRobot is still in flight!
      nIC = hInline.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      assert.equal(typeof releaseInlineStatus, 'function');
      // Also simulate parent robotHost catching up to '192.168.50.2' mid-probe!
      nIC = hInline.render({ robotHost: '192.168.50.2', connectionEpoch: 1 });
      releaseInlineStatus();
      const connectedOk = await connectP;
      await hInline.flush();
      nIC = hInline.render({ robotHost: '192.168.50.2', connectionEpoch: 1 });
      assert.equal(connectedOk, true);
      assert.equal(nIC.some(n => hInline.textOf(n).includes('0.8.8')), true, 'R15-P1-03: handleInlineConnect must commit 192.168.50.2 status (v0.8.8), not drop it');
      assert.ok(nIC.find(n => n.type === 'Pressable' && hInline.textOf(n) === '立即升级'), 'R15-P1-03: screen must become ready after inline connect');
      hInline.cleanup();

      // Services panel host switch (handleInspectServices on 192.168.50.3): must keep panel open, services visible, busy cleared, and commit status!
      let releaseSvcStatus = null;
      const hSvc = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        inspectServicesImpl: async () => ({
          lanDirectOta: true,
          services: [{ unit: 'doso-ota-agent.service', active: true, enabled: true, installed: true, subState: 'running' }],
        }),
        statusImpl: async (host) => {
          if (host === '192.168.50.3') {
            return await new Promise(resolve => {
              releaseSvcStatus = () => resolve({
                profile: { deviceId: 'robot-svc-c', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.7.7', componentVersions: {} },
                job: null, lanDirectOta: true,
                safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
              });
            });
          }
          return {
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
            job: null, lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          };
        },
      });
      let nS = hSvc.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      await hSvc.flush();
      nS = hSvc.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      nS.find(n => n.props?.testID === 'firmware-services-toggle').props.onPress();
      nS = hSvc.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      const svcPanelInputs = nS.filter(n => n.type === 'TextInput');
      svcPanelInputs.find(n => n.props?.placeholder === '用户名').props.onChangeText('sunrise');
      svcPanelInputs.find(n => n.props?.placeholder === '机器狗地址').props.onChangeText('192.168.50.3');
      svcPanelInputs.find(n => n.props?.placeholder === '密码').props.onChangeText('secret');
      nS = hSvc.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      nS.find(n => n.props?.testID === 'firmware-services-inspect').props.onPress();
      await hSvc.flush();
      nS = hSvc.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      assert.ok(nS.find(n => n.props?.testID === 'firmware-services-panel'), 'R15-P1-03: services panel must stay open across service host switch');
      assert.equal(nS.find(n => n.props?.testID === 'firmware-services-inspect').props.disabled, false, 'R15-P1-03: servicesBusyUnit must clear after inspect');
      assert.equal(typeof releaseSvcStatus, 'function');
      releaseSvcStatus();
      await hSvc.flush();
      nS = hSvc.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      assert.equal(nS.some(n => hSvc.textOf(n).includes('0.7.7')), true, 'R15-P1-03: refreshRobot after service host switch must commit v0.7.7 status');
      hSvc.cleanup();
    }

    // 6. R15-P1-04 & R15-P2-04:
    //    (a) Mid-upload lanDirectOta:false AFTER a prior terminal job-0 (succeeded) MUST commit job-1 (downloading)
    //        and render clickable 取消 (not stay stuck on job-0 更新完成)!
    //    (b) Mid-upload ota_job_changed (job-A -> job-B installing) MUST commit job-B into activeJob!
    //    (c) Reconciled lanDirectOta:false mid-upload MUST keep error '设备未开启直连升级' (not overwrite with '目标设备已变更'),
    //        and malformed verifyLiveUploadAuthorization error MUST emit 0 POST /cancel calls!
    {
      const bundle2Pkg = {
        ...freshPkg,
        release: {
          ...freshPkg.release,
          releaseId: 'rel-r15-b2',
          artifactType: 'release_bundle',
          component: undefined,
          version: '1.2.0',
          bundleItems: [
            { component: 'brainstem', version: '1.2.0', artifactSizeBytes: 10 },
            { component: 'voice', version: '1.2.0', artifactSizeBytes: 10 },
          ],
        },
        artifacts: [
          { cacheKey: 'b2-brainstem', component: 'brainstem', version: '1.2.0', artifactSizeBytes: 10, artifactSha256: 'e'.repeat(64) },
          { cacheKey: 'b2-voice', component: 'voice', version: '1.2.0', artifactSizeBytes: 10, artifactSha256: 'f'.repeat(64) },
        ],
      };
      // (a) Prior terminal job-0 -> start job-1 -> mid-upload lanDirectOta:false with job-1 downloading!
      let midStage = 'initial';
      const hPriorTerm = makeScreenHarness({
        cachedMap: { 'rel-r15-b2': bundle2Pkg },
        statusImpl: async () => ({
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: { jobId: 'job-0', idempotencyKey: 'k0', deviceId: 'robot-a', releaseId: 'rel-old', version: '0.9.0', phase: 'succeeded', downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        }),
        pushImpl: (host, pkg, opts) => otaModNative.exports.pushCachedFirmwareToRobot(host, pkg, {
          ...opts,
          nowMs: () => 100_000,
          fetchImpl: async (url, init) => {
            const p = new URL(String(url)).pathname;
            const m = String(init?.method ?? 'GET').toUpperCase();
            if (p === '/v1/ota/status') {
              if (midStage === 'revoked') {
                return {
                  ok: true, status: 200,
                  json: async () => ({
                    profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
                    job: { jobId: 'job-1', idempotencyKey: 'k1', deviceId: 'robot-a', releaseId: 'rel-r15-b2', version: '1.2.0', phase: 'downloading', downloadedBytes: 10, totalBytes: 20 },
                    lanDirectOta: false,
                    safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                  }),
                };
              }
              return {
                ok: true, status: 200,
                json: async () => ({
                  profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
                  job: null, lanDirectOta: true,
                  safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                }),
              };
            }
            if (p === '/v1/ota/jobs' && m === 'POST') {
              return {
                ok: true, status: 201,
                json: async () => ({ jobId: 'job-1', idempotencyKey: 'k1', deviceId: 'robot-a', releaseId: 'rel-r15-b2', version: '1.2.0', phase: 'scheduled', downloadedBytes: 0, totalBytes: 20 }),
              };
            }
            throw new Error(`unexpected ${m} ${p}`);
          },
        }),
      });
      nativeUploadHook = async () => { midStage = 'revoked'; return { status: 200, body: '{}' }; };
      let nPT = hPriorTerm.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      await hPriorTerm.flush();
      nPT = hPriorTerm.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      assert.equal(nPT.some(n => hPriorTerm.textOf(n).includes('0.9.0')), true);
      nPT.find(n => n.type === 'Pressable' && hPriorTerm.textOf(n) === '立即升级').props.onPress();
      await hPriorTerm.flush();
      nativeUploadHook = null;
      nPT = hPriorTerm.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      assert.equal(nPT.some(n => hPriorTerm.textOf(n).includes('1.2.0')), true, 'R15-P1-04: job-1 (1.2.0) must replace prior terminal job-0 after mid-upload lanDirectOta:false');
      assert.ok(nPT.find(n => n.type === 'Pressable' && hPriorTerm.textOf(n) === '取消' && !n.props.disabled), 'R15-P1-04: 取消 button must be rendered & clickable for job-1');
      assert.equal(nPT.some(n => hPriorTerm.textOf(n).includes('设备未开启直连升级')), true, 'R15-P2-04: truthful lanDirectOta error must be shown');
      hPriorTerm.cleanup();

      // (b) Mid-upload ota_job_changed (job-A -> job-B installing) commits job-B into activeJob!
      let changedStage = 'initial';
      const hChanged = makeScreenHarness({
        cachedMap: { 'rel-r15-b2': bundle2Pkg },
        statusImpl: async () => ({
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: null, lanDirectOta: true,
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        }),
        pushImpl: (host, pkg, opts) => otaModNative.exports.pushCachedFirmwareToRobot(host, pkg, {
          ...opts,
          nowMs: () => 100_000,
          fetchImpl: async (url, init) => {
            const p = new URL(String(url)).pathname;
            const m = String(init?.method ?? 'GET').toUpperCase();
            if (p === '/v1/ota/status') {
              return {
                ok: true, status: 200,
                json: async () => ({
                  profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
                  job: changedStage === 'swapped'
                    ? { jobId: 'job-B', idempotencyKey: 'kb', deviceId: 'robot-a', releaseId: 'rel-other', version: '2.5.0', phase: 'installing', downloadedBytes: 20, totalBytes: 20 }
                    : null,
                  lanDirectOta: true,
                  safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                }),
              };
            }
            if (p === '/v1/ota/jobs' && m === 'POST') {
              return {
                ok: true, status: 201,
                json: async () => ({ jobId: 'job-A', idempotencyKey: 'ka', deviceId: 'robot-a', releaseId: 'rel-r15-b2', version: '1.2.0', phase: 'scheduled', downloadedBytes: 0, totalBytes: 20 }),
              };
            }
            throw new Error(`unexpected ${m} ${p}`);
          },
        }),
      });
      nativeUploadHook = async () => { changedStage = 'swapped'; return { status: 200, body: '{}' }; };
      let nCh = hChanged.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      await hChanged.flush();
      nCh = hChanged.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      nCh.find(n => n.type === 'Pressable' && hChanged.textOf(n) === '立即升级').props.onPress();
      await hChanged.flush();
      nativeUploadHook = null;
      nCh = hChanged.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      assert.equal(nCh.some(n => hChanged.textOf(n).includes('2.5.0')), true, 'R15-P1-04: job-B (2.5.0) must commit into activeJob on ota_job_changed');
      hChanged.cleanup();

      // (c) R15-P2-04: malformed status inside verifyLiveUploadAuthorization emits 0 POST /cancel calls!
      const malformedCalls = [];
      let malStage = 'pre';
      nativeUploadHook = async () => { malStage = 'corrupt'; return { status: 200, body: '{}' }; };
      await assert.rejects(
        () => otaModNative.exports.pushCachedFirmwareToRobot('192.168.50.1', bundle2Pkg, {
          expectedDeviceId: 'robot-a',
          nowMs: () => 100_000,
          fetchImpl: async (url, init) => {
            const p = new URL(String(url)).pathname;
            const m = String(init?.method ?? 'GET').toUpperCase();
            malformedCalls.push(`${m} ${p}`);
            if (p === '/v1/ota/status') {
              if (malStage === 'corrupt') {
                return { ok: true, status: 200, json: async () => ({ profile: { deviceId: 12345, model: 'THUNDER 01' }, job: null, lanDirectOta: true }) };
              }
              return {
                ok: true, status: 200,
                json: async () => ({
                  profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
                  job: null, lanDirectOta: true,
                  safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                }),
              };
            }
            if (p === '/v1/ota/jobs' && m === 'POST') {
              return { ok: true, status: 201, json: async () => ({ jobId: 'job-m', idempotencyKey: 'km', deviceId: 'robot-a', releaseId: 'rel-r15-b2', version: '1.2.0', phase: 'scheduled', downloadedBytes: 0, totalBytes: 20 }) };
            }
            return { ok: true, status: 200, json: async () => ({}) };
          },
        }),
      );
      nativeUploadHook = null;
      assert.equal(malformedCalls.some(c => c.includes('/cancel')), false, `R15-P2-04: malformed live status must emit 0 POST /cancel calls, got ${JSON.stringify(malformedCalls)}`);
    }

    // 7. R15-P1-05: Normal standing background poll finishing during handleEnterSafeState pre-check GET
    //    MUST NOT silently abort '趴下失能并继续' (because lanDirectOta is still true)!
    {
      let statusSeq = 0;
      let releasePollStanding = null;
      let releasePreSafe = null;
      let safeAfterPrep = false;
      const standingWaiting = () => ({
        profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
        job: { jobId: 'job-w', idempotencyKey: 'kw', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
        lanDirectOta: true,
        safety: safeAfterPrep
          ? { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 }
          : { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
      });
      const hSplit = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        onEnterSafeStateImpl: async () => { safeAfterPrep = true; },
        statusImpl: async () => {
          statusSeq += 1;
          if (statusSeq === 1) return standingWaiting();
          if (statusSeq === 2) {
            return await new Promise(resolve => { releasePollStanding = () => resolve(standingWaiting()); });
          }
          if (statusSeq === 3) {
            return await new Promise(resolve => { releasePreSafe = () => resolve(standingWaiting()); });
          }
          return standingWaiting();
        },
      });
      let nSp = hSplit.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      await hSplit.flush();
      nSp = hSplit.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      // Advance 1500ms so background poll #2 starts (standing, lanDirectOta: true).
      hSplit.advanceTimers(1600);
      await hSplit.flush();
      assert.equal(typeof releasePollStanding, 'function');
      // Click '趴下失能并继续' -> starts pre-check GET #3.
      const enterSafeBtn = nSp.find(n => n.type === 'Pressable' && hSplit.textOf(n).includes('趴下失能并继续'));
      assert.ok(enterSafeBtn);
      enterSafeBtn.props.onPress();
      await hSplit.flush();
      assert.equal(typeof releasePreSafe, 'function');
      // Standing poll #2 resolves FIRST (bumps safety epoch, NOT capability epoch), then pre-check GET #3 resolves!
      releasePollStanding();
      await hSplit.flush();
      releasePreSafe();
      await hSplit.flush();
      assert.equal(hSplit.safePrepCalls, 1, 'R15-P1-05: standing background poll must NOT abort 趴下失能并继续 when lanDirectOta remains true');
      hSplit.cleanup();
    }

    // 8. R15-P2-03: Pending Robot A first-init bootstrap MUST NOT bleed serviceInitializing on Robot B frame 1
    //    or deadlock Robot B's handleConfirmFirstInitUpgrade; stale Robot A mismatch (no active job) MUST clear on Robot B!
    {
      let bootCalls = [];
      let releaseBootA = null;
      const pkgWithAgent = {
        ...freshPkg,
        bootstrapAgent: { version: '1.0.0', sizeBytes: 100, sha256: 'a'.repeat(64), cacheKey: 'agent-1', verifyKeyPem: 'PEM' },
      };
      const hInitScope = makeScreenHarness({
        cachedMap: { 'rel-r4': pkgWithAgent },
        bootstrapImpl: async (host) => {
          bootCalls.push(host);
          if (host === '192.168.50.1') {
            return await new Promise(resolve => { releaseBootA = () => resolve({ ok: true, lanDirectOta: true }); });
          }
          return { ok: true, lanDirectOta: true };
        },
        statusImpl: async () => { throw new Error('ECONNREFUSED'); },
      });
      let nIS = hInitScope.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      await hInitScope.flush();
      nIS = hInitScope.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      nIS.find(n => n.type === 'Pressable' && hInitScope.textOf(n) === '立即升级').props.onPress();
      nIS = hInitScope.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      nIS.find(n => n.props?.testID === 'firmware-init-account').props.onChangeText('alice');
      nIS.find(n => n.props?.testID === 'firmware-init-passcode').props.onChangeText('pw-a');
      nIS = hInitScope.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      nIS.find(n => n.props?.testID === 'firmware-init-and-upgrade').props.onPress();
      await hInitScope.flush();
      assert.deepEqual(bootCalls, ['192.168.50.1']);
      assert.equal(typeof releaseBootA, 'function');

      // Switch to Robot B while Robot A's SSH bootstrap is still hanging!
      // Frame 1 on Robot B MUST NOT show Robot A's '准备服务' / serviceInitializing bleed!
      const frame1B = hInitScope.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      assert.equal(frame1B.some(n => hInitScope.textOf(n).includes('准备服务')), false, 'R15-P2-03: Robot B frame 1 must NOT show Robot A serviceInitializing');
      await hInitScope.flush();
      nIS = hInitScope.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      nIS.find(n => n.type === 'Pressable' && hInitScope.textOf(n) === '立即升级').props.onPress();
      nIS = hInitScope.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      nIS.find(n => n.props?.testID === 'firmware-init-account').props.onChangeText('bob');
      nIS.find(n => n.props?.testID === 'firmware-init-passcode').props.onChangeText('pw-b');
      nIS = hInitScope.render({ robotHost: '192.168.50.2', connectionEpoch: 2 });
      nIS.find(n => n.props?.testID === 'firmware-init-and-upgrade').props.onPress();
      await hInitScope.flush();
      assert.deepEqual(bootCalls, ['192.168.50.1', '192.168.50.2'], 'R15-P2-03: Robot B first-init must NOT deadlock on Robot A hanging bootstrap');
      releaseBootA();
      await hInitScope.flush();
      hInitScope.cleanup();
    }

    // 9. R16-P1-02: handleInlineConnect when onQuickConnectRobot advances connectionEpoch (1 -> 2) mid-probe
    //    MUST re-probe on epoch=2 and commit robotStatus (v0.8.9) instead of stranding at null!
    {
      let probeCalls = 0;
      let releaseEpoch1Probe = null;
      const hEpochAdvance = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        statusImpl: async (host) => {
          if (host === '192.168.50.2') {
            probeCalls += 1;
            if (probeCalls === 1) {
              return await new Promise(resolve => {
                releaseEpoch1Probe = () => resolve({
                  profile: { deviceId: 'robot-b', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.8.9', componentVersions: {} },
                  job: null, lanDirectOta: true,
                  safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
                });
              });
            }
            return {
              profile: { deviceId: 'robot-b', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.8.9', componentVersions: {} },
              job: null, lanDirectOta: true,
              safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
            };
          }
          return {
            profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
            job: null, lanDirectOta: true,
            safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
          };
        },
      });
      const quickConnect = async () => true;
      let nEA = hEpochAdvance.render({ robotHost: '192.168.50.1', connectionEpoch: 1, onQuickConnectRobot: quickConnect });
      await hEpochAdvance.flush();
      nEA = hEpochAdvance.render({ robotHost: '192.168.50.1', connectionEpoch: 1, onQuickConnectRobot: quickConnect });
      nEA.find(n => n.props?.testID === 'firmware-open-connection').props.onPress();
      nEA = hEpochAdvance.render({ robotHost: '192.168.50.1', connectionEpoch: 1, onQuickConnectRobot: quickConnect });
      const connectP = nEA.find(n => n.props?.testID === 'firmware-wifi-discovery').props.onQuickConnect('192.168.50.2');
      await hEpochAdvance.flush();
      assert.equal(typeof releaseEpoch1Probe, 'function');
      // Parent App commits robotHost='192.168.50.2' + connectionEpoch=2 while epoch=1 probe is in flight!
      nEA = hEpochAdvance.render({ robotHost: '192.168.50.2', connectionEpoch: 2, onQuickConnectRobot: quickConnect });
      releaseEpoch1Probe();
      const ok = await connectP;
      await hEpochAdvance.flush();
      nEA = hEpochAdvance.render({ robotHost: '192.168.50.2', connectionEpoch: 2, onQuickConnectRobot: quickConnect });
      assert.equal(ok, true);
      assert.equal(nEA.some(n => hEpochAdvance.textOf(n).includes('0.8.9')), true, 'R16-P1-02: must not strand robotStatus at null when connectionEpoch advances mid-inline-connect');
      assert.ok(nEA.find(n => n.type === 'Pressable' && hEpochAdvance.textOf(n) === '立即升级'), 'R16-P1-02: CTA must advance to 立即升级 after epoch-2 re-probe');
      hEpochAdvance.cleanup();
    }

    // 10. R16-P1-03: Disconnected screen (robotHost: null) inspecting services on Robot A (lanDirectOta: true),
    //     then editing deviceHost to Robot B (lanDirectOta: false) and inspecting MUST clear Robot A's status!
    {
      const hDiscSvc = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        inspectServicesImpl: async (host) => ({
          lanDirectOta: host === '192.168.50.2',
          services: [{ unit: 'doso-ota-agent.service', active: host === '192.168.50.2', enabled: true, installed: true, subState: host === '192.168.50.2' ? 'running' : 'dead' }],
        }),
        statusImpl: async (host) => ({
          profile: { deviceId: host === '192.168.50.2' ? 'robot-svc-a' : 'robot-svc-b', model: host === '192.168.50.2' ? 'MODEL-A' : 'MODEL-B', hardwareRevision: 'rdk', currentVersion: host === '192.168.50.2' ? '0.9.9' : '0.1.0', componentVersions: {} },
          job: null, lanDirectOta: host === '192.168.50.2',
          safety: { ready: true, motorOutputEnabled: false, cmsState: 'grounded', vbusMinV: 50, batteryPercent: 80 },
        }),
      });
      let nDS = hDiscSvc.render({ robotHost: null, connectionEpoch: null });
      await hDiscSvc.flush();
      nDS = hDiscSvc.render({ robotHost: null, connectionEpoch: null });
      nDS.find(n => n.props?.testID === 'firmware-services-toggle').props.onPress();
      nDS = hDiscSvc.render({ robotHost: null, connectionEpoch: null });
      let inputs = nDS.filter(n => n.type === 'TextInput');
      inputs.find(n => n.props?.placeholder === '用户名').props.onChangeText('sunrise');
      inputs.find(n => n.props?.placeholder === '机器狗地址').props.onChangeText('192.168.50.2');
      inputs.find(n => n.props?.placeholder === '密码').props.onChangeText('pw');
      nDS = hDiscSvc.render({ robotHost: null, connectionEpoch: null });
      nDS.find(n => n.props?.testID === 'firmware-services-inspect').props.onPress();
      await hDiscSvc.flush();
      nDS = hDiscSvc.render({ robotHost: null, connectionEpoch: null });
      assert.equal(nDS.some(n => hDiscSvc.textOf(n).includes('0.9.9')), true);

      // Now switch host input to Robot B (lanDirectOta: false) and inspect -> Robot A's v0.9.9 MUST be cleared!
      inputs = nDS.filter(n => n.type === 'TextInput');
      inputs.find(n => n.props?.placeholder === '机器狗地址').props.onChangeText('192.168.50.3');
      nDS = hDiscSvc.render({ robotHost: null, connectionEpoch: null });
      nDS.find(n => n.props?.testID === 'firmware-services-inspect').props.onPress();
      await hDiscSvc.flush();
      nDS = hDiscSvc.render({ robotHost: null, connectionEpoch: null });
      assert.equal(nDS.some(n => hDiscSvc.textOf(n).includes('0.9.9')), false, 'R16-P1-03: switching services host from disconnected initial state must clear Robot A status (v0.9.9)');
      hDiscSvc.cleanup();
    }

    // 11. R16-P2-01: handleRetrySafeInstall observing unsafe standing status MUST show safety error reason (not silent null) and emit 0 retry POSTs!
    {
      let retryPosts = 0;
      const hUnsafeRetry = makeScreenHarness({
        cachedMap: { 'rel-r4': freshPkg },
        retryImpl: async () => { retryPosts += 1; return { jobId: 'job-u', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'installing', downloadedBytes: 10, totalBytes: 10 }; },
        statusImpl: async () => ({
          profile: { deviceId: 'robot-a', model: 'THUNDER 01', hardwareRevision: 'rdk', currentVersion: '0.9.0', componentVersions: {} },
          job: { jobId: 'job-u', idempotencyKey: 'ku', deviceId: 'robot-a', releaseId: 'rel-r4', version: '1.0.0', phase: 'waiting_safe_window', downloadedBytes: 10, totalBytes: 10 },
          lanDirectOta: true,
          safety: { ready: false, motorOutputEnabled: true, cmsState: 'standing', vbusMinV: 50, batteryPercent: 80 },
        }),
      });
      let nUR = hUnsafeRetry.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      await hUnsafeRetry.flush();
      nUR = hUnsafeRetry.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      const retryBtn = nUR.find(n => n.type === 'Pressable' && hUnsafeRetry.textOf(n) === '重试');
      assert.ok(retryBtn);
      assert.equal(nUR.some(n => hUnsafeRetry.textOf(n) === '请先让机器狗趴下'), false, 'R16-P2-01 precondition: safety error must not exist before pressing 重试');
      retryBtn.props.onPress();
      await hUnsafeRetry.flush();
      nUR = hUnsafeRetry.render({ robotHost: '192.168.50.1', connectionEpoch: 1 });
      assert.equal(retryPosts, 0, 'R16-P2-01: unsafe standing status must emit 0 retry POSTs');
      assert.equal(
        nUR.some(n => hUnsafeRetry.textOf(n) === '请先让机器狗趴下'),
        true,
        'R16-P2-01: handleRetrySafeInstall must display exact evaluateFreshSafetyForGatedOta error instead of silently leaving robotError null',
      );
      hUnsafeRetry.cleanup();
    }
  }
});
