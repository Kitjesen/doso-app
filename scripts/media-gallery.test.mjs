import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serviceSource = readFileSync(resolve(rootDir, 'src/services/controlMediaGallery.ts'), 'utf8');
const modalSource = readFileSync(resolve(rootDir, 'src/components/MediaGalleryModal.tsx'), 'utf8');

function loadGalleryService(nativeMock = null) {
  const compiled = ts.transpileModule(serviceSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(compiled, {
    module: mod,
    exports: mod.exports,
    Date,
    Math,
    Number,
    String,
    Array,
    Set,
    Boolean,
    Promise,
    require(name) {
      if (name === 'expo-modules-core') {
        return {
          requireOptionalNativeModule: () => nativeMock,
          requireNativeViewManager: () => null,
        };
      }
      if (name === 'react-native') {
        return { Platform: { OS: 'android' } };
      }
      throw new Error(`Unexpected require: ${name}`);
    },
  });
  return mod.exports;
}

test('controlMediaGallery normalizes, filters, sorts newest-first, and formats metadata cleanly', () => {
  const api = loadGalleryService();
  const normalized = api.normalizeMediaGalleryItems([
    {
      id: 'old-photo',
      uri: 'content://media/external/images/media/1',
      kind: 'photo',
      fileName: 'DOSO_SNAP_20261201_090000_front.jpg',
      sizeBytes: 245760,
      width: 1280,
      height: 720,
      createdAtMs: 1_700_000_000_000,
    },
    {
      id: 'new-video',
      uri: 'content://media/external/video/media/2',
      thumbnailUri: 'file:///cache/thumb.jpg',
      kind: 'video',
      fileName: 'DOSO_REC_20261201_100000_front.mp4',
      sizeBytes: 3_670_016,
      width: 1280,
      height: 720,
      durationMs: 14_200,
      createdAtMs: 1_700_003_600_000,
    },
    // Duplicate URI & malformed entries must be dropped
    { id: 'dup', uri: 'content://media/external/images/media/1', kind: 'photo', fileName: 'dup.jpg' },
    { id: 'bad', uri: '', kind: 'photo', fileName: 'bad.jpg' },
    { id: 'bad-kind', uri: 'content://media/x', kind: 'audio', fileName: 'a.mp3' },
  ]);

  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].id, 'new-video');
  assert.equal(normalized[1].id, 'old-photo');
  assert.equal(normalized[1].thumbnailUri, normalized[1].uri);

  assert.equal(api.filterMediaGalleryItems(normalized, 'all').length, 2);
  assert.equal(api.filterMediaGalleryItems(normalized, 'photo').length, 1);
  assert.equal(api.filterMediaGalleryItems(normalized, 'video').length, 1);

  assert.equal(api.formatMediaSize(512), '512 B');
  assert.equal(api.formatMediaSize(245760), '240 KB');
  assert.equal(api.formatMediaSize(3_670_016), '3.5 MB');
  assert.equal(api.formatMediaClockMs(14_200), '00:14');
  assert.equal(api.formatMediaClockMs(125_000), '02:05');
});

test('controlMediaGallery bridges list, delete, share, and external open to native module safely', async () => {
  const calls = [];
  const api = loadGalleryService({
    async listMedia(kind) {
      calls.push(['list', kind]);
      return [{ id: 'p1', uri: 'content://media/external/images/media/9', kind: 'photo', fileName: 'a.jpg', sizeBytes: 100, createdAtMs: 1000 }];
    },
    async deleteMedia(uris) {
      calls.push(['delete', uris]);
      return { deletedCount: uris.length, failedUris: [] };
    },
    async shareMedia(uri, mimeType) {
      calls.push(['share', uri, mimeType]);
      return true;
    },
    async openMediaExternally(uri, mimeType) {
      calls.push(['open', uri, mimeType]);
      return true;
    },
  });

  assert.equal(api.isMediaGalleryAvailable(), true);
  const items = await api.listControlMedia('photo');
  assert.equal(items.length, 1);
  const shared = await api.shareControlMedia(items[0]);
  assert.equal(shared, true);
  const opened = await api.openControlMediaExternally(items[0]);
  assert.equal(opened, true);
  const deleted = await api.deleteControlMedia([items[0].uri]);
  assert.equal(deleted.deletedCount, 1);
  assert.deepEqual(deleted.failedUris, []);
  assert.deepEqual(calls.map(c => c[0]), ['list', 'share', 'open', 'delete']);
});

test('MediaGalleryModal uses AppText and concise copy without internal module leaks', () => {
  assert.match(modalSource, /from '\.\/AppText'/);
  assert.doesNotMatch(modalSource, /DosoMediaCapture|MediaStore|暂不可用|暂未接入/);
});

test('MediaGalleryModal does not loop MediaStore queries on empty gallery or changing parent callbacks', async () => {
  const compiledModal = ts.transpileModule(modalSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const states = [];
  const refs = [];
  const memos = [];
  const callbacks = [];
  const effects = [];
  let sIdx = 0;
  let rIdx = 0;
  let mIdx = 0;
  let cIdx = 0;
  let eIdx = 0;
  let listCalls = 0;
  let pendingRerender = false;

  const reactStub = {
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], next => {
        const val = typeof next === 'function' ? next(states[i]) : next;
        if (!Object.is(states[i], val)) {
          states[i] = val;
          pendingRerender = true;
        }
      }];
    },
    useRef(init) {
      const i = rIdx++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useMemo(factory, deps) {
      const i = mIdx++;
      const prev = memos[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        memos[i] = { deps, value: factory() };
      }
      return memos[i].value;
    },
    useCallback(fn, deps) {
      const i = cIdx++;
      const prev = callbacks[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        callbacks[i] = { deps, value: fn };
      }
      return callbacks[i].value;
    },
    useEffect(fn, deps) {
      const i = eIdx++;
      const prev = effects[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        prev?.cleanup?.();
        const cleanup = fn();
        effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
      }
    },
  };

  const modalMod = { exports: {} };
  vm.runInNewContext(compiledModal, {
    module: modalMod,
    exports: modalMod.exports,
    Set,
    Promise,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: 'Fragment' };
      if (name === 'react-native') {
        return {
          Image: 'Image',
          Pressable: 'Pressable',
          ScrollView: 'ScrollView',
          StyleSheet: { create: v => v },
          View: 'View',
        };
      }
      if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
      if (name === './AppText') return { Text: 'Text' };
      if (name === '../services/controlMediaGallery') {
        return {
          isMediaGalleryAvailable: () => true,
          listControlMedia: async () => { listCalls += 1; return []; },
          deleteControlMedia: async () => ({ deletedCount: 0, failedUris: [] }),
          shareControlMedia: async () => false,
          openControlMediaExternally: async () => false,
          filterMediaGalleryItems: items => items,
          formatMediaClockMs: () => '00:00',
          formatMediaDateLabel: () => '',
          formatMediaSize: () => '0 B',
          getNativeVideoPlayerView: () => null,
        };
      }
      throw new Error(`Unexpected MediaGalleryModal dep: ${name}`);
    },
  });

  const renderOnce = () => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    pendingRerender = false;
    modalMod.exports.MediaGalleryModal({
      maxWidth: 640,
      maxHeight: 360,
      refreshToken: 0,
      onClose: () => {},
      // Inline callbacks recreated on every parent render must NOT retrigger listing!
      onNotice: () => {},
      onItemsChanged: () => {},
    });
  };

  for (let i = 0; i < 6; i += 1) {
    renderOnce();
    await Promise.resolve();
    await Promise.resolve();
  }
  assert.equal(listCalls, 1, 'empty gallery with default listFn and inline parent callbacks must query exactly once');
  assert.equal(pendingRerender, false, 'gallery must settle with no further scheduled re-renders');
  for (const eff of effects) eff?.cleanup?.();
});

test('AndroidMediaGallery and MediaCaptureModule isolate queues, separate photo/video caps, verify boundaries, and use dedicated mediaprovider', () => {
  const galleryKt = readFileSync(resolve(rootDir, 'modules/media-capture/android/src/main/java/expo/modules/mediacapture/AndroidMediaGallery.kt'), 'utf8');
  const moduleKt = readFileSync(resolve(rootDir, 'modules/media-capture/android/src/main/java/expo/modules/mediacapture/MediaCaptureModule.kt'), 'utf8');
  const manifestXml = readFileSync(resolve(rootDir, 'modules/media-capture/android/src/main/AndroidManifest.xml'), 'utf8');
  const mediaPathsXml = readFileSync(resolve(rootDir, 'modules/media-capture/android/src/main/res/xml/doso_media_file_paths.xml'), 'utf8');

  assert.match(galleryKt, /val photoEntries = ArrayList<MediaGalleryEntry>\(\)/);
  assert.match(galleryKt, /val videoEntries = ArrayList<MediaGalleryEntry>\(\)/);
  assert.match(galleryKt, /isSingleMediaStoreItemUri/);
  assert.match(galleryKt, /isOwnedMediaStoreFields/);
  assert.match(galleryKt, /isOwnedMediaStoreRow/);
  assert.match(galleryKt, /isWithinAllowedMediaDir/);
  assert.match(galleryKt, /videoThumbCacheFileName\(entry\.uri, entry\.sizeBytes, entry\.createdAtMs, entry\.durationMs\)/);
  assert.match(galleryKt, /deleteCachedThumbnailsForUri/);
  assert.match(galleryKt, /\.mediaprovider/);
  assert.doesNotMatch(galleryKt, /\.apkprovider/);
  assert.match(moduleKt, /galleryExecutor\.execute/);
  assert.match(manifestXml, /expo\.modules\.mediacapture\.DosoMediaFileProvider/);
  assert.match(manifestXml, /\$\{applicationId\}\.mediaprovider/);
  assert.match(mediaPathsXml, /Pictures\/DOSO\//);
  assert.match(mediaPathsXml, /Movies\/DOSO\//);
});
