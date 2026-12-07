import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Text, TextInput } from './AppText';
import { isPrivateLanOrLoopbackHost } from '../services/directFirmwareOtaCore';
import {
  changeRobotHotspotPassword,
  connectRobotToWifi,
  fetchRobotHotspotStatus,
  fetchRobotWifiStatus,
  forgetRobotWifiNetwork,
  renameRobotHotspot,
  scanRobotWifi,
} from '../services/robotWifiProvision';
import {
  extractRobotHotspotSuffix,
  mapRobotWifiErrorMessage,
  normalizeRobotHotspotSsidInput,
  resolveProvisionedRobotIp,
  validateRobotHotspotPassword,
  type RobotHotspotStatus,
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
  onHotspotRenamed?: (info: { ssid: string; previousSsid: string | null; reloadScheduled: boolean }) => void;
  onHotspotPasswordChanged?: (info: { ssid: string | null; usingDefaultPassword: boolean; reloadScheduled: boolean }) => void;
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
  onHotspotRenamed,
  onHotspotPasswordChanged,
  onSwitchToRobotIp,
  testID = 'robot-wifi-provision-card',
}: RobotWifiProvisionCardProps) {
  const cleanHost = host?.trim() ?? '';
  const hostValid = isPrivateLanOrLoopbackHost(cleanHost);
  const p = PALETTE[surfaceTone];

  const mountedRef = useRef(true);
  const refreshSeqRef = useRef(0);
  const scanSeqRef = useRef(0);
  const loadSeqRef = useRef(0);
  const ipPollSeqRef = useRef(0);
  const ipPollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearIpPoll = useCallback(() => {
    ipPollSeqRef.current += 1;
    if (ipPollTimerRef.current) {
      clearTimeout(ipPollTimerRef.current);
      ipPollTimerRef.current = null;
    }
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearIpPoll();
    };
  }, [clearIpPoll]);
  useEffect(() => {
    refreshSeqRef.current += 1;
    clearIpPoll();
  }, [cleanHost, clearIpPoll]);

  const [status, setStatus] = useState<RobotWifiStatus | null>(null);
  const [networks, setNetworks] = useState<readonly RobotWifiNetwork[]>([]);
  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busySsid, setBusySsid] = useState<string | null>(null);
  const [confirmForgetSsid, setConfirmForgetSsid] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [selectedSsid, setSelectedSsid] = useState<string | null>(null);
  const [selectedSecured, setSelectedSecured] = useState(true);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [manualSsid, setManualSsid] = useState('');
  const [hotspotEditOpen, setHotspotEditOpen] = useState(false);
  const [hotspotSuffix, setHotspotSuffix] = useState('');
  const [hotspotPwdOpen, setHotspotPwdOpen] = useState(false);
  const [hotspotPwdDraft, setHotspotPwdDraft] = useState('');
  const [showHotspotPwd, setShowHotspotPwd] = useState(false);
  const [hotspotStatus, setHotspotStatus] = useState<RobotHotspotStatus | null>(null);
  const [hotspotBusy, setHotspotBusy] = useState(false);
  const [switchedIp, setSwitchedIp] = useState<string | null>(null);
  const [provisionedInfo, setProvisionedInfo] = useState<{
    ssid: string;
    ipAddress: string | null;
    awaitingIp: boolean;
  } | null>(null);

  const refreshStatusAndScan = useCallback(async (doScan: boolean, options?: { preserveFeedback?: boolean }) => {
    const seq = ++refreshSeqRef.current;
    const scanSeq = doScan ? ++scanSeqRef.current : 0;
    const loadSeq = doScan ? 0 : ++loadSeqRef.current;
    if (!hostValid) {
      setStatus(null);
      setHotspotStatus(null);
      setNetworks([]);
      setErrorCode('unreachable');
      setLoading(false);
      setScanning(false);
      return;
    }
    if (doScan) {
      setScanning(true);
    } else {
      setLoading(true);
    }
    if (!options?.preserveFeedback) {
      setFeedback(null);
    }
    const [stRes, hsRes] = await Promise.all([
      fetchRobotWifiStatus(cleanHost),
      fetchRobotHotspotStatus(cleanHost).catch(() => ({ status: null, errorCode: 'unreachable' })),
    ]);
    if (!mountedRef.current) return;
    if (!doScan && loadSeqRef.current === loadSeq) {
      setLoading(false);
    }
    if (refreshSeqRef.current !== seq) {
      if (doScan && scanSeqRef.current === scanSeq) {
        setScanning(false);
      }
      return;
    }
    setStatus(stRes.status);
    setHotspotStatus(hsRes.status);
    setErrorCode(stRes.errorCode);
    const refreshedIp = resolveProvisionedRobotIp(stRes.status, cleanHost);
    if (refreshedIp && stRes.status?.ssid) {
      setProvisionedInfo(prev => (
        prev && prev.ssid === stRes.status!.ssid
          ? { ssid: prev.ssid, ipAddress: refreshedIp, awaitingIp: false }
          : prev
      ));
      if (refreshedIp !== cleanHost) {
        setSwitchedIp(prev => prev ?? refreshedIp);
      }
    }

    if (stRes.errorCode) {
      if (doScan && scanSeqRef.current === scanSeq) {
        setScanning(false);
      }
      return;
    }
    if (doScan) {
      const scanRes = await scanRobotWifi(cleanHost);
      if (!mountedRef.current) return;
      if (refreshSeqRef.current === seq) {
        if (scanRes.scan) {
          setNetworks(scanRes.scan.networks);
          if (stRes.status?.mode === 'single' && !stRes.status.connected && scanRes.scan.networks.length === 0) {
            setManualMode(true);
          }
        } else if (scanRes.errorCode) {
          setFeedback({ text: mapRobotWifiErrorMessage(scanRes.errorCode), ok: false });
        }
      }
      if (scanSeqRef.current === scanSeq) {
        setScanning(false);
      }
    }
  }, [cleanHost, hostValid]);

  useEffect(() => {
    setSelectedSsid(null);
    setPassword('');
    setManualMode(false);
    setManualSsid('');
    setHotspotEditOpen(false);
    setHotspotSuffix('');
    setHotspotPwdOpen(false);
    setHotspotPwdDraft('');
    setShowHotspotPwd(false);
    setHotspotStatus(null);
    setHotspotBusy(false);
    setSwitchedIp(null);
    setProvisionedInfo(null);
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

  const startProvisionedIpPoll = useCallback((targetSsid: string, mode: RobotWifiMode) => {
    clearIpPoll();
    const pollSeq = ipPollSeqRef.current;
    let attempt = 0;
    const maxAttempts = 6;
    const step = async () => {
      if (!mountedRef.current || ipPollSeqRef.current !== pollSeq) return;
      attempt += 1;
      const stRes = await fetchRobotWifiStatus(cleanHost);
      if (!mountedRef.current || ipPollSeqRef.current !== pollSeq) return;
      if (stRes.status) {
        setStatus(stRes.status);
        const resolvedIp = resolveProvisionedRobotIp(stRes.status, cleanHost);
        if (resolvedIp) {
          setProvisionedInfo({ ssid: targetSsid, ipAddress: resolvedIp, awaitingIp: false });
          setSwitchedIp(resolvedIp !== cleanHost ? resolvedIp : null);
          setFeedback({ text: `已连 ${targetSsid} · ${resolvedIp}`, ok: true });
          onNotice?.(`机器狗 IP ${resolvedIp}`);
          onRobotNetworkSwitched?.({
            ssid: targetSsid,
            ipAddress: resolvedIp,
            mode: stRes.status.mode ?? mode,
          });
          void refreshStatusAndScan(true, { preserveFeedback: true });
          return;
        }
      }
      if (attempt < maxAttempts) {
        ipPollTimerRef.current = setTimeout(() => {
          ipPollTimerRef.current = null;
          void step();
        }, 1_000);
      } else {
        setProvisionedInfo(prev => (prev ? { ...prev, awaitingIp: false } : null));
        void refreshStatusAndScan(true, { preserveFeedback: true });
      }
    };
    ipPollTimerRef.current = setTimeout(() => {
      ipPollTimerRef.current = null;
      void step();
    }, 900);
  }, [cleanHost, clearIpPoll, onNotice, onRobotNetworkSwitched, refreshStatusAndScan]);

  const submitConnect = async (targetSsid: string, targetPassword: string) => {
    const cleanTarget = targetSsid.trim();
    if (!cleanTarget) {
      setFeedback({ text: '名称无效', ok: false });
      return;
    }
    clearIpPoll();
    setBusySsid(cleanTarget);
    setFeedback(null);
    setProvisionedInfo(null);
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
      const nextIp = resolveProvisionedRobotIp(res.status, cleanHost);
      const awaitingIp = !nextIp && resolvedMode !== 'single';
      setProvisionedInfo({
        ssid: cleanTarget,
        ipAddress: nextIp,
        awaitingIp,
      });
      setSwitchedIp(nextIp && nextIp !== cleanHost ? nextIp : null);
      setFeedback({
        text: nextIp ? `已连 ${cleanTarget} · ${nextIp}` : (awaitingIp ? `已连 ${cleanTarget}，获取 IP 中` : '已连接'),
        ok: true,
      });
      onNotice?.(nextIp ? `已连 ${cleanTarget} · ${nextIp}` : `已连接 ${cleanTarget}`);
      onRobotNetworkSwitched?.({
        ssid: cleanTarget,
        ipAddress: nextIp,
        mode: resolvedMode,
      });
      if (awaitingIp) {
        startProvisionedIpPoll(cleanTarget, resolvedMode);
      } else if (resolvedMode !== 'single') {
        void refreshStatusAndScan(true, { preserveFeedback: true });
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
    const isActiveLanWifi = cleanHost !== '192.168.50.1' && status?.connected && status.ssid === targetSsid;
    if (isActiveLanWifi && confirmForgetSsid !== targetSsid) {
      setConfirmForgetSsid(targetSsid);
      setFeedback({ text: '再次点击移除，将断开当前连接', ok: false });
      return;
    }
    setConfirmForgetSsid(null);
    clearIpPoll();
    setBusySsid(targetSsid);
    setFeedback(null);
    const res = await forgetRobotWifiNetwork(cleanHost, targetSsid);
    if (!mountedRef.current) return;
    setBusySsid(null);
    if (res.status) setStatus(res.status);
    if (res.ok) {
      setProvisionedInfo(prev => (prev?.ssid === targetSsid ? null : prev));
      setSwitchedIp(null);
      setFeedback({ text: '已移除', ok: true });
      onNotice?.(`已移除 ${targetSsid}`);
      void refreshStatusAndScan(true, { preserveFeedback: true });
    } else {
      setFeedback({ text: res.message ?? '移除失败', ok: false });
    }
  };

  const normalizedHotspotCandidate = normalizeRobotHotspotSsidInput(hotspotSuffix);
  const validHotspotPassword = validateRobotHotspotPassword(hotspotPwdDraft);

  const handleRenameHotspot = async () => {
    const target = normalizedHotspotCandidate;
    if (!target) {
      setFeedback({ text: '名称格式无效', ok: false });
      return;
    }
    setHotspotBusy(true);
    setFeedback(null);
    const res = await renameRobotHotspot(cleanHost, target);
    if (!mountedRef.current) return;
    setHotspotBusy(false);
    if (res.ok && res.ssid) {
      const nextSsid = res.ssid;
      setHotspotEditOpen(false);
      setHotspotSuffix('');
      setStatus(prev => {
        if (!prev) return prev;
        const lower = nextSsid.toLowerCase();
        const conflicts = prev.savedSsids.filter(s => s.toLowerCase() === lower);
        return {
          ...prev,
          hotspotSsid: nextSsid,
          sameSsidConflict: conflicts.length > 0,
          conflictingStaSsids: conflicts,
        };
      });
      setHotspotStatus(prev => (prev ? { ...prev, ssid: nextSsid } : prev));
      setFeedback({
        text: res.reloadScheduled ? '已改名，热点重启中' : '名称未变化',
        ok: true,
      });
      if (res.reloadScheduled) {
        onNotice?.(`热点已改为 ${nextSsid}`);
      }
      onHotspotRenamed?.({
        ssid: nextSsid,
        previousSsid: res.previousSsid,
        reloadScheduled: res.reloadScheduled,
      });
    } else {
      setFeedback({ text: res.message ?? '修改失败', ok: false });
    }
  };

  const handleHotspotPasswordSubmit = async (options: { resetToDefault?: boolean }) => {
    const resetToDefault = Boolean(options.resetToDefault);
    if (!resetToDefault && !validHotspotPassword) {
      setFeedback({ text: mapRobotWifiErrorMessage('invalid_hotspot_password'), ok: false });
      return;
    }
    setHotspotBusy(true);
    setFeedback(null);
    const res = await changeRobotHotspotPassword(
      cleanHost,
      resetToDefault ? { resetToDefault: true } : { password: validHotspotPassword! },
    );
    if (!mountedRef.current) return;
    setHotspotBusy(false);
    if (res.ok) {
      setHotspotPwdOpen(false);
      setHotspotPwdDraft('');
      setShowHotspotPwd(false);
      if (res.status) {
        setHotspotStatus(res.status);
      } else {
        setHotspotStatus(prev => (prev ? { ...prev, secured: true, usingDefaultPassword: res.usingDefaultPassword } : prev));
      }
      const feedbackText = res.reloadScheduled
        ? (res.usingDefaultPassword ? '已恢复默认，重启中' : '已改密，热点重启中')
        : (res.usingDefaultPassword ? '已恢复默认密码' : '密码已更新');
      setFeedback({ text: feedbackText, ok: true });
      onNotice?.(res.usingDefaultPassword ? '已恢复默认密码' : '热点密码已更新');
      const targetHotspotSsid = res.ssid ?? status?.hotspotSsid ?? hotspotStatus?.ssid ?? null;
      if (targetHotspotSsid) {
        void import('../features/robot-lifecycle/recentRobotsStore')
          .then(({ hotspotPasswordStore }) => (
            res.usingDefaultPassword || Platform.OS === 'web'
              ? hotspotPasswordStore.remove(targetHotspotSsid)
              : validHotspotPassword
                ? hotspotPasswordStore.save(targetHotspotSsid, validHotspotPassword)
                : Promise.resolve()
          ))
          .catch(() => undefined);
      }
      onHotspotPasswordChanged?.({
        ssid: res.ssid ?? status?.hotspotSsid ?? null,
        usingDefaultPassword: res.usingDefaultPassword,
        reloadScheduled: res.reloadScheduled,
      });
    } else {
      setFeedback({ text: res.message ?? '修改失败', ok: false });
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
                双网并存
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
          {status?.hotspotSsid ? (
            <View style={st.itemWrap}>
              <View style={[st.statusRow, { backgroundColor: p.rowBg, borderColor: p.border }]} testID="robot-hotspot-row">
                <View style={st.statusLeft}>
                  <Ionicons color={p.emerald} name="radio-outline" size={14} />
                  <Text numberOfLines={1} style={[st.statusPrimary, { color: p.ink }]}>
                    {`热点 ${status.hotspotSsid}`}
                  </Text>
                </View>
                <View style={st.hotspotActions}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={busySsid !== null || hotspotBusy}
                    onPress={() => {
                      setFeedback(null);
                      setHotspotPwdOpen(false);
                      if (hotspotEditOpen) {
                        setHotspotEditOpen(false);
                      } else {
                        setHotspotSuffix(extractRobotHotspotSuffix(status.hotspotSsid));
                        setHotspotEditOpen(true);
                      }
                    }}
                    style={({ pressed }) => [st.forgetBtn, { backgroundColor: p.btnBg }, pressed && st.pressed]}
                    testID="robot-hotspot-rename-toggle"
                  >
                    <Text numberOfLines={1} style={[st.forgetBtnText, { color: p.ink }]}>
                      {hotspotEditOpen ? '收起' : '改名'}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={busySsid !== null || hotspotBusy}
                    onPress={() => {
                      setFeedback(null);
                      setHotspotEditOpen(false);
                      if (hotspotPwdOpen) {
                        setHotspotPwdOpen(false);
                        setHotspotPwdDraft('');
                      } else {
                        setHotspotPwdDraft('');
                        setShowHotspotPwd(false);
                        setHotspotPwdOpen(true);
                      }
                    }}
                    style={({ pressed }) => [st.forgetBtn, { backgroundColor: p.btnBg }, pressed && st.pressed]}
                    testID="robot-hotspot-password-toggle"
                  >
                    <Text numberOfLines={1} style={[st.forgetBtnText, { color: p.ink }]}>
                      {hotspotPwdOpen ? '收起' : '密码'}
                    </Text>
                  </Pressable>
                </View>
              </View>
              {hotspotEditOpen ? (
                <View style={[st.formBox, { backgroundColor: p.inputBg, borderColor: p.borderActive }]} testID="robot-hotspot-rename-form">
                  <View style={[st.hotspotInputRow, { borderColor: p.border }]}>
                    <View style={[st.hotspotPrefixBadge, { backgroundColor: p.btnBg }]}>
                      <Text numberOfLines={1} style={[st.hotspotPrefixText, { color: p.muted }]}>DOSO-</Text>
                    </View>
                    <TextInput
                      autoCapitalize="none"
                      autoCorrect={false}
                      editable={!hotspotBusy}
                      maxLength={29}
                      onChangeText={setHotspotSuffix}
                      placeholder="2-24位字母或数字"
                      placeholderTextColor={p.subtle}
                      style={[st.hotspotSuffixInput, { color: p.ink }]}
                      testID="robot-hotspot-ssid-input"
                      value={hotspotSuffix}
                    />
                  </View>
                  <View style={st.formActions}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={hotspotBusy}
                      onPress={() => {
                        setHotspotEditOpen(false);
                        setHotspotSuffix('');
                      }}
                      style={({ pressed }) => [st.secondaryBtn, { backgroundColor: p.btnBg }, pressed && st.pressed]}
                      testID="robot-hotspot-rename-cancel"
                    >
                      <Text numberOfLines={1} style={[st.secondaryBtnText, { color: p.muted }]}>取消</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={hotspotBusy || !normalizedHotspotCandidate}
                      onPress={() => void handleRenameHotspot()}
                      style={({ pressed }) => [
                        st.primaryBtn,
                        { backgroundColor: p.ctaBg, opacity: !hotspotBusy && normalizedHotspotCandidate ? 1 : 0.45 },
                        pressed && st.pressed,
                      ]}
                      testID="robot-hotspot-rename-submit"
                    >
                      {hotspotBusy ? (
                        <ActivityIndicator color={p.ctaInk} size="small" />
                      ) : (
                        <Text numberOfLines={1} style={[st.primaryBtnText, { color: p.ctaInk }]}>保存</Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              ) : null}
              {hotspotPwdOpen ? (
                <View style={[st.formBox, { backgroundColor: p.inputBg, borderColor: p.borderActive }]} testID="robot-hotspot-password-form">
                  <View style={[st.passwordRow, { borderColor: p.border }]}>
                    <TextInput
                      autoCapitalize="none"
                      autoCorrect={false}
                      editable={!hotspotBusy}
                      maxLength={63}
                      onChangeText={setHotspotPwdDraft}
                      placeholder="8-63位新密码"
                      placeholderTextColor={p.subtle}
                      secureTextEntry={!showHotspotPwd}
                      style={[st.passwordInput, { color: p.ink }]}
                      testID="robot-hotspot-password-input"
                      value={hotspotPwdDraft}
                    />
                    <Pressable
                      accessibilityLabel={showHotspotPwd ? '隐藏密码' : '显示密码'}
                      accessibilityRole="button"
                      onPress={() => setShowHotspotPwd(v => !v)}
                      style={st.eyeBtn}
                      testID="robot-hotspot-password-eye"
                    >
                      <Ionicons color={p.muted} name={showHotspotPwd ? 'eye-off-outline' : 'eye-outline'} size={15} />
                    </Pressable>
                  </View>
                  <View style={st.hotspotPwdActionsRow}>
                    {hotspotStatus?.usingDefaultPassword !== true ? (
                      <Pressable
                        accessibilityRole="button"
                        disabled={hotspotBusy}
                        onPress={() => void handleHotspotPasswordSubmit({ resetToDefault: true })}
                        style={({ pressed }) => [st.secondaryBtn, { backgroundColor: p.btnBg }, pressed && st.pressed]}
                        testID="robot-hotspot-password-reset"
                      >
                        <Text numberOfLines={1} style={[st.secondaryBtnText, { color: p.ink }]}>恢复默认</Text>
                      </Pressable>
                    ) : <View />}
                    <View style={st.formActions}>
                      <Pressable
                        accessibilityRole="button"
                        disabled={hotspotBusy}
                        onPress={() => {
                          setHotspotPwdOpen(false);
                          setHotspotPwdDraft('');
                          setShowHotspotPwd(false);
                        }}
                        style={({ pressed }) => [st.secondaryBtn, { backgroundColor: p.btnBg }, pressed && st.pressed]}
                        testID="robot-hotspot-password-cancel"
                      >
                        <Text numberOfLines={1} style={[st.secondaryBtnText, { color: p.muted }]}>取消</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        disabled={hotspotBusy || !validHotspotPassword}
                        onPress={() => void handleHotspotPasswordSubmit({})}
                        style={({ pressed }) => [
                          st.primaryBtn,
                          { backgroundColor: p.ctaBg, opacity: !hotspotBusy && validHotspotPassword ? 1 : 0.45 },
                          pressed && st.pressed,
                        ]}
                        testID="robot-hotspot-password-submit"
                      >
                        {hotspotBusy ? (
                          <ActivityIndicator color={p.ctaInk} size="small" />
                        ) : (
                          <Text numberOfLines={1} style={[st.primaryBtnText, { color: p.ctaInk }]}>保存</Text>
                        )}
                      </Pressable>
                    </View>
                  </View>
                </View>
              ) : null}
            </View>
          ) : null}

          {(() => {
            const currentLanIp = resolveProvisionedRobotIp(status, cleanHost);
            const showIpRow = Boolean(status?.connected && (currentLanIp || provisionedInfo?.awaitingIp));
            const canSwitchCurrentIp = Boolean(
              currentLanIp
              && currentLanIp !== cleanHost
              && isPrivateLanOrLoopbackHost(currentLanIp)
              && onSwitchToRobotIp,
            );
            const canCopyWeb = typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function';
            return (
              <View style={[st.statusCard, { backgroundColor: p.rowBg, borderColor: p.border }]} testID="robot-wifi-current-status">
                <View style={st.statusTopLine}>
                  <View style={st.statusLeft}>
                    <View style={[st.dot, { backgroundColor: status?.connected ? p.emerald : p.subtle }]} />
                    <Text numberOfLines={1} style={[st.statusPrimary, { color: p.ink }]}>
                      {status?.connected && status.ssid ? `已连 ${status.ssid}` : '未连外网'}
                    </Text>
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
                      <Text
                        numberOfLines={1}
                        style={[
                          st.forgetBtnText,
                          { color: confirmForgetSsid === status.ssid ? p.red : p.muted },
                        ]}
                      >
                        {confirmForgetSsid === status.ssid ? '确认移除' : '移除'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {showIpRow ? (
                  <View
                    style={[st.ipStripRow, { borderTopColor: p.border }]}
                    testID="robot-wifi-ip-row"
                  >
                    <View style={st.ipLabelGroup}>
                      <Text numberOfLines={1} style={[st.ipLabel, { color: p.muted }]}>机器狗 IP</Text>
                      {currentLanIp ? (
                        <Text
                          selectable
                          style={[st.ipValue, { color: p.emerald }]}
                          testID="robot-wifi-current-ip"
                        >
                          {currentLanIp}
                        </Text>
                      ) : (
                        <View style={st.ipPendingWrap} testID="robot-wifi-ip-pending">
                          <ActivityIndicator color={p.emerald} size="small" />
                          <Text numberOfLines={1} style={[st.statusMeta, { color: p.muted }]}>获取 IP 中</Text>
                        </View>
                      )}
                    </View>
                    <View style={st.ipActions}>
                      {currentLanIp && canCopyWeb ? (
                        <Pressable
                          accessibilityLabel={`复制 ${currentLanIp}`}
                          accessibilityRole="button"
                          onPress={() => {
                            void navigator.clipboard.writeText(currentLanIp).then(() => {
                              onNotice?.(`已复制 ${currentLanIp}`);
                            }).catch(() => undefined);
                          }}
                          style={({ pressed }) => [st.forgetBtn, { backgroundColor: p.btnBg }, pressed && st.pressed]}
                          testID="robot-wifi-copy-ip-btn"
                        >
                          <Text numberOfLines={1} style={[st.forgetBtnText, { color: p.ink }]}>复制</Text>
                        </Pressable>
                      ) : null}
                      {canSwitchCurrentIp ? (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => onSwitchToRobotIp!(currentLanIp!)}
                          style={({ pressed }) => [st.switchIpBtn, { backgroundColor: p.ctaBg }, pressed && st.pressed]}
                          testID="robot-wifi-switch-ip-btn"
                        >
                          <Text numberOfLines={1} style={[st.switchIpBtnText, { color: p.ctaInk }]}>
                            直连
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ) : null}
              </View>
            );
          })()}

          {status?.sameSsidConflict && status.conflictingStaSsids.length > 0 ? (
            <View
              style={[st.conflictRow, { backgroundColor: p.rowBg, borderColor: p.amber }]}
              testID="robot-wifi-same-ssid-conflict"
            >
              <View style={st.statusLeft}>
                <Ionicons color={p.amber} name="warning-outline" size={14} />
                <Text numberOfLines={1} style={[st.conflictText, { color: p.amber }]}>
                  热点与已存网络同名
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={busySsid !== null}
                onPress={() => void handleForget(status.conflictingStaSsids[0])}
                style={({ pressed }) => [st.forgetBtn, { backgroundColor: p.btnBg }, pressed && st.pressed]}
                testID="robot-wifi-resolve-conflict-btn"
              >
                <Text numberOfLines={1} style={[st.forgetBtnText, { color: p.ink }]}>移除冲突</Text>
              </Pressable>
            </View>
          ) : null}

          {provisionedInfo ? (
            <View
              style={[st.provisionedBanner, { backgroundColor: p.emeraldSoft, borderColor: p.emerald }]}
              testID="robot-wifi-provisioned-banner"
            >
              <View style={st.provisionedCopy}>
                <View style={st.provisionedTitleRow}>
                  <Ionicons color={p.emerald} name="checkmark-circle" size={14} />
                  <Text numberOfLines={1} style={[st.provisionedTitle, { color: p.ink }]}>
                    {`已连 ${provisionedInfo.ssid}`}
                  </Text>
                </View>
                {provisionedInfo.ipAddress ? (
                  <Text selectable style={[st.provisionedIpText, { color: p.emerald }]} testID="robot-wifi-provisioned-ip">
                    {`机器狗 IP  ${provisionedInfo.ipAddress}`}
                  </Text>
                ) : provisionedInfo.awaitingIp ? (
                  <Text numberOfLines={1} style={[st.statusMeta, { color: p.muted }]}>
                    正在获取机器狗 IP…
                  </Text>
                ) : null}
              </View>
              {provisionedInfo.ipAddress && provisionedInfo.ipAddress !== cleanHost && onSwitchToRobotIp ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => onSwitchToRobotIp(provisionedInfo.ipAddress!)}
                  style={({ pressed }) => [st.switchIpBtn, { backgroundColor: p.ctaBg }, pressed && st.pressed]}
                  testID="robot-wifi-banner-switch-ip-btn"
                >
                  <Text numberOfLines={1} style={[st.switchIpBtnText, { color: p.ctaInk }]}>
                    切至此 IP
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : feedback ? (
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
  statusCard: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 6,
  },
  statusTopLine: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  ipStripRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 6,
  },
  ipLabelGroup: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minWidth: 0,
  },
  ipLabel: {
    fontSize: 11,
    fontWeight: '500',
  },
  ipValue: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.2,
  },
  ipPendingWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  ipActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  provisionedBanner: {
    alignItems: 'center',
    borderRadius: 9,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  provisionedCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  provisionedTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  provisionedTitle: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  provisionedIpText: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.2,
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
    fontSize: 12.5,
    height: 34,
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
    height: 34,
    paddingLeft: 10,
    paddingRight: 4,
  },
  passwordInput: {
    flex: 1,
    fontSize: 12.5,
    height: 34,
    includeFontPadding: false,
    paddingVertical: 0,
    textAlignVertical: 'center',
  },
  eyeBtn: {
    padding: 5,
  },
  formActions: {
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'flex-end',
  },
  secondaryBtn: {
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  secondaryBtnText: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  primaryBtn: {
    alignItems: 'center',
    borderRadius: 7,
    minWidth: 54,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  primaryBtnText: {
    fontSize: 11.5,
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
  conflictRow: {
    alignItems: 'center',
    borderRadius: 9,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  conflictText: {
    fontSize: 12,
    fontWeight: '600',
  },
  hotspotActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  hotspotPwdActionsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 7,
    justifyContent: 'space-between',
  },
  hotspotInputRow: {
    alignItems: 'center',
    borderRadius: 7,
    borderWidth: 1,
    flexDirection: 'row',
    height: 34,
    overflow: 'hidden',
    paddingRight: 8,
  },
  hotspotPrefixBadge: {
    alignItems: 'center',
    height: '100%',
    justifyContent: 'center',
    paddingHorizontal: 9,
  },
  hotspotPrefixText: {
    fontSize: 12,
    fontWeight: '600',
  },
  hotspotSuffixInput: {
    flex: 1,
    fontSize: 12.5,
    height: 34,
    includeFontPadding: false,
    paddingHorizontal: 8,
    paddingVertical: 0,
    textAlignVertical: 'center',
  },
  pressed: {
    opacity: 0.72,
  },
});
