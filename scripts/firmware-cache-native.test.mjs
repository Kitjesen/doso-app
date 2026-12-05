import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const moduleRoot = path.join(root, 'modules/firmware-cache');
const nativeSrc = path.join(moduleRoot, 'android/src');
const kotlinMain = (name) => path.join(nativeSrc, 'main/java/expo/modules/firmwarecache', name);

function resolveJavaBin(toolName) {
  const candidates = [
    process.env.JAVA_HOME,
    'D:\\Program Files\\Java\\jdk-24',
    'C:\\Program Files\\Java\\jdk-21',
    'C:\\Program Files\\Java\\jdk-17',
    'C:\\Program Files\\Android\\Android Studio\\jbr',
  ].filter(Boolean);
  const exe = process.platform === 'win32' ? '.exe' : '';
  for (const home of candidates) {
    const candidate = path.join(home, 'bin', `${toolName}${exe}`);
    if (existsSync(candidate)) return candidate;
  }
  return `${toolName}${exe}`;
}

async function cached(group, artifact, version, extension = 'jar', classifier = '') {
  const directory = path.join(homedir(), '.gradle/caches/modules-2/files-2.1', group, artifact, version);
  for (const hash of await readdir(directory)) {
    const files = await readdir(path.join(directory, hash));
    const exact = `${artifact}-${version}${classifier}.${extension}`;
    if (files.includes(exact)) return path.join(directory, hash, exact);
  }
  throw new Error(`Required cached dependency absent: ${artifact} ${version}`);
}

function run(tool, args, options = {}) {
  const result = spawnSync(resolveJavaBin(tool), args, {
    encoding: 'utf8',
    timeout: 60_000,
    windowsHide: true,
    ...options,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
  return result.stdout;
}

test('native firmware-cache core passes real JVM HttpServer, Range 206 adversarial, concurrency, and APK isolation tests', async () => {
  const output = await mkdtemp(path.join(tmpdir(), 'doso-firmware-cache-native-'));
  try {
    const classes = path.join(output, 'classes');
    await mkdir(classes, { recursive: true });

    const compiler = await Promise.all([
      cached('org.jetbrains.kotlin', 'kotlin-compiler-embeddable', '2.1.20'),
      cached('org.jetbrains.kotlin', 'kotlin-stdlib', '2.1.20'),
      cached('org.jetbrains.kotlin', 'kotlin-script-runtime', '2.1.20'),
      cached('org.jetbrains.kotlin', 'kotlin-reflect', '1.6.10'),
      cached('org.jetbrains.intellij.deps', 'trove4j', '1.0.20200330'),
      cached('org.jetbrains', 'annotations', '13.0'),
      cached('org.jetbrains.kotlinx', 'kotlinx-coroutines-core-jvm', '1.8.0'),
    ]);

    const coreClasspath = [classes, compiler[1], compiler[5]];
    await access(kotlinMain('FirmwareCacheCore.kt'));
    run('java', [
      '-cp', compiler.join(path.delimiter),
      'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
      '-no-stdlib', '-no-reflect', '-jvm-target', '17',
      '-classpath', coreClasspath.join(path.delimiter),
      '-d', classes,
      kotlinMain('FirmwareCacheCore.kt'),
      path.join(nativeSrc, 'test/kotlin/expo/modules/firmwarecache/FirmwareCacheCoreTest.kt'),
    ]);

    const testOut = run('java', [
      '-cp', coreClasspath.join(path.delimiter),
      'expo.modules.firmwarecache.FirmwareCacheCoreTestKt',
    ]);
    assert.match(testOut, /PASS: firmware cache core/);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});
