import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

import {
  buildRobotOtaOrigin,
  DEFAULT_ROBOT_OTA_PORT,
  isPrivateLanOrLoopbackHost,
} from '../../services/directFirmwareOtaCore';
import {
  parseRobotHardwareStatus,
  readRobotHardwareStatusWithFetch,
  type RobotHardwareStatusSnapshot,
} from '../../services/robotHardwareStatusCore';

type NativeLanRequestModule = {
  lanRequest?: (
    method: 'GET' | 'POST',
    url: string,
    jsonBody: string | null,
    timeoutMs: number | null,
  ) => Promise<{ status: number; body: string }>;
};

const nativeCache = requireOptionalNativeModule<NativeLanRequestModule>('DosoFirmwareCache');

async function fetchHardwareStatusOnLan(host: string): Promise<RobotHardwareStatusSnapshot | null> {
  if (!isPrivateLanOrLoopbackHost(host)) return null;
  if (nativeCache?.lanRequest) {
    try {
      const origin = buildRobotOtaOrigin(host, DEFAULT_ROBOT_OTA_PORT);
      const res = await nativeCache.lanRequest('GET', `${origin}/v1/hardware/status`, null, 2_500);
      if (res.status < 200 || res.status >= 300) return null;
      return parseRobotHardwareStatus(JSON.parse(res.body));
    } catch {
      return null;
    }
  }
  return readRobotHardwareStatusWithFetch(host, { timeoutMs: 2_500 });
}

/**
 * Polls GET /v1/hardware/status ONLY while the Device Status card is visibly open.
 * Zero background polling overhead when closed or backgrounded.
 */
export function useRobotHardwareStatus(
  host: string | null | undefined,
  active: boolean,
  refreshSignal = 0,
): RobotHardwareStatusSnapshot | null {
  const cleanHost = host?.trim() ?? '';
  const [entry, setEntry] = useState<{ host: string; data: RobotHardwareStatusSnapshot } | null>(null);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      setAppActive(next === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!cleanHost || !isPrivateLanOrLoopbackHost(cleanHost)) {
      setEntry(null);
      return;
    }
    if (!active || !appActive) {
      return;
    }
    let cancelled = false;
    const poll = async () => {
      const next = await fetchHardwareStatusOnLan(cleanHost);
      if (!cancelled && next) {
        setEntry({ host: cleanHost, data: next });
      }
    };
    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 2_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active, appActive, cleanHost, refreshSignal]);

  return cleanHost && entry?.host === cleanHost ? entry.data : null;
}
