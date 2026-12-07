const { createHash } = require('node:crypto');
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escapedProjectRoot = escapeRegex(path.resolve(__dirname));
const sep = '[\\\\/]';

if (config.resolver && Array.isArray(config.resolver.assetExts)) {
  for (const ext of ['glb', 'hdr']) {
    if (!config.resolver.assetExts.includes(ext)) {
      config.resolver.assetExts.push(ext);
    }
  }
}

// Keep Metro's file map off native build trees, nested IoT/Supabase packages, and Android-only WebView assets.
// Anchor every exclusion to this checkout's project root so parent directory names cannot exclude source files.
if (config.resolver) {
  const extraBlocks = [
    new RegExp(`^${escapedProjectRoot}${sep}(?:android|ios|iot|supabase|releases|artifacts|dist-android|\\.expo|\\.git)(?:${sep}|$)`),
    new RegExp(`^${escapedProjectRoot}${sep}assets${sep}standby3d(?:${sep}|$)`),
    new RegExp(`^${escapedProjectRoot}${sep}scripts${sep}.*\\.test\\.[^\\\\/]+$`),
  ];
  const existing = config.resolver.blockList;
  config.resolver.blockList = Array.isArray(existing)
    ? [...existing, ...extraBlocks]
    : existing
      ? [existing, ...extraBlocks]
      : extraBlocks;
}

// Keep Metro transform cache warm across repeated builds while still
// invalidating automatically whenever any EXPO_PUBLIC_* config changes.
if (process.env.NODE_ENV === 'production') {
  const publicEnv = Object.keys(process.env)
    .filter((key) => key.startsWith('EXPO_PUBLIC_'))
    .sort()
    .map((key) => `${key}=${process.env[key] ?? ''}`)
    .join('\n');
  const envHash = createHash('sha256').update(publicEnv).digest('hex').slice(0, 12);
  config.cacheVersion = `${config.cacheVersion ?? '1'}-prod-${envHash}`;
}

module.exports = config;
