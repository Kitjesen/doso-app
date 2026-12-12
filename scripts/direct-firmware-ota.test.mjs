import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  buildPublicFirmwareLatestUrl,
  buildRobotOtaOrigin,
  buildRobotSafetyChecks,
  cancelRobotLocalOtaJobWithFetch,
  compareFirmwareVersions,
  DEFAULT_ROBOT_HW_REV,
  describeRobotServiceLabel,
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
  packagesRequireSafetyGate,
  parsePublicFirmwareLatestPayload,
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
      if (url.endsWith('/v1/ota/jobs')) return { status: 201, body: JSON.stringify({ jobId: 'job-99', version: '0.0.16', phase: 'scheduled', totalBytes: 500, downloadedBytes: 0 }) };
      return { status: 200, body: JSON.stringify({ jobId: 'job-99', version: '0.0.16', phase: 'cancelled', totalBytes: 500, downloadedBytes: 0 }) };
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
    manifestExpiresAtMs: Date.now() + 60_000,
    artifacts: [{ version: '0.0.16', artifactSizeBytes: 500, artifactSha256: 'b'.repeat(64), downloadUrl: 'https://api.dosorobotics.com/ota/x', cacheKey: 'k1' }],
    bootstrapAgent: null,
  }), /wifi_drop/);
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

  const [fwScreenSource, appSource] = await Promise.all([
    readFile(new URL('../src/screens/FirmwareUpdateScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../App.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(fwScreenSource, /const canControlActiveTarget = Boolean\(/, 'FirmwareUpdateScreen must gate safe-prep on activeRobotHost === robotHost');
  assert.match(fwScreenSource, /const otaTransferActive = pushing \|\| serviceInitializing \|\| safeStateBusy \|\| Boolean\(activeJob && !isTerminalOtaPhase\(activeJob\.phase\)\)/, 'FirmwareUpdateScreen must block target switching during safe-state prep, active OTA transfer, or nonterminal job');
  assert.match(fwScreenSource, /function evaluateFreshSafetyForGatedOta\([\s\S]*?if \(!status \|\| !status\.safety\) \{\s*return \{ ok: false, reason: '安全状态未确认' \};/, 'gated firmware must fail closed whenever status or safety telemetry is null');
  assert.match(fwScreenSource, /waitForSafeRobotStatus[\s\S]*?const ready = evaluateFreshSafetyForGatedOta\(status\)\.ok;/, 'waitForSafeRobotStatus must never treat missing safety as ready');
  assert.match(fwScreenSource, /handleSafePrepAndPush[\s\S]*?waitForSafeRobotStatus\(targetHost\)[\s\S]*?activeRobotHostRef\.current !== targetHost[\s\S]*?evaluateFreshSafetyForGatedOta\(fresh\)/, 'handleSafePrepAndPush must recheck active target and fresh safety checks before starting upload');
  assert.match(fwScreenSource, /handleRetrySafeInstall[\s\S]*?evaluateFreshSafetyForGatedOta\(freshStatus\)/, 'handleRetrySafeInstall must verify fresh safety status before retrying install');
  assert.match(fwScreenSource, /if \(selectedNeedsSafety && powerBlocked\) \{\s*return \{\s*label: selectedGroups\.length > 1 \? `升级已选 \$\{selectedGroups\.length\} 项` : '立即升级',\s*disabled: true,/, 'power-blocked/unknown safety must keep the stable upgrade action label on the disabled button');
  assert.match(fwScreenSource, /const \[jobUnreachable, setJobUnreachable\] = useState\(false\);/, 'unreachable firmware job must stay pending until reconciled');
  assert.match(fwScreenSource, /const reconcileTerminalJobBatch = useCallback\([\s\S]*?const hostChanged = verifiedHost !== pending\.host;[\s\S]*?runPushBatchRef\.current\?\.\(pending\.remaining, verifiedHost, nextCompleted\);/, 'terminal OTA batch continuation must resume on the host that confirmed status, not a stale pre-interruption host');
  assert.match(fwScreenSource, /const reconcileMissingJob = useCallback\([\s\S]*?const pendingDeviceId = pending\.deviceId\?\.trim\(\) \|\| null;[\s\S]*?const liveDeviceId = profile\?\.deviceId\?\.trim\(\) \|\| null;[\s\S]*?const sameDeviceConfirmed = Boolean\(pendingDeviceId && liveDeviceId && pendingDeviceId === liveDeviceId\);[\s\S]*?sameDeviceConfirmed[\s\S]*?!isReleaseNewerThanRobot\(pending\.currentPkg\.release, profile!\)[\s\S]*?runPushBatchRef\.current\?\.\(pending\.remaining, verifiedHost, nextCompleted\)[\s\S]*?if \(nextCount < 2\) \{\s*return true;/, 'missing OTA job must require confirmed matching deviceId, tolerate transient first miss across manual and poll paths, and retain pendingBatchRef while outcome is unknown');
  assert.match(fwScreenSource, /const inFlightRobotRefreshRef = useRef<\{/, 'FirmwareUpdateScreen must deduplicate concurrent same-host OTA probes during inline connect');
  assert.match(fwScreenSource, /const existing = inFlightRobotRefreshRef\.current;\s*if \(existing && existing\.host === targetHost\) \{[\s\S]*?return existing\.promise;\s*\}/, 'concurrent same-host refreshRobot calls must share the in-flight promise');
  assert.match(fwScreenSource, /const otaTransferActiveRef = useRef\(otaTransferActive\);[\s\S]*?const targetIntentGenRef = useRef\(0\);/, 'FirmwareUpdateScreen must track live transfer state and target intent generation across async awaits');
  assert.match(fwScreenSource, /const switchActiveTargetForServiceHost = useCallback\([\s\S]*?if \(otaTransferActiveRef\.current\) \{\s*return false;\s*\}[\s\S]*?if \(expectedIntentGen !== undefined && targetIntentGenRef\.current !== expectedIntentGen\) \{\s*return false;\s*\}/, 'service host target switch must recheck live transfer lock and target intent generation after await');
  assert.match(fwScreenSource, /if \(wasUnreachable\) \{\s*setRobotError\(\(prev\) => \(prev === '设备失联，待重连确认' \? null : prev\)\);\s*\}/, 'routine 1.5s status polls must preserve action errors while clearing only reconnect notice');
  assert.match(fwScreenSource, /const unreachableThresholdMs = isRestarting \? 90_000 : 20_000;[\s\S]*?\.catch\(\(\) => \{\s*if \(!mountedRef\.current \|\| activeRobotHostRef\.current !== polledHost\) return;\s*unreachableSinceMs \?\?= Date\.now\(\);\s*if \(Date\.now\(\) - unreachableSinceMs > unreachableThresholdMs\) \{[\s\S]*?setRobotStatus\(null\);\s*setJobUnreachable\(true\);/, 'sustained unreachability must be tracked for every nonterminal OTA phase (90s restart grace, 20s otherwise)');
  assert.match(fwScreenSource, /const \[robotServicesHost, setRobotServicesHost\] = useState<string \| null>\(null\);/, 'service snapshot must be bound to the host that supplied it');
  assert.match(fwScreenSource, /const servicesForTarget = robotServicesHost === targetHost \? robotServices : null;/, 'service actions must refuse stale snapshots from a different host');
  assert.match(fwScreenSource, /handleInlineConnect[\s\S]*?refreshRobot\(cleanHost, \{ syncCloud: true \}\)/, 'winning inline connect robot read must refresh cloud catalog for the newly connected target');
  const refreshCloudIdx = fwScreenSource.indexOf('const refreshCloud = useCallback(');
  const refreshRobotIdx = fwScreenSource.indexOf('const refreshRobot = useCallback(');
  assert.ok(refreshCloudIdx > 0 && refreshRobotIdx > refreshCloudIdx, 'refreshCloud must be initialized before refreshRobot and handleInlineConnect');
  assert.match(fwScreenSource, /selectNonConflictingGroupIds\(firmwareGroups\)/, 'Select All must use conflict resolution');
  assert.match(fwScreenSource, /const cachePromise = loadCachedFirmwarePackages\(\)[\s\S]*?setCachedPackages\(cachedMap\)/, 'cached packages must publish immediately without awaiting cloud or robot network checks');
  assert.match(fwScreenSource, /if \(targetHost\) \{[\s\S]*?const robotPromise = refreshRobot\(targetHost\);[\s\S]*?const expectedRobotSeq = robotRefreshSeqRef\.current;[\s\S]*?const robot = await robotPromise;[\s\S]*?refreshAllSeqRef\.current !== allSeq[\s\S]*?robotRefreshSeqRef\.current !== expectedRobotSeq[\s\S]*?await refreshCloud\(robot\?\.profile \?\? null, null\);/, 'superseded robot refresh must abort before calling refreshCloud');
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
    /const runPushBatch = useCallback\([\s\S]*?const verifyGatedTargetSafety = async \(\): Promise<boolean> => \{[\s\S]*?readRobotLocalOtaStatus\(targetHost\)[\s\S]*?activeRobotHostRef\.current !== targetHost[\s\S]*?evaluateFreshSafetyForGatedOta\(freshTargetStatus\)[\s\S]*?for \(let i = 0; i < ordered\.length; i \+= 1\) \{[\s\S]*?const requiresSafetyGate = packagesRequireSafetyGate\(\[pkg\]\);[\s\S]*?if \(requiresSafetyGate && !\(await verifyGatedTargetSafety\(\)\)\) \{\s*return;\s*\}/,
    'runPushBatch must re-verify fresh robot safety telemetry on targetHost before every gated package inside the batch loop',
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
