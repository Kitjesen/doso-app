package expo.modules.robotwifi

import android.Manifest
import android.net.LinkAddress
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.RouteInfo
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.ScanResult
import android.net.wifi.WifiInfo
import android.net.wifi.WifiNetworkSpecifier
import android.net.wifi.WifiSsid
import android.os.Build
import android.os.Looper
import android.provider.Settings
import expo.modules.kotlin.Promise
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.ConnectException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketAddress
import java.net.SocketTimeoutException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import javax.net.SocketFactory

private class RecordingPromise : Promise {
  var resolved: Boolean = false
  var value: Any? = null
  var rejected: Boolean = false
  var errorCode: String? = null
  var settleCount: Int = 0

  override fun resolve(value: Any?) {
    settleCount += 1
    resolved = true
    this.value = value
  }

  override fun reject(code: String, message: String, cause: Throwable?) {
    settleCount += 1
    rejected = true
    errorCode = code
  }
}

private fun assertEq(actual: Any?, expected: Any?, label: String) {
  if (actual != expected) {
    error("Assertion failed [$label]: expected=<$expected>, actual=<$actual>")
  }
}

private fun assertTrue(condition: Boolean, label: String) {
  if (!condition) error("Assertion failed [$label]")
}

@Suppress("UNCHECKED_CAST")
private fun invokeCurrentSsid(module: RobotWifiModule): String? {
  val def = module.definition()
  val fn = def.functions["currentSsid"] as () -> String?
  return fn()
}

@Suppress("UNCHECKED_CAST")
private fun invokeScanSsids(module: RobotWifiModule): RecordingPromise {
  val def = module.definition()
  val fn = def.functions["scanSsids"] as (Promise) -> Unit
  return RecordingPromise().also { fn(it) }
}

@Suppress("UNCHECKED_CAST")
private fun invokeJoin(module: RobotWifiModule, ssid: String, passphrase: String? = null): RecordingPromise {
  val def = module.definition()
  val fn = def.functions["joinKnownSsid"] as (String, String?, Promise) -> Unit
  return RecordingPromise().also { fn(ssid, passphrase, it) }
}

@Suppress("UNCHECKED_CAST")
private fun invokeOpenWifiSettings(module: RobotWifiModule): Boolean {
  val def = module.definition()
  val fn = def.functions["openWifiSettings"] as () -> Boolean
  return fn()
}

@Suppress("UNCHECKED_CAST")
private fun invokeRelease(module: RobotWifiModule) {
  val def = module.definition()
  val fn = def.functions["releaseJoinedNetwork"] as () -> Unit
  fn()
}

@Suppress("UNCHECKED_CAST")
private fun invokeCachedSsids(module: RobotWifiModule): Map<String, Any?> {
  val def = module.definition()
  val fn = def.functions["cachedSsids"] as () -> Map<String, Any?>
  return fn()
}

@Suppress("UNCHECKED_CAST")
private fun invokeJoinedHotspotSsid(module: RobotWifiModule): String? {
  val def = module.definition()
  val fn = def.functions["joinedHotspotSsid"] as () -> String?
  return fn()
}

@Suppress("UNCHECKED_CAST")
private fun invokeDiscoverLan(
  module: RobotWifiModule,
  timeoutMs: Int?,
  seedHosts: List<String>? = null,
): RecordingPromise {
  val def = module.definition()
  val fn = def.functions["discoverLanRobots"] as (Int?, List<String>?, Promise) -> Unit
  return RecordingPromise().also { fn(timeoutMs, seedHosts, it) }
}

@Suppress("UNCHECKED_CAST")
private fun invokeStopLan(module: RobotWifiModule) {
  val def = module.definition()
  val fn = def.functions["stopLanDiscovery"] as () -> Unit
  fn()
}

private fun resolvedService(
  name: String,
  host: String?,
  port: Int,
  attrs: Map<String, String> = emptyMap(),
  rawAttrs: Map<String, ByteArray?> = emptyMap(),
  hostAddresses: List<String>? = null,
): NsdServiceInfo {
  return NsdServiceInfo().apply {
    serviceName = name
    serviceType = "_doso-robot._tcp."
    this.port = port
    if (host != null) this.host = InetAddress.getByName(host)
    if (hostAddresses != null) {
      this.hostAddresses = hostAddresses.map { InetAddress.getByName(it) }
    } else if (host != null) {
      this.hostAddresses = listOf(InetAddress.getByName(host))
    }
    for ((k, v) in attrs) setAttribute(k, v)
    for ((k, v) in rawAttrs) setRawAttribute(k, v)
  }
}

private fun testCurrentSsidCellularWithWifiAllNetworks() {
  Looper.main.reset()
  Build.VERSION.SDK_INT = 33
  val module = RobotWifiModule()
  val ctx = module.appContext.reactContext!!
  val cellular = Network("cell-5g")
  val wifiNet = Network("wifi-hotspot")
  ctx.connectivity.activeNetwork = cellular
  ctx.connectivity.allNetworks = arrayOf(cellular, wifiNet)
  ctx.connectivity.capabilitiesByNetwork[cellular] = NetworkCapabilities(setOf(NetworkCapabilities.TRANSPORT_CELLULAR))
  ctx.connectivity.capabilitiesByNetwork[wifiNet] = NetworkCapabilities(
    transports = setOf(NetworkCapabilities.TRANSPORT_WIFI),
    transportInfo = WifiInfo("\"DOSOrobotics\""),
  )
  assertEq(invokeCurrentSsid(module), "DOSOrobotics", "cellular active + wifi in allNetworks")

  // Fallback to wifi.connectionInfo?.ssid when transportInfo is null on Android Q+
  ctx.connectivity.capabilitiesByNetwork[wifiNet] = NetworkCapabilities(
    transports = setOf(NetworkCapabilities.TRANSPORT_WIFI),
    transportInfo = null,
  )
  ctx.wifi.connectionInfo = WifiInfo("\"DOSO-AB12CD\"")
  assertEq(invokeCurrentSsid(module), "DOSO-AB12CD", "null transportInfo falls back to wifi.connectionInfo")

  // Active network null (internetless hotspot without SIM) still resolves via allNetworks
  ctx.connectivity.activeNetwork = null
  ctx.connectivity.allNetworks = arrayOf(wifiNet)
  assertEq(invokeCurrentSsid(module), "DOSO-AB12CD", "null activeNetwork resolves via allNetworks")

  // Cellular only (no Wi-Fi transport anywhere) must return null even if connectionInfo has stale string
  ctx.connectivity.activeNetwork = cellular
  ctx.connectivity.allNetworks = arrayOf(cellular)
  assertEq(invokeCurrentSsid(module), null, "cellular only returns null")

  // Android < Q uses legacy connectionInfo
  Build.VERSION.SDK_INT = 28
  ctx.wifi.connectionInfo = WifiInfo("\"DOSO-LEGACY\"")
  assertEq(invokeCurrentSsid(module), "DOSO-LEGACY", "pre-Q connectionInfo")

  // API 33+ requires ACCESS_FINE_LOCATION + locationEnabled (NEARBY_WIFI_DEVICES alone is insufficient)
  Build.VERSION.SDK_INT = 33
  ctx.connectivity.allNetworks = arrayOf(wifiNet)
  ctx.grantedPermissions.clear()
  ctx.grantedPermissions.add(Manifest.permission.NEARBY_WIFI_DEVICES)
  ctx.location.isLocationEnabled = true
  assertEq(invokeCurrentSsid(module), null, "API 33 with NEARBY_WIFI_DEVICES only returns null")

  // API 33+ with ACCESS_FINE_LOCATION but location off returns null
  ctx.grantedPermissions.add(Manifest.permission.ACCESS_FINE_LOCATION)
  ctx.location.isLocationEnabled = false
  assertEq(invokeCurrentSsid(module), null, "API 33 with location off returns null")

  // API 33+ with ACCESS_FINE_LOCATION + location on succeeds even without NEARBY_WIFI_DEVICES
  ctx.grantedPermissions.clear()
  ctx.grantedPermissions.add(Manifest.permission.ACCESS_FINE_LOCATION)
  ctx.location.isLocationEnabled = true
  assertEq(invokeCurrentSsid(module), "DOSO-LEGACY", "API 33 with fine location + location on returns SSID")
  println("PASS: currentSsid-multi-network-and-fallback")
}

@Suppress("UNCHECKED_CAST")
private fun testBackwardsCompatibilityScanAndJoin() {
  Looper.main.reset()
  Build.VERSION.SDK_INT = 33
  val module = RobotWifiModule()
  val ctx = module.appContext.reactContext!!
  ctx.wifi.scanResults = listOf(
    ScanResult(wifiSsid = WifiSsid("\"DOSOrobotics\""), capabilities = "[WPA2-PSK-CCMP][ESS]"),
    ScanResult(wifiSsid = WifiSsid("\"DOSO-001\""), capabilities = "[ESS]"),
    ScanResult(wifiSsid = WifiSsid("<unknown ssid>"), capabilities = "[WPA2-PSK-CCMP][ESS]"),
  )
  assertTrue(module.definition().events.contains("onLanRobotFound"), "declares onLanRobotFound event")
  val cachedBeforeScan = invokeCachedSsids(module)
  assertEq(cachedBeforeScan["ssids"], listOf("DOSOrobotics", "DOSO-001"), "cachedSsids returns cached names")
  assertEq(cachedBeforeScan["securedSsids"], listOf("DOSOrobotics"), "cachedSsids detects WPA2 secured SSIDs")
  assertEq(cachedBeforeScan["throttled"], true, "cachedSsids marks throttled")

  ctx.wifi.startScanResult = false // immediate throttled delivery
  val scanPromise = invokeScanSsids(module)
  assertTrue(scanPromise.resolved, "scanSsids resolved")
  val scanMap = scanPromise.value as Map<String, Any?>
  assertEq(scanMap["ssids"], listOf("DOSOrobotics", "DOSO-001"), "scanSsids names")
  assertEq(scanMap["securedSsids"], listOf("DOSOrobotics"), "scanSsids securedSsids")
  assertEq(scanMap["throttled"], true, "scanSsids throttled")

  // joinKnownSsid returns "already" when currentSsid matches even while 5G is activeNetwork
  val cellular = Network("cell-5g")
  val wifiNet = Network("wifi-ap")
  ctx.connectivity.activeNetwork = cellular
  ctx.connectivity.allNetworks = arrayOf(cellular, wifiNet)
  ctx.connectivity.capabilitiesByNetwork[cellular] = NetworkCapabilities(setOf(NetworkCapabilities.TRANSPORT_CELLULAR))
  ctx.connectivity.capabilitiesByNetwork[wifiNet] = NetworkCapabilities(
    setOf(NetworkCapabilities.TRANSPORT_WIFI),
    WifiInfo("\"DOSOrobotics\""),
  )
  val alreadyPromise = invokeJoin(module, "DOSOrobotics", "dosorobotics")
  assertEq(alreadyPromise.value, "already", "join already over 5G+wifi")
  assertEq(ctx.connectivity.boundNetwork, null, "already-joined OS Wi-Fi does not hijack process binding")

  // Invalid short WPA2 passphrase rejected cleanly
  val shortPassPromise = invokeJoin(module, "DOSO-NEW01", "12345")
  assertTrue(shortPassPromise.rejected && shortPassPromise.errorCode == "invalid_passphrase", "short WPA2 passphrase rejected")

  // Join WPA2-secured hotspot passes passphrase to WifiNetworkSpecifier
  assertEq(invokeJoinedHotspotSsid(module), null, "joinedHotspotSsid null before join")
  val joinWpaPromise = invokeJoin(module, "DOSO-NEW01", "dosorobotics")
  val wpaSpec = ctx.connectivity.lastRequest?.specifier as? WifiNetworkSpecifier
  assertEq(wpaSpec?.ssid, "DOSO-NEW01", "WPA2 specifier SSID")
  assertEq(wpaSpec?.wpa2Passphrase, "dosorobotics", "WPA2 specifier passphrase set")
  val ipv4Props = LinkProperties(linkAddresses = listOf(LinkAddress(InetAddress.getByName("192.168.50.6"), 28)))
  val joinedNet = Network("joined-ap")
  ctx.connectivity.linkPropertiesByNetwork[joinedNet] = ipv4Props
  ctx.connectivity.lastCallback!!.onAvailable(joinedNet)
  assertEq(joinWpaPromise.value, "joined", "WPA2 join succeeded")
  assertEq(ctx.connectivity.boundNetwork, joinedNet, "process bound to joined network")
  assertEq(invokeJoinedHotspotSsid(module), "DOSO-NEW01", "joinedHotspotSsid tracks bound hotspot")
  // Calling join again on already-bound hotspot returns "already" even when location is off
  ctx.location.isLocationEnabled = false
  val boundAlready = invokeJoin(module, "DOSO-NEW01", "dosorobotics")
  assertEq(boundAlready.value, "already", "already-bound hotspot resolves already without location")
  ctx.location.isLocationEnabled = true
  invokeRelease(module)
  assertEq(ctx.connectivity.boundNetwork, null, "process unbound on release")
  assertEq(invokeJoinedHotspotSsid(module), null, "joinedHotspotSsid cleared on release")
  assertEq(ctx.connectivity.unregisteredCallbacks, 1, "callback unregistered on release")

  // Transient outdoor RF fade: onLost unbinds without immediately unregistering the NetworkCallback,
  // and onAvailable within the grace window cancels release and re-binds the new network.
  Looper.main.reset()
  val outdoorPromise = invokeJoin(module, "DOSO-OUTDOOR", "dosorobotics")
  val outdoorCallback = ctx.connectivity.lastCallback!!
  val net1 = Network("outdoor-net-1")
  val net2 = Network("outdoor-net-2")
  val staleNet = Network("outdoor-stale")
  ctx.connectivity.linkPropertiesByNetwork[net1] = ipv4Props
  ctx.connectivity.linkPropertiesByNetwork[net2] = ipv4Props
  outdoorCallback.onAvailable(net1)
  assertEq(outdoorPromise.value, "joined", "outdoor join succeeded")
  assertEq(ctx.connectivity.boundNetwork, net1, "bound to net1")
  val unregisteredBeforeFade = ctx.connectivity.unregisteredCallbacks
  outdoorCallback.onLost(staleNet)
  assertEq(ctx.connectivity.boundNetwork, net1, "stale network loss ignored")
  outdoorCallback.onLost(net1)
  assertEq(ctx.connectivity.boundNetwork, null, "process unbound during RF fade")
  assertEq(invokeJoinedHotspotSsid(module), null, "joinedHotspotSsid cleared while unbound")
  assertEq(ctx.connectivity.unregisteredCallbacks, unregisteredBeforeFade, "callback kept alive during grace window")
  assertEq(Looper.main.delayedTasks.size, 1, "grace release scheduled")
  assertEq(Looper.main.delayedTasks.single().delayMs, 20_000L, "20s grace window scheduled")
  // Duplicate onLost does not stack extra timers
  outdoorCallback.onLost(net1)
  assertEq(Looper.main.delayedTasks.size, 1, "duplicate onLost keeps single grace timer")
  // Re-association within grace window cancels timer and re-binds to net2
  outdoorCallback.onAvailable(net2)
  assertEq(Looper.main.delayedTasks.size, 0, "onAvailable cancels pending grace release")
  assertEq(ctx.connectivity.boundNetwork, net2, "process re-bound to net2")
  assertEq(invokeJoinedHotspotSsid(module), "DOSO-OUTDOOR", "joinedHotspotSsid restored on recovery")
  assertEq(ctx.connectivity.unregisteredCallbacks, unregisteredBeforeFade, "callback still registered after recovery")
  // Stale onLost for net1 after net2 took over must be ignored
  outdoorCallback.onLost(net1)
  assertEq(ctx.connectivity.boundNetwork, net2, "stale net1 loss ignored after net2 re-bind")
  // Sustained loss past grace window releases callback cleanly
  outdoorCallback.onLost(net2)
  assertEq(Looper.main.delayedTasks.size, 1, "sustained loss schedules grace release")
  assertTrue(Looper.main.runNextDelayed(), "grace timer fired")
  assertEq(ctx.connectivity.unregisteredCallbacks, unregisteredBeforeFade + 1, "callback unregistered after grace expires")
  assertEq(invokeJoinedHotspotSsid(module), null, "joinedHotspotSsid null after grace expiry")

  // Open hotspot (null passphrase) omits WPA2 passphrase on WifiNetworkSpecifier
  val joinOpenPromise = invokeJoin(module, "DOSO-OPEN", null)
  val openSpec = ctx.connectivity.lastRequest?.specifier as? WifiNetworkSpecifier
  assertEq(openSpec?.ssid, "DOSO-OPEN", "open specifier SSID")
  assertEq(openSpec?.wpa2Passphrase, null, "open specifier has no passphrase")
  val openNet = Network("open-ap")
  ctx.connectivity.linkPropertiesByNetwork[openNet] = ipv4Props
  ctx.connectivity.lastCallback!!.onAvailable(openNet)
  assertEq(joinOpenPromise.value, "joined", "open join succeeded")
  invokeRelease(module)

  // DHCP race protection: null LinkProperties or empty linkAddresses waits for IPv4 before resolving joined
  Looper.main.reset()
  val nullPropsNet = Network("dhcp-null-ap")
  val joinNullPropsPromise = invokeJoin(module, "DOSO-DHCP-NULL", "dosorobotics")
  ctx.connectivity.lastCallback!!.onAvailable(nullPropsNet)
  assertEq(joinNullPropsPromise.resolved, false, "null LinkProperties waits for DHCP IPv4 before resolving joined")
  assertEq(ctx.connectivity.boundNetwork, null, "does not bind process before DHCP IPv4 arrives")
  ctx.connectivity.lastCallback!!.onLinkPropertiesChanged(nullPropsNet, ipv4Props)
  assertEq(joinNullPropsPromise.value, "joined", "resolves joined once IPv4 arrives after null LinkProperties")
  assertEq(ctx.connectivity.boundNetwork, nullPropsNet, "binds process once IPv4 arrives")
  invokeRelease(module)

  // DHCP timeout without usable IPv4 fails closed with join_failed and releases network callback
  Looper.main.reset()
  val noDhcpNet = Network("dhcp-timeout-ap")
  ctx.connectivity.linkPropertiesByNetwork[noDhcpNet] = LinkProperties(linkAddresses = emptyList())
  val unregBeforeDhcpTimeout = ctx.connectivity.unregisteredCallbacks
  val joinTimeoutPromise = invokeJoin(module, "DOSO-DHCP-FAIL", "dosorobotics")
  ctx.connectivity.lastCallback!!.onAvailable(noDhcpNet)
  assertEq(joinTimeoutPromise.resolved, false, "waits before DHCP timeout")
  assertTrue(Looper.main.runNextDelayed(), "DHCP timeout task fired")
  assertEq(joinTimeoutPromise.rejected, true, "DHCP timeout without IPv4 rejects instead of falsely resolving joined")
  assertEq(joinTimeoutPromise.errorCode, "join_failed", "DHCP timeout rejects with join_failed")
  assertEq(ctx.connectivity.boundNetwork, null, "DHCP timeout leaves process unbound")
  assertEq(ctx.connectivity.unregisteredCallbacks, unregBeforeDhcpTimeout + 1, "DHCP timeout unregisters callback")

  // DHCP race protection: empty LinkProperties resolved by onLinkPropertiesChanged
  Looper.main.reset()
  val dhcpNet = Network("dhcp-ap")
  ctx.connectivity.linkPropertiesByNetwork[dhcpNet] = LinkProperties(linkAddresses = emptyList())
  val joinDhcpPromise = invokeJoin(module, "DOSO-DHCP", "dosorobotics")
  ctx.connectivity.lastCallback!!.onAvailable(dhcpNet)
  assertEq(joinDhcpPromise.resolved, false, "waits for DHCP IPv4 before resolving joined")
  ctx.connectivity.lastCallback!!.onLinkPropertiesChanged(dhcpNet, ipv4Props)
  assertEq(joinDhcpPromise.value, "joined", "resolves joined once DHCP IPv4 arrives")
  invokeRelease(module)

  // openWifiSettings uses Settings.Panel.ACTION_WIFI on Q+ and falls back to ACTION_WIFI_SETTINGS
  assertEq(invokeOpenWifiSettings(module), true, "openWifiSettings returns true")
  assertEq(ctx.startedIntents.last().action, Settings.Panel.ACTION_WIFI, "Q+ opens Wi-Fi panel")
  ctx.failStartActivityActions.add(Settings.Panel.ACTION_WIFI)
  assertEq(invokeOpenWifiSettings(module), true, "openWifiSettings falls back cleanly")
  assertEq(ctx.startedIntents.last().action, Settings.ACTION_WIFI_SETTINGS, "fallback opens WIFI_SETTINGS")
  ctx.failStartActivityActions.clear()
  // API 33+ scanSsids gates on ACCESS_FINE_LOCATION + locationEnabled while discoverLanRobots stays location-free
  ctx.grantedPermissions.clear()
  ctx.grantedPermissions.add(Manifest.permission.NEARBY_WIFI_DEVICES)
  ctx.location.isLocationEnabled = true
  val deniedCached = invokeCachedSsids(module)
  assertEq(deniedCached["ssids"], emptyList<String>(), "cachedSsids returns empty without throwing when permission denied")
  val deniedScan = invokeScanSsids(module)
  assertTrue(deniedScan.rejected && deniedScan.errorCode == "permission_denied", "API 33 scanSsids requires ACCESS_FINE_LOCATION")

  ctx.grantedPermissions.add(Manifest.permission.ACCESS_FINE_LOCATION)
  ctx.location.isLocationEnabled = false
  val locOffScan = invokeScanSsids(module)
  assertTrue(locOffScan.rejected && locOffScan.errorCode == "location_off", "API 33 scanSsids requires locationEnabled")

  // LAN discovery MUST still succeed on API 33+ without ACCESS_FINE_LOCATION and with location off
  ctx.grantedPermissions.clear()
  ctx.location.isLocationEnabled = false
  val lanPromise = invokeDiscoverLan(module, 2000)
  assertEq(ctx.wifi.createdMulticastLocks.single().isHeld, true, "discoverLanRobots runs location-free on API 33")
  invokeStopLan(module)
  assertTrue(lanPromise.resolved, "discoverLanRobots resolves location-free on API 33")

  ctx.grantedPermissions.add(Manifest.permission.ACCESS_FINE_LOCATION)
  ctx.location.isLocationEnabled = true
  println("PASS: existing-wifi-functions-backwards-compatible")
}

@Suppress("UNCHECKED_CAST")
private fun testLanDiscoverySerializedResolveValidationTxtAndDedup() {
  Looper.main.reset()
  Build.VERSION.SDK_INT = 33
  val module = RobotWifiModule()
  val ctx = module.appContext.reactContext!!
  val nsd = ctx.nsd!!

  // Test timeout clamping: null -> 5000ms
  val promise = invokeDiscoverLan(module, null)
  assertEq(nsd.lastServiceType, "_doso-robot._tcp.", "service type matches contract")
  assertEq(nsd.lastProtocol, NsdManager.PROTOCOL_DNS_SD, "protocol is DNS_SD")
  assertEq(Looper.main.recordedDelays.last(), 5000L, "default timeout 5000ms")

  val lock = ctx.wifi.createdMulticastLocks.single()
  assertEq(lock.refCountedFlag, false, "MulticastLock setReferenceCounted(false)")
  assertEq(lock.isHeld, true, "MulticastLock held during discovery")

  val listener = nsd.activeDiscoveryListener!!
  // Burst 6 services simultaneously while first resolve is still in flight
  val foundNames = listOf(
    "DOSO-THUNDER-001",
    "DOSO-THUNDER-001-DUP",
    "DOSO-PUBLIC-BAD",
    "DOSO-LOOPBACK-BAD",
    "DOSO-172-EDGE-OK",
    "DOSO-10-TXT-BOUND",
  )
  for (name in foundNames) {
    listener.onServiceFound(NsdServiceInfo().apply {
      serviceName = name
      serviceType = "_doso-robot._tcp" // without trailing dot!
    })
  }
  // Unrelated service type must be ignored
  listener.onServiceFound(NsdServiceInfo().apply {
    serviceName = "printer"
    serviceType = "_ipp._tcp."
  })

  // Only 1 resolve must be active right now!
  assertEq(nsd.currentConcurrentResolves, 1, "exactly one resolve in flight")
  assertEq(nsd.activeResolveCall?.info?.serviceName, "DOSO-THUNDER-001", "first service resolving")

  // 1. First resolve: minimal metadata for 192.168.66.64:13145
  nsd.completeActiveResolve(resolvedService(
    name = "DOSO-THUNDER-001",
    host = "192.168.66.64",
    port = 13145,
    attrs = mapOf("v" to "1"),
  ))
  assertEq(nsd.activeResolveCall?.info?.serviceName, "DOSO-THUNDER-001-DUP", "second service queued next")

  // 2. Duplicate host:port with full TXT records should win over sparser entry (and dedupe!)
  nsd.completeActiveResolve(resolvedService(
    name = "DOSO-THUNDER-001",
    host = "192.168.66.64",
    port = 13145,
    attrs = mapOf(
      "v" to "1",
      "id" to "  THUNDER-DEV-001\r\n",
      "name" to "DOSO-THUNDER-001\u0000",
      "ap" to "DOSOrobotics",
      "vport" to "5050",
      "transport" to "lan-dev",
    ),
  ))

  // 3. Public IP 8.8.8.8 must be rejected
  nsd.completeActiveResolve(resolvedService(
    name = "DOSO-PUBLIC-BAD",
    host = "8.8.8.8",
    port = 13145,
    attrs = mapOf("id" to "BAD-PUBLIC"),
  ))

  // 4. Loopback 127.0.0.1, boundary non-RFC1918, and invalid ports must be rejected
  nsd.completeActiveResolve(resolvedService(
    name = "DOSO-LOOPBACK-BAD",
    host = "127.0.0.1",
    port = 13145,
    attrs = mapOf("id" to "BAD-LOOP"),
  ))
  for (bad in listOf(
    resolvedService("BAD-172-LOW", "172.15.255.255", 13145),
    resolvedService("BAD-172-HIGH", "172.32.0.0", 13145),
    resolvedService("BAD-PORT-ZERO", "192.168.50.1", 0),
    resolvedService("BAD-PORT-HIGH", "192.168.50.1", 65536),
  )) {
    listener.onServiceFound(NsdServiceInfo().apply {
      serviceName = bad.serviceName
      serviceType = "_doso-robot._tcp."
    })
  }

  // 5. Simulate FAILURE_ALREADY_ACTIVE once on 5th service, then succeed after retry delay
  assertEq(nsd.activeResolveCall?.info?.serviceName, "DOSO-172-EDGE-OK", "5th service resolving")
  nsd.failActiveResolve(NsdManager.FAILURE_ALREADY_ACTIVE)
  assertEq(nsd.activeResolveCall, null, "waiting for retry delay")
  // Pop retry runnable (2nd delayed task after session timeout)
  val retryTask = Looper.main.delayedTasks.removeAt(1)
  assertEq(retryTask.delayMs, 150L, "retry delay 150ms")
  retryTask.runnable.run()
  assertEq(nsd.activeResolveCall?.info?.serviceName, "DOSO-172-EDGE-OK", "5th service retried")
  nsd.completeActiveResolve(resolvedService(
    name = "DOSO-172-EDGE-OK",
    host = "172.16.0.9",
    port = 13145,
    attrs = mapOf("id" to "EDGE-172", "vport" to "70000"), // invalid vport -> null
  ))

  // 6. 10.x RFC1918 + >64 char TXT truncation + invalid UTF-8 bytes
  val longName = "A".repeat(90)
  val invalidUtf8 = byteArrayOf(0x44, 0x4F, 0xFF.toByte(), 0xFE.toByte(), 0x53, 0x4F) // "DO" + invalid + "SO"
  nsd.completeActiveResolve(resolvedService(
    name = "DOSO-10-TXT-BOUND",
    host = "10.0.0.5",
    port = 13145,
    attrs = mapOf("name" to "  $longName  ", "vport" to "5050"),
    rawAttrs = mapOf("id" to invalidUtf8),
  ))

  // Complete the 4 boundary invalid services (172.15, 172.32, port 0, port 65536) and ensure all rejected
  for (bad in listOf(
    resolvedService("BAD-172-LOW", "172.15.255.255", 13145),
    resolvedService("BAD-172-HIGH", "172.32.0.0", 13145),
    resolvedService("BAD-PORT-ZERO", "192.168.50.1", 0),
    resolvedService("BAD-PORT-HIGH", "192.168.50.1", 65536),
  )) {
    assertEq(nsd.activeResolveCall?.info?.serviceName, bad.serviceName, "boundary resolve ${bad.serviceName}")
    nsd.completeActiveResolve(bad)
  }

  assertEq(nsd.maxConcurrentResolves, 1, "NEVER ran concurrent resolveService on API < 34")
  assertEq(nsd.alreadyActiveFailures, 0, "stub never saw concurrent FAILURE_ALREADY_ACTIVE")

  // Fire discovery timeout
  assertTrue(Looper.main.runNextDelayed(), "timeout runnable fired")
  assertEq(lock.isHeld, false, "MulticastLock released on timeout")
  assertEq(nsd.stopDiscoveryCalls, 1, "stopServiceDiscovery called once")
  assertTrue(promise.resolved && promise.settleCount == 1, "promise resolved exactly once")

  val result = promise.value as Map<String, Any?>
  assertEq(result["timedOut"], true, "timedOut is true on timeout")
  val robots = result["robots"] as List<Map<String, Any?>>
  assertEq(robots.size, 3, "deduped & RFC1918-filtered robots count")

  val r0 = robots[0]
  assertEq(r0["host"], "192.168.66.64", "r0 host")
  assertEq(r0["port"], 13145, "r0 port")
  assertEq(r0["serviceName"], "DOSO-THUNDER-001", "r0 serviceName")
  assertEq(r0["robotId"], "THUNDER-DEV-001", "r0 robotId sanitized")
  assertEq(r0["displayName"], "DOSO-THUNDER-001", "r0 displayName sanitized")
  assertEq(r0["apSsid"], "DOSOrobotics", "r0 apSsid")
  assertEq(r0["videoPort"], 5050, "r0 videoPort")
  assertEq(r0["transport"], "lan-dev", "r0 transport")

  val r1 = robots[1]
  assertEq(r1["host"], "172.16.0.9", "r1 host")
  assertEq(r1["videoPort"], null, "r1 out-of-range vport becomes null")

  val r2 = robots[2]
  assertEq(r2["host"], "10.0.0.5", "r2 host")
  assertEq((r2["displayName"] as String).length, 64, "r2 displayName bounded to 64 chars")
  assertEq(r2["robotId"], "DOSO", "r2 invalid UTF-8 stripped cleanly")

  println("PASS: lan-discovery-serialized-resolve-rfc1918-txt-dedup")
}

@Suppress("UNCHECKED_CAST")
private fun testLanDiscoveryApi34AndIpv6MixedAndClamping() {
  Looper.main.reset()
  Build.VERSION.SDK_INT = 34
  val module = RobotWifiModule()
  val ctx = module.appContext.reactContext!!
  val nsd = ctx.nsd!!

  // Clamping: 200ms -> 1500ms
  val pLow = invokeDiscoverLan(module, 200)
  assertEq(Looper.main.recordedDelays.last(), 1500L, "min clamp 1500ms")

  val listener = nsd.activeDiscoveryListener!!
  listener.onServiceFound(NsdServiceInfo().apply {
    serviceName = "DOSO-API34"
    serviceType = "_doso-robot._tcp."
  })
  assertEq(nsd.resolveCallsTotal, 0, "API 34+ does not call deprecated resolveService")
  assertEq(nsd.registeredInfoCallbacks.size, 1, "API 34+ registers ServiceInfoCallback")

  val cb = nsd.registeredInfoCallbacks.single().callback
  // First update has IPv6 link-local + non-RFC1918 IPv4 -> must ignore
  cb.onServiceUpdated(resolvedService(
    name = "DOSO-API34",
    host = "fe80::1",
    port = 13145,
    hostAddresses = listOf("fe80::1", "169.254.10.2", "172.32.0.1"),
  ))
  // Second update has IPv6 + valid RFC1918 IPv4 -> picks RFC1918 IPv4!
  cb.onServiceUpdated(resolvedService(
    name = "DOSO-API34",
    host = "fe80::1",
    port = 13145,
    hostAddresses = listOf("fe80::1", "192.168.66.64"),
    attrs = mapOf("v" to "1", "id" to "THUNDER-DEV-001", "name" to "DOSO-THUNDER-001", "ap" to "DOSOrobotics", "vport" to "5050", "transport" to "lan-dev"),
  ))

  // Stop early via stopLanDiscovery
  invokeStopLan(module)
  assertEq(ctx.wifi.createdMulticastLocks.single().isHeld, false, "lock released on stopLanDiscovery")
  assertEq(nsd.unregisteredInfoCallbacks.size, 1, "API 34+ callback unregistered on stop")
  assertEq(Looper.main.delayedTasks.size, 0, "timeout cancelled on stop")
  assertTrue(pLow.resolved, "pLow resolved on stop")
  val res = pLow.value as Map<String, Any?>
  assertEq(res["timedOut"], false, "timedOut false on stopLanDiscovery")
  val robots = res["robots"] as List<Map<String, Any?>>
  assertEq(robots.size, 1, "one valid robot from mixed IPv6/IPv4 hostAddresses")
  assertEq(robots[0]["host"], "192.168.66.64", "picked IPv4 from hostAddresses")

  // Late callback after stop must not crash or mutate
  cb.onServiceUpdated(resolvedService(name = "LATE", host = "192.168.66.99", port = 13145))

  // Clamping: 99999ms -> 6000ms
  val pHigh = invokeDiscoverLan(module, 99999)
  assertEq(Looper.main.recordedDelays.last(), 8000L, "max clamp 8000ms")
  invokeStopLan(module)
  assertTrue(pHigh.resolved, "pHigh resolved cleanly")
  // Calling stopLanDiscovery when idle is a clean no-op
  invokeStopLan(module)
  println("PASS: lan-discovery-api34-mixed-ipv6-clamping-stop")
}

private fun testLanDiscoveryErrorPathsAndOnDestroyLockRelease() {
  // 1. Wi-Fi off
  Looper.main.reset()
  Build.VERSION.SDK_INT = 33
  run {
    val module = RobotWifiModule()
    val ctx = module.appContext.reactContext!!
    ctx.wifi.isWifiEnabled = false
    val p = invokeDiscoverLan(module, 3000)
    assertTrue(p.rejected && p.errorCode == "wifi_off", "wifi_off rejected")
    assertEq(ctx.wifi.createdMulticastLocks.size, 0, "no MulticastLock acquired when wifi_off")
  }

  // 2. NsdManager unavailable (null)
  run {
    val module = RobotWifiModule()
    val ctx = module.appContext.reactContext!!
    ctx.nsd = null
    val p = invokeDiscoverLan(module, 3000)
    assertTrue(p.rejected && p.errorCode == "discovery_failed", "null NsdManager -> discovery_failed")
    assertEq(ctx.wifi.createdMulticastLocks.size, 0, "no MulticastLock acquired when NsdManager null")
  }

  // 3. MulticastLock acquire SecurityException
  run {
    val module = RobotWifiModule()
    val ctx = module.appContext.reactContext!!
    ctx.wifi.throwOnMulticastAcquire = SecurityException("no CHANGE_WIFI_MULTICAST_STATE")
    val p = invokeDiscoverLan(module, 3000)
    assertTrue(p.rejected && p.errorCode == "permission_denied", "SecurityException -> permission_denied")
    assertEq(ctx.wifi.createdMulticastLocks.single().isHeld, false, "lock not held on acquire failure")
  }

  // 4. discoverServices throws synchronously -> MulticastLock MUST be released
  run {
    val module = RobotWifiModule()
    val ctx = module.appContext.reactContext!!
    ctx.nsd!!.discoverError = IllegalStateException("nsd daemon down")
    val p = invokeDiscoverLan(module, 3000)
    assertTrue(p.rejected && p.errorCode == "discovery_failed", "discoverServices error -> discovery_failed")
    assertEq(ctx.wifi.createdMulticastLocks.single().isHeld, false, "lock released on sync discoverServices error")
  }

  // 5. onStartDiscoveryFailed asynchronously -> MulticastLock MUST be released
  run {
    val module = RobotWifiModule()
    val ctx = module.appContext.reactContext!!
    val p = invokeDiscoverLan(module, 3000)
    val lock = ctx.wifi.createdMulticastLocks.single()
    assertEq(lock.isHeld, true, "lock held before async failure")
    ctx.nsd!!.activeDiscoveryListener!!.onStartDiscoveryFailed("_doso-robot._tcp.", NsdManager.FAILURE_INTERNAL_ERROR)
    assertTrue(p.rejected && p.errorCode == "discovery_failed", "async start failure -> discovery_failed")
    assertEq(lock.isHeld, false, "lock released on async start failure")
    assertEq(Looper.main.delayedTasks.size, 0, "timeout cancelled on async start failure")
  }

  // 6. OnDestroy while discovery is active (API 34) -> releases MulticastLock, unregisters callbacks, stops discovery
  run {
    Looper.main.reset()
    Build.VERSION.SDK_INT = 34
    val module = RobotWifiModule()
    val ctx = module.appContext.reactContext!!
    val nsd = ctx.nsd!!
    val def = module.definition()
    @Suppress("UNCHECKED_CAST")
    val discoverFn = def.functions["discoverLanRobots"] as (Int?, List<String>?, Promise) -> Unit
    val p = RecordingPromise()
    discoverFn(3000, null, p)
    nsd.activeDiscoveryListener!!.onServiceFound(NsdServiceInfo().apply {
      serviceName = "DOSO-DESTROY"
      serviceType = "_doso-robot._tcp."
    })
    val lock = ctx.wifi.createdMulticastLocks.single()
    assertEq(lock.isHeld, true, "lock held before OnDestroy")
    def.destroy!!.invoke()
    assertEq(lock.isHeld, false, "lock released in OnDestroy")
    assertEq(nsd.stopDiscoveryCalls, 1, "stopServiceDiscovery called in OnDestroy")
    assertEq(nsd.unregisteredInfoCallbacks.size, 1, "callbacks unregistered in OnDestroy")
    assertEq(Looper.main.delayedTasks.size, 0, "timeout cancelled in OnDestroy")
    assertEq(p.settleCount, 0, "does not deliver promise to destroyed ReactContext")
  }

  // 7. Overlapping discoverLanRobots stops previous session and releases first lock cleanly
  run {
    Looper.main.reset()
    Build.VERSION.SDK_INT = 33
    val module = RobotWifiModule()
    val ctx = module.appContext.reactContext!!
    val p1 = invokeDiscoverLan(module, 3000)
    val lock1 = ctx.wifi.createdMulticastLocks[0]
    assertEq(lock1.isHeld, true, "lock1 held")
    val p2 = invokeDiscoverLan(module, 2000)
    val lock2 = ctx.wifi.createdMulticastLocks[1]
    assertEq(lock1.isHeld, false, "lock1 released when superseded")
    assertTrue(p1.resolved, "p1 resolved cleanly when superseded")
    assertEq(lock2.isHeld, true, "lock2 held")
    invokeStopLan(module)
    assertEq(lock2.isHeld, false, "lock2 released")
    assertTrue(p2.resolved, "p2 resolved")
  }

  println("PASS: lan-discovery-errors-and-ondestroy-lock-release")
}

private class StubTcpServer(
  private val httpHandler: ((String) -> Pair<Int, String>)? = null,
) : AutoCloseable {
  private val server = ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
  val port: Int = server.localPort
  @Volatile private var closed = false
  private val acceptThread = Thread({
    while (!closed) {
      val client = try {
        server.accept()
      } catch (_: Throwable) {
        break
      }
      Thread({
        client.use { socket ->
          val handler = httpHandler ?: return@use
          try {
            socket.soTimeout = 1000
            val reader = BufferedReader(InputStreamReader(socket.getInputStream(), Charsets.ISO_8859_1))
            val requestLine = reader.readLine() ?: return@use
            val path = requestLine.split(" ").getOrNull(1) ?: "/"
            while (true) {
              val line = reader.readLine() ?: break
              if (line.isEmpty()) break
            }
            val (status, body) = handler(path)
            val bodyBytes = body.toByteArray(Charsets.UTF_8)
            val reason = when (status) {
              200 -> "OK"
              503 -> "Service Unavailable"
              404 -> "Not Found"
              else -> "Status"
            }
            val headers = "HTTP/1.1 $status $reason\r\n" +
              "Content-Type: application/json\r\n" +
              "Content-Length: ${bodyBytes.size}\r\n" +
              "Connection: close\r\n\r\n"
            val out = socket.getOutputStream()
            out.write(headers.toByteArray(Charsets.ISO_8859_1))
            out.write(bodyBytes)
            out.flush()
          } catch (_: Throwable) {
          }
        }
      }, "stub-tcp-conn").apply { isDaemon = true }.start()
    }
  }, "stub-tcp-accept").apply { isDaemon = true }

  init {
    acceptThread.start()
  }

  override fun close() {
    closed = true
    try { server.close() } catch (_: Throwable) {}
  }
}

private class RoutingSocketFactory(
  private val routes: Map<Pair<String, Int>, Int>,
  private val refusedHosts: Set<String> = emptySet(),
) : SocketFactory() {
  val requestedTargets = CopyOnWriteArrayList<Pair<String, Int>>()
  val createSocketCalls = AtomicInteger(0)

  override fun createSocket(): Socket {
    createSocketCalls.incrementAndGet()
    return object : Socket() {
      override fun connect(endpoint: SocketAddress, timeout: Int) {
        val isa = endpoint as InetSocketAddress
        val host = isa.address?.hostAddress ?: isa.hostString
        val port = isa.port
        requestedTargets.add(host to port)
        val localPort = routes[host to port]
        if (localPort != null) {
          super.connect(InetSocketAddress("127.0.0.1", localPort), timeout)
        } else if (host in refusedHosts) {
          throw ConnectException("stub refused $host:$port")
        } else {
          throw SocketTimeoutException("stub unreachable $host:$port")
        }
      }
    }
  }

  override fun createSocket(host: String?, port: Int): Socket = throw UnsupportedOperationException()
  override fun createSocket(host: String?, port: Int, localHost: InetAddress?, localPort: Int): Socket = throw UnsupportedOperationException()
  override fun createSocket(host: InetAddress?, port: Int): Socket = throw UnsupportedOperationException()
  override fun createSocket(address: InetAddress?, port: Int, localAddress: InetAddress?, localPort: Int): Socket = throw UnsupportedOperationException()
}

private fun waitForCondition(timeoutMs: Long = 3000L, label: String, predicate: () -> Boolean) {
  val deadline = System.currentTimeMillis() + timeoutMs
  while (System.currentTimeMillis() < deadline) {
    val satisfied = try {
      predicate()
    } catch (_: ConcurrentModificationException) {
      false
    }
    if (satisfied) return
    Thread.sleep(10)
  }
  error("Timed out waiting for [$label]")
}

@Suppress("UNCHECKED_CAST")
private fun testLanWifiSelectionVpnFilterAndSubnetPrefix() {
  Looper.main.reset()
  Build.VERSION.SDK_INT = 33
  val module = RobotWifiModule()

  // Prefix /28 -> 14 usable IPs minus self (.5) = 13 targets (.1..14 excluding .5)
  val slash28 = module.buildSubnetTargets("192.168.50.5", 28)
  assertEq(slash28.size, 13, "/28 target count")
  assertTrue(slash28.contains("192.168.50.1"), "/28 contains .1")
  assertTrue(slash28.contains("192.168.50.14"), "/28 contains .14")
  assertTrue(!slash28.contains("192.168.50.0"), "/28 excludes network address")
  assertTrue(!slash28.contains("192.168.50.5"), "/28 excludes self IP")
  assertTrue(!slash28.contains("192.168.50.15"), "/28 excludes broadcast")

  // Prefix /24 -> 253 targets; prefix /16 -> clamped to /24 (253 targets)
  assertEq(module.buildSubnetTargets("192.168.66.10", 24).size, 253, "/24 target count")
  assertEq(module.buildSubnetTargets("10.0.0.5", 16).size, 253, "/16 clamped to /24 target count")

  // VPN filter + prefer unvalidated hotspot Wi-Fi over validated internet Wi-Fi
  StubTcpServer().use { apBrainstem ->
    val ctx = module.appContext.reactContext!!
    val trapFactory = RoutingSocketFactory(emptyMap())
    val hotspotFactory = RoutingSocketFactory(
      routes = mapOf(("192.168.50.1" to 13145) to apBrainstem.port),
    )
    val vpnWifi = Network("vpn-wifi", trapFactory)
    val validatedWifi = Network("validated-wifi", trapFactory)
    val hotspotWifi = Network("hotspot-wifi", hotspotFactory)

    ctx.connectivity.activeNetwork = vpnWifi
    ctx.connectivity.allNetworks = arrayOf(vpnWifi, validatedWifi, hotspotWifi)
    ctx.connectivity.capabilitiesByNetwork[vpnWifi] = NetworkCapabilities(
      transports = setOf(NetworkCapabilities.TRANSPORT_WIFI, NetworkCapabilities.TRANSPORT_VPN),
    )
    ctx.connectivity.capabilitiesByNetwork[validatedWifi] = NetworkCapabilities(
      transports = setOf(NetworkCapabilities.TRANSPORT_WIFI),
      capabilities = setOf(NetworkCapabilities.NET_CAPABILITY_INTERNET, NetworkCapabilities.NET_CAPABILITY_VALIDATED),
    )
    ctx.connectivity.capabilitiesByNetwork[hotspotWifi] = NetworkCapabilities(
      transports = setOf(NetworkCapabilities.TRANSPORT_WIFI),
      capabilities = emptySet(),
    )
    ctx.connectivity.linkPropertiesByNetwork[vpnWifi] = LinkProperties(
      linkAddresses = listOf(LinkAddress(InetAddress.getByName("192.168.99.2"), 28)),
    )
    ctx.connectivity.linkPropertiesByNetwork[validatedWifi] = LinkProperties(
      linkAddresses = listOf(LinkAddress(InetAddress.getByName("192.168.66.10"), 28)),
    )
    ctx.connectivity.linkPropertiesByNetwork[hotspotWifi] = LinkProperties(
      linkAddresses = listOf(LinkAddress(InetAddress.getByName("192.168.50.5"), 28)),
      routes = listOf(RouteInfo(InetAddress.getByName("192.168.50.1"))),
    )

    val promise = invokeDiscoverLan(module, 3000)
    waitForCondition(label = "early finish scheduled after /28 sweep") {
      Looper.main.delayedTasks.any { it.delayMs == 600L }
    }
    assertEq(trapFactory.createSocketCalls.get(), 0, "VPN and validated Wi-Fi ignored when unvalidated hotspot exists")
    assertTrue(hotspotFactory.createSocketCalls.get() > 0, "hotspot socketFactory used")
    val probedHosts = hotspotFactory.requestedTargets.map { it.first }.toSet()
    assertTrue(probedHosts.all { it.startsWith("192.168.50.") }, "only /28 hotspot subnet probed")
    assertTrue(!probedHosts.contains("192.168.50.15"), "did not probe /28 broadcast")
    assertTrue(!probedHosts.contains("192.168.50.5"), "did not probe self IP")

    val earlyTask = Looper.main.delayedTasks.first { it.delayMs == 600L }
    Looper.main.delayedTasks.remove(earlyTask)
    earlyTask.runnable.run()
    assertTrue(promise.resolved, "early finish resolved promise")
    val res = promise.value as Map<String, Any?>
    assertEq(res["timedOut"], false, "early finish sets timedOut=false")
    val robots = res["robots"] as List<Map<String, Any?>>
    assertEq(robots.size, 1, "found hotspot robot")
    assertEq(robots[0]["host"], "192.168.50.1", "hotspot robot host")
    assertEq(robots[0]["brainstemReachable"], true, "hotspot brainstem reachable")
  }
  println("PASS: lan-wifi-selection-vpn-filter-and-subnet-prefix")
}

@Suppress("UNCHECKED_CAST")
private fun testLanProbeBoundSocketHttpEnrichmentAndStreaming() {
  Looper.main.reset()
  Build.VERSION.SDK_INT = 33
  val module = RobotWifiModule()
  val ctx = module.appContext.reactContext!!
  val nsd = ctx.nsd!!

  StubTcpServer().use { robotABrainstem ->
    StubTcpServer { path ->
      if (path == "/v1/ota/status") {
        200 to """{"profile":{"deviceId":"THUNDER-DEV-001","model":"THUNDER 01","currentVersion":"1.4.2","brainstemVersion":"1.4.2"},"lanDirectOta":true}"""
      } else {
        404 to "{}"
      }
    }.use { robotAOta ->
      StubTcpServer().use { robotBBrainstem ->
        StubTcpServer { path ->
          if (path == "/health") {
            503 to """{"brainstem_ready":false,"cms_state":"grounded","version":"v1.3.0","motor_output_enabled":false}"""
          } else {
            404 to "{}"
          }
        }.use { robotBHealth ->
          StubTcpServer { path ->
            if (path == "/v1/ota/status") {
              200 to """{"profile":{"deviceId":"dog-ota-only","model":"THUNDER 01","currentVersion":"1.2.0"}}"""
            } else {
              404 to "{}"
            }
          }.use { robotCOta ->
            val factory = RoutingSocketFactory(
              routes = mapOf(
                ("192.168.50.1" to 13145) to robotABrainstem.port,
                ("192.168.50.1" to 13147) to robotAOta.port,
                ("192.168.66.64" to 13145) to robotBBrainstem.port,
                ("192.168.66.64" to 5054) to robotBHealth.port,
                ("192.168.50.3" to 13147) to robotCOta.port,
              ),
              // Robot B refuses :13147; Robot C refuses :13145 (TCP RST triggers immediate :13147 probe!)
              refusedHosts = setOf("192.168.66.64", "192.168.50.3"),
            )
            val wifiNet = Network("lan-wifi", factory)
            ctx.connectivity.activeNetwork = wifiNet
            ctx.connectivity.allNetworks = arrayOf(wifiNet)
            ctx.connectivity.capabilitiesByNetwork[wifiNet] = NetworkCapabilities(
              transports = setOf(NetworkCapabilities.TRANSPORT_WIFI),
            )
            ctx.connectivity.linkPropertiesByNetwork[wifiNet] = LinkProperties(
              linkAddresses = listOf(LinkAddress(InetAddress.getByName("192.168.50.5"), 28)),
              routes = listOf(RouteInfo(InetAddress.getByName("192.168.50.1"))),
            )

            val promise = invokeDiscoverLan(
              module,
              3000,
              seedHosts = listOf("192.168.66.64", "8.8.8.8", "127.0.0.1"),
            )
            waitForCondition(label = "all 3 probed robots streamed and early finish scheduled") {
              Looper.main.delayedTasks.any { it.delayMs == 600L } &&
                module.sentEvents.mapNotNull { it.second["host"] as? String }.toSet().size >= 3
            }

            // Streaming events fired BEFORE early finish or timeout resolved the promise
            assertEq(promise.resolved, false, "events stream before promise resolves")
            assertTrue(module.sentEvents.all { it.first == "onLanRobotFound" }, "event name is onLanRobotFound")
            val streamedHosts = module.sentEvents.mapNotNull { it.second["host"] as? String }.toSet()
            assertEq(streamedHosts, setOf("192.168.50.1", "192.168.66.64", "192.168.50.3"), "all 3 robots streamed")

            // Security & port hygiene checks
            val requestedHosts = factory.requestedTargets.map { it.first }.toSet()
            val requestedPorts = factory.requestedTargets.map { it.second }.toSet()
            assertTrue(!requestedHosts.contains("8.8.8.8"), "non-RFC1918 seed rejected")
            assertTrue(!requestedHosts.contains("127.0.0.1"), "loopback seed rejected")
            assertTrue(!requestedPorts.contains(8080) && !requestedPorts.contains(8081), "never probes 8080/8081")

            // NSD enrichment merges cleanly with existing probed seed record
            val listener = nsd.activeDiscoveryListener!!
            listener.onServiceFound(NsdServiceInfo().apply {
              serviceName = "DOSO-6664"
              serviceType = "_doso-robot._tcp."
            })
            nsd.completeActiveResolve(resolvedService(
              name = "DOSO-6664",
              host = "192.168.66.64",
              port = 13145,
              attrs = mapOf("ap" to "DOSO-6664", "vport" to "5050"),
            ))

            val earlyTask = Looper.main.delayedTasks.first { it.delayMs == 600L }
            Looper.main.delayedTasks.remove(earlyTask)
            earlyTask.runnable.run()

            assertTrue(promise.resolved && promise.settleCount == 1, "promise resolved once on early finish")
            val res = promise.value as Map<String, Any?>
            assertEq(res["timedOut"], false, "timedOut false on early convergence")
            val byHost = (res["robots"] as List<Map<String, Any?>>).associateBy { it["host"] as String }
            assertEq(byHost.size, 3, "3 robots discovered and deduped")

            val rA = byHost["192.168.50.1"]!!
            assertEq(rA["robotId"], "THUNDER-DEV-001", "Robot A deviceId")
            assertEq(rA["displayName"], "THUNDER-DEV-001", "Robot A displayName")
            assertEq(rA["model"], "THUNDER 01", "Robot A model")
            assertEq(rA["firmwareVersion"], "1.4.2", "Robot A firmwareVersion")
            assertEq(rA["brainstemReachable"], true, "Robot A brainstemReachable")
            assertEq(rA["otaReachable"], true, "Robot A otaReachable")
            assertEq(rA["source"], "probe", "Robot A source")

            val rB = byHost["192.168.66.64"]!!
            assertEq(rB["firmwareVersion"], "1.3.0", "Robot B HTTP 503 health accepted & version normalized")
            assertEq(rB["hotspotSsid"], "DOSO-6664", "Robot B NSD apSsid merged")
            assertEq(rB["apSsid"], "DOSO-6664", "Robot B legacy apSsid field mirrored")
            assertEq(rB["videoPort"], 5050, "Robot B NSD videoPort merged")
            assertEq(rB["brainstemReachable"], true, "Robot B brainstemReachable")
            assertEq(rB["otaReachable"], false, "Robot B otaReachable false")
            assertEq(rB["source"], "recent", "Robot B preserves recent source")

            val rC = byHost["192.168.50.3"]!!
            assertEq(rC["robotId"], "dog-ota-only", "Robot C OTA-only discovered via TCP RST fallback")
            assertEq(rC["model"], "THUNDER 01", "Robot C model")
            assertEq(rC["firmwareVersion"], "1.2.0", "Robot C firmwareVersion")
            assertEq(rC["brainstemReachable"], false, "Robot C brainstemReachable false")
            assertEq(rC["otaReachable"], true, "Robot C otaReachable true")
          }
        }
      }
    }
  }
  println("PASS: lan-probe-bound-socket-http-enrichment-and-streaming")
}

@Suppress("UNCHECKED_CAST")
private fun testLanNsdFailureDegradesGracefullyWithWifiProbe() {
  // Sub-case A: NsdManager null does NOT abort when Wi-Fi probe targets exist
  StubTcpServer().use { apBrainstem ->
    Looper.main.reset()
    Build.VERSION.SDK_INT = 33
    val module = RobotWifiModule()
    val ctx = module.appContext.reactContext!!
    ctx.nsd = null
    val factory = RoutingSocketFactory(routes = mapOf(("192.168.50.1" to 13145) to apBrainstem.port))
    val wifiNet = Network("wifi-no-nsd", factory)
    ctx.connectivity.activeNetwork = wifiNet
    ctx.connectivity.allNetworks = arrayOf(wifiNet)
    ctx.connectivity.capabilitiesByNetwork[wifiNet] = NetworkCapabilities(setOf(NetworkCapabilities.TRANSPORT_WIFI))
    ctx.connectivity.linkPropertiesByNetwork[wifiNet] = LinkProperties(
      linkAddresses = listOf(LinkAddress(InetAddress.getByName("192.168.50.5"), 28)),
    )

    val promise = invokeDiscoverLan(module, 3000)
    assertEq(promise.rejected, false, "null NsdManager degrades to Wi-Fi probe")
    waitForCondition(label = "immediate early finish when nsdActive=false") {
      Looper.main.delayedTasks.any { it.delayMs == 0L }
    }
    val finishTask = Looper.main.delayedTasks.first { it.delayMs == 0L }
    Looper.main.delayedTasks.remove(finishTask)
    finishTask.runnable.run()
    assertTrue(promise.resolved, "degraded probe resolves cleanly")
    val robots = (promise.value as Map<String, Any?>)["robots"] as List<Map<String, Any?>>
    assertEq(robots.size, 1, "discovered robot without NsdManager")
    assertEq(robots[0]["host"], "192.168.50.1", "discovered robot host without NsdManager")
  }

  // Sub-case B: onStartDiscoveryFailed releases MulticastLock immediately and lets Wi-Fi probe finish
  StubTcpServer().use { apBrainstem ->
    Looper.main.reset()
    Build.VERSION.SDK_INT = 33
    val module = RobotWifiModule()
    val ctx = module.appContext.reactContext!!
    val factory = RoutingSocketFactory(routes = mapOf(("192.168.50.1" to 13145) to apBrainstem.port))
    val wifiNet = Network("wifi-nsd-fail", factory)
    ctx.connectivity.activeNetwork = wifiNet
    ctx.connectivity.allNetworks = arrayOf(wifiNet)
    ctx.connectivity.capabilitiesByNetwork[wifiNet] = NetworkCapabilities(setOf(NetworkCapabilities.TRANSPORT_WIFI))
    ctx.connectivity.linkPropertiesByNetwork[wifiNet] = LinkProperties(
      linkAddresses = listOf(LinkAddress(InetAddress.getByName("192.168.50.5"), 28)),
    )

    val promise = invokeDiscoverLan(module, 3000)
    val lock = ctx.wifi.createdMulticastLocks.single()
    ctx.nsd!!.activeDiscoveryListener!!.onStartDiscoveryFailed("_doso-robot._tcp.", NsdManager.FAILURE_INTERNAL_ERROR)
    assertEq(lock.isHeld, false, "MulticastLock released immediately on async NSD failure")
    assertEq(promise.rejected, false, "async NSD failure does not reject when Wi-Fi probe is running")

    waitForCondition(label = "early finish scheduled after async NSD failure") {
      Looper.main.delayedTasks.any { it.delayMs == 0L || it.delayMs == 600L }
    }
    val finishTask = Looper.main.delayedTasks.first { it.delayMs == 0L || it.delayMs == 600L }
    Looper.main.delayedTasks.remove(finishTask)
    finishTask.runnable.run()
    assertTrue(promise.resolved, "resolved after async NSD failure")
    val robots = (promise.value as Map<String, Any?>)["robots"] as List<Map<String, Any?>>
    assertEq(robots.size, 1, "discovered robot despite async NSD failure")
  }
  println("PASS: lan-nsd-failure-degrades-gracefully-with-wifi-probe")
}

fun main() {
  testCurrentSsidCellularWithWifiAllNetworks()
  testBackwardsCompatibilityScanAndJoin()
  testLanDiscoverySerializedResolveValidationTxtAndDedup()
  testLanDiscoveryApi34AndIpv6MixedAndClamping()
  testLanDiscoveryErrorPathsAndOnDestroyLockRelease()
  testLanWifiSelectionVpnFilterAndSubnetPrefix()
  testLanProbeBoundSocketHttpEnrichmentAndStreaming()
  testLanNsdFailureDegradesGracefullyWithWifiProbe()
  println("PASS: all RobotWifiModule native tests")
}
