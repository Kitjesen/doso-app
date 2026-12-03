import { assertEquals } from "jsr:@std/assert@1";
import {
  handleFirmwareOta,
  isAdminOnlyRelease,
  scrubOtaMessage,
} from "../firmware-ota/handler.ts";

const DEVICE_ID = "13131313-1313-4131-8131-131313131313";
const USER_ID = "e934cee0-2b14-45f9-bcf7-2679cb9ef372";

const SAMPLE_RELEASES = [
  {
    releaseId: "rel-bundle-1",
    version: "1.0.0",
    sequence: 10,
    channel: "stable",
    model: "THUNDER 01",
    hardwareRevision: "rdk-s100p",
    artifactSizeBytes: 10_000_000,
    artifactSha256: "a".repeat(64),
    artifactType: "release_bundle",
  },
  {
    releaseId: "rel-bms-1",
    version: "0.43.0",
    sequence: 11,
    channel: "stable",
    model: "THUNDER 01",
    hardwareRevision: "rdk-s100p",
    artifactSizeBytes: 200_000,
    artifactSha256: "b".repeat(64),
    artifactType: "component_release",
    component: "fw-bms",
  },
  {
    releaseId: "rel-qa-brainstem-1",
    version: "0.0.4",
    sequence: 12,
    channel: "qa",
    model: "THUNDER 01",
    hardwareRevision: "rdk-s100p",
    artifactSizeBytes: 4_100_000,
    artifactSha256: "c".repeat(64),
    artifactType: "brainstem_release",
  },
];

function mockAuth(role: "user" | "admin", owned = true) {
  const row = owned
    ? { id: DEVICE_ID, display_name: "THUNDER 研发机 003", serial_number: "THUNDER-DEV-003" }
    : null;
  const builder = {
    select: () => builder,
    eq: () => builder,
    order: () => Promise.resolve({ data: row ? [row] : [], error: null }),
    maybeSingle: () => Promise.resolve({ data: row, error: null }),
  };
  const db = { from: () => builder };
  return async () => ({
    caller: {
      token: "tok",
      user: { id: USER_ID },
      sessionId: "sess-1",
      role,
      accountStatus: "active",
      aal: "aal1",
      profile: {},
    },
    db,
    userDb: db,
  }) as never;
}

const mockEnv = (name: string) =>
  name === "DOSO_OTA_RELEASE_URL"
    ? "http://127.0.0.1:8140"
    : name === "DOSO_OTA_RELEASE_TOKEN"
    ? "t".repeat(32)
    : undefined;

const mockFetch: typeof fetch = async (input) => {
  const url = String(input);
  if (url.endsWith("/status")) {
    return new Response(JSON.stringify({ deviceId: DEVICE_ID, firmwareVersion: "v0.0.3" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  if (url.endsWith("/firmware/releases")) {
    return new Response(JSON.stringify(SAMPLE_RELEASES), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  if (url.endsWith("/firmware/jobs")) {
    return new Response(
      JSON.stringify({
        jobId: "job-1",
        deviceId: DEVICE_ID,
        releaseId: "rel-bms-1",
        idempotencyKey: "k-1",
        phase: "scheduled",
      }),
      { status: 201, headers: { "content-type": "application/json" } },
    );
  }
  return new Response("not found", { status: 404 });
};

Deno.test("isAdminOnlyRelease gates hardware firmware components and non-stable channels", () => {
  assertEquals(isAdminOnlyRelease({ artifactType: "release_bundle", channel: "stable" }), false);
  assertEquals(isAdminOnlyRelease({ artifactType: "policy_package", channel: "stable" }), false);
  assertEquals(isAdminOnlyRelease({ artifactType: "component_release", component: "voice", channel: "stable" }), false);
  assertEquals(isAdminOnlyRelease({ artifactType: "brainstem_release", channel: "qa" }), true);
  assertEquals(isAdminOnlyRelease({ artifactType: "brainstem_release", channel: "dev" }), true);
  assertEquals(isAdminOnlyRelease({ artifactType: "release_bundle" }), true);
  assertEquals(isAdminOnlyRelease({ artifactType: "component_release", component: "fw-esp32", channel: "stable" }), true);
  assertEquals(isAdminOnlyRelease({ artifactType: "component_release", component: "fw-bms", channel: "stable" }), true);
  assertEquals(isAdminOnlyRelease({ artifactType: "component_release", component: "ota", channel: "stable" }), true);
});

Deno.test("regular user sees stable bundle only and is blocked from starting fw-bms or qa releases", async () => {
  const inspectResp = await handleFirmwareOta(
    new Request("https://api-test.dosorobotics.com/functions/v1/firmware-ota", {
      method: "POST",
      body: JSON.stringify({ action: "inspect", deviceId: DEVICE_ID }),
    }),
    { authenticate: mockAuth("user"), env: mockEnv, fetch: mockFetch },
  );
  assertEquals(inspectResp.status, 200);
  const inspectBody = await inspectResp.json();
  assertEquals(inspectBody.isAdmin, false);
  assertEquals(inspectBody.releases.length, 1);
  assertEquals(inspectBody.releases[0].releaseId, "rel-bundle-1");

  const startResp = await handleFirmwareOta(
    new Request("https://api-test.dosorobotics.com/functions/v1/firmware-ota", {
      method: "POST",
      body: JSON.stringify({
        action: "start",
        deviceId: DEVICE_ID,
        releaseId: "rel-bms-1",
        idempotencyKey: "k-1",
      }),
    }),
    { authenticate: mockAuth("user"), env: mockEnv, fetch: mockFetch },
  );
  assertEquals(startResp.status, 403);
  const errBody = await startResp.json();
  assertEquals(errBody.error.code, "firmware_admin_only");

  const startQaResp = await handleFirmwareOta(
    new Request("https://api-test.dosorobotics.com/functions/v1/firmware-ota", {
      method: "POST",
      body: JSON.stringify({
        action: "start",
        deviceId: DEVICE_ID,
        releaseId: "rel-qa-brainstem-1",
        idempotencyKey: "k-qa-1",
      }),
    }),
    { authenticate: mockAuth("user"), env: mockEnv, fetch: mockFetch },
  );
  assertEquals(startQaResp.status, 403);
  const errQaBody = await startQaResp.json();
  assertEquals(errQaBody.error.code, "firmware_admin_only");
});

Deno.test("admin sees stable, qa, and hardware releases and can start fw-bms", async () => {
  const inspectResp = await handleFirmwareOta(
    new Request("https://api-test.dosorobotics.com/functions/v1/firmware-ota", {
      method: "POST",
      body: JSON.stringify({ action: "inspect", deviceId: DEVICE_ID }),
    }),
    { authenticate: mockAuth("admin"), env: mockEnv, fetch: mockFetch },
  );
  assertEquals(inspectResp.status, 200);
  const inspectBody = await inspectResp.json();
  assertEquals(inspectBody.isAdmin, true);
  assertEquals(inspectBody.releases.length, 3);

  const startResp = await handleFirmwareOta(
    new Request("https://api-test.dosorobotics.com/functions/v1/firmware-ota", {
      method: "POST",
      body: JSON.stringify({
        action: "start",
        deviceId: DEVICE_ID,
        releaseId: "rel-bms-1",
        idempotencyKey: "k-1",
      }),
    }),
    { authenticate: mockAuth("admin"), env: mockEnv, fetch: mockFetch },
  );
  assertEquals(startResp.status, 201);
  const body = await startResp.json();
  assertEquals(body.job.jobId, "job-1");
});

Deno.test("strips signed manifest from job responses, decodes version/size, preserves 202, and filters is_simulated", async () => {
  const filters: Array<[string, unknown]> = [];
  const builder = {
    select: () => builder,
    eq(col: string, val: unknown) {
      filters.push([col, val]);
      return builder;
    },
    order: () => Promise.resolve({ data: [], error: null }),
    maybeSingle: () =>
      Promise.resolve({
        data: { id: DEVICE_ID, display_name: "Dog3", serial_number: "SN-3" },
        error: null,
      }),
  };
  const db = { from: () => builder };
  const auth = (async () => ({
    caller: {
      token: "tok",
      user: { id: USER_ID },
      sessionId: "sess-1",
      role: "user",
      accountStatus: "active",
      aal: "aal1",
      profile: {},
    },
    db,
    userDb: db,
  })) as never;

  const rawPayload = btoa(JSON.stringify({
    version: "1.0.5",
    artifactSizeBytes: 724464,
    artifactUrl: "https://oss-secret.example/pkg.tar.gz?Expires=999",
  })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  const fetchWithManifest: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/firmware/releases")) {
      return new Response(JSON.stringify([SAMPLE_RELEASES[0]]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/firmware/jobs")) {
      return new Response(
        JSON.stringify({
          jobId: "job-202",
          deviceId: DEVICE_ID,
          releaseId: "rel-bundle-1",
          idempotencyKey: "k-202",
          phase: "waiting_safe_window",
          bytesDownloaded: 724464,
          currentVersion: "1.0.0",
          manifest: { payload: rawPayload, signature: "secret-sig" },
        }),
        { status: 202, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const resp = await handleFirmwareOta(
    new Request("https://api.dosorobotics.com/functions/v1/firmware-ota", {
      method: "POST",
      body: JSON.stringify({
        action: "start",
        deviceId: DEVICE_ID,
        releaseId: "rel-bundle-1",
        idempotencyKey: "k-202",
      }),
    }),
    { authenticate: auth, env: mockEnv, fetch: fetchWithManifest },
  );

  assertEquals(resp.status, 202);
  const body = await resp.json();
  assertEquals(body.job.manifest, undefined);
  assertEquals(body.job.targetVersion, "1.0.5");
  assertEquals(body.job.totalBytes, 724464);
  assertEquals(body.job.phase, "waiting_safe_window");
  assertEquals(
    filters.some(([col, val]) => col === "is_simulated" && val === false),
    true,
  );
});

Deno.test("isAdminOnlyRelease gates bundles containing hardware firmware or ota items", () => {
  assertEquals(
    isAdminOnlyRelease({
      artifactType: "release_bundle",
      channel: "stable",
      bundleItems: [
        { component: "brainstem", version: "1.0.0" },
        { component: "policy-flat", version: "1.0.0" },
      ],
    }),
    false,
  );
  assertEquals(
    isAdminOnlyRelease({
      artifactType: "release_bundle",
      channel: "stable",
      bundleItems: [
        { component: "brainstem", version: "1.0.0" },
        { component: "fw-bms", version: "0.43.0" },
      ],
    }),
    true,
  );
  assertEquals(
    isAdminOnlyRelease({
      artifactType: "release_bundle",
      channel: "stable",
      bundleItems: [{ component: "ota", version: "0.2.0" }],
    }),
    true,
  );
  assertEquals(
    isAdminOnlyRelease({ artifactType: "component_release", channel: "stable" }),
    true,
  );
});

Deno.test("preserves release metadata, hides paused/revoked from users, blocks start, and scrubs audit trail", async () => {
  const richReleases = [
    {
      releaseId: "rel-motion-active",
      version: "1.2.0",
      sequence: 225,
      channel: "stable",
      model: "THUNDER 01",
      hardwareRevision: "arm64-universal",
      artifactSizeBytes: 12_000_000,
      artifactSha256: "a".repeat(64),
      artifactType: "release_bundle",
      minAppVersion: "0.0.5",
      requires: { brainstem: "1.2.0" },
      bundleItems: [
        {
          component: "brainstem",
          version: "1.2.0",
          artifactType: "brainstem_release",
          artifactSizeBytes: 8_000_000,
        },
        {
          component: "policy-flat",
          version: "1.1.0",
          artifactType: "policy_package",
          policySlot: "flat",
          artifactSizeBytes: 4_000_000,
        },
      ],
      changelog: "步态与低电保护升级",
      publishedAtMs: 1_760_000_000_000,
      status: "active",
    },
    {
      releaseId: "rel-motion-paused",
      version: "1.2.1",
      sequence: 226,
      channel: "stable",
      model: "THUNDER 01",
      hardwareRevision: "arm64-universal",
      artifactSizeBytes: 8_000_000,
      artifactSha256: "b".repeat(64),
      artifactType: "brainstem_release",
      status: "paused",
      statusReason: "canary_check",
    },
    {
      releaseId: "rel-motion-revoked",
      version: "1.2.2",
      sequence: 227,
      channel: "stable",
      model: "THUNDER 01",
      hardwareRevision: "arm64-universal",
      artifactSizeBytes: 8_000_000,
      artifactSha256: "c".repeat(64),
      artifactType: "brainstem_release",
      status: "revoked",
      statusReason: "regression_detected",
    },
    {
      releaseId: "rel-bundle-admin",
      version: "1.2.3",
      sequence: 228,
      channel: "stable",
      model: "THUNDER 01",
      hardwareRevision: "arm64-universal",
      artifactSizeBytes: 9_000_000,
      artifactSha256: "d".repeat(64),
      artifactType: "release_bundle",
      bundleItems: [
        { component: "brainstem", version: "1.2.3" },
        { component: "fw-bms", version: "0.44.0" },
      ],
      status: "revoked",
      statusReason: "admin_internal_recall",
    },
  ];

  const rawJobs = [
    {
      jobId: "job-active-1",
      deviceId: DEVICE_ID,
      releaseId: "rel-motion-active",
      idempotencyKey: "k-active",
      phase: "waiting_safe_window",
      bytesDownloaded: 12_000_000,
      message:
        "motor_output_enabled after https://bucket.oss.example/pkg.tar.gz?OSSAccessKeyId=LTAI_SECRET&Signature=SIG_LEAK Bearer tok_leak\n--- logs ---\nraw journal dump",
      phaseHistory: [
        {
          phase: "downloading",
          atMs: 1000,
          message: "GET https://oss.example/a.tar.gz?Signature=ABC",
        },
        {
          phase: "waiting_safe_window",
          atMs: 2000,
          message: "motor_output_enabled",
        },
      ],
      createdAtMs: 1000,
      updatedAtMs: 2000,
    },
    {
      jobId: "job-rb-0",
      deviceId: DEVICE_ID,
      releaseId: "rel-motion-revoked",
      idempotencyKey: "k-rb",
      phase: "rolled_back",
      bytesDownloaded: 8_000_000,
      currentVersion: "1.1.0",
      message: "health_boot_id_mismatch\n--- logs ---\nsecret tail",
      createdAtMs: 500,
      updatedAtMs: 900,
    },
  ];

  const richFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/status")) {
      return new Response(
        JSON.stringify({
          deviceId: DEVICE_ID,
          firmwareVersion: "1.1.0",
          safety: {
            motorOutputEnabled: false,
            cmsState: "grounded",
            lowVoltageLockout: false,
            batteryAlert: "normal",
          },
          localJob: {
            jobId: "job-active-1",
            origin: "cloud",
            releaseId: "rel-motion-active",
            phase: "waiting_safe_window",
            error: "https://oss.example/f.tar.gz?Signature=STATUS_LEAK",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/firmware/releases")) {
      return new Response(JSON.stringify(richReleases), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/firmware/jobs?limit=")) {
      return new Response(JSON.stringify(rawJobs), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/cancel")) {
      return new Response(JSON.stringify({ error: "job_already_terminal" }), {
        status: 409,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("not found", { status: 404 });
  };

  // Regular user: sees only active non-admin bundle with full metadata, scrubbed activeJob/recentJobs/status.
  const userInspect = await handleFirmwareOta(
    new Request("https://api-test.dosorobotics.com/functions/v1/firmware-ota", {
      method: "POST",
      body: JSON.stringify({ action: "inspect", deviceId: DEVICE_ID }),
    }),
    { authenticate: mockAuth("user"), env: mockEnv, fetch: richFetch },
  );
  assertEquals(userInspect.status, 200);
  const userBody = await userInspect.json();
  assertEquals(userBody.releases.length, 1);
  assertEquals(userBody.releases[0].releaseId, "rel-motion-active");
  assertEquals(userBody.releases[0].minAppVersion, "0.0.5");
  assertEquals(userBody.releases[0].changelog, "步态与低电保护升级");
  assertEquals(userBody.releases[0].bundleItems.length, 2);
  assertEquals(userBody.releases[0].publishedAtMs, 1_760_000_000_000);
  assertEquals(userBody.releases[0].status, "active");

  assertEquals(userBody.activeJob.jobId, "job-active-1");
  assertEquals(userBody.activeJob.message.includes("LTAI_SECRET"), false);
  assertEquals(userBody.activeJob.message.includes("SIG_LEAK"), false);
  assertEquals(userBody.activeJob.message.includes("tok_leak"), false);
  assertEquals(userBody.activeJob.message.includes("raw journal dump"), false);
  assertEquals(userBody.activeJob.message.includes("?<redacted>"), true);
  assertEquals(userBody.activeJob.phaseHistory.length, 2);
  assertEquals(
    userBody.activeJob.phaseHistory[0].message.includes("ABC"),
    false,
  );
  assertEquals(userBody.recentJobs.length, 2);
  assertEquals(userBody.status.localJob.error.includes("STATUS_LEAK"), false);
  assertEquals(userBody.status.localJob.error.includes("?<redacted>"), true);

  // Admin: sees paused, revoked, and admin-bundle releases too.
  const adminInspect = await handleFirmwareOta(
    new Request("https://api-test.dosorobotics.com/functions/v1/firmware-ota", {
      method: "POST",
      body: JSON.stringify({ action: "inspect", deviceId: DEVICE_ID }),
    }),
    { authenticate: mockAuth("admin"), env: mockEnv, fetch: richFetch },
  );
  assertEquals(adminInspect.status, 200);
  const adminBody = await adminInspect.json();
  assertEquals(adminBody.releases.length, 4);

  // Non-admin probing a revoked admin-only release must receive 403 firmware_admin_only (no lifecycle leak).
  const userProbeAdminResp = await handleFirmwareOta(
    new Request("https://api-test.dosorobotics.com/functions/v1/firmware-ota", {
      method: "POST",
      body: JSON.stringify({
        action: "start",
        deviceId: DEVICE_ID,
        releaseId: "rel-bundle-admin",
        idempotencyKey: "k-probe-admin",
      }),
    }),
    { authenticate: mockAuth("user"), env: mockEnv, fetch: richFetch },
  );
  assertEquals(userProbeAdminResp.status, 403);
  const userProbeErr = await userProbeAdminResp.json();
  assertEquals(userProbeErr.error.code, "firmware_admin_only");

  // Starting paused or revoked release returns 409 even for admins.
  for (const [relId, expectedCode] of [
    ["rel-motion-paused", "release_paused"],
    ["rel-motion-revoked", "release_revoked"],
  ] as const) {
    const startResp = await handleFirmwareOta(
      new Request("https://api-test.dosorobotics.com/functions/v1/firmware-ota", {
        method: "POST",
        body: JSON.stringify({
          action: "start",
          deviceId: DEVICE_ID,
          releaseId: relId,
          idempotencyKey: `k-${relId}`,
        }),
      }),
      { authenticate: mockAuth("admin"), env: mockEnv, fetch: richFetch },
    );
    assertEquals(startResp.status, 409);
    const errBody = await startResp.json();
    assertEquals(errBody.error.code, expectedCode);
  }

  // Dedicated action: "jobs" returns scrubbed audit history.
  const jobsResp = await handleFirmwareOta(
    new Request("https://api-test.dosorobotics.com/functions/v1/firmware-ota", {
      method: "POST",
      body: JSON.stringify({ action: "jobs", deviceId: DEVICE_ID, limit: 5 }),
    }),
    { authenticate: mockAuth("user"), env: mockEnv, fetch: richFetch },
  );
  assertEquals(jobsResp.status, 200);
  const jobsBody = await jobsResp.json();
  assertEquals(jobsBody.jobs.length, 2);
  assertEquals(jobsBody.jobs[1].phase, "rolled_back");
  assertEquals(jobsBody.jobs[1].message, "health_boot_id_mismatch");

  // Upstream 409 string error on cancel propagates exact code cleanly.
  const cancelResp = await handleFirmwareOta(
    new Request("https://api-test.dosorobotics.com/functions/v1/firmware-ota", {
      method: "POST",
      body: JSON.stringify({
        action: "cancel",
        deviceId: DEVICE_ID,
        jobId: "job-rb-0",
      }),
    }),
    { authenticate: mockAuth("user"), env: mockEnv, fetch: richFetch },
  );
  assertEquals(cancelResp.status, 409);
  const cancelErr = await cancelResp.json();
  assertEquals(cancelErr.error.code, "job_already_terminal");

  // Direct scrubOtaMessage checks.
  const scrubbedAdmin = scrubOtaMessage(
    "OSS ak123:sig456 https://a.b/x?k=v\n--- logs ---\nline1",
    true,
  );
  assertEquals(scrubbedAdmin.includes("sig456"), false);
  assertEquals(scrubbedAdmin.includes("k=v"), false);
  assertEquals(scrubbedAdmin.includes("line1"), true);
});
