import { requireOptionalNativeModule } from 'expo-modules-core';

import {
  connectRobotWifi,
  createFetchRobotWifiTransport,
  forgetRobotWifi,
  readRobotWifiStatus,
  scanRobotWifiNetworks,
  type RobotWifiActionResult,
  type RobotWifiLanTransport,
  type RobotWifiScanResult,
  type RobotWifiStatus,
} from './robotWifiProvisionCore';

type NativeLanRequestModule = {
  lanRequest?: (
    method: 'GET' | 'POST',
    url: string,
    jsonBody: string | null,
    timeoutMs: number | null,
  ) => Promise<{ status: number; body: string }>;
};

const nativeCache = requireOptionalNativeModule<NativeLanRequestModule>('DosoFirmwareCache');

export function createRobotWifiTransport(): RobotWifiLanTransport {
  if (nativeCache?.lanRequest) {
    const lanRequest = nativeCache.lanRequest.bind(nativeCache);
    return (method, url, jsonBody, timeoutMs) => lanRequest(method, url, jsonBody, timeoutMs);
  }
  return createFetchRobotWifiTransport();
}

export function fetchRobotWifiStatus(host: string): Promise<{ status: RobotWifiStatus | null; errorCode: string | null }> {
  return readRobotWifiStatus(host, createRobotWifiTransport());
}

export function scanRobotWifi(host: string): Promise<{ scan: RobotWifiScanResult | null; errorCode: string | null }> {
  return scanRobotWifiNetworks(host, createRobotWifiTransport());
}

export function connectRobotToWifi(
  host: string,
  ssid: string,
  password?: string | null,
): Promise<RobotWifiActionResult> {
  return connectRobotWifi(host, ssid, password, createRobotWifiTransport());
}

export function forgetRobotWifiNetwork(
  host: string,
  ssid: string,
): Promise<RobotWifiActionResult> {
  return forgetRobotWifi(host, ssid, createRobotWifiTransport());
}
