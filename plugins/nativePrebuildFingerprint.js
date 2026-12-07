const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PREBUILD_FINGERPRINT_SCHEMA_VERSION = 1;
const PREBUILD_FINGERPRINT_FILE = '.doso-prebuild-fingerprint';

const ROOT_CONFIG_FILES = [
  'app.json',
  'app.config.js',
  'app.config.ts',
  'app.config.cjs',
  'app.config.mjs',
];

const MODULE_NATIVE_CONFIG_FILES = [
  'expo-module.config.json',
  'android/build.gradle',
  'android/src/main/AndroidManifest.xml',
];

function toPosixRelative(projectRoot, absolutePath) {
  return path.relative(projectRoot, absolutePath).split(path.sep).join('/');
}

function walkFilesSorted(dirPath, out = []) {
  if (!fs.existsSync(dirPath)) return out;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkFilesSorted(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function collectReferencedBrandAssets(projectRoot) {
  const appJsonPath = path.join(projectRoot, 'app.json');
  if (!fs.existsSync(appJsonPath)) return [];
  let appJson;
  try {
    appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  } catch {
    return [];
  }
  const expo = appJson?.expo ?? {};
  const android = expo?.android ?? {};
  const adaptive = android?.adaptiveIcon ?? {};
  const candidates = [
    expo.icon,
    android.icon,
    adaptive.foregroundImage,
    adaptive.backgroundImage,
    adaptive.monochromeImage,
    expo?.splash?.image,
    android?.splash?.image,
  ];
  const resolvedRoot = path.resolve(projectRoot);
  const found = [];
  for (const rel of candidates) {
    if (typeof rel !== 'string' || !rel.trim()) continue;
    const abs = path.resolve(resolvedRoot, rel);
    if (!abs.startsWith(`${resolvedRoot}${path.sep}`)) continue;
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      found.push(abs);
    }
  }
  return found;
}

function collectNativePrebuildInputFiles(projectRoot) {
  const files = new Set();

  for (const rel of ROOT_CONFIG_FILES) {
    const abs = path.join(projectRoot, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      files.add(path.resolve(abs));
    }
  }

  for (const abs of walkFilesSorted(path.join(projectRoot, 'plugins'))) {
    files.add(path.resolve(abs));
  }

  const modulesDir = path.join(projectRoot, 'modules');
  if (fs.existsSync(modulesDir)) {
    const moduleEntries = fs.readdirSync(modulesDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const modEntry of moduleEntries) {
      for (const rel of MODULE_NATIVE_CONFIG_FILES) {
        const abs = path.join(modulesDir, modEntry.name, rel);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          files.add(path.resolve(abs));
        }
      }
    }
  }

  for (const abs of collectReferencedBrandAssets(projectRoot)) {
    files.add(path.resolve(abs));
  }

  return Array.from(files)
    .map(abs => ({ abs, rel: toPosixRelative(projectRoot, abs) }))
    .sort((a, b) => a.rel.localeCompare(b.rel));
}

function readPackageDependenciesCanonical(projectRoot) {
  const pkgPath = path.join(projectRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const deps = pkg?.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {};
    const sortedEntries = Object.keys(deps)
      .sort((a, b) => a.localeCompare(b))
      .map(key => [key, deps[key]]);
    return JSON.stringify(sortedEntries);
  } catch {
    return null;
  }
}

function readResolvedLockfileDependencies(projectRoot) {
  const npmLockPath = path.join(projectRoot, 'package-lock.json');
  if (fs.existsSync(npmLockPath) && fs.statSync(npmLockPath).isFile()) {
    const raw = fs.readFileSync(npmLockPath, 'utf8');
    try {
      const lock = JSON.parse(raw);
      if (lock && lock.packages && typeof lock.packages === 'object') {
        const resolvedEntries = Object.keys(lock.packages)
          .filter(pkgPath => pkgPath.startsWith('node_modules/') && lock.packages[pkgPath]?.dev !== true)
          .sort((a, b) => a.localeCompare(b))
          .map(pkgPath => {
            const entry = lock.packages[pkgPath] ?? {};
            return [pkgPath, entry.version ?? '', entry.integrity ?? entry.resolved ?? ''];
          });
        return { label: 'package-lock.json#packages', content: JSON.stringify(resolvedEntries) };
      }
    } catch {
      // Fall back to raw lockfile bytes if unparseable.
    }
    return { label: 'package-lock.json', content: raw };
  }
  for (const altLock of ['yarn.lock', 'pnpm-lock.yaml']) {
    const altPath = path.join(projectRoot, altLock);
    if (fs.existsSync(altPath) && fs.statSync(altPath).isFile()) {
      return { label: altLock, content: fs.readFileSync(altPath, 'utf8') };
    }
  }
  return null;
}

function computeAndroidPrebuildFingerprint(projectRoot) {
  const hash = crypto.createHash('sha256');
  hash.update(`schema:${PREBUILD_FINGERPRINT_SCHEMA_VERSION}\n`);

  const files = collectNativePrebuildInputFiles(projectRoot);
  const inputs = [];
  for (const file of files) {
    const content = fs.readFileSync(file.abs);
    hash.update(`file:${file.rel}:${content.length}\n`);
    hash.update(content);
    hash.update('\n');
    inputs.push(file.rel);
  }

  const depsJson = readPackageDependenciesCanonical(projectRoot);
  if (depsJson !== null) {
    hash.update(`package.dependencies:${depsJson.length}\n`);
    hash.update(depsJson);
    hash.update('\n');
    inputs.push('package.json#dependencies');
  }

  const lockResolved = readResolvedLockfileDependencies(projectRoot);
  if (lockResolved !== null) {
    hash.update(`lockfile:${lockResolved.label}:${lockResolved.content.length}\n`);
    hash.update(lockResolved.content);
    hash.update('\n');
    inputs.push(lockResolved.label);
  }

  return {
    schemaVersion: PREBUILD_FINGERPRINT_SCHEMA_VERSION,
    fingerprint: hash.digest('hex'),
    inputs,
  };
}

function writeAndroidPrebuildFingerprint(projectRoot, androidDir = path.join(projectRoot, 'android')) {
  const record = computeAndroidPrebuildFingerprint(projectRoot);
  fs.mkdirSync(androidDir, { recursive: true });
  fs.writeFileSync(
    path.join(androidDir, PREBUILD_FINGERPRINT_FILE),
    `${JSON.stringify(record, null, 2)}\n`,
    'utf8',
  );
  return record;
}

function readAndroidPrebuildFingerprint(androidDir) {
  const filePath = path.join(androidDir, PREBUILD_FINGERPRINT_FILE);
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (
      !parsed
      || parsed.schemaVersion !== PREBUILD_FINGERPRINT_SCHEMA_VERSION
      || typeof parsed.fingerprint !== 'string'
      || !/^[0-9a-f]{64}$/i.test(parsed.fingerprint)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

module.exports = {
  PREBUILD_FINGERPRINT_FILE,
  PREBUILD_FINGERPRINT_SCHEMA_VERSION,
  computeAndroidPrebuildFingerprint,
  readAndroidPrebuildFingerprint,
  writeAndroidPrebuildFingerprint,
};
