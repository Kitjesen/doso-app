import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from './AppText';
import type { ControlAccentTone } from '../features/control/controlPreferences';
import {
  deleteControlMedia,
  filterMediaGalleryItems,
  formatMediaClockMs,
  formatMediaDateLabel,
  formatMediaSize,
  getNativeVideoPlayerView,
  isMediaGalleryAvailable,
  listControlMedia,
  openControlMediaExternally,
  shareControlMedia,
  type MediaGalleryDeleteResult,
  type MediaGalleryFilter,
  type MediaGalleryItem,
  type VideoPlaybackStateEvent,
} from '../services/controlMediaGallery';

const PANEL_BG = 'rgba(20, 20, 20, 0.97)';
const SURFACE_BG = '#1B1B1B';
const WELL_BG = '#242424';
const BORDER = 'rgba(255, 255, 255, 0.10)';
const SUBTLE_BORDER = 'rgba(255, 255, 255, 0.06)';
const INK = '#F2F2F2';
const MUTED = '#9A9A9A';
const ACTIVE_GRAPHITE = '#343434';
const ACTIVE_BLUE = '#3E6AE1';
const DANGER_BG = 'rgba(239, 68, 68, 0.16)';
const DANGER_BORDER = 'rgba(239, 68, 68, 0.45)';
const DANGER_INK = '#FCA5A5';

export type MediaGalleryActions = Readonly<{
  isAvailable?: () => boolean;
  list?: () => Promise<MediaGalleryItem[]>;
  remove?: (uris: readonly string[]) => Promise<MediaGalleryDeleteResult>;
  share?: (item: MediaGalleryItem) => Promise<boolean>;
  openExternally?: (item: MediaGalleryItem) => Promise<boolean>;
}>;

export type MediaGalleryModalProps = Readonly<{
  accentTone?: ControlAccentTone;
  maxWidth: number;
  maxHeight: number;
  refreshToken?: number;
  actions?: MediaGalleryActions;
  onClose: () => void;
  onNotice?: (message: string) => void;
  onItemsChanged?: (items: readonly MediaGalleryItem[]) => void;
}>;

const FILTERS: readonly { id: MediaGalleryFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'photo', label: '照片' },
  { id: 'video', label: '视频' },
];

const defaultListAllMedia = (): Promise<MediaGalleryItem[]> => listControlMedia('all');

export function MediaGalleryModal({
  accentTone = 'graphite',
  maxWidth,
  maxHeight,
  refreshToken = 0,
  actions,
  onClose,
  onNotice,
  onItemsChanged,
}: MediaGalleryModalProps) {
  const isAvailableFn = actions?.isAvailable ?? isMediaGalleryAvailable;
  const listFn = actions?.list ?? defaultListAllMedia;
  const removeFn = actions?.remove ?? deleteControlMedia;
  const shareFn = actions?.share ?? shareControlMedia;
  const openExternallyFn = actions?.openExternally ?? openControlMediaExternally;

  const available = isAvailableFn();
  const isBlue = accentTone === 'fsdBlue';
  const activeBg = isBlue ? ACTIVE_BLUE : ACTIVE_GRAPHITE;
  const activeBorder = isBlue ? 'rgba(147, 197, 253, 0.56)' : 'rgba(255, 255, 255, 0.30)';

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const onNoticeRef = useRef(onNotice);
  const onItemsChangedRef = useRef(onItemsChanged);
  onNoticeRef.current = onNotice;
  onItemsChangedRef.current = onItemsChanged;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
    };
  }, []);

  const [items, setItems] = useState<MediaGalleryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<MediaGalleryFilter>('all');
  const [selectedUri, setSelectedUri] = useState<string | null>(null);
  const [multiSelect, setMultiSelect] = useState(false);
  const [checkedUris, setCheckedUris] = useState<readonly string[]>([]);
  const [confirmDeleteUris, setConfirmDeleteUris] = useState<readonly string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [paused, setPaused] = useState(false);
  const [seekRequestMs, setSeekRequestMs] = useState<number | null>(null);
  const [progressTrackWidth, setProgressTrackWidth] = useState(0);
  const [playback, setPlayback] = useState<VideoPlaybackStateEvent>({
    playing: false,
    positionMs: 0,
    durationMs: 0,
    ready: false,
    ended: false,
    error: null,
  });

  const loadItems = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    if (!available) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const next = await listFn();
      if (!mountedRef.current || loadSeqRef.current !== seq) return;
      setItems(next);
      onItemsChangedRef.current?.(next);
      setSelectedUri(prev => (prev && next.some(item => item.uri === prev) ? prev : (next[0]?.uri ?? null)));
    } catch {
      if (mountedRef.current && loadSeqRef.current === seq) {
        onNoticeRef.current?.('读取失败');
      }
    } finally {
      if (mountedRef.current && loadSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [available, listFn]);

  useEffect(() => {
    void loadItems();
  }, [loadItems, refreshToken]);

  const filteredItems = useMemo(() => filterMediaGalleryItems(items, filter), [filter, items]);

  const selectedItem = useMemo(() => {
    if (filteredItems.length === 0) return null;
    return filteredItems.find(item => item.uri === selectedUri) ?? filteredItems[0];
  }, [filteredItems, selectedUri]);

  useEffect(() => {
    setPaused(false);
    setSeekRequestMs(null);
    setConfirmDeleteUris(null);
    setPlayback({
      playing: false,
      positionMs: 0,
      durationMs: selectedItem?.durationMs ?? 0,
      ready: false,
      ended: false,
      error: null,
    });
  }, [selectedItem?.uri, selectedItem?.durationMs]);

  const toggleChecked = useCallback((uri: string) => {
    setCheckedUris(prev => (prev.includes(uri) ? prev.filter(u => u !== uri) : [...prev, uri]));
  }, []);

  const handleItemPress = useCallback((item: MediaGalleryItem) => {
    if (multiSelect) {
      toggleChecked(item.uri);
      return;
    }
    setSelectedUri(item.uri);
  }, [multiSelect, toggleChecked]);

  const handleConfirmDelete = useCallback(async () => {
    if (!confirmDeleteUris || confirmDeleteUris.length === 0 || deleting) return;
    setDeleting(true);
    try {
      const result = await removeFn(confirmDeleteUris);
      const failedSet = new Set(result.failedUris);
      const removedSet = new Set(confirmDeleteUris.filter(uri => !failedSet.has(uri)));
      setItems(prev => {
        const next = prev.filter(item => !removedSet.has(item.uri));
        onItemsChanged?.(next);
        return next;
      });
      setCheckedUris(prev => prev.filter(uri => !removedSet.has(uri)));
      setConfirmDeleteUris(null);
      if (result.deletedCount > 0) {
        onNotice?.(result.failedUris.length > 0 ? `已删 ${result.deletedCount} 项` : '已删除');
        if (multiSelect) setMultiSelect(false);
      } else {
        onNotice?.('删除失败');
      }
    } catch {
      onNotice?.('删除失败');
    } finally {
      setDeleting(false);
    }
  }, [confirmDeleteUris, deleting, multiSelect, onItemsChanged, onNotice, removeFn]);

  const handleShare = useCallback(async (item: MediaGalleryItem) => {
    try {
      const ok = await shareFn(item);
      if (!ok) onNotice?.('分享失败');
    } catch {
      onNotice?.('分享失败');
    }
  }, [onNotice, shareFn]);

  const handleOpenExternal = useCallback(async (item: MediaGalleryItem) => {
    try {
      const ok = await openExternallyFn(item);
      if (!ok) onNotice?.('打开失败');
    } catch {
      onNotice?.('打开失败');
    }
  }, [onNotice, openExternallyFn]);

  const NativeVideoPlayer = useMemo(() => getNativeVideoPlayerView(), []);
  const totalDurationMs = playback.durationMs > 0 ? playback.durationMs : (selectedItem?.durationMs ?? 0);
  const progressRatio = totalDurationMs > 0 ? Math.min(1, Math.max(0, playback.positionMs / totalDurationMs)) : 0;

  const metaText = useMemo(() => {
    if (!selectedItem) return '';
    const parts: string[] = [];
    const dateStr = formatMediaDateLabel(selectedItem.createdAtMs);
    if (dateStr) parts.push(dateStr);
    if (selectedItem.width > 0 && selectedItem.height > 0) {
      parts.push(`${selectedItem.width}×${selectedItem.height}`);
    }
    if (selectedItem.sizeBytes > 0) {
      parts.push(formatMediaSize(selectedItem.sizeBytes));
    }
    return parts.join(' · ');
  }, [selectedItem]);

  return (
    <View style={[styles.shell, { width: maxWidth, height: maxHeight }]} testID="media-gallery-modal">
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Ionicons color={INK} name="images-outline" size={16} />
          <Text style={styles.title}>相册</Text>
          <View style={styles.filterGroup}>
            {FILTERS.map(tab => {
              const selected = filter === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  accessibilityLabel={tab.label}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => setFilter(tab.id)}
                  style={({ pressed }) => [
                    styles.filterBtn,
                    selected && { backgroundColor: activeBg, borderColor: activeBorder },
                    pressed && styles.pressed,
                  ]}
                  testID={`media-gallery-filter-${tab.id}`}
                >
                  <Text style={[styles.filterText, selected && styles.filterTextActive]}>{tab.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.headerRight}>
          {filteredItems.length > 0 ? (
            <Pressable
              accessibilityLabel={multiSelect ? '完成多选' : '多选管理'}
              accessibilityRole="button"
              onPress={() => {
                setMultiSelect(prev => !prev);
                setCheckedUris([]);
                setConfirmDeleteUris(null);
              }}
              style={({ pressed }) => [
                styles.headerActionBtn,
                multiSelect && { backgroundColor: activeBg, borderColor: activeBorder },
                pressed && styles.pressed,
              ]}
              testID="media-gallery-multiselect-toggle"
            >
              <Text style={styles.headerActionText}>{multiSelect ? '完成' : '多选'}</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityLabel="刷新相册"
            accessibilityRole="button"
            disabled={loading}
            onPress={() => { void loadItems(); }}
            style={({ pressed }) => [styles.iconBtn, loading && styles.disabled, pressed && styles.pressed]}
            testID="media-gallery-refresh"
          >
            <Ionicons color={INK} name="refresh-outline" size={15} />
          </Pressable>
          <Pressable
            accessibilityLabel="关闭相册"
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            testID="media-gallery-close"
          >
            <Ionicons color={MUTED} name="close" size={17} />
          </Pressable>
        </View>
      </View>

      <View style={styles.body}>
        {/* Left pane: Grid */}
        <View style={styles.gridPane}>
          {!available ? (
            <View style={styles.emptyBox} testID="media-gallery-unavailable">
              <Ionicons color={MUTED} name="images-outline" size={26} />
              <Text style={styles.emptyText}>暂无相册</Text>
            </View>
          ) : loading && items.length === 0 ? (
            <View style={styles.emptyBox} testID="media-gallery-loading">
              <Text style={styles.emptyText}>加载中</Text>
            </View>
          ) : filteredItems.length === 0 ? (
            <View style={styles.emptyBox} testID="media-gallery-empty">
              <Ionicons color={MUTED} name="film-outline" size={26} />
              <Text style={styles.emptyText}>暂无媒体</Text>
            </View>
          ) : (
            <ScrollView
              contentContainerStyle={styles.gridContent}
              showsVerticalScrollIndicator={false}
              testID="media-gallery-grid"
            >
              {filteredItems.map(item => {
                const isSelected = !multiSelect && selectedItem?.uri === item.uri;
                const isChecked = multiSelect && checkedUris.includes(item.uri);
                return (
                  <Pressable
                    key={item.id}
                    accessibilityLabel={item.fileName}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected || isChecked }}
                    onPress={() => handleItemPress(item)}
                    style={({ pressed }) => [
                      styles.thumbCard,
                      (isSelected || isChecked) && { borderColor: isBlue ? '#60A5FA' : '#EAEAEA' },
                      pressed && styles.pressed,
                    ]}
                    testID={`media-gallery-item-${item.id}`}
                  >
                    {item.thumbnailUri ? (
                      <Image
                        resizeMode="cover"
                        source={{ uri: item.thumbnailUri }}
                        style={styles.thumbImage}
                      />
                    ) : (
                      <View style={styles.thumbPlaceholder}>
                        <Ionicons color={MUTED} name={item.kind === 'video' ? 'videocam-outline' : 'image-outline'} size={20} />
                      </View>
                    )}
                    {item.kind === 'video' ? (
                      <View style={styles.videoBadge}>
                        <Ionicons color={INK} name="play" size={9} />
                        {item.durationMs > 0 ? (
                          <Text style={styles.videoBadgeText}>{formatMediaClockMs(item.durationMs)}</Text>
                        ) : null}
                      </View>
                    ) : null}
                    {multiSelect ? (
                      <View style={[styles.checkCircle, isChecked && { backgroundColor: isBlue ? ACTIVE_BLUE : '#EAEAEA', borderColor: 'transparent' }]}>
                        {isChecked ? <Ionicons color={isBlue ? '#FFFFFF' : '#141414'} name="checkmark" size={11} /> : null}
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {multiSelect && filteredItems.length > 0 ? (
            <View style={styles.batchBar} testID="media-gallery-batch-bar">
              <Pressable
                accessibilityLabel="全选"
                accessibilityRole="button"
                onPress={() => {
                  const allVisible = filteredItems.map(item => item.uri);
                  const allSelected = allVisible.every(uri => checkedUris.includes(uri));
                  setCheckedUris(allSelected ? [] : allVisible);
                }}
                style={({ pressed }) => [styles.batchBtn, pressed && styles.pressed]}
                testID="media-gallery-select-all"
              >
                <Text style={styles.batchBtnText}>
                  {filteredItems.every(item => checkedUris.includes(item.uri)) ? '取消全选' : '全选'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityLabel="删除所选"
                accessibilityRole="button"
                disabled={checkedUris.length === 0 || deleting}
                onPress={() => setConfirmDeleteUris(checkedUris)}
                style={({ pressed }) => [
                  styles.batchDangerBtn,
                  (checkedUris.length === 0 || deleting) && styles.disabled,
                  pressed && styles.pressed,
                ]}
                testID="media-gallery-batch-delete"
              >
                <Text style={styles.dangerText}>{`删除 (${checkedUris.length})`}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* Right pane: Preview & Actions */}
        <View style={styles.previewPane}>
          <View style={styles.previewStage}>
            {selectedItem ? (
              selectedItem.kind === 'photo' ? (
                <Image
                  resizeMode="contain"
                  source={{ uri: selectedItem.uri }}
                  style={styles.previewImage}
                  testID="media-gallery-photo-preview"
                />
              ) : NativeVideoPlayer ? (
                <View style={styles.videoWrap} testID="media-gallery-video-preview">
                  <NativeVideoPlayer
                    muted={false}
                    onPlaybackState={event => {
                      const next = event?.nativeEvent;
                      if (next) {
                        setPlayback(next);
                        if (next.ended) setPaused(true);
                      }
                    }}
                    paused={paused}
                    seekRequestMs={seekRequestMs}
                    style={styles.videoSurface}
                    uri={selectedItem.uri}
                  />
                  <View style={styles.videoControlsBar}>
                    <Pressable
                      accessibilityLabel={paused || playback.ended ? '播放' : '暂停'}
                      accessibilityRole="button"
                      onPress={() => {
                        if (playback.ended) {
                          setPlayback(prev => ({ ...prev, ended: false, positionMs: 0 }));
                          setSeekRequestMs(prev => (prev === 0 ? null : 0));
                          setPaused(false);
                        } else {
                          setPaused(prev => !prev);
                        }
                      }}
                      style={({ pressed }) => [styles.playBtn, pressed && styles.pressed]}
                      testID="media-gallery-video-play-toggle"
                    >
                      <Ionicons color={INK} name={paused || playback.ended ? 'play' : 'pause'} size={14} />
                    </Pressable>
                    <Text style={styles.timeText}>{formatMediaClockMs(playback.positionMs)}</Text>
                    <Pressable
                      accessibilityLabel="调整进度"
                      accessibilityRole="adjustable"
                      hitSlop={10}
                      onLayout={event => {
                        const nextWidth = event?.nativeEvent?.layout?.width;
                        if (typeof nextWidth === 'number' && Number.isFinite(nextWidth) && nextWidth > 0) {
                          setProgressTrackWidth(nextWidth);
                        }
                      }}
                      onPress={event => {
                        if (totalDurationMs <= 0) return;
                        const locX = event?.nativeEvent?.locationX;
                        if (typeof locX !== 'number' || !Number.isFinite(locX)) return;
                        const ratio = Math.min(1, Math.max(0, locX / Math.max(1, progressTrackWidth || 160)));
                        setSeekRequestMs(Math.round(ratio * totalDurationMs));
                      }}
                      style={styles.progressTrack}
                      testID="media-gallery-video-progress"
                    >
                      <View style={[styles.progressFill, { width: `${Math.round(progressRatio * 100)}%` }]} />
                    </Pressable>
                    <Text style={styles.timeText}>{formatMediaClockMs(totalDurationMs)}</Text>
                  </View>
                </View>
              ) : (
                <View style={styles.videoFallback} testID="media-gallery-video-fallback">
                  {selectedItem.thumbnailUri ? (
                    <Image
                      resizeMode="contain"
                      source={{ uri: selectedItem.thumbnailUri }}
                      style={styles.previewImage}
                    />
                  ) : (
                    <Ionicons color={MUTED} name="videocam-outline" size={32} />
                  )}
                  <Pressable
                    accessibilityLabel="播放视频"
                    accessibilityRole="button"
                    onPress={() => { void handleOpenExternal(selectedItem); }}
                    style={({ pressed }) => [styles.externalPlayBtn, pressed && styles.pressed]}
                    testID="media-gallery-open-external"
                  >
                    <Ionicons color={INK} name="play-circle-outline" size={18} />
                    <Text style={styles.externalPlayText}>播放</Text>
                  </Pressable>
                </View>
              )
            ) : (
              <View style={styles.emptyBox}>
                <Ionicons color={MUTED} name="image-outline" size={28} />
                <Text style={styles.emptyText}>未选择</Text>
              </View>
            )}
          </View>

          {confirmDeleteUris ? (
            <View style={styles.confirmBar} testID="media-gallery-delete-confirm">
              <Text numberOfLines={1} style={styles.confirmText}>
                {confirmDeleteUris.length > 1 ? `确认删除 ${confirmDeleteUris.length} 项` : '确认删除'}
              </Text>
              <View style={styles.confirmBtns}>
                <Pressable
                  accessibilityLabel="取消删除"
                  accessibilityRole="button"
                  disabled={deleting}
                  onPress={() => setConfirmDeleteUris(null)}
                  style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                  testID="media-gallery-delete-cancel"
                >
                  <Text style={styles.actionBtnText}>取消</Text>
                </Pressable>
                <Pressable
                  accessibilityLabel="确认删除"
                  accessibilityRole="button"
                  disabled={deleting}
                  onPress={() => { void handleConfirmDelete(); }}
                  style={({ pressed }) => [styles.dangerBtn, deleting && styles.disabled, pressed && styles.pressed]}
                  testID="media-gallery-delete-ok"
                >
                  <Text style={styles.dangerText}>{deleting ? '删除中' : '删除'}</Text>
                </Pressable>
              </View>
            </View>
          ) : selectedItem ? (
            <View style={styles.footerBar}>
              <Text numberOfLines={1} style={styles.metaText}>{metaText || selectedItem.fileName}</Text>
              <View style={styles.footerActions}>
                <Pressable
                  accessibilityLabel="分享"
                  accessibilityRole="button"
                  onPress={() => { void handleShare(selectedItem); }}
                  style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                  testID="media-gallery-share"
                >
                  <Ionicons color={INK} name="share-outline" size={14} />
                  <Text style={styles.actionBtnText}>分享</Text>
                </Pressable>
                <Pressable
                  accessibilityLabel="删除"
                  accessibilityRole="button"
                  onPress={() => setConfirmDeleteUris([selectedItem.uri])}
                  style={({ pressed }) => [styles.dangerBtn, pressed && styles.pressed]}
                  testID="media-gallery-delete"
                >
                  <Ionicons color={DANGER_INK} name="trash-outline" size={14} />
                  <Text style={styles.dangerText}>删除</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    backgroundColor: PANEL_BG,
    borderColor: BORDER,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    alignItems: 'center',
    borderBottomColor: SUBTLE_BORDER,
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  headerLeft: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  title: {
    color: INK,
    fontSize: 13.5,
    fontWeight: '700',
  },
  filterGroup: {
    flexDirection: 'row',
    gap: 4,
    marginLeft: 4,
  },
  filterBtn: {
    backgroundColor: WELL_BG,
    borderColor: 'transparent',
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  filterText: {
    color: MUTED,
    fontSize: 11.5,
    fontWeight: '600',
  },
  filterTextActive: {
    color: INK,
  },
  headerRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  headerActionBtn: {
    backgroundColor: WELL_BG,
    borderColor: SUBTLE_BORDER,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  headerActionText: {
    color: INK,
    fontSize: 11.5,
    fontWeight: '600',
  },
  iconBtn: {
    alignItems: 'center',
    backgroundColor: WELL_BG,
    borderRadius: 8,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  body: {
    flex: 1,
    flexDirection: 'row',
  },
  gridPane: {
    borderRightColor: SUBTLE_BORDER,
    borderRightWidth: 1,
    flex: 0.44,
  },
  gridContent: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    padding: 10,
  },
  thumbCard: {
    aspectRatio: 16 / 10,
    backgroundColor: WELL_BG,
    borderColor: SUBTLE_BORDER,
    borderRadius: 8,
    borderWidth: 1.5,
    overflow: 'hidden',
    position: 'relative',
    width: '31%',
  },
  thumbImage: {
    height: '100%',
    width: '100%',
  },
  thumbPlaceholder: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  videoBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    borderRadius: 4,
    bottom: 3,
    flexDirection: 'row',
    gap: 2,
    paddingHorizontal: 4,
    paddingVertical: 1,
    position: 'absolute',
    right: 3,
  },
  videoBadgeText: {
    color: INK,
    fontSize: 9.5,
    fontWeight: '600',
  },
  checkCircle: {
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    borderColor: 'rgba(255, 255, 255, 0.75)',
    borderRadius: 9,
    borderWidth: 1.5,
    height: 18,
    justifyContent: 'center',
    position: 'absolute',
    right: 4,
    top: 4,
    width: 18,
  },
  batchBar: {
    alignItems: 'center',
    borderTopColor: SUBTLE_BORDER,
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  batchBtn: {
    backgroundColor: WELL_BG,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  batchBtnText: {
    color: INK,
    fontSize: 11.5,
    fontWeight: '600',
  },
  batchDangerBtn: {
    backgroundColor: DANGER_BG,
    borderColor: DANGER_BORDER,
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  previewPane: {
    backgroundColor: SURFACE_BG,
    flex: 0.56,
    justifyContent: 'space-between',
  },
  previewStage: {
    alignItems: 'center',
    backgroundColor: '#0E0E0E',
    flex: 1,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  previewImage: {
    height: '100%',
    width: '100%',
  },
  videoWrap: {
    flex: 1,
    position: 'relative',
    width: '100%',
  },
  videoSurface: {
    flex: 1,
    width: '100%',
  },
  videoControlsBar: {
    alignItems: 'center',
    backgroundColor: 'rgba(14, 14, 14, 0.84)',
    bottom: 0,
    flexDirection: 'row',
    gap: 8,
    left: 0,
    paddingHorizontal: 10,
    paddingVertical: 6,
    position: 'absolute',
    right: 0,
  },
  playBtn: {
    alignItems: 'center',
    backgroundColor: WELL_BG,
    borderRadius: 12,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  timeText: {
    color: INK,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
    minWidth: 32,
  },
  progressTrack: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 3,
    flex: 1,
    height: 6,
    overflow: 'hidden',
  },
  progressFill: {
    backgroundColor: '#EAEAEA',
    height: '100%',
  },
  videoFallback: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    width: '100%',
  },
  externalPlayBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(20, 20, 20, 0.86)',
    borderColor: BORDER,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 7,
    position: 'absolute',
  },
  externalPlayText: {
    color: INK,
    fontSize: 12.5,
    fontWeight: '600',
  },
  footerBar: {
    alignItems: 'center',
    borderTopColor: SUBTLE_BORDER,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  metaText: {
    color: MUTED,
    flex: 1,
    fontSize: 11,
  },
  footerActions: {
    flexDirection: 'row',
    gap: 6,
  },
  actionBtn: {
    alignItems: 'center',
    backgroundColor: WELL_BG,
    borderColor: SUBTLE_BORDER,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  actionBtnText: {
    color: INK,
    fontSize: 11.5,
    fontWeight: '600',
  },
  dangerBtn: {
    alignItems: 'center',
    backgroundColor: DANGER_BG,
    borderColor: DANGER_BORDER,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  dangerText: {
    color: DANGER_INK,
    fontSize: 11.5,
    fontWeight: '600',
  },
  confirmBar: {
    alignItems: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.10)',
    borderTopColor: DANGER_BORDER,
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  confirmText: {
    color: DANGER_INK,
    fontSize: 12,
    fontWeight: '600',
  },
  confirmBtns: {
    flexDirection: 'row',
    gap: 6,
  },
  emptyBox: {
    alignItems: 'center',
    flex: 1,
    gap: 6,
    justifyContent: 'center',
    padding: 16,
  },
  emptyText: {
    color: MUTED,
    fontSize: 12,
  },
  pressed: {
    opacity: 0.72,
  },
  disabled: {
    opacity: 0.45,
  },
});
