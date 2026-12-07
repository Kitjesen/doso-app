import { useEffect, useRef, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '../components/AppText';
import { type ControlSetupMedia } from '../components/ControlSetupSurface';
import { OfficialSheet } from '../components/OfficialSheet';
import { RobotWifiProvisionCard } from '../components/RobotWifiProvisionCard';
import type { RecentRobotsStore } from '../features/robot-lifecycle/recentRobotsStore';
import type { WifiDiscoveryAdapter } from '../features/robot-lifecycle/wifiDiscoverySession';
import { isBrainstemControlAvailable } from '../services/brainstemControl';
import {
  getBrainstemLocalClientIdentity,
  isBrainstemGrpcAvailable,
  isBrainstemLanAvailable,
  isBrainstemLocalIdentityAvailable,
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
  initialPrincipal?: string | null;
  connectedRobot?: ConnectedRobotSummary | null;
  onDisconnect?: () => Promise<void> | void;
  onPrepareTargetSwitch?: () => Promise<void> | void;
  onHotspotSsidRenamed?: (nextSsid: string, host?: string | null) => void;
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
  initialPrincipal = null,
  connectedRobot = null,
  onDisconnect,
  onPrepareTargetSwitch,
  onHotspotSsidRenamed,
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
  const hotspotRescanTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      if (hotspotRescanTimerRef.current) {
        clearTimeout(hotspotRescanTimerRef.current);
        hotspotRescanTimerRef.current = null;
      }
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
      let endpoint: BrainstemGrpcEndpoint;
      let principal = '';
      if (wireTransport === 'lan-dev') {
        try {
          const validated = validateBrainstemEndpoint(nextHost, String(nextPort), 'lan-dev');
          endpoint = { ...validated, transport: 'lan-dev' };
        } catch {
          if (isCurrent(id)) setFeedback('地址无效');
          return false;
        }
      } else {
        // Production TLS requires a verified local pairing certificate & principal; never pass empty principal.
        // Local keystore aliases (`local:...`) must also be re-loaded via getBrainstemLocalClientIdentity on cold start
        // or endpoint change so native `approvedIdentities[host:port]` is populated before open().
        let alias = initialEndpoint?.transport !== 'lan-dev' && initialEndpoint?.host === nextHost && initialEndpoint?.port === nextPort
          ? initialEndpoint.clientIdentityAlias
          : undefined;
        principal = alias && initialPrincipal ? initialPrincipal.trim() : '';
        const rawCandidateId = meta?.id?.trim() ?? '';
        const candidateRobotId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(rawCandidateId) ? rawCandidateId : '';
        const needsLocalApproval = !alias || !principal || alias.startsWith('local:');
        if (needsLocalApproval && candidateRobotId && isBrainstemLocalIdentityAvailable()) {
          // Native BrainstemGrpcModule.runIdentity() rejects as `busy` while a live control
          // session is open. Keep the old session while browsing, but release it before
          // resolving local TLS identity for an explicit target switch.
          if (onPrepareTargetSwitch) {
            await Promise.resolve(onPrepareTargetSwitch());
            if (!isCurrent(id)) return false;
          }
          const localId = await getBrainstemLocalClientIdentity({
            host: nextHost,
            port: nextPort,
            robotId: candidateRobotId,
            signal: controller.signal,
          }).catch(() => null);
          if (localId?.status === 'ready') {
            alias = localId.identityAlias;
            principal = localId.principal;
          } else if (alias?.startsWith('local:')) {
            alias = undefined;
            principal = '';
          }
        } else if (alias?.startsWith('local:') && !candidateRobotId) {
          alias = undefined;
          principal = '';
        }
        if (!alias || !principal) {
          if (isCurrent(id)) setFeedback('请先完成设备认证');
          return false;
        }
        try {
          endpoint = { ...validateBrainstemEndpoint(nextHost, String(nextPort), 'tls', alias), transport: 'tls', clientIdentityAlias: alias };
        } catch {
          if (isCurrent(id)) setFeedback('地址无效');
          return false;
        }
      }

      const opened = await onOpenControl(endpoint, principal, controller.signal, meta);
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
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.scroll}
        >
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
                onHotspotPasswordChanged={(info) => {
                  setFeedback(info.usingDefaultPassword ? '已恢复默认密码' : '热点密码已更新');
                  if (connectedRobot.host === '192.168.50.1' && info.reloadScheduled) {
                    if (hotspotRescanTimerRef.current) clearTimeout(hotspotRescanTimerRef.current);
                    hotspotRescanTimerRef.current = setTimeout(() => {
                      hotspotRescanTimerRef.current = null;
                      if (!mountedRef.current) return;
                      releaseHotspotRef.current();
                      setScanPulse(n => n + 1);
                    }, 1200);
                  }
                }}
                onHotspotRenamed={(info) => {
                  setFeedback(`热点已改为 ${info.ssid}`);
                  onHotspotSsidRenamed?.(info.ssid, connectedRobot.host);
                  if (connectedRobot.host === '192.168.50.1' && info.reloadScheduled) {
                    if (hotspotRescanTimerRef.current) clearTimeout(hotspotRescanTimerRef.current);
                    hotspotRescanTimerRef.current = setTimeout(() => {
                      hotspotRescanTimerRef.current = null;
                      if (!mountedRef.current) return;
                      releaseHotspotRef.current();
                      setScanPulse(n => n + 1);
                    }, 1200);
                  }
                }}
                onRobotNetworkSwitched={(info) => {
                  if (info.ipAddress) {
                    setFeedback(`已连 ${info.ssid} · ${info.ipAddress}`);
                  }
                  if (info.mode === 'single') {
                    releaseHotspotRef.current();
                    setScanPulse(n => n + 1);
                  }
                }}
                onSwitchToRobotIp={async (nextIp) => {
                  const cleanIp = nextIp.trim();
                  if (!cleanIp || busyRef.current || !mountedRef.current || !activeRef.current) return;
                  const handoverOp = ++operationRef.current;
                  const capturedRobot = connectedRobot;
                  busyRef.current = true;
                  setConnecting(true);
                  let handedOffToQuickConnect = false;
                  try {
                    await Promise.resolve(releaseHotspotRef.current());
                    await new Promise(resolve => setTimeout(resolve, 600));
                    if (!mountedRef.current || !activeRef.current || operationRef.current !== handoverOp) return;
                    // Hand off busy ownership cleanly to handleQuickConnect without stranding busyRef.
                    busyRef.current = false;
                    handedOffToQuickConnect = true;
                    const ok = await handleQuickConnect(cleanIp, 13145, {
                      id: capturedRobot.id,
                      name: capturedRobot.name,
                      model: capturedRobot.model,
                      channel: 'wifi',
                      ...(capturedRobot.hotspotSsid ? { hotspotSsid: capturedRobot.hotspotSsid } : {}),
                      ...(capturedRobot.firmwareVersion ? { firmwareVersion: capturedRobot.firmwareVersion } : {}),
                    });
                    if (!ok && mountedRef.current && activeRef.current) {
                      setFeedback('切网连接失败，请确认手机与机器狗在同一 Wi-Fi');
                    }
                  } finally {
                    if (!handedOffToQuickConnect && mountedRef.current && operationRef.current === handoverOp) {
                      busyRef.current = false;
                      setConnecting(false);
                    }
                  }
                }}
                surfaceTone="dark"
                testID="connection-robot-wifi-provision"
              />
            ) : null}
          </View>
        </ScrollView>
        </KeyboardAvoidingView>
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
