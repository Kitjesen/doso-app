import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { Text, TextInput } from './AppText';
import { isPrivateLanOrLoopbackHost } from '../services/directFirmwareOtaCore';
import {
  connectRobotToWifi,
  fetchRobotWifiStatus,
  forgetRobotWifiNetwork,
  scanRobotWifi,
} from '../services/robotWifiProvision';
import {
  mapRobotWifiErrorMessage,
  type RobotWifiMode,
  type RobotWifiNetwork,
  type RobotWifiStatus,
} from '../services/robotWifiProvisionCore';

export type RobotWifiProvisionCardProps = Readonly<{
  host: string | null | undefined;
  connected?: boolean;
  surfaceTone?: 'dark' | 'light';
  onNotice?: (message: string) => void;
  onRobotNetworkSwitched?: (info: { ssid: string; ipAddress: string | null; mode: RobotWifiMode }) => void;
  onSwitchToRobotIp?: (ip: string) => void;
  testID?: string;
}>;

const PALETTE = {
  dark: {
    cardBg: '#191919',
    rowBg: '#222222',
    rowActive: '#2A2A2A',
    inputBg: '#141414',
    border: 'rgba(255, 255, 255, 0.08)',
    borderActive: 'rgba(255, 255, 255, 0.24)',
    ink: '#F2F2F2',
    muted: '#9A9A9A',
    subtle: '#6A6A6A',
    btnBg: '#2C2C2C',
    ctaBg: '#F2F2F2',
    ctaInk: '#141414',
    emerald: '#34D399',
    emeraldSoft: 'rgba(52, 211, 153, 0.14)',
    amber: '#F59E0B',
    red: '#F87171',
  },
  light: {
    cardBg: '#F4F6F9',
    rowBg: '#FFFFFF',
    rowActive: '#EEF3F9',
    inputBg: '#FFFFFF',
    border: 'rgba(17, 24, 39, 0.10)',
    borderActive: 'rgba(0, 102, 255, 0.42)',
    ink: '#111827',
    muted: '#667085',
    subtle: '#98A2B3',
    btnBg: '#E6ECF4',
    ctaBg: '#111827',
    ctaInk: '#FFFFFF',
    emerald: '#059669',
    emeraldSoft: 'rgba(5, 150, 105, 0.12)',
    amber: '#D97706',
    red: '#DC2626',
  },
} as const;

export function RobotWifiProvisionCard({
  host,
  surfaceTone = 'dark',
  onNotice,
  onRobotNetworkSwitched,
  onSwitchToRobotIp,
  testID = 'robot-wifi-provision-card',
}: RobotWifiProvisionCardProps) {
  const cleanHost = host?.trim() ?? '';
  const hostValid = isPrivateLanOrLoopbackHost(cleanHost);
  const p = PALETTE[surfaceTone];

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [status, setStatus] = useState<RobotWifiStatus | null>(null);
  const [networks, setNetworks] = useState<readonly RobotWifiNetwork[]>([]);
  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busySsid, setBusySsid] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [selectedSsid, setSelectedSsid] = useState<string | null>(null);
  const [selectedSecured, setSelectedSecured] = useState(true);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [manualSsid, setManualSsid] = useState('');
  const [switchedIp, setSwitchedIp] = useState<string | null>(null);

  const refreshStatusAndScan = useCallback(async (doScan: boolean) => {
    if (!hostValid) {
      setStatus(null);
      setNetworks([]);
      setErrorCode('unreachable');
      return;
    }
    if (doScan) {
      setScanning(true);
    } else {
      setLoading(true);
    }
    setFeedback(null);
    const stRes = await fetchRobotWifiStatus(cleanHost);
    if (!mountedRef.current) return;
    setStatus(stRes.status);
    setErrorCode(stRes.errorCode);
    setLoading(false);

    if (stRes.errorCode) {
      setScanning(false);
      return;
    }
    if (doScan) {
      const scanRes = await scanRobotWifi(cleanHost);
      if (!mountedRef.current) return;
      if (scanRes.scan) {
        setNetworks(scanRes.scan.networks);
        if (stRes.status?.mode === 'single' && !stRes.status.connected && scanRes.scan.networks.length === 0) {
          setManualMode(true);
        }
      } else if (scanRes.errorCode) {
        setFeedback({ text: mapRobotWifiErrorMessage(scanRes.errorCode), ok: false });
      }
      setScanning(false);
    }
  }, [cleanHost, hostValid]);

  useEffect(() => {
    setSelectedSsid(null);
    setPassword('');
    setManualMode(false);
    setManualSsid('');
    setSwitchedIp(null);
    setNetworks([]);
    if (!hostValid) {
      setStatus(null);
      setErrorCode('unreachable');
      return;
    }
    void refreshStatusAndScan(true);
  }, [cleanHost, hostValid, refreshStatusAndScan]);

  if (!hostValid) return null;

  const isSaved = (ssid: string) => Boolean(status?.savedSsids.includes(ssid));

  const submitConnect = async (targetSsid: string, targetPassword: string) => {
    const cleanTarget = targetSsid.trim();
    if (!cleanTarget) {
      setFeedback({ text: '名称无效', ok: false });
      return;
    }
    setBusySsid(cleanTarget);
    setFeedback(null);
    const prevMode = status?.mode ?? 'none';
    const res = await connectRobotToWifi(cleanHost, cleanTarget, targetPassword);
    if (!mountedRef.current) return;
    setBusySsid(null);
    if (res.status) setStatus(res.status);
    const resolvedMode = res.status?.mode ?? prevMode;
    if (res.ok) {
      setSelectedSsid(null);
      setManualMode(false);
      setPassword('');
      setManualSsid('');
      const nextIp = res.status?.ipAddress?.trim() || null;
      setSwitchedIp(nextIp && nextIp !== cleanHost && isPrivateLanOrLoopbackHost(nextIp) ? nextIp : null);
      setFeedback({ text: '已连接', ok: true });
      onNotice?.(`已连接 ${cleanTarget}`);
      onRobotNetworkSwitched?.({
        ssid: cleanTarget,
        ipAddress: nextIp,
        mode: resolvedMode,
      });
      if (resolvedMode !== 'single') {
        void refreshStatusAndScan(true);
      }
    } else if (prevMode === 'single' && cleanHost === '192.168.50.1' && res.errorCode === 'timeout' && !res.rolledBackToHotspot) {
      setSelectedSsid(null);
      setManualMode(false);
      setPassword('');
      setManualSsid('');
      setFeedback({ text: '已切网，重连中', ok: true });
      onNotice?.(`已切换 ${cleanTarget}`);
      onRobotNetworkSwitched?.({
        ssid: cleanTarget,
        ipAddress: null,
        mode: 'single',
      });
    } else {
      const msg = res.rolledBackToHotspot
        ? '连接失败，已回退热点'
        : (res.message ?? '连接失败');
      setFeedback({ text: msg, ok: false });
    }
  };

  const handleForget = async (targetSsid: string) => {
    setBusySsid(targetSsid);
    setFeedback(null);
    const res = await forgetRobotWifiNetwork(cleanHost, targetSsid);
    if (!mountedRef.current) return;
    setBusySsid(null);
    if (res.status) setStatus(res.status);
    if (res.ok) {
      setFeedback({ text: '已移除', ok: true });
      onNotice?.(`已移除 ${targetSsid}`);
      void refreshStatusAndScan(true);
    } else {
      setFeedback({ text: res.message ?? '移除失败', ok: false });
    }
  };

  const renderConnectForm = (targetSsid: string, secured: boolean, isManual: boolean) => {
    const saved = !isManual && isSaved(targetSsid);
    const busy = busySsid !== null;
    const canSubmit = !busy && (isManual ? manualSsid.trim().length > 0 : true) && (!secured || saved || password.length > 0);
    return (
      <View style={[st.formBox, { backgroundColor: p.inputBg, borderColor: p.borderActive }]} testID="robot-wifi-connect-form">
        {isManual ? (
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            onChangeText={setManualSsid}
            placeholder="Wi-Fi 名称"
            placeholderTextColor={p.subtle}
            style={[st.input, { color: p.ink, borderColor: p.border }]}
            testID="robot-wifi-manual-ssid-input"
            value={manualSsid}
          />
        ) : null}
        {secured || isManual ? (
          <View style={[st.passwordRow, { borderColor: p.border }]}>
            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy}
              onChangeText={setPassword}
              placeholder={saved ? '已保存，可留空' : 'Wi-Fi 密码'}
              placeholderTextColor={p.subtle}
              secureTextEntry={!showPassword}
              style={[st.passwordInput, { color: p.ink }]}
              testID="robot-wifi-password-input"
              value={password}
            />
            <Pressable
              accessibilityLabel={showPassword ? '隐藏密码' : '显示密码'}
              accessibilityRole="button"
              onPress={() => setShowPassword(v => !v)}
              style={st.eyeBtn}
            >
              <Ionicons color={p.muted} name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={15} />
            </Pressable>
          </View>
        ) : null}
        <View style={st.formActions}>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => {
              setSelectedSsid(null);
              setManualMode(false);
              setPassword('');
            }}
            style={({ pressed }) => [st.secondaryBtn, { backgroundColor: p.btnBg }, pressed && st.pressed]}
            testID="robot-wifi-cancel-btn"
          >
            <Text numberOfLines={1} style={[st.secondaryBtnText, { color: p.muted }]}>取消</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={!canSubmit}
            onPress={() => void submitConnect(isManual ? manualSsid : targetSsid, password)}
            style={({ pressed }) => [
              st.primaryBtn,
              { backgroundColor: p.ctaBg, opacity: canSubmit ? 1 : 0.45 },
              pressed && st.pressed,
            ]}
            testID="robot-wifi-submit-btn"
          >
            {busy ? (
              <ActivityIndicator color={p.ctaInk} size="small" />
            ) : (
              <Text numberOfLines={1} style={[st.primaryBtnText, { color: p.ctaInk }]}>连接</Text>
            )}
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <View style={[st.root, { backgroundColor: p.cardBg, borderColor: p.border }]} testID={testID}>
      <View style={st.headerRow}>
        <View style={st.titleGroup}>
          <Ionicons color={p.ink} name="globe-outline" size={15} />
          <Text numberOfLines={1} style={[st.title, { color: p.ink }]}>机器狗网络</Text>
          {status?.mode === 'dual' ? (
            <View style={[st.dualBadge, { backgroundColor: p.emeraldSoft }]} testID="robot-wifi-dual-badge">
              <Text numberOfLines={1} style={[st.dualBadgeText, { color: p.emerald }]}>
                {status.hotspotSsid ? `热点 ${status.hotspotSsid}` : '热点并存'}
              </Text>
            </View>
          ) : null}
        </View>
        <Pressable
          accessibilityLabel="扫描网络"
          accessibilityRole="button"
          disabled={scanning || busySsid !== null}
          onPress={() => void refreshStatusAndScan(true)}
          style={({ pressed }) => [
            st.scanBtn,
            { backgroundColor: p.btnBg, opacity: scanning || busySsid !== null ? 0.55 : 1 },
            pressed && st.pressed,
          ]}
          testID="robot-wifi-scan-btn"
        >
          {scanning ? (
            <ActivityIndicator color={p.ink} size="small" />
          ) : (
            <Ionicons color={p.ink} name="refresh-outline" size={13} />
          )}
          <Text numberOfLines={1} style={[st.scanBtnText, { color: p.ink }]}>
            {scanning ? '扫描中' : '扫描'}
          </Text>
        </Pressable>
      </View>

      {loading ? (
        <View style={st.emptyRow}>
          <ActivityIndicator color={p.muted} size="small" />
          <Text numberOfLines={1} style={[st.mutedText, { color: p.muted }]}>读取中</Text>
        </View>
      ) : errorCode ? (
        <View style={st.emptyRow} testID="robot-wifi-error-state">
          <Text numberOfLines={1} style={[st.mutedText, { color: p.muted }]}>
            {mapRobotWifiErrorMessage(errorCode)}
          </Text>
        </View>
      ) : (
        <>
          <View style={[st.statusRow, { backgroundColor: p.rowBg, borderColor: p.border }]} testID="robot-wifi-current-status">
            <View style={st.statusLeft}>
              <View style={[st.dot, { backgroundColor: status?.connected ? p.emerald : p.subtle }]} />
              <Text numberOfLines={1} style={[st.statusPrimary, { color: p.ink }]}>
                {status?.connected && status.ssid ? `已连 ${status.ssid}` : '未连外网'}
              </Text>
              {status?.connected && status.ipAddress ? (
                <Text numberOfLines={1} style={[st.statusMeta, { color: p.muted }]} testID="robot-wifi-current-ip">
                  {status.ipAddress}
                </Text>
              ) : null}
              {status?.connected && typeof status.signalPercent === 'number' ? (
                <Text numberOfLines={1} style={[st.statusMeta, { color: p.muted }]}>
                  {status.signalPercent}%
                </Text>
              ) : null}
            </View>
            {status?.connected && status.ssid ? (
              <Pressable
                accessibilityRole="button"
                disabled={busySsid !== null}
                onPress={() => void handleForget(status.ssid!)}
                style={({ pressed }) => [st.forgetBtn, { backgroundColor: p.btnBg }, pressed && st.pressed]}
                testID="robot-wifi-forget-btn"
              >
                <Text numberOfLines={1} style={[st.forgetBtnText, { color: p.muted }]}>移除</Text>
              </Pressable>
            ) : null}
          </View>

          {feedback ? (
            <View style={st.feedbackRow}>
              <Text
                numberOfLines={1}
                style={[st.feedbackText, { color: feedback.ok ? p.emerald : p.red }]}
                testID="robot-wifi-feedback"
              >
                {feedback.text}
              </Text>
              {feedback.ok && switchedIp && onSwitchToRobotIp ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => onSwitchToRobotIp(switchedIp)}
                  style={({ pressed }) => [st.switchIpBtn, { backgroundColor: p.ctaBg }, pressed && st.pressed]}
                  testID="robot-wifi-switch-ip-btn"
                >
                  <Text numberOfLines={1} style={[st.switchIpBtnText, { color: p.ctaInk }]}>
                    切至 {switchedIp}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {networks.length > 0 ? (
            <View style={st.list} testID="robot-wifi-network-list">
              {networks.slice(0, 8).map(net => {
                const isSelected = !manualMode && selectedSsid === net.ssid;
                const isConnected = net.inUse || (status?.connected && status.ssid === net.ssid);
                return (
                  <View key={net.ssid} style={st.itemWrap}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busySsid !== null}
                      onPress={() => {
                        setManualMode(false);
                        setFeedback(null);
                        if (isSelected) {
                          setSelectedSsid(null);
                          setPassword('');
                        } else {
                          setSelectedSsid(net.ssid);
                          setSelectedSecured(net.secured);
                          setPassword('');
                        }
                      }}
                      style={({ pressed }) => [
                        st.netRow,
                        {
                          backgroundColor: isSelected ? p.rowActive : p.rowBg,
                          borderColor: isSelected ? p.borderActive : p.border,
                        },
                        pressed && st.pressed,
                      ]}
                      testID={`robot-wifi-item-${net.ssid}`}
                    >
                      <View style={st.netLeft}>
                        <Ionicons
                          color={isConnected ? p.emerald : p.muted}
                          name="wifi"
                          size={14}
                        />
                        <Text numberOfLines={1} style={[st.netSsid, { color: p.ink }]}>
                          {net.ssid}
                        </Text>
                        {net.band ? (
                          <Text numberOfLines={1} style={[st.bandTag, { color: p.subtle }]}>
                            {net.band}
                          </Text>
                        ) : null}
                      </View>
                      <View style={st.netRight}>
                        {net.secured ? (
                          <Ionicons color={p.subtle} name="lock-closed-outline" size={12} />
                        ) : null}
                        <Text numberOfLines={1} style={[st.sigText, { color: p.subtle }]}>
                          {net.signalPercent}%
                        </Text>
                        {isConnected ? (
                          <Text numberOfLines={1} style={[st.connectedTag, { color: p.emerald }]}>已连</Text>
                        ) : isSaved(net.ssid) ? (
                          <Text numberOfLines={1} style={[st.savedTag, { color: p.muted }]}>已存</Text>
                        ) : null}
                      </View>
                    </Pressable>
                    {isSelected ? renderConnectForm(net.ssid, selectedSecured, false) : null}
                  </View>
                );
              })}
            </View>
          ) : !scanning ? (
            <Text numberOfLines={1} style={[st.mutedText, { color: p.subtle }]}>未扫到可用网络</Text>
          ) : null}

          {(status?.savedSsids ?? []).filter(s => s !== status?.ssid).length > 0 ? (
            <View style={st.savedRow} testID="robot-wifi-saved-list">
              {(status?.savedSsids ?? [])
                .filter(s => s !== status?.ssid)
                .slice(0, 6)
                .map(ssid => (
                  <View key={ssid} style={[st.savedChip, { backgroundColor: p.rowBg, borderColor: p.border }]}>
                    <Pressable
                      accessibilityLabel={`连接 ${ssid}`}
                      accessibilityRole="button"
                      disabled={busySsid !== null}
                      onPress={() => void submitConnect(ssid, '')}
                      style={({ pressed }) => [st.savedChipMain, pressed && st.pressed]}
                      testID={`robot-wifi-saved-connect-${ssid}`}
                    >
                      <Text numberOfLines={1} style={[st.savedChipText, { color: p.ink }]}>{ssid}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityLabel={`移除 ${ssid}`}
                      accessibilityRole="button"
                      disabled={busySsid !== null}
                      onPress={() => void handleForget(ssid)}
                      style={({ pressed }) => [st.savedChipRemove, pressed && st.pressed]}
                      testID={`robot-wifi-saved-forget-${ssid}`}
                    >
                      <Ionicons color={p.subtle} name="close" size={12} />
                    </Pressable>
                  </View>
                ))}
            </View>
          ) : null}

          <View style={st.footerRow}>
            <Pressable
              accessibilityRole="button"
              disabled={busySsid !== null}
              onPress={() => {
                setSelectedSsid(null);
                setPassword('');
                setFeedback(null);
                setManualMode(v => !v);
              }}
              style={({ pressed }) => [st.manualToggle, pressed && st.pressed]}
              testID="robot-wifi-manual-toggle"
            >
              <Text numberOfLines={1} style={[st.manualToggleText, { color: p.muted }]}>
                {manualMode ? '收起手动输入' : '手动输入'}
              </Text>
            </Pressable>
          </View>
          {manualMode ? renderConnectForm(manualSsid, true, true) : null}
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  root: {
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
    padding: 10,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleGroup: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    minWidth: 0,
  },
  title: {
    fontSize: 13,
    fontWeight: '600',
  },
  dualBadge: {
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  dualBadgeText: {
    fontSize: 10,
    fontWeight: '600',
  },
  scanBtn: {
    alignItems: 'center',
    borderRadius: 8,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  scanBtnText: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  emptyRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 4,
  },
  mutedText: {
    fontSize: 12,
  },
  statusRow: {
    alignItems: 'center',
    borderRadius: 9,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 8,
  },
  statusLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    minWidth: 0,
  },
  dot: {
    borderRadius: 4,
    height: 7,
    width: 7,
  },
  statusPrimary: {
    flexShrink: 1,
    fontSize: 12.5,
    fontWeight: '500',
  },
  statusMeta: {
    fontSize: 11,
  },
  forgetBtn: {
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  forgetBtnText: {
    fontSize: 11,
    fontWeight: '500',
  },
  feedbackRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  feedbackText: {
    flexShrink: 1,
    fontSize: 11.5,
    fontWeight: '500',
    paddingHorizontal: 2,
  },
  switchIpBtn: {
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  switchIpBtnText: {
    fontSize: 11,
    fontWeight: '600',
  },
  savedTag: {
    fontSize: 10.5,
    fontWeight: '500',
  },
  savedRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  savedChip: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    maxWidth: 180,
    paddingLeft: 9,
    paddingRight: 4,
  },
  savedChipMain: {
    flexShrink: 1,
    paddingVertical: 4,
  },
  savedChipText: {
    fontSize: 11,
    fontWeight: '500',
  },
  savedChipRemove: {
    alignItems: 'center',
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  list: {
    gap: 5,
  },
  itemWrap: {
    gap: 5,
  },
  netRow: {
    alignItems: 'center',
    borderRadius: 9,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 8,
  },
  netLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    minWidth: 0,
  },
  netSsid: {
    flexShrink: 1,
    fontSize: 12.5,
    fontWeight: '500',
  },
  bandTag: {
    fontSize: 10,
    fontWeight: '600',
  },
  netRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  sigText: {
    fontSize: 11,
  },
  connectedTag: {
    fontSize: 11,
    fontWeight: '600',
  },
  formBox: {
    borderRadius: 9,
    borderWidth: 1,
    gap: 7,
    padding: 8,
  },
  input: {
    borderRadius: 7,
    borderWidth: 1,
    fontSize: 13,
    height: 38,
    includeFontPadding: false,
    paddingHorizontal: 10,
    paddingVertical: 0,
    textAlignVertical: 'center',
  },
  passwordRow: {
    alignItems: 'center',
    borderRadius: 7,
    borderWidth: 1,
    flexDirection: 'row',
    height: 38,
    paddingLeft: 10,
    paddingRight: 4,
  },
  passwordInput: {
    flex: 1,
    fontSize: 13,
    height: 38,
    includeFontPadding: false,
    paddingVertical: 0,
    textAlignVertical: 'center',
  },
  eyeBtn: {
    padding: 6,
  },
  formActions: {
    flexDirection: 'row',
    gap: 7,
    justifyContent: 'flex-end',
  },
  secondaryBtn: {
    borderRadius: 7,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  secondaryBtnText: {
    fontSize: 12,
    fontWeight: '500',
  },
  primaryBtn: {
    alignItems: 'center',
    borderRadius: 7,
    minWidth: 58,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  primaryBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  footerRow: {
    alignItems: 'flex-start',
  },
  manualToggle: {
    paddingVertical: 2,
  },
  manualToggleText: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  pressed: {
    opacity: 0.72,
  },
});
