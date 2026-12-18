import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, PanResponder, Pressable, StyleSheet, View } from 'react-native';

import { Text } from './AppText';

type ResolveLingtuOriginFn = typeof import('../services/lingtuControl').resolveLingtuOrigin;

const MIN_SIZE = 96;
const MAX_SIZE = 260;
const DEPTH_SNAPSHOT_PATH = '/api/v1/camera/depth/snapshot';

let cachedResolveLingtuOrigin: ResolveLingtuOriginFn | null | undefined;
function getResolveLingtuOrigin(): ResolveLingtuOriginFn | null {
  if (cachedResolveLingtuOrigin !== undefined) return cachedResolveLingtuOrigin;
  try {
    const mod = require('../services/lingtuControl') as { resolveLingtuOrigin?: ResolveLingtuOriginFn };
    cachedResolveLingtuOrigin = typeof mod.resolveLingtuOrigin === 'function' ? mod.resolveLingtuOrigin : null;
  } catch {
    cachedResolveLingtuOrigin = null;
  }
  return cachedResolveLingtuOrigin;
}

function parseHttpOriginFallback(endpoint: string): string | null {
  const match = /^(https?):\/\/([^/?#@]+)(?:[/?#].*)?$/i.exec(endpoint.trim());
  if (!match) return null;
  const protocol = match[1].toLowerCase();
  const authority = match[2].trim();
  if (!authority || /[\s]/.test(authority)) return null;
  return `${protocol}://${authority}`;
}

function normalizeHostForOrigin(host: string): string | null {
  const trimmed = host.trim();
  if (!trimmed || /[\s?#]/.test(trimmed)) return null;
  // Bracket bare IPv6 literals so origin resolution preserves the full address instead of stripping `:digits`.
  if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith('[')) {
    const colonCount = (trimmed.match(/:/g) ?? []).length;
    if (colonCount >= 2) {
      if (!/^[0-9a-f:.]+$/i.test(trimmed)) return null;
      return `[${trimmed}]`;
    }
  }
  return trimmed;
}

export function resolveDepthSnapshotUrl({
  host,
  lingtuOrigin,
}: {
  host?: string | null;
  lingtuOrigin?: string | null;
}): string | null {
  const resolveOrigin = getResolveLingtuOrigin();
  const explicitOrigin = lingtuOrigin?.trim();
  if (explicitOrigin) {
    const resolved = resolveOrigin
      ? resolveOrigin({ endpoint: explicitOrigin })
      : parseHttpOriginFallback(explicitOrigin);
    return resolved ? `${resolved}${DEPTH_SNAPSHOT_PATH}` : null;
  }

  const normalizedHost = host ? normalizeHostForOrigin(host) : null;
  if (!normalizedHost) return null;

  if (resolveOrigin) {
    const resolved = resolveOrigin({ host: normalizedHost });
    return resolved ? `${resolved}${DEPTH_SNAPSHOT_PATH}` : null;
  }

  // Fallback for isolated test sandboxes without lingtuControl loaded.
  const withoutScheme = normalizedHost.replace(/^https?:\/\//i, '').split('/')[0] ?? '';
  const hostOnly = withoutScheme.replace(/:[0-9]+$/, '').trim();
  if (!hostOnly || /[\s/?#@]/.test(hostOnly)) return null;
  const isBracketedIpv6 = hostOnly.startsWith('[') && hostOnly.endsWith(']');
  if (!isBracketedIpv6 && /[^0-9a-z.-]/i.test(hostOnly)) return null;
  return `http://${hostOnly}:5050${DEPTH_SNAPSHOT_PATH}`;
}

const LIVE_REFRESH_MS = 330;
const ERROR_RETRY_MS = 1000;

type DepthSlot = Readonly<{
  nonce: number;
  source: Readonly<{ uri: string; cache: 'reload' }>;
}>;

function makeDepthSlot(endpoint: string, nonce: number): DepthSlot {
  return {
    nonce,
    source: { uri: `${endpoint}?ts=${nonce}`, cache: 'reload' },
  };
}

function DepthPreview({ endpoint }: { endpoint: string }) {
  const [state, setState] = useState<{
    slots: readonly [DepthSlot | null, DepthSlot | null];
    loadingSlot: 0 | 1;
    displayedSlot: 0 | 1 | null;
    pending: boolean;
    status: 'loading' | 'ready' | 'error';
  }>(() => ({
    slots: [makeDepthSlot(endpoint, Date.now()), null],
    loadingSlot: 0,
    displayedSlot: null,
    pending: true,
    status: 'loading',
  }));

  const { slots, loadingSlot, displayedSlot, pending, status } = state;
  const activeSlot = slots[loadingSlot]!;
  const activeNonce = activeSlot.nonce;

  const complete = (slotIndex: 0 | 1, expectedNonce: number, result: 'ready' | 'error') => {
    setState(current => {
      if (!current.pending || current.loadingSlot !== slotIndex) return current;
      const slot = current.slots[slotIndex];
      if (!slot || slot.nonce !== expectedNonce) return current;
      return {
        ...current,
        pending: false,
        status: result,
        displayedSlot: result === 'ready' ? slotIndex : null,
      };
    });
  };

  useEffect(() => {
    const timer = pending
      ? setTimeout(() => complete(loadingSlot, activeNonce, 'error'), 3000)
      : setTimeout(() => {
        setState(current => {
          const prevNonce = current.slots[current.loadingSlot]?.nonce ?? 0;
          const nextNonce = Math.max(Date.now(), prevNonce + 1);
          // Alternate into the non-displayed slot so the currently visible backing Image never
          // mutates its URI or triggers a duplicate network reload.
          const nextSlot: 0 | 1 = current.displayedSlot === 0 ? 1 : 0;
          const nextSlots: [DepthSlot | null, DepthSlot | null] = [current.slots[0], current.slots[1]];
          nextSlots[nextSlot] = makeDepthSlot(endpoint, nextNonce);
          return {
            ...current,
            slots: nextSlots,
            loadingSlot: nextSlot,
            pending: true,
          };
        });
      }, status === 'ready' ? LIVE_REFRESH_MS : ERROR_RETRY_MS);
    return () => clearTimeout(timer);
  }, [endpoint, loadingSlot, activeNonce, pending, status]);

  const renderSlot = (slotIndex: 0 | 1) => {
    const slot = slots[slotIndex];
    if (!slot) return null;
    const isLoadingSlot = slotIndex === loadingSlot;
    const isVisible = status === 'ready' && displayedSlot === slotIndex;
    if (!isLoadingSlot && !isVisible) return null;
    return (
      <Image
        key={`depth-slot-${slotIndex}`}
        testID={isLoadingSlot ? 'depth-image' : 'depth-image-ready'}
        accessible={false}
        fadeDuration={0}
        source={slot.source}
        resizeMode="contain"
        style={[StyleSheet.absoluteFill, !isVisible && styles.hidden]}
        onLoad={isLoadingSlot ? () => complete(slotIndex, slot.nonce, 'ready') : undefined}
        onError={isLoadingSlot ? () => complete(slotIndex, slot.nonce, 'error') : undefined}
      />
    );
  };

  return <>
    {renderSlot(0)}
    {renderSlot(1)}
    <Text style={styles.status}>{status === 'ready' ? '机器狗实时源' : status === 'error' ? '深度图暂不可用' : '正在读取'}</Text>
  </>;
}

export function DepthSnapshotView({
  host,
  lingtuOrigin,
  active,
  size = 124,
  defaultExpanded = false,
  fillContainer = false,
}: {
  host: string | null;
  lingtuOrigin?: string | null;
  active: boolean;
  size?: number;
  defaultExpanded?: boolean;
  fillContainer?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [resizing, setResizing] = useState(false);
  const [requestedSize, setRequestedSize] = useState(size);
  const [available, setAvailable] = useState({ width: MAX_SIZE, height: MAX_SIZE });
  const limit = Math.max(MIN_SIZE, Math.floor(Math.min(MAX_SIZE, available.width, available.height)));
  const frameSize = clampSize(requestedSize, limit);
  const canResize = expanded && active && resizing && limit > MIN_SIZE;
  const resizeDisabled = !resizing && (!active || limit === MIN_SIZE);
  const resize = useRef({ allowed: canResize, frameSize, limit });
  resize.current = { allowed: canResize, frameSize, limit };
  const dragStart = useRef<number | null>(null);
  const endpoint = resolveDepthSnapshotUrl({ host, lingtuOrigin });

  const resizePanResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => resize.current.allowed,
    onPanResponderGrant: () => { dragStart.current = resize.current.frameSize; },
    onPanResponderMove: (_, gesture) => {
      if (!resize.current.allowed || dragStart.current === null) return;
      // The centered card grows upward from its fixed bottom edge.
      const delta = Math.abs(gesture.dx) >= Math.abs(gesture.dy) ? gesture.dx * 2 : -gesture.dy;
      setRequestedSize(clampSize(dragStart.current + delta, resize.current.limit));
    },
    onPanResponderRelease: () => { dragStart.current = null; },
    onPanResponderTerminate: () => { dragStart.current = null; },
  }), []);

  if (fillContainer) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.fillContainer]} testID="control-hud-depth">
        {active && endpoint ? <DepthPreview key={endpoint} endpoint={endpoint} />
          : <Text style={[styles.status, styles.fillStatus]}>{active ? '深度图未就绪' : '已暂停'}</Text>}
      </View>
    );
  }

  const close = () => {
    dragStart.current = null;
    setResizing(false);
    setExpanded(false);
  };

  return <View pointerEvents="box-none" style={styles.slot} onLayout={({ nativeEvent: { layout } }) => {
    const { width, height } = layout;
    setAvailable(current => current.width === width && current.height === height ? current : { width, height });
  }}>
    {!expanded ? <Pressable accessibilityLabel="展开深度图" accessibilityRole="button" accessibilityState={{ expanded: false }}
      onPress={() => setExpanded(true)} style={styles.collapsed} testID="control-hud-depth-collapsed">
      <Text style={styles.controlText}>深度图</Text>
      <Ionicons name="chevron-up" size={14} color="#F6F7F8" />
    </Pressable> : <View style={[styles.frame, {
      height: Math.max(47, Math.min(frameSize, available.height)),
      width: frameSize,
    }]} testID="control-hud-depth">
      <View style={styles.preview}>
        {active && endpoint ? <DepthPreview key={endpoint} endpoint={endpoint} />
          : <Text style={styles.status}>{active ? '深度图暂不可用' : '已暂停'}</Text>}
        {canResize ? <View accessible accessibilityLabel="调整深度图大小" accessibilityRole="adjustable"
          accessibilityValue={{ min: MIN_SIZE, max: limit, now: frameSize }}
          accessibilityActions={[{ name: 'increment', label: '放大' }, { name: 'decrement', label: '缩小' }]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            if (!resize.current.allowed) return;
            if (actionName === 'increment') setRequestedSize(current => clampSize(clampSize(current, limit) + 16, limit));
            if (actionName === 'decrement') setRequestedSize(current => clampSize(clampSize(current, limit) - 16, limit));
          }}
          {...resizePanResponder.panHandlers} style={styles.resizeHandle} testID="depth-resize-handle">
          <Ionicons name="resize-outline" size={20} color="#F6F7F8" />
        </View> : null}
      </View>
      <View style={styles.controls}>
        <Pressable accessibilityLabel="收起深度图" accessibilityRole="button" accessibilityState={{ expanded: true }}
          onPress={close} style={styles.control} testID="depth-collapse">
          <Ionicons name="chevron-down" size={18} color="#F6F7F8" />
        </Pressable>
        <Pressable accessibilityLabel={resizing ? '锁定大小' : '调整大小'} accessibilityRole="switch"
          accessibilityState={{ checked: resizing, disabled: resizeDisabled }}
          disabled={resizeDisabled} onPress={() => {
            dragStart.current = null;
            setResizing(value => !value);
          }}
          style={[styles.control, resizing && styles.selected]} testID="depth-resize-toggle">
          <Ionicons name={resizing ? 'lock-open-outline' : 'lock-closed-outline'} size={18} color={resizeDisabled ? '#A0A09B' : '#F6F7F8'} />
        </Pressable>
      </View>
    </View>}
  </View>;
}

function clampSize(value: number, limit: number) {
  return Math.max(MIN_SIZE, Math.min(limit, Math.round(value)));
}

const styles = StyleSheet.create({
  slot: { alignItems: 'center', flex: 1, justifyContent: 'flex-end', width: '100%' },
  collapsed: { alignItems: 'center', backgroundColor: 'rgba(28, 28, 27, 0.78)', borderColor: 'rgba(232, 232, 230, 0.18)', borderRadius: 14, borderWidth: 1, flexDirection: 'row', gap: 6, justifyContent: 'center', minHeight: 44, paddingHorizontal: 12 },
  controlText: { color: '#F6F7F8', fontSize: 12, fontWeight: '600' },
  frame: { backgroundColor: 'rgba(28, 28, 27, 0.86)', borderColor: 'rgba(232, 232, 230, 0.18)', borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  preview: { flex: 1, justifyContent: 'flex-end', overflow: 'hidden' },
  fillContainer: { justifyContent: 'flex-end', overflow: 'hidden' },
  hidden: { opacity: 0 },
  status: { alignSelf: 'flex-start', backgroundColor: 'rgba(28, 28, 27, 0.78)', color: '#E8E8E6', fontSize: 11, paddingHorizontal: 5, paddingVertical: 2 },
  fillStatus: { borderRadius: 5, fontSize: 10, margin: 4 },
  controls: { borderTopColor: 'rgba(232, 232, 230, 0.18)', borderTopWidth: 1, flexDirection: 'row' },
  control: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 44, minWidth: 44 },
  selected: { backgroundColor: 'rgba(232, 232, 230, 0.22)' },
  resizeHandle: { alignItems: 'center', backgroundColor: 'rgba(28, 28, 27, 0.86)', borderBottomLeftRadius: 12, height: 44, justifyContent: 'center', position: 'absolute', right: 0, top: 0, width: 44 },
});
