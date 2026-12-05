import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  checkAndroidApkUpdate,
  DEFAULT_OTA_BASE_URL,
  formatApkSize,
  formatAppUpdateStatus,
  resolveOtaBaseUrl,
  resolveOtaChannel,
  validateApkDownloadUrl,
} from '../src/features/app-update/androidApkUpdater.ts';
import {
  formatInstalledAppVersionLabel,
  INSTALLED_APP_VERSION_CODE,
  INSTALLED_APP_VERSION_NAME,
} from '../src/features/app-update/appVersion.ts';

test('appVersion matches expo version and android versionCode in app.json', async () => {
  const raw = await readFile(new URL('../app.json', import.meta.url), 'utf8');
  const parsed = JSON.parse(raw);
  assert.equal(INSTALLED_APP_VERSION_NAME, parsed.expo.version);
  assert.equal(INSTALLED_APP_VERSION_CODE, parsed.expo.android.versionCode);
  assert.equal(
    formatInstalledAppVersionLabel(),
    `${parsed.expo.version} (${parsed.expo.android.versionCode})`,
  );
});

test('DEFAULT_OTA_BASE_URL uses formal production domain and resolveOtaBaseUrl validates schemes', () => {
  assert.equal(DEFAULT_OTA_BASE_URL, 'https://api.dosorobotics.com/ota');
  assert.equal(resolveOtaBaseUrl(undefined), 'https://api.dosorobotics.com/ota');
  assert.equal(resolveOtaBaseUrl('  '), 'https://api.dosorobotics.com/ota');
  assert.equal(resolveOtaBaseUrl('https://api.dosorobotics.com/ota///'), 'https://api.dosorobotics.com/ota');
  assert.equal(resolveOtaBaseUrl('http://127.0.0.1:8140/'), 'http://127.0.0.1:8140');
  assert.throws(() => resolveOtaBaseUrl('http://api.dosorobotics.com/ota'), /Unsupported OTA URL scheme/);
  assert.throws(() => resolveOtaBaseUrl('https://user:pass@api.dosorobotics.com/ota'), /credentials/);
  assert.throws(() => resolveOtaBaseUrl('https://api.dosorobotics.com/ota?foo=bar'), /query/);
});

test('validateApkDownloadUrl allows signed HTTPS OSS URLs and rejects insecure URLs', () => {
  const ossUrl = 'https://doso-ota-prod-shanghai.oss-cn-shanghai.aliyuncs.com/apps/android/prod/doso.apk?Expires=1800000000&Signature=abc';
  assert.equal(validateApkDownloadUrl(ossUrl), ossUrl);
  assert.throws(() => validateApkDownloadUrl('http://example.com/app.apk'), /Unsupported OTA URL scheme/);
  assert.throws(() => validateApkDownloadUrl('file:///tmp/app.apk'), /Unsupported OTA URL scheme/);
});

test('checkAndroidApkUpdate uses formal domain by default and parses signed APK response', async () => {
  let calledUrl = '';
  const result = await checkAndroidApkUpdate({
    channel: 'prod',
    currentVersionCode: INSTALLED_APP_VERSION_CODE,
    fetchImpl: async (input) => {
      calledUrl = String(input);
      return new Response(
        JSON.stringify({
          channel: 'prod',
          versionName: '1.2.0',
          versionCode: 120,
          minSupportedCode: 110,
          mandatory: false,
          updateAvailable: true,
          forceUpdate: true,
          changelog: '支持机器狗 OTA 管理与远程运动扩展',
          apkSha256: 'a'.repeat(64),
          apkSizeBytes: 42_000_000,
          downloadUrl: 'https://doso-ota-prod-shanghai.oss-cn-shanghai.aliyuncs.com/apps/android/prod/doso-1.2.0.apk?Expires=1800000000',
          publishedAtMs: 1_760_000_000_000,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  assert.equal(
    calledUrl,
    `https://api.dosorobotics.com/ota/v1/apps/android/latest?channel=prod&version_code=${INSTALLED_APP_VERSION_CODE}`,
  );
  assert.ok(result);
  assert.equal(result.updateAvailable, true);
  assert.equal(result.forceUpdate, true);
  assert.equal(result.versionName, '1.2.0');
  assert.equal(formatApkSize(result.apkSizeBytes), '40.1 MB');
  assert.deepEqual(formatAppUpdateStatus(result), {
    statusLabel: '需更新 v1.2.0',
    actionLabel: '下载更新',
    canDownload: true,
    isMandatory: true,
  });
});

test('checkAndroidApkUpdate returns null on 404 and formats up-to-date status', async () => {
  const result = await checkAndroidApkUpdate({
    baseUrl: 'https://api.dosorobotics.com/ota',
    channel: 'beta',
    currentVersionCode: 100,
    fetchImpl: async () => new Response('{"error":{"code":"app_release_not_found"}}', { status: 404 }),
  });
  assert.equal(result, null);
  assert.deepEqual(formatAppUpdateStatus(result), {
    statusLabel: '已是最新',
    actionLabel: null,
    canDownload: false,
    isMandatory: false,
  });
});

test('resolveOtaChannel automatically selects qa for .qa/.dev Android packages and prod otherwise', () => {
  assert.equal(resolveOtaChannel(undefined, 'com.doso.robot.qa'), 'qa');
  assert.equal(resolveOtaChannel('', 'com.doso.robot.dev'), 'qa');
  assert.equal(resolveOtaChannel(undefined, 'com.doso.robot'), 'prod');
  assert.equal(resolveOtaChannel(undefined, undefined), 'prod');
  assert.equal(resolveOtaChannel('beta', 'com.doso.robot.qa'), 'beta');
});

test('checkAndroidApkUpdate sends no-store cache control and passes an abort signal', async () => {
  let receivedInit = null;
  await checkAndroidApkUpdate({
    channel: 'qa',
    currentVersionCode: 9,
    timeoutMs: 3000,
    fetchImpl: async (_input, init) => {
      receivedInit = init ?? null;
      return new Response('{"error":{"code":"app_release_not_found"}}', { status: 404 });
    },
  });
  assert.ok(receivedInit);
  assert.equal(receivedInit.cache, 'no-store');
  assert.equal(receivedInit.headers['Cache-Control'], 'no-cache');
  assert.ok(receivedInit.signal);
});

test('APK OTA native manifest, DosoApkFileProvider, dedicated OTA executor, HTTP 206 validation, and APK pruning are durable across prebuild', async () => {
  const [moduleManifest, pathsXml, providerKt, cacheKt, coreKt, promptTs, appManifest] = await Promise.all([
    readFile(new URL('../modules/firmware-cache/android/src/main/AndroidManifest.xml', import.meta.url), 'utf8'),
    readFile(new URL('../modules/firmware-cache/android/src/main/res/xml/doso_apk_file_paths.xml', import.meta.url), 'utf8'),
    readFile(
      new URL('../modules/firmware-cache/android/src/main/java/expo/modules/firmwarecache/DosoApkFileProvider.kt', import.meta.url),
      'utf8',
    ),
    readFile(
      new URL('../modules/firmware-cache/android/src/main/java/expo/modules/firmwarecache/FirmwareCacheModule.kt', import.meta.url),
      'utf8',
    ),
    readFile(
      new URL('../modules/firmware-cache/android/src/main/java/expo/modules/firmwarecache/FirmwareCacheCore.kt', import.meta.url),
      'utf8',
    ),
    readFile(new URL('../src/features/app-update/promptAppUpdate.ts', import.meta.url), 'utf8'),
    readFile(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8').catch(err => (
      err && typeof err === 'object' && err.code === 'ENOENT' ? null : Promise.reject(err)
    )),
  ]);

  // 1. Durable module manifest owns REQUEST_INSTALL_PACKAGES and dedicated FileProvider subclass.
  assert.ok(moduleManifest.includes('android.permission.REQUEST_INSTALL_PACKAGES'));
  assert.ok(moduleManifest.includes('expo.modules.firmwarecache.DosoApkFileProvider'));
  assert.ok(moduleManifest.includes('${applicationId}.apkprovider'));
  assert.ok(moduleManifest.includes('@xml/doso_apk_file_paths'));
  assert.ok(pathsXml.includes('path="doso-firmware-cache/"'));
  assert.ok(providerKt.includes('class DosoApkFileProvider : FileProvider()'));
  if (appManifest !== null) {
    assert.equal(
      appManifest.includes('.apkprovider'),
      false,
      'gitignored android/app/AndroidManifest.xml must not duplicate .apkprovider',
    );
  }

  // 2. Native module isolates OTA I/O onto otaTransferExecutor and delegates Range 206 / locking / APK isolation to FirmwareCacheCore.
  assert.ok(cacheKt.includes('private val otaTransferExecutor: ExecutorService'));
  assert.ok(cacheKt.includes('private val cacheCore = FirmwareCacheCore()'));
  assert.ok(cacheKt.includes('AsyncFunction("pruneStaleApks")'));
  assert.ok(coreKt.includes('fun isValidResumeRange('));
  assert.ok(coreKt.includes('fun commitPartFileAtomically('));
  assert.ok(coreKt.includes('activeDownloadKeys'));

  // 3. Real runtime execution of promptAppUpdate.ts: dedup concurrent taps, prune stale APKs, notify all listeners on permission resume.
  const { createRequire } = await import('node:module');
  const vm = await import('node:vm');
  const ts = createRequire(import.meta.url)('typescript');
  const updaterSrc = await readFile(new URL('../src/features/app-update/androidApkUpdater.ts', import.meta.url), 'utf8');
  const compiledUpdater = ts.transpileModule(updaterSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const updaterMod = { exports: {} };
  vm.runInNewContext(compiledUpdater, { module: updaterMod, exports: updaterMod.exports, URL, Response, fetch, AbortController, setTimeout, clearTimeout });

  let downloadCalls = 0;
  let prunedKeepKeys = [];
  let canInstall = false;
  const fakeNative = {
    async hasVerifiedFile() { return false; },
    async hasFile() { return false; },
    async downloadFile(_url, cacheKey, size, sha) {
      downloadCalls += 1;
      await new Promise(r => setTimeout(r, 15));
      return { cacheKey, sizeBytes: size, sha256: sha };
    },
    async pruneStaleApks(keepKey) {
      prunedKeepKeys.push(keepKey);
      return 1;
    },
    async installCachedApk() {
      return canInstall ? 'installing' : 'permission_required';
    },
    canRequestPackageInstalls() { return canInstall; },
  };
  const compiledPrompt = ts.transpileModule(promptTs, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const promptMod = { exports: {} };
  vm.runInNewContext(compiledPrompt, {
    module: promptMod,
    exports: promptMod.exports,
    Set,
    Promise,
    process: { env: {} },
    require(name) {
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => fakeNative };
      if (name === 'react-native') return { Platform: { OS: 'android' }, Alert: { alert() {} }, Linking: { openURL: async () => {} } };
      if (name === './androidApkUpdater') return updaterMod.exports;
      if (name === './appVersion') return { INSTALLED_APP_VERSION_CODE: 17 };
      throw new Error(`Unexpected dep: ${name}`);
    },
  });

  const info = {
    channel: 'prod',
    versionName: '0.0.18',
    versionCode: 18,
    minSupportedCode: 1,
    mandatory: false,
    updateAvailable: true,
    forceUpdate: false,
    changelog: '',
    apkSha256: 'a'.repeat(64),
    apkSizeBytes: 50_000_000,
    downloadUrl: 'https://doso-ota-prod-shanghai.oss-cn-shanghai.aliyuncs.com/apps/doso-0.0.18.apk',
    publishedAtMs: Date.now(),
  };
  const statusA = [];
  const statusB = [];
  const [resA, resB] = await Promise.all([
    promptMod.exports.openApkDownload(info, { onStatus: s => statusA.push(s) }),
    promptMod.exports.openApkDownload(info, { onStatus: s => statusB.push(s) }),
  ]);
  assert.equal(resA, 'permission_required');
  assert.equal(resB, 'permission_required');
  assert.equal(downloadCalls, 1, 'concurrent openApkDownload must deduplicate to 1 native download');
  assert.deepEqual(prunedKeepKeys, ['doso-app-18-aaaaaaaa.apk'], 'pruneStaleApks must run after verification');
  assert.ok(statusA.includes('请允许安装后返回') && statusB.includes('请允许安装后返回'));

  // Grant install permission and resume: BOTH caller A and caller B listeners must receive 正在安装!
  canInstall = true;
  const resumed = await promptMod.exports.resumePendingApkInstall();
  assert.equal(resumed, 'installing');
  assert.ok(statusA.includes('正在安装') && statusB.includes('正在安装'), 'permission resume must notify all attached listeners');
});
