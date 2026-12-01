import { useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '../components/AppText';
import { type ControlSetupMedia } from '../components/ControlSetupSurface';
import { OfficialSheet } from '../components/OfficialSheet';
import { RobotWifiProvisionCard } from '../components/RobotWifiProvisionCard';
import type { RecentRobotsStore } from '../features/robot-lifecycle/recentRobotsStore';
import type { WifiDiscoveryAdapter } from '../features/robot-lifecycle/wifiDiscoverySession';
import { isBrainstemControlAvailable } from '../services/brainstemControl';
import {
  isBrainstemGrpcAvailable,
  isBrainstemLanAvailable,
  validateBrainstemEndpoint,
  type BrainstemGrpcEndpoint,
} from '../services/brainstemGrpc';
import type { DirectRobotConnectionSnapshot } from '../services/directRobotConnection';
import {
  RobotDiscoveryPanel,
  type ConnectedRobotSummary,
  type RobotDiscoveryConnectMeta,
} from './WifiDiscoveryPanel';

const FSD_MATTE = {
  canvas: '#141414',
  sheet: '#1C1C1C',
  divider: 'rgba(255, 255, 255, 0.08)',
  ink: '#F2F2F2',
  muted: '#9A9A9A',
  amberBg: 'rgba(245, 158, 11, 0.14)',
  amberInk: '#FCD34D',
} as const;

type Props = {
  readOnlyPreview?: boolean;
  media?: ControlSetupMedia;
  onBack: () => void;
  initialEndpoint?: Readonly<BrainstemGrpcEndpoint>;
  connectedRobot?: ConnectedRobotSummary | null;
  onDisconnect?: () => Promise<void> | void;
  onOpenControl?: (
    endpoint: BrainstemGrpcEndpoint,
    principal: string,
    signal: AbortSignal,
    meta?: RobotDiscoveryConnectMeta,
  ) => Promise<boolean>;
  adapter?: WifiDiscoveryAdapter;
  recentStore?: Pick<RecentRobotsStore, 'load' | 'save' | 'remove' | 'clear'>
    & Partial<Pick<RecentRobotsStore, 'getCached' | 'subscribe'>>;
  // Retained as optional no-op props for caller compatibility.
  onOpenBleDiscovery?: () => void;
  onUseConnection?: (snapshot: DirectRobotConnectionSnapshot) => boolean;
  onUseNavigation?: (endpoint: string, viewerToken?: string) => boolean;
  onViewVideo?: (endpoint: string, viewerToken?: string, directEndpoint?: BrainstemGrpcEndpoint) => boolean;
  navigationUseLabel?: string;
  allowViewerToken?: boolean;
};

export function RobotConnectionScreen({
  readOnlyPreview = false,
  media: _media,
  onBack,
  initialEndpoint,
  connectedRobot = null,
  onDisconnect,
  onOpenControl,
  adapter,
  recentStore,
}: Props) {
  void _media;

  const [connecting, setConnecting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [scanPulse, setScanPulse] = useState(0);

  const mountedRef = useRef(true);
  const activeRef = useRef(AppState.currentState !== 'background');
  const busyRef = useRef(false);
  const operationRef = useRef(0);
  const requestRef = useRef<AbortController | null>(null);
  const releaseHotspotRef = useRef<() => void>(() => {});

  const interrupt = () => {
    operationRef.current += 1;
    requestRef.current?.abort();
    requestRef.current = null;
    busyRef.current = false;
  };

  useEffect(() => {
    mountedRef.current = true;
    const sub = AppState.addEventListener('change', state => {
      activeRef.current = state !== 'background';
      if (state !== 'background') return;
      interrupt();
      setConnecting(false);
    });
    return () => {
      mountedRef.current = false;
      interrupt();
      sub.remove();
    };
  }, []);

  const isCurrent = (id: number) => mountedRef.current && activeRef.current && operationRef.current === id;

  const handleBack = () => {
    interrupt();
    onBack();
  };

  const handleQuickConnect = async (
    nextHost: string,
    nextPort: number,
    meta?: RobotDiscoveryConnectMeta,
  ): Promise<boolean> => {
    if (readOnlyPreview || busyRef.current || !activeRef.current || !mountedRef.current) {
      return false;
    }
    const available = isBrainstemGrpcAvailable();
    const controlAvailable = isBrainstemControlAvailable();
    if (!available || (onOpenControl && !controlAvailable)) {
      setFeedback('请更新应用');
      return false;
    }

    const wireTransport: 'lan-dev' | 'tls' = isBrainstemLanAvailable() ? 'lan-dev' : 'tls';
    let endpoint: BrainstemGrpcEndpoint;
    try {
      const validated = validateBrainstemEndpoint(nextHost, String(nextPort), wireTransport);
      endpoint = wireTransport === 'lan-dev' ? { ...validated, transport: 'lan-dev' } : validated;
    } catch {
      if (mountedRef.current) setFeedback('地址无效');
      return false;
    }

    if (!onOpenControl) {
      return false;
    }

    const id = ++operationRef.current;
    const controller = new AbortController();
    requestRef.current = controller;
    busyRef.current = true;
    setConnecting(true);
    setFeedback(null);

    try {
      const opened = await onOpenControl(endpoint, '', controller.signal, meta);
      if (opened) {
        // Live session now belongs to App; do not abort it on unmount.
        requestRef.current = null;
      }
      if (isCurrent(id)) {
        if (!opened) setFeedback('连接失败');
        return Boolean(opened);
      }
      return false;
    } catch {
      if (isCurrent(id)) setFeedback('连接失败');
      return false;
    } finally {
      if (mountedRef.current && operationRef.current === id) {
        requestRef.current = null;
        busyRef.current = false;
        setConnecting(false);
      }
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <OfficialSheet title="连接机器狗" onBack={handleBack} backTestID="robot-connection-back">
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          style={styles.scroll}
          contentContainerStyle={styles.pageContent}
          testID="robot-connection-scroll"
        >
          <View style={styles.container} testID="connection-primary-panel">
            {readOnlyPreview ? (
              <View style={styles.banner} testID="robot-connection-preview">
                <Text style={styles.bannerMuted}>预览模式</Text>
              </View>
            ) : null}

            {feedback ? (
              <View style={styles.feedbackBanner} testID="robot-connection-feedback">
                <Text accessibilityLiveRegion="polite" style={styles.feedbackText}>
                  {feedback}
                </Text>
              </View>
            ) : null}

            <RobotDiscoveryPanel
              adapter={adapter}
              autoScan={!readOnlyPreview}
              connectedRobot={connectedRobot}
              currentHost={initialEndpoint?.host ?? ''}
              currentPort={String(initialEndpoint?.port ?? 13145)}
              disabled={readOnlyPreview || connecting}
              onDisconnect={onDisconnect}
              onQuickConnect={handleQuickConnect}
              recentStore={recentStore}
              releaseRef={releaseHotspotRef}
              scanTrigger={scanPulse}
              surfaceTone="dark"
              testID="connection-wifi-discovery"
              variant="sheet"
            />

            {!readOnlyPreview && connectedRobot?.host ? (
              <RobotWifiProvisionCard
                connected
                host={connectedRobot.host}
                onRobotNetworkSwitched={(info) => {
                  if (info.mode === 'single') {
                    releaseHotspotRef.current();
                    setScanPulse(n => n + 1);
                  }
                }}
                onSwitchToRobotIp={(nextIp) => {
                  releaseHotspotRef.current();
                  void handleQuickConnect(nextIp, 13145, {
                    id: connectedRobot.id,
                    name: connectedRobot.name,
                    model: connectedRobot.model,
                    channel: 'wifi',
                  });
                }}
                surfaceTone="dark"
                testID="connection-robot-wifi-provision"
              />
            ) : null}
          </View>
        </ScrollView>
      </OfficialSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: FSD_MATTE.canvas },
  scroll: { flex: 1 },
  pageContent: {
    alignItems: 'center',
    paddingBottom: 24,
    paddingTop: 4,
  },
  container: {
    gap: 10,
    maxWidth: 640,
    width: '100%',
  },
  banner: {
    backgroundColor: FSD_MATTE.sheet,
    borderColor: FSD_MATTE.divider,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  bannerMuted: {
    color: FSD_MATTE.muted,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  feedbackBanner: {
    backgroundColor: FSD_MATTE.amberBg,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  feedbackText: {
    color: FSD_MATTE.amberInk,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
});
