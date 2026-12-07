import assert from 'node:assert/strict';
import test from 'node:test';
import {
  callFirmwareOtaEndpoint,
  canCancelOtaPhase,
  describeBundleItemLabel,
  describeReleaseTitle,
  formatFirmwareBytes,
  formatFirmwarePhase,
  isDeviceOnlineFromStatus,
  isTerminalOtaPhase,
  partitionFirmwareReleases,
} from '../src/services/firmwareOtaCore.ts';

test('partitionFirmwareReleases prioritizes release_bundle and isolates adminOnly hardware firmware', () => {
  const releases = [
    {
      releaseId: 'rel-policy',
      version: '1.0.4',
      sequence: 202,
      channel: 'qa',
      model: 'THUNDER 01',
      hardwareRevision: 'rdk-s100p',
      artifactSizeBytes: 724464,
      artifactSha256: 'a'.repeat(64),
      artifactType: 'policy_package',
      policySlot: 'flat',
      adminOnly: false,
    },
    {
      releaseId: 'rel-bundle',
      version: '1.1.0',
      sequence: 200,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'rdk-s100p',
      artifactSizeBytes: 12_000_000,
      artifactSha256: 'b'.repeat(64),
      artifactType: 'release_bundle',
      adminOnly: false,
    },
    {
      releaseId: 'rel-esp32',
      version: '2026.11.27',
      sequence: 205,
      channel: 'stable',
      model: 'THUNDER 01',
      hardwareRevision: 'rdk-s100p',
      artifactSizeBytes: 512_000,
      artifactSha256: 'c'.repeat(64),
      artifactType: 'component_release',
      component: 'fw-esp32',
      adminOnly: true,
    },
  ];
  const { primaryRelease, userReleases, adminHardwareReleases } = partitionFirmwareReleases(releases);
  assert.equal(primaryRelease?.releaseId, 'rel-bundle');
  assert.deepEqual(userReleases.map((r) => r.releaseId), ['rel-policy', 'rel-bundle']);
  assert.deepEqual(adminHardwareReleases.map((r) => r.releaseId), ['rel-esp32']);
  assert.equal(describeReleaseTitle(releases[1]), '整机固件包');
  assert.equal(describeReleaseTitle(releases[2]), '外设控制板固件');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'high_platform' }), '高台越障策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'spin' }), '陀螺运动策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'handstand-spin' }), '陀螺运动策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'jumping' }), '跳跃运动策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'runjump' }), '助跑跳策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'backflip' }), '后空翻策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-broadjump', artifactType: 'policy_package', policySlot: 'broadjump' }), '跳跃策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-runjump', artifactType: 'policy_package', policySlot: 'runjump' }), '助跑跳策略');
  assert.equal(describeBundleItemLabel({ component: 'policy-backflip', artifactType: 'policy_package', policySlot: 'backflip' }), '后空翻策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'elbow_flat' }), '全肘平地运动策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'elbow_stairs' }), '全肘爬楼越障策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'elbow_platform' }), '全肘高台越障策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'elbow_spin' }), '全肘陀螺运动策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'elbow-jump' }), '全肘跳跃运动策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'elbow_height' }), '全肘机身高度策略');
  assert.equal(describeReleaseTitle({ ...releases[0], policySlot: 'elbow_recovery' }), '全肘自主起身策略');
});

test('phase, byte, and online helpers format cleanly', () => {
  assert.equal(formatFirmwarePhase('downloading'), '下载中');
  assert.equal(formatFirmwarePhase('waiting_safe_window'), '待安全条件');
  assert.equal(formatFirmwarePhase('succeeded'), '更新完成');
  assert.equal(isTerminalOtaPhase('succeeded'), true);
  assert.equal(isTerminalOtaPhase('downloading'), false);
  assert.equal(canCancelOtaPhase('downloading'), true);
  assert.equal(canCancelOtaPhase('waiting_safe_window'), true);
  assert.equal(canCancelOtaPhase('installing'), false);
  assert.equal(formatFirmwareBytes(724464), '707 KB');
  assert.equal(formatFirmwareBytes(2 * 1024 * 1024), '2.0 MB');
  assert.equal(isDeviceOnlineFromStatus({ deviceId: '1', lastSeenAgeMs: 2154 }), true);
  assert.equal(isDeviceOnlineFromStatus({ deviceId: '1', lastSeenAgeMs: 120_000 }), false);
});

test('callFirmwareOtaEndpoint handles 403 firmware_admin_only and 200 responses', async () => {
  const ok = await callFirmwareOtaEndpoint(
    { action: 'devices' },
    {
      accessToken: 'tok-123',
      baseUrl: 'https://api-test.dosorobotics.com',
      publishableKey: 'anon',
      fetchImpl: async () =>
        new Response(JSON.stringify({ isAdmin: true, devices: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    },
  );
  assert.deepEqual(ok, { isAdmin: true, devices: [] });

  await assert.rejects(
    () =>
      callFirmwareOtaEndpoint(
        { action: 'start', deviceId: '13131313-1313-4131-8131-131313131313', releaseId: 'rel-bms', idempotencyKey: 'k1' },
        {
          accessToken: 'tok-123',
          baseUrl: 'https://api-test.dosorobotics.com',
          fetchImpl: async () =>
            new Response(JSON.stringify({ error: { code: 'firmware_admin_only', message: 'Admin required' } }), {
              status: 403,
              headers: { 'content-type': 'application/json' },
            }),
        },
      ),
    /仅管理员可升级底层固件/,
  );

  for (const [status, code, expected] of [
    [409, 'release_revoked', /该版本已撤回/],
    [409, 'release_paused', /该版本已暂停/],
    [409, 'job_already_active', /设备正在更新/],
    [409, 'job_already_terminal', /任务已结束/],
    [409, 'job_not_cancellable', /安装中无法取消/],
    [409, 'job_cancel_too_late', /安装中无法取消/],
    [503, 'firmware_ota_unavailable', /更新服务异常/],
  ]) {
    await assert.rejects(
      () =>
        callFirmwareOtaEndpoint(
          { action: 'start', deviceId: '13131313-1313-4131-8131-131313131313', releaseId: 'rel-1', idempotencyKey: 'k2' },
          {
            accessToken: 'tok-123',
            baseUrl: 'https://api-test.dosorobotics.com',
            fetchImpl: async () =>
              new Response(JSON.stringify({ error: { code, message: 'err' } }), {
                status,
                headers: { 'content-type': 'application/json' },
              }),
          },
        ),
      expected,
    );
  }

  const jobsRes = await callFirmwareOtaEndpoint(
    { action: 'jobs', deviceId: '13131313-1313-4131-8131-131313131313', limit: 10 },
    {
      accessToken: 'tok-123',
      baseUrl: 'https://api-test.dosorobotics.com',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            jobs: [
              {
                jobId: 'job-1',
                deviceId: '13131313-1313-4131-8131-131313131313',
                releaseId: 'rel-1',
                idempotencyKey: 'k1',
                phase: 'rolled_back',
                phaseHistory: [
                  { phase: 'scheduled', atMs: 1000 },
                  { phase: 'rolled_back', atMs: 2000, message: 'health_timeout' },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    },
  );
  assert.equal(jobsRes.jobs.length, 1);
  assert.equal(jobsRes.jobs[0].phaseHistory?.length, 2);
});
