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
  extractSignedManifestHardwareRevision,
  fetchPublicStableFirmwareWithFetch,
  formatDirectOtaError,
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
  resolveDownloadHardwareRevision,
  runRobotSafePrepSequence,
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
  assert.ok(screenSrc.includes('启动异常，已自动退回原版本'));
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
  assert.ok(screenSrc.includes('回滚异常，需人工恢复'));
  assert.ok(screenSrc.includes('自检异常，正在回滚'));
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
});
