import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createQaBuildEnvironment } from './qa-build-environment.mjs';

const require = createRequire(import.meta.url);
const {
  PREBUILD_FINGERPRINT_FILE,
  computeAndroidPrebuildFingerprint,
  readAndroidPrebuildFingerprint,
} = require('../plugins/nativePrebuildFingerprint.js');
const {
  APP_QA_END_MARKER,
  APP_QA_MARKER,
  upsertAppQaBlock,
} = require('../plugins/withFastAndroidBuild.js');

const QA_SUPABASE_URL = 'https://api-test.dosorobotics.com';
const QA_OFF_FLAGS = [
  'EXPO_PUBLIC_DESIGN_QA',
  'EXPO_PUBLIC_DESIGN_QA_CAPTURE',
  'EXPO_PUBLIC_CONNECTION_DIAGNOSTICS',
  'EXPO_PUBLIC_BRAINSTEM_SIMULATION',
  'EXPO_PUBLIC_APPLE_AUTH_ENABLED',
  'EXPO_PUBLIC_WECHAT_AUTH_ENABLED',
  'EXPO_PUBLIC_QQ_AUTH_ENABLED',
];
const WARM_CACHE_ENV_KEYS = [
  'USERPROFILE',
  'HOME',
  'LOCALAPPDATA',
  'APPDATA',
  'GRADLE_USER_HOME',
  'ANDROID_USER_HOME',
  'HOMEDRIVE',
  'HOMEPATH',
];
const QA_PUBLISHABLE_KEY_RE = /^sb_publishable_[A-Za-z0-9_-]{16,200}$/;

function readPublishableKeyFromDotenv(projectRoot) {
  for (const name of ['.env.local', '.env']) {
    const filePath = join(projectRoot, name);
    if (!existsSync(filePath)) continue;
    const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const match = line.match(/^(?:export\s+)?EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY\s*=\s*(.*)$/);
      if (!match) continue;
      let val = match[1].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith('\'') && val.endsWith('\''))) {
        val = val.slice(1, -1).trim();
      }
      if (val) return val;
    }
  }
  return null;
}

export function buildFastQaEnvironment(hostEnv = process.env, { projectRoot = root, androidSdk, javaHome } = {}) {
  const rawKey = (hostEnv.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '').trim()
    || readPublishableKeyFromDotenv(projectRoot)
    || '';
  if (!QA_PUBLISHABLE_KEY_RE.test(rawKey)) {
    throw new Error(
      'QA build requires a valid EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY (sb_publishable_...) in environment or .env.local/.env.',
    );
  }
  const warmCacheEnv = {};
  for (const key of WARM_CACHE_ENV_KEYS) {
    const value = hostEnv[key];
    if (typeof value === 'string' && value.length > 0 && !/[\0\r\n]/.test(value)) {
      warmCacheEnv[key] = value;
    }
  }
  if (process.platform === 'win32' || Object.keys(hostEnv).some(k => k.toUpperCase() === 'SYSTEMROOT')) {
    const toolchainHost = {
      ...hostEnv,
      ...(androidSdk ? { ANDROID_HOME: androidSdk } : {}),
      ...(javaHome ? { JAVA_HOME: javaHome } : {}),
    };
    const baseQaEnv = createQaBuildEnvironment(toolchainHost, { publishableKey: rawKey });
    return {
      ...warmCacheEnv,
      ...baseQaEnv,
    };
  }
  return {
    ...warmCacheEnv,
    PATH: hostEnv.PATH ?? '',
    ...(hostEnv.TMPDIR ? { TMPDIR: hostEnv.TMPDIR } : {}),
    ...(hostEnv.TEMP ? { TEMP: hostEnv.TEMP } : {}),
    ...(hostEnv.TMP ? { TMP: hostEnv.TMP } : {}),
    ...(javaHome ? { JAVA_HOME: javaHome } : {}),
    ...(androidSdk ? { ANDROID_HOME: androidSdk, ANDROID_SDK_ROOT: androidSdk } : {}),
    CI: '1',
    NODE_ENV: 'production',
    ENTRY_FILE: 'index.ts',
    EXPO_NO_DOTENV: '1',
    ...Object.fromEntries(QA_OFF_FLAGS.map(flag => [flag, '0'])),
    EXPO_PUBLIC_SUPABASE_URL: QA_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_URL_ANDROID: QA_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: rawKey,
    EXPO_PUBLIC_OTA_CHANNEL: 'qa',
  };
}

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const androidDir = join(root, 'android');
const apkPath = join(androidDir, 'app/build/outputs/apk/qa/app-qa.apk');
const profileDir = join(androidDir, 'build/reports/profile');
const STANDBY_3D_FILES = ['index.html', 'viewer.js', 'model-data.js'];

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function parseAndroidGradleVersion(gradleContents) {
  const codeMatch = gradleContents.match(/^\s*versionCode\s+(\d+)\b/m);
  const nameMatch = gradleContents.match(/^\s*versionName\s+["']([^"']+)["']/m);
  return {
    versionCode: codeMatch ? Number(codeMatch[1]) : null,
    versionName: nameMatch ? nameMatch[1] : null,
  };
}

function normalizeAndroidPermissionName(permission) {
  const trimmed = String(permission ?? '').trim();
  if (!trimmed) return '';
  return trimmed.includes('.') ? trimmed : `android.permission.${trimmed}`;
}

export function verifyGeneratedAndroidInputs(projectRoot = root, { allowStaleNative = false } = {}) {
  const projAndroidDir = join(projectRoot, 'android');
  const gradlewPath = join(projAndroidDir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  const appGradlePath = join(projAndroidDir, 'app/build.gradle');
  if (!existsSync(gradlewPath) || !existsSync(appGradlePath)) {
    throw new Error(
      `Generated Android project is missing (${gradlewPath} or ${appGradlePath}). Run "npx expo prebuild --platform android" first.`,
    );
  }

  const appJson = JSON.parse(readFileSync(join(projectRoot, 'app.json'), 'utf8'));
  const expectedVersionName = String(appJson?.expo?.version ?? '').trim();
  const expectedVersionCode = Number(appJson?.expo?.android?.versionCode);
  const appGradleContents = readFileSync(appGradlePath, 'utf8');
  const gradleVersion = parseAndroidGradleVersion(appGradleContents);

  if (
    !allowStaleNative
    && (
      (expectedVersionName && gradleVersion.versionName !== expectedVersionName)
      || (Number.isFinite(expectedVersionCode) && gradleVersion.versionCode !== expectedVersionCode)
    )
  ) {
    throw new Error(
      `android/app/build.gradle version (${gradleVersion.versionName ?? '?'} / ${gradleVersion.versionCode ?? '?'}) `
      + `is out of sync with app.json (${expectedVersionName} / ${expectedVersionCode}). `
      + `Run "npx expo prebuild --platform android" (or pass --allow-stale-native) before building QA APK.`,
    );
  }

  const expectedPrebuild = computeAndroidPrebuildFingerprint(projectRoot);
  if (!allowStaleNative) {
    const storedPrebuild = readAndroidPrebuildFingerprint(projAndroidDir);
    if (!storedPrebuild) {
      throw new Error(
        `Generated Android project is missing native prebuild fingerprint (${join(projAndroidDir, PREBUILD_FINGERPRINT_FILE)}). `
        + `Run "npx expo prebuild --platform android" (or pass --allow-stale-native) before building QA APK.`,
      );
    }
    if (storedPrebuild.fingerprint !== expectedPrebuild.fingerprint) {
      throw new Error(
        `Generated Android project is out of sync with native config/plugins (prebuild fingerprint mismatch). `
        + `Run "npx expo prebuild --platform android" (or pass --allow-stale-native) before building QA APK.`,
      );
    }

    if (existsSync(join(projectRoot, 'plugins/withFastAndroidBuild.js'))) {
      const normalizedGradle = appGradleContents.replace(/\r\n/g, '\n');
      if (
        !normalizedGradle.includes(APP_QA_MARKER)
        || !normalizedGradle.includes(APP_QA_END_MARKER)
        || upsertAppQaBlock(normalizedGradle) !== normalizedGradle
      ) {
        throw new Error(
          `android/app/build.gradle QA build block is out of sync with plugins/withFastAndroidBuild.js. `
          + `Run "npx expo prebuild --platform android" (or pass --allow-stale-native) before building QA APK.`,
        );
      }
    }

    const declaredPermissions = Array.isArray(appJson?.expo?.android?.permissions)
      ? appJson.expo.android.permissions.map(normalizeAndroidPermissionName).filter(Boolean)
      : [];
    const manifestPath = join(projAndroidDir, 'app/src/main/AndroidManifest.xml');
    if (declaredPermissions.length > 0) {
      if (!existsSync(manifestPath)) {
        throw new Error(
          `Generated Android manifest is missing (${manifestPath}). `
          + `Run "npx expo prebuild --platform android" (or pass --allow-stale-native) before building QA APK.`,
        );
      }
      const manifestContents = readFileSync(manifestPath, 'utf8');
      const missingPermissions = declaredPermissions.filter(
        perm => !new RegExp(`android:name\\s*=\\s*["']${perm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`).test(manifestContents),
      );
      if (missingPermissions.length > 0) {
        throw new Error(
          `android/app/src/main/AndroidManifest.xml is missing permissions declared in app.json (${missingPermissions.join(', ')}). `
          + `Run "npx expo prebuild --platform android" (or pass --allow-stale-native) before building QA APK.`,
        );
      }
    }
  }

  const srcAssetsDir = join(projectRoot, 'assets/standby3d');
  const dstAssetsDir = join(projAndroidDir, 'app/src/main/assets/standby3d');
  const syncedFiles = [];
  if (existsSync(srcAssetsDir)) {
    mkdirSync(dstAssetsDir, { recursive: true });
    for (const fileName of STANDBY_3D_FILES) {
      const srcPath = join(srcAssetsDir, fileName);
      if (!existsSync(srcPath)) continue;
      const dstPath = join(dstAssetsDir, fileName);
      if (!existsSync(dstPath) || sha256File(srcPath) !== sha256File(dstPath)) {
        copyFileSync(srcPath, dstPath);
        syncedFiles.push(fileName);
      }
    }
  }
  return { gradlewPath, gradleVersion, syncedFiles, prebuildFingerprint: expectedPrebuild.fingerprint };
}

export function selectTargetAdbSerial(onlineDevices, { serialFlag = null, envSerial = null } = {}) {
  const explicit = (serialFlag ?? envSerial ?? '').trim();
  if (explicit) {
    if (!onlineDevices.includes(explicit)) {
      throw new Error(
        `Requested ADB device "${explicit}" is not online. Online devices: ${onlineDevices.length ? onlineDevices.join(', ') : '(none)'}`,
      );
    }
    return explicit;
  }
  if (onlineDevices.length === 0) {
    throw new Error('No online ADB device detected. Connect the phone over USB and enable USB debugging.');
  }
  if (onlineDevices.length > 1) {
    throw new Error(
      `Multiple online ADB devices detected (${onlineDevices.join(', ')}). `
      + `Pass --serial=<id> or set ANDROID_SERIAL=<id> to choose a target explicitly.`,
    );
  }
  return onlineDevices[0];
}

function resolveAndroidSdk() {
  for (const candidate of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT]) {
    if (candidate && existsSync(join(candidate, 'platform-tools'))) return candidate;
  }
  const localProps = join(androidDir, 'local.properties');
  if (existsSync(localProps)) {
    const line = readFileSync(localProps, 'utf8').split(/\r?\n/).find(l => l.startsWith('sdk.dir='));
    if (line) {
      const sdk = line.slice('sdk.dir='.length).replace(/\\\\/g, '\\').replace(/\\:/g, ':').trim();
      if (existsSync(join(sdk, 'platform-tools'))) return sdk;
    }
  }
  throw new Error('Android SDK not found. Set ANDROID_HOME or android/local.properties.');
}

function resolveJavaHome() {
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, 'bin'))) return process.env.JAVA_HOME;
  const localJdk = resolve(root, '../.local-toolchains/microsoft-jdk-21');
  if (existsSync(join(localJdk, 'bin'))) return localJdk;
  throw new Error('JAVA_HOME not found.');
}

function run(cmd, args, options = {}) {
  const t0 = performance.now();
  const res = spawnSync(cmd, args, { stdio: 'inherit', windowsHide: true, ...options });
  const ms = Math.round(performance.now() - t0);
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited with code ${res.status} after ${ms}ms`);
  }
  return ms;
}

function printLatestProfile(beforeFiles) {
  if (!existsSync(profileDir)) return;
  const htmlFiles = readdirSync(profileDir)
    .filter(name => name.endsWith('.html') && !beforeFiles.has(name))
    .map(name => ({ name, mtime: statSync(join(profileDir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  const newest = htmlFiles[0];
  if (!newest) return;
  const html = readFileSync(join(profileDir, newest.name), 'utf8');
  console.log(`\n=== Gradle Profile: ${newest.name} ===`);
  for (const match of html.matchAll(/<tr>\s*<td[^>]*>([^<]+)<\/td>\s*<td class="numeric">([^<]+)<\/td>/g)) {
    const label = match[1].trim();
    if (['Total Build Time', 'Startup', 'Configuring Projects', 'Task Execution'].includes(label)) {
      console.log(`  ${label.padEnd(24)} ${match[2].trim()}`);
    }
  }
  const tab4Idx = html.indexOf('id="tab4"');
  if (tab4Idx !== -1) {
    const taskSection = html.slice(tab4Idx);
    console.log('  Top tasks:');
    let shown = 0;
    for (const m of taskSection.matchAll(/<tr>\s*<td[^>]*>([^<]+)<\/td>\s*<td class="numeric">([^<]+)<\/td>\s*<td>([^<]*)<\/td>/g)) {
      const name = m[1].trim();
      if (!name.startsWith(':')) continue;
      if (shown >= 12) break;
      console.log(`    ${name.padEnd(52)} ${m[2].trim().padEnd(10)} ${m[3].trim()}`);
      shown++;
    }
  }
}

export function createFastQaGradleInvocation({
  androidDir: targetAndroidDir,
  gradlewPath,
  javaHome,
  gradleArgs,
  platform = process.platform,
}) {
  const wrapperJar = join(targetAndroidDir, 'gradle', 'wrapper', 'gradle-wrapper.jar');
  if (platform === 'win32') {
    const javaExe = javaHome ? join(javaHome, 'bin', 'java.exe') : null;
    if (javaExe && existsSync(javaExe) && existsSync(wrapperJar)) {
      return {
        command: javaExe,
        args: [
          '-Xmx64m',
          '-Xms64m',
          '-Dorg.gradle.appname=gradlew',
          '-jar',
          'gradle/wrapper/gradle-wrapper.jar',
          ...gradleArgs,
        ],
      };
    }
    // Use fixed relative wrapper name in cwd=androidDir so checkout paths with spaces never break cmd /c.
    return {
      command: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/c', '.\\gradlew.bat', ...gradleArgs],
    };
  }
  return {
    command: gradlewPath || join(targetAndroidDir, 'gradlew'),
    args: [...gradleArgs],
  };
}

function main() {
  const flags = new Set(process.argv.slice(2));
  const skipInstall = flags.has('--no-install');
  const forceBundle = flags.has('--force-bundle');
  const noLaunch = flags.has('--no-launch');
  const allowStaleNative = flags.has('--allow-stale-native');
  const clearLogcat = flags.has('--clear-logcat');
  const serialFlag = process.argv.find(arg => arg.startsWith('--serial='))?.slice('--serial='.length) ?? null;

  const { gradlewPath: gradlew, syncedFiles } = verifyGeneratedAndroidInputs(root, { allowStaleNative });
  if (syncedFiles.length > 0) {
    console.log(`[fast-qa] Synced stale standby3d assets to android/: ${syncedFiles.join(', ')}`);
  }

  const androidSdk = resolveAndroidSdk();
  const javaHome = resolveJavaHome();
  const adbBin = join(androidSdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');

  const beforeProfiles = new Set(existsSync(profileDir) ? readdirSync(profileDir) : []);

  // Pin the same QA public/channel/dotenv contract as qa-build-once.mjs while keeping warm Gradle/Metro cache pointers.
  const buildEnv = buildFastQaEnvironment(process.env, {
    projectRoot: root,
    androidSdk,
    javaHome,
  });

  const gradleArgs = [
    ...(forceBundle ? [':app:createBundleQaJsAndAssets', '--rerun'] : []),
    ':app:assembleQa',
    '-PreactNativeArchitectures=arm64-v8a',
    '--daemon',
    '--build-cache',
    '--parallel',
    '--configuration-cache',
    '--profile',
  ];

  console.log('[fast-qa] Building :app:assembleQa (arm64-v8a, warm daemon + config cache + Metro cache)...');
  const gradleInvocation = createFastQaGradleInvocation({
    androidDir,
    gradlewPath: gradlew,
    javaHome,
    gradleArgs,
  });
  const buildMs = run(gradleInvocation.command, gradleInvocation.args, { cwd: androidDir, env: buildEnv });
  printLatestProfile(beforeProfiles);

  if (!existsSync(apkPath)) {
    throw new Error(`Expected APK missing: ${apkPath}`);
  }
  const apkSizeMb = (statSync(apkPath).size / (1024 * 1024)).toFixed(2);
  console.log(`\n[fast-qa] APK ready: ${apkPath} (${apkSizeMb} MB) in ${(buildMs / 1000).toFixed(2)}s`);

  if (skipInstall) process.exit(0);

  const devicesOut = spawnSync(adbBin, ['devices'], { encoding: 'utf8', windowsHide: true }).stdout ?? '';
  const onlineDevices = devicesOut
    .split(/\r?\n/)
    .map(line => line.trim().split(/\s+/))
    .filter(parts => parts.length >= 2 && parts[1] === 'device')
    .map(parts => parts[0]);

  const targetSerial = selectTargetAdbSerial(onlineDevices, {
    serialFlag,
    envSerial: process.env.ANDROID_SERIAL ?? null,
  });

  console.log(`[fast-qa] Installing onto device ${targetSerial}...`);
  const installMs = run(adbBin, ['-s', targetSerial, 'install', '-r', '-d', apkPath]);
  console.log(`[fast-qa] Installed in ${(installMs / 1000).toFixed(2)}s`);

  if (!noLaunch) {
    if (clearLogcat) {
      spawnSync(adbBin, ['-s', targetSerial, 'logcat', '-c'], { windowsHide: true });
    }
    run(adbBin, ['-s', targetSerial, 'shell', 'am', 'start', '-n', 'com.doso.robot.qa/com.doso.robot.MainActivity']);
    console.log('[fast-qa] Launched com.doso.robot.qa');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
