package expo.modules.firmwarecache

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.wifi.WifiInfo
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import com.jcraft.jsch.ChannelExec
import com.jcraft.jsch.ChannelSftp
import com.jcraft.jsch.JSch
import com.jcraft.jsch.SocketFactory
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import org.json.JSONTokener
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NoRouteToHostException
import java.net.Proxy
import java.net.Socket
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.security.MessageDigest
import javax.net.ssl.SSLException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Streams signed firmware packages directly to private app storage with incremental SHA-256
 * verification, and routes direct LAN/hotspot requests & streaming uploads over the active Wi-Fi
 * network when cellular data is simultaneously enabled on Android.
 */
class FirmwareCacheModule : Module() {
  companion object {
    /**
     * Strictly parses a complete JSON object from Brainstem's `:5054/health` endpoint and reads
     * only the top-level boolean `motor_output_enabled` field. Incomplete payloads, non-boolean
     * values, or nested objects carrying a decoy key fail closed (return null).
     */
    internal fun parseBrainstemHealthMotorOutputEnabled(rawJson: String): Boolean? {
      val trimmed = rawJson.trim()
      if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null
      return try {
        val tokener = JSONTokener(trimmed)
        val obj = tokener.nextValue() as? JSONObject ?: return null
        if (tokener.more()) return null
        if (!obj.has("motor_output_enabled")) return null
        val raw = obj.get("motor_output_enabled")
        if (raw is Boolean) raw else null
      } catch (_: Throwable) {
        null
      }
    }

    internal fun parseOtaHealthLanDirectEnabled(rawJson: String): Boolean {
      val trimmed = rawJson.trim()
      if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return false
      return try {
        val tokener = JSONTokener(trimmed)
        val obj = tokener.nextValue() as? JSONObject ?: return false
        if (tokener.more()) return false
        obj.has("lanDirectOta") && obj.get("lanDirectOta") == true
      } catch (_: Throwable) {
        false
      }
    }
    private const val CACHE_DIR_NAME = "doso-firmware-cache"
    private const val MAX_REDIRECTS = 5
    private const val CHUNK_BYTES = FirmwareCacheCore.CHUNK_BYTES
    private const val LAN_IO_BUFFER_BYTES = 8 * 1024
    private const val PROGRESS_INTERVAL_MS = FirmwareCacheCore.PROGRESS_INTERVAL_MS
    private val SAFE_USER_REGEX = Regex("^[A-Za-z0-9._-]{1,32}$")
    private val ALLOWED_SERVICE_UNITS = listOf(
      "doso-ota.service",
      "doso-brainstem.service",
      "doso-cloud-link.service",
      "doso-ops-tunnel.service",
      "doso-voice.service",
      "lt-stack.target",
      "lt-host.service",
      "lt-driver.service",
      "lt-lidar.service",
      "lt-slam.service",
      "lt-maps.service",
      "lt-nav.service",
      "lt-terrain.service",
      "lt-explore.service",
      "lt-camera.service",
    )
    private val ALLOWED_SERVICE_ACTIONS = setOf("start", "restart", "stop")
  }

  // Dedicated executors isolate LingTu E-STOP POST from safety reads, slow map previews,
  // WHEP signaling, OTA transfers, and Expo's shared AsyncFunction HandlerThread.
  private val lanEstopExecutor: ExecutorService = Executors.newCachedThreadPool()
  private val lanSafetyExecutor: ExecutorService = Executors.newFixedThreadPool(4)
  private val lanGeneralExecutor: ExecutorService = Executors.newFixedThreadPool(6)
  private val otaTransferExecutor: ExecutorService = Executors.newFixedThreadPool(4)
  private val lanDeadlineScheduler: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
  private val activeLanRequests = ConcurrentHashMap<String, LanRequestHandle>()
  private val allActiveHandles = ConcurrentHashMap.newKeySet<LanRequestHandle>()
  private val cacheCore = FirmwareCacheCore()
  private val moduleDestroyed = AtomicBoolean(false)

  private fun runOnOtaExecutor(promise: Promise, errorCode: String = "OTA_ERROR", block: () -> Any?) {
    if (moduleDestroyed.get()) {
      promise.reject(errorCode, "module_destroyed", null)
      return
    }
    try {
      otaTransferExecutor.execute {
        if (moduleDestroyed.get()) {
          promise.reject(errorCode, "module_destroyed", null)
          return@execute
        }
        try {
          promise.resolve(block())
        } catch (e: Throwable) {
          promise.reject(errorCode, e.message ?: "ota_operation_failed", e)
        }
      }
    } catch (e: Throwable) {
      promise.reject(errorCode, e.message ?: "ota_dispatch_failed", e)
    }
  }

  private class LanRequestHandle {
    val cancelled = AtomicBoolean(false)
    val timedOut = AtomicBoolean(false)
    private val lock = Any()
    private var resource: Closeable? = null

    fun attach(closeable: Closeable) {
      val closeNow = synchronized(lock) {
        if (cancelled.get() || timedOut.get()) {
          true
        } else {
          resource = closeable
          false
        }
      }
      if (closeNow) {
        try { closeable.close() } catch (_: Throwable) {}
        throw IOException(if (timedOut.get()) "lan_http_timeout" else "lan_request_cancelled")
      }
    }

    fun detach(closeable: Closeable) {
      synchronized(lock) {
        if (resource === closeable) {
          resource = null
        }
      }
    }

    fun timeout() {
      val target = synchronized(lock) {
        timedOut.set(true)
        val current = resource
        resource = null
        current
      }
      if (target != null) {
        try { target.close() } catch (_: Throwable) {}
      }
    }

    fun cancel() {
      val target = synchronized(lock) {
        cancelled.set(true)
        val current = resource
        resource = null
        current
      }
      if (target != null) {
        try { target.close() } catch (_: Throwable) {}
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("DosoFirmwareCache")

    Events("onTransferProgress")

    Function("getAppUpdateContext") {
      val context = appContext.reactContext
      val pkg = context?.packageName ?: ""
      var versionName = ""
      val versionCode = try {
        if (context != null) {
          @Suppress("DEPRECATION")
          val info = context.packageManager.getPackageInfo(pkg, 0)
          versionName = info.versionName ?: ""
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode.toInt() else info.versionCode
        } else {
          0
        }
      } catch (_: Throwable) {
        0
      }
      val defaultChannel = when {
        pkg.endsWith(".qa") || pkg.endsWith(".dev") -> "qa"
        else -> "prod"
      }
      mapOf(
        "packageName" to pkg,
        "versionName" to versionName,
        "versionCode" to versionCode,
        "defaultOtaChannel" to defaultChannel,
      )
    }

    Function("canRequestPackageInstalls") {
      val context = appContext.reactContext ?: return@Function false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return@Function true
      try {
        context.packageManager.canRequestPackageInstalls()
      } catch (_: Throwable) {
        false
      }
    }

    AsyncFunction("readMetadata") { promise: Promise ->
      runOnOtaExecutor(promise, "CACHE_ERROR") {
        cacheCore.readMetadata(cacheDir())
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("writeMetadata") { json: String, promise: Promise ->
      runOnOtaExecutor(promise, "CACHE_ERROR") {
        cacheCore.writeMetadata(cacheDir(), json)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("hasFile") { cacheKey: String, expectedSize: Double, promise: Promise ->
      runOnOtaExecutor(promise, "CACHE_ERROR") {
        cacheCore.hasFile(cacheDir(), cacheKey, expectedSize.toLong())
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("hasVerifiedFile") { cacheKey: String, expectedSize: Double, expectedSha256: String, promise: Promise ->
      runOnOtaExecutor(promise, "CACHE_ERROR") {
        cacheCore.hasVerifiedFile(cacheDir(), cacheKey, expectedSize.toLong(), expectedSha256)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("deleteFile") { cacheKey: String, promise: Promise ->
      runOnOtaExecutor(promise, "CACHE_ERROR") {
        cacheCore.deleteFile(cacheDir(), cacheKey)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("clearCache") { promise: Promise ->
      runOnOtaExecutor(promise, "CACHE_ERROR") {
        cacheCore.clearFirmwareCache(cacheDir())
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("pruneStaleApks") { keepCacheKey: String, promise: Promise ->
      runOnOtaExecutor(promise, "CACHE_ERROR") {
        cacheCore.pruneStaleApks(cacheDir(), keepCacheKey)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("installCachedApk") { cacheKey: String ->
      val safeKey = FirmwareCacheCore.validateCacheKey(cacheKey)
      if (!safeKey.endsWith(".apk", ignoreCase = true)) {
        throw IllegalArgumentException("apk_cache_key_invalid")
      }
      val context = appContext.reactContext
        ?: throw IllegalStateException("context_unavailable")
      val apkFile = File(cacheDir(), safeKey)
      if (!apkFile.isFile || apkFile.length() <= 0L) {
        throw IOException("cached_apk_missing")
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
        val permIntent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${context.packageName}"),
        )
        val activity = appContext.currentActivity
        if (activity != null) {
          activity.startActivity(permIntent)
        } else {
          permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          context.startActivity(permIntent)
        }
        return@AsyncFunction "permission_required"
      }
      val uri = FileProvider.getUriForFile(
        context,
        "${context.packageName}.apkprovider",
        apkFile,
      )
      val installIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      val activity = appContext.currentActivity
      try {
        if (activity != null) {
          activity.startActivity(installIntent)
        } else {
          installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          context.startActivity(installIntent)
        }
      } catch (_: android.content.ActivityNotFoundException) {
        throw IOException("apk_installer_unavailable")
      }
      "installing"
    }

    AsyncFunction("lanHttp") { method: String, urlString: String, bodyText: String?, rawHeaders: Map<String, Any?>?, timeoutMs: Double?, promise: Promise ->
      dispatchLanRequest(
        requestId = null,
        method = method,
        allowedMethods = setOf("GET", "POST", "PUT", "PATCH", "DELETE"),
        urlString = urlString,
        bodyText = bodyText,
        rawHeaders = rawHeaders,
        defaultContentType = null,
        includeHeaders = true,
        timeoutMs = timeoutMs,
        promise = promise,
      )
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("lanHttpCancellable") { requestId: String, method: String, urlString: String, bodyText: String?, rawHeaders: Map<String, Any?>?, timeoutMs: Double?, promise: Promise ->
      dispatchLanRequest(
        requestId = requestId.trim().takeIf { it.isNotEmpty() && it.length <= 128 },
        method = method,
        allowedMethods = setOf("GET", "POST", "PUT", "PATCH", "DELETE"),
        urlString = urlString,
        bodyText = bodyText,
        rawHeaders = rawHeaders,
        defaultContentType = null,
        includeHeaders = true,
        timeoutMs = timeoutMs,
        promise = promise,
      )
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("lanRequest") { method: String, urlString: String, jsonBody: String?, timeoutMs: Double?, promise: Promise ->
      dispatchLanRequest(
        requestId = null,
        method = method,
        allowedMethods = setOf("GET", "POST", "PATCH", "DELETE"),
        urlString = urlString,
        bodyText = jsonBody,
        rawHeaders = null,
        defaultContentType = if (jsonBody != null) "application/json" else null,
        includeHeaders = false,
        timeoutMs = timeoutMs,
        promise = promise,
      )
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("lanRequestCancellable") { requestId: String, method: String, urlString: String, jsonBody: String?, timeoutMs: Double?, promise: Promise ->
      dispatchLanRequest(
        requestId = requestId.trim().takeIf { it.isNotEmpty() && it.length <= 128 },
        method = method,
        allowedMethods = setOf("GET", "POST", "PATCH", "DELETE"),
        urlString = urlString,
        bodyText = jsonBody,
        rawHeaders = null,
        defaultContentType = if (jsonBody != null) "application/json" else null,
        includeHeaders = false,
        timeoutMs = timeoutMs,
        promise = promise,
      )
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("cancelLanRequest") { requestId: String ->
      val key = requestId.trim()
      if (key.isNotEmpty()) {
        activeLanRequests.remove(key)?.cancel()
      }
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("internetGet") { urlString: String, timeoutMs: Double?, promise: Promise ->
      runOnOtaExecutor(promise, "INTERNET_HTTP_ERROR") {
        executeInternetGet(urlString, timeoutMs?.toInt() ?: 12_000)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("downloadFile") { urlString: String, cacheKey: String, expectedSize: Double, expectedSha256: String, promise: Promise ->
      runOnOtaExecutor(promise, "DOWNLOAD_ERROR") {
        val result = cacheCore.downloadToCache(
          dir = cacheDir(),
          cacheKey = cacheKey,
          expectedBytes = expectedSize.toLong(),
          expectedSha256 = expectedSha256,
          openConnection = { offset -> openDownloadConnection(urlString, offset) },
          onProgress = { transferred, total -> emitProgress(FirmwareCacheCore.validateCacheKey(cacheKey), "download", transferred, total) },
          isCancelled = { moduleDestroyed.get() },
        )
        mapOf(
          "cacheKey" to result.cacheKey,
          "sizeBytes" to result.sizeBytes.toDouble(),
          "sha256" to result.sha256,
        )
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("uploadFile") { cacheKey: String, uploadUrlString: String, promise: Promise ->
      runOnOtaExecutor(promise, "UPLOAD_ERROR") {
        val safeKey = FirmwareCacheCore.validateCacheKey(cacheKey)
        val file = File(cacheDir(), safeKey)
        if (!file.isFile || file.length() <= 0L) {
          throw IOException("cached_artifact_missing")
        }
        val url = validateLanUploadUrl(uploadUrlString)
        val totalBytes = file.length()
        val uploadHandle = LanRequestHandle()
        allActiveHandles.add(uploadHandle)

        try {
          if (url.protocol == "http") {
            executeLanHttpSocketRequest(
              method = "PUT",
              url = url,
              bodyBytes = null,
              contentType = "application/octet-stream",
              uploadFile = file,
              progressKey = safeKey,
              timeoutMs = 60_000,
              maxResponseBytes = 131_072,
              requestHandle = uploadHandle,
            )
          } else {
            val conn = openLanConnection(url).apply {
              requestMethod = "PUT"
              doOutput = true
              doInput = true
              connectTimeout = 10_000
              readTimeout = 60_000
              instanceFollowRedirects = false
              setFixedLengthStreamingMode(totalBytes)
              setRequestProperty("Content-Type", "application/octet-stream")
              setRequestProperty("Accept", "application/json")
              setRequestProperty("Accept-Encoding", "identity")
            }

            try {
              val buffer = ByteArray(CHUNK_BYTES)
              var sent = 0L
              var lastEmit = 0L

              FileInputStream(file).use { input ->
                conn.outputStream.use { output ->
                  while (true) {
                    if (moduleDestroyed.get()) throw IOException("upload_cancelled")
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count == 0) continue
                    output.write(buffer, 0, count)
                    sent += count.toLong()
                    val now = System.currentTimeMillis()
                    if (now - lastEmit >= PROGRESS_INTERVAL_MS || sent == totalBytes) {
                      lastEmit = now
                      emitProgress(safeKey, "upload", sent, totalBytes)
                    }
                  }
                  output.flush()
                }
              }

              val status = conn.responseCode
              val stream = if (status in 200..399) conn.inputStream else conn.errorStream
              val bodyText = readStreamBoundedUtf8(stream, 131_072)

              mapOf(
                "status" to status,
                "body" to bodyText,
              )
            } finally {
              conn.disconnect()
            }
          }
        } catch (e: Throwable) {
          android.util.Log.e("DosoFirmwareCache", "uploadFile failed ($safeKey -> $url): ${e.message}", e)
          throw e
        } finally {
          allActiveHandles.remove(uploadHandle)
        }
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("bootstrapRobotOta") { hostRaw: String, portNum: Double, usernameRaw: String, password: String, agentCacheKey: String, expectedSha256: String, verifyKeyPem: String, promise: Promise ->
      runOnOtaExecutor(promise, "BOOTSTRAP_ERROR") {
        val host = hostRaw.trim()
        val port = portNum.toInt().coerceIn(1, 65535)
        validateLanUploadUrl("http://$host:$port")
        val username = usernameRaw.trim()
        if (!SAFE_USER_REGEX.matches(username)) {
          throw IllegalArgumentException("ssh_username_invalid")
        }
        if (password.isEmpty() || password.contains('\u0000') || password.contains('\n') || password.contains('\r')) {
          throw IllegalArgumentException("ssh_password_invalid")
        }
        val safeKey = FirmwareCacheCore.validateCacheKey(agentCacheKey)
        val agentFile = File(cacheDir(), safeKey)
        if (!agentFile.isFile || agentFile.length() <= 0L) {
          throw IOException("bootstrap_agent_missing")
        }
        val normalizedSha = expectedSha256.trim().lowercase()
        if (!FirmwareCacheCore.isValidSha256Hex(normalizedSha)) {
          throw IllegalArgumentException("artifact_hash_invalid")
        }
        val actualLocalSha = FirmwareCacheCore.computeFileSha256(agentFile)
        if (actualLocalSha != normalizedSha) {
          throw IOException("artifact_hash_mismatch")
        }
        val pubPem = verifyKeyPem.trim() + "\n"
        if (!pubPem.contains("-----BEGIN PUBLIC KEY-----")) {
          throw IllegalArgumentException("verify_key_invalid")
        }

        val jsch = JSch()
        val session = jsch.getSession(username, host, port)
        session.setPassword(password)
        session.setConfig("StrictHostKeyChecking", "no")
        session.setConfig("PreferredAuthentications", "password,keyboard-interactive")
        session.setSocketFactory(createWifiBoundSocketFactory(host))

        try {
          session.connect(12_000)

          // Step 1: Preflight architecture, Rust brainstem base & motor safety check
          val pre = execSshCommand(
            session,
            "printf 'ARCH=%s\\n' \"$(uname -m)\"; " +
              "printf 'BS_LOAD=%s\\n' \"$(systemctl show -p LoadState --value doso-brainstem.service 2>/dev/null || echo not-found)\"",
            null,
            10_000,
          )
          val arch = pre.stdout.lineSequence().firstOrNull { it.startsWith("ARCH=") }?.removePrefix("ARCH=")?.trim() ?: ""
          if (arch != "aarch64") {
            throw IOException("bootstrap_arch_unsupported:$arch")
          }
          val bsLoad = pre.stdout.lineSequence().firstOrNull { it.startsWith("BS_LOAD=") }?.removePrefix("BS_LOAD=")?.trim() ?: ""
          if (bsLoad != "loaded") {
            throw IOException("legacy_robot_migration_required")
          }
          // Read the complete Brainstem health payload independently (supports multiline JSON)
          // and proceed ONLY when top-level motor_output_enabled is strictly boolean false.
          val healthRes = execSshCommand(
            session,
            "curl -sS --max-time 2 http://127.0.0.1:5054/health 2>/dev/null || echo '{}'",
            null,
            6_000,
          )
          when (parseBrainstemHealthMotorOutputEnabled(healthRes.stdout)) {
            false -> Unit // Confirmed motors disabled; safe to run privileged bootstrap installer.
            true -> throw IOException("motor_output_enabled")
            null -> throw IOException("safety_check_unreachable")
          }

          // Step 2: Stream verified ARM64 doso-ota binary, verify pubkey & installer over SFTP
          val tag = System.currentTimeMillis().toString(36)
          val remoteBin = "/tmp/.doso_ota_boot_$tag"
          val remotePub = "/tmp/.doso_ota_pub_$tag"
          val remoteScript = "/tmp/.doso_ota_install_$tag.sh"
          val installScript = buildBootstrapInstallScript(remoteBin, remotePub, remoteScript, normalizedSha)
          val totalBytes = agentFile.length()
          val sftp = session.openChannel("sftp") as ChannelSftp
          try {
            sftp.connect(12_000)
            FileInputStream(agentFile).use { input ->
              BufferedOutputStream(sftp.put(remoteBin), CHUNK_BYTES).use { output ->
                val buffer = ByteArray(CHUNK_BYTES)
                var sent = 0L
                var lastEmit = 0L
                while (true) {
                  val count = input.read(buffer)
                  if (count < 0) break
                  output.write(buffer, 0, count)
                  sent += count.toLong()
                  val now = System.currentTimeMillis()
                  if (now - lastEmit >= PROGRESS_INTERVAL_MS || sent == totalBytes) {
                    lastEmit = now
                    emitProgress(safeKey, "bootstrap", sent, totalBytes)
                  }
                }
                output.flush()
              }
            }
            sftp.put(pubPem.toByteArray(Charsets.UTF_8).inputStream(), remotePub)
            sftp.put((installScript + "\n").toByteArray(Charsets.UTF_8).inputStream(), remoteScript)
            sftp.chmod(0b111_000_000, remoteScript)
          } finally {
            if (sftp.isConnected) sftp.disconnect()
          }

          // Step 3: Install atomically via root/sudo, preserving identity/cloud token & enabling LAN signed-only OTA.
          var installRes = execSshCommand(
            session,
            "if [ \"\$(id -u)\" -eq 0 ]; then bash '$remoteScript'; else sudo -n bash '$remoteScript'; fi",
            null,
            45_000,
          )
          if (installRes.exitCode != 0 && !installRes.stdout.contains("BOOTSTRAP_OK")) {
            val firstErr = installRes.stderr
            if (firstErr.contains("password", ignoreCase = true) || firstErr.contains("sudo", ignoreCase = true)) {
              installRes = execSshCommand(
                session,
                "sudo -S -p '' bash '$remoteScript'",
                "$password\n",
                45_000,
              )
            }
          }
          if (installRes.exitCode != 0 || !installRes.stdout.contains("BOOTSTRAP_OK")) {
            val detail = (installRes.stderr + "\n" + installRes.stdout).trim()
            android.util.Log.e("DosoFirmwareCache", "bootstrap_install_failed (rc=${installRes.exitCode}): $detail")
            if (detail.contains("incorrect password", ignoreCase = true) || detail.contains("Sorry, try again", ignoreCase = true)) {
              throw IOException("ssh_auth_failed")
            }
            if (detail.contains("LEGACY_ROBOT_MIGRATION_REQUIRED")) {
              throw IOException("legacy_robot_migration_required")
            }
            if (detail.contains("ROBOT_CAN_MAPPING_MISSING")) {
              throw IOException("robot_can_mapping_missing")
            }
            throw IOException("bootstrap_install_failed:${detail.takeLast(240)}")
          }

          val devId = installRes.stdout.lineSequence().firstOrNull { it.startsWith("DEVICE_ID=") }?.removePrefix("DEVICE_ID=")?.trim() ?: ""
          val hwRev = installRes.stdout.lineSequence().firstOrNull { it.startsWith("HW_REV=") }?.removePrefix("HW_REV=")?.trim() ?: ""
          val udevMapped = installRes.stdout.lineSequence().firstOrNull { it.startsWith("UDEV_MAPPED=") }?.removePrefix("UDEV_MAPPED=")?.trim() == "1"
          mapOf(
            "ok" to true,
            "lanDirectOta" to true,
            "deviceId" to devId,
            "hardwareRevision" to hwRev,
            "udevMapped" to udevMapped,
            "services" to parseServiceStatusLines(installRes.stdout),
          )
        } catch (e: com.jcraft.jsch.JSchException) {
          val msg = e.message ?: ""
          if (msg.contains("Auth fail", ignoreCase = true) || msg.contains("Auth cancel", ignoreCase = true)) {
            throw IOException("ssh_auth_failed")
          }
          throw IOException("ssh_connect_failed:$msg")
        } finally {
          if (session.isConnected) session.disconnect()
        }
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("inspectRobotServices") { hostRaw: String, portNum: Double, usernameRaw: String, password: String, promise: Promise ->
      runOnOtaExecutor(promise, "SSH_ERROR") {
        val (host, port, username) = validateSshTarget(hostRaw, portNum, usernameRaw, password)
        var session: com.jcraft.jsch.Session? = null
        try {
          session = openWifiBoundSshSession(host, port, username, password)
          val res = execSshCommand(session, buildInspectServicesCommand(), null, 12_000)
          if (res.exitCode != 0 && !res.stdout.contains("SVC=")) {
            throw IOException("service_control_failed:${(res.stderr + "\n" + res.stdout).trim().takeLast(200)}")
          }
          buildServicesResponseMap(res.stdout)
        } catch (e: com.jcraft.jsch.JSchException) {
          mapJschException(e)
        } finally {
          if (session?.isConnected == true) session.disconnect()
        }
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("controlRobotService") { hostRaw: String, portNum: Double, usernameRaw: String, password: String, unitRaw: String, actionRaw: String, promise: Promise ->
      runOnOtaExecutor(promise, "SSH_ERROR") {
        val (host, port, username) = validateSshTarget(hostRaw, portNum, usernameRaw, password)
        val unit = unitRaw.trim()
        val action = actionRaw.trim().lowercase()
        if (unit != "all" && unit !in ALLOWED_SERVICE_UNITS) {
          throw IllegalArgumentException("service_unit_not_allowed")
        }
        if (action !in ALLOWED_SERVICE_ACTIONS || (unit == "all" && action == "stop")) {
          throw IllegalArgumentException("service_action_not_allowed")
        }

        var session: com.jcraft.jsch.Session? = null
        try {
          session = openWifiBoundSshSession(host, port, username, password)
          // Safety lock: never stop or restart brainstem while motor output is enabled.
          val touchesRunningBrainstem = (unit == "doso-brainstem.service" && (action == "stop" || action == "restart"))
            || (unit == "all" && action == "restart")
          if (touchesRunningBrainstem) {
            val h = execSshCommand(
              session,
              "curl -sS --max-time 2 http://127.0.0.1:5054/health 2>/dev/null || echo '{}'",
              null,
              6_000,
            )
            when (parseBrainstemHealthMotorOutputEnabled(h.stdout)) {
              false -> Unit // Confirmed motors disabled; safe to stop/restart brainstem.
              true -> throw IOException("motor_output_enabled")
              null -> throw IOException("safety_check_unreachable")
            }
          }

          val tag = System.currentTimeMillis().toString(36)
          val remoteScript = "/tmp/.doso_svc_$tag.sh"
          val scriptBody = buildControlServiceScript(remoteScript, unit, action)
          val sftp = session.openChannel("sftp") as ChannelSftp
          try {
            sftp.connect(10_000)
            sftp.put((scriptBody + "\n").toByteArray(Charsets.UTF_8).inputStream(), remoteScript)
            sftp.chmod(0b111_000_000, remoteScript)
          } finally {
            if (sftp.isConnected) sftp.disconnect()
          }

          val res = execRootOrSudoScript(session, password, remoteScript, "SVC_OK", 35_000)
          if (res.exitCode != 0 || !res.stdout.contains("SVC_OK")) {
            val detail = (res.stderr + "\n" + res.stdout).trim()
            if (detail.contains("incorrect password", ignoreCase = true) || detail.contains("Sorry, try again", ignoreCase = true)) {
              throw IOException("ssh_auth_failed")
            }
            throw IOException("service_control_failed:${detail.takeLast(220)}")
          }
          buildServicesResponseMap(res.stdout)
        } catch (e: com.jcraft.jsch.JSchException) {
          mapJschException(e)
        } finally {
          if (session?.isConnected == true) session.disconnect()
        }
      }
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      moduleDestroyed.set(true)
      val pending = (activeLanRequests.values + allActiveHandles).toSet()
      activeLanRequests.clear()
      allActiveHandles.clear()
      for (handle in pending) {
        handle.cancel()
      }
      lanDeadlineScheduler.shutdownNow()
      lanEstopExecutor.shutdownNow()
      lanSafetyExecutor.shutdownNow()
      lanGeneralExecutor.shutdownNow()
      otaTransferExecutor.shutdownNow()
    }
  }

  private fun isLanEstopTrigger(method: String, url: URL): Boolean {
    if (method != "POST") return false
    val path = (url.path ?: "").lowercase()
    return path.endsWith("/safety/modes/estop") || path.endsWith("/api/estop")
  }

  private fun isLanSafetyPath(url: URL): Boolean {
    val path = (url.path ?: "").lowercase()
    return path.endsWith("/safety/modes/estop")
      || path.endsWith("/mode/stop")
      || path.endsWith("/estop/reset")
      || path.contains("/safety/")
  }

  private fun remainingTimeoutMs(deadlineElapsedMs: Long?, fallbackMs: Int): Int {
    if (deadlineElapsedMs == null) return fallbackMs
    val remaining = (deadlineElapsedMs - SystemClock.elapsedRealtime()).toInt()
    if (remaining <= 0) throw IOException("lan_http_timeout")
    return remaining
  }

  private fun dispatchLanRequest(
    requestId: String?,
    method: String,
    allowedMethods: Set<String>,
    urlString: String,
    bodyText: String?,
    rawHeaders: Map<String, Any?>?,
    defaultContentType: String?,
    includeHeaders: Boolean,
    timeoutMs: Double?,
    promise: Promise,
  ) {
    if (moduleDestroyed.get()) {
      promise.reject("LAN_HTTP_ERROR", "module_destroyed", null)
      return
    }
    val cleanMethod = method.trim().uppercase()
    if (cleanMethod !in allowedMethods) {
      promise.reject("LAN_HTTP_INVALID", "lan_method_invalid", null)
      return
    }
    // Parse URL syntax on Main without blocking DNS (non-numeric hostnames resolve on worker).
    val url = try {
      parseLanUrlSyntax(urlString)
    } catch (e: Throwable) {
      promise.reject("LAN_HTTP_INVALID", e.message ?: "lan_url_invalid", e)
      return
    }
    val cleanHeaders = try {
      sanitizeLanHeaders(rawHeaders)
    } catch (e: Throwable) {
      promise.reject("LAN_HTTP_INVALID", e.message ?: "lan_headers_invalid", e)
      return
    }
    val timeout = (timeoutMs?.toInt() ?: 8_000).coerceIn(1_500, 60_000)
    val deadlineElapsedMs = SystemClock.elapsedRealtime() + timeout
    val handle = LanRequestHandle()
    allActiveHandles.add(handle)
    if (requestId != null) {
      activeLanRequests.put(requestId, handle)?.cancel()
    }
    val deadlineFuture = try {
      lanDeadlineScheduler.schedule({ handle.timeout() }, timeout.toLong(), TimeUnit.MILLISECONDS)
    } catch (_: Throwable) {
      null
    }
    val executor = when {
      isLanEstopTrigger(cleanMethod, url) -> lanEstopExecutor
      isLanSafetyPath(url) -> lanSafetyExecutor
      else -> lanGeneralExecutor
    }
    try {
      executor.execute {
        try {
          if (moduleDestroyed.get() || handle.cancelled.get()) {
            throw IOException("lan_request_cancelled")
          }
          if (handle.timedOut.get()) {
            throw IOException("lan_http_timeout")
          }
          validateLanHostResolved(url)
          val remainingMs = remainingTimeoutMs(deadlineElapsedMs, timeout)
          val result = if (url.protocol == "http") {
            executeLanHttpSocketRequest(
              method = cleanMethod,
              url = url,
              bodyBytes = bodyText?.toByteArray(Charsets.UTF_8),
              contentType = defaultContentType,
              uploadFile = null,
              progressKey = null,
              timeoutMs = remainingMs,
              maxResponseBytes = 2_097_152,
              extraHeaders = cleanHeaders,
              deadlineElapsedMs = deadlineElapsedMs,
              requestHandle = handle,
            )
          } else {
            val conn = openLanConnection(url).apply {
              requestMethod = cleanMethod
              connectTimeout = minOf(remainingMs, 10_000)
              readTimeout = remainingMs
              instanceFollowRedirects = false
              if (!includeHeaders) setRequestProperty("Accept", "application/json")
              setRequestProperty("Accept-Encoding", "identity")
              for ((k, v) in cleanHeaders) {
                setRequestProperty(k, v)
              }
              if (bodyText != null) {
                doOutput = true
                if (defaultContentType != null) {
                  setRequestProperty("Content-Type", defaultContentType)
                }
              }
            }
            val connCloser = Closeable { conn.disconnect() }
            handle.attach(connCloser)
            try {
              if (bodyText != null) {
                val bytes = bodyText.toByteArray(Charsets.UTF_8)
                conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
              }
              val status = conn.responseCode
              val expectedLength = conn.contentLengthLong
              if (expectedLength > 2_097_152L) {
                throw IOException("lan_response_too_large")
              }
              val stream = if (status in 200..399) conn.inputStream else conn.errorStream
              val body = readStreamBoundedUtf8(stream, 2_097_152, deadlineElapsedMs, handle, expectedLength)
              if (includeHeaders) {
                val responseHeaders = LinkedHashMap<String, String>()
                for ((k, values) in conn.headerFields) {
                  if (k != null && !values.isNullOrEmpty()) {
                    responseHeaders[k.lowercase()] = values.last()
                  }
                }
                mapOf(
                  "status" to status,
                  "body" to body,
                  "headers" to responseHeaders,
                )
              } else {
                mapOf(
                  "status" to status,
                  "body" to body,
                )
              }
            } finally {
              handle.detach(connCloser)
              conn.disconnect()
            }
          }
          if (includeHeaders) {
            promise.resolve(result)
          } else {
            promise.resolve(
              mapOf(
                "status" to (result["status"] ?: 0),
                "body" to (result["body"] ?: ""),
              ),
            )
          }
        } catch (e: Throwable) {
          val msg = when {
            handle.cancelled.get() -> "lan_request_cancelled"
            handle.timedOut.get() -> "lan_http_timeout"
            else -> e.message ?: "lan_request_failed"
          }
          if (msg != "lan_request_cancelled") {
            android.util.Log.e("DosoFirmwareCache", "LAN HTTP failed ($cleanMethod $url): $msg", e)
          }
          promise.reject("LAN_HTTP_ERROR", msg, e)
        } finally {
          deadlineFuture?.cancel(false)
          allActiveHandles.remove(handle)
          if (requestId != null) {
            activeLanRequests.remove(requestId, handle)
          }
        }
      }
    } catch (e: Throwable) {
      deadlineFuture?.cancel(false)
      allActiveHandles.remove(handle)
      if (requestId != null) {
        activeLanRequests.remove(requestId, handle)
      }
      promise.reject("LAN_HTTP_ERROR", e.message ?: "lan_dispatch_failed", e)
    }
  }

  private fun cacheDir(): File {
    val context: Context = appContext.reactContext
      ?: throw IllegalStateException("context_unavailable")
    val dir = File(context.filesDir, CACHE_DIR_NAME)
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  private fun ipv4ToLong(host: String): Long? {
    val parts = host.trim().split('.')
    if (parts.size != 4) return null
    var out = 0L
    for (p in parts) {
      val v = p.toIntOrNull() ?: return null
      if (v !in 0..255) return null
      out = (out shl 8) or v.toLong()
    }
    return out
  }

  private fun ipMatchesLinkProperties(targetHost: String?, props: LinkProperties?): Boolean {
    if (targetHost == null || props == null) return false
    val targetLong = ipv4ToLong(targetHost) ?: return false
    for (linkAddr in props.linkAddresses) {
      val addr = linkAddr.address
      if (addr !is Inet4Address) continue
      val selfLong = ipv4ToLong(addr.hostAddress ?: "") ?: continue
      val prefix = linkAddr.prefixLength.coerceIn(1, 32)
      val mask = ((-1L) shl (32 - prefix)) and 0xFFFFFFFFL
      if ((targetLong and mask) == (selfLong and mask)) {
        return true
      }
    }
    return false
  }

  private fun findActiveWifiNetwork(targetHost: String? = null): Network? {
    val context = appContext.reactContext ?: return null
    val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      ?: return null
    val candidates = ArrayList<Network>()
    val bound = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      try { connectivity.boundNetworkForProcess } catch (_: Throwable) { null }
    } else {
      null
    }
    if (bound != null) candidates.add(bound)
    val active = connectivity.activeNetwork
    if (active != null && active != bound) candidates.add(active)
    @Suppress("DEPRECATION")
    for (network in connectivity.allNetworks) {
      if (network != active && network != bound) candidates.add(network)
    }
    val wifiCandidates = ArrayList<Network>()
    for (network in candidates) {
      val caps = connectivity.getNetworkCapabilities(network) ?: continue
      if (!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) continue
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue
      wifiCandidates.add(network)
    }
    // 1. Prefer the Wi-Fi network whose CIDR subnet directly contains targetHost (critical on dual-Wi-Fi devices).
    if (targetHost != null) {
      for (network in wifiCandidates) {
        val props = try { connectivity.getLinkProperties(network) } catch (_: Throwable) { null }
        if (ipMatchesLinkProperties(targetHost, props)) {
          return network
        }
      }
    }
    // 2. Fallback: prefer an internetless robot hotspot Wi-Fi over validated Wi-Fi when cellular is active.
    var fallbackWifi: Network? = null
    for (network in wifiCandidates) {
      val caps = connectivity.getNetworkCapabilities(network) ?: continue
      val hasInternet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
      if (!hasInternet) {
        return network
      }
      if (fallbackWifi == null) {
        fallbackWifi = network
      }
    }
    return fallbackWifi
  }

  private fun isLoopbackHost(rawHost: String): Boolean {
    val normalized = rawHost.trim().lowercase().removePrefix("[").removeSuffix("]")
    return normalized == "localhost"
      || normalized == "127.0.0.1"
      || normalized == "::1"
      || normalized == "0:0:0:0:0:0:0:1"
  }

  private fun isRobotHotspotSsid(caps: NetworkCapabilities): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    val rawSsid = (caps.transportInfo as? WifiInfo)?.ssid?.trim()?.trim('"') ?: return false
    if (rawSsid.isEmpty() || rawSsid.equals("<unknown ssid>", ignoreCase = true)) return false
    val upper = rawSsid.uppercase()
    return upper.startsWith("DOSO-")
      || upper.startsWith("THUNDER-")
      || upper.startsWith("DOSO_")
      || upper.startsWith("THUNDER_")
      || upper == "DOSOROBOTICS"
  }

  /**
   * Returns an explicit alternate validated Network only when the default route is unsuitable
   * (e.g. active network is an unvalidated or positively-identified robot hotspot Wi-Fi).
   * Returns `null` to preserve default system routing when the active route is a validated VPN
   * or normal validated non-robot network.
   */
  private fun findValidatedInternetNetwork(): Network? {
    val context = appContext.reactContext ?: return null
    val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      ?: return null
    val active = connectivity.activeNetwork
    val activeCaps = if (active != null) connectivity.getNetworkCapabilities(active) else null
    val bound = connectivity.boundNetworkForProcess
    if (
      active != null
      && activeCaps != null
      && activeCaps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      && activeCaps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    ) {
      val activeIsUsableDefault = activeCaps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
        || !activeCaps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
        || !isRobotHotspotSsid(activeCaps)
      if (activeIsUsableDefault) {
        // When the process is bound to a local-only robot hotspot, plain URL.openConnection()
        // follows the process binding instead of the active validated cellular/VPN route.
        return if (bound != null && bound != active) active else null
      }
    }

    val candidates = ArrayList<Network>()
    if (active != null) candidates.add(active)
    @Suppress("DEPRECATION")
    for (network in connectivity.allNetworks) {
      if (network != active) candidates.add(network)
    }
    var cellularFallback: Network? = null
    var otherFallback: Network? = null
    var robotHotspotFallback: Network? = null
    for (network in candidates) {
      val caps = connectivity.getNetworkCapabilities(network) ?: continue
      if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) continue
      if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) continue
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
        if (!isRobotHotspotSsid(caps)) {
          return network
        }
        if (robotHotspotFallback == null) robotHotspotFallback = network
      } else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) && cellularFallback == null) {
        cellularFallback = network
      } else if (otherFallback == null) {
        otherFallback = network
      }
    }
    return cellularFallback ?: otherFallback ?: robotHotspotFallback
  }

  private fun openLanConnection(url: URL): HttpURLConnection {
    val host = url.host.lowercase()
    if (!isLoopbackHost(host) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      val wifi = findActiveWifiNetwork(host)
      if (wifi != null) {
        try {
          return wifi.openConnection(url, Proxy.NO_PROXY) as HttpURLConnection
        } catch (_: Throwable) {
          // Fall back to default socket routing if Wi-Fi binding fails.
        }
      }
    }
    return url.openConnection(Proxy.NO_PROXY) as HttpURLConnection
  }

  private fun readStreamBoundedUtf8(
    stream: InputStream?,
    maxBytes: Int,
    deadlineElapsedMs: Long? = null,
    requestHandle: LanRequestHandle? = null,
    expectedContentLength: Long = -1L,
  ): String {
    if (stream == null) {
      if (expectedContentLength > 0L) throw IOException("lan_http_unexpected_eof")
      return ""
    }
    val out = ByteArrayOutputStream()
    val buf = ByteArray(8192)
    var total = 0
    stream.use { input ->
      while (true) {
        if (requestHandle?.cancelled?.get() == true) throw IOException("lan_request_cancelled")
        if (requestHandle?.timedOut?.get() == true) throw IOException("lan_http_timeout")
        if (deadlineElapsedMs != null && SystemClock.elapsedRealtime() > deadlineElapsedMs) {
          throw IOException("lan_http_timeout")
        }
        val n = input.read(buf, 0, buf.size)
        if (n < 0) break
        if (n > 0) {
          if (total + n > maxBytes) {
            throw IOException("lan_response_too_large")
          }
          out.write(buf, 0, n)
          total += n
        }
      }
    }
    if (expectedContentLength >= 0L && total.toLong() != expectedContentLength) {
      throw IOException("lan_http_unexpected_eof")
    }
    return out.toString(Charsets.UTF_8.name())
  }

  private fun openLanSocket(
    host: String,
    port: Int,
    connectTimeoutMs: Int,
    readTimeoutMs: Int,
    deadlineElapsedMs: Long? = null,
    requestHandle: LanRequestHandle? = null,
  ): Socket {
    val cleanHost = host.lowercase()
    var socket: Socket? = null
    if (cleanHost != "localhost" && cleanHost != "127.0.0.1" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      val wifi = findActiveWifiNetwork(cleanHost)
      if (wifi != null) {
        var candidate: Socket? = null
        try {
          val budget = minOf(remainingTimeoutMs(deadlineElapsedMs, connectTimeoutMs), 10_000)
          candidate = wifi.socketFactory.createSocket()
          requestHandle?.attach(candidate)
          candidate.connect(InetSocketAddress(host, port), budget)
          socket = candidate
        } catch (e: Throwable) {
          if (candidate != null) {
            requestHandle?.detach(candidate)
            try { candidate.close() } catch (_: Throwable) {}
          }
          if (requestHandle?.cancelled?.get() == true) throw IOException("lan_request_cancelled")
          if (requestHandle?.timedOut?.get() == true) throw IOException("lan_http_timeout")
          if (e.message == "lan_http_timeout") throw e
          // Fall back to default routing if Wi-Fi socket binding fails and deadline remains.
        }
      }
    }
    val resolved = socket ?: run {
      val fallbackBudget = minOf(remainingTimeoutMs(deadlineElapsedMs, connectTimeoutMs), 10_000)
      val fallback = Socket()
      requestHandle?.attach(fallback)
      try {
        fallback.connect(InetSocketAddress(host, port), fallbackBudget)
        fallback
      } catch (e: Throwable) {
        requestHandle?.detach(fallback)
        try { fallback.close() } catch (_: Throwable) {}
        throw e
      }
    }
    try {
      resolved.soTimeout = remainingTimeoutMs(deadlineElapsedMs, readTimeoutMs)
    } catch (e: Throwable) {
      requestHandle?.detach(resolved)
      try { resolved.close() } catch (_: Throwable) {}
      throw e
    }
    return resolved
  }

  private fun readHttpHeaderBlock(
    socket: Socket,
    input: BufferedInputStream,
    maxHeaderBytes: Int = 32_768,
    deadlineElapsedMs: Long? = null,
    requestHandle: LanRequestHandle? = null,
    fallbackTimeoutMs: Int = 8_000,
  ): ByteArray {
    val out = ByteArrayOutputStream()
    var matchState = 0
    while (out.size() < maxHeaderBytes) {
      if (requestHandle?.cancelled?.get() == true) throw IOException("lan_request_cancelled")
      if (requestHandle?.timedOut?.get() == true) throw IOException("lan_http_timeout")
      if (deadlineElapsedMs != null && out.size() % 128 == 0) {
        socket.soTimeout = remainingTimeoutMs(deadlineElapsedMs, fallbackTimeoutMs)
      }
      val b = input.read()
      if (b < 0) throw IOException("lan_http_eof_in_headers")
      out.write(b)
      matchState = when (matchState) {
        0 -> if (b == '\r'.code) 1 else 0
        1 -> if (b == '\n'.code) 2 else if (b == '\r'.code) 1 else 0
        2 -> if (b == '\r'.code) 3 else 0
        3 -> if (b == '\n'.code) 4 else if (b == '\r'.code) 1 else 0
        else -> 0
      }
      if (matchState == 4) {
        return out.toByteArray()
      }
    }
    throw IOException("lan_http_headers_too_large")
  }

  private fun readAsciiLineStrict(
    socket: Socket,
    input: BufferedInputStream,
    maxLen: Int = 1024,
    deadlineElapsedMs: Long? = null,
    requestHandle: LanRequestHandle? = null,
    fallbackTimeoutMs: Int = 8_000,
  ): String {
    val out = ByteArrayOutputStream()
    var sawNewline = false
    var readBytes = 0
    while (readBytes < maxLen) {
      if (requestHandle?.cancelled?.get() == true) throw IOException("lan_request_cancelled")
      if (requestHandle?.timedOut?.get() == true) throw IOException("lan_http_timeout")
      if (deadlineElapsedMs != null && readBytes % 64 == 0) {
        socket.soTimeout = remainingTimeoutMs(deadlineElapsedMs, fallbackTimeoutMs)
      }
      val b = input.read()
      if (b < 0) throw IOException("lan_http_unexpected_eof")
      readBytes += 1
      if (b == '\n'.code) {
        sawNewline = true
        break
      }
      if (b != '\r'.code) out.write(b)
    }
    if (!sawNewline) throw IOException("lan_http_bad_chunk")
    return out.toString(Charsets.ISO_8859_1.name())
  }

  private fun readExactBytesBounded(
    socket: Socket,
    input: InputStream,
    count: Long,
    out: ByteArrayOutputStream,
    maxTotal: Int,
    deadlineElapsedMs: Long? = null,
    requestHandle: LanRequestHandle? = null,
    fallbackTimeoutMs: Int = 8_000,
  ) {
    if (count < 0L) throw IOException("lan_http_invalid_length")
    if (count > maxTotal.toLong() - out.size().toLong()) {
      throw IOException("lan_response_too_large")
    }
    val buf = ByteArray(8192)
    var remaining = count
    while (remaining > 0L) {
      if (requestHandle?.cancelled?.get() == true) throw IOException("lan_request_cancelled")
      if (requestHandle?.timedOut?.get() == true) throw IOException("lan_http_timeout")
      if (deadlineElapsedMs != null) {
        socket.soTimeout = remainingTimeoutMs(deadlineElapsedMs, fallbackTimeoutMs)
      }
      val toRead = minOf(buf.size.toLong(), remaining).toInt()
      val n = input.read(buf, 0, toRead)
      if (n < 0) throw IOException("lan_http_unexpected_eof")
      if (n > 0) {
        out.write(buf, 0, n)
        remaining -= n.toLong()
      }
    }
  }

  private fun sanitizeLanHeaders(rawHeaders: Map<String, Any?>?): Map<String, String> {
    if (rawHeaders.isNullOrEmpty()) return emptyMap()
    if (rawHeaders.size > 16) throw IllegalArgumentException("lan_headers_too_many")
    val out = LinkedHashMap<String, String>()
    for ((rawKey, rawVal) in rawHeaders) {
      val key = rawKey.trim()
      if (key.length !in 1..64 || !key.matches(Regex("[A-Za-z0-9-]+"))) {
        throw IllegalArgumentException("lan_header_name_invalid")
      }
      val lower = key.lowercase()
      if (lower == "host" || lower == "connection" || lower == "content-length" || lower == "accept-encoding" || lower == "transfer-encoding") {
        continue
      }
      val value = (rawVal?.toString() ?: "").trim()
      if (value.length > 4096 || value.contains('\r') || value.contains('\n') || value.contains('\u0000')) {
        throw IllegalArgumentException("lan_header_value_invalid")
      }
      out[key] = value
    }
    return out
  }

  private fun executeLanHttpSocketRequest(
    method: String,
    url: URL,
    bodyBytes: ByteArray?,
    contentType: String?,
    uploadFile: File?,
    progressKey: String?,
    timeoutMs: Int,
    maxResponseBytes: Int,
    extraHeaders: Map<String, String> = emptyMap(),
    deadlineElapsedMs: Long? = null,
    requestHandle: LanRequestHandle? = null,
  ): Map<String, Any> {
    if (requestHandle?.cancelled?.get() == true) throw IOException("lan_request_cancelled")
    val port = if (url.port > 0) url.port else 80
    val path = (if (url.path.isNullOrEmpty()) "/" else url.path) + (if (url.query.isNullOrEmpty()) "" else "?${url.query}")
    val hostHeader = if (url.port > 0) "${url.host}:${url.port}" else url.host
    val totalLength = uploadFile?.length() ?: bodyBytes?.size?.toLong() ?: 0L
    val initialRemaining = remainingTimeoutMs(deadlineElapsedMs, timeoutMs)
    val connectTimeout = minOf(initialRemaining, 10_000)

    openLanSocket(url.host, port, connectTimeout, initialRemaining, deadlineElapsedMs, requestHandle).use { socket ->
      try {
        socket.soTimeout = remainingTimeoutMs(deadlineElapsedMs, timeoutMs)
        // Use 256 KB only for bulk firmware uploads; 8 KB for JSON/control polls (32x less heap churn per request).
        val outBufBytes = if (uploadFile != null) CHUNK_BYTES else LAN_IO_BUFFER_BYTES
        val outStream = BufferedOutputStream(socket.getOutputStream(), outBufBytes)
        val hasAccept = extraHeaders.keys.any { it.equals("accept", ignoreCase = true) }
        val hasContentType = extraHeaders.keys.any { it.equals("content-type", ignoreCase = true) }
        val headerBuilder = StringBuilder()
          .append(method).append(' ').append(path).append(" HTTP/1.1\r\n")
          .append("Host: ").append(hostHeader).append("\r\n")
        if (!hasAccept) {
          headerBuilder.append("Accept: application/json\r\n")
        }
        headerBuilder
          .append("Accept-Encoding: identity\r\n")
          .append("Connection: close\r\n")
        if (contentType != null && !hasContentType) {
          headerBuilder.append("Content-Type: ").append(contentType).append("\r\n")
        }
        for ((k, v) in extraHeaders) {
          headerBuilder.append(k).append(": ").append(v).append("\r\n")
        }
        if (uploadFile != null || bodyBytes != null || method == "POST" || method == "PUT") {
          headerBuilder.append("Content-Length: ").append(totalLength).append("\r\n")
        }
        headerBuilder.append("\r\n")
        outStream.write(headerBuilder.toString().toByteArray(Charsets.ISO_8859_1))

        if (uploadFile != null) {
          try { socket.sendBufferSize = CHUNK_BYTES } catch (_: Throwable) {}
          val buffer = ByteArray(CHUNK_BYTES)
          var sent = 0L
          var lastEmit = 0L
          FileInputStream(uploadFile).use { fileIn ->
            while (true) {
              if (moduleDestroyed.get()) throw IOException("upload_cancelled")
              if (requestHandle?.cancelled?.get() == true) throw IOException("lan_request_cancelled")
              val count = fileIn.read(buffer)
              if (count < 0) break
              if (count == 0) continue
              outStream.write(buffer, 0, count)
              sent += count.toLong()
              if (progressKey != null) {
                val now = System.currentTimeMillis()
                if (now - lastEmit >= PROGRESS_INTERVAL_MS || sent == totalLength) {
                  lastEmit = now
                  emitProgress(progressKey, "upload", sent, totalLength)
                }
              }
            }
          }
        } else if (bodyBytes != null && bodyBytes.isNotEmpty()) {
          outStream.write(bodyBytes)
        }
        outStream.flush()

        socket.soTimeout = remainingTimeoutMs(deadlineElapsedMs, timeoutMs)
        val inStream = BufferedInputStream(socket.getInputStream(), LAN_IO_BUFFER_BYTES)
        val headerText = String(
          readHttpHeaderBlock(socket, inStream, 32_768, deadlineElapsedMs, requestHandle, timeoutMs),
          Charsets.ISO_8859_1,
        )
        val headerLines = headerText.split("\r\n").filter { it.isNotEmpty() }
        val statusParts = (headerLines.firstOrNull() ?: "").split(" ")
        val statusCode = statusParts.getOrNull(1)?.toIntOrNull()
          ?: throw IOException("lan_http_invalid_status")

        var contentLength: Long? = null
        var isChunked = false
        val responseHeaders = LinkedHashMap<String, String>()
        for (line in headerLines.drop(1)) {
          val colon = line.indexOf(':')
          if (colon <= 0) continue
          val key = line.substring(0, colon).trim().lowercase()
          val value = line.substring(colon + 1).trim()
          responseHeaders[key] = value
          if (key == "content-length") {
            contentLength = value.toLongOrNull()
          } else if (key == "transfer-encoding" && value.lowercase().contains("chunked")) {
            isChunked = true
          }
        }

        val bodyOut = ByteArrayOutputStream()
        val hasNoBody = method == "HEAD" || statusCode == 204 || statusCode == 304 || statusCode in 100..199
        if (hasNoBody) {
          // RFC 9110: 1xx, 204, 304, and HEAD responses carry no message body.
        } else if (isChunked) {
          var sawZeroChunk = false
          while (true) {
            socket.soTimeout = remainingTimeoutMs(deadlineElapsedMs, timeoutMs)
            val sizeLine = readAsciiLineStrict(socket, inStream, 1024, deadlineElapsedMs, requestHandle, timeoutMs)
              .substringBefore(';')
              .trim()
            if (sizeLine.isEmpty()) throw IOException("lan_http_bad_chunk")
            val chunkSize = sizeLine.toLongOrNull(16) ?: throw IOException("lan_http_bad_chunk")
            if (chunkSize == 0L) {
              // Consume final trailer lines up to the terminating CRLF (capped to prevent trailer DoS).
              var trailerLines = 0
              while (true) {
                val trailer = readAsciiLineStrict(socket, inStream, 1024, deadlineElapsedMs, requestHandle, timeoutMs)
                if (trailer.isEmpty()) break
                trailerLines += 1
                if (trailerLines > 64) throw IOException("lan_http_headers_too_large")
              }
              sawZeroChunk = true
              break
            }
            readExactBytesBounded(socket, inStream, chunkSize, bodyOut, maxResponseBytes, deadlineElapsedMs, requestHandle, timeoutMs)
            val chunkEnd = readAsciiLineStrict(socket, inStream, 16, deadlineElapsedMs, requestHandle, timeoutMs)
            if (chunkEnd.isNotEmpty()) throw IOException("lan_http_bad_chunk")
          }
          if (!sawZeroChunk) throw IOException("lan_http_unexpected_eof")
        } else if (contentLength != null) {
          if (contentLength > maxResponseBytes.toLong()) {
            throw IOException("lan_response_too_large")
          }
          socket.soTimeout = remainingTimeoutMs(deadlineElapsedMs, timeoutMs)
          readExactBytesBounded(socket, inStream, contentLength, bodyOut, maxResponseBytes, deadlineElapsedMs, requestHandle, timeoutMs)
        } else {
          val buf = ByteArray(8192)
          while (true) {
            if (requestHandle?.cancelled?.get() == true) throw IOException("lan_request_cancelled")
            socket.soTimeout = remainingTimeoutMs(deadlineElapsedMs, timeoutMs)
            val n = inStream.read(buf, 0, buf.size)
            if (n < 0) break
            if (n > 0) {
              if (bodyOut.size() + n > maxResponseBytes) {
                throw IOException("lan_response_too_large")
              }
              bodyOut.write(buf, 0, n)
            }
          }
        }

        return mapOf(
          "status" to statusCode,
          "body" to bodyOut.toString(Charsets.UTF_8.name()),
          "headers" to responseHeaders,
        )
      } finally {
        requestHandle?.detach(socket)
      }
    }
  }

  private fun validateDownloadUrl(raw: String): URL {
    val url = URL(raw.trim())
    val isLoopback = isLoopbackHost(url.host)
    if (url.protocol != "https" && !(url.protocol == "http" && isLoopback)) {
      throw IllegalArgumentException("download_url_scheme_invalid")
    }
    if (!url.userInfo.isNullOrEmpty()) {
      throw IllegalArgumentException("download_url_credentials_forbidden")
    }
    return url
  }

  private fun openDownloadConnection(initialUrl: String, resumeOffset: Long = 0L): HttpURLConnection {
    var currentUrl = validateDownloadUrl(initialUrl)
    val internetNet = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) findValidatedInternetNetwork() else null
    for (hop in 0..MAX_REDIRECTS) {
      val isLoopback = isLoopbackHost(currentUrl.host)
      val rawConn = if (!isLoopback && internetNet != null) {
        try {
          internetNet.openConnection(currentUrl)
        } catch (_: Throwable) {
          currentUrl.openConnection()
        }
      } else {
        currentUrl.openConnection()
      }
      val conn = (rawConn as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 15_000
        readTimeout = 30_000
        instanceFollowRedirects = false
        setRequestProperty("Accept-Encoding", "identity")
        if (resumeOffset > 0L) {
          setRequestProperty("Range", "bytes=$resumeOffset-")
        }
      }
      val status = try {
        conn.responseCode
      } catch (e: Throwable) {
        conn.disconnect()
        throw e
      }
      if (status in listOf(301, 302, 303, 307, 308)) {
        val location = conn.getHeaderField("Location")
        conn.disconnect()
        if (location.isNullOrBlank() || hop == MAX_REDIRECTS) {
          throw IOException("download_redirect_failed")
        }
        val next = URL(currentUrl, location)
        currentUrl = validateDownloadUrl(next.toString())
        continue
      }
      return conn
    }
    throw IOException("download_redirect_limit")
  }

  private fun executeInternetGet(initialUrl: String, rawTimeoutMs: Int): Map<String, Any> {
    val timeoutMs = rawTimeoutMs.coerceIn(1_000, 30_000)
    var currentUrl = validateDownloadUrl(initialUrl)
    val internetNet = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) findValidatedInternetNetwork() else null
    val deadlineElapsedMs = SystemClock.elapsedRealtime() + timeoutMs.toLong()
    for (hop in 0..MAX_REDIRECTS) {
      val isLoopback = isLoopbackHost(currentUrl.host)
      val remainingMs = (deadlineElapsedMs - SystemClock.elapsedRealtime()).toInt()
      if (remainingMs <= 0) {
        throw IOException("internet_timeout: deadline_exceeded")
      }
      val rawConn = if (!isLoopback && internetNet != null) {
        try {
          internetNet.openConnection(currentUrl)
        } catch (_: Throwable) {
          currentUrl.openConnection()
        }
      } else {
        currentUrl.openConnection()
      }
      val conn = (rawConn as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = minOf(remainingMs, 10_000)
        readTimeout = remainingMs
        instanceFollowRedirects = false
        useCaches = false
        setRequestProperty("Accept", "application/json")
        setRequestProperty("Cache-Control", "no-cache")
        setRequestProperty("Accept-Encoding", "identity")
      }
      try {
        val status = conn.responseCode
        if (status in listOf(301, 302, 303, 307, 308)) {
          val location = conn.getHeaderField("Location")
          if (location.isNullOrBlank() || hop == MAX_REDIRECTS) {
            throw IOException("internet_redirect_failed")
          }
          val next = URL(currentUrl, location)
          currentUrl = validateDownloadUrl(next.toString())
          continue
        }
        val stream = if (status >= 400) conn.errorStream else conn.inputStream
        val body = readStreamBoundedUtf8(
          stream = stream,
          maxBytes = 1_048_576,
          deadlineElapsedMs = deadlineElapsedMs,
        )
        val retryAfter = conn.getHeaderField("Retry-After")?.trim()?.takeIf { it.isNotEmpty() }
        val headers = if (retryAfter != null) mapOf("retry-after" to retryAfter) else emptyMap()
        return buildMap {
          put("status", status)
          put("body", body)
          put("headers", headers)
          if (retryAfter != null) put("retryAfter", retryAfter)
        }
      } catch (e: SocketTimeoutException) {
        throw IOException("internet_timeout: ${e.message ?: "timeout"}", e)
      } catch (e: UnknownHostException) {
        throw IOException("internet_offline: ${e.message ?: "unknown_host"}", e)
      } catch (e: NoRouteToHostException) {
        throw IOException("internet_offline: ${e.message ?: "no_route"}", e)
      } catch (e: ConnectException) {
        throw IOException("internet_offline: ${e.message ?: "connect_failed"}", e)
      } catch (e: SocketException) {
        throw IOException("internet_offline: ${e.message ?: "socket_error"}", e)
      } catch (e: SSLException) {
        throw IOException("internet_tls_error: ${e.message ?: "tls"}", e)
      } catch (e: IOException) {
        if (e.message == "lan_http_timeout") {
          throw IOException("internet_timeout: deadline_exceeded", e)
        }
        throw e
      } finally {
        conn.disconnect()
      }
    }
    throw IOException("internet_redirect_limit")
  }

  private fun hasControlOrSpace(text: String?): Boolean {
    if (text == null) return false
    for (ch in text) {
      if (ch.code <= 0x20 || ch.code == 0x7f) return true
    }
    return false
  }

  private fun parseLanUrlSyntax(raw: String): URL {
    val trimmed = raw.trim()
    val url = URL(trimmed)
    if (url.protocol != "http" && url.protocol != "https") {
      throw IllegalArgumentException("upload_url_scheme_invalid")
    }
    if (!url.userInfo.isNullOrEmpty()) {
      throw IllegalArgumentException("upload_url_credentials_forbidden")
    }
    if (url.host.isNullOrBlank() || hasControlOrSpace(url.host) || hasControlOrSpace(url.path) || hasControlOrSpace(url.query)) {
      throw IllegalArgumentException("lan_url_invalid")
    }
    return url
  }

  private fun isPrivateIpv4Literal(host: String): Boolean {
    val ip = ipv4ToLong(host) ?: return false
    val a = ((ip ushr 24) and 0xff).toInt()
    val b = ((ip ushr 16) and 0xff).toInt()
    return a == 10 || a == 127 || (a == 172 && b in 16..31) || (a == 192 && b == 168) || (a == 169 && b == 254)
  }

  private fun validateLanHostResolved(url: URL) {
    val host = url.host.lowercase()
    if (host == "localhost" || host == "127.0.0.1" || isPrivateIpv4Literal(host)) {
      return
    }
    val addr = InetAddress.getByName(host)
    val allowedLan = addr is Inet4Address && (addr.isSiteLocalAddress || addr.isLinkLocalAddress || addr.isLoopbackAddress)
    if (!allowedLan) {
      throw IllegalArgumentException("upload_url_must_be_lan")
    }
  }

  private fun validateLanUploadUrl(raw: String): URL {
    val url = parseLanUrlSyntax(raw)
    validateLanHostResolved(url)
    return url
  }

  private data class SshExecResult(val exitCode: Int, val stdout: String, val stderr: String)

  private fun createWifiBoundSocketFactory(host: String, connectTimeoutMs: Int = 10_000): SocketFactory {
    val cleanHost = host.lowercase()
    return object : SocketFactory {
      override fun createSocket(targetHost: String, targetPort: Int): Socket {
        if (cleanHost != "localhost" && cleanHost != "127.0.0.1" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          val wifi = findActiveWifiNetwork(cleanHost)
          if (wifi != null) {
            var candidate: Socket? = null
            try {
              candidate = wifi.socketFactory.createSocket()
              candidate.connect(InetSocketAddress(targetHost, targetPort), connectTimeoutMs)
              return candidate
            } catch (_: Throwable) {
              try { candidate?.close() } catch (_: Throwable) {}
              // Fall back to default route if binding fails.
            }
          }
        }
        val fallback = Socket()
        try {
          fallback.connect(InetSocketAddress(targetHost, targetPort), connectTimeoutMs)
          return fallback
        } catch (e: Throwable) {
          try { fallback.close() } catch (_: Throwable) {}
          throw e
        }
      }

      override fun getInputStream(socket: Socket): InputStream = socket.getInputStream()
      override fun getOutputStream(socket: Socket): OutputStream = socket.getOutputStream()
    }
  }

  private fun execSshCommand(
    session: com.jcraft.jsch.Session,
    command: String,
    stdinText: String?,
    timeoutMs: Int,
  ): SshExecResult {
    val channel = session.openChannel("exec") as ChannelExec
    val stdoutBuf = ByteArrayOutputStream()
    val stderrBuf = ByteArrayOutputStream()
    channel.setCommand(command)
    channel.setErrStream(stderrBuf)
    val inStream = channel.inputStream
    val outStream = if (stdinText != null) channel.outputStream else null
    channel.connect(10_000)
    try {
      if (stdinText != null && outStream != null) {
        outStream.write(stdinText.toByteArray(Charsets.UTF_8))
        outStream.flush()
        outStream.close()
      }
      val buf = ByteArray(4096)
      val deadline = System.currentTimeMillis() + timeoutMs
      while (true) {
        while (inStream.available() > 0) {
          val n = inStream.read(buf)
          if (n <= 0) break
          stdoutBuf.write(buf, 0, n)
        }
        if (channel.isClosed) {
          while (inStream.available() > 0) {
            val n = inStream.read(buf)
            if (n <= 0) break
            stdoutBuf.write(buf, 0, n)
          }
          break
        }
        if (System.currentTimeMillis() > deadline) {
          throw IOException("ssh_command_timeout")
        }
        Thread.sleep(60)
      }
      return SshExecResult(
        exitCode = channel.exitStatus,
        stdout = stdoutBuf.toString(Charsets.UTF_8.name()),
        stderr = stderrBuf.toString(Charsets.UTF_8.name()),
      )
    } finally {
      if (channel.isConnected) channel.disconnect()
    }
  }

  private fun buildBootstrapInstallScript(remoteBin: String, remotePub: String, remoteScript: String, expectedSha: String): String = """
set -euo pipefail
trap 'rm -f "$remoteBin" "$remotePub" "$remoteScript"' EXIT
ACTUAL_SHA=$(sha256sum "$remoteBin" | awk '{print $1}')
test "${'$'}{ACTUAL_SHA,,}" = "$expectedSha" || { echo "SHA_MISMATCH:${'$'}ACTUAL_SHA" >&2; exit 1; }

BS_LOAD=$(systemctl show -p LoadState --value doso-brainstem.service 2>/dev/null || echo not-found)
if test "${'$'}BS_LOAD" != "loaded"; then
  echo "LEGACY_ROBOT_MIGRATION_REQUIRED" >&2
  exit 1
fi
HAS_CAN_ENV=0
if test -f /etc/doso/brainstem.env && grep -Eq '^[[:space:]]*DOSO_CAN_IFACES=[^[:space:]#]+' /etc/doso/brainstem.env; then
  HAS_CAN_ENV=1
elif systemctl show -p Environment doso-brainstem.service 2>/dev/null | grep -Eq 'DOSO_CAN_IFACES=[^[:space:]]+'; then
  HAS_CAN_ENV=1
fi
if test "${'$'}HAS_CAN_ENV" -ne 1; then
  echo "ROBOT_CAN_MAPPING_MISSING" >&2
  exit 1
fi
UDEV_MAPPED=0
if test -s /etc/udev/rules.d/90-doso-hardware.rules; then
  UDEV_MAPPED=1
fi

install -d -o root -g root -m 0755 /opt/doso/components/ota/releases/bootstrap /opt/doso/ota/bin /usr/local/lib/doso-ota /etc/doso /etc/tmpfiles.d /etc/systemd/system/doso-ota.service.d /var/lib/doso-ota /ota/staging /opt/doso/releases /opt/doso/components
install -d -o root -g root -m 0777 /run/doso
chmod 0777 /run/doso
printf 'd /run/doso 0777 root root -\n' > /etc/tmpfiles.d/doso.conf
systemd-tmpfiles --create /etc/tmpfiles.d/doso.conf 2>/dev/null || true
cat > /etc/systemd/system/doso-ota.service.d/runtime-dir.conf <<'DROPIN'
[Service]
RuntimeDirectory=doso
RuntimeDirectoryMode=0777
RuntimeDirectoryPreserve=yes
DROPIN
if test -f /etc/doso/brainstem.env && grep -Eq '^[[:space:]]*(DOSO_FIRMWARE_VERSION|DOSO_RELEASE_ID|DOSO_GESTURES_DIR)=' /etc/doso/brainstem.env; then
  cp -a /etc/doso/brainstem.env "/etc/doso/brainstem.env.bak.$(date -u +%Y%m%dT%H%M%SZ)"
  sed -i -E 's@^([[:space:]]*(DOSO_FIRMWARE_VERSION|DOSO_RELEASE_ID|DOSO_GESTURES_DIR)=.*)@# [bootstrap-cleared] \1@' /etc/doso/brainstem.env
fi
install -o root -g root -m 0755 "$remoteBin" /opt/doso/components/ota/releases/bootstrap/doso-ota.new
mv -f /opt/doso/components/ota/releases/bootstrap/doso-ota.new /opt/doso/components/ota/releases/bootstrap/doso-ota
ln -sfn /opt/doso/components/ota/releases/bootstrap /opt/doso/components/ota/current
ln -sfn /opt/doso/components/ota/current/doso-ota /opt/doso/ota/bin/doso-ota
ln -sfn /opt/doso/ota/bin/doso-ota /usr/local/lib/doso-ota/doso-ota
install -o root -g root -m 0644 "$remotePub" /etc/doso/ota-release-signing.pub.pem

ENV_FILE=/etc/doso/ota.env
if test -f "${'$'}ENV_FILE"; then
  cp -a "${'$'}ENV_FILE" "${'$'}ENV_FILE.bak.$(date -u +%Y%m%dT%H%M%SZ)"
elif test -f /etc/doso/robot-cloud/ota/ota.env; then
  cp -a /etc/doso/robot-cloud/ota/ota.env "${'$'}ENV_FILE"
fi

get_kv() {
  local f="${'$'}1" k="${'$'}2"
  test -f "${'$'}f" || return 0
  awk -F= -v key="${'$'}k" '${'$'}1==key {sub(/^[^=]*=/,""); print; exit}' "${'$'}f" | tr -d '\r'
}

set_kv() {
  local f="${'$'}1" k="${'$'}2" v="${'$'}3"
  if test -f "${'$'}f" && grep -q "^${'$'}{k}=" "${'$'}f"; then
    sed -i "s|^${'$'}{k}=.*|${'$'}{k}=${'$'}{v}|" "${'$'}f"
  else
    printf '%s=%s\n' "${'$'}k" "${'$'}v" >> "${'$'}f"
  fi
}

DEV_ID=$(get_kv "${'$'}ENV_FILE" DOSO_DEVICE_ID)
if test -z "${'$'}DEV_ID"; then
  DEV_ID=$(get_kv /etc/doso/robot-cloud/agent/agent.env DOSO_DEVICE_ID)
fi
if test -z "${'$'}DEV_ID"; then
  DEV_ID=$(cat /proc/sys/kernel/random/uuid)
fi

HW_REV=$(get_kv "${'$'}ENV_FILE" DOSO_HARDWARE_REVISION)
if test -z "${'$'}HW_REV"; then
  DT_MODEL=$(tr -d '\0' < /proc/device-tree/model 2>/dev/null || true)
  case "${'$'}{DT_MODEL,,}" in
    *orin*) HW_REV="jetson-orin-nx" ;;
    *jetson*|*xavier*) HW_REV="jetson-xavier-nx" ;;
    *x5*) HW_REV="rdk-x5" ;;
    *) HW_REV="rdk-s100p" ;;
  esac
fi

BS_VER=$(curl -sS --max-time 2 http://127.0.0.1:5054/health 2>/dev/null | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"v\?\([^"]*\)".*/\1/p' | head -n1 || true)
if test -z "${'$'}BS_VER"; then
  BS_VER=$(get_kv "${'$'}ENV_FILE" DOSO_BRAINSTEM_VERSION)
fi
test -n "${'$'}BS_VER" || BS_VER="0.0.1"

touch "${'$'}ENV_FILE"
chmod 0600 "${'$'}ENV_FILE"
set_kv "${'$'}ENV_FILE" DOSO_DEVICE_ID "${'$'}DEV_ID"
test -n "$(get_kv "${'$'}ENV_FILE" DOSO_MODEL)" || set_kv "${'$'}ENV_FILE" DOSO_MODEL "THUNDER 01"
set_kv "${'$'}ENV_FILE" DOSO_HARDWARE_REVISION "${'$'}HW_REV"
test -n "$(get_kv "${'$'}ENV_FILE" DOSO_BOOTLOADER_VERSION)" || set_kv "${'$'}ENV_FILE" DOSO_BOOTLOADER_VERSION "1.0.0"
set_kv "${'$'}ENV_FILE" DOSO_BRAINSTEM_VERSION "${'$'}BS_VER"
set_kv "${'$'}ENV_FILE" DOSO_BRAINSTEM_RELEASE "v${'$'}BS_VER"
test -n "$(get_kv "${'$'}ENV_FILE" DOSO_BATTERY_PERCENT)" || set_kv "${'$'}ENV_FILE" DOSO_BATTERY_PERCENT "100"
set_kv "${'$'}ENV_FILE" DOSO_OTA_VERIFY_KEY "/etc/doso/ota-release-signing.pub.pem"
set_kv "${'$'}ENV_FILE" DOSO_DEVICE_ONLINE "true"
set_kv "${'$'}ENV_FILE" DOSO_TASK_RUNNING "false"
set_kv "${'$'}ENV_FILE" DOSO_OTA_ROOT "/var/lib/doso-ota"
set_kv "${'$'}ENV_FILE" DOSO_OTA_STAGING_DIR "/ota/staging"
set_kv "${'$'}ENV_FILE" DOSO_OTA_RELEASES_DIR "/opt/doso/releases"
set_kv "${'$'}ENV_FILE" DOSO_OTA_CURRENT_LINK "/opt/doso/current"
set_kv "${'$'}ENV_FILE" DOSO_OTA_LAST_GOOD_LINK "/opt/doso/last-known-good"
set_kv "${'$'}ENV_FILE" DOSO_OTA_COMPONENTS_ROOT "/opt/doso/components"
set_kv "${'$'}ENV_FILE" DOSO_OTA_BIND "0.0.0.0:13147"
set_kv "${'$'}ENV_FILE" DOSO_OTA_LAN_SIGNED_ONLY "1"
test -n "$(get_kv "${'$'}ENV_FILE" DOSO_BRAINSTEM_UNIT)" || set_kv "${'$'}ENV_FILE" DOSO_BRAINSTEM_UNIT "doso-brainstem.service"
set_kv "${'$'}ENV_FILE" DOSO_OTA_BOOT_ID "/run/doso/brainstem.boot_id"
set_kv "${'$'}ENV_FILE" DOSO_OTA_BRAINSTEM_HEALTH_URL "http://127.0.0.1:5054/health"
set_kv "${'$'}ENV_FILE" DOSO_POLICY_ADMIN_URL "http://127.0.0.1:5054"
test -n "$(get_kv "${'$'}ENV_FILE" DOSO_OTA_CLOUD_URL)" || set_kv "${'$'}ENV_FILE" DOSO_OTA_CLOUD_URL "https://api.dosorobotics.com/ota"
test -n "$(get_kv "${'$'}ENV_FILE" DOSO_OTA_POLL_INTERVAL_SECS)" || set_kv "${'$'}ENV_FILE" DOSO_OTA_POLL_INTERVAL_SECS "15"

cat > /etc/systemd/system/doso-ota.service <<'UNIT'
[Unit]
Description=DOSO OTA agent
After=network-online.target doso-brainstem.service
Wants=network-online.target

[Service]
Type=simple
User=root
Group=root
RuntimeDirectory=doso
RuntimeDirectoryMode=0777
RuntimeDirectoryPreserve=yes
EnvironmentFile=/etc/doso/ota.env
ExecStart=/opt/doso/ota/bin/doso-ota serve
Restart=on-failure
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ReadWritePaths=/opt/doso /ota /var/lib/doso-ota -/run/doso

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now doso-ota.service
systemctl restart doso-ota.service

READY=0
for _ in $(seq 1 16); do
  H=$(curl -sS --max-time 2 http://127.0.0.1:13147/health 2>/dev/null || true)
  if echo "${'$'}H" | grep -Eq '"lanDirectOta"[[:space:]]*:[[:space:]]*true'; then
    READY=1
    break
  fi
  sleep 0.5
done
test "${'$'}READY" -eq 1 || { echo "OTA_HEALTH_TIMEOUT:${'$'}H" >&2; exit 1; }

# Also ensure other installed DOSO companion services are enabled and running.
for U in doso-brainstem.service doso-cloud-link.service doso-ops-tunnel.service doso-voice.service; do
  if systemctl list-unit-files --no-legend "${'$'}U" 2>/dev/null | grep -q "${'$'}U"; then
    if ! systemctl is-active --quiet "${'$'}U"; then
      systemctl enable --now "${'$'}U" 2>/dev/null || true
    fi
  fi
done

for U in doso-ota.service doso-brainstem.service doso-cloud-link.service doso-ops-tunnel.service doso-voice.service; do
  LOAD=$(systemctl show -p LoadState --value "${'$'}U" 2>/dev/null || echo not-found)
  ACT=$(systemctl show -p ActiveState --value "${'$'}U" 2>/dev/null || echo inactive)
  printf 'SVC=%s|%s|%s\n' "${'$'}U" "${'$'}LOAD" "${'$'}ACT"
done

echo "DEVICE_ID=${'$'}DEV_ID"
echo "HW_REV=${'$'}HW_REV"
echo "UDEV_MAPPED=${'$'}UDEV_MAPPED"
echo "BOOTSTRAP_OK"
""".trimIndent()

  private fun validateSshTarget(
    hostRaw: String,
    portNum: Double,
    usernameRaw: String,
    password: String,
  ): Triple<String, Int, String> {
    val host = hostRaw.trim()
    val port = portNum.toInt().coerceIn(1, 65535)
    validateLanUploadUrl("http://$host:$port")
    val username = usernameRaw.trim()
    if (!SAFE_USER_REGEX.matches(username)) {
      throw IllegalArgumentException("ssh_username_invalid")
    }
    if (password.isEmpty() || password.contains('\u0000') || password.contains('\n') || password.contains('\r')) {
      throw IllegalArgumentException("ssh_password_invalid")
    }
    return Triple(host, port, username)
  }

  private fun openWifiBoundSshSession(
    host: String,
    port: Int,
    username: String,
    password: String,
  ): com.jcraft.jsch.Session {
    val jsch = JSch()
    val session = jsch.getSession(username, host, port)
    session.setPassword(password)
    session.setConfig("StrictHostKeyChecking", "no")
    session.setConfig("PreferredAuthentications", "password,keyboard-interactive")
    session.setSocketFactory(createWifiBoundSocketFactory(host))
    session.connect(12_000)
    return session
  }

  private fun mapJschException(e: com.jcraft.jsch.JSchException): Nothing {
    val msg = e.message ?: ""
    if (msg.contains("Auth fail", ignoreCase = true) || msg.contains("Auth cancel", ignoreCase = true)) {
      throw IOException("ssh_auth_failed")
    }
    throw IOException("ssh_connect_failed:$msg")
  }

  private fun execRootOrSudoScript(
    session: com.jcraft.jsch.Session,
    password: String,
    remoteScript: String,
    okMarker: String,
    timeoutMs: Int,
  ): SshExecResult {
    var res = execSshCommand(
      session,
      "if [ \"\$(id -u)\" -eq 0 ]; then bash '$remoteScript'; else sudo -n bash '$remoteScript'; fi",
      null,
      timeoutMs,
    )
    if (res.exitCode != 0 && !res.stdout.contains(okMarker)) {
      val firstErr = res.stderr
      if (firstErr.contains("password", ignoreCase = true) || firstErr.contains("sudo", ignoreCase = true)) {
        res = execSshCommand(
          session,
          "sudo -S -p '' bash '$remoteScript'",
          "$password\n",
          timeoutMs,
        )
      }
    }
    return res
  }

  private fun buildInspectServicesCommand(): String {
    val units = ALLOWED_SERVICE_UNITS.joinToString(" ")
    return "for U in $units; do " +
      "LOAD=\$(systemctl show -p LoadState --value \"\$U\" 2>/dev/null || echo not-found); " +
      "ACT=\$(systemctl show -p ActiveState --value \"\$U\" 2>/dev/null || echo inactive); " +
      "printf 'SVC=%s|%s|%s\\n' \"\$U\" \"\$LOAD\" \"\$ACT\"; " +
      "done; " +
      "printf 'OTA_H=%s\\n' \"\$(curl -sS --max-time 2 http://127.0.0.1:13147/health 2>/dev/null | tr -d '\\r\\n' || echo '{}')\"; " +
      "printf 'BS_H=%s\\n' \"\$(curl -sS --max-time 2 http://127.0.0.1:5054/health 2>/dev/null | tr -d '\\r\\n' || echo '{}')\""
  }

  private fun buildControlServiceScript(remoteScript: String, unit: String, action: String): String {
    val unitsList = ALLOWED_SERVICE_UNITS.joinToString(" ")
    val actionBlock = if (unit == "all") {
      if (action == "start") {
        """
for U in $unitsList; do
  if systemctl list-unit-files --no-legend "${'$'}U" 2>/dev/null | grep -q "${'$'}U"; then
    if ! systemctl is-active --quiet "${'$'}U"; then
      systemctl enable --now "${'$'}U" 2>/dev/null || true
    fi
  fi
done
        """.trimIndent()
      } else {
        """
for U in $unitsList; do
  if systemctl list-unit-files --no-legend "${'$'}U" 2>/dev/null | grep -q "${'$'}U"; then
    systemctl restart "${'$'}U" 2>/dev/null || true
  fi
done
        """.trimIndent()
      }
    } else {
      when (action) {
        "start" -> "systemctl enable --now '$unit'"
        "restart" -> "systemctl restart '$unit'"
        else -> "systemctl stop '$unit'"
      }
    }
    return """
set -euo pipefail
trap 'rm -f "$remoteScript"' EXIT
$actionBlock
sleep 1.5
for U in $unitsList; do
  LOAD=$(systemctl show -p LoadState --value "${'$'}U" 2>/dev/null || echo not-found)
  ACT=$(systemctl show -p ActiveState --value "${'$'}U" 2>/dev/null || echo inactive)
  printf 'SVC=%s|%s|%s\n' "${'$'}U" "${'$'}LOAD" "${'$'}ACT"
done
printf 'OTA_H=%s\n' "$(curl -sS --max-time 2 http://127.0.0.1:13147/health 2>/dev/null | tr -d '\r\n' || echo '{}')"
printf 'BS_H=%s\n' "$(curl -sS --max-time 2 http://127.0.0.1:5054/health 2>/dev/null | tr -d '\r\n' || echo '{}')"
echo "SVC_OK"
""".trimIndent()
  }

  private fun parseServiceStatusLines(stdout: String): List<Map<String, Any>> {
    val result = ArrayList<Map<String, Any>>()
    for (line in stdout.lineSequence()) {
      if (!line.startsWith("SVC=")) continue
      val parts = line.removePrefix("SVC=").trim().split("|")
      if (parts.size < 3) continue
      val unit = parts[0].trim()
      val loadState = parts[1].trim()
      val activeState = parts[2].trim()
      val installed = loadState == "loaded"
      val active = installed && activeState == "active"
      result.add(
        mapOf(
          "unit" to unit,
          "installed" to installed,
          "active" to active,
          "state" to if (!installed) "not-found" else activeState,
        ),
      )
    }
    return result
  }

  private fun buildServicesResponseMap(stdout: String): Map<String, Any?> {
    val otaHealth = stdout.lineSequence().firstOrNull { it.startsWith("OTA_H=") }?.removePrefix("OTA_H=")?.trim() ?: ""
    val bsHealth = stdout.lineSequence().firstOrNull { it.startsWith("BS_H=") }?.removePrefix("BS_H=")?.trim() ?: ""
    val motorEnabled: Boolean? = parseBrainstemHealthMotorOutputEnabled(bsHealth)
    return mapOf(
      "services" to parseServiceStatusLines(stdout),
      "lanDirectOta" to parseOtaHealthLanDirectEnabled(otaHealth),
      "motorOutputEnabled" to motorEnabled,
    )
  }

  private fun emitProgress(key: String, kind: String, transferred: Long, total: Long) {
    try {
      sendEvent(
        "onTransferProgress",
        mapOf(
          "key" to key,
          "kind" to kind,
          "bytesTransferred" to transferred.toDouble(),
          "totalBytes" to total.toDouble(),
        ),
      )
    } catch (_: Throwable) {
      // Progress notifications are best-effort.
    }
  }
}
