import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View, type AccessibilityActionEvent, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { Text } from './AppText';
import { useAppTheme } from '../theme';
import { getProductAppearance } from '../appearance';
import { controlSetupAppearance } from './ControlSetupSurface';

type Props = Readonly<{
  value: number;
  minimumValue: number;
  maximumValue: number;
  step?: number;
  label?: string;
  accessibilityLabel: string;
  testID: string;
  disabled?: boolean;
  glass?: boolean;
  orientation?: 'horizontal' | 'vertical';
  size?: 'default' | 'large';
  formatValue?: (value: number) => string;
  onValueChange?: (value: number) => void;
  onSlidingComplete: (value: number) => void;
}>;
type TouchIdentifier = string | number;
type Touch = Readonly<{ identifier: TouchIdentifier; pageX: number; pageY?: number; locationX?: number; locationY?: number }>;
type Gesture = Readonly<{
  identifier: TouchIdentifier; origin: number; extent: number; startValue: number; startedAt: number | null;
}>;
type KeyboardInput = Readonly<{ key: string; preventDefault?: () => void }>;
const THUMB_SIZE = 28;
const RADIUS = THUMB_SIZE / 2;
const VISUAL_THUMB = 15;
const VISUAL_RADIUS = VISUAL_THUMB / 2;
const LARGE_VERTICAL_THUMB_W = 44;
const LARGE_VERTICAL_THUMB_H = 26;
const LARGE_VERTICAL_THUMB_HALF_H = LARGE_VERTICAL_THUMB_H / 2;

function timestamp(event: GestureResponderEvent) {
  const value = event.nativeEvent.timestamp;
  return Number.isFinite(value) ? value : null;
}
function touches(event: GestureResponderEvent, changed = false): readonly Touch[] {
  const values = changed ? event.nativeEvent.changedTouches : event.nativeEvent.touches;
  return Array.isArray(values) ? values as readonly Touch[] : [];
}
function validIdentifier(value: unknown): value is TouchIdentifier {
  return typeof value === 'number' && Number.isFinite(value)
    || typeof value === 'string' && value.length > 0 && value.length <= 128;
}

/** Layout-only input. Preview moves are separate from the one release commit. */
export function ControlSlider({ value, minimumValue, maximumValue, step = 0.01, label, accessibilityLabel,
  testID, disabled = false, glass = false, orientation = 'horizontal', size = 'default', formatValue = String, onValueChange, onSlidingComplete }: Props) {
  const vertical = orientation === 'vertical';
  const largeVertical = vertical && size === 'large';
  const { isDark } = useAppTheme();
  const appearance = glass ? { ...getProductAppearance(true), ...controlSetupAppearance, canvas: '#F2F2F2' } : getProductAppearance(isDark);
  const validRange = Number.isFinite(minimumValue) && Number.isFinite(maximumValue) && maximumValue > minimumValue
    && Number.isFinite(step) && step > 0;
  const min = validRange ? minimumValue : 0, max = validRange ? maximumValue : 1;
  const quantum = validRange ? step : 0.01;
  const normalize = (next: number) => {
    const bounded = Math.min(max, Math.max(min, Number.isFinite(next) ? next : min));
    if (bounded === max || bounded === min) return bounded;
    return Math.round(Math.min(max, Math.max(min, min + Math.round((bounded - min) / quantum) * quantum)) * 1_000_000) / 1_000_000;
  };
  const unavailable = disabled || !validRange || !Number.isFinite(value);
  const [displayValue, setDisplayValue] = useState(normalize(value));
  const [extent, setExtent] = useState(0);
  const [active, setActive] = useState(false);
  const mounted = useRef(true);
  const gesture = useRef<Gesture | null>(null);
  const extentRef = useRef(0);
  const frame = useRef({ width: 0, height: 0, x: 0, y: 0 });
  const displayed = useRef(displayValue);
  const current = useRef({ unavailable, vertical, min, max, step, value: normalize(value), normalize, onValueChange, onSlidingComplete });
  current.current = { unavailable, vertical, min, max, step, value: normalize(value), normalize, onValueChange, onSlidingComplete };

  const show = useCallback((next: number, notify: boolean) => {
    if (!mounted.current) return;
    const result = current.current.normalize(next);
    if (result === displayed.current) return;
    displayed.current = result;
    setDisplayValue(result);
    if (notify) current.current.onValueChange?.(result);
  }, []);
  const retire = useCallback((restorePreview: boolean) => {
    const previous = gesture.current;
    gesture.current = null;
    if (!mounted.current) return;
    setActive(false);
    if (previous && restorePreview) show(previous.startValue, true);
  }, [show]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; gesture.current = null; };
  }, []);
  useEffect(() => {
    if (!gesture.current) show(current.current.value, false);
  }, [value, show]);
  useEffect(() => {
    // Disabling or changing the input contract retires the old gesture silently.
    // Parent reset/close owns its value; no late preview or commit can overwrite it.
    retire(false);
    show(current.current.value, false);
  }, [unavailable, min, max, step, retire, show]);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    if (!mounted.current) return;
    const measuredFrame = event.nativeEvent.layout;
    const measured = current.current.vertical ? measuredFrame.height : measuredFrame.width;
    const next = Number.isFinite(measured) && measured > THUMB_SIZE ? measured : 0;
    const finite = (number: number) => Number.isFinite(number) ? number : 0;
    const nextFrame = {
      width: current.current.vertical ? finite(measuredFrame.width) : next,
      height: current.current.vertical ? next : finite(measuredFrame.height),
      x: finite(measuredFrame.x),
      y: finite(measuredFrame.y),
    };
    if (Object.keys(nextFrame).every(key => nextFrame[key as keyof typeof nextFrame] === frame.current[key as keyof typeof nextFrame])) return;
    // A resized track has a different page origin; do not retarget a held finger.
    retire(true);
    frame.current = nextFrame;
    extentRef.current = next;
    setExtent(next);
  }, [retire]);
  const isStale = (event: GestureResponderEvent, held: Gesture) => {
    const at = timestamp(event);
    return held.startedAt !== null && at !== null && at < held.startedAt;
  };
  const moveTo = useCallback((pagePos: number, held: Gesture) => {
    if (!Number.isFinite(pagePos) || held.extent <= THUMB_SIZE) return;
    const rawRatio = (pagePos - held.origin - RADIUS) / (held.extent - THUMB_SIZE);
    const ratio = Math.min(1, Math.max(0, current.current.vertical ? 1 - rawRatio : rawRatio));
    show(current.current.min + ratio * (current.current.max - current.current.min), true);
  }, [show]);
  const readPagePos = (item: Touch, isVertical: boolean) => (isVertical ? item.pageY : item.pageX);
  const onGrant = useCallback((event: GestureResponderEvent) => {
    if (!mounted.current || current.current.unavailable || gesture.current || extentRef.current <= THUMB_SIZE) return;
    const isVertical = current.current.vertical;
    const isEligible = (item: Touch) => validIdentifier(item.identifier) && Number.isFinite(readPagePos(item, isVertical));
    const owner = touches(event, true).find(isEligible) ?? touches(event).find(isEligible);
    if (!owner) return;
    const pagePos = readPagePos(owner, isVertical) as number;
    const ownerLocal = isVertical ? owner.locationY : owner.locationX;
    const eventLocal = isVertical ? event.nativeEvent.locationY : event.nativeEvent.locationX;
    const local = Number.isFinite(ownerLocal) ? ownerLocal : eventLocal;
    if (!Number.isFinite(local)) return;
    const held: Gesture = { identifier: owner.identifier, origin: pagePos - Number(local), extent: extentRef.current,
      startValue: displayed.current, startedAt: timestamp(event) };
    gesture.current = held;
    setActive(true);
    moveTo(pagePos, held);
  }, [moveTo]);
  const onMove = useCallback((event: GestureResponderEvent) => {
    const held = gesture.current;
    if (!mounted.current || current.current.unavailable || !held || isStale(event, held)) return;
    const owner = touches(event).find(item => item.identifier === held.identifier);
    const pagePos = owner ? readPagePos(owner, current.current.vertical) : undefined;
    if (typeof pagePos === 'number' && Number.isFinite(pagePos)) moveTo(pagePos, held);
  }, [moveTo]);
  const onEnd = useCallback((event: GestureResponderEvent) => {
    const held = gesture.current;
    if (!mounted.current || current.current.unavailable || !held || isStale(event, held)) return;
    const changed = touches(event, true).find(item => item.identifier === held.identifier);
    const remaining = touches(event).some(item => item.identifier === held.identifier);
    if (!changed && remaining) return;
    const changedPos = changed ? readPagePos(changed, current.current.vertical) : undefined;
    if (typeof changedPos === 'number' && Number.isFinite(changedPos)) moveTo(changedPos, held);
    if (!mounted.current || current.current.unavailable || gesture.current !== held) return;
    const completed = displayed.current;
    retire(false);
    current.current.onSlidingComplete(completed);
  }, [moveTo, retire]);
  const discrete = useCallback((next: number) => {
    if (!mounted.current || current.current.unavailable || gesture.current) return;
    const result = current.current.normalize(next);
    if (result === displayed.current) return;
    show(result, true);
    if (!mounted.current || current.current.unavailable || gesture.current) return;
    current.current.onSlidingComplete(result);
  }, [show]);
  const onAccessibilityAction = useCallback((event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === 'increment') discrete(displayed.current + current.current.step);
    if (event.nativeEvent.actionName === 'decrement') discrete(displayed.current - current.current.step);
  }, [discrete]);
  const onKeyDown = useCallback((event: KeyboardInput) => {
    if (!mounted.current || current.current.unavailable || gesture.current) return;
    const next = event.key === 'Home' ? current.current.min : event.key === 'End' ? current.current.max
      : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? displayed.current - current.current.step
      : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? displayed.current + current.current.step : null;
    if (next === null) return;
    event.preventDefault?.();
    discrete(next);
  }, [discrete]);
  const onCancel = useCallback((event?: GestureResponderEvent) => {
    const held = gesture.current;
    if (!mounted.current || !held || event && isStale(event, held)) return;
    if (event && touches(event, true).length > 0 && !touches(event, true).some(item => item.identifier === held.identifier)
      && touches(event).some(item => item.identifier === held.identifier)) return;
    retire(true);
  }, [retire]);
  const keyboardProps: { onKeyDown?: (event: KeyboardInput) => void; tabIndex?: -1 | 0 } = Platform.OS === 'web'
    ? { onKeyDown, tabIndex: unavailable ? -1 : 0 } : {};
  const fraction = (displayValue - min) / (max - min);
  const travel = Math.max(0, extent - THUMB_SIZE) * fraction;

  return <View style={[styles.container, vertical && styles.containerVertical]}>
    {label ? <View pointerEvents="none" style={styles.labelRow}>
      <Text style={[styles.label, glass && styles.labelGlass, { color: appearance.secondary }]}>{label}</Text>
      <Text style={[styles.value, { color: appearance.ink }]} testID={`${testID}-value`}>{formatValue(displayValue)}</Text>
    </View> : null}
    <View {...keyboardProps} accessible accessibilityRole="adjustable" accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: unavailable }}
      accessibilityValue={{ min, max, now: displayValue, text: formatValue(displayValue) }}
      accessibilityActions={[{ name: 'increment', label: '增大' }, { name: 'decrement', label: '减小' }]}
      onAccessibilityAction={onAccessibilityAction} onLayout={onLayout} testID={testID}
      onStartShouldSetResponder={() => mounted.current && !current.current.unavailable && extentRef.current > THUMB_SIZE}
      onMoveShouldSetResponder={() => mounted.current && !current.current.unavailable && extentRef.current > THUMB_SIZE}
      onResponderGrant={onGrant} onResponderMove={onMove} onResponderEnd={onEnd} onResponderRelease={onEnd}
      onResponderTerminate={onCancel} onTouchCancel={onCancel} onResponderTerminationRequest={() => false}
      style={[
        vertical ? (largeVertical ? styles.touchAreaVerticalLarge : styles.touchAreaVertical) : styles.touchArea,
        !vertical && glass && styles.touchAreaGlass,
        { opacity: unavailable ? (largeVertical ? 0.52 : 0.4) : 1 },
      ]}>
      {vertical ? (
        <>
          <View
            pointerEvents="none"
            style={[
              largeVertical ? styles.trackVerticalLarge : styles.trackVertical,
              largeVertical && glass
                ? { backgroundColor: 'rgba(18, 20, 24, 0.56)', borderColor: 'rgba(255, 255, 255, 0.24)' }
                : { backgroundColor: glass ? 'rgba(255, 255, 255, 0.16)' : appearance.border },
            ]}
          />
          <View pointerEvents="none" style={[largeVertical ? styles.fillVerticalLarge : styles.fillVertical, { height: Math.max(0, travel), backgroundColor: glass ? '#F0F2F6' : appearance.action }]} />
          <View
            pointerEvents="none"
            style={[
              largeVertical ? styles.thumbVerticalLarge : styles.thumbVertical,
              {
                bottom: travel + RADIUS - (largeVertical ? LARGE_VERTICAL_THUMB_HALF_H : VISUAL_RADIUS),
                borderColor: active ? '#FFFFFF' : glass ? 'rgba(18, 20, 24, 0.50)' : appearance.border,
                backgroundColor: glass ? '#F5F6F8' : appearance.canvas,
              },
            ]}
          >
            {largeVertical ? <View style={styles.thumbVerticalGrip} /> : null}
          </View>
        </>
      ) : (
        <>
          <View pointerEvents="none" style={[styles.track, glass && styles.trackGlass, { backgroundColor: glass ? 'rgba(255, 255, 255, 0.14)' : appearance.border }]} />
          <View pointerEvents="none" style={[styles.fill, glass && styles.trackGlass, { width: Math.max(0, travel), backgroundColor: glass ? '#EAEAEA' : appearance.action }]} />
          <View pointerEvents="none" style={[styles.thumb, glass && styles.thumbGlass, { left: travel + RADIUS - VISUAL_RADIUS, borderColor: active ? '#FFFFFF' : glass ? 'rgba(18, 18, 18, 0.55)' : appearance.border,
            backgroundColor: glass ? '#F2F2F2' : appearance.canvas }]} />
        </>
      )}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  container: { gap: 0 },
  containerVertical: { alignItems: 'center', flex: 1, width: '100%' },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: 14, lineHeight: 22 },
  labelGlass: { fontSize: 12.5, lineHeight: 17 },
  value: { fontSize: 12, lineHeight: 18, fontWeight: '500', fontVariant: ['tabular-nums'] },
  touchArea: { height: 44, minHeight: 44, justifyContent: 'center' },
  touchAreaGlass: { height: 34, minHeight: 34 },
  touchAreaVertical: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 54, width: 30, minWidth: 30 },
  touchAreaVerticalLarge: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 88, width: 52, minWidth: 52 },
  track: { position: 'absolute', top: 20, left: RADIUS, right: RADIUS, height: 4, borderRadius: 2 },
  fill: { position: 'absolute', top: 20, left: RADIUS, height: 4, borderRadius: 2 },
  trackGlass: { top: 15, height: 4, borderRadius: 2 },
  trackVertical: { position: 'absolute', top: RADIUS, bottom: RADIUS, left: 13, width: 4, borderRadius: 2 },
  fillVertical: { position: 'absolute', bottom: RADIUS, left: 13, width: 4, borderRadius: 2 },
  trackVerticalLarge: { position: 'absolute', top: RADIUS, bottom: RADIUS, alignSelf: 'center', width: 16, borderRadius: 8, borderWidth: 1 },
  fillVerticalLarge: { position: 'absolute', bottom: RADIUS, alignSelf: 'center', width: 16, borderRadius: 8 },
  thumb: { position: 'absolute', top: 14.5, height: VISUAL_THUMB, width: VISUAL_THUMB, borderRadius: VISUAL_RADIUS, borderWidth: 1, elevation: 1 },
  thumbGlass: { top: 9.5 },
  thumbVertical: { position: 'absolute', left: 15 - VISUAL_RADIUS, height: VISUAL_THUMB, width: VISUAL_THUMB, borderRadius: VISUAL_RADIUS, borderWidth: 1, elevation: 1 },
  thumbVerticalLarge: {
    position: 'absolute',
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    height: LARGE_VERTICAL_THUMB_H,
    width: LARGE_VERTICAL_THUMB_W,
    borderRadius: LARGE_VERTICAL_THUMB_HALF_H,
    borderWidth: 1.5,
    elevation: 4,
  },
  thumbVerticalGrip: {
    width: 18,
    height: 2.5,
    borderRadius: 1.5,
    backgroundColor: 'rgba(20, 22, 28, 0.45)',
  },
});
