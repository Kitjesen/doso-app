package expo.modules.firmwarecache

import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

internal data class ContentRangeSpec(
  val start: Long,
  val end: Long,
  val total: Long,
)

internal data class DownloadResult(
  val cacheKey: String,
  val sizeBytes: Long,
  val sha256: String,
  val reusedCache: Boolean = false,
  val resumedFromBytes: Long = 0L,
)

/**
 * Pure-JVM OTA cache, resumable HTTP 206 download, atomic commit, concurrency lock, and
 * APK isolation engine. Shared directly by [FirmwareCacheModule] and real JVM tests.
 */
internal class FirmwareCacheCore(
  private val minFreeSpaceBufferBytes: Long = MIN_FREE_SPACE_BUFFER_BYTES,
  private val progressIntervalMs: Long = PROGRESS_INTERVAL_MS,
) {
  companion object {
    const val META_FILE_NAME = "cache-meta.json"
    const val MAX_ARTIFACT_BYTES = 512L * 1024L * 1024L
    const val MIN_FREE_SPACE_BUFFER_BYTES = 32L * 1024L * 1024L
    const val CHUNK_BYTES = 256 * 1024
    const val PROGRESS_INTERVAL_MS = 180L
    private val HEX_CHARS = charArrayOf('0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f')
    private val CONTENT_RANGE_REGEX = Regex("^bytes\\s+(\\d+)-(\\d+)/(\\d+|\\*)$", RegexOption.IGNORE_CASE)
    private val SAFE_KEY_REGEX = Regex("^[A-Za-z0-9._-]{1,128}$")
    private val HEX_64_REGEX = Regex("^[0-9a-fA-F]{64}$")

    fun validateCacheKey(raw: String): String {
      val key = raw.trim()
      if (!SAFE_KEY_REGEX.matches(key) || key.contains("..") || key.startsWith(".")) {
        throw IllegalArgumentException("cache_key_invalid")
      }
      return key
    }

    fun isValidSha256Hex(raw: String): Boolean = HEX_64_REGEX.matches(raw.trim())

    fun isAppApkFileName(name: String): Boolean {
      val lower = name.lowercase()
      return lower.startsWith("doso-app-") && (lower.endsWith(".apk") || lower.endsWith(".apk.part"))
    }

    fun baseCacheKeyForFileName(name: String): String =
      if (name.endsWith(".part")) name.removeSuffix(".part") else name

    fun bytesToHex(bytes: ByteArray): String {
      val chars = CharArray(bytes.size * 2)
      for (i in bytes.indices) {
        val v = bytes[i].toInt() and 0xff
        chars[i * 2] = HEX_CHARS[v ushr 4]
        chars[i * 2 + 1] = HEX_CHARS[v and 0x0f]
      }
      return String(chars)
    }

    fun parseContentRange(header: String?): ContentRangeSpec? {
      if (header.isNullOrBlank()) return null
      val match = CONTENT_RANGE_REGEX.matchEntire(header.trim()) ?: return null
      val start = match.groupValues[1].toLongOrNull() ?: return null
      val end = match.groupValues[2].toLongOrNull() ?: return null
      if (end < start) return null
      val totalStr = match.groupValues[3]
      val total = if (totalStr == "*") -1L else (totalStr.toLongOrNull() ?: return null)
      if (total != -1L && end >= total) return null
      return ContentRangeSpec(start = start, end = end, total = total)
    }

    /**
     * Strictly requires a 206 partial response to begin at [resumeOffset], cover all remaining
     * bytes through `expectedBytes - 1`, and agree on total entity length when present.
     */
    fun isValidResumeRange(range: ContentRangeSpec?, resumeOffset: Long, expectedBytes: Long): Boolean {
      if (range == null || resumeOffset <= 0L || expectedBytes <= resumeOffset) return false
      return range.start == resumeOffset
        && range.end == expectedBytes - 1L
        && (range.total == -1L || range.total == expectedBytes)
    }

    fun computeFileSha256(file: File): String {
      val digest = MessageDigest.getInstance("SHA-256")
      val buffer = ByteArray(CHUNK_BYTES)
      FileInputStream(file).use { input ->
        while (true) {
          val count = input.read(buffer)
          if (count < 0) break
          if (count > 0) digest.update(buffer, 0, count)
        }
      }
      return bytesToHex(digest.digest())
    }

    fun commitPartFileAtomically(partFile: File, finalFile: File) {
      if (partFile.renameTo(finalFile)) return
      if (finalFile.exists()) finalFile.delete()
      if (!partFile.renameTo(finalFile)) {
        throw IOException("cache_commit_failed")
      }
    }
  }

  private val fileLocks = ConcurrentHashMap<String, Any>()
  private val activeDownloadKeys = ConcurrentHashMap.newKeySet<String>()

  internal fun lockFor(key: String): Any = fileLocks.computeIfAbsent(key) { Any() }

  internal fun isDownloadActive(key: String): Boolean = activeDownloadKeys.contains(key)

  fun readMetadata(dir: File): String? {
    val lock = lockFor(META_FILE_NAME)
    return synchronized(lock) {
      val file = File(dir, META_FILE_NAME)
      if (!file.isFile) null else file.readText(Charsets.UTF_8)
    }
  }

  fun writeMetadata(dir: File, json: String): Boolean {
    val lock = lockFor(META_FILE_NAME)
    synchronized(lock) {
      if (!dir.exists()) dir.mkdirs()
      val tmp = File(dir, "$META_FILE_NAME.tmp")
      val dst = File(dir, META_FILE_NAME)
      tmp.writeText(json, Charsets.UTF_8)
      if (!tmp.renameTo(dst)) {
        dst.writeText(json, Charsets.UTF_8)
        tmp.delete()
      }
    }
    return true
  }

  fun hasFile(dir: File, cacheKey: String, expectedSize: Long): Boolean {
    val safeKey = validateCacheKey(cacheKey)
    val file = File(dir, safeKey)
    return expectedSize > 0L && file.isFile && file.length() == expectedSize
  }

  fun hasVerifiedFile(dir: File, cacheKey: String, expectedSize: Long, expectedSha256: String): Boolean {
    val safeKey = validateCacheKey(cacheKey)
    val normalizedSha = expectedSha256.trim().lowercase()
    if (expectedSize <= 0L || !HEX_64_REGEX.matches(normalizedSha)) return false
    val lock = lockFor(safeKey)
    return synchronized(lock) {
      val file = File(dir, safeKey)
      if (!file.isFile || file.length() != expectedSize) return@synchronized false
      computeFileSha256(file) == normalizedSha
    }
  }

  fun deleteFile(dir: File, cacheKey: String): Boolean {
    val safeKey = validateCacheKey(cacheKey)
    if (safeKey == META_FILE_NAME) {
      throw IllegalArgumentException("cache_key_reserved")
    }
    val lock = lockFor(safeKey)
    return synchronized(lock) {
      val mainDeleted = File(dir, safeKey).delete()
      val partDeleted = File(dir, "$safeKey.part").delete()
      mainDeleted || partDeleted
    }
  }

  /**
   * Clears robot firmware artifacts and metadata while preserving downloaded App APKs and
   * respecting per-file download locks and metadata serialization.
   */
  fun clearFirmwareCache(dir: File): Boolean {
    val metaLock = lockFor(META_FILE_NAME)
    synchronized(metaLock) {
      File(dir, META_FILE_NAME).delete()
      File(dir, "$META_FILE_NAME.tmp").delete()
    }
    dir.listFiles()?.forEach { child ->
      val name = child.name
      if (name == META_FILE_NAME || name == "$META_FILE_NAME.tmp") return@forEach
      if (isAppApkFileName(name)) return@forEach
      val baseKey = baseCacheKeyForFileName(name)
      if (activeDownloadKeys.contains(baseKey)) return@forEach
      val lock = lockFor(baseKey)
      synchronized(lock) {
        if (!activeDownloadKeys.contains(baseKey)) {
          child.deleteRecursively()
        }
      }
    }
    return true
  }

  /**
   * Deletes stale `doso-app-*.apk(.part)` files other than [keepCacheKey], never touching
   * any APK whose download is currently active in [activeDownloadKeys].
   */
  fun pruneStaleApks(dir: File, keepCacheKey: String): Int {
    val safeKeep = validateCacheKey(keepCacheKey)
    var deleted = 0
    dir.listFiles()?.forEach { child ->
      val name = child.name
      if (!isAppApkFileName(name)) return@forEach
      if (name == safeKeep || name == "$safeKeep.part") return@forEach
      val baseKey = baseCacheKeyForFileName(name)
      if (activeDownloadKeys.contains(baseKey)) return@forEach
      val lock = lockFor(baseKey)
      synchronized(lock) {
        if (!activeDownloadKeys.contains(baseKey) && child.exists() && child.delete()) {
          deleted += 1
        }
      }
    }
    return deleted
  }

  fun downloadToCache(
    dir: File,
    cacheKey: String,
    expectedBytes: Long,
    expectedSha256: String,
    openConnection: (resumeOffset: Long) -> HttpURLConnection,
    onProgress: (transferred: Long, total: Long) -> Unit = { _, _ -> },
    isCancelled: () -> Boolean = { false },
  ): DownloadResult {
    val safeKey = validateCacheKey(cacheKey)
    if (expectedBytes <= 0L || expectedBytes > MAX_ARTIFACT_BYTES) {
      throw IllegalArgumentException("artifact_size_invalid")
    }
    val normalizedSha = expectedSha256.trim().lowercase()
    if (!HEX_64_REGEX.matches(normalizedSha)) {
      throw IllegalArgumentException("artifact_hash_invalid")
    }

    val lock = lockFor(safeKey)
    return synchronized(lock) {
      if (!dir.exists()) dir.mkdirs()
      val finalFile = File(dir, safeKey)
      val partFile = File(dir, "$safeKey.part")
      if (finalFile.isFile && finalFile.length() == expectedBytes && computeFileSha256(finalFile) == normalizedSha) {
        if (partFile.exists()) partFile.delete()
        onProgress(expectedBytes, expectedBytes)
        return@synchronized DownloadResult(
          cacheKey = safeKey,
          sizeBytes = expectedBytes,
          sha256 = normalizedSha,
          reusedCache = true,
          resumedFromBytes = expectedBytes,
        )
      }

      activeDownloadKeys.add(safeKey)
      try {
        var resumeOffset = if (partFile.isFile) partFile.length() else 0L
        if (resumeOffset >= expectedBytes) {
          if (resumeOffset > expectedBytes) {
            partFile.delete()
            resumeOffset = 0L
          } else {
            val existingSha = computeFileSha256(partFile)
            if (existingSha == normalizedSha) {
              commitPartFileAtomically(partFile, finalFile)
              onProgress(expectedBytes, expectedBytes)
              return@synchronized DownloadResult(
                cacheKey = safeKey,
                sizeBytes = expectedBytes,
                sha256 = existingSha,
                reusedCache = true,
                resumedFromBytes = expectedBytes,
              )
            }
            partFile.delete()
            resumeOffset = 0L
          }
        }

        val neededBytes = (expectedBytes - resumeOffset).coerceAtLeast(0L)
        if (minFreeSpaceBufferBytes > 0L && dir.usableSpace < neededBytes + minFreeSpaceBufferBytes) {
          throw IOException("storage_insufficient")
        }

        var conn = openConnection(resumeOffset)
        try {
          var status = conn.responseCode
          var appendMode = false
          if (resumeOffset > 0L) {
            if (status == 206) {
              val range = parseContentRange(conn.getHeaderField("Content-Range"))
              if (isValidResumeRange(range, resumeOffset, expectedBytes)) {
                appendMode = true
              } else {
                conn.disconnect()
                partFile.delete()
                resumeOffset = 0L
                conn = openConnection(0L)
                status = conn.responseCode
              }
            } else if (status == 416) {
              conn.disconnect()
              partFile.delete()
              resumeOffset = 0L
              conn = openConnection(0L)
              status = conn.responseCode
            } else {
              partFile.delete()
              resumeOffset = 0L
            }
          }
          if (status !in 200..299) {
            throw IOException("download_http_$status")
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
            onProgress(received, expectedBytes)
          }

          conn.inputStream.use { input ->
            FileOutputStream(partFile, appendMode).use { output ->
              while (true) {
                if (isCancelled()) throw IOException("download_cancelled")
                val count = input.read(buffer)
                if (count < 0) break
                if (count == 0) continue
                received += count.toLong()
                if (received > expectedBytes) {
                  partFile.delete()
                  throw IOException("artifact_size_exceeded")
                }
                digest?.update(buffer, 0, count)
                output.write(buffer, 0, count)
                val now = System.currentTimeMillis()
                if (now - lastEmit >= progressIntervalMs || received == expectedBytes) {
                  lastEmit = now
                  onProgress(received, expectedBytes)
                }
              }
              output.flush()
            }
          }

          if (received != expectedBytes) {
            throw IOException("download_incomplete")
          }
          val actualSha = if (digest != null) {
            bytesToHex(digest.digest())
          } else {
            computeFileSha256(partFile)
          }
          if (actualSha != normalizedSha) {
            partFile.delete()
            throw IOException("artifact_hash_mismatch")
          }

          commitPartFileAtomically(partFile, finalFile)
          DownloadResult(
            cacheKey = safeKey,
            sizeBytes = received,
            sha256 = actualSha,
            reusedCache = false,
            resumedFromBytes = resumeOffset,
          )
        } catch (e: Throwable) {
          val msg = e.message ?: ""
          if (msg.contains("mismatch") || msg.contains("exceeded") || msg.contains("invalid")) {
            partFile.delete()
          }
          throw e
        } finally {
          conn.disconnect()
        }
      } finally {
        activeDownloadKeys.remove(safeKey)
      }
    }
  }
}
