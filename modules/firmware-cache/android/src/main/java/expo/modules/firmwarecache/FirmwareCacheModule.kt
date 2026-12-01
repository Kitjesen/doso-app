package expo.modules.firmwarecache

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.jcraft.jsch.ChannelExec
import com.jcraft.jsch.ChannelSftp
import com.jcraft.jsch.JSch
import com.jcraft.jsch.SocketFactory
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.net.URL
import java.security.MessageDigest

/**
 * Streams signed firmware packages directly to private app storage with incremental SHA-256
 * verification, and routes direct LAN/hotspot requests & streaming uploads over the active Wi-Fi
 * network when cellular data is simultaneously enabled on Android.
 */
class FirmwareCacheModule : Module() {
  companion object {
    private const val CACHE_DIR_NAME = "doso-firmware-cache"
    private const val META_FILE_NAME = "cache-meta.json"
    private const val MAX_ARTIFACT_BYTES = 512L * 1024L * 1024L
    private const val MIN_FREE_SPACE_BUFFER_BYTES = 32L * 1024L * 1024L
    private const val MAX_REDIRECTS = 5
    private const val CHUNK_BYTES = 64 * 1024
    private const val PROGRESS_INTERVAL_MS = 180L
    private val SAFE_KEY_REGEX = Regex("^[A-Za-z0-9._-]{1,128}$")
    private val SAFE_USER_REGEX = Regex("^[A-Za-z0-9._-]{1,32}$")
    private val HEX_64_REGEX = Regex("^[0-9a-fA-F]{64}$")
    private val ALLOWED_SERVICE_UNITS = listOf(
      "doso-ota.service",
      "doso-brainstem.service",
      "doso-cloud-link.service",
      "doso-ops-tunnel.service",
      "doso-voice.service",
    )
    private val ALLOWED_SERVICE_ACTIONS = setOf("start", "restart", "stop")
  }

  override fun definition() = ModuleDefinition {
    Name("DosoFirmwareCache")

    Events("onTransferProgress")

    Function("getAppUpdateContext") {
      val context = appContext.reactContext
      val pkg = context?.packageName ?: ""
      val versionCode = try {
        if (context != null) {
          @Suppress("DEPRECATION")
          val info = context.packageManager.getPackageInfo(pkg, 0)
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

    AsyncFunction("readMetadata") {
      val dir = cacheDir()
      val file = File(dir, META_FILE_NAME)
      if (!file.isFile) null else file.readText(Charsets.UTF_8)
    }

    AsyncFunction("writeMetadata") { json: String ->
      val dir = cacheDir()
      val tmp = File(dir, "$META_FILE_NAME.tmp")
      val dst = File(dir, META_FILE_NAME)
      tmp.writeText(json, Charsets.UTF_8)
      if (!tmp.renameTo(dst)) {
        dst.writeText(json, Charsets.UTF_8)
        tmp.delete()
      }
      true
    }

    AsyncFunction("hasFile") { cacheKey: String, expectedSize: Double ->
      val safeKey = validateCacheKey(cacheKey)
      val size = expectedSize.toLong()
      val file = File(cacheDir(), safeKey)
      size > 0L && file.isFile && file.length() == size
    }

    AsyncFunction("hasVerifiedFile") { cacheKey: String, expectedSize: Double, expectedSha256: String ->
      val safeKey = validateCacheKey(cacheKey)
      val size = expectedSize.toLong()
      val normalizedSha = expectedSha256.trim().lowercase()
      if (size <= 0L || !HEX_64_REGEX.matches(normalizedSha)) return@AsyncFunction false
      val file = File(cacheDir(), safeKey)
      if (!file.isFile || file.length() != size) return@AsyncFunction false
      computeFileSha256(file) == normalizedSha
    }

    AsyncFunction("deleteFile") { cacheKey: String ->
      val safeKey = validateCacheKey(cacheKey)
      if (safeKey == META_FILE_NAME) {
        throw IllegalArgumentException("cache_key_reserved")
      }
      val dir = cacheDir()
      val mainDeleted = File(dir, safeKey).delete()
      val partDeleted = File(dir, "$safeKey.part").delete()
      mainDeleted || partDeleted
    }

    AsyncFunction("clearCache") {
      val dir = cacheDir()
      dir.listFiles()?.forEach { it.deleteRecursively() }
      true
    }

    AsyncFunction("installCachedApk") { cacheKey: String ->
      val safeKey = validateCacheKey(cacheKey)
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
      if (activity != null) {
        activity.startActivity(installIntent)
      } else {
        installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(installIntent)
      }
      "installing"
    }

    AsyncFunction("lanRequest") { method: String, urlString: String, jsonBody: String?, timeoutMs: Double? ->
      val cleanMethod = method.trim().uppercase()
      if (cleanMethod !in listOf("GET", "POST")) {
        throw IllegalArgumentException("lan_method_invalid")
      }
      val url = validateLanUploadUrl(urlString)
      val timeout = (timeoutMs?.toInt() ?: 8_000).coerceIn(1_500, 60_000)
      try {
        if (url.protocol == "http") {
          executeLanHttpSocketRequest(
            method = cleanMethod,
            url = url,
            bodyBytes = jsonBody?.toByteArray(Charsets.UTF_8),
            contentType = if (jsonBody != null) "application/json" else null,
            uploadFile = null,
            progressKey = null,
            timeoutMs = timeout,
            maxResponseBytes = 262_144,
          )
        } else {
          val conn = openLanConnection(url).apply {
            requestMethod = cleanMethod
            connectTimeout = timeout
            readTimeout = timeout
            instanceFollowRedirects = false
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Accept-Encoding", "identity")
            if (jsonBody != null) {
              doOutput = true
              setRequestProperty("Content-Type", "application/json")
            }
          }
          try {
            if (jsonBody != null) {
              val bytes = jsonBody.toByteArray(Charsets.UTF_8)
              conn.setFixedLengthStreamingMode(bytes.size)
              conn.outputStream.use { it.write(bytes) }
            }
            val status = conn.responseCode
            val stream = if (status in 200..399) conn.inputStream else conn.errorStream
            val bodyText = readStreamBoundedUtf8(stream, 262_144)
            mapOf(
              "status" to status,
              "body" to bodyText,
            )
          } finally {
            conn.disconnect()
          }
        }
      } catch (e: Throwable) {
        android.util.Log.e("DosoFirmwareCache", "lanRequest failed ($cleanMethod $url): ${e.message}", e)
        throw e
      }
    }

    AsyncFunction("downloadFile") { urlString: String, cacheKey: String, expectedSize: Double, expectedSha256: String ->
      val safeKey = validateCacheKey(cacheKey)
      val expectedBytes = expectedSize.toLong()
      if (expectedBytes <= 0L || expectedBytes > MAX_ARTIFACT_BYTES) {
        throw IllegalArgumentException("artifact_size_invalid")
      }
      val normalizedSha = expectedSha256.trim().lowercase()
      if (!HEX_64_REGEX.matches(normalizedSha)) {
        throw IllegalArgumentException("artifact_hash_invalid")
      }

      val dir = cacheDir()
      val finalFile = File(dir, safeKey)
      val partFile = File(dir, "$safeKey.part")
      var resumeOffset = if (partFile.isFile) partFile.length() else 0L
      if (resumeOffset >= expectedBytes) {
        if (resumeOffset > expectedBytes) {
          partFile.delete()
          resumeOffset = 0L
        } else {
          // Verify existing full .part file before hitting network at all.
          val existingSha = computeFileSha256(partFile)
          if (existingSha == normalizedSha) {
            if (finalFile.exists()) finalFile.delete()
            if (!partFile.renameTo(finalFile)) {
              throw IOException("cache_commit_failed")
            }
            emitProgress(safeKey, "download", expectedBytes, expectedBytes)
            return@AsyncFunction mapOf(
              "cacheKey" to safeKey,
              "sizeBytes" to expectedBytes.toDouble(),
              "sha256" to existingSha,
            )
          }
          partFile.delete()
          resumeOffset = 0L
        }
      }
      val neededBytes = (expectedBytes - resumeOffset).coerceAtLeast(0L)
      if (dir.usableSpace < neededBytes + MIN_FREE_SPACE_BUFFER_BYTES) {
        throw IOException("storage_insufficient")
      }

      var conn = openDownloadConnection(urlString, resumeOffset)
      try {
        var status = conn.responseCode
        if (resumeOffset > 0L && status == 416) {
          conn.disconnect()
          partFile.delete()
          resumeOffset = 0L
          conn = openDownloadConnection(urlString, 0L)
          status = conn.responseCode
        }
        if (status !in 200..299) {
          throw IOException("download_http_$status")
        }
        val appendMode = resumeOffset > 0L && status == 206
        if (resumeOffset > 0L && !appendMode) {
          partFile.delete()
          resumeOffset = 0L
        }
        val expectedRemaining = expectedBytes - resumeOffset
        val contentLength = conn.contentLengthLong
        if (contentLength > 0L && contentLength != expectedRemaining) {
          partFile.delete()
          throw IOException("artifact_size_mismatch")
        }

        val digest = if (!appendMode) MessageDigest.getInstance("SHA-256") else null
        var received = resumeOffset
        var lastEmit = 0L
        val buffer = ByteArray(CHUNK_BYTES)
        if (resumeOffset > 0L) {
          emitProgress(safeKey, "download", received, expectedBytes)
        }

        BufferedInputStream(conn.inputStream, CHUNK_BYTES).use { input ->
          BufferedOutputStream(FileOutputStream(partFile, appendMode), CHUNK_BYTES).use { output ->
            while (true) {
              val count = input.read(buffer)
              if (count < 0) break
              received += count.toLong()
              if (received > expectedBytes) {
                partFile.delete()
                throw IOException("artifact_size_exceeded")
              }
              digest?.update(buffer, 0, count)
              output.write(buffer, 0, count)
              val now = System.currentTimeMillis()
              if (now - lastEmit >= PROGRESS_INTERVAL_MS || received == expectedBytes) {
                lastEmit = now
                emitProgress(safeKey, "download", received, expectedBytes)
              }
            }
            output.flush()
          }
        }

        if (received != expectedBytes) {
          throw IOException("download_incomplete")
        }
        val actualSha = if (digest != null) {
          digest.digest().joinToString("") { "%02x".format(it) }
        } else {
          computeFileSha256(partFile)
        }
        if (actualSha != normalizedSha) {
          partFile.delete()
          throw IOException("artifact_hash_mismatch")
        }

        if (finalFile.exists()) finalFile.delete()
        if (!partFile.renameTo(finalFile)) {
          throw IOException("cache_commit_failed")
        }

        mapOf(
          "cacheKey" to safeKey,
          "sizeBytes" to received.toDouble(),
          "sha256" to actualSha,
        )
      } catch (e: Throwable) {
        // Keep partial file on transient I/O dropouts so next tap resumes from Range offset.
        val msg = e.message ?: ""
        if (msg.contains("mismatch") || msg.contains("exceeded") || msg.contains("invalid")) {
          partFile.delete()
        }
        throw e
      } finally {
        conn.disconnect()
      }
    }

    AsyncFunction("uploadFile") { cacheKey: String, uploadUrlString: String ->
      val safeKey = validateCacheKey(cacheKey)
      val file = File(cacheDir(), safeKey)
      if (!file.isFile || file.length() <= 0L) {
        throw IOException("cached_artifact_missing")
      }
      val url = validateLanUploadUrl(uploadUrlString)
      val totalBytes = file.length()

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

            BufferedInputStream(FileInputStream(file), CHUNK_BYTES).use { input ->
              BufferedOutputStream(conn.outputStream, CHUNK_BYTES).use { output ->
                while (true) {
                  val count = input.read(buffer)
                  if (count < 0) break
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
      }
    }

    AsyncFunction("bootstrapRobotOta") { hostRaw: String, portNum: Double, usernameRaw: String, password: String, agentCacheKey: String, expectedSha256: String, verifyKeyPem: String ->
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
      val safeKey = validateCacheKey(agentCacheKey)
      val agentFile = File(cacheDir(), safeKey)
      if (!agentFile.isFile || agentFile.length() <= 0L) {
        throw IOException("bootstrap_agent_missing")
      }
      val normalizedSha = expectedSha256.trim().lowercase()
      if (!HEX_64_REGEX.matches(normalizedSha)) {
        throw IllegalArgumentException("artifact_hash_invalid")
      }
      val actualLocalSha = computeFileSha256(agentFile)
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
            "printf 'BS_LOAD=%s\\n' \"$(systemctl show -p LoadState --value doso-brainstem.service 2>/dev/null || echo not-found)\"; " +
            "printf 'HEALTH=%s\\n' \"$(curl -sS --max-time 2 http://127.0.0.1:5054/health 2>/dev/null || echo '{}')\"",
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
        val healthJson = pre.stdout.lineSequence().firstOrNull { it.startsWith("HEALTH=") }?.removePrefix("HEALTH=")?.trim() ?: ""
        if (healthJson.replace(" ", "").contains("\"motor_output_enabled\":true")) {
          throw IOException("motor_output_enabled")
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
          BufferedInputStream(FileInputStream(agentFile), CHUNK_BYTES).use { input ->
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
        // Try root or passwordless sudo first so NOPASSWD sudoers never swallows stdin; fall back to `sudo -S`.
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

    AsyncFunction("inspectRobotServices") { hostRaw: String, portNum: Double, usernameRaw: String, password: String ->
      val (host, port, username) = validateSshTarget(hostRaw, portNum, usernameRaw, password)
      val session = openWifiBoundSshSession(host, port, username, password)
      try {
        val res = execSshCommand(session, buildInspectServicesCommand(), null, 12_000)
        if (res.exitCode != 0 && !res.stdout.contains("SVC=")) {
          throw IOException("service_control_failed:${(res.stderr + "\n" + res.stdout).trim().takeLast(200)}")
        }
        buildServicesResponseMap(res.stdout)
      } catch (e: com.jcraft.jsch.JSchException) {
        mapJschException(e)
      } finally {
        if (session.isConnected) session.disconnect()
      }
    }

    AsyncFunction("controlRobotService") { hostRaw: String, portNum: Double, usernameRaw: String, password: String, unitRaw: String, actionRaw: String ->
      val (host, port, username) = validateSshTarget(hostRaw, portNum, usernameRaw, password)
      val unit = unitRaw.trim()
      val action = actionRaw.trim().lowercase()
      if (unit != "all" && unit !in ALLOWED_SERVICE_UNITS) {
        throw IllegalArgumentException("service_unit_not_allowed")
      }
      if (action !in ALLOWED_SERVICE_ACTIONS || (unit == "all" && action == "stop")) {
        throw IllegalArgumentException("service_action_not_allowed")
      }

      val session = openWifiBoundSshSession(host, port, username, password)
      try {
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
          if (h.stdout.replace(" ", "").contains("\"motor_output_enabled\":true")) {
            throw IOException("motor_output_enabled")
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
        if (session.isConnected) session.disconnect()
      }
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
    val active = connectivity.activeNetwork
    if (active != null) candidates.add(active)
    @Suppress("DEPRECATION")
    for (network in connectivity.allNetworks) {
      if (network != active) candidates.add(network)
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

  private fun findValidatedInternetNetwork(): Network? {
    val context = appContext.reactContext ?: return null
    val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      ?: return null
    val candidates = ArrayList<Network>()
    val active = connectivity.activeNetwork
    if (active != null) candidates.add(active)
    @Suppress("DEPRECATION")
    for (network in connectivity.allNetworks) {
      if (network != active) candidates.add(network)
    }
    var cellularFallback: Network? = null
    var otherFallback: Network? = null
    for (network in candidates) {
      val caps = connectivity.getNetworkCapabilities(network) ?: continue
      if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) continue
      if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) continue
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
        return network
      }
      if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) && cellularFallback == null) {
        cellularFallback = network
      } else if (otherFallback == null) {
        otherFallback = network
      }
    }
    return cellularFallback ?: otherFallback
  }

  private fun openLanConnection(url: URL): HttpURLConnection {
    val host = url.host.lowercase()
    if (host != "localhost" && host != "127.0.0.1" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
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

  private fun readStreamBoundedUtf8(stream: InputStream?, maxBytes: Int): String {
    if (stream == null) return ""
    val out = ByteArrayOutputStream()
    val buf = ByteArray(8192)
    var total = 0
    stream.use { input ->
      while (total < maxBytes) {
        val toRead = minOf(buf.size, maxBytes - total)
        val n = input.read(buf, 0, toRead)
        if (n < 0) break
        if (n > 0) {
          out.write(buf, 0, n)
          total += n
        }
      }
    }
    return out.toString(Charsets.UTF_8.name())
  }

  private fun openLanSocket(host: String, port: Int, connectTimeoutMs: Int, readTimeoutMs: Int): Socket {
    val cleanHost = host.lowercase()
    var socket: Socket? = null
    if (cleanHost != "localhost" && cleanHost != "127.0.0.1" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      val wifi = findActiveWifiNetwork(cleanHost)
      if (wifi != null) {
        var candidate: Socket? = null
        try {
          candidate = wifi.socketFactory.createSocket()
          candidate.connect(InetSocketAddress(host, port), connectTimeoutMs)
          socket = candidate
        } catch (_: Throwable) {
          try { candidate?.close() } catch (_: Throwable) {}
          // Fall back to default routing if Wi-Fi socket binding fails.
        }
      }
    }
    val resolved = socket ?: Socket().apply {
      connect(InetSocketAddress(host, port), connectTimeoutMs)
    }
    resolved.soTimeout = readTimeoutMs
    return resolved
  }

  private fun readHttpHeaderBlock(input: BufferedInputStream, maxHeaderBytes: Int = 32_768): ByteArray {
    val out = ByteArrayOutputStream()
    var matchState = 0
    while (out.size() < maxHeaderBytes) {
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

  private fun readAsciiLine(input: BufferedInputStream, maxLen: Int = 1024): String {
    val out = ByteArrayOutputStream()
    while (out.size() < maxLen) {
      val b = input.read()
      if (b < 0) break
      if (b == '\n'.code) break
      if (b != '\r'.code) out.write(b)
    }
    return out.toString(Charsets.ISO_8859_1.name())
  }

  private fun readExactBytesBounded(input: InputStream, count: Long, out: ByteArrayOutputStream, maxTotal: Int) {
    val buf = ByteArray(8192)
    var remaining = count
    while (remaining > 0L) {
      val toRead = minOf(buf.size.toLong(), remaining).toInt()
      val n = input.read(buf, 0, toRead)
      if (n < 0) break
      if (n > 0) {
        val room = maxTotal - out.size()
        if (room > 0) {
          out.write(buf, 0, minOf(n, room))
        }
        remaining -= n.toLong()
      }
    }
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
  ): Map<String, Any> {
    val port = if (url.port > 0) url.port else 80
    val path = (if (url.path.isNullOrEmpty()) "/" else url.path) + (if (url.query.isNullOrEmpty()) "" else "?${url.query}")
    val hostHeader = if (url.port > 0) "${url.host}:${url.port}" else url.host
    val totalLength = uploadFile?.length() ?: bodyBytes?.size?.toLong() ?: 0L
    val connectTimeout = minOf(timeoutMs, 10_000)

    openLanSocket(url.host, port, connectTimeout, timeoutMs).use { socket ->
      val outStream = BufferedOutputStream(socket.getOutputStream(), CHUNK_BYTES)
      val headerBuilder = StringBuilder()
        .append(method).append(' ').append(path).append(" HTTP/1.1\r\n")
        .append("Host: ").append(hostHeader).append("\r\n")
        .append("Accept: application/json\r\n")
        .append("Accept-Encoding: identity\r\n")
        .append("Connection: close\r\n")
      if (contentType != null) {
        headerBuilder.append("Content-Type: ").append(contentType).append("\r\n")
      }
      if (uploadFile != null || bodyBytes != null || method == "POST" || method == "PUT") {
        headerBuilder.append("Content-Length: ").append(totalLength).append("\r\n")
      }
      headerBuilder.append("\r\n")
      outStream.write(headerBuilder.toString().toByteArray(Charsets.ISO_8859_1))

      if (uploadFile != null) {
        val buffer = ByteArray(CHUNK_BYTES)
        var sent = 0L
        var lastEmit = 0L
        BufferedInputStream(FileInputStream(uploadFile), CHUNK_BYTES).use { fileIn ->
          while (true) {
            val count = fileIn.read(buffer)
            if (count < 0) break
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

      val inStream = BufferedInputStream(socket.getInputStream(), CHUNK_BYTES)
      val headerText = String(readHttpHeaderBlock(inStream), Charsets.ISO_8859_1)
      val headerLines = headerText.split("\r\n").filter { it.isNotEmpty() }
      val statusParts = (headerLines.firstOrNull() ?: "").split(" ")
      val statusCode = statusParts.getOrNull(1)?.toIntOrNull()
        ?: throw IOException("lan_http_invalid_status")

      var contentLength: Long? = null
      var isChunked = false
      for (line in headerLines.drop(1)) {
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
        while (true) {
          val sizeLine = readAsciiLine(inStream).substringBefore(';').trim()
          if (sizeLine.isEmpty()) break
          val chunkSize = sizeLine.toLongOrNull(16) ?: throw IOException("lan_http_bad_chunk")
          if (chunkSize == 0L) break
          readExactBytesBounded(inStream, chunkSize, bodyOut, maxResponseBytes)
          readAsciiLine(inStream) // trailing CRLF after chunk
        }
      } else if (contentLength != null) {
        readExactBytesBounded(inStream, contentLength, bodyOut, maxResponseBytes)
      } else {
        val buf = ByteArray(8192)
        while (bodyOut.size() < maxResponseBytes) {
          val n = inStream.read(buf, 0, minOf(buf.size, maxResponseBytes - bodyOut.size()))
          if (n < 0) break
          if (n > 0) bodyOut.write(buf, 0, n)
        }
      }

      return mapOf(
        "status" to statusCode,
        "body" to bodyOut.toString(Charsets.UTF_8.name()),
      )
    }
  }

  private fun validateCacheKey(raw: String): String {
    val key = raw.trim()
    if (!SAFE_KEY_REGEX.matches(key) || key.contains("..") || key.startsWith(".")) {
      throw IllegalArgumentException("cache_key_invalid")
    }
    return key
  }

  private fun validateDownloadUrl(raw: String): URL {
    val url = URL(raw.trim())
    val host = url.host.lowercase()
    val isLoopback = host == "127.0.0.1" || host == "localhost"
    if (url.protocol != "https" && !(url.protocol == "http" && isLoopback)) {
      throw IllegalArgumentException("download_url_scheme_invalid")
    }
    if (!url.userInfo.isNullOrEmpty()) {
      throw IllegalArgumentException("download_url_credentials_forbidden")
    }
    return url
  }

  private fun computeFileSha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(CHUNK_BYTES)
    BufferedInputStream(FileInputStream(file), CHUNK_BYTES).use { input ->
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        digest.update(buffer, 0, count)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  private fun openDownloadConnection(initialUrl: String, resumeOffset: Long = 0L): HttpURLConnection {
    var currentUrl = validateDownloadUrl(initialUrl)
    val internetNet = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) findValidatedInternetNetwork() else null
    for (hop in 0..MAX_REDIRECTS) {
      val host = currentUrl.host.lowercase()
      val isLoopback = host == "127.0.0.1" || host == "localhost"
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
      val status = conn.responseCode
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

  private fun validateLanUploadUrl(raw: String): URL {
    val url = URL(raw.trim())
    if (url.protocol != "http" && url.protocol != "https") {
      throw IllegalArgumentException("upload_url_scheme_invalid")
    }
    if (!url.userInfo.isNullOrEmpty()) {
      throw IllegalArgumentException("upload_url_credentials_forbidden")
    }
    val host = url.host.lowercase()
    if (host == "localhost" || host == "127.0.0.1") {
      return url
    }
    val addr = InetAddress.getByName(host)
    val allowedLan = addr is Inet4Address && (addr.isSiteLocalAddress || addr.isLinkLocalAddress || addr.isLoopbackAddress)
    if (!allowedLan) {
      throw IllegalArgumentException("upload_url_must_be_lan")
    }
    return url
  }

  private data class SshExecResult(val exitCode: Int, val stdout: String, val stderr: String)

  private fun createWifiBoundSocketFactory(host: String): SocketFactory {
    val cleanHost = host.lowercase()
    return object : SocketFactory {
      override fun createSocket(targetHost: String, targetPort: Int): Socket {
        if (cleanHost != "localhost" && cleanHost != "127.0.0.1" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          val wifi = findActiveWifiNetwork(cleanHost)
          if (wifi != null) {
            try {
              return wifi.socketFactory.createSocket(targetHost, targetPort)
            } catch (_: Throwable) {
              // Fall back to default route if binding fails.
            }
          }
        }
        return Socket(targetHost, targetPort)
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
      "printf 'OTA_H=%s\\n' \"\$(curl -sS --max-time 2 http://127.0.0.1:13147/health 2>/dev/null || echo '{}')\"; " +
      "printf 'BS_H=%s\\n' \"\$(curl -sS --max-time 2 http://127.0.0.1:5054/health 2>/dev/null || echo '{}')\""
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
printf 'OTA_H=%s\n' "$(curl -sS --max-time 2 http://127.0.0.1:13147/health 2>/dev/null || echo '{}')"
printf 'BS_H=%s\n' "$(curl -sS --max-time 2 http://127.0.0.1:5054/health 2>/dev/null || echo '{}')"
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
    val compactBs = bsHealth.replace(" ", "")
    val motorEnabled: Boolean? = when {
      compactBs.contains("\"motor_output_enabled\":true") -> true
      compactBs.contains("\"motor_output_enabled\":false") -> false
      else -> null
    }
    return mapOf(
      "services" to parseServiceStatusLines(stdout),
      "lanDirectOta" to otaHealth.replace(" ", "").contains("\"lanDirectOta\":true"),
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
