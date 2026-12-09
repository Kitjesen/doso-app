import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Linking, Pressable, StyleSheet, View } from 'react-native';

import { getProductAppearance } from '../appearance';
import { Text, TextInput } from '../components/AppText';
import { type RecentRobotsStore } from '../features/robot-lifecycle/recentRobotsStore';
import { LEGACY_ROBOT_HOTSPOT_SSID, matchRobotHotspot } from '../features/robot-lifecycle/robotHotspotRules';
import {
  parseManualRobotInput,
  useRobotDiscovery,
  type ConnectRobotMeta,
  type RobotDiscoveryCandidate,
} from '../features/robot-lifecycle/useRobotDiscovery';
import { wifiDiscoveryAdapter } from '../features/robot-lifecycle/wifiDiscoveryAdapter';
import {
  ROBOT_DISCOVERY_COPY,
  robotDiscoveryChannelLabel,
} from '../features/robot-lifecycle/wifiDiscoveryCopy';
import type { WifiDiscoveryAdapter } from '../features/robot-lifecycle/wifiDiscoverySession';
import { useAppTheme } from '../theme';
import { typography } from '../typography';

const FSD_DISCOVERY = {
  sheet: '#1C1C1C',
  card: '#222222',
  cardHover: '#282828',
  recessed: '#161616',
  activePill: '#303030',
  border: 'rgba(255, 255, 255, 0.08)',
  borderSoft: 'rgba(255, 255, 255, 0.06)',
  ink: '#F2F2F2',
  muted: '#9A9A9A',
  dim: '#666666',
  cta: '#F2F2F2',
  ctaInk: '#141414',
  ghostBg: '#2A2A2A',
  dangerBg: 'rgba(239, 68, 68, 0.14)',
  dangerInk: '#FCA5A5',
  emerald: '#34D399',
  emeraldSoft: 'rgba(52, 211, 153, 0.16)',
  amber: '#F59E0B',
  radarWell: '#222222',
  radarPulse: 'rgba(255, 255, 255, 0.36)',
} as const;

const AnimatedView = Animated?.View ?? View;
const HAS_RN_ANIMATED = typeof Animated?.Value === 'function'
  && typeof Animated?.loop === 'function'
  && typeof Animated?.timing === 'function'
  && typeof Animated?.sequence === 'function';

export type ConnectedRobotSummary = Readonly<{
  id?: string;
  name: string;
  model?: string;
  host?: string;
  port?: number;
  channel?: 'wifi' | 'hotspot';
  hotspotSsid?: string;
  firmwareVersion?: string;
}>;

export type RobotDiscoveryConnectMeta = Readonly<{
  id?: string;
  idVerified?: boolean;
  name?: string;
  model?: string;
  channel?: 'wifi' | 'hotspot';
  hotspotSsid?: string | null;
  firmwareVersion?: string | null;
}>;

export type WifiDiscoveryPanelProps = {
  testID?: string;
  variant?: 'settings' | 'compact' | 'sheet';
  embedded?: boolean;
  surfaceTone?: 'auto' | 'dark';
  disabled?: boolean;
  autoScan?: boolean;
  scanTrigger?: number;
  currentHost?: string;
  currentPort?: string;
  connectedRobot?: ConnectedRobotSummary | null;
  onApplyAddress?: (host: string, port: number) => void;
  onQuickConnect?: (
    host: string,
    port: number,
    meta?: RobotDiscoveryConnectMeta,
  ) => Promise<boolean | void> | boolean | void;
  onDisconnect?: () => Promise<void> | void;
  releaseRef?: { current: () => void };
  adapter?: WifiDiscoveryAdapter;
  recentStore?: Pick<RecentRobotsStore, 'load' | 'save' | 'remove' | 'clear'>
    & Partial<Pick<RecentRobotsStore, 'getCached' | 'subscribe'>>;
};

function isUuidLike(text: string | null | undefined): boolean {
  if (typeof text !== 'string') return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text.trim());
}

function friendlyRobotTitle(
  name: string,
  model?: string,
  hotspotSsid?: string,
): string {
  const clean = name.trim();
  if (clean && !isUuidLike(clean)) return clean;
  if (model?.trim()) return model.trim();
  if (hotspotSsid?.trim()) {
    return matchRobotHotspot(hotspotSsid)?.label ?? hotspotSsid.trim();
  }
  return clean || '机器狗';
}

function verifiedRobotId(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes(':')) return null;
  return trimmed;
}

function isSharedLegacyHotspotSsid(ssid: string | null | undefined): boolean {
  return typeof ssid === 'string' && ssid.trim().toLowerCase() === LEGACY_ROBOT_HOTSPOT_SSID.toLowerCase();
}

export function isSameConnectedCandidate(
  candidate: RobotDiscoveryCandidate,
  connectedRobot: ConnectedRobotSummary | null | undefined,
): boolean {
  if (!connectedRobot) return false;
  if (connectedRobot.channel && candidate.channel !== connectedRobot.channel) {
    return false;
  }
  const connectedId = verifiedRobotId(connectedRobot.id);
  const candidateId = verifiedRobotId(candidate.id);
  if (connectedId && candidateId) {
    return connectedId === candidateId;
  }
  if (connectedRobot.id && candidate.id === connectedRobot.id) return true;
  const connectedSsid = connectedRobot.hotspotSsid?.trim() || null;
  const candidateSsid = candidate.hotspotSsid?.trim() || null;
  if (
    connectedSsid
    && candidateSsid
    && !isSharedLegacyHotspotSsid(connectedSsid)
    && !isSharedLegacyHotspotSsid(candidateSsid)
    && candidateSsid === connectedSsid
  ) {
    return true;
  }
  if (connectedRobot.host && candidate.host.toLowerCase() === connectedRobot.host.trim().toLowerCase()) {
    if (connectedRobot.port && candidate.port !== connectedRobot.port) return false;
    if (
      candidate.channel === 'hotspot'
      && connectedRobot.channel === 'hotspot'
      && connectedSsid
      && candidateSsid
      && candidateSsid !== connectedSsid
    ) {
      return false;
    }
    return true;
  }
  return false;
}

export function RobotDiscoveryPanel({
  testID = 'connection-wifi-discovery',
  variant,
  embedded = false,
  surfaceTone = 'auto',
  disabled = false,
  autoScan = true,
  scanTrigger = 0,
  currentHost = '',
  currentPort = '13145',
  connectedRobot = null,
  onApplyAddress,
  onQuickConnect,
  onDisconnect,
  releaseRef,
  adapter = wifiDiscoveryAdapter,
  recentStore,
}: WifiDiscoveryPanelProps) {
  const { colors, isDark } = useAppTheme();
  const useDark = surfaceTone === 'dark' || isDark;
  const appearance = getProductAppearance(useDark);
  const resolvedVariant = variant ?? (embedded ? 'settings' : 'sheet');
  const isCompact = resolvedVariant === 'compact';
  const isEmbedded = embedded || resolvedVariant === 'settings' || resolvedVariant === 'compact';

  const [manualOpen, setManualOpen] = useState(false);
  const [manualDraft, setManualDraft] = useState('');
  const [hotspotPassDraft, setHotspotPassDraft] = useState('');
  const [showHotspotPass, setShowHotspotPass] = useState(false);
  const [connectFeedback, setConnectFeedback] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const mountedRef = useRef(true);
  const lastTriggerRef = useRef(scanTrigger);
  const pulseARef = useRef(HAS_RN_ANIMATED ? new Animated.Value(0) : null);
  const pulseBRef = useRef(HAS_RN_ANIMATED ? new Animated.Value(0) : null);

  const parsedPort = Number(currentPort);
  const connectedHost = connectedRobot?.host ?? null;
  const connectedPort = connectedRobot?.port ?? (Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : null);

  const recordRecentRef = useRef<(input: {
    id?: string;
    name?: string;
    model?: string;
    host: string;
    port: number;
    channel: 'wifi' | 'hotspot';
    hotspotSsid?: string;
    firmwareVersion?: string;
  }) => Promise<void>>(async () => {});

  const handleConnectHost = async (host: string, port: number, meta: ConnectRobotMeta): Promise<boolean> => {
    setConnectFeedback(null);
    onApplyAddress?.(host, port);
    if (!onQuickConnect) return true;
    try {
      const result = await Promise.resolve(onQuickConnect(host, port, meta));
      if (!mountedRef.current) return false;
      if (result === false) {
        setConnectFeedback(ROBOT_DISCOVERY_COPY.connectFailed);
        return false;
      }
      setConnectFeedback(null);
      await recordRecentRef.current({
        id: meta.id,
        name: meta.name,
        model: meta.model,
        host,
        port,
        channel: meta.channel,
        hotspotSsid: meta.hotspotSsid,
        firmwareVersion: meta.firmwareVersion,
      });
      return true;
    } catch {
      if (mountedRef.current) {
        setConnectFeedback(ROBOT_DISCOVERY_COPY.connectFailed);
      }
      return false;
    }
  };

  const discovery = useRobotDiscovery({
    adapter,
    autoScan,
    connectedHost,
    connectedPort,
    onConnectHost: handleConnectHost,
    recentStore,
    disabled: disabled || disconnecting,
  });

  recordRecentRef.current = discovery.recordRecent;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!releaseRef) return undefined;
    releaseRef.current = () => discovery.releaseHotspot();
    return () => {
      releaseRef.current = () => {};
    };
  }, [discovery.releaseHotspot, releaseRef]);

  useEffect(() => {
    setHotspotPassDraft('');
    setShowHotspotPass(false);
  }, [discovery.passwordPromptSsid]);

  useEffect(() => {
    if (scanTrigger > 0 && scanTrigger !== lastTriggerRef.current) {
      lastTriggerRef.current = scanTrigger;
      setConnectFeedback(null);
      void discovery.startScan({ requestPermission: false });
    }
  }, [discovery.startScan, scanTrigger]);

  const busyConnecting = discovery.connectingCandidateId !== null || discovery.switchingHotspot || discovery.scanningQr;
  const isActionBusy = disabled || disconnecting || busyConnecting;
  const [qrNeedsSettings, setQrNeedsSettings] = useState(false);

  useEffect(() => {
    if (!HAS_RN_ANIMATED || !pulseARef.current || !pulseBRef.current) return undefined;
    const pulseA = pulseARef.current;
    const pulseB = pulseBRef.current;
    if (!discovery.scanning) {
      pulseA.stopAnimation?.();
      pulseB.stopAnimation?.();
      pulseA.setValue(0);
      pulseB.setValue(0);
      return undefined;
    }
    const easeOut = typeof Easing?.out === 'function' && Easing.cubic ? Easing.out(Easing.cubic) : undefined;
    const makeWave = (value: Animated.Value, delayMs: number) => Animated.loop(
      Animated.sequence([
        ...(delayMs > 0 && typeof Animated.delay === 'function' ? [Animated.delay(delayMs)] : []),
        Animated.timing(value, {
          toValue: 1,
          duration: 1400,
          easing: easeOut,
          useNativeDriver: true,
        }),
        Animated.timing(value, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );
    const loopA = makeWave(pulseA, 0);
    const loopB = makeWave(pulseB, 650);
    loopA.start();
    loopB.start();
    return () => {
      loopA.stop();
      loopB.stop();
      pulseA.setValue(0);
      pulseB.setValue(0);
    };
  }, [discovery.scanning]);

  const pulseStyle = (anim: Animated.Value | null) => {
    if (!anim || !HAS_RN_ANIMATED || typeof anim.interpolate !== 'function') return null;
    return {
      opacity: anim.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.6, 0] }),
      transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.65, 2.05] }) }],
    };
  };

  const visibleCandidates = connectedRobot
    ? discovery.candidates.filter(item => !isSameConnectedCandidate(item, connectedRobot))
    : discovery.candidates;
  const hasHotspotCandidate = visibleCandidates.some(item => item.channel === 'hotspot')
    || connectedRobot?.channel === 'hotspot';

  const handleManualConnect = async () => {
    if (isActionBusy) return;
    setConnectFeedback(null);
    setQrNeedsSettings(false);
    const raw = manualDraft.trim() || currentHost.trim();
    if (!parseManualRobotInput(raw)) {
      if (mountedRef.current) setConnectFeedback(ROBOT_DISCOVERY_COPY.invalidAddress);
      return;
    }
    const ok = await discovery.connectManualAddress(raw);
    if (!ok && mountedRef.current) {
      setConnectFeedback(ROBOT_DISCOVERY_COPY.connectFailed);
    }
  };

  const handleScanQr = async () => {
    if (isActionBusy || !discovery.canScanQr) return;
    setConnectFeedback(null);
    setQrNeedsSettings(false);
    const res = await discovery.scanQrAndConnect();
    if (!mountedRef.current) return;
    if (!res.ok && res.message) {
      setConnectFeedback(res.message);
      setQrNeedsSettings(Boolean(res.openSettings));
    }
  };

  const handleDisconnectPress = async () => {
    if (!onDisconnect || disconnecting) return;
    setDisconnecting(true);
    setConnectFeedback(null);
    try {
      await Promise.resolve(onDisconnect());
    } finally {
      if (mountedRef.current) setDisconnecting(false);
    }
  };

  const panelSurface = useDark ? FSD_DISCOVERY.sheet : (appearance.surface ?? colors.surface ?? colors.background);
  const cardSurface = useDark ? FSD_DISCOVERY.card : colors.background;
  const recessedSurface = useDark ? FSD_DISCOVERY.recessed : 'rgba(0, 0, 0, 0.04)';
  const inkColor = useDark ? FSD_DISCOVERY.ink : appearance.ink;
  const mutedColor = useDark ? FSD_DISCOVERY.muted : appearance.secondary;
  const primaryBg = useDark ? FSD_DISCOVERY.cta : (appearance.action ?? '#141414');
  const primaryInk = useDark ? FSD_DISCOVERY.ctaInk : (appearance.actionInk ?? '#FFFFFF');
  const ghostBg = useDark ? FSD_DISCOVERY.ghostBg : 'rgba(0, 0, 0, 0.06)';
  const borderColor = useDark ? FSD_DISCOVERY.border : 'rgba(0, 0, 0, 0.08)';

  const headerStatusText = discovery.statusText ?? ROBOT_DISCOVERY_COPY.nearbyTitle;
  const radarDotColor = discovery.scanning
    ? FSD_DISCOVERY.emerald
    : discovery.error
      ? FSD_DISCOVERY.amber
      : connectedRobot
        ? FSD_DISCOVERY.emerald
        : inkColor;

  const renderCandidateRow = (candidate: RobotDiscoveryCandidate) => {
    const isRowConnecting = discovery.connectingCandidateId === candidate.id;
    const isOffline = candidate.online === false;
    const isChecking = candidate.online === 'checking';
    const dotColor = isChecking
      ? mutedColor
      : isOffline
        ? FSD_DISCOVERY.dim
        : candidate.channel === 'wifi' || candidate.hotspotJoined
          ? FSD_DISCOVERY.emerald
          : inkColor;

    const hostText = candidate.host?.trim() || null;
    const hotspotSsidText = candidate.channel === 'hotspot' ? candidate.hotspotSsid?.trim() || null : null;
    const metaParts = [
      hotspotSsidText && hotspotSsidText !== candidate.name ? hotspotSsidText : null,
      hostText && hostText !== candidate.name ? hostText : null,
      candidate.model && candidate.model !== candidate.name ? candidate.model : null,
      robotDiscoveryChannelLabel(candidate.channel),
      isChecking ? ROBOT_DISCOVERY_COPY.checking : isOffline ? ROBOT_DISCOVERY_COPY.offline : null,
    ].filter(Boolean);

    const actionLabel = isRowConnecting
      ? (discovery.switchingHotspot ? ROBOT_DISCOVERY_COPY.switchingHotspot : ROBOT_DISCOVERY_COPY.connecting)
      : isOffline
        ? ROBOT_DISCOVERY_COPY.reconnect
        : ROBOT_DISCOVERY_COPY.connect;

    const rowDisabled = isActionBusy && !isRowConnecting;
    const showPasswordPrompt = candidate.channel === 'hotspot'
      && Boolean(candidate.hotspotSsid)
      && discovery.passwordPromptSsid === candidate.hotspotSsid;

    return (
      <View
        key={candidate.id}
        style={[
          styles.rowCardWrap,
          { backgroundColor: cardSurface, borderColor },
          isOffline && styles.rowCardOffline,
        ]}
        testID={`wifi-discovery-item-${candidate.id}`}
      >
        <View style={[styles.rowCardInner, isCompact && styles.rowCardCompact]}>
          <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
          <View style={styles.rowCopy}>
            <Text
              numberOfLines={1}
              style={[typography.label, styles.rowTitle, { color: isOffline ? mutedColor : inkColor }]}
              testID={`wifi-discovery-title-${candidate.id}`}
            >
              {friendlyRobotTitle(candidate.name, candidate.model, candidate.hotspotSsid)}
            </Text>
            <Text
              numberOfLines={1}
              style={[typography.supporting, styles.rowSub, { color: mutedColor }]}
              testID={`wifi-discovery-meta-${candidate.id}`}
            >
              {metaParts.join(' · ')}
            </Text>
          </View>
          <View style={styles.rowActions}>
            {candidate.isRecent && isOffline && !isActionBusy ? (
              <Pressable
                accessibilityLabel="移除记录"
                accessibilityRole="button"
                onPress={() => { void discovery.removeRecent(candidate.id); }}
                style={({ pressed }) => [styles.removeBtn, pressed && styles.pressed]}
                testID={`wifi-discovery-remove-${candidate.id}`}
              >
                <Ionicons color={mutedColor} name="close" size={14} />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityLabel={`${actionLabel} ${candidate.name}`}
              accessibilityRole="button"
              accessibilityState={{ disabled: rowDisabled || isRowConnecting, busy: isRowConnecting }}
              disabled={rowDisabled || isRowConnecting}
              onPress={() => { void discovery.connectCandidate(candidate); }}
              style={({ pressed }) => [
                styles.connectBtn,
                isCompact && styles.connectBtnCompact,
                isOffline || isRowConnecting
                  ? { backgroundColor: ghostBg }
                  : { backgroundColor: primaryBg },
                rowDisabled && styles.disabled,
                pressed && !rowDisabled && styles.pressed,
              ]}
              testID={`wifi-discovery-connect-${candidate.id}`}
            >
              <Text
                numberOfLines={1}
                style={[
                  typography.label,
                  styles.connectBtnText,
                  { color: isOffline || isRowConnecting ? inkColor : primaryInk },
                ]}
              >
                {actionLabel}
              </Text>
            </Pressable>
          </View>
        </View>

        {showPasswordPrompt ? (
          <View
            style={[styles.hotspotPassWrap, { borderTopColor: borderColor }]}
            testID={`wifi-discovery-pass-prompt-${candidate.id}`}
          >
            <View style={[styles.hotspotPassInputWrap, { backgroundColor: recessedSurface, borderColor }]}>
              <TextInput
                accessibilityLabel={ROBOT_DISCOVERY_COPY.hotspotPassword}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!isActionBusy}
                onChangeText={setHotspotPassDraft}
                placeholder={ROBOT_DISCOVERY_COPY.hotspotPassword}
                placeholderTextColor={FSD_DISCOVERY.dim}
                secureTextEntry={!showHotspotPass}
                style={[styles.hotspotPassInput, { color: inkColor }]}
                testID="wifi-discovery-hotspot-pass-input"
                value={hotspotPassDraft}
              />
              <Pressable
                accessibilityLabel={showHotspotPass ? '隐藏密码' : '显示密码'}
                accessibilityRole="button"
                onPress={() => setShowHotspotPass(v => !v)}
                style={styles.passEyeBtn}
              >
                <Ionicons color={mutedColor} name={showHotspotPass ? 'eye-off-outline' : 'eye-outline'} size={15} />
              </Pressable>
            </View>
            <Pressable
              accessibilityLabel={ROBOT_DISCOVERY_COPY.connect}
              accessibilityRole="button"
              disabled={isActionBusy || hotspotPassDraft.trim().length < 8}
              onPress={() => { void discovery.connectHotspotWithPassword(candidate, hotspotPassDraft); }}
              style={({ pressed }) => [
                styles.hotspotPassSubmitBtn,
                { backgroundColor: primaryBg },
                (isActionBusy || hotspotPassDraft.trim().length < 8) && styles.disabled,
                pressed && !isActionBusy && styles.pressed,
              ]}
              testID="wifi-discovery-hotspot-pass-submit"
            >
              <Text numberOfLines={1} style={[styles.connectBtnText, { color: primaryInk }]}>
                {ROBOT_DISCOVERY_COPY.connect}
              </Text>
            </Pressable>
            {discovery.canOpenWifiSettings ? (
              <Pressable
                accessibilityLabel={ROBOT_DISCOVERY_COPY.wifiSettings}
                accessibilityRole="button"
                disabled={isActionBusy}
                onPress={() => { void discovery.openWifiSettings(); }}
                style={({ pressed }) => [styles.hotspotPassWifiBtn, { backgroundColor: ghostBg }, isActionBusy && styles.disabled, pressed && styles.pressed]}
                testID="wifi-discovery-hotspot-open-wifi"
              >
                <Text numberOfLines={1} style={[styles.headerGhostText, { color: inkColor }]}>
                  {ROBOT_DISCOVERY_COPY.wifiSettings}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <View
      accessibilityState={{ busy: discovery.scanning || busyConnecting }}
      style={[
        styles.block,
        isEmbedded
          ? [styles.blockEmbedded, isCompact && styles.blockCompact]
          : { backgroundColor: panelSurface, borderColor },
      ]}
      testID={testID}
    >
      {/* Top Status & Controls Row */}
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <View style={[styles.radarRing, { backgroundColor: useDark ? FSD_DISCOVERY.radarWell : ghostBg }]}>
            {discovery.scanning && HAS_RN_ANIMATED ? (
              <>
                <AnimatedView
                  pointerEvents="none"
                  style={[styles.radarPulseRing, { borderColor: FSD_DISCOVERY.radarPulse }, pulseStyle(pulseARef.current)]}
                />
                <AnimatedView
                  pointerEvents="none"
                  style={[styles.radarPulseRing, { borderColor: FSD_DISCOVERY.radarPulse }, pulseStyle(pulseBRef.current)]}
                />
              </>
            ) : null}
            <View style={[styles.radarCore, { backgroundColor: radarDotColor }]} />
          </View>
          <View style={styles.headerCopy}>
            <Text
              accessibilityLiveRegion="polite"
              numberOfLines={1}
              style={[typography.label, styles.panelTitle, { color: inkColor }]}
              testID="wifi-discovery-status"
            >
              {headerStatusText}
            </Text>
            {discovery.platformHint ? (
              <Text
                numberOfLines={1}
                style={[typography.supporting, styles.subText, { color: mutedColor }]}
                testID="wifi-discovery-hint"
              >
                {discovery.platformHint}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={styles.headerActions}>
          {discovery.holdingHotspot ? (
            <Pressable
              accessibilityLabel={ROBOT_DISCOVERY_COPY.restoreNetwork}
              accessibilityRole="button"
              disabled={isActionBusy}
              onPress={() => { void discovery.releaseHotspot(); }}
              style={({ pressed }) => [styles.headerGhostBtn, { backgroundColor: ghostBg }, isActionBusy && styles.disabled, pressed && styles.pressed]}
              testID="wifi-discovery-release"
            >
              <Text numberOfLines={1} style={[styles.headerGhostText, { color: inkColor }]}>
                {ROBOT_DISCOVERY_COPY.restoreNetwork}
              </Text>
            </Pressable>
          ) : null}

          {discovery.canOpenWifiSettings && (discovery.error === 'wifi_off' || discovery.error === 'join_failed') ? (
            <Pressable
              accessibilityLabel={ROBOT_DISCOVERY_COPY.wifiSettings}
              accessibilityRole="button"
              onPress={() => { void discovery.openWifiSettings(); }}
              style={({ pressed }) => [styles.headerGhostBtn, { backgroundColor: ghostBg }, pressed && styles.pressed]}
              testID="wifi-discovery-wifi-settings"
            >
              <Text numberOfLines={1} style={[styles.headerGhostText, { color: inkColor }]}>
                {ROBOT_DISCOVERY_COPY.wifiSettings}
              </Text>
            </Pressable>
          ) : null}

          {discovery.canOpenSettings || qrNeedsSettings ? (
            <Pressable
              accessibilityLabel={ROBOT_DISCOVERY_COPY.openSettings}
              accessibilityRole="button"
              onPress={() => {
                if (discovery.error === 'location_off' && typeof Linking?.sendIntent === 'function') {
                  void Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS').catch(() => Linking.openSettings());
                  return;
                }
                void Linking.openSettings();
              }}
              style={({ pressed }) => [styles.headerGhostBtn, { backgroundColor: ghostBg }, pressed && styles.pressed]}
              testID="wifi-discovery-settings"
            >
              <Text numberOfLines={1} style={[styles.headerGhostText, { color: inkColor }]}>
                {ROBOT_DISCOVERY_COPY.openSettings}
              </Text>
            </Pressable>
          ) : null}

          {discovery.canScanQr ? (
            <Pressable
              accessibilityLabel={ROBOT_DISCOVERY_COPY.scanQr}
              accessibilityRole="button"
              accessibilityState={{ disabled: isActionBusy, busy: discovery.scanningQr }}
              disabled={isActionBusy}
              onPress={() => { void handleScanQr(); }}
              style={({ pressed }) => [
                styles.headerActionBtn,
                { backgroundColor: ghostBg },
                isActionBusy && styles.disabled,
                pressed && !isActionBusy && styles.pressed,
              ]}
              testID="wifi-discovery-scan-qr"
            >
              <Ionicons color={inkColor} name="qr-code-outline" size={14} />
              <Text numberOfLines={1} style={[styles.headerActionText, { color: inkColor }]}>
                {ROBOT_DISCOVERY_COPY.scanQr}
              </Text>
            </Pressable>
          ) : null}

          {discovery.platform !== 'unsupported' ? (
            <Pressable
              accessibilityLabel={discovery.scanning ? ROBOT_DISCOVERY_COPY.stop : ROBOT_DISCOVERY_COPY.refresh}
              accessibilityRole="button"
              accessibilityState={{ disabled: isActionBusy, busy: discovery.scanning }}
              disabled={isActionBusy}
              onPress={() => {
                if (discovery.scanning) {
                  discovery.stopScan();
                } else {
                  setConnectFeedback(null);
                  void discovery.startScan({ requestPermission: discovery.needsLocationPermission });
                }
              }}
              style={({ pressed }) => [
                styles.headerActionBtn,
                { backgroundColor: discovery.scanning ? FSD_DISCOVERY.activePill : ghostBg },
                isActionBusy && styles.disabled,
                pressed && !isActionBusy && styles.pressed,
              ]}
              testID="wifi-discovery-search"
            >
              <Ionicons
                color={inkColor}
                name={discovery.scanning ? 'stop-outline' : 'refresh-outline'}
                size={14}
              />
              <Text numberOfLines={1} style={[styles.headerActionText, { color: inkColor }]}>
                {discovery.scanning ? ROBOT_DISCOVERY_COPY.stop : ROBOT_DISCOVERY_COPY.refresh}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Pinned Connected Robot Banner */}
      {connectedRobot ? (
        <View
          style={[styles.connectedBanner, { backgroundColor: cardSurface, borderColor: FSD_DISCOVERY.emeraldSoft }]}
          testID="wifi-discovery-connected-banner"
        >
          <View style={[styles.statusDot, { backgroundColor: FSD_DISCOVERY.emerald }]} />
          <View style={styles.rowCopy}>
            <Text numberOfLines={1} style={[typography.label, styles.rowTitle, { color: inkColor }]}>
              {friendlyRobotTitle(connectedRobot.name, connectedRobot.model, connectedRobot.hotspotSsid)}
            </Text>
            <Text numberOfLines={1} style={[typography.supporting, styles.rowSub, { color: FSD_DISCOVERY.emerald }]}>
              {[
                ROBOT_DISCOVERY_COPY.connected,
                connectedRobot.host && connectedRobot.host.trim() !== connectedRobot.name ? connectedRobot.host.trim() : null,
                connectedRobot.channel ? robotDiscoveryChannelLabel(connectedRobot.channel) : null,
              ].filter(Boolean).join(' · ')}
            </Text>
          </View>
          {onDisconnect ? (
            <Pressable
              accessibilityLabel={ROBOT_DISCOVERY_COPY.disconnect}
              accessibilityRole="button"
              disabled={disconnecting || disabled}
              onPress={() => { void handleDisconnectPress(); }}
              style={({ pressed }) => [styles.disconnectBtn, (disconnecting || disabled) && styles.disabled, pressed && styles.pressed]}
              testID="wifi-discovery-disconnect"
            >
              <Text numberOfLines={1} style={styles.disconnectBtnText}>
                {disconnecting ? '处理中…' : ROBOT_DISCOVERY_COPY.disconnect}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Concise Error / Connect Feedback */}
      {connectFeedback ? (
        <View style={[styles.feedbackStrip, { backgroundColor: recessedSurface }]} testID="wifi-discovery-error">
          <View style={[styles.smallDot, { backgroundColor: FSD_DISCOVERY.amber }]} />
          <Text accessibilityLiveRegion="polite" numberOfLines={1} style={[typography.supporting, styles.feedbackText, { color: mutedColor }]}>
            {connectFeedback}
          </Text>
        </View>
      ) : null}

      {/* Unified Streaming Candidate List */}
      {visibleCandidates.length > 0 ? (
        <View style={styles.listStack} testID="wifi-discovery-list">
          {visibleCandidates.map(renderCandidateRow)}
        </View>
      ) : !discovery.scanning && !connectedRobot && discovery.platform !== 'unsupported' ? (
        <View style={[styles.emptyCard, { backgroundColor: recessedSurface, borderColor }]} testID="wifi-discovery-empty">
          <View style={styles.rowCopy}>
            <Text numberOfLines={1} style={[typography.label, styles.emptyTitle, { color: inkColor }]}>
              {ROBOT_DISCOVERY_COPY.empty}
            </Text>
            <Text numberOfLines={1} style={[typography.supporting, styles.rowSub, { color: mutedColor }]}>
              {ROBOT_DISCOVERY_COPY.emptyHint}
            </Text>
          </View>
          <View style={styles.rowActions}>
            {discovery.canOpenWifiSettings ? (
              <Pressable
                accessibilityLabel={ROBOT_DISCOVERY_COPY.wifiSettings}
                accessibilityRole="button"
                disabled={isActionBusy}
                onPress={() => { void discovery.openWifiSettings(); }}
                style={({ pressed }) => [styles.headerGhostBtn, { backgroundColor: ghostBg }, isActionBusy && styles.disabled, pressed && styles.pressed]}
                testID="wifi-discovery-empty-wifi-settings"
              >
                <Text numberOfLines={1} style={[styles.headerGhostText, { color: inkColor }]}>
                  {ROBOT_DISCOVERY_COPY.wifiSettings}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityLabel={ROBOT_DISCOVERY_COPY.refresh}
              accessibilityRole="button"
              disabled={isActionBusy}
              onPress={() => {
                setConnectFeedback(null);
                void discovery.startScan({ requestPermission: discovery.needsLocationPermission });
              }}
              style={({ pressed }) => [styles.connectBtn, { backgroundColor: ghostBg }, isActionBusy && styles.disabled, pressed && styles.pressed]}
              testID="wifi-discovery-empty-refresh"
            >
              <Text numberOfLines={1} style={[styles.connectBtnText, { color: inkColor }]}>
                {ROBOT_DISCOVERY_COPY.refresh}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Optional Android Hotspot Scan Permission CTA (non-blocking for same-Wi-Fi discovery) */}
      {discovery.needsLocationPermission && !discovery.scanning ? (
        <View style={[styles.helperRow, { backgroundColor: recessedSurface, borderColor }]} testID="wifi-discovery-hotspot-permission">
          <Text numberOfLines={1} style={[typography.supporting, styles.helperText, { color: mutedColor }]}>
            未搜索热点
          </Text>
          <Pressable
            accessibilityLabel={ROBOT_DISCOVERY_COPY.allowHotspotScan}
            accessibilityRole="button"
            disabled={isActionBusy}
            onPress={() => {
              setConnectFeedback(null);
              void discovery.requestHotspotScan();
            }}
            style={({ pressed }) => [styles.headerGhostBtn, { backgroundColor: ghostBg }, isActionBusy && styles.disabled, pressed && styles.pressed]}
            testID="wifi-discovery-allow-hotspot"
          >
            <Text numberOfLines={1} style={[styles.headerGhostText, { color: inkColor }]}>
              {ROBOT_DISCOVERY_COPY.allowHotspotScan}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Optional iOS Direct Hotspot Join Action (honest action without fake scan cards) */}
      {discovery.platform === 'ios-current' && !discovery.scanning && !hasHotspotCandidate && discovery.canJoinKnownHotspot ? (
        <View style={[styles.helperRow, { backgroundColor: recessedSurface, borderColor }]} testID="wifi-discovery-ios-hotspot">
          <Text numberOfLines={1} style={[typography.label, styles.helperText, { color: inkColor }]}>
            {ROBOT_DISCOVERY_COPY.hotspot}
          </Text>
          <Pressable
            accessibilityLabel={`连接 ${ROBOT_DISCOVERY_COPY.hotspot}`}
            accessibilityRole="button"
            disabled={isActionBusy}
            onPress={() => {
              setConnectFeedback(null);
              void discovery.connectDefaultHotspot();
            }}
            style={({ pressed }) => [styles.connectBtn, isCompact && styles.connectBtnCompact, { backgroundColor: primaryBg }, isActionBusy && styles.disabled, pressed && styles.pressed]}
            testID="wifi-discovery-ios-hotspot-connect"
          >
            <Text numberOfLines={1} style={[styles.connectBtnText, { color: primaryInk }]}>
              {ROBOT_DISCOVERY_COPY.connect}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Folded Manual Address Fallback (Collapsed by Default, No Port Field, Zero Hardcoded Presets) */}
      <View style={[styles.manualSection, { borderTopColor: FSD_DISCOVERY.borderSoft }]}>
        <Pressable
          accessibilityLabel={ROBOT_DISCOVERY_COPY.manualEntry}
          accessibilityRole="button"
          accessibilityState={{ expanded: manualOpen }}
          onPress={() => {
            setManualOpen(prev => {
              const next = !prev;
              if (next && !manualDraft && currentHost.trim()) {
                setManualDraft(currentHost.trim());
              }
              return next;
            });
          }}
          style={({ pressed }) => [styles.manualToggle, pressed && styles.pressed]}
          testID="wifi-discovery-manual-toggle"
        >
          <Text numberOfLines={1} style={[typography.supporting, styles.manualToggleText, { color: mutedColor }]}>
            {ROBOT_DISCOVERY_COPY.manualEntry}
          </Text>
          <Ionicons color={mutedColor} name={manualOpen ? 'chevron-up' : 'chevron-down'} size={15} />
        </Pressable>

        {manualOpen ? (
          <View style={styles.manualRow} testID="wifi-discovery-manual-panel">
            <TextInput
              accessibilityLabel="机器狗地址"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!isActionBusy}
              keyboardType="url"
              onChangeText={value => {
                setConnectFeedback(null);
                setManualDraft(value);
              }}
              placeholder="输入 IP 地址"
              placeholderTextColor={FSD_DISCOVERY.dim}
              style={[styles.manualInput, { backgroundColor: recessedSurface, borderColor, color: inkColor }]}
              testID="wifi-discovery-manual-input"
              value={manualDraft}
            />
            <Pressable
              accessibilityLabel={ROBOT_DISCOVERY_COPY.connect}
              accessibilityRole="button"
              accessibilityState={{ disabled: isActionBusy || !manualDraft.trim() }}
              disabled={isActionBusy || !manualDraft.trim()}
              onPress={() => { void handleManualConnect(); }}
              style={({ pressed }) => [
                styles.manualConnectBtn,
                { backgroundColor: primaryBg },
                (isActionBusy || !manualDraft.trim()) && styles.disabled,
                pressed && !isActionBusy && styles.pressed,
              ]}
              testID="wifi-discovery-manual-connect"
            >
              <Text numberOfLines={1} style={[styles.connectBtnText, { color: primaryInk }]}>
                {busyConnecting ? ROBOT_DISCOVERY_COPY.connecting : ROBOT_DISCOVERY_COPY.connect}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

export const WifiDiscoveryPanel = RobotDiscoveryPanel;

const styles = StyleSheet.create({
  block: { borderRadius: 20, borderWidth: 1, gap: 10, padding: 14 },
  blockEmbedded: { backgroundColor: 'transparent', borderRadius: 0, borderWidth: 0, gap: 9, paddingHorizontal: 0, paddingVertical: 4 },
  blockCompact: { gap: 8, paddingVertical: 2 },
  headerRow: { alignItems: 'center', flexDirection: 'row', gap: 10, justifyContent: 'space-between', minHeight: 36 },
  headerLeft: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 9, minWidth: 0 },
  headerCopy: { flex: 1, gap: 1, minWidth: 0 },
  headerActions: { alignItems: 'center', flexDirection: 'row', flexShrink: 0, gap: 6 },
  radarRing: { alignItems: 'center', borderRadius: 15, height: 30, justifyContent: 'center', overflow: 'visible', width: 30 },
  radarPulseRing: { borderRadius: 15, borderWidth: 1.5, height: 22, position: 'absolute', width: 22 },
  radarCore: { borderRadius: 4, height: 8, width: 8 },
  panelTitle: { fontSize: 14.5, fontWeight: '600', lineHeight: 19 },
  subText: { fontSize: 11.5, lineHeight: 15 },
  headerActionBtn: {
    alignItems: 'center',
    borderRadius: 9,
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  headerActionText: { fontSize: 12.5, fontWeight: '600', lineHeight: 16 },
  headerGhostBtn: {
    alignItems: 'center',
    borderRadius: 8,
    justifyContent: 'center',
    minHeight: 30,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  headerGhostText: { fontSize: 12, fontWeight: '600', lineHeight: 16 },
  connectedBanner: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    minHeight: 52,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  disconnectBtn: {
    alignItems: 'center',
    backgroundColor: FSD_DISCOVERY.dangerBg,
    borderRadius: 8,
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  disconnectBtnText: { color: FSD_DISCOVERY.dangerInk, fontSize: 12.5, fontWeight: '600', lineHeight: 16 },
  feedbackStrip: {
    alignItems: 'center',
    borderRadius: 9,
    flexDirection: 'row',
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  smallDot: { borderRadius: 3, height: 6, width: 6 },
  feedbackText: { flex: 1, fontSize: 12, lineHeight: 16 },
  listStack: { gap: 7 },
  rowCardWrap: {
    borderRadius: 11,
    borderWidth: 1,
    overflow: 'hidden',
  },
  rowCardInner: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    minHeight: 52,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  rowCardCompact: { minHeight: 46, paddingHorizontal: 10, paddingVertical: 7 },
  rowCardOffline: { opacity: 0.78 },
  hotspotPassWrap: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  hotspotPassInputWrap: {
    alignItems: 'center',
    borderRadius: 9,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    height: 38,
    paddingLeft: 10,
    paddingRight: 4,
  },
  hotspotPassInput: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
    height: 38,
    includeFontPadding: false,
    paddingVertical: 0,
    textAlignVertical: 'center',
  },
  passEyeBtn: {
    alignItems: 'center',
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  hotspotPassSubmitBtn: {
    alignItems: 'center',
    borderRadius: 9,
    height: 38,
    justifyContent: 'center',
    minWidth: 54,
    paddingHorizontal: 11,
  },
  hotspotPassWifiBtn: {
    alignItems: 'center',
    borderRadius: 9,
    height: 38,
    justifyContent: 'center',
    paddingHorizontal: 9,
  },
  statusDot: { borderRadius: 4, height: 8, width: 8 },
  rowCopy: { flex: 1, gap: 2, minWidth: 0 },
  rowTitle: { fontSize: 13.5, fontWeight: '600', lineHeight: 18 },
  rowSub: { fontSize: 11.5, fontVariant: ['tabular-nums'], lineHeight: 15 },
  rowActions: { alignItems: 'center', flexDirection: 'row', flexShrink: 0, gap: 6 },
  removeBtn: {
    alignItems: 'center',
    borderRadius: 13,
    height: 26,
    justifyContent: 'center',
    width: 26,
  },
  connectBtn: {
    alignItems: 'center',
    borderRadius: 9,
    justifyContent: 'center',
    minHeight: 34,
    minWidth: 56,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  connectBtnCompact: { minHeight: 30, minWidth: 50, paddingHorizontal: 10, paddingVertical: 5 },
  connectBtnText: { fontSize: 12.5, fontWeight: '600', lineHeight: 16 },
  emptyCard: {
    alignItems: 'center',
    borderRadius: 11,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  emptyTitle: { fontSize: 13.5, fontWeight: '600', lineHeight: 18 },
  helperRow: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  helperText: { flex: 1, fontSize: 12.5, lineHeight: 17 },
  manualSection: { borderTopWidth: StyleSheet.hairlineWidth, gap: 8, paddingTop: 6 },
  manualToggle: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 34,
    paddingVertical: 4,
  },
  manualToggleText: { fontSize: 12.5, fontWeight: '500', lineHeight: 17 },
  manualRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  manualInput: {
    borderRadius: 9,
    borderWidth: 1,
    flex: 1,
    fontSize: 13.5,
    fontVariant: ['tabular-nums'],
    fontWeight: '500',
    height: 38,
    includeFontPadding: false,
    paddingHorizontal: 11,
    paddingVertical: 0,
    textAlignVertical: 'center',
  },
  manualConnectBtn: {
    alignItems: 'center',
    borderRadius: 9,
    height: 38,
    justifyContent: 'center',
    minWidth: 64,
    paddingHorizontal: 14,
  },
  pressed: { opacity: 0.68 },
  disabled: { opacity: 0.44 },
});
