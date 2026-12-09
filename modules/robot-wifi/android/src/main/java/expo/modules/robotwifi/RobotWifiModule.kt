package expo.modules.robotwifi

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.net.wifi.WifiNetworkSpecifier
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.ConnectException
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.ArrayDeque
import java.util.concurrent.Executor
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Wi-Fi hotspot SSID and same-LAN robot discovery.
 * Hotspot scan results expose network names only; radio measurements never cross into JavaScript.
 * Joining a network happens only from joinKnownSsid, after an explicit user action.
 * LAN robot discovery runs Wi-Fi-bound multi-port probes + raw HTTP metadata enrichment
 * alongside non-fatal NsdManager DNS-SD with scoped MulticastLock lifecycle.
 */
class RobotWifiModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private val lanLock = Any()
  @Volatile private var destroyed = false
  private var scanReceiver: BroadcastReceiver? = null
  private var scanReceiverContext: Context? = null
  private var pendingScanPromise: Promise? = null
  private var scanTimeout: Runnable? = null
  private var networkCallback: ConnectivityManager.NetworkCallback? = null
  private var networkCallbackContext: Context? = null
  private var pendingJoinPromise: Promise? = null
  private var joinDhcpTimeout: Runnable? = null
  private var joinLostGrace: Runnable? = null
  private var joinGeneration = 0
  private var bound = false
  private var joinedSsid: String? = null
  private var joinedNetwork: Network? = null
  private var activeLanSession: LanDiscoverySession? = null
  private var qrReceiver: BroadcastReceiver? = null
  private var pendingQrPromise: Promise? = null
  private var pendingQrRequestId: String? = null

  private data class PendingResolve(
    val serviceInfo: NsdServiceInfo,
    val retries: Int = 0,
  )

  private data class LanWifiInfo(
    val network: Network,
    val selfIp: String,
    val prefixLength: Int,
    val gatewayIp: String?,
  )

  private data class ProbeTarget(
    val host: String,
    val source: String,
    val isSeed: Boolean,
  )

  private enum class TcpProbeResult {
    OPEN,
    REFUSED,
    UNREACHABLE,
  }

  private data class RawHttpResponse(
    val statusCode: Int,
    val body: String,
  )

  private class LanDiscoverySession(
    val nsd: NsdManager?,
    var multicastLock: WifiManager.MulticastLock?,
    val promise: Promise,
    val hasProbeWork: Boolean,
  ) {
    var discoveryListener: NsdManager.DiscoveryListener? = null
    var discoveryRegistered = false
    var nsdActive = false
    var timeoutRunnable: Runnable? = null
    var earlyFinishRunnable: Runnable? = null
    var resolveRetryRunnable: Runnable? = null
    var probeExecutor: ExecutorService? = null
    var resolveInFlight = false
    var finished = false
    val queuedServiceNames = LinkedHashSet<String>()
    val pendingResolves = ArrayDeque<PendingResolve>()
    val serviceInfoCallbacks = LinkedHashSet<Any>()
    val robotsByKey = LinkedHashMap<String, Map<String, Any?>>()

    fun snapshotRobots(): List<Map<String, Any?>> = robotsByKey.values.toList()
  }

  override fun definition() = ModuleDefinition {
    Name("RobotWifi")
    Events("onLanRobotFound")

    AsyncFunction("scanSsids") { promise: Promise ->
      scan(promise)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("cachedSsids") {
      cachedSsids()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("currentSsid") {
      currentSsid()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("joinedHotspotSsid") {
      joinedHotspotSsid()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("joinKnownSsid") { ssid: String, passphrase: String?, promise: Promise ->
      join(ssid, passphrase, promise)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("openWifiSettings") {
      openWifiSettings()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("scanRobotQrCode") { promise: Promise ->
      launchQrScanner(promise)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("releaseJoinedNetwork") {
      release()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("discoverLanRobots") { timeoutMs: Int?, seedHosts: List<String>?, promise: Promise ->
      discoverLanRobots(timeoutMs, seedHosts, promise)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("probeRobotHost") { host: String, timeoutMs: Int?, promise: Promise ->
      probeRobotHost(host, timeoutMs, promise)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stopLanDiscovery") {
      stopLanDiscovery(deliverResult = true)
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      destroyed = true
      release()
      clearScan()
      clearQrScanner(resolveCancelled = true)
      stopLanDiscovery(deliverResult = false)
    }
  }

  private fun contextOrNull(): Context? = appContext.reactContext

  private fun granted(context: Context, permission: String): Boolean {
    return context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
  }

  private fun canReadSsid(context: Context): Boolean {
    return granted(context, Manifest.permission.ACCESS_FINE_LOCATION) && locationEnabled(context)
  }

  private fun locationEnabled(context: Context): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val manager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
      manager?.isLocationEnabled == true
    } else {
      Settings.Secure.getInt(context.contentResolver, Settings.Secure.LOCATION_MODE, Settings.Secure.LOCATION_MODE_OFF) != Settings.Secure.LOCATION_MODE_OFF
    }
  }

  @Suppress("DEPRECATION")
  private fun wifiEnabled(context: Context): Boolean {
    val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
    return wifi.isWifiEnabled
  }

  private fun scanProblem(context: Context): String? {
    if (!wifiEnabled(context)) return "wifi_off"
    if (!granted(context, Manifest.permission.ACCESS_FINE_LOCATION)) return "permission_denied"
    if (!locationEnabled(context)) return "location_off"
    return null
  }

  private fun normalizeSsid(raw: String?): String? {
    if (raw == null) return null
    var value = raw.trim()
    if (value.length >= 2 && value.startsWith("\"") && value.endsWith("\"")) {
      value = value.substring(1, value.length - 1).trim()
    }
    if (value.isEmpty()) return null
    if (value.equals("<unknown ssid>", ignoreCase = true) || value.equals("unknown ssid", ignoreCase = true) || value == "0x") return null
    return value
  }

  private fun ssidOf(result: android.net.wifi.ScanResult): String? {
    val raw = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) result.wifiSsid?.toString()
    else {
      @Suppress("DEPRECATION")
      result.SSID
    }
    return normalizeSsid(raw)
  }

  private fun isSecuredScanResult(result: android.net.wifi.ScanResult): Boolean {
    val caps = result.capabilities?.uppercase() ?: return false
    return caps.contains("WPA") ||
      caps.contains("RSN") ||
      caps.contains("PSK") ||
      caps.contains("SAE") ||
      caps.contains("WEP") ||
      caps.contains("EAP")
  }

  private fun wifiNetworksOf(connectivity: ConnectivityManager): List<Network> {
    val found = ArrayList<Network>()
    val held = if (bound) joinedNetwork else null
    if (held != null && connectivity.getNetworkCapabilities(held)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true) {
      found.add(held)
    }
    val active = connectivity.activeNetwork
    if (active != null && active != held && connectivity.getNetworkCapabilities(active)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true) {
      found.add(active)
    }
    @Suppress("DEPRECATION")
    for (candidate in connectivity.allNetworks) {
      if (candidate == active || candidate == held) continue
      if (connectivity.getNetworkCapabilities(candidate)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true) {
        found.add(candidate)
      }
    }
    return found
  }

  private fun currentSsid(): String? {
    val context = contextOrNull() ?: return null
    if (!canReadSsid(context)) return null
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        if (connectivity != null) {
          val wifiNetworks = wifiNetworksOf(connectivity)
          if (wifiNetworks.isEmpty()) return null
          for (network in wifiNetworks) {
            val caps = connectivity.getNetworkCapabilities(network) ?: continue
            val info = caps.transportInfo as? android.net.wifi.WifiInfo ?: continue
            val ssid = normalizeSsid(info.ssid)
            if (ssid != null) return ssid
          }
        }
      }
      @Suppress("DEPRECATION")
      val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
      normalizeSsid(wifi?.connectionInfo?.ssid)
    } catch (_: SecurityException) {
      null
    } catch (_: RuntimeException) {
      null
    }
  }

  private fun joinedHotspotSsid(): String? = if (bound) joinedSsid else null

  private fun readScanResultsUpdated(intent: Intent): Boolean {
    return try {
      val method = intent.javaClass.getMethod(
        "getBooleanExtra",
        String::class.java,
        Boolean::class.javaPrimitiveType,
      )
      (method.invoke(intent, EXTRA_RESULTS_UPDATED_KEY, true) as? Boolean) ?: true
    } catch (_: ReflectiveOperationException) {
      true
    }
  }

  private fun collectCachedScanSnapshot(wifi: WifiManager): Pair<List<String>, List<String>> {
    val names = LinkedHashSet<String>()
    val secured = LinkedHashSet<String>()
    for (result in wifi.scanResults) {
      val ssid = ssidOf(result) ?: continue
      names.add(ssid)
      if (isSecuredScanResult(result)) {
        secured.add(ssid)
      }
    }
    return names.toList() to secured.toList()
  }

  private fun cachedSsids(): Map<String, Any> {
    val context = contextOrNull() ?: return mapOf("ssids" to emptyList<String>(), "securedSsids" to emptyList<String>(), "throttled" to true)
    if (scanProblem(context) != null) {
      return mapOf("ssids" to emptyList<String>(), "securedSsids" to emptyList<String>(), "throttled" to true)
    }
    val wifi = try {
      context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    } catch (_: RuntimeException) {
      null
    } ?: return mapOf("ssids" to emptyList<String>(), "securedSsids" to emptyList<String>(), "throttled" to true)
    val (names, secured) = try {
      collectCachedScanSnapshot(wifi)
    } catch (_: SecurityException) {
      emptyList<String>() to emptyList()
    } catch (_: RuntimeException) {
      emptyList<String>() to emptyList()
    }
    return mapOf("ssids" to names, "securedSsids" to secured, "throttled" to true)
  }

  private fun clearScan(cancelPending: Boolean = true) {
    scanTimeout?.let { main.removeCallbacks(it) }
    scanTimeout = null
    val context = scanReceiverContext ?: contextOrNull()
    val receiver = scanReceiver
    scanReceiver = null
    scanReceiverContext = null
    if (context != null && receiver != null) {
      try { context.unregisterReceiver(receiver) } catch (_: RuntimeException) {}
    }
    if (cancelPending) {
      val stale = pendingScanPromise
      pendingScanPromise = null
      stale?.reject("scan_cancelled", "scan_cancelled", null)
    }
  }

  private fun scan(promise: Promise) {
    val context = contextOrNull() ?: run {
      promise.reject("scan_failed", "scan_failed", null)
      return
    }
    val problem = scanProblem(context)
    if (problem != null) {
      promise.reject(problem, problem, null)
      return
    }
    clearScan(cancelPending = true)
    val appCtx = context.applicationContext ?: context
    val wifi = appCtx.getSystemService(Context.WIFI_SERVICE) as WifiManager
    val settled = AtomicBoolean(false)
    pendingScanPromise = promise
    fun deliver(throttled: Boolean) {
      if (destroyed || !settled.compareAndSet(false, true)) return
      if (pendingScanPromise === promise) pendingScanPromise = null
      clearScan(cancelPending = false)
      val (names, securedNames) = try {
        collectCachedScanSnapshot(wifi)
      } catch (_: SecurityException) {
        promise.reject("permission_denied", "permission_denied", null)
        return
      }
      promise.resolve(mapOf("ssids" to names, "securedSsids" to securedNames, "throttled" to throttled))
    }
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(c: Context, intent: Intent) {
        val updated = readScanResultsUpdated(intent)
        deliver(!updated)
      }
    }
    scanReceiver = receiver
    scanReceiverContext = appCtx
    val filter = IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION)
    if (Build.VERSION.SDK_INT >= 33) appCtx.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
    else appCtx.registerReceiver(receiver, filter)
    val started = try {
      @Suppress("DEPRECATION")
      wifi.startScan()
    } catch (_: SecurityException) {
      if (pendingScanPromise === promise) pendingScanPromise = null
      clearScan(cancelPending = false)
      promise.reject("permission_denied", "permission_denied", null)
      return
    }
    if (!started) {
      deliver(true)
      return
    }
    val timeout = Runnable { deliver(true) }
    scanTimeout = timeout
    main.postDelayed(timeout, SCAN_TIMEOUT_MS)
  }

  private fun hasUsableIpv4(props: android.net.LinkProperties?): Boolean {
    if (props == null) return false
    for (linkAddress in props.linkAddresses) {
      val address = linkAddress.address
      if (address is Inet4Address && isRfc1918Ipv4(address.hostAddress)) {
        return true
      }
    }
    return false
  }

  private fun release() {
    joinDhcpTimeout?.let { main.removeCallbacks(it) }
    joinDhcpTimeout = null
    joinLostGrace?.let { main.removeCallbacks(it) }
    joinLostGrace = null
    val staleJoin = pendingJoinPromise
    pendingJoinPromise = null
    if (networkCallback == null && !bound && joinedSsid == null && joinedNetwork == null) {
      staleJoin?.resolve("cancelled")
      return
    }
    joinGeneration += 1
    val context = networkCallbackContext ?: contextOrNull()
    val callback = networkCallback
    networkCallback = null
    networkCallbackContext = null
    if (context != null) {
      val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
      if (callback != null) {
        try { connectivity.unregisterNetworkCallback(callback) } catch (_: RuntimeException) {}
      }
      if (bound) connectivity.bindProcessToNetwork(null)
    }
    bound = false
    joinedSsid = null
    joinedNetwork = null
    staleJoin?.resolve("cancelled")
  }

  private fun join(ssid: String, passphrase: String?, promise: Promise) {
    val clean = normalizeSsid(ssid)
    if (clean == null || clean.length > 32) {
      promise.reject("join_failed", "join_failed", null)
      return
    }
    val cleanPass = passphrase?.trim()?.takeIf { it.isNotEmpty() }
    if (cleanPass != null && cleanPass.length !in 8..63) {
      promise.reject("invalid_passphrase", "invalid_passphrase", null)
      return
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      promise.reject("unsupported", "unsupported", null)
      return
    }
    val context = contextOrNull() ?: run {
      promise.reject("join_failed", "join_failed", null)
      return
    }
    if (currentSsid() == clean || (bound && joinedSsid == clean)) {
      // OS-owned Wi-Fi stays unbound at process level (native LAN/gRPC sockets bind per-socket to Wi-Fi)
      // so leaving that SSID in Android settings cannot strand the process on a dead Network handle.
      promise.resolve("already")
      return
    }
    release()
    val appCtx = context.applicationContext ?: context
    val generation = joinGeneration
    val specifierBuilder = WifiNetworkSpecifier.Builder().setSsid(clean)
    if (cleanPass != null) {
      specifierBuilder.setWpa2Passphrase(cleanPass)
    }
    val specifier = specifierBuilder.build()
    val request = NetworkRequest.Builder()
      .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
      .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      .setNetworkSpecifier(specifier)
      .build()
    val connectivity = appCtx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    val settled = AtomicBoolean(false)
    var availableNetwork: Network? = null
    pendingJoinPromise = promise
    // All join state mutations and bindProcessToNetwork calls run strictly on Main thread to prevent
    // ConnectivityThread vs release()/OnDestroy ghost network binding races.
    fun finishJoinAvailableOnMain(network: Network) {
      if (!settled.compareAndSet(false, true)) return
      if (pendingJoinPromise === promise) pendingJoinPromise = null
      joinDhcpTimeout?.let { main.removeCallbacks(it) }
      joinDhcpTimeout = null
      if (destroyed || generation != joinGeneration) {
        promise.resolve("cancelled")
        return
      }
      connectivity.bindProcessToNetwork(network)
      bound = true
      joinedSsid = clean
      joinedNetwork = network
      promise.resolve("joined")
    }
    val callback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        main.post {
          if (settled.get()) {
            if (destroyed || generation != joinGeneration) return@post
            joinLostGrace?.let { main.removeCallbacks(it) }
            joinLostGrace = null
            availableNetwork = network
            val props = try {
              connectivity.getLinkProperties(network)
            } catch (_: RuntimeException) {
              null
            }
            if (props != null && hasUsableIpv4(props)) {
              connectivity.bindProcessToNetwork(network)
              bound = true
              joinedSsid = clean
              joinedNetwork = network
            }
            return@post
          }
          if (destroyed || generation != joinGeneration) {
            finishJoinAvailableOnMain(network)
            return@post
          }
          availableNetwork = network
          val props = try {
            connectivity.getLinkProperties(network)
          } catch (_: RuntimeException) {
            null
          }
          if (props != null && hasUsableIpv4(props)) {
            finishJoinAvailableOnMain(network)
            return@post
          }
          val dhcpFallback = Runnable {
            if (settled.get() || destroyed || generation != joinGeneration) return@Runnable
            val latestProps = try {
              connectivity.getLinkProperties(network)
            } catch (_: RuntimeException) {
              null
            }
            if (latestProps != null && hasUsableIpv4(latestProps)) {
              finishJoinAvailableOnMain(network)
              return@Runnable
            }
            if (!settled.compareAndSet(false, true)) return@Runnable
            if (pendingJoinPromise === promise) pendingJoinPromise = null
            joinDhcpTimeout = null
            if (generation == joinGeneration) release()
            promise.reject("join_failed", "join_failed", null)
          }
          if (settled.get() || destroyed || generation != joinGeneration) return@post
          joinDhcpTimeout?.let { main.removeCallbacks(it) }
          joinDhcpTimeout = dhcpFallback
          main.postDelayed(dhcpFallback, JOIN_DHCP_WAIT_MS)
        }
      }

      override fun onLinkPropertiesChanged(network: Network, linkProperties: android.net.LinkProperties) {
        main.post {
          if (destroyed || generation != joinGeneration) return@post
          if (availableNetwork == network && hasUsableIpv4(linkProperties)) {
            if (!settled.get()) {
              finishJoinAvailableOnMain(network)
            } else if (!bound) {
              joinLostGrace?.let { main.removeCallbacks(it) }
              joinLostGrace = null
              connectivity.bindProcessToNetwork(network)
              bound = true
              joinedSsid = clean
              joinedNetwork = network
            }
          }
        }
      }

      override fun onUnavailable() {
        main.post {
          if (!settled.compareAndSet(false, true)) return@post
          if (pendingJoinPromise === promise) pendingJoinPromise = null
          if (generation == joinGeneration) release()
          promise.resolve("cancelled")
        }
      }

      override fun onLost(network: Network) {
        main.post {
          if (destroyed || generation != joinGeneration) return@post
          // Ignore stale loss notifications from an already-replaced network handle.
          if (joinedNetwork != null && joinedNetwork != network) return@post
          if (joinedNetwork == null && availableNetwork != null && availableNetwork != network) return@post
          if (!settled.get()) {
            release()
            return@post
          }
          // Unbind process from the dead interface immediately so sockets fail fast instead of
          // hanging, but keep the WifiNetworkSpecifier NetworkCallback alive through a grace window
          // so brief outdoor 5 GHz fades can re-associate without tearing down the robot hotspot.
          if (bound) {
            try { connectivity.bindProcessToNetwork(null) } catch (_: RuntimeException) {}
          }
          bound = false
          joinedNetwork = null
          if (joinLostGrace != null) return@post
          val grace = Runnable {
            if (joinLostGrace != null && generation == joinGeneration && !bound) {
              release()
            }
          }
          joinLostGrace = grace
          main.postDelayed(grace, JOIN_LOST_GRACE_MS)
        }
      }
    }
    networkCallback = callback
    networkCallbackContext = appCtx
    try {
      connectivity.requestNetwork(request, callback, JOIN_REQUEST_TIMEOUT_MS)
    } catch (_: SecurityException) {
      release()
      promise.reject("permission_denied", "permission_denied", null)
    } catch (_: RuntimeException) {
      release()
      promise.reject("join_failed", "join_failed", null)
    }
  }

  private fun openWifiSettings(): Boolean {
    val context = contextOrNull() ?: return false
    val actions = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      listOf(Settings.Panel.ACTION_WIFI, Settings.ACTION_WIFI_SETTINGS)
    } else {
      listOf(Settings.ACTION_WIFI_SETTINGS)
    }
    for (action in actions) {
      val intent = Intent(action).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      try {
        context.startActivity(intent)
        return true
      } catch (_: RuntimeException) {
        // Fallback when OEM ROM lacks Settings.Panel.ACTION_WIFI.
      }
    }
    return false
  }

  private fun clearQrScanner(resolveCancelled: Boolean) {
    val context = contextOrNull()
    val receiver = qrReceiver
    qrReceiver = null
    if (receiver != null && context != null) {
      try { context.unregisterReceiver(receiver) } catch (_: IllegalArgumentException) {}
    }
    pendingQrRequestId = null
    val pending = pendingQrPromise
    pendingQrPromise = null
    if (resolveCancelled && pending != null) {
      pending.resolve(mapOf("status" to "cancelled", "payload" to null))
    }
  }

  private fun launchQrScanner(promise: Promise) {
    val context = contextOrNull()
    if (context == null || destroyed) {
      promise.resolve(mapOf("status" to "unavailable", "payload" to null))
      return
    }
    if (!granted(context, Manifest.permission.CAMERA)) {
      promise.resolve(mapOf("status" to "permission_denied", "payload" to null))
      return
    }
    clearQrScanner(resolveCancelled = true)

    val reqId = java.util.UUID.randomUUID().toString()
    pendingQrPromise = promise
    pendingQrRequestId = reqId

    val receiver = object : BroadcastReceiver() {
      override fun onReceive(ctx: Context, intent: Intent) {
        val incomingId = intent.getStringExtra(QR_EXTRA_REQUEST_ID)
        if (incomingId != reqId || pendingQrRequestId != reqId) return
        val status = intent.getStringExtra(QR_EXTRA_STATUS) ?: "cancelled"
        val payload = intent.getStringExtra(QR_EXTRA_PAYLOAD)
        val target = pendingQrPromise
        clearQrScanner(resolveCancelled = false)
        target?.resolve(mapOf("status" to status, "payload" to payload))
      }
    }
    qrReceiver = receiver
    val filter = IntentFilter(QR_ACTION_RESULT)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      @Suppress("DEPRECATION")
      context.registerReceiver(receiver, filter)
    }

    try {
      val launch = Intent().apply {
        setClassName(context.packageName, "expo.modules.robotwifi.QrScannerActivity")
        putExtra(QR_EXTRA_REQUEST_ID, reqId)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(launch)
    } catch (_: RuntimeException) {
      clearQrScanner(resolveCancelled = false)
      promise.resolve(mapOf("status" to "unavailable", "payload" to null))
    }
  }

  private fun findLanWifiNetwork(context: Context): LanWifiInfo? {
    val connectivity = try {
      context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    } catch (_: RuntimeException) {
      null
    } ?: return null

    val candidates = try {
      wifiNetworksOf(connectivity)
    } catch (_: RuntimeException) {
      emptyList()
    }

    var fallback: LanWifiInfo? = null
    for (network in candidates) {
      val caps = try {
        connectivity.getNetworkCapabilities(network)
      } catch (_: RuntimeException) {
        null
      } ?: continue
      if (!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) continue
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue

      val props = try {
        connectivity.getLinkProperties(network)
      } catch (_: RuntimeException) {
        null
      } ?: continue

      var selfIp: String? = null
      var prefixLength = 24
      for (linkAddress in props.linkAddresses) {
        val address = linkAddress.address
        if (address is Inet4Address) {
          val host = address.hostAddress
          if (isRfc1918Ipv4(host)) {
            selfIp = host
            prefixLength = linkAddress.prefixLength
            break
          }
        }
      }
      if (selfIp == null) continue

      var gatewayIp: String? = null
      try {
        for (route in props.routes) {
          val gw = route.gateway
          if (gw is Inet4Address) {
            val gwHost = gw.hostAddress
            if (isRfc1918Ipv4(gwHost) && gwHost != selfIp) {
              gatewayIp = gwHost
              break
            }
          }
        }
      } catch (_: RuntimeException) {
      }

      val info = LanWifiInfo(network, selfIp, prefixLength, gatewayIp)
      val validated = try {
        caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
      } catch (_: RuntimeException) {
        true
      }
      if (!validated) {
        return info
      }
      if (fallback == null) {
        fallback = info
      }
    }
    return fallback
  }

  private fun sanitizeSeedHosts(seedHosts: List<String>?, selfIp: String?): List<String> {
    if (seedHosts.isNullOrEmpty()) return emptyList()
    val out = LinkedHashSet<String>()
    for (raw in seedHosts) {
      val clean = raw.trim()
      if (clean == selfIp) continue
      if (isRfc1918Ipv4(clean)) {
        out.add(clean)
        if (out.size >= MAX_SEED_HOSTS) break
      }
    }
    return out.toList()
  }

  private fun buildProbeTargets(lanWifi: LanWifiInfo?, seedHosts: List<String>): List<ProbeTarget> {
    val targets = ArrayList<ProbeTarget>(260)
    val seen = HashSet<String>(280)
    val selfIp = lanWifi?.selfIp
    if (selfIp != null) seen.add(selfIp)

    // Stage A: remembered seeds + robot hotspot gateway + subnet gateway.
    for (seed in seedHosts) {
      if (seen.add(seed)) {
        targets.add(ProbeTarget(host = seed, source = "recent", isSeed = true))
      }
    }
    if (lanWifi != null) {
      if (seen.add(ROBOT_HOTSPOT_HOST)) {
        targets.add(ProbeTarget(host = ROBOT_HOTSPOT_HOST, source = "probe", isSeed = true))
      }
      val gw = lanWifi.gatewayIp
      if (gw != null && seen.add(gw)) {
        targets.add(ProbeTarget(host = gw, source = "probe", isSeed = true))
      }
      // Stage B: real Wi-Fi subnet sweep (prefix clamped 24..30 so hotspot /28 sweeps 14 IPs).
      for (subnetHost in buildSubnetTargets(lanWifi.selfIp, lanWifi.prefixLength)) {
        if (seen.add(subnetHost)) {
          targets.add(ProbeTarget(host = subnetHost, source = "probe", isSeed = false))
        }
      }
      // Stage C: wider /23 or cross-/24 gateway subnets on office routers (bounded to 512 total targets).
      if (lanWifi.prefixLength in 16..23) {
        val extraCenters = ArrayList<String>(2)
        if (gw != null) extraCenters.add(gw)
        if (lanWifi.prefixLength == 23) {
          val selfLong = ipv4ToLong(lanWifi.selfIp)
          if (selfLong != null) {
            extraCenters.add(longToIpv4(selfLong xor 0x100L))
          }
        }
        for (center in extraCenters) {
          if (targets.size >= MAX_WIDE_SUBNET_TARGETS) break
          for (extraHost in buildSubnetTargets(center, 24)) {
            if (targets.size >= MAX_WIDE_SUBNET_TARGETS) break
            if (seen.add(extraHost)) {
              targets.add(ProbeTarget(host = extraHost, source = "probe", isSeed = false))
            }
          }
        }
      }
    }
    return targets
  }

  private fun ipv4ToLong(host: String): Long? {
    val parts = host.split('.')
    if (parts.size != 4) return null
    var result = 0L
    for (part in parts) {
      val octet = part.toIntOrNull() ?: return null
      if (octet !in 0..255) return null
      result = (result shl 8) or octet.toLong()
    }
    return result
  }

  private fun longToIpv4(value: Long): String {
    val a = (value ushr 24) and 0xFF
    val b = (value ushr 16) and 0xFF
    val c = (value ushr 8) and 0xFF
    val d = value and 0xFF
    return "$a.$b.$c.$d"
  }

  internal fun buildSubnetTargets(selfIp: String, rawPrefixLength: Int): List<String> {
    val selfLong = ipv4ToLong(selfIp) ?: return emptyList()
    val effectivePrefix = if (rawPrefixLength in 1..30) rawPrefixLength.coerceAtLeast(24) else 24
    val hostBits = 32 - effectivePrefix
    val mask = ((-1L) shl hostBits) and 0xFFFFFFFFL
    val network = selfLong and mask
    val broadcast = network or (mask.inv() and 0xFFFFFFFFL)
    val count = (broadcast - network - 1L).toInt().coerceIn(0, 254)
    val out = ArrayList<String>(count)
    var ip = network + 1L
    while (ip < broadcast) {
      if (ip != selfLong) {
        val candidate = longToIpv4(ip)
        if (isRfc1918Ipv4(candidate)) {
          out.add(candidate)
        }
      }
      ip += 1L
    }
    return out
  }

  private fun discoverLanRobots(timeoutMs: Int?, seedHosts: List<String>?, promise: Promise) {
    val context = contextOrNull()
    if (destroyed || context == null) {
      promise.reject("discovery_failed", "discovery_failed", null)
      return
    }
    val wifi = try {
      context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    } catch (_: SecurityException) {
      promise.reject("permission_denied", "permission_denied", null)
      return
    } catch (_: RuntimeException) {
      null
    }
    if (wifi == null) {
      promise.reject("discovery_failed", "discovery_failed", null)
      return
    }
    val wifiOn = try {
      @Suppress("DEPRECATION")
      wifi.isWifiEnabled
    } catch (_: SecurityException) {
      promise.reject("permission_denied", "permission_denied", null)
      return
    } catch (_: RuntimeException) {
      promise.reject("discovery_failed", "discovery_failed", null)
      return
    }
    if (!wifiOn) {
      promise.reject("wifi_off", "wifi_off", null)
      return
    }

    val lanWifi = findLanWifiNetwork(context)
    val sanitizedSeeds = sanitizeSeedHosts(seedHosts, lanWifi?.selfIp)
    val targets = buildProbeTargets(lanWifi, sanitizedSeeds)
    val hasProbeWork = targets.isNotEmpty()

    val nsd = try {
      context.applicationContext.getSystemService(Context.NSD_SERVICE) as? NsdManager
    } catch (_: SecurityException) {
      if (!hasProbeWork) {
        promise.reject("permission_denied", "permission_denied", null)
        return
      }
      null
    } catch (_: RuntimeException) {
      null
    }
    if (nsd == null && !hasProbeWork) {
      promise.reject("discovery_failed", "discovery_failed", null)
      return
    }

    stopLanDiscovery(deliverResult = true)

    val windowMs = (timeoutMs ?: DEFAULT_LAN_TIMEOUT_MS)
      .coerceIn(MIN_LAN_TIMEOUT_MS, MAX_LAN_TIMEOUT_MS)
      .toLong()

    var createdLock: WifiManager.MulticastLock? = null
    var multicastLock: WifiManager.MulticastLock? = null
    var canStartNsd = nsd != null
    if (canStartNsd) {
      multicastLock = try {
        wifi.createMulticastLock(MULTICAST_LOCK_TAG).also {
          createdLock = it
          it.setReferenceCounted(false)
          it.acquire()
        }
      } catch (_: SecurityException) {
        releaseMulticastLock(createdLock)
        if (!hasProbeWork) {
          promise.reject("permission_denied", "permission_denied", null)
          return
        }
        canStartNsd = false
        null
      } catch (_: RuntimeException) {
        releaseMulticastLock(createdLock)
        if (!hasProbeWork) {
          promise.reject("discovery_failed", "discovery_failed", null)
          return
        }
        canStartNsd = false
        null
      }
    }

    val session = LanDiscoverySession(nsd, multicastLock, promise, hasProbeWork)
    val listener = object : NsdManager.DiscoveryListener {
      override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
        val lockToRelease = synchronized(lanLock) {
          session.discoveryRegistered = false
          session.nsdActive = false
          val held = session.multicastLock
          session.multicastLock = null
          held
        }
        releaseMulticastLock(lockToRelease)
        if (!session.hasProbeWork) {
          finishLanSession(session, errorCode = "discovery_failed", timedOut = false, deliver = true)
        }
      }

      override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
        synchronized(lanLock) {
          session.discoveryRegistered = false
          session.nsdActive = false
        }
      }

      override fun onDiscoveryStarted(regType: String) {
        // Active discovery tracked via discoveryRegistered until stop or failure.
      }

      override fun onDiscoveryStopped(serviceType: String) {
        synchronized(lanLock) {
          session.discoveryRegistered = false
          session.nsdActive = false
        }
      }

      override fun onServiceFound(serviceInfo: NsdServiceInfo) {
        handleServiceFound(session, serviceInfo)
      }

      override fun onServiceLost(serviceInfo: NsdServiceInfo) {
        // Keep discovered snapshot stable for the bounded window.
      }
    }

    val timeout = Runnable {
      finishLanSession(session, errorCode = null, timedOut = true, deliver = true)
    }

    val activeStarted = synchronized(lanLock) {
      if (destroyed) {
        session.finished = true
        false
      } else {
        if (canStartNsd) session.discoveryListener = listener
        session.timeoutRunnable = timeout
        activeLanSession = session
        true
      }
    }
    if (!activeStarted) {
      releaseMulticastLock(multicastLock)
      return
    }

    main.postDelayed(timeout, windowMs)

    if (canStartNsd && nsd != null) {
      try {
        synchronized(lanLock) {
          session.discoveryRegistered = true
          session.nsdActive = true
        }
        nsd.discoverServices(LAN_SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
      } catch (_: SecurityException) {
        val lockToRelease = synchronized(lanLock) {
          session.discoveryRegistered = false
          session.nsdActive = false
          val held = session.multicastLock
          session.multicastLock = null
          held
        }
        releaseMulticastLock(lockToRelease)
        if (!hasProbeWork) {
          finishLanSession(session, errorCode = "permission_denied", timedOut = false, deliver = true)
          return
        }
      } catch (_: RuntimeException) {
        val lockToRelease = synchronized(lanLock) {
          session.discoveryRegistered = false
          session.nsdActive = false
          val held = session.multicastLock
          session.multicastLock = null
          held
        }
        releaseMulticastLock(lockToRelease)
        if (!hasProbeWork) {
          finishLanSession(session, errorCode = "discovery_failed", timedOut = false, deliver = true)
          return
        }
      }
    }

    if (hasProbeWork) {
      startLanSubnetProbe(lanWifi?.network, targets, session)
    }
  }

  /**
   * Probes a single private IPv4 robot host (e.g. 192.168.50.1 hotspot gateway) directly
   * without starting NSD multicast discovery or scanning the Wi-Fi subnet.
   */
  private fun probeRobotHost(rawHost: String, timeoutMs: Int?, promise: Promise) {
    val context = contextOrNull()
    if (destroyed || context == null) {
      promise.resolve(null)
      return
    }
    val cleanHost = sanitizeSeedHosts(listOf(rawHost), null).firstOrNull()
    if (cleanHost == null) {
      promise.resolve(null)
      return
    }
    val wifi = try {
      context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    } catch (_: RuntimeException) {
      null
    }
    val wifiOn = try {
      @Suppress("DEPRECATION")
      wifi?.isWifiEnabled == true
    } catch (_: RuntimeException) {
      false
    }
    if (!wifiOn) {
      promise.resolve(null)
      return
    }
    val network = (if (bound) joinedNetwork else null) ?: findLanWifiNetwork(context)?.network
    val windowMs = (timeoutMs ?: 1200).coerceIn(300, 4000).toLong()
    val finished = AtomicBoolean(false)
    val pool = Executors.newSingleThreadExecutor { runnable ->
      Thread(runnable, "doso-host-probe").apply { isDaemon = true }
    }
    val timeoutTask = Runnable {
      if (finished.compareAndSet(false, true)) {
        try { pool.shutdownNow() } catch (_: RuntimeException) {}
        if (!destroyed) promise.resolve(null)
      }
    }
    main.postDelayed(timeoutTask, windowMs)
    try {
      pool.execute {
        var result: Map<String, Any?>? = null
        try {
          if (!destroyed && !finished.get()) {
            val probeTimeout = minOf(windowMs.toInt(), LAN_PROBE_TIMEOUT_MS).coerceAtLeast(250)
            val brainstem = tryTcpConnect(network, cleanHost, LAN_BRAINSTEM_PORT, probeTimeout)
            if (!destroyed && !finished.get()) {
              val otaOpen = when (brainstem) {
                TcpProbeResult.OPEN -> false
                else -> tryTcpConnect(network, cleanHost, LAN_OTA_PORT, probeTimeout) == TcpProbeResult.OPEN
              }
              if (brainstem == TcpProbeResult.OPEN || otaOpen) {
                result = enrichProbedRobot(
                  network = network,
                  host = cleanHost,
                  brainstemOpen = brainstem == TcpProbeResult.OPEN,
                  otaTcpOpen = otaOpen,
                  source = "seed",
                  isCancelled = { destroyed || finished.get() },
                )
              }
            }
          }
        } catch (_: RuntimeException) {
          result = null
        } finally {
          main.removeCallbacks(timeoutTask)
          if (finished.compareAndSet(false, true) && !destroyed) {
            main.post { promise.resolve(result) }
          }
          try { pool.shutdown() } catch (_: RuntimeException) {}
        }
      }
    } catch (_: RuntimeException) {
      main.removeCallbacks(timeoutTask)
      if (finished.compareAndSet(false, true) && !destroyed) {
        promise.resolve(null)
      }
      try { pool.shutdownNow() } catch (_: RuntimeException) {}
    }
  }

  private fun stopLanDiscovery(deliverResult: Boolean) {
    val current = synchronized(lanLock) { activeLanSession } ?: return
    finishLanSession(current, errorCode = null, timedOut = false, deliver = deliverResult)
  }

  private fun finishLanSession(
    session: LanDiscoverySession,
    errorCode: String?,
    timedOut: Boolean,
    deliver: Boolean,
  ) {
    val listenerToStop: NsdManager.DiscoveryListener?
    val timeoutToCancel: Runnable?
    val earlyFinishToCancel: Runnable?
    val retryToCancel: Runnable?
    val probeToStop: ExecutorService?
    val lockToRelease: WifiManager.MulticastLock?
    val callbacksToUnregister: List<Any>
    val robots: List<Map<String, Any?>>

    synchronized(lanLock) {
      if (session.finished) return
      session.finished = true
      session.nsdActive = false
      if (activeLanSession === session) {
        activeLanSession = null
      }
      listenerToStop = if (session.discoveryRegistered) {
        session.discoveryRegistered = false
        session.discoveryListener
      } else {
        null
      }
      session.discoveryListener = null
      timeoutToCancel = session.timeoutRunnable
      session.timeoutRunnable = null
      earlyFinishToCancel = session.earlyFinishRunnable
      session.earlyFinishRunnable = null
      retryToCancel = session.resolveRetryRunnable
      session.resolveRetryRunnable = null
      probeToStop = session.probeExecutor
      session.probeExecutor = null
      lockToRelease = session.multicastLock
      session.multicastLock = null
      session.pendingResolves.clear()
      session.resolveInFlight = false
      callbacksToUnregister = session.serviceInfoCallbacks.toList()
      session.serviceInfoCallbacks.clear()
      robots = session.snapshotRobots()
    }

    if (timeoutToCancel != null) main.removeCallbacks(timeoutToCancel)
    if (earlyFinishToCancel != null) main.removeCallbacks(earlyFinishToCancel)
    if (retryToCancel != null) main.removeCallbacks(retryToCancel)
    if (probeToStop != null) {
      try { probeToStop.shutdownNow() } catch (_: RuntimeException) {}
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && session.nsd != null) {
      unregisterServiceInfoCallbacks(session.nsd, callbacksToUnregister)
    }

    if (listenerToStop != null && session.nsd != null) {
      try {
        session.nsd.stopServiceDiscovery(listenerToStop)
      } catch (_: IllegalArgumentException) {
      } catch (_: RuntimeException) {
      }
    }

    releaseMulticastLock(lockToRelease)

    if (!deliver || destroyed) return
    if (errorCode != null) {
      session.promise.reject(errorCode, errorCode, null)
    } else {
      session.promise.resolve(mapOf("robots" to robots, "timedOut" to timedOut))
    }
  }

  private fun releaseMulticastLock(lock: WifiManager.MulticastLock?) {
    if (lock == null) return
    try {
      if (lock.isHeld) lock.release()
    } catch (_: RuntimeException) {
    }
  }

  private fun handleServiceFound(session: LanDiscoverySession, serviceInfo: NsdServiceInfo) {
    if (!matchesRobotServiceType(serviceInfo.serviceType)) return
    val serviceKey = serviceInfo.serviceName?.trim()
    if (serviceKey.isNullOrEmpty()) return

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val accepted = synchronized(lanLock) {
        if (session.finished || session.queuedServiceNames.size >= MAX_DISCOVERED_SERVICES) return
        session.queuedServiceNames.add(serviceKey)
      }
      if (accepted) {
        registerApi34ServiceCallback(session, serviceInfo)
      }
      return
    }

    val shouldPump = synchronized(lanLock) {
      if (session.finished || session.queuedServiceNames.size >= MAX_DISCOVERED_SERVICES) return
      if (!session.queuedServiceNames.add(serviceKey)) return
      session.pendingResolves.addLast(PendingResolve(serviceInfo))
      !session.resolveInFlight
    }
    if (shouldPump) {
      pumpNextResolve(session)
    }
  }

  private fun registerApi34ServiceCallback(session: LanDiscoverySession, serviceInfo: NsdServiceInfo) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return
    val nsd = session.nsd ?: return
    val callback = object : NsdManager.ServiceInfoCallback {
      override fun onServiceInfoCallbackRegistrationFailed(errorCode: Int) {
        synchronized(lanLock) { session.serviceInfoCallbacks.remove(this) }
      }

      override fun onServiceUpdated(updated: NsdServiceInfo) {
        recordLanRobot(session, updated)
      }

      override fun onServiceLost() {
        synchronized(lanLock) { session.serviceInfoCallbacks.remove(this) }
      }

      override fun onServiceInfoCallbackUnregistered() {
        synchronized(lanLock) { session.serviceInfoCallbacks.remove(this) }
      }
    }

    val shouldRegister = synchronized(lanLock) {
      if (session.finished) false
      else {
        session.serviceInfoCallbacks.add(callback)
        true
      }
    }
    if (!shouldRegister) return

    val executor = Executor { command -> main.post(command) }
    try {
      nsd.registerServiceInfoCallback(serviceInfo, executor, callback)
      // Re-check session.finished after registering outside lanLock to close Android 14+ leak race.
      val finishedNow = synchronized(lanLock) {
        if (session.finished) {
          session.serviceInfoCallbacks.remove(callback)
          true
        } else {
          false
        }
      }
      if (finishedNow) {
        try { nsd.unregisterServiceInfoCallback(callback) } catch (_: RuntimeException) {}
      }
    } catch (_: SecurityException) {
      synchronized(lanLock) { session.serviceInfoCallbacks.remove(callback) }
    } catch (_: RuntimeException) {
      synchronized(lanLock) { session.serviceInfoCallbacks.remove(callback) }
    }
  }

  private fun unregisterServiceInfoCallbacks(nsd: NsdManager, callbacks: List<Any>) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return
    for (item in callbacks) {
      val callback = item as? NsdManager.ServiceInfoCallback ?: continue
      try {
        nsd.unregisterServiceInfoCallback(callback)
      } catch (_: IllegalArgumentException) {
      } catch (_: RuntimeException) {
      }
    }
  }

  private fun pumpNextResolve(session: LanDiscoverySession) {
    val nsd = session.nsd ?: return
    while (true) {
      val next = synchronized(lanLock) {
        if (session.finished || session.resolveInFlight) return
        val item = session.pendingResolves.pollFirst() ?: return
        session.resolveInFlight = true
        item
      }

      val callerThread = Thread.currentThread()
      val inDirectCall = AtomicBoolean(true)
      val callbackSeen = AtomicBoolean(false)
      val pumpAgain = AtomicBoolean(false)

      try {
        @Suppress("DEPRECATION")
        nsd.resolveService(next.serviceInfo, object : NsdManager.ResolveListener {
          override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
            if (!callbackSeen.compareAndSet(false, true)) return
            val scheduledRetry = handleLegacyResolveFailure(session, next, errorCode)
            if (scheduledRetry) return
            if (Thread.currentThread() === callerThread && inDirectCall.get()) {
              pumpAgain.set(true)
            } else {
              pumpNextResolve(session)
            }
          }

          override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
            if (!callbackSeen.compareAndSet(false, true)) return
            recordLanRobot(session, serviceInfo)
            synchronized(lanLock) { session.resolveInFlight = false }
            if (Thread.currentThread() === callerThread && inDirectCall.get()) {
              pumpAgain.set(true)
            } else {
              pumpNextResolve(session)
            }
          }
        })
      } catch (_: RuntimeException) {
        if (callbackSeen.compareAndSet(false, true)) {
          synchronized(lanLock) { session.resolveInFlight = false }
          pumpAgain.set(true)
        }
      } finally {
        inDirectCall.set(false)
      }

      if (!pumpAgain.get()) return
    }
  }

  private fun handleLegacyResolveFailure(
    session: LanDiscoverySession,
    item: PendingResolve,
    errorCode: Int,
  ): Boolean {
    val retryRunnable: Runnable? = synchronized(lanLock) {
      if (session.finished) {
        session.resolveInFlight = false
        return false
      }
      if (errorCode == NsdManager.FAILURE_ALREADY_ACTIVE && item.retries < MAX_ALREADY_ACTIVE_RETRIES) {
        session.pendingResolves.addFirst(PendingResolve(item.serviceInfo, item.retries + 1))
        val task = Runnable {
          val shouldPump = synchronized(lanLock) {
            session.resolveRetryRunnable = null
            session.resolveInFlight = false
            !session.finished
          }
          if (shouldPump) pumpNextResolve(session)
        }
        session.resolveRetryRunnable = task
        task
      } else {
        session.resolveInFlight = false
        null
      }
    }
    if (retryRunnable != null) {
      main.postDelayed(retryRunnable, RESOLVE_RETRY_DELAY_MS)
      return true
    }
    return false
  }

  private fun openBoundSocket(
    network: Network?,
    host: String,
    port: Int,
    connectTimeoutMs: Int,
    readTimeoutMs: Int = 0,
  ): Socket {
    val socket = try {
      network?.socketFactory?.createSocket() ?: Socket()
    } catch (_: Throwable) {
      Socket()
    }
    try {
      socket.connect(InetSocketAddress(host, port), connectTimeoutMs)
      if (readTimeoutMs > 0) {
        socket.soTimeout = readTimeoutMs
      }
      return socket
    } catch (e: Throwable) {
      try { socket.close() } catch (_: IOException) {}
      throw e
    }
  }

  private fun tryTcpConnect(network: Network?, host: String, port: Int, timeoutMs: Int): TcpProbeResult {
    return try {
      openBoundSocket(network, host, port, timeoutMs).use {
        TcpProbeResult.OPEN
      }
    } catch (_: ConnectException) {
      TcpProbeResult.REFUSED
    } catch (_: SocketTimeoutException) {
      TcpProbeResult.UNREACHABLE
    } catch (_: IOException) {
      TcpProbeResult.UNREACHABLE
    } catch (_: RuntimeException) {
      TcpProbeResult.UNREACHABLE
    }
  }

  private fun readHttpHeaderBlock(input: BufferedInputStream, maxHeaderBytes: Int = 16_384): ByteArray {
    val out = ByteArrayOutputStream()
    var matchState = 0
    while (out.size() < maxHeaderBytes) {
      val b = input.read()
      if (b < 0) throw IOException("eof_in_headers")
      out.write(b)
      matchState = when (matchState) {
        0 -> if (b == '\r'.code) 1 else 0
        1 -> if (b == '\n'.code) 2 else if (b == '\r'.code) 1 else 0
        2 -> if (b == '\r'.code) 3 else 0
        3 -> if (b == '\n'.code) 4 else if (b == '\r'.code) 1 else 0
        else -> 0
      }
      if (matchState == 4) return out.toByteArray()
    }
    throw IOException("headers_too_large")
  }

  private fun readAsciiLine(input: BufferedInputStream, maxLen: Int = 512): String {
    val out = ByteArrayOutputStream()
    while (out.size() < maxLen) {
      val b = input.read()
      if (b < 0) break
      if (b == '\n'.code) break
      if (b != '\r'.code) out.write(b)
    }
    return out.toString(Charsets.ISO_8859_1.name())
  }

  private fun readBoundedExact(input: BufferedInputStream, count: Long, out: ByteArrayOutputStream, maxTotal: Int) {
    val buf = ByteArray(2048)
    var remaining = count
    while (remaining > 0L) {
      val toRead = minOf(buf.size.toLong(), remaining).toInt()
      val n = input.read(buf, 0, toRead)
      if (n < 0) break
      if (n > 0) {
        val room = maxTotal - out.size()
        if (room > 0) out.write(buf, 0, minOf(n, room))
        remaining -= n.toLong()
      }
    }
  }

  private fun httpGetOverBoundSocket(
    network: Network?,
    host: String,
    port: Int,
    path: String,
  ): RawHttpResponse? {
    if (!isRfc1918Ipv4(host) || port !in 1..65535) return null
    return try {
      openBoundSocket(network, host, port, LAN_HTTP_CONNECT_TIMEOUT_MS, LAN_HTTP_READ_TIMEOUT_MS).use { socket ->
        val request = "GET $path HTTP/1.1\r\n" +
          "Host: $host:$port\r\n" +
          "Accept: application/json\r\n" +
          "Accept-Encoding: identity\r\n" +
          "Connection: close\r\n\r\n"
        val outStream = socket.getOutputStream()
        outStream.write(request.toByteArray(Charsets.ISO_8859_1))
        outStream.flush()

        val inStream = BufferedInputStream(socket.getInputStream(), 4096)
        val headerText = String(readHttpHeaderBlock(inStream), Charsets.ISO_8859_1)
        val lines = headerText.split("\r\n").filter { it.isNotEmpty() }
        val statusCode = lines.firstOrNull()?.split(" ")?.getOrNull(1)?.toIntOrNull() ?: return null

        var contentLength: Long? = null
        var isChunked = false
        for (line in lines.drop(1)) {
          val colon = line.indexOf(':')
          if (colon <= 0) continue
          val key = line.substring(0, colon).trim().lowercase()
          val value = line.substring(colon + 1).trim()
          if (key == "content-length") {
            contentLength = value.toLongOrNull()
          } else if (key == "transfer-encoding" && value.lowercase().contains("chunked")) {
            isChunked = true
          }
        }

        val bodyOut = ByteArrayOutputStream()
        if (isChunked) {
          while (bodyOut.size() < MAX_HTTP_BODY_BYTES) {
            val sizeLine = readAsciiLine(inStream).substringBefore(';').trim()
            if (sizeLine.isEmpty()) break
            val chunkSize = sizeLine.toLongOrNull(16) ?: break
            if (chunkSize <= 0L) break
            readBoundedExact(inStream, chunkSize, bodyOut, MAX_HTTP_BODY_BYTES)
            readAsciiLine(inStream)
          }
        } else if (contentLength != null) {
          readBoundedExact(inStream, contentLength, bodyOut, MAX_HTTP_BODY_BYTES)
        } else {
          val buf = ByteArray(2048)
          while (bodyOut.size() < MAX_HTTP_BODY_BYTES) {
            val n = inStream.read(buf, 0, minOf(buf.size, MAX_HTTP_BODY_BYTES - bodyOut.size()))
            if (n < 0) break
            if (n > 0) bodyOut.write(buf, 0, n)
          }
        }
        RawHttpResponse(statusCode, bodyOut.toString(Charsets.UTF_8.name()))
      }
    } catch (_: IOException) {
      null
    } catch (_: RuntimeException) {
      null
    }
  }

  private fun findJsonKeyValueStart(json: String, key: String): Int {
    val needle = "\"$key\""
    var idx = 0
    while (idx < json.length) {
      val pos = json.indexOf(needle, idx)
      if (pos < 0) return -1
      var cursor = pos + needle.length
      while (cursor < json.length && json[cursor].isWhitespace()) cursor++
      if (cursor < json.length && json[cursor] == ':') {
        cursor++
        while (cursor < json.length && json[cursor].isWhitespace()) cursor++
        return cursor
      }
      idx = pos + needle.length
    }
    return -1
  }

  private fun extractJsonObject(json: String, key: String): String? {
    val start = findJsonKeyValueStart(json, key)
    if (start < 0 || start >= json.length || json[start] != '{') return null
    var depth = 0
    var inString = false
    var escaped = false
    for (i in start until json.length) {
      val ch = json[i]
      if (inString) {
        if (escaped) {
          escaped = false
        } else if (ch == '\\') {
          escaped = true
        } else if (ch == '"') {
          inString = false
        }
        continue
      }
      when (ch) {
        '"' -> inString = true
        '{' -> depth++
        '}' -> {
          depth--
          if (depth == 0) return json.substring(start, i + 1)
        }
      }
    }
    return null
  }

  private fun extractJsonString(json: String, key: String): String? {
    val start = findJsonKeyValueStart(json, key)
    if (start < 0 || start >= json.length || json[start] != '"') return null
    val sb = StringBuilder()
    var i = start + 1
    while (i < json.length && sb.length < MAX_TXT_CHARS) {
      val ch = json[i]
      if (ch == '\\' && i + 1 < json.length) {
        val next = json[i + 1]
        when (next) {
          '"', '\\', '/' -> { sb.append(next); i += 2 }
          'n', 'r', 't' -> { sb.append(' '); i += 2 }
          'u' -> {
            if (i + 5 < json.length) {
              val code = json.substring(i + 2, i + 6).toIntOrNull(16)
              if (code != null && code >= 0x20) sb.append(code.toChar())
              i += 6
            } else {
              break
            }
          }
          else -> { sb.append(next); i += 2 }
        }
        continue
      }
      if (ch == '"') return sanitizeText(sb.toString())
      sb.append(ch)
      i++
    }
    return null
  }

  private fun looksLikeUuid(value: String): Boolean {
    if (value.length != 36) return false
    for (i in value.indices) {
      val ch = value[i]
      val isHyphen = i == 8 || i == 13 || i == 18 || i == 23
      if (isHyphen) {
        if (ch != '-') return false
      } else if (ch !in '0'..'9' && ch !in 'a'..'f' && ch !in 'A'..'F') {
        return false
      }
    }
    return true
  }

  private fun normalizeVersion(raw: String?): String? {
    val clean = sanitizeText(raw) ?: return null
    return clean.removePrefix("v").removePrefix("V").trim().ifEmpty { null }
  }

  private fun buildDisplayName(robotId: String?, model: String?): String? {
    if (robotId != null && !looksLikeUuid(robotId)) return robotId
    if (model != null && robotId != null) {
      val suffix = robotId.replace("-", "").takeLast(4).uppercase()
      return sanitizeText("$model-$suffix")
    }
    return model
  }

  private fun enrichProbedRobot(
    network: Network?,
    host: String,
    brainstemOpen: Boolean,
    otaTcpOpen: Boolean,
    source: String,
    isCancelled: () -> Boolean = { false },
  ): Map<String, Any?>? {
    if (isCancelled()) return null
    var robotId: String? = null
    var model: String? = null
    var firmwareVersion: String? = null
    var otaConfirmed = false
    var healthConfirmed = false

    // 1. Query :13147/v1/ota/status via Wi-Fi-bound raw Socket (works even with usesCleartextTraffic=false).
    val otaStatus = httpGetOverBoundSocket(network, host, LAN_OTA_PORT, "/v1/ota/status")
    if (isCancelled()) return null
    if (otaStatus != null) {
      if (otaStatus.statusCode == 200) {
        val profile = extractJsonObject(otaStatus.body, "profile")
        if (profile != null) {
          otaConfirmed = true
          robotId = extractJsonString(profile, "deviceId")
          model = extractJsonString(profile, "model")
          firmwareVersion = normalizeVersion(
            extractJsonString(profile, "currentVersion")
              ?: extractJsonString(profile, "brainstemVersion"),
          )
        }
      } else if (
        (otaStatus.statusCode == 401 || otaStatus.statusCode == 403) &&
        (otaStatus.body.contains("ota", ignoreCase = true) || otaStatus.body.contains("lanDirectOta"))
      ) {
        otaConfirmed = true
      }
    }

    // If only :13147 was open and /v1/ota/status didn't confirm, check :13147/health for doso-ota fingerprint.
    if (otaTcpOpen && !otaConfirmed) {
      if (isCancelled()) return null
      val otaHealth = httpGetOverBoundSocket(network, host, LAN_OTA_PORT, "/health")
      if (isCancelled()) return null
      if (otaHealth != null && otaHealth.statusCode == 200) {
        val service = extractJsonString(otaHealth.body, "service")
        if (service.equals("doso-ota", ignoreCase = true) || otaHealth.body.contains("\"lanDirectOta\"")) {
          otaConfirmed = true
        }
      }
    }

    // 2. Fallback to :5054/health (accepts BOTH HTTP 200 and HTTP 503 JSON from Rust brainstem).
    if (!otaConfirmed || firmwareVersion == null) {
      if (isCancelled()) return null
      val bsHealth = httpGetOverBoundSocket(network, host, LAN_HEALTH_PORT, "/health")
      if (isCancelled()) return null
      if (bsHealth != null && (bsHealth.statusCode == 200 || bsHealth.statusCode == 503)) {
        val body = bsHealth.body
        val isBrainstemHealth = body.contains("\"brainstem_ready\"") ||
          body.contains("\"cms_state\"") ||
          body.contains("\"motor_output_enabled\"") ||
          body.contains("\"boot_id\"")
        if (isBrainstemHealth) {
          healthConfirmed = true
          if (robotId == null) {
            robotId = extractJsonString(body, "robot_id")
              ?: extractJsonString(body, "device_id")
          }
          if (firmwareVersion == null) {
            firmwareVersion = normalizeVersion(
              extractJsonString(body, "version")
                ?: extractJsonString(body, "release_id"),
            )
          }
        }
      }
    }

    val brainstemReachable = brainstemOpen || healthConfirmed
    if (!brainstemReachable && !otaConfirmed) {
      return null
    }

    val displayName = buildDisplayName(robotId, model)
    return mapOf(
      "host" to host,
      "port" to LAN_BRAINSTEM_PORT,
      "serviceName" to "",
      "robotId" to robotId,
      "displayName" to displayName,
      "model" to model,
      "firmwareVersion" to firmwareVersion,
      "hotspotSsid" to null,
      "apSsid" to null,
      "videoPort" to null,
      "transport" to null,
      "version" to firmwareVersion,
      "brainstemReachable" to brainstemReachable,
      "otaReachable" to otaConfirmed,
      "source" to source,
    )
  }

  private fun startLanSubnetProbe(
    network: Network?,
    targets: List<ProbeTarget>,
    session: LanDiscoverySession,
  ) {
    if (targets.isEmpty()) return

    val poolSize = minOf(LAN_PROBE_CONCURRENCY, targets.size).coerceAtLeast(1)
    val pool = Executors.newFixedThreadPool(poolSize) { runnable ->
      Thread(runnable, "doso-lan-probe").apply { isDaemon = true }
    }
    val attached = synchronized(lanLock) {
      if (session.finished || destroyed) {
        false
      } else {
        session.probeExecutor = pool
        true
      }
    }
    if (!attached) {
      pool.shutdownNow()
      return
    }

    val remaining = AtomicInteger(targets.size)

    fun onOneTargetCompleted() {
      if (remaining.decrementAndGet() != 0) return
      val earlyTask = Runnable {
        finishLanSession(session, errorCode = null, timedOut = false, deliver = true)
      }
      val delayMs = synchronized(lanLock) {
        if (session.finished || destroyed || session.earlyFinishRunnable != null) return
        session.earlyFinishRunnable = earlyTask
        if (session.nsdActive) NSD_GRACE_AFTER_PROBE_MS else 0L
      }
      main.postDelayed(earlyTask, delayMs)
    }

    for (target in targets) {
      try {
        pool.execute {
          try {
            if (destroyed || synchronized(lanLock) { session.finished }) return@execute
            val brainstem = tryTcpConnect(network, target.host, LAN_BRAINSTEM_PORT, LAN_PROBE_TIMEOUT_MS)
            if (destroyed || synchronized(lanLock) { session.finished }) return@execute
            val otaOpen = when {
              brainstem == TcpProbeResult.OPEN -> false // checked & enriched via HTTP /v1/ota/status below
              brainstem == TcpProbeResult.REFUSED || target.isSeed -> {
                tryTcpConnect(network, target.host, LAN_OTA_PORT, LAN_PROBE_TIMEOUT_MS) == TcpProbeResult.OPEN
              }
              else -> false
            }
            if (brainstem == TcpProbeResult.OPEN || otaOpen) {
              if (destroyed || synchronized(lanLock) { session.finished }) return@execute
              val enriched = enrichProbedRobot(
                network = network,
                host = target.host,
                brainstemOpen = brainstem == TcpProbeResult.OPEN,
                otaTcpOpen = otaOpen,
                source = target.source,
                isCancelled = { destroyed || synchronized(lanLock) { session.finished } },
              )
              if (enriched != null) {
                upsertLanRobot(session, "${target.host}:$LAN_BRAINSTEM_PORT", enriched)
              }
            }
          } finally {
            onOneTargetCompleted()
          }
        }
      } catch (_: RuntimeException) {
        onOneTargetCompleted()
      }
    }
    try {
      pool.shutdown()
    } catch (_: RuntimeException) {
    }
  }

  private fun mergeLanRobotRecord(
    existing: Map<String, Any?>,
    incoming: Map<String, Any?>,
  ): Map<String, Any?> {
    val preferIncoming = metadataScore(incoming) > metadataScore(existing)
    val primary = if (preferIncoming) incoming else existing
    val secondary = if (preferIncoming) existing else incoming

    fun pickString(key: String): String? {
      val a = (primary[key] as? String)?.takeIf { it.isNotEmpty() }
      val b = (secondary[key] as? String)?.takeIf { it.isNotEmpty() }
      return a ?: b
    }

    fun pickAny(key: String): Any? = primary[key] ?: secondary[key]

    fun pickBoolOr(key: String): Boolean {
      return (existing[key] == true) || (incoming[key] == true)
    }

    val apSsid = pickString("hotspotSsid") ?: pickString("apSsid")
    val existingSource = existing["source"] as? String
    val incomingSource = incoming["source"] as? String
    val source = when {
      existingSource == "recent" || incomingSource == "recent" -> "recent"
      existingSource == "mdns" || incomingSource == "mdns" -> "mdns"
      else -> incomingSource ?: existingSource ?: "probe"
    }

    return mapOf(
      "host" to primary["host"],
      "port" to primary["port"],
      "serviceName" to (pickString("serviceName") ?: ""),
      "robotId" to pickString("robotId"),
      "displayName" to pickString("displayName"),
      "model" to pickString("model"),
      "firmwareVersion" to pickString("firmwareVersion"),
      "hotspotSsid" to apSsid,
      "apSsid" to apSsid,
      "videoPort" to pickAny("videoPort"),
      "transport" to pickString("transport"),
      "version" to pickString("version"),
      "brainstemReachable" to pickBoolOr("brainstemReachable"),
      "otaReachable" to pickBoolOr("otaReachable"),
      "source" to source,
    )
  }

  private fun upsertLanRobot(
    session: LanDiscoverySession,
    key: String,
    record: Map<String, Any?>,
  ) {
    val host = record["host"] as? String ?: return
    val port = record["port"] as? Int ?: return
    if (!isRfc1918Ipv4(host) || port !in 1..65535) return

    val toEmit: Map<String, Any?>? = synchronized(lanLock) {
      if (session.finished || destroyed) return
      val existing = session.robotsByKey[key]
      if (existing == null) {
        if (session.robotsByKey.size >= MAX_DISCOVERED_SERVICES) return
        session.robotsByKey[key] = record
        record
      } else {
        val merged = mergeLanRobotRecord(existing, record)
        if (merged == existing) {
          null
        } else {
          session.robotsByKey[key] = merged
          merged
        }
      }
    }

    if (toEmit != null) {
      main.post {
        if (destroyed || synchronized(lanLock) { session.finished }) return@post
        try {
          sendEvent("onLanRobotFound", toEmit)
        } catch (_: RuntimeException) {
        }
      }
    }
  }

  private fun recordLanRobot(session: LanDiscoverySession, info: NsdServiceInfo) {
    val built = buildLanRobot(info) ?: return
    val (key, record) = built
    upsertLanRobot(session, key, record)
  }

  private fun buildLanRobot(info: NsdServiceInfo): Pair<String, Map<String, Any?>>? {
    val host = extractRfc1918Host(info) ?: return null
    val port = info.port
    if (port !in 1..65535) return null
    val serviceName = sanitizeText(info.serviceName) ?: ""
    val attrs = try {
      info.attributes
    } catch (_: RuntimeException) {
      null
    }
    val version = txtAttr(attrs, "v")
    val robotId = txtAttr(attrs, "id")
    val displayName = txtAttr(attrs, "name")
    val model = txtAttr(attrs, "model")
    val firmwareVersion = normalizeVersion(txtAttr(attrs, "ver") ?: txtAttr(attrs, "fw"))
    val apSsid = txtAttr(attrs, "ap")
    val videoPort = txtAttr(attrs, "vport")?.toIntOrNull()?.takeIf { it in 1..65535 }
    val transport = txtAttr(attrs, "transport")
    val otaAttrPort = txtAttr(attrs, "ota")?.toIntOrNull()?.takeIf { it in 1..65535 }
    val key = "$host:$port"
    val record = mapOf<String, Any?>(
      "host" to host,
      "port" to port,
      "serviceName" to serviceName,
      "robotId" to robotId,
      "displayName" to displayName,
      "model" to model,
      "firmwareVersion" to firmwareVersion,
      "hotspotSsid" to apSsid,
      "apSsid" to apSsid,
      "videoPort" to videoPort,
      "transport" to transport,
      "version" to version,
      "brainstemReachable" to true,
      "otaReachable" to (otaAttrPort != null),
      "source" to "mdns",
    )
    return key to record
  }

  private fun extractRfc1918Host(info: NsdServiceInfo): String? {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val addresses = try {
        info.hostAddresses
      } catch (_: RuntimeException) {
        emptyList()
      }
      for (address in addresses) {
        if (address is Inet4Address) {
          val host = address.hostAddress
          if (isRfc1918Ipv4(host)) return host
        }
      }
    }
    @Suppress("DEPRECATION")
    val legacyHost = info.host
    if (legacyHost is Inet4Address) {
      val host = legacyHost.hostAddress
      if (isRfc1918Ipv4(host)) return host
    }
    return null
  }

  private fun metadataScore(record: Map<String, Any?>): Int {
    var score = 0
    if (record["robotId"] != null) score += 2
    if (record["displayName"] != null) score += 2
    if (record["model"] != null) score += 2
    if (record["firmwareVersion"] != null) score += 2
    if (record["hotspotSsid"] != null || record["apSsid"] != null) score += 1
    if (record["videoPort"] != null) score += 1
    if (record["transport"] != null) score += 1
    if (record["version"] != null) score += 1
    if ((record["serviceName"] as? String)?.isNotEmpty() == true) score += 1
    if (record["otaReachable"] == true) score += 1
    return score
  }

  private fun matchesRobotServiceType(serviceType: String?): Boolean {
    val normalized = serviceType?.trim()?.trim('.') ?: return false
    return normalized.equals(LAN_SERVICE_TYPE_NORMALIZED, ignoreCase = true) ||
      normalized.equals("$LAN_SERVICE_TYPE_NORMALIZED.local", ignoreCase = true)
  }

  private fun txtAttr(attrs: Map<String, ByteArray?>?, key: String): String? {
    if (attrs.isNullOrEmpty()) return null
    val direct = attrs[key]
    if (direct != null) return sanitizeTxtBytes(direct)
    for ((entryKey, value) in attrs) {
      if (entryKey.equals(key, ignoreCase = true)) {
        return sanitizeTxtBytes(value)
      }
    }
    return null
  }

  private fun sanitizeTxtBytes(raw: ByteArray?): String? {
    if (raw == null || raw.isEmpty()) return null
    val bounded = minOf(raw.size, MAX_TXT_RAW_BYTES)
    val decoded = String(raw, 0, bounded, Charsets.UTF_8)
    return sanitizeText(decoded)
  }

  private fun sanitizeText(raw: String?): String? {
    if (raw == null) return null
    val sb = StringBuilder(minOf(raw.length, MAX_TXT_CHARS))
    for (ch in raw) {
      if (ch == '\uFFFD' || ch.code < 0x20 || ch.code == 0x7F) continue
      if (sb.isEmpty() && ch.isWhitespace()) continue
      sb.append(ch)
      if (sb.length >= MAX_TXT_CHARS) break
    }
    val trimmed = sb.toString().trimEnd()
    return trimmed.ifEmpty { null }
  }

  private fun isRfc1918Ipv4(host: String?): Boolean {
    if (host == null) return false
    val parts = host.split('.')
    if (parts.size != 4) return false
    val octets = IntArray(4)
    for (i in 0..3) {
      val part = parts[i]
      if (part.isEmpty() || part.length > 3) return false
      if (part.length > 1 && part[0] == '0') return false
      var value = 0
      for (ch in part) {
        if (ch !in '0'..'9') return false
        value = value * 10 + (ch - '0')
      }
      if (value !in 0..255) return false
      octets[i] = value
    }
    val a = octets[0]
    val b = octets[1]
    return a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168)
  }

  companion object {
    private const val LAN_SERVICE_TYPE = "_doso-robot._tcp."
    private const val LAN_SERVICE_TYPE_NORMALIZED = "_doso-robot._tcp"
    private const val MULTICAST_LOCK_TAG = "DOSO:robot-lan-discovery"
    private const val EXTRA_RESULTS_UPDATED_KEY = "resultsUpdated"
    private const val ROBOT_HOTSPOT_HOST = "192.168.50.1"
    private const val SCAN_TIMEOUT_MS = 5_000L
    private const val JOIN_DHCP_WAIT_MS = 4_000L
    private const val JOIN_REQUEST_TIMEOUT_MS = 15_000
    private const val JOIN_LOST_GRACE_MS = 20_000L
    private const val DEFAULT_LAN_TIMEOUT_MS = 5_000
    private const val MIN_LAN_TIMEOUT_MS = 1_500
    private const val MAX_LAN_TIMEOUT_MS = 8_000
    private const val NSD_GRACE_AFTER_PROBE_MS = 600L
    private const val MAX_TXT_CHARS = 64
    private const val MAX_TXT_RAW_BYTES = 256
    private const val MAX_HTTP_BODY_BYTES = 32_768
    private const val MAX_DISCOVERED_SERVICES = 32
    private const val MAX_SEED_HOSTS = 16
    private const val MAX_WIDE_SUBNET_TARGETS = 512
    private const val MAX_ALREADY_ACTIVE_RETRIES = 2
    private const val RESOLVE_RETRY_DELAY_MS = 150L
    private const val LAN_BRAINSTEM_PORT = 13145
    private const val LAN_OTA_PORT = 13147
    private const val LAN_HEALTH_PORT = 5054
    private const val LAN_PROBE_TIMEOUT_MS = 450
    private const val LAN_HTTP_CONNECT_TIMEOUT_MS = 600
    private const val LAN_HTTP_READ_TIMEOUT_MS = 800
    private const val LAN_PROBE_CONCURRENCY = 64
    private const val QR_ACTION_RESULT = "expo.modules.robotwifi.QR_RESULT"
    private const val QR_EXTRA_REQUEST_ID = "requestId"
    private const val QR_EXTRA_STATUS = "status"
    private const val QR_EXTRA_PAYLOAD = "payload"
  }
}
