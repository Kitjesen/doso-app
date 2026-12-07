import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  buildFastQaEnvironment,
  createFastQaGradleInvocation,
  parseAndroidGradleVersion,
  selectTargetAdbSerial,
  verifyGeneratedAndroidInputs,
} from './android-fast-install-qa.mjs';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { writeAndroidPrebuildFingerprint } = require(path.join(repoRoot, 'plugins', 'nativePrebuildFingerprint.js'));
const { upsertAppQaBlock } = require(path.join(repoRoot, 'plugins', 'withFastAndroidBuild.js'));

test('selectTargetAdbSerial honors explicit serial and rejects ambiguous multi-device installs', () => {
  assert.equal(selectTargetAdbSerial(['46428c41']), '46428c41');
  assert.equal(selectTargetAdbSerial(['46428c41', 'emulator-5554'], { envSerial: '46428c41' }), '46428c41');
  assert.equal(
    selectTargetAdbSerial(['46428c41', 'emulator-5554'], { serialFlag: 'emulator-5554', envSerial: '46428c41' }),
    'emulator-5554',
  );
  assert.throws(() => selectTargetAdbSerial([]), /No online ADB device/);
  assert.throws(() => selectTargetAdbSerial(['46428c41', 'emulator-5554']), /Multiple online ADB devices/);
  assert.throws(() => selectTargetAdbSerial(['46428c41'], { serialFlag: 'offline-dev' }), /not online/);
});

test('verifyGeneratedAndroidInputs detects missing android/, drifted versionCode, and syncs stale viewer.js', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'doso-fast-qa-'));
  try {
    fs.writeFileSync(
      path.join(tmp, 'app.json'),
      JSON.stringify({ expo: { version: '0.0.23', android: { versionCode: 23 } } }),
    );
    assert.throws(() => verifyGeneratedAndroidInputs(tmp), /npx expo prebuild --platform android/);

    const androidDir = path.join(tmp, 'android');
    const appDir = path.join(androidDir, 'app');
    fs.mkdirSync(appDir, { recursive: true });
    fs.writeFileSync(path.join(androidDir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew'), '@echo off\n');
    fs.writeFileSync(path.join(appDir, 'build.gradle'), 'android {\n  defaultConfig {\n    versionCode 22\n    versionName "0.0.22"\n  }\n}\n');
    assert.deepEqual(parseAndroidGradleVersion(fs.readFileSync(path.join(appDir, 'build.gradle'), 'utf8')), {
      versionCode: 22,
      versionName: '0.0.22',
    });
    assert.throws(() => verifyGeneratedAndroidInputs(tmp), /out of sync with app\.json/);

    fs.writeFileSync(path.join(appDir, 'build.gradle'), 'android {\n  defaultConfig {\n    versionCode 23\n    versionName "0.0.23"\n  }\n}\n');
    // Missing native prebuild fingerprint must fail closed unless --allow-stale-native is passed.
    assert.throws(() => verifyGeneratedAndroidInputs(tmp), /missing native prebuild fingerprint/);
    writeAndroidPrebuildFingerprint(tmp, androidDir);

    fs.mkdirSync(path.join(tmp, 'assets', 'standby3d'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'assets', 'standby3d', 'viewer.js'), 'NEW_VIEWER_BUNDLE');
    fs.mkdirSync(path.join(appDir, 'src', 'main', 'assets', 'standby3d'), { recursive: true });
    fs.writeFileSync(path.join(appDir, 'src', 'main', 'assets', 'standby3d', 'viewer.js'), 'OLD_VIEWER_BUNDLE');

    const res = verifyGeneratedAndroidInputs(tmp);
    assert.deepEqual(res.syncedFiles, ['viewer.js']);
    assert.equal(
      fs.readFileSync(path.join(appDir, 'src', 'main', 'assets', 'standby3d', 'viewer.js'), 'utf8'),
      'NEW_VIEWER_BUNDLE',
    );
    assert.deepEqual(verifyGeneratedAndroidInputs(tmp).syncedFiles, []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('verifyGeneratedAndroidInputs detects same-version plugin, permission, and QA Gradle block drift', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'doso-fast-qa-fp-'));
  try {
    const androidDir = path.join(tmp, 'android');
    const appDir = path.join(androidDir, 'app');
    const manifestDir = path.join(appDir, 'src', 'main');
    const pluginsDir = path.join(tmp, 'plugins');
    fs.mkdirSync(manifestDir, { recursive: true });
    fs.mkdirSync(pluginsDir, { recursive: true });

    const writeAppJson = (permissions) => {
      fs.writeFileSync(
        path.join(tmp, 'app.json'),
        JSON.stringify({
          expo: {
            version: '0.0.24',
            android: { versionCode: 24, permissions },
            plugins: ['./plugins/withFastAndroidBuild'],
          },
        }),
      );
    };
    const baseGradle = 'android {\n  defaultConfig {\n    versionCode 24\n    versionName "0.0.24"\n  }\n}\n';
    const writeManifest = (perms) => {
      const uses = perms.map(p => `  <uses-permission android:name="${p}" />`).join('\n');
      fs.writeFileSync(path.join(manifestDir, 'AndroidManifest.xml'), `<manifest>\n${uses}\n</manifest>\n`);
    };

    writeAppJson(['android.permission.BLUETOOTH_CONNECT']);
    fs.writeFileSync(path.join(pluginsDir, 'withFastAndroidBuild.js'), '// plugin v1\n');
    fs.writeFileSync(path.join(androidDir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew'), '@echo off\n');
    fs.writeFileSync(path.join(appDir, 'build.gradle'), upsertAppQaBlock(baseGradle));
    writeManifest(['android.permission.BLUETOOTH_CONNECT']);
    writeAndroidPrebuildFingerprint(tmp, androidDir);

    // Clean baseline passes.
    assert.ok(verifyGeneratedAndroidInputs(tmp).prebuildFingerprint);

    // 1. Editing plugin file without bumping versionCode/versionName MUST fail fingerprint verification.
    fs.writeFileSync(path.join(pluginsDir, 'withFastAndroidBuild.js'), '// plugin v2\n');
    assert.throws(() => verifyGeneratedAndroidInputs(tmp), /prebuild fingerprint mismatch/);
    // --allow-stale-native explicitly overrides drift check.
    assert.ok(verifyGeneratedAndroidInputs(tmp, { allowStaleNative: true }).prebuildFingerprint);
    writeAndroidPrebuildFingerprint(tmp, androidDir);
    assert.ok(verifyGeneratedAndroidInputs(tmp).prebuildFingerprint);

    // 2. Adding a permission in app.json at the same versionCode MUST fail fingerprint verification.
    writeAppJson(['android.permission.BLUETOOTH_CONNECT', 'android.permission.NEARBY_WIFI_DEVICES']);
    assert.throws(() => verifyGeneratedAndroidInputs(tmp), /prebuild fingerprint mismatch/);

    // Even if fingerprint were refreshed without regenerating AndroidManifest.xml, missing manifest permission is caught.
    writeAndroidPrebuildFingerprint(tmp, androidDir);
    assert.throws(() => verifyGeneratedAndroidInputs(tmp), /missing permissions declared in app\.json/);
    writeManifest(['android.permission.BLUETOOTH_CONNECT', 'android.permission.NEARBY_WIFI_DEVICES']);
    assert.ok(verifyGeneratedAndroidInputs(tmp).prebuildFingerprint);

    // 3. Stale APP_QA_BLOCK in android/app/build.gradle is caught directly.
    fs.writeFileSync(path.join(appDir, 'build.gradle'), baseGradle);
    assert.throws(() => verifyGeneratedAndroidInputs(tmp), /QA build block is out of sync/);
    fs.writeFileSync(path.join(appDir, 'build.gradle'), upsertAppQaBlock(baseGradle));

    // 4. Lockfile-only update of a non-dev config plugin dependency (same package.json range and versionCode)
    // MUST invalidate the prebuild fingerprint, whereas a dev-only dependency update does not.
    fs.writeFileSync(
      path.join(tmp, 'package.json'),
      JSON.stringify({ dependencies: { 'expo-location': '~57.0.13' }, devDependencies: { esbuild: '^0.28.2' } }),
    );
    const writeLock = (locVersion, esbuildVersion) => {
      fs.writeFileSync(
        path.join(tmp, 'package-lock.json'),
        JSON.stringify({
          lockfileVersion: 3,
          packages: {
            '': { name: 'tmp-app' },
            'node_modules/expo-location': { version: locVersion, integrity: `sha512-${locVersion}` },
            'node_modules/esbuild': { version: esbuildVersion, dev: true },
          },
        }),
      );
    };
    writeLock('57.0.13', '0.28.2');
    writeAndroidPrebuildFingerprint(tmp, androidDir);
    assert.ok(verifyGeneratedAndroidInputs(tmp).prebuildFingerprint);

    // Updating dev-only package in lockfile leaves native prebuild fingerprint unchanged.
    writeLock('57.0.13', '0.28.3');
    assert.ok(verifyGeneratedAndroidInputs(tmp).prebuildFingerprint);

    // Updating non-dev Expo plugin resolved version in lockfile MUST fail prebuild fingerprint verification.
    writeLock('57.0.14', '0.28.3');
    assert.throws(() => verifyGeneratedAndroidInputs(tmp), /prebuild fingerprint mismatch/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('metro.config.js anchors blockList to project root so parent directory names never exclude app sources', () => {
  const metroConfig = require(path.join(repoRoot, 'metro.config.js'));
  const blocks = Array.isArray(metroConfig.resolver?.blockList)
    ? metroConfig.resolver.blockList
    : [metroConfig.resolver?.blockList].filter(Boolean);
  const matchesAny = (target) => blocks.some(re => re instanceof RegExp && re.test(target));

  assert.equal(matchesAny(path.join(repoRoot, 'index.ts')), false);
  assert.equal(matchesAny(path.join(repoRoot, 'src', 'screens', 'ControlScreen.tsx')), false);
  assert.equal(matchesAny(path.join('D:\\releases\\android\\doso-app', 'index.ts')), false);
  assert.equal(matchesAny(path.join(repoRoot, 'android', 'app', 'build.gradle')), true);
  assert.equal(matchesAny(path.join(repoRoot, 'assets', 'standby3d', 'viewer.js')), true);
  assert.equal(matchesAny(path.join(repoRoot, 'scripts', 'foo.test.mjs')), true);
});

test('QA build plugin tracks EXPO_PUBLIC_* and .env files and installer preserves logcat by default', () => {
  const pluginSrc = fs.readFileSync(path.join(repoRoot, 'plugins', 'withFastAndroidBuild.js'), 'utf8');
  const installerSrc = fs.readFileSync(path.join(repoRoot, 'scripts', 'android-fast-install-qa.mjs'), 'utf8');
  const nativeCacheSrc = fs.readFileSync(
    path.join(repoRoot, 'modules', 'firmware-cache', 'android', 'src', 'main', 'java', 'expo', 'modules', 'firmwarecache', 'FirmwareCacheModule.kt'),
    'utf8',
  );

  assert.match(pluginSrc, /environmentVariablesPrefixedBy\('EXPO_PUBLIC_'\)/);
  assert.match(pluginSrc, /'\.env'[\s\S]*?'\.env\.\*'[\s\S]*?'app\.json'[\s\S]*?'package\.json'[\s\S]*?'package-lock\.json'[\s\S]*?'assets\/\*\*\/\*'/);
  assert.match(pluginSrc, /exclude:\s*\[\s*'assets\/standby3d\/\*\*\/\*'/);
  assert.match(installerSrc, /if \(clearLogcat\)/);
  assert.match(nativeCacheSrc, /activeCaps\.hasTransport\(NetworkCapabilities\.TRANSPORT_VPN\)/);
  assert.match(nativeCacheSrc, /boundNetworkForProcess/);
  assert.match(nativeCacheSrc, /return if \(bound != null && bound != active\) active else null/);
  assert.doesNotMatch(nativeCacheSrc, /isRobotHotspotSubnet/);
  assert.match(nativeCacheSrc, /normalized == "::1"/);

  // Incremental Expo prebuild upgrades legacy APP_QA_MARKER blocks idempotently without duplicating them.
  const { upsertAppQaBlock } = require(path.join(repoRoot, 'plugins', 'withFastAndroidBuild.js'));
  const legacyGradle = [
    'android {}',
    '// DOSO_FAST_BUILD_QA_SPEEDUP',
    'android {',
    '    buildTypes { qa { crunchPngs false } }',
    '}',
    'afterEvaluate {',
    '    tasks.matching { it.name == \'createBundleQaJsAndAssets\' }.configureEach { bundleTask ->',
    '        bundleTask.hermesFlags.set([\'-O\'])',
    '    }',
    '}',
    "apply from: 'custom-signing.gradle'",
  ].join('\n');
  const upgraded = upsertAppQaBlock(legacyGradle);
  assert.match(upgraded, /environmentVariablesPrefixedBy\('EXPO_PUBLIC_'\)/);
  assert.match(upgraded, /apply from: 'custom-signing\.gradle'/, 'trailing Gradle directives must survive legacy block migration');
  assert.equal(upgraded.match(/DOSO_FAST_BUILD_QA_SPEEDUP_END/g)?.length, 1);
  assert.equal(upsertAppQaBlock(upgraded), upgraded);

  // Windows Gradle launcher must handle spaces in checkout and JAVA_HOME paths without cmd /s /c path splitting.
  const spacedTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'doso fast qa '));
  try {
    const spacedAndroid = path.join(spacedTmp, 'my app', 'android');
    const spacedJava = path.join(spacedTmp, 'Program Files', 'jdk 24');
    fs.mkdirSync(path.join(spacedAndroid, 'gradle', 'wrapper'), { recursive: true });
    fs.mkdirSync(path.join(spacedJava, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(spacedAndroid, 'gradle', 'wrapper', 'gradle-wrapper.jar'), 'jar');
    fs.writeFileSync(path.join(spacedJava, 'bin', 'java.exe'), 'exe');
    const directJava = createFastQaGradleInvocation({
      androidDir: spacedAndroid,
      gradlewPath: path.join(spacedAndroid, 'gradlew.bat'),
      javaHome: spacedJava,
      gradleArgs: [':app:assembleQa'],
      platform: 'win32',
    });
    assert.equal(directJava.command, path.join(spacedJava, 'bin', 'java.exe'));
    assert.ok(directJava.args.includes('gradle/wrapper/gradle-wrapper.jar'));
    assert.equal(directJava.args.includes('/s'), false);

    // Fallback without gradle-wrapper.jar uses fixed relative .\gradlew.bat (no spaces, no /s).
    fs.rmSync(path.join(spacedAndroid, 'gradle', 'wrapper', 'gradle-wrapper.jar'));
    const fallbackBat = createFastQaGradleInvocation({
      androidDir: spacedAndroid,
      gradlewPath: path.join(spacedAndroid, 'gradlew.bat'),
      javaHome: spacedJava,
      gradleArgs: [':app:assembleQa'],
      platform: 'win32',
    });
    assert.deepEqual(fallbackBat.args.slice(0, 3), ['/d', '/c', '.\\gradlew.bat']);
  } finally {
    fs.rmSync(spacedTmp, { recursive: true, force: true });
  }
});

test('buildFastQaEnvironment pins QA channel/Supabase/dotenv contract while preserving warm cache dirs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'doso-fast-qa-env-'));
  try {
    const fakeJava = path.join(tmp, 'jdk');
    const fakeSdk = path.join(tmp, 'sdk');
    const fakeTemp = path.join(tmp, 'tmp');
    const fakeGradle = path.join(tmp, 'gradle-home');
    fs.mkdirSync(path.join(fakeJava, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(fakeSdk, 'platform-tools'), { recursive: true });
    fs.mkdirSync(fakeTemp, { recursive: true });
    fs.mkdirSync(fakeGradle, { recursive: true });

    // Even if .env tries to set prod channel or foreign backend, only EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY is read.
    fs.writeFileSync(
      path.join(tmp, '.env'),
      [
        'EXPO_PUBLIC_OTA_CHANNEL=prod',
        'EXPO_PUBLIC_SUPABASE_URL=https://evil.example',
        'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY="sb_publishable_0123456789abcdef0123"',
      ].join('\n'),
    );

    const pollutedHost = {
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      TEMP: fakeTemp,
      TMP: fakeTemp,
      PATH: process.env.PATH ?? '',
      USERPROFILE: tmp,
      GRADLE_USER_HOME: fakeGradle,
      EXPO_PUBLIC_OTA_CHANNEL: 'prod',
      EXPO_PUBLIC_SUPABASE_URL: 'https://override.example',
      EXPO_PUBLIC_DESIGN_QA: '1',
      SECRET_TOKEN: 'must-not-leak',
    };
    const env = buildFastQaEnvironment(pollutedHost, {
      projectRoot: tmp,
      androidSdk: fakeSdk,
      javaHome: fakeJava,
    });
    assert.equal(env.EXPO_PUBLIC_OTA_CHANNEL, 'qa');
    assert.equal(env.EXPO_NO_DOTENV, '1');
    assert.equal(env.EXPO_PUBLIC_SUPABASE_URL, 'https://api-test.dosorobotics.com');
    assert.equal(env.EXPO_PUBLIC_SUPABASE_URL_ANDROID, 'https://api-test.dosorobotics.com');
    assert.equal(env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, 'sb_publishable_0123456789abcdef0123');
    assert.equal(env.EXPO_PUBLIC_DESIGN_QA, '0');
    assert.equal(env.GRADLE_USER_HOME, fakeGradle);
    assert.equal(env.SECRET_TOKEN, undefined);

    // Reject missing/invalid publishable key cleanly.
    fs.rmSync(path.join(tmp, '.env'));
    assert.throws(
      () => buildFastQaEnvironment(pollutedHost, { projectRoot: tmp, androidSdk: fakeSdk, javaHome: fakeJava }),
      /EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
