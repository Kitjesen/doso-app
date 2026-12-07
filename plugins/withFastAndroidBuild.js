const {
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withProjectBuildGradle,
} = require('expo/config-plugins');
const { writeAndroidPrebuildFingerprint } = require('./nativePrebuildFingerprint');

const GRADLE_PROPS = [
  ['org.gradle.jvmargs', '-Xmx2048m -XX:MaxMetaspaceSize=768m -XX:+UseParallelGC -Dfile.encoding=UTF-8'],
  ['org.gradle.daemon', 'true'],
  ['org.gradle.daemon.idletimeout', '3600000'],
  ['org.gradle.parallel', 'true'],
  ['org.gradle.caching', 'true'],
  ['org.gradle.vfs.watch', 'true'],
  ['org.gradle.workers.max', '4'],
  ['kotlin.incremental', 'true'],
  ['kotlin.incremental.useClasspathSnapshot', 'true'],
  ['kotlin.caching.enabled', 'true'],
  ['kotlin.parallel.tasks.in.project', 'true'],
  ['kotlin.daemon.jvmargs', '-Xmx1024m -XX:+UseParallelGC'],
  ['android.enableJetifier', 'false'],
  ['android.nonTransitiveRClass', 'true'],
  ['android.nonFinalResIds', 'true'],
  ['android.enablePngCrunchInReleaseBuilds', 'false'],
  ['reactNativeArchitectures', 'arm64-v8a'],
];

const PROJECT_LINT_MARKER = '// DOSO_FAST_BUILD_SUBPROJECT_LINT';
const PROJECT_LINT_BLOCK = `
${PROJECT_LINT_MARKER}
subprojects { sub ->
  sub.plugins.withId('com.android.library') {
    sub.android.lint {
      checkReleaseBuilds = false
      abortOnError = false
    }
  }
}
`;

const APP_QA_MARKER = '// DOSO_FAST_BUILD_QA_SPEEDUP';
const APP_QA_END_MARKER = '// DOSO_FAST_BUILD_QA_SPEEDUP_END';
const APP_QA_BLOCK = `
${APP_QA_MARKER}
android {
    lint {
        checkReleaseBuilds false
        abortOnError false
    }
    buildTypes {
        qa {
            crunchPngs false
        }
    }
}
afterEvaluate {
    tasks.matching { it.name == 'createBundleQaJsAndAssets' }.configureEach { bundleTask ->
        bundleTask.hermesFlags.set(['-O'])
        bundleTask.minifyEnabled.set(false)
        bundleTask.extraPackagerArgs.addAll(['--skip-server', '--max-workers', '4'])
        bundleTask.inputs.property(
            'dosoPublicEnv',
            providers.environmentVariablesPrefixedBy('EXPO_PUBLIC_').map { envMap ->
                envMap.entrySet().sort { it.key }.collect { "\${it.key}=\${it.value}" }.join('\\n')
            }
        )
        bundleTask.inputs.files(
            fileTree(
                dir: rootProject.projectDir.parentFile,
                include: [
                    '.env',
                    '.env.*',
                    'app.json',
                    'package.json',
                    'package-lock.json',
                    'metro.config.js',
                    'babel.config.js',
                    'assets/**/*',
                    'src/assets/**/*',
                    'src/**/*.png',
                    'src/**/*.jpg',
                    'src/**/*.jpeg',
                    'src/**/*.webp',
                    'src/**/*.gif',
                    'src/**/*.svg',
                    'src/**/*.ttf',
                    'src/**/*.otf',
                    'src/**/*.wav',
                    'src/**/*.mp3',
                    'src/**/*.json',
                ],
                exclude: [
                    'assets/standby3d/**/*',
                ],
            )
        ).optional()
        bundleTask.sources.exclude(
            '**/scripts/**/*',
            '**/iot/**/*',
            '**/supabase/**/*',
            '**/artifacts/**/*',
            '**/releases/**/*',
            '**/dist-android/**/*',
            '**/.expo/**/*',
            '**/assets/standby3d/**/*',
            '**/*.test.*',
        )
    }
    tasks.matching { it.name == 'compileQaArtProfile' }.configureEach {
        enabled = false
    }
}
${APP_QA_END_MARKER}
`;

function scanBalancedBraceBlock(contents, openBraceIdx) {
  if (openBraceIdx < 0 || contents[openBraceIdx] !== '{') return -1;
  let depth = 0;
  let quote = null;
  for (let i = openBraceIdx; i < contents.length; i++) {
    const ch = contents[i];
    const next = contents[i + 1];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && next === '/') {
      const nl = contents.indexOf('\n', i + 2);
      if (nl === -1) return -1;
      i = nl;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = contents.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 1;
      continue;
    }
    if (ch === '\'' || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function findLegacyAppQaBlockEnd(contents, startIdx) {
  let cursor = startIdx + APP_QA_MARKER.length;
  const androidMatch = contents.slice(cursor).match(/^\s*android\s*\{/);
  if (!androidMatch) return -1;
  const androidOpenIdx = cursor + androidMatch[0].length - 1;
  const androidEndIdx = scanBalancedBraceBlock(contents, androidOpenIdx);
  if (androidEndIdx === -1) return -1;

  let blockEndIdx = androidEndIdx;
  const afterEvalMatch = contents.slice(androidEndIdx).match(/^\s*afterEvaluate\s*\{/);
  if (afterEvalMatch) {
    const afterEvalOpenIdx = androidEndIdx + afterEvalMatch[0].length - 1;
    const afterEvalEndIdx = scanBalancedBraceBlock(contents, afterEvalOpenIdx);
    if (afterEvalEndIdx !== -1 && contents.slice(androidEndIdx, afterEvalEndIdx).includes('createBundleQaJsAndAssets')) {
      blockEndIdx = afterEvalEndIdx;
    }
  }
  return blockEndIdx;
}

function upsertAppQaBlock(contents) {
  const startIdx = contents.indexOf(APP_QA_MARKER);
  if (startIdx === -1) {
    return `${contents}${APP_QA_BLOCK}`;
  }
  const endIdx = contents.indexOf(APP_QA_END_MARKER, startIdx);
  if (endIdx !== -1) {
    const afterEnd = endIdx + APP_QA_END_MARKER.length;
    return `${contents.slice(0, startIdx).replace(/\r?\n$/, '')}${APP_QA_BLOCK}${contents.slice(afterEnd).replace(/^\r?\n/, '')}`;
  }
  // Upgrade any legacy pre-marker block (whether it ends after hermesFlags or compileQaArtProfile)
  // while preserving all trailing Gradle directives after the block.
  const legacyEnd = findLegacyAppQaBlockEnd(contents, startIdx);
  if (legacyEnd !== -1) {
    return `${contents.slice(0, startIdx).replace(/\r?\n$/, '')}${APP_QA_BLOCK}${contents.slice(legacyEnd).replace(/^\r?\n/, '')}`;
  }
  const markerLineEnd = contents.indexOf('\n', startIdx);
  if (markerLineEnd !== -1) {
    return `${contents.slice(0, startIdx).replace(/\r?\n$/, '')}${APP_QA_BLOCK}${contents.slice(markerLineEnd + 1)}`;
  }
  return `${contents.slice(0, startIdx).replace(/\r?\n$/, '')}${APP_QA_BLOCK}`;
}

module.exports = function withFastAndroidBuild(config) {
  config = withGradleProperties(config, mod => {
    const items = mod.modResults;
    for (const [key, value] of GRADLE_PROPS) {
      const existing = items.find(item => item.type === 'property' && item.key === key);
      if (existing) {
        existing.value = value;
      } else {
        items.push({ type: 'property', key, value });
      }
    }
    return mod;
  });

  config = withProjectBuildGradle(config, mod => {
    if (mod.modResults.language !== 'groovy') return mod;
    if (!mod.modResults.contents.includes(PROJECT_LINT_MARKER)) {
      mod.modResults.contents += PROJECT_LINT_BLOCK;
    }
    return mod;
  });

  config = withAppBuildGradle(config, mod => {
    if (mod.modResults.language !== 'groovy') return mod;
    mod.modResults.contents = upsertAppQaBlock(mod.modResults.contents);
    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async mod => {
      writeAndroidPrebuildFingerprint(
        mod.modRequest.projectRoot,
        mod.modRequest.platformProjectRoot,
      );
      return mod;
    },
  ]);

  return config;
};

module.exports.APP_QA_MARKER = APP_QA_MARKER;
module.exports.APP_QA_END_MARKER = APP_QA_END_MARKER;
module.exports.upsertAppQaBlock = upsertAppQaBlock;
