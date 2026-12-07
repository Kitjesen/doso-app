import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  checkAndroidApkUpdate,
  DEFAULT_OTA_BASE_URL,
  formatApkSize,
  formatAppUpdateCheckError,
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
  assert.equal(resolveOtaBaseUrl('http://[::1]:8140/'), 'http://[::1]:8140');
  assert.equal(validateApkDownloadUrl('http://[::1]:8140/app.apk'), 'http://[::1]:8140/app.apk');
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
  assert.ok(cacheKt.includes('AsyncFunction("internetGet")'));
  assert.ok(cacheKt.includes('isRobotHotspotSsid') && !cacheKt.includes('isRobotHotspotSubnet'));
  assert.ok(cacheKt.includes('activeCaps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)'));
  assert.ok(cacheKt.includes('isLoopbackHost'));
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

test('formatAppUpdateCheckError classifies offline, timeout, and HTTP errors cleanly', () => {
  assert.equal(formatAppUpdateCheckError(new Error('internet_offline: unknown_host')), '未连外网');
  assert.equal(formatAppUpdateCheckError(new TypeError('Network request failed')), '未连外网');
  assert.equal(formatAppUpdateCheckError(new Error('internet_timeout: deadline_exceeded')), '连接超时');
  assert.equal(formatAppUpdateCheckError(Object.assign(new Error('Aborted'), { name: 'AbortError' })), '连接超时');
  assert.equal(formatAppUpdateCheckError(new Error('APK OTA check failed with HTTP 500')), '检查失败');
});

test('checkAndPromptAppUpdate routes via native internetGet when available and falls back to fetch when absent', async () => {
  const { createRequire } = await import('node:module');
  const vm = await import('node:vm');
  const ts = createRequire(import.meta.url)('typescript');
  const [updaterSrc, promptTs] = await Promise.all([
    readFile(new URL('../src/features/app-update/androidApkUpdater.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/app-update/promptAppUpdate.ts', import.meta.url), 'utf8'),
  ]);

  let fallbackFetchCalls = 0;
  const fallbackFetch = async () => {
    fallbackFetchCalls += 1;
    return new Response('{"error":{"code":"app_release_not_found"}}', { status: 404 });
  };
  const compiledUpdater = ts.transpileModule(updaterSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const updaterMod = { exports: {} };
  vm.runInNewContext(compiledUpdater, {
    module: updaterMod,
    exports: updaterMod.exports,
    URL,
    Response,
    fetch: fallbackFetch,
    AbortController,
    setTimeout,
    clearTimeout,
  });

  const internetCalls = [];
  let mode = '200';
  let alertCount = 0;
  let hasInternetGet = true;
  const fakeNative = {
    getAppUpdateContext: () => ({ packageName: 'com.doso.robot.qa', versionCode: 18, defaultOtaChannel: 'qa' }),
    installCachedApk: async () => 'installing',
    get internetGet() {
      if (!hasInternetGet) return undefined;
      return async (url, timeoutMs) => {
        internetCalls.push({ url, timeoutMs });
        if (mode === '404') {
          return { status: 404, body: '{"error":{"code":"app_release_not_found"}}' };
        }
        return {
          status: 200,
          body: JSON.stringify({
            channel: 'qa',
            versionName: '0.0.19-qa',
            versionCode: 19,
            minSupportedCode: 0,
            mandatory: false,
            updateAvailable: true,
            forceUpdate: false,
            changelog: 'test',
            apkSha256: 'b'.repeat(64),
            apkSizeBytes: 100_000_000,
            downloadUrl: 'https://api.dosorobotics.com/ota/v1/apps/android/download?channel=qa&version_code=19',
            publishedAtMs: Date.now(),
          }),
        };
      };
    },
  };

  const compiledPrompt = ts.transpileModule(promptTs, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const promptMod = { exports: {} };
  vm.runInNewContext(compiledPrompt, {
    module: promptMod,
    exports: promptMod.exports,
    Set,
    Promise,
    Error,
    JSON,
    process: { env: {} },
    require(name) {
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => fakeNative };
      if (name === 'react-native') return { Platform: { OS: 'android' }, Alert: { alert: () => { alertCount += 1; } }, Linking: { openURL: async () => {} } };
      if (name === './androidApkUpdater') return updaterMod.exports;
      if (name === './appVersion') return { INSTALLED_APP_VERSION_CODE: 18 };
      throw new Error(`Unexpected dep: ${name}`);
    },
  });

  const info200 = await promptMod.exports.checkAndPromptAppUpdate({});
  assert.equal(info200?.versionCode, 19);
  assert.equal(internetCalls.length, 1);
  assert.ok(internetCalls[0].url.includes('channel=qa&version_code=18'));
  assert.equal(internetCalls[0].timeoutMs, 12_000);
  assert.equal(fallbackFetchCalls, 0);
  assert.equal(alertCount, 1);

  mode = '404';
  const statuses = [];
  const info404 = await promptMod.exports.checkAndPromptAppUpdate({ onStatus: s => statuses.push(s) });
  assert.equal(info404, null);
  assert.deepEqual(statuses, ['已是最新']);
  assert.equal(internetCalls.length, 2);
  assert.equal(fallbackFetchCalls, 0);

  hasInternetGet = false;
  const infoFallback = await promptMod.exports.checkAndPromptAppUpdate({});
  assert.equal(infoFallback, null);
  assert.equal(fallbackFetchCalls, 1);

  assert.deepEqual(
    JSON.parse(JSON.stringify(updaterMod.exports.formatAppUpdateStatus({
      channel: 'qa',
      versionName: '0.0.25-qa',
      versionCode: 25,
      minSupportedCode: 1,
      mandatory: true,
      updateAvailable: true,
      forceUpdate: false,
      changelog: '',
      apkSha256: 'c'.repeat(64),
      apkSizeBytes: 10_000_000,
      downloadUrl: 'https://api.dosorobotics.com/ota/a.apk',
      publishedAtMs: Date.now(),
    }))),
    { statusLabel: '需更新 v0.0.25-qa', actionLabel: '下载更新', canDownload: true, isMandatory: true },
  );
  assert.equal(updaterMod.exports.formatAppUpdateDownloadError(new Error('internet_timeout')), '下载超时');
  assert.equal(updaterMod.exports.formatAppUpdateDownloadError(new Error('ENOSPC: no space left')), '存储空间不足');
  assert.equal(updaterMod.exports.formatAppUpdateDownloadError(new Error('sha256 mismatch')), '校验失败，请重试');
});

test('promptApkUpdateDialog refreshes mandatory update metadata to replace expired signed URLs on retry', async () => {
  const { createRequire } = await import('node:module');
  const vm = await import('node:vm');
  const ts = createRequire(import.meta.url)('typescript');
  const [updaterSrc, promptTs] = await Promise.all([
    readFile(new URL('../src/features/app-update/androidApkUpdater.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/app-update/promptAppUpdate.ts', import.meta.url), 'utf8'),
  ]);
  const compiledUpdater = ts.transpileModule(updaterSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const updaterMod = { exports: {} };
  vm.runInNewContext(compiledUpdater, { module: updaterMod, exports: updaterMod.exports, URL, Response, fetch, AbortController, setTimeout, clearTimeout });

  const alerts = [];
  const compiledPrompt = ts.transpileModule(promptTs, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const promptMod = { exports: {} };
  vm.runInNewContext(compiledPrompt, {
    module: promptMod,
    exports: promptMod.exports,
    Set, Promise, Error, JSON, setTimeout, clearTimeout,
    process: { env: {} },
    require(name) {
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => null };
      if (name === 'react-native') {
        return {
          Platform: { OS: 'android' },
          Alert: { alert: (title, message, buttons, opts) => { alerts.push({ title, message, buttons, opts }); } },
          Linking: { openURL: async () => {} },
        };
      }
      if (name === './androidApkUpdater') return updaterMod.exports;
      if (name === './appVersion') return { INSTALLED_APP_VERSION_CODE: 20, INSTALLED_APP_VERSION_NAME: '0.0.20' };
      throw new Error(`Unexpected dep: ${name}`);
    },
  });

  const makeRelease = (downloadUrl) => ({
    channel: 'prod',
    versionName: '0.0.25',
    versionCode: 25,
    minSupportedCode: 25,
    mandatory: true,
    updateAvailable: true,
    forceUpdate: true,
    changelog: '强制更新',
    apkSha256: 'd'.repeat(64),
    apkSizeBytes: 30_000_000,
    downloadUrl,
    publishedAtMs: Date.now(),
  });

  const flush = () => new Promise(resolve => setImmediate(resolve));

  // Case 1: Download fails (expired URL) -> retry schedule rechecks release endpoint and reopens with fresh URL.
  {
    alerts.length = 0;
    const downloadedUrls = [];
    let recheckCount = 0;
    const expiredInfo = makeRelease('https://api.dosorobotics.com/ota/apk?Signature=EXPIRED');
    const freshInfo = makeRelease('https://api.dosorobotics.com/ota/apk?Signature=FRESH_1');
    promptMod.exports.promptApkUpdateDialog(expiredInfo, undefined, undefined, undefined, {
      scheduleRetry: fn => fn(),
      recheckUpdate: async () => {
        recheckCount += 1;
        return freshInfo;
      },
      downloadApk: async (target) => {
        downloadedUrls.push(target.downloadUrl);
        if (target.downloadUrl.includes('EXPIRED')) throw new Error('HTTP 403 expired');
        return 'installing';
      },
    });
    assert.equal(alerts.length, 1);
    alerts[0].buttons[0].onPress();
    await flush(); await flush();
    assert.equal(recheckCount, 1);
    assert.equal(alerts.length, 2);
    alerts[1].buttons[0].onPress();
    await flush(); await flush();
    assert.deepEqual(downloadedUrls, [
      'https://api.dosorobotics.com/ota/apk?Signature=EXPIRED',
      'https://api.dosorobotics.com/ota/apk?Signature=FRESH_1',
    ]);
  }

  // Case 2: Download AND immediate recheck fail while offline -> next tap refreshes metadata BEFORE downloading!
  {
    alerts.length = 0;
    const downloadedUrls = [];
    let online = false;
    const expiredInfo = makeRelease('https://api.dosorobotics.com/ota/apk?Signature=STALE');
    const freshInfo = makeRelease('https://api.dosorobotics.com/ota/apk?Signature=FRESH_AFTER_RECONNECT');
    promptMod.exports.promptApkUpdateDialog(expiredInfo, undefined, undefined, undefined, {
      scheduleRetry: fn => fn(),
      recheckUpdate: async () => {
        if (!online) throw new Error('internet_offline');
        return freshInfo;
      },
      downloadApk: async (target) => {
        downloadedUrls.push(target.downloadUrl);
        if (!online) throw new Error('internet_offline');
        return 'installing';
      },
    });
    alerts[0].buttons[0].onPress();
    await flush(); await flush();
    assert.equal(alerts.length, 2, 'must reopen mandatory dialog even when offline');
    online = true;
    alerts[1].buttons[0].onPress();
    await flush(); await flush();
    assert.deepEqual(downloadedUrls, [
      'https://api.dosorobotics.com/ota/apk?Signature=STALE',
      'https://api.dosorobotics.com/ota/apk?Signature=FRESH_AFTER_RECONNECT',
    ], 'retrying after offline period must refresh URL before downloading');
  }

  // Case 3: Mandatory release is withdrawn (HTTP 404 -> recheck returns null):
  // must stop prompting immediately and NEVER download the withdrawn URL on refreshBeforeDownload retry.
  {
    alerts.length = 0;
    const downloadedUrls = [];
    const availableHistory = [];
    const staleInfo = makeRelease('https://api.dosorobotics.com/ota/apk?Signature=WITHDRAWN');
    promptMod.exports.promptApkUpdateDialog(staleInfo, undefined, undefined, undefined, {
      scheduleRetry: fn => fn(),
      onAvailable: val => availableHistory.push(val),
      recheckUpdate: async () => null,
      downloadApk: async (target) => {
        downloadedUrls.push(target.downloadUrl);
        throw new Error('HTTP 404 withdrawn');
      },
    });
    alerts[0].buttons[0].onPress();
    await flush(); await flush();
    assert.equal(alerts.length, 1, 'withdrawn 404 release must NOT reopen mandatory dialog');
    assert.deepEqual(availableHistory, [null]);

    // Also verify refreshBeforeDownload: true with a 404 null recheck stops without downloading stale URL.
    alerts.length = 0;
    downloadedUrls.length = 0;
    availableHistory.length = 0;
    promptMod.exports.promptApkUpdateDialog(staleInfo, undefined, undefined, undefined, {
      refreshBeforeDownload: true,
      onAvailable: val => availableHistory.push(val),
      recheckUpdate: async () => null,
      downloadApk: async (target) => {
        downloadedUrls.push(target.downloadUrl);
        return 'installing';
      },
    });
    alerts[0].buttons[0].onPress();
    await flush(); await flush();
    assert.deepEqual(downloadedUrls, [], 'refreshBeforeDownload must not download withdrawn APK when recheck returns null');
    assert.deepEqual(availableHistory, [null]);
  }

  // Case 4: App.tsx checks resumePendingApkInstall on cold launch before scheduling runSilentCheck.
  const appSrc = await readFile(new URL('../App.tsx', import.meta.url), 'utf8');
  assert.match(
    appSrc,
    /void resumePendingApkInstall\(resumePendingOptions\)[\s\S]*?startupTimer = setTimeout\(runSilentCheck, 2500\)/,
    'cold launch must check persisted pending APK install before falling back to silent network check',
  );
});

test('openApkDownload persists pending APK before opening Unknown Sources settings and clears withdrawn mandatory APK records', async () => {
  const { createRequire } = await import('node:module');
  const vm = await import('node:vm');
  const ts = createRequire(import.meta.url)('typescript');
  const [updaterSrc, promptTs] = await Promise.all([
    readFile(new URL('../src/features/app-update/androidApkUpdater.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/app-update/promptAppUpdate.ts', import.meta.url), 'utf8'),
  ]);
  const compiledUpdater = ts.transpileModule(updaterSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const updaterMod = { exports: {} };
  vm.runInNewContext(compiledUpdater, { module: updaterMod, exports: updaterMod.exports, URL, Response, fetch, AbortController, setTimeout, clearTimeout });

  const secureStore = new Map();
  const events = [];
  const alerts = [];
  let canInstall = false;
  let installResult = 'permission_required';
  const nativeMod = {
    hasVerifiedFile: async () => true,
    hasFile: async () => true,
    downloadFile: async () => ({ path: '/tmp/a.apk', sizeBytes: 1000 }),
    pruneStaleApks: async () => 0,
    canRequestPackageInstalls: () => canInstall,
    installCachedApk: async (key) => {
      events.push(`installCachedApk:${key}`);
      return installResult;
    },
  };
  const compiledPrompt = ts.transpileModule(promptTs, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const promptMod = { exports: {} };
  let fakeNow = Date.now();
  const FakeDate = class extends Date {
    static now() { return fakeNow; }
  };
  vm.runInNewContext(compiledPrompt, {
    module: promptMod,
    exports: promptMod.exports,
    Set, Promise, Error, JSON, Date: FakeDate, setTimeout, clearTimeout,
    process: { env: {} },
    require(name) {
      if (name === 'expo-modules-core') return { requireOptionalNativeModule: () => nativeMod };
      if (name === 'expo-secure-store') {
        return {
          WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
          getItemAsync: async (k) => secureStore.get(k) ?? null,
          setItemAsync: async (k, v) => { events.push(`secureStore:set:${k}`); secureStore.set(k, v); },
          deleteItemAsync: async (k) => { events.push(`secureStore:delete:${k}`); secureStore.delete(k); },
        };
      }
      if (name === 'react-native') {
        return {
          Platform: { OS: 'android' },
          Alert: { alert: (title, message, buttons, opts) => { alerts.push({ title, message, buttons, opts }); } },
          Linking: { openURL: async () => {} },
        };
      }
      if (name === './androidApkUpdater') return updaterMod.exports;
      if (name === './appVersion') return { INSTALLED_APP_VERSION_CODE: 20, INSTALLED_APP_VERSION_NAME: '0.0.20' };
      throw new Error(`Unexpected dep: ${name}`);
    },
  });

  const mandatoryRelease = {
    channel: 'prod',
    versionName: '0.0.25',
    versionCode: 25,
    minSupportedCode: 25,
    mandatory: true,
    updateAvailable: true,
    forceUpdate: true,
    changelog: '强制更新',
    apkSha256: 'e'.repeat(64),
    apkSizeBytes: 30_000_000,
    downloadUrl: 'https://api.dosorobotics.com/ota/apk?Signature=MANDATORY',
    publishedAtMs: Date.now(),
  };

  // 1. When canRequestPackageInstalls() is false, pending APK MUST be persisted BEFORE installCachedApk launches Settings.
  canInstall = false;
  installResult = 'permission_required';
  const res = await promptMod.exports.openApkDownload(mandatoryRelease);
  assert.equal(res, 'permission_required');
  const setIdx = events.findIndex(e => e.startsWith('secureStore:set:'));
  const installIdx = events.findIndex(e => e.startsWith('installCachedApk:'));
  assert.ok(setIdx >= 0 && installIdx > setIdx, `expected SecureStore set before installCachedApk, got ${JSON.stringify(events)}`);
  assert.ok(secureStore.size === 1, 'pending mandatory APK must remain persisted after permission_required');

  // 2. If user returns without permission for a mandatory release, resumePendingApkInstall MUST return 'prompted'
  // (truthy) so App.tsx does not schedule a duplicate runSilentCheck 2.5s later.
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const deniedOutcome = await promptMod.exports.resumePendingApkInstall();
  assert.equal(deniedOutcome, 'prompted', 'mandatory retry dialog must return handled prompted outcome');
  assert.equal(alerts.length, 1, 'denied permission for mandatory release re-prompts');
  assert.equal(secureStore.size, 1, 'still persisted until server confirms withdrawn');

  // Trigger refreshBeforeDownload with withdrawn (null) response via promptApkUpdateDialog directly.
  alerts.length = 0;
  promptMod.exports.promptApkUpdateDialog(mandatoryRelease, undefined, undefined, undefined, {
    refreshBeforeDownload: true,
    recheckUpdate: async () => null,
  });
  alerts[0].buttons[0].onPress();
  await flush(); await flush();
  assert.equal(secureStore.size, 0, 'withdrawn mandatory release must clear persisted pending APK record');

  // Subsequent cold/foreground resume must now be a clean no-op without showing another alert.
  alerts.length = 0;
  const resumed = await promptMod.exports.resumePendingApkInstall();
  assert.equal(resumed, null);
  assert.equal(alerts.length, 0, 'cleared withdrawn release must never re-prompt on future launches');

  // 3. Stale persisted APK record (>5 min old) on cold launch MUST revalidate with release service BEFORE installing.
  events.length = 0;
  alerts.length = 0;
  canInstall = true;
  installResult = 'installing';
  secureStore.set(
    'doso.app_update.pending_apk.v1',
    JSON.stringify({ info: mandatoryRelease, savedAtMs: Date.now() - 10 * 60 * 1000 }),
  );
  let staleRecheckCalls = 0;
  const staleWithdrawnRes = await promptMod.exports.resumePendingApkInstall({
    recheckUpdate: async () => {
      staleRecheckCalls += 1;
      return null;
    },
  });
  assert.equal(staleRecheckCalls, 1, 'stale persisted APK must contact release service before installing');
  assert.equal(staleWithdrawnRes, null, 'withdrawn stale APK must not install');
  assert.equal(events.some(e => e.startsWith('installCachedApk:')), false, 'must never launch cached APK for withdrawn stale record');
  assert.equal(secureStore.size, 0, 'withdrawn stale record must be deleted from SecureStore');

  // 4. Fresh persisted APK record (<5 min old, immediate return from Unknown Sources Settings) installs immediately without extra recheck.
  events.length = 0;
  staleRecheckCalls = 0;
  secureStore.set(
    'doso.app_update.pending_apk.v1',
    JSON.stringify({ info: mandatoryRelease, savedAtMs: Date.now() - 30 * 1000 }),
  );
  const freshRes = await promptMod.exports.resumePendingApkInstall({
    recheckUpdate: async () => {
      staleRecheckCalls += 1;
      return null;
    },
  });
  assert.equal(staleRecheckCalls, 0, 'immediate settings handoff (<5 min) must not block on an extra network recheck');
  assert.equal(freshRes, 'installing');
  assert.equal(events.some(e => e.startsWith('installCachedApk:')), true);

  // 5. In-memory pendingPermissionApk MUST also enforce the 5-minute handoff TTL when process stays alive!
  promptMod.exports.clearPendingApkInstall();
  events.length = 0;
  alerts.length = 0;
  canInstall = false;
  installResult = 'permission_required';
  assert.equal(await promptMod.exports.openApkDownload(mandatoryRelease), 'permission_required');
  // Advance fake clock 6 minutes while Android keeps process alive, then grant install permission.
  fakeNow += 6 * 60 * 1000;
  canInstall = true;
  installResult = 'installing';
  events.length = 0;
  let inMemRechecks = 0;
  const inMemStaleRes = await promptMod.exports.resumePendingApkInstall({
    recheckUpdate: async () => {
      inMemRechecks += 1;
      return null;
    },
  });
  assert.equal(inMemRechecks, 1, 'in-memory handoff >5 min must revalidate before launching cached APK');
  assert.equal(inMemStaleRes, null);
  assert.equal(events.some(e => e.startsWith('installCachedApk:')), false);

  // 5b. Stale permission handoff where server superseded the release (different versionCode or sha256)
  // MUST present the new release for confirmation instead of silently downloading/installing it.
  const optionalV25 = { ...mandatoryRelease, forceUpdate: false, mandatory: false, versionCode: 25, versionName: '0.0.25' };
  const optionalV26 = { ...optionalV25, versionCode: 26, versionName: '0.0.26', apkSha256: 'f'.repeat(64) };
  promptMod.exports.clearPendingApkInstall();
  events.length = 0;
  alerts.length = 0;
  canInstall = false;
  installResult = 'permission_required';
  assert.equal(await promptMod.exports.openApkDownload(optionalV25), 'permission_required');
  fakeNow += 6 * 60 * 1000;
  canInstall = true;
  installResult = 'installing';
  events.length = 0;
  const supersededRes = await promptMod.exports.resumePendingApkInstall({
    recheckUpdate: async () => optionalV26,
  });
  assert.equal(supersededRes, 'prompted', 'superseded release on stale handoff must re-prompt user before downloading');
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].title, /0\.0\.26/);
  assert.equal(events.some(e => e.startsWith('installCachedApk:')), false);
  assert.equal(secureStore.size, 0, 'superseded old pending record must be cleared');

  // 5c. refreshBeforeDownload retry where server superseded release A (mandatory) with release B (optional / new hash)
  // MUST NOT silently download B — must clear stale pending record and open a fresh confirmation dialog for B (with '稍后').
  {
    const supersededOptionalB = {
      ...mandatoryRelease,
      versionCode: 26,
      versionName: '0.0.26',
      mandatory: false,
      forceUpdate: false,
      changelog: '可选热修 0.0.26',
      apkSha256: 'c'.repeat(64),
      downloadUrl: 'https://api.dosorobotics.com/ota/apk?Signature=OPTIONAL_B',
    };
    const downloadedTargets = [];
    alerts.length = 0;
    secureStore.set(
      'doso.app_update.pending_apk.v1',
      JSON.stringify({ info: mandatoryRelease, savedAtMs: Date.now() }),
    );
    promptMod.exports.promptApkUpdateDialog(mandatoryRelease, undefined, undefined, undefined, {
      refreshBeforeDownload: true,
      recheckUpdate: async () => supersededOptionalB,
      downloadApk: async (target) => {
        downloadedTargets.push(target.versionName);
        return 'installing';
      },
    });
    assert.equal(alerts.length, 1);
    alerts[0].buttons[0].onPress();
    await flush(); await flush();
    assert.deepEqual(downloadedTargets, [], 'must never silently download a different APK on refreshBeforeDownload');
    assert.equal(secureStore.size, 0, 'superseded release must clear stale pending APK record');
    assert.equal(alerts.length, 2, 'must present a fresh confirmation dialog for the new release');
    assert.match(alerts[1].title, /0\.0\.26/);
    assert.ok(
      alerts[1].buttons.some(btn => btn.text === '稍后'),
      'when superseded release changed from mandatory to optional, new dialog must offer 稍后',
    );
  }

  // 6. Mandatory update with mandatory: true, forceUpdate: false persists awaitingInstallConfirm guard
  // BEFORE launching installCachedApk (even when canInstall is already true), so an OS kill during
  // the installer handoff still restores the mandatory prompt offline.
  const mandatoryOnlyRelease = { ...mandatoryRelease, forceUpdate: false, mandatory: true };
  events.length = 0;
  alerts.length = 0;
  canInstall = true;
  installResult = 'installing';
  assert.equal(await promptMod.exports.openApkDownload(mandatoryOnlyRelease), 'installing');
  assert.equal(secureStore.size, 1, 'mandatory release must retain install-confirm guard until new versionCode launches');
  const preInstallSetIdx = events.findIndex(e => e.startsWith('secureStore:set:'));
  const preInstallLaunchIdx = events.findIndex(e => e.startsWith('installCachedApk:'));
  assert.ok(
    preInstallSetIdx >= 0 && preInstallLaunchIdx > preInstallSetIdx,
    `mandatory install must persist awaitingInstallConfirm before installCachedApk, got ${JSON.stringify(events)}`,
  );
  const persistedGuard = JSON.parse(secureStore.get('doso.app_update.pending_apk.v1'));
  assert.equal(persistedGuard.awaitingInstallConfirm, true);
  let confirmRechecks = 0;
  const cancelledInstallerRes = await promptMod.exports.resumePendingApkInstall({
    recheckUpdate: async () => {
      confirmRechecks += 1;
      return mandatoryOnlyRelease;
    },
  });
  assert.equal(confirmRechecks, 1);
  assert.equal(cancelledInstallerRes, 'prompted', 'returning to old version after cancelling mandatory installer must re-prompt');
  assert.equal(alerts.length, 1);

  const appSrc = await readFile(new URL('../App.tsx', import.meta.url), 'utf8');
  assert.match(
    appSrc,
    /shouldPrompt:\s*\(info\)\s*=>\s*Boolean\(info\.forceUpdate \|\| info\.mandatory \|\| autoUpdatePromptedCodeRef\.current !== info\.versionCode\)/,
    'App.tsx shouldPrompt must treat mandatory: true identically to forceUpdate: true',
  );

  // 7. Round 13 P2 #7: resumePendingApkInstall must retain the persisted pending record while
  // openApkDownload re-verifies / re-downloads, so a process kill mid-resume still recovers offline.
  {
    let resolveVerify;
    const verifyGate = new Promise(resolve => { resolveVerify = resolve; });
    const origHasVerified = nativeMod.hasVerifiedFile;
    nativeMod.hasVerifiedFile = async () => {
      await verifyGate;
      return true;
    };
    try {
      promptMod.exports.clearPendingApkInstall();
      await flush();
      events.length = 0;
      alerts.length = 0;
      canInstall = true;
      installResult = 'installing';
      const optionalV25 = { ...mandatoryRelease, forceUpdate: false, mandatory: false };
      secureStore.set(
        'doso.app_update.pending_apk.v1',
        JSON.stringify({ info: optionalV25, savedAtMs: fakeNow - 20_000 }),
      );
      const resuming = promptMod.exports.resumePendingApkInstall();
      await flush(); await flush();
      assert.equal(
        secureStore.size,
        1,
        'persisted pending APK record must NOT be deleted before openApkDownload completes handoff',
      );
      assert.equal(
        events.some(e => e.startsWith('secureStore:delete:')),
        false,
        'must not delete SecureStore record while APK verification/download is still in flight',
      );
      resolveVerify();
      assert.equal(await resuming, 'installing');
      const deleteIdx = events.findIndex(e => e.startsWith('secureStore:delete:'));
      const launchIdx = events.findIndex(e => e.startsWith('installCachedApk:'));
      assert.ok(
        launchIdx >= 0 && deleteIdx > launchIdx,
        `non-mandatory resume must clear persisted record only AFTER installCachedApk, got ${JSON.stringify(events)}`,
      );
      assert.equal(secureStore.size, 0);

      // Mandatory download failure during resume must also retain persisted record for offline cold-launch recovery.
      nativeMod.hasVerifiedFile = async () => false;
      const origDownload = nativeMod.downloadFile;
      nativeMod.downloadFile = async () => { throw new Error('network_down'); };
      try {
        events.length = 0;
        alerts.length = 0;
        secureStore.set(
          'doso.app_update.pending_apk.v1',
          JSON.stringify({ info: mandatoryRelease, savedAtMs: fakeNow - 20_000 }),
        );
        const failedMandatory = await promptMod.exports.resumePendingApkInstall();
        assert.equal(failedMandatory, 'prompted');
        assert.equal(
          secureStore.size,
          1,
          'mandatory resume failure must retain persisted record so offline cold launch still recovers prompt',
        );
      } finally {
        nativeMod.downloadFile = origDownload;
      }
    } finally {
      nativeMod.hasVerifiedFile = origHasVerified;
    }
  }
});
